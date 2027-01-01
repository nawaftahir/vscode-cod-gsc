import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { GscFileParser } from '../GscFileParser';
import { GscFile } from '../GscFile';
import { GscGame } from '../GscConfig';
import { GscSignatureHelpProvider } from '../GscSignatureHelpProvider';
import * as tests from './Tests.test';

// Parse snippet with a single `|` cursor marker and compute SignatureHelp
function getHelpAtCursor(snippetWithCursor: string, game: GscGame = GscGame.CoD2MPZkLibcod): vscode.SignatureHelp | undefined {
    const markerIdx = snippetWithCursor.indexOf('|');
    assert.ok(markerIdx >= 0, 'Test snippet must contain a `|` cursor marker');
    assert.strictEqual(snippetWithCursor.indexOf('|', markerIdx + 1), -1, 'Test snippet must contain only one `|` marker');

    const content = snippetWithCursor.slice(0, markerIdx) + snippetWithCursor.slice(markerIdx + 1);
    const before = snippetWithCursor.slice(0, markerIdx);
    const lines = before.split('\n');
    const pos = new vscode.Position(lines.length - 1, lines[lines.length - 1].length);

    const gscData = GscFileParser.parse(content);
    const gscFile = new GscFile(gscData);
    gscFile.config.currentGame = game;
    return GscSignatureHelpProvider.getSignatureHelp(gscFile, pos);
}

function getParamSlice(sig: vscode.SignatureInformation, paramIndex: number): string {
    const param = sig.parameters[paramIndex];
    assert.ok(param, `Expected parameter at index ${paramIndex}`);
    assert.ok(Array.isArray(param.label), 'Parameter label should be a [start, end] offset tuple');
    return sig.label.slice(param.label[0], param.label[1]);
}

suite('GscSignatureHelpProvider', () => {

    test('Built-in stock CoD2 MP function and active parameter tracking', () => {
        const h0 = getHelpAtCursor('main() { d = distance(|a, b); }', GscGame.CoD2MP);
        assert.ok(h0);
        assert.strictEqual(h0.signatures[0].label, 'distance(point1, point2)');
        assert.strictEqual(h0.activeParameter, 0);
        assert.strictEqual(getParamSlice(h0.signatures[0], 0), 'point1');
        assert.strictEqual(getParamSlice(h0.signatures[0], 1), 'point2');

        const h1 = getHelpAtCursor('main() { d = distance(a, |b); }', GscGame.CoD2MP);
        assert.ok(h1);
        assert.strictEqual(h1.activeParameter, 1);
    });

    test('Variant override prefers zk_libcod signature over stock CoD2 MP', () => {
        const stock = getHelpAtCursor('main() { bulletTrace(a, b, true, self, |0); }', GscGame.CoD2MP);
        assert.ok(stock);
        assert.strictEqual(stock.signatures[0].parameters.length, 4);

        const libcod = getHelpAtCursor('main() { bulletTrace(a, b, true, self, |0); }', GscGame.CoD2MPZkLibcod);
        assert.ok(libcod);
        assert.strictEqual(libcod.signatures[0].parameters.length, 5);
        assert.strictEqual(libcod.activeParameter, 4);
        assert.strictEqual(getParamSlice(libcod.signatures[0], 4), '[contentMask]');
    });

    test('zk_libcod optional, variadic, new module, and alias functions', () => {
        const opt = getHelpAtCursor('main() { self enableBounce(0.5, |); }', GscGame.CoD2MPZkLibcod);
        assert.ok(opt);
        assert.strictEqual(opt.activeParameter, 1);
        assert.ok(opt.signatures[0].label.startsWith('entity enableBounce('));
        assert.strictEqual(getParamSlice(opt.signatures[0], 0), '[parallelBounce]');
        assert.strictEqual(getParamSlice(opt.signatures[0], 1), '[perpendicularBounce]');

        // Variadic printf clamps activeParameter to the variadic parameter
        const var0 = getHelpAtCursor('main() { printf(|"%s %d", a, b, c); }', GscGame.CoD2MPZkLibcod);
        assert.ok(var0);
        assert.strictEqual(var0.activeParameter, 0);

        const var4 = getHelpAtCursor('main() { printf("%s %d %f", a, b, |c); }', GscGame.CoD2MPZkLibcod);
        assert.ok(var4);
        assert.strictEqual(var4.activeParameter, 1);
        assert.strictEqual(getParamSlice(var4.signatures[0], 1), '[arguments, ...]');

        const graph = getHelpAtCursor('main() { g = graphCreate(true, |1024); }', GscGame.CoD2MPZkLibcod);
        assert.ok(graph);
        assert.strictEqual(graph.activeParameter, 1);

        const alias = getHelpAtCursor('main() { http_fetch("https://example.com", |"GET"); }', GscGame.CoD2MPZkLibcod);
        assert.ok(alias);
        assert.ok(alias.signatures[0].label.startsWith('http_fetch('));
        assert.strictEqual(alias.activeParameter, 1);
    });

    test('CoD2x variadic and method signatures', () => {
        const v = getHelpAtCursor('main() { matchSetData("k1", "v1", "k2", |"v2"); }', GscGame.CoD2MPCod2x);
        assert.ok(v);
        assert.strictEqual(v.activeParameter, 1);
        assert.strictEqual(getParamSlice(v.signatures[0], 1), 'value: string, ...');
        assert.ok(v.signatures[0].label.endsWith('-> bool'));

        const m = getHelpAtCursor('main() { ip = self getIp(|); }', GscGame.CoD2MPCod2x);
        assert.ok(m);
        assert.strictEqual(m.signatures[0].label, 'player getIp() -> string');
        assert.strictEqual(m.activeParameter, 0);
    });

    test('CallOn disambiguation for dual-form functions (iPrintLn)', () => {
        const onSelf = getHelpAtCursor('main() { self iPrintLn(|"hi"); }', GscGame.CoD2MP);
        assert.ok(onSelf);
        assert.ok(onSelf.signatures[0].label.startsWith('player iPrintLn('));

        const globalCall = getHelpAtCursor('main() { iPrintLn(|"hi"); }', GscGame.CoD2MP);
        assert.ok(globalCall);
        assert.ok(globalCall.signatures[0].label.startsWith('iPrintLn('));

        // Control flow `if (cond) iPrintLn(` is NOT a callOn
        const afterIf = getHelpAtCursor('main() { if (ready) iPrintLn(|"hi"); }', GscGame.CoD2MP);
        assert.ok(afterIf);
        assert.ok(afterIf.signatures[0].label.startsWith('iPrintLn('));

        // CoD1 cast `(int)iPrintLn(` is NOT a callOn
        const afterCast = getHelpAtCursor('main() { x = (int)iPrintLn(|"hi"); }', GscGame.CoD2MP);
        assert.ok(afterCast);
        assert.ok(afterCast.signatures[0].label.startsWith('iPrintLn('));

        // Chained call, array element, and struct field ARE callOn
        const chained = getHelpAtCursor('main() { getEnt("a", "b") iPrintLn(|"hi"); }', GscGame.CoD2MP);
        assert.ok(chained);
        assert.ok(chained.signatures[0].label.startsWith('player iPrintLn('));

        const arrElem = getHelpAtCursor('main() { players[0] iPrintLn(|"hi"); }', GscGame.CoD2MP);
        assert.ok(arrElem);
        assert.ok(arrElem.signatures[0].label.startsWith('player iPrintLn('));

        const structField = getHelpAtCursor('main() { self.default iPrintLn(|"hi"); }', GscGame.CoD2MP);
        assert.ok(structField);
        assert.ok(structField.signatures[0].label.startsWith('player iPrintLn('));
    });

    test('User-defined local functions with parameters and comments', () => {
        const code = `
// Adds three values
myAdd(a, /* second */ b, c)
{
    return a + b + c;
}

main()
{
    x = self thread myAdd(1, |2, 3);
}
`;
        const h = getHelpAtCursor(code, GscGame.CoD2MP);
        assert.ok(h);
        assert.strictEqual(h.signatures[0].label, 'myAdd(a, b, c)');
        assert.strictEqual(h.activeParameter, 1);
        assert.strictEqual(getParamSlice(h.signatures[0], 0), 'a');
        assert.strictEqual(getParamSlice(h.signatures[0], 1), 'b');
        assert.strictEqual(getParamSlice(h.signatures[0], 2), 'c');

        const paramDoc = h.signatures[0].parameters[1].documentation as vscode.MarkdownString;
        assert.ok(paramDoc && paramDoc.value.includes('second'));
        const fnDoc = h.signatures[0].documentation as vscode.MarkdownString;
        assert.ok(fnDoc && fnDoc.value.includes('Adds three values'));

        // Multiple definitions select the signature matching activeParameter
        const multiDef = getHelpAtCursor('dup() {} dup(x, y, z) {} main() { dup(1, |2); }', GscGame.UniversalGame);
        assert.ok(multiDef);
        assert.strictEqual(multiDef.signatures.length, 2);
        assert.strictEqual(multiDef.activeSignature, 1);
        assert.strictEqual(multiDef.activeParameter, 1);

        // Top-level global variable initializer call still triggers signature help
        const globalInit = getHelpAtCursor('CONST_DIST = distance(a, |b);', GscGame.UniversalGame);
        assert.ok(globalInit);
        assert.strictEqual(globalInit.signatures[0].label, 'distance(point1, point2)');
        assert.strictEqual(globalInit.activeParameter, 1);
    });

    test('Nested calls, vectors, arrays, strings, and incomplete typing', () => {
        // Inside inner call
        const inner = getHelpAtCursor(
            'outer(a, b, c) {} inner(x, y) {} main() { outer(inner(1, |2), 3); }',
            GscGame.CoD2MP
        );
        assert.ok(inner);
        assert.strictEqual(inner.signatures[0].label, 'inner(x, y)');
        assert.strictEqual(inner.activeParameter, 1);

        // Outer call after closed inner call
        const outerAfterInner = getHelpAtCursor(
            'outer(a, b, c) {} inner(x, y) {} main() { outer(inner(1, 2), |3); }',
            GscGame.CoD2MP
        );
        assert.ok(outerAfterInner);
        assert.strictEqual(outerAfterInner.signatures[0].label, 'outer(a, b, c)');
        assert.strictEqual(outerAfterInner.activeParameter, 1);

        // Vector literal inside argument must not shift outer param index
        const vecArg = getHelpAtCursor(
            'outer(a, b, c) {} main() { outer(a, (1, 2, |3), c); }',
            GscGame.CoD2MP
        );
        assert.ok(vecArg);
        assert.strictEqual(vecArg.signatures[0].label, 'outer(a, b, c)');
        assert.strictEqual(vecArg.activeParameter, 1);

        // Array indexing inside argument
        const arrArg = getHelpAtCursor(
            'outer(a, b, c) {} main() { outer(a, arr[|0], c); }',
            GscGame.CoD2MP
        );
        assert.ok(arrArg);
        assert.strictEqual(arrArg.signatures[0].label, 'outer(a, b, c)');
        assert.strictEqual(arrArg.activeParameter, 1);

        // Commas inside string argument must not advance activeParameter
        const inStr = getHelpAtCursor(
            'main() { printf("hello, world, |%s", x); }',
            GscGame.CoD2MPZkLibcod
        );
        assert.ok(inStr);
        assert.strictEqual(inStr.signatures[0].label.startsWith('printf('), true);
        assert.strictEqual(inStr.activeParameter, 0);

        // Incomplete unclosed call while actively typing
        const incomplete = getHelpAtCursor(
            'main()\n{\n    bulletTrace(start, end, |',
            GscGame.CoD2MPZkLibcod
        );
        assert.ok(incomplete);
        assert.strictEqual(incomplete.activeParameter, 2);
        assert.strictEqual(getParamSlice(incomplete.signatures[0], 2), 'hitCharacters');

        // Multi-line call
        const multiLine = getHelpAtCursor(
            'main()\n{\n    bulletTrace(\n        start,\n        end,\n        true,\n        |\n    );\n}',
            GscGame.CoD2MPZkLibcod
        );
        assert.ok(multiLine);
        assert.strictEqual(multiLine.activeParameter, 3);
        assert.strictEqual(getParamSlice(multiLine.signatures[0], 3), 'ignoreEntity');
    });

    test('Does not trigger on non-calls, definitions, keywords, comments, or strings', () => {
        // Top-level function definition and definitions below an unclosed brace
        assert.strictEqual(getHelpAtCursor('myFunc(a, |b) { return a; }'), undefined);
        assert.strictEqual(getHelpAtCursor('broken() {\n  x = 1;\n\ndistance(a, |b)\n{\n  return a;\n}'), undefined);
        assert.strictEqual(getHelpAtCursor('broken() {\n  x = 1;\n\ndistance(a, |b) {\n  return a;\n}'), undefined);
        // Developer block top-level function definition
        assert.strictEqual(getHelpAtCursor('/#\ndebugFn(a, |b) {}\n#/'), undefined);
        // Control flow statements
        assert.strictEqual(getHelpAtCursor('main() { if (a == |1) {} }'), undefined);
        assert.strictEqual(getHelpAtCursor('main() { while (|true) {} }'), undefined);
        assert.strictEqual(getHelpAtCursor('main() { for (i = 0; i < |10; i++) {} }'), undefined);
        assert.strictEqual(getHelpAtCursor('main() { switch (|x) {} }'), undefined);
        // Keyword calls
        assert.strictEqual(getHelpAtCursor('main() { self waittill(|"death"); }'), undefined);
        assert.strictEqual(getHelpAtCursor('main() { self notify(|"done"); }'), undefined);
        // Dynamic function pointer dereference (including nested inside outer call)
        assert.strictEqual(getHelpAtCursor('main() { self [[fn]](1, |2); }'), undefined);
        assert.strictEqual(getHelpAtCursor('outer(a, b) {} main() { outer(self [[fn]](1, |2), 3); }'), undefined);
        // Bare function pointer (including at file start) and struct field syntax
        assert.strictEqual(getHelpAtCursor('::distance(|1, 2);'), undefined);
        assert.strictEqual(getHelpAtCursor('main() { x = ::distance(|1, 2); }'), undefined);
        assert.strictEqual(getHelpAtCursor('main() { level.distance(|1, 2); }'), undefined);
        // Cursor outside parentheses
        assert.strictEqual(getHelpAtCursor('main() { distance|(a, b); }'), undefined);
        assert.strictEqual(getHelpAtCursor('main() { distance(a, b)|; }'), undefined);
        // Inside comments and strings outside calls
        assert.strictEqual(getHelpAtCursor('main() { // distance(a, |b)\n}'), undefined);
        assert.strictEqual(getHelpAtCursor('main() { /* distance(a, |b) */ }'), undefined);
        assert.strictEqual(getHelpAtCursor('main() { x = "distance(a, |b)"; }'), undefined);
    });

    test('Workspace integration: #include, path::func, and executeSignatureHelpProvider', async () => {
        await tests.activateExtension();

        // Built-in zk_libcod call via real VS Code command
        const uri = vscode.Uri.file(path.join(tests.testWorkspaceDir, 'GscAll.CoD2MPZkLibcod', 'optionalAndVariadic.gsc'));
        const doc = await vscode.workspace.openTextDocument(uri);

        const text = doc.getText();
        const graphOffset = text.indexOf('graphCreate(true, ') + 'graphCreate(true, '.length;
        const graphPos = doc.positionAt(graphOffset);

        const help = await vscode.commands.executeCommand<vscode.SignatureHelp>(
            'vscode.executeSignatureHelpProvider',
            uri,
            graphPos
        );
        assert.ok(help, 'Expected SignatureHelp from VS Code command');
        assert.ok(help.signatures.length >= 1);
        assert.ok(help.signatures[0].label.startsWith('graphCreate('));
        assert.strictEqual(help.activeParameter, 1);

        // Included function resolution via #include
        const incFile = await tests.loadGscFile(['GscAll.CoD2MP', 'scripts', 'DuplicateInclude.gsc']);
        const incDoc = await vscode.workspace.openTextDocument(incFile.uri);
        const incOffset = incDoc.getText().indexOf('func1(') + 'func1('.length;
        const incHelp = GscSignatureHelpProvider.getSignatureHelp(incFile, incDoc.positionAt(incOffset));
        assert.ok(incHelp, 'Expected SignatureHelp for #include function call');
        assert.strictEqual(incHelp.signatures[0].label, 'func1()');
        const incDocMd = incHelp.signatures[0].documentation as vscode.MarkdownString;
        assert.ok(incDocMd && incDocMd.value.includes('scripts/file.gsc'));

        // Single-segment external path::func call
        const extFile = await tests.loadGscFile(['GscAll.CoD2MP', 'functionUndefined.gsc']);
        const extDoc = await vscode.workspace.openTextDocument(extFile.uri);
        const extOffset = extDoc.getText().indexOf('functionUndefinedFuncs::func1(') + 'functionUndefinedFuncs::func1('.length;
        const extHelp = GscSignatureHelpProvider.getSignatureHelp(extFile, extDoc.positionAt(extOffset));
        assert.ok(extHelp, 'Expected SignatureHelp for single-segment external path::func call');
        assert.strictEqual(extHelp.signatures[0].label, 'func1()');

        // Multi-segment external folder\file::func call
        const refFile = await tests.loadGscFile(['GscFileReferences.1', 'LowerUpperCase.gsc']);
        const refDoc = await vscode.workspace.openTextDocument(refFile.uri);
        const refTarget = 'LowerUpperCaseFolder\\FunctionReferencesFile::funcName(';
        const refOffset = refDoc.getText().indexOf(refTarget) + refTarget.length;
        const refHelp = GscSignatureHelpProvider.getSignatureHelp(refFile, refDoc.positionAt(refOffset));
        assert.ok(refHelp, 'Expected SignatureHelp for multi-segment external path::func call');
        assert.strictEqual(refHelp.signatures[0].label, 'funcName()');
        const refDocMd = refHelp.signatures[0].documentation as vscode.MarkdownString;
        assert.ok(refDocMd && refDocMd.value.includes('FunctionReferencesFile.gsc'));
    });
});
