#!/usr/bin/env node
// Syncs zk_libcod function definitions from upstream .htm docs + code/gsc.cpp into
// src/CodFunctionsDefinitions.ts and src/test/workspace/GscAll.CoD2MPZkLibcod/libcodFunctions.gsc.
// Usage: node scripts/sync-libcod.mjs [--repo <path>] [--check]

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFS_FILE = path.join(REPO_ROOT, 'src/CodFunctionsDefinitions.ts');
const TEST_GSC_FILE = path.join(REPO_ROOT, 'src/test/workspace/GscAll.CoD2MPZkLibcod/libcodFunctions.gsc');

const MODULE_LABELS = {
    animation: 'Animation',
    bots: 'Bots',
    damage: 'Damage',
    debug: 'Debug',
    effects: 'Effects',
    entity: 'Entity',
    exec: 'Exec',
    graph: 'Graph',
    hud: 'HUD',
    json: 'JSON',
    level: 'Level',
    math: 'Math',
    memory: 'Memory',
    mysql: 'MySQL',
    network: 'Network',
    objective: 'Objective',
    player: 'Player',
    sound: 'Sound',
    string: 'String',
    system: 'System',
    trace: 'Trace',
    turret: 'Turret',
    weapons: 'Weapons',
};

// Official CoD2x-compatible aliases registered in code/gsc.cpp without separate .htm files
const COD2X_ALIASES = [
    { alias: 'http_fetch', target: 'httpFetch' },
    { alias: 'websocket_connect', target: 'webSocketConnect' },
    { alias: 'websocket_sendText', target: 'webSocketSendText' },
    { alias: 'websocket_close', target: 'webSocketClose' },
];

// Functions whose trailing parameter accepts variable-length optional arguments
const VARIADIC_FUNCS = new Set(['printf', 'sprintf']);

// Clean replacements for garbled/misplaced legacy notes (null removes the note)
const NOTE_OVERRIDES = new Map([
    ['enableitempickup', 'Reverted merge of `enableItemPickup()` and `disableItemPickup()` into `itemPickup()`.'],
    ['getstance', 'Aligned return values of `getStance()` with those expected by `setStance()`.'],
    ['setconfigstring', null],
    ['setconfigstringforplayer', 'Renamed `<player> setConfigString(<string>, <index>)` to `<player> setConfigStringForPlayer(<index>, <string>)` and flipped its parameter positions.'],
]);

// Optional parameters supported in C++ (code/gsc*.cpp) but omitted from upstream .htm docs
const EXTRA_OPTIONAL_PARAMS = new Map([
    ['isholdingweapondown', [
        {
            name: 'checkDropping',
            desc: 'When true, also returns true while the weapon is still dropping (weaponTime > 1 instead of weaponTime == 1)',
            type: 'bool',
            isOptional: true,
            isVariableLength: false,
            isCallOn: false,
        },
    ]],
]);

function decodeHtml(str) {
    return str
        .replace(/&lt;?/g, '<')
        .replace(/&gt;?/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&');
}

function stripTags(html) {
    return decodeHtml(
        html
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
            .replace(/<li[^>]*>/gi, '\n- ')
            .replace(/<[^>]+>/g, '')
    )
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function toCamelParam(raw) {
    const cleaned = raw.replace(/[^a-zA-Z0-9_\s-]/g, ' ').trim();
    if (!cleaned) {
        return 'arg';
    }
    const parts = cleaned.split(/[\s-]+/).filter(Boolean);
    const first = parts[0] === parts[0].toUpperCase()
        ? parts[0].toLowerCase()
        : parts[0][0].toLowerCase() + parts[0].slice(1);
    if (parts.length === 1) {
        return first;
    }
    return first + parts.slice(1).map(w => w[0].toUpperCase() + w.slice(1)).join('');
}

function inferType(text) {
    const explicit = /^:?\s*\((string|int|integer|float|bool|boolean|vector|entity|player|array|function|struct|hud|weapon)\)\s*/i.exec(text);
    if (explicit) {
        const t = explicit[1].toLowerCase();
        const normalized = t === 'integer' ? 'int' : t === 'boolean' ? 'bool' : t;
        return { type: normalized, desc: text.slice(explicit[0].length).trim() };
    }
    const trailing = /\((string|int|integer|float|bool|boolean|vector|entity|array|function)\)\s*\.?$/i.exec(text);
    if (trailing) {
        const t = trailing[1].toLowerCase();
        return { type: t === 'integer' ? 'int' : t === 'boolean' ? 'bool' : t, desc: text };
    }
    return { type: '', desc: text };
}

function parseSection(html, headingPattern) {
    const re = new RegExp(`<H2>\\s*(?:${headingPattern})\\s*:?\\s*<\\/H2>([\\s\\S]*?)(?=<H2>|<\\/BODY>|$)`, 'i');
    const m = re.exec(html);
    return m ? m[1] : null;
}

function parseArgList(sectionHtml, isOptional) {
    if (!sectionHtml) {
        return [];
    }
    const params = [];
    const liRe = /<LI[^>]*>([\s\S]*?)(?:<\/LI>|(?=<LI|<\/UL))/gi;
    let m;
    while ((m = liRe.exec(sectionHtml)) !== null) {
        const text = stripTags(m[1]).replace(/\s+/g, ' ').trim();
        if (!text) {
            continue;
        }
        // Match: "1 : <param name> description" or "<param name>: description"
        const pm = /^(?:\d+\s*:\s*)?<([^>]+)>\s*(.*)$/.exec(text);
        if (pm) {
            const rawName = pm[1].trim();
            const rawDesc = pm[2].replace(/^[:\-\s]+/, '').trim();
            const { type, desc } = inferType(pm[2].trim());
            params.push({
                name: toCamelParam(rawName),
                desc: desc || rawDesc,
                type,
                isOptional,
                isVariableLength: false,
                isCallOn: false,
            });
        } else {
            const fallback = /^(?:\d+\s*:\s*)?(\w+)\s*[:-]?\s*(.*)$/.exec(text);
            if (fallback) {
                const { type, desc } = inferType(fallback[2].trim());
                params.push({
                    name: fallback[1],
                    desc,
                    type,
                    isOptional,
                    isVariableLength: false,
                    isCallOn: false,
                });
            }
        }
    }
    return params;
}

function parseH1Params(h1Text) {
    const parenM = /\(([^)]*)\)/.exec(h1Text);
    if (!parenM || !parenM[1].trim()) {
        return [];
    }
    const parts = parenM[1].split(',').map(s => s.trim()).filter(Boolean);
    const params = [];
    for (const part of parts) {
        const isOptional = part.startsWith('[') && part.endsWith(']');
        const inner = part.replace(/^\[|\]$/g, '').trim();
        const nameM = /<([^>]+)>/.exec(inner);
        const rawName = nameM ? nameM[1].trim() : inner.replace(/[<>]/g, '').trim();
        if (!rawName) {
            continue;
        }
        params.push({
            name: toCamelParam(rawName),
            desc: rawName,
            type: '',
            isOptional,
            isVariableLength: false,
            isCallOn: false,
        });
    }
    return params;
}

function parseCallOn(rawText, modDir) {
    const text = rawText ? stripTags(rawText).replace(/\s+/g, ' ').trim() : '';
    if (!text) {
        if (modDir === 'player' || modDir === 'bots' || modDir === 'damage') {
            return { callOn: '<player> The player', paramName: 'player', paramDesc: 'The player' };
        }
        return { callOn: '<entity> An entity', paramName: 'entity', paramDesc: 'An entity' };
    }
    const lower = text.toLowerCase();
    let paramName = 'entity';
    if (lower.includes('player') || lower.includes('bot') || lower.includes('client')) {
        paramName = 'player';
    } else if (lower.includes('turret')) {
        paramName = 'turret';
    } else if (lower.includes('hud')) {
        paramName = 'hudelem';
    }
    return {
        callOn: `<${paramName}> ${text}`,
        paramName,
        paramDesc: text,
    };
}

function parseCppTables(zkRepo) {
    const gscCpp = fs.readFileSync(path.join(zkRepo, 'code/gsc.cpp'), 'utf8');
    const parseTable = (startRe) => {
        const idx = gscCpp.search(startRe);
        if (idx < 0) {
            return new Map();
        }
        const end = gscCpp.indexOf('{NULL', idx);
        const block = gscCpp.slice(idx, end);
        const map = new Map();
        const guards = [];
        for (const raw of block.split('\n')) {
            const l = raw.trim();
            if (l.startsWith('#if')) { guards.push(l); continue; }
            if (l.startsWith('#endif')) { guards.pop(); continue; }
            if (l.startsWith('//')) { continue; }
            const m = /^\{\s*"([^"]+)"\s*,\s*([^,]+)\s*,\s*(\d+)\s*\}/.exec(l);
            if (m) {
                map.set(m[1].toLowerCase(), { name: m[1], fn: m[2].trim(), guards: [...guards] });
            }
        }
        return map;
    };
    return {
        funcs: parseTable(/scr_function_t\s+scriptFunctions\[\]/),
        methods: parseTable(/scr_method_t\s+scriptMethods\[\]/),
    };
}

function extractExistingNotes(defsSrc) {
    const notes = new Map();
    const zkStart = defsSrc.indexOf('// zk_libcod additions');
    const cod2xStart = defsSrc.indexOf('// CoD2 MP + CoD2x functions');
    if (zkStart < 0 || cod2xStart < 0) {
        return notes;
    }
    const zkBlock = defsSrc.slice(zkStart, cod2xStart);
    const re = /defs\.push\(new CodFunction\(\{([\s\S]*?)\n\}\)\);/g;
    let m;
    while ((m = re.exec(zkBlock)) !== null) {
        const nameM = /name:\s*"([^"]+)"/.exec(m[1]);
        const descM = /desc:\s*"((?:\\.|[^"\\])*)"/.exec(m[1]);
        if (!nameM || !descM) {
            continue;
        }
        const desc = JSON.parse('"' + descM[1] + '"');
        const noteM = /\*libcod note:\*\s*([^\n]+)/.exec(desc);
        if (noteM) {
            notes.set(nameM[1].toLowerCase(), noteM[1].trim());
        }
    }
    return notes;
}

function parseHtmFile(filePath, docRoot, cppTables, existingNotes) {
    const html = fs.readFileSync(filePath, 'utf8');
    const rel = path.relative(docRoot, filePath).replace(/\\/g, '/');
    const modDir = rel.split('/')[0];
    const moduleLabel = MODULE_LABELS[modDir] || (modDir[0].toUpperCase() + modDir.slice(1));

    const h1M = /<H1>([\s\S]*?)<\/H1>/i.exec(html);
    const h1Text = decodeHtml(h1M ? h1M[1].trim() : path.basename(filePath, '.htm'));
    let name = h1Text.split('(')[0].trim();

    // Prefer exact C++ casing if present (e.g. disableBounce vs disablebounce)
    const lower = name.toLowerCase();
    const cppEntry = cppTables.methods.get(lower) || cppTables.funcs.get(lower);
    if (cppEntry && name === name.toLowerCase() && cppEntry.name !== name) {
        name = cppEntry.name;
    }

    const summaryHtml = parseSection(html, 'Summary');
    const summary = summaryHtml ? stripTags(summaryHtml) : '';

    const note = NOTE_OVERRIDES.has(lower) ? NOTE_OVERRIDES.get(lower) : existingNotes.get(lower);
    const ghUrl = `https://github.com/ibuddieat/zk_libcod/blob/master/doc/script_reference/libcod/${rel}`;
    const webUrl = `https://www.ibuddie.at/libcod/libcod/${rel}`;
    const descParts = [summary];
    if (note) {
        descParts.push(`*libcod note:* ${note}`);
    }
    descParts.push(`[📖 libcod doc](${ghUrl}) · [🌐 ibuddie.at](${webUrl})`);
    const desc = descParts.filter(Boolean).join('\n\n');

    const exampleSection = parseSection(html, 'Example[^<]*');
    let example = '';
    if (exampleSection) {
        const preM = /<PRE[^>]*>([\s\S]*?)<\/PRE>/i.exec(exampleSection);
        example = decodeHtml(preM ? preM[1] : stripTags(exampleSection))
            .replace(/\r\n?/g, '\n')
            .trim();
    }

    const callOnSection = parseSection(html, 'Call this on|Called on');
    const isCppMethod = cppTables.methods.has(lower);
    const isCppFunc = cppTables.funcs.has(lower);
    const hasCallOn = isCppMethod || (!isCppFunc && callOnSection !== null);

    const parameters = [];
    let callOn = '';
    if (hasCallOn) {
        const co = parseCallOn(callOnSection, modDir);
        callOn = co.callOn;
        parameters.push({
            name: co.paramName,
            desc: co.paramDesc,
            type: '',
            isOptional: false,
            isVariableLength: false,
            isCallOn: true,
        });
    }

    const reqSection = parseSection(html, 'Required Args|Parameters');
    const optSection = parseSection(html, 'Optional Args');
    let reqParams = parseArgList(reqSection, false);
    let optParams = parseArgList(optSection, true);
    const h1Params = parseH1Params(h1Text);

    // Only fall back to <H1> params when both Required and Optional arg tables are absent
    if (reqParams.length === 0 && optParams.length === 0) {
        reqParams = h1Params.filter(p => !p.isOptional);
        optParams = h1Params.filter(p => p.isOptional);
    }

    if (VARIADIC_FUNCS.has(lower) && reqParams.length >= 2) {
        const last = reqParams[reqParams.length - 1];
        last.isOptional = true;
        last.isVariableLength = true;
    }

    // Fix upstream duplicate param typos (e.g. setLight listing <green> twice) using <H1>
    const combined = [...reqParams, ...optParams];
    const usedNames = new Set();
    for (let i = 0; i < combined.length; i++) {
        const p = combined[i];
        const key = p.name.toLowerCase();
        if (usedNames.has(key) && i < h1Params.length && !usedNames.has(h1Params[i].name.toLowerCase())) {
            p.name = h1Params[i].name;
        }
        usedNames.add(p.name.toLowerCase());
    }

    // Deduplicate optional params that still repeat a required param name
    const seenNames = new Set(reqParams.map(p => p.name.toLowerCase()));
    optParams = optParams.filter(p => !seenNames.has(p.name.toLowerCase()));

    const extraOpt = EXTRA_OPTIONAL_PARAMS.get(lower);
    if (extraOpt) {
        for (const ep of extraOpt) {
            if (!seenNames.has(ep.name.toLowerCase()) && !optParams.some(p => p.name.toLowerCase() === ep.name.toLowerCase())) {
                optParams.push({ ...ep });
            }
        }
    }

    parameters.push(...reqParams, ...optParams);

    return {
        name,
        desc,
        example,
        callOn,
        returnType: '',
        module: moduleLabel,
        modDir,
        supportedAt: '',
        games: ['CoD2 MP + zk_libcod'],
        parameters,
    };
}

function formatDef(fn) {
    const lines = [
        'defs.push(new CodFunction({',
        `    name: ${JSON.stringify(fn.name)},`,
        `    desc: ${JSON.stringify(fn.desc)},`,
        `    example: ${JSON.stringify(fn.example)},`,
        `    callOn: ${JSON.stringify(fn.callOn)},`,
        `    returnType: ${JSON.stringify(fn.returnType)},`,
        `    module: ${JSON.stringify(fn.module)},`,
        `    supportedAt: ${JSON.stringify(fn.supportedAt)},`,
        `    games: ['CoD2 MP + zk_libcod'],`,
    ];
    if (fn.parameters.length === 0) {
        lines.push('    parameters: []');
    } else {
        lines.push('    parameters: [');
        fn.parameters.forEach((p, idx) => {
            lines.push('        {');
            lines.push(`            name: ${JSON.stringify(p.name)},`);
            lines.push(`            desc: ${JSON.stringify(p.desc)},`);
            lines.push(`            type: ${JSON.stringify(p.type)},`);
            lines.push(`            isOptional: ${p.isOptional},`);
            lines.push(`            isVariableLength: ${p.isVariableLength},`);
            lines.push(`            isCallOn: ${p.isCallOn}`);
            lines.push(idx < fn.parameters.length - 1 ? '        },' : '        }');
        });
        lines.push('    ]');
    }
    lines.push('}));');
    return lines.join('\n');
}

function resolveZkRepo(args) {
    const idx = args.indexOf('--repo');
    if (idx >= 0 && args[idx + 1]) {
        return path.resolve(args[idx + 1]);
    }
    const candidates = [
        '/tmp/mcp-wsl/repos/ibuddieat__zk_libcod',
        path.resolve(REPO_ROOT, '../../Refrences/zk_libcod'),
    ];
    for (const c of candidates) {
        if (fs.existsSync(path.join(c, 'doc/script_reference/libcod'))) {
            return c;
        }
    }
    throw new Error('zk_libcod repo not found; pass --repo <path>');
}

function getRepoMeta(zkRepo) {
    try {
        const sha = execSync('git rev-parse --short HEAD', { cwd: zkRepo, encoding: 'utf8' }).trim();
        const date = execSync('git show -s --format=%cs HEAD', { cwd: zkRepo, encoding: 'utf8' }).trim();
        return { sha, date };
    } catch {
        return { sha: 'unknown', date: '' };
    }
}

function main() {
    const args = process.argv.slice(2);
    const checkOnly = args.includes('--check');
    const zkRepo = resolveZkRepo(args);
    const meta = getRepoMeta(zkRepo);
    const docRoot = path.join(zkRepo, 'doc/script_reference/libcod');

    const defsSrc = fs.readFileSync(DEFS_FILE, 'utf8');
    const existingNotes = extractExistingNotes(defsSrc);
    const cppTables = parseCppTables(zkRepo);

    // Collect all .htm files outside callbacks/
    const htmFiles = [];
    const walk = (dir) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, ent.name);
            if (ent.isDirectory()) {
                if (ent.name === 'callbacks') {
                    continue;
                }
                walk(p);
            } else if (ent.name.endsWith('.htm')) {
                htmFiles.push(p);
            }
        }
    };
    walk(docRoot);

    const parsed = htmFiles.map(f => parseHtmFile(f, docRoot, cppTables, existingNotes));
    const byLower = new Map(parsed.map(f => [f.name.toLowerCase(), f]));

    // Add CoD2x-compatible aliases registered in code/gsc.cpp
    for (const { alias, target } of COD2X_ALIASES) {
        if (!cppTables.funcs.has(alias.toLowerCase()) || byLower.has(alias.toLowerCase())) {
            continue;
        }
        const base = byLower.get(target.toLowerCase());
        if (!base) {
            continue;
        }
        const aliasDesc = base.desc.replace(
            /\n\n\[📖 libcod doc\]/,
            `\n\n*libcod note:* CoD2x-compatible alias for \`${base.name}()\`.\n\n[📖 libcod doc]`
        );
        const entry = {
            ...base,
            name: alias,
            desc: aliasDesc,
            example: base.example.replace(new RegExp(`\\b${base.name}\\b`, 'g'), alias),
        };
        parsed.push(entry);
        byLower.set(alias.toLowerCase(), entry);
    }

    // Group by module and sort alphabetically
    const byModule = new Map();
    for (const fn of parsed) {
        let list = byModule.get(fn.module);
        if (!list) {
            list = [];
            byModule.set(fn.module, list);
        }
        list.push(fn);
    }
    const sortedModules = [...byModule.keys()].sort((a, b) => a.localeCompare(b));
    for (const mod of sortedModules) {
        byModule.get(mod).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    }

    // Build replacement CodFunctionsDefinitions.ts block
    const zkLines = [
        '// =================================================================================',
        '// zk_libcod additions - generated from /zk_libcod/doc/script_reference/libcod/',
        `// Source: https://github.com/ibuddieat/zk_libcod (${meta.sha}${meta.date ? ', ' + meta.date : ''})`,
        `// ${parsed.length} functions across ${sortedModules.length} modules`,
        '// =================================================================================',
        '',
    ];
    for (const mod of sortedModules) {
        const list = byModule.get(mod);
        zkLines.push(`// ---- ${mod} (${list.length} functions) ----`);
        zkLines.push('');
        for (const fn of list) {
            zkLines.push(formatDef(fn));
            zkLines.push('');
        }
    }

    // Build libcodFunctions.gsc test fixture
    const testLines = [
        '// =============================================================================',
        '// Every libcod function called with the correct callOn shape and the minimum',
        '// required argument count. Source of truth is src/CodFunctionsDefinitions.ts.',
        '//',
        '// Expected diagnostics: 0.',
        '//',
        '// If this file produces any diagnostic, a libcod entry has regressed (wrong',
        '// callOn flag, wrong required-arg count, or the function got renamed). The',
        '// failing diagnostic message will name the culprit.',
        '// =============================================================================',
        '',
        'main()',
        '{',
        '',
    ];
    for (const mod of sortedModules) {
        const list = byModule.get(mod);
        testLines.push(`    // ---- ${mod} (${list.length} functions) ----`);
        for (const fn of list) {
            const minArgs = fn.parameters.filter(p => !p.isCallOn && !p.isOptional).length;
            const argsStr = Array.from({ length: minArgs }, () => '1').join(', ');
            const prefix = fn.callOn ? 'self ' : '';
            testLines.push(`    ${prefix}${fn.name}(${argsStr});`);
        }
        testLines.push('');
    }
    testLines.push('}');
    testLines.push('');

    // Report summary
    const startIdx = defsSrc.indexOf('// =================================================================================\n// zk_libcod additions');
    const endIdx = defsSrc.indexOf('// =============================================================================\n// CoD2 MP + CoD2x functions');
    if (startIdx < 0 || endIdx < 0) {
        throw new Error('Could not locate zk_libcod section markers in src/CodFunctionsDefinitions.ts');
    }

    // Report any remaining undocumented entries in code/gsc.cpp
    const undocCpp = [...cppTables.funcs.values(), ...cppTables.methods.values()]
        .filter(e => !byLower.has(e.name.toLowerCase()));

    console.log(`zk_libcod repo: ${zkRepo} (${meta.sha}, ${meta.date})`);
    console.log(`Generated: ${parsed.length} functions across ${sortedModules.length} modules (${htmFiles.length} .htm + ${parsed.length - htmFiles.length} CoD2x aliases)`);
    console.log(`Undocumented in code/gsc.cpp (legacy/unsafe/voron-mysql): ${undocCpp.length}`);

    if (checkOnly) {
        console.log('Dry-run (--check): no files written.');
        return;
    }

    const updatedDefs = defsSrc.slice(0, startIdx) + zkLines.join('\n') + '\n\n' + defsSrc.slice(endIdx);
    fs.writeFileSync(DEFS_FILE, updatedDefs, 'utf8');
    fs.writeFileSync(TEST_GSC_FILE, testLines.join('\n'), 'utf8');
    console.log(`Updated ${path.relative(REPO_ROOT, DEFS_FILE)} and ${path.relative(REPO_ROOT, TEST_GSC_FILE)}`);
}

main();
