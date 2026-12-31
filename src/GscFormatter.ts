import * as vscode from 'vscode';
import { TokenType } from './GscFileParser';
import { GscConfig, ConfigFormattingBraceStyle } from './GscConfig';
import { Issues } from './Issues';
import { LoggerOutput } from './LoggerOutput';

const CONTROL_KEYWORDS = new Set(["if", "for", "while", "foreach", "else", "do", "switch"]);
const KEYWORDS_SPACE_BEFORE_PAREN = new Set(["if", "for", "while", "foreach", "switch", "return"]);
const NON_VALUE_KEYWORDS = new Set([
    "if", "else", "for", "while", "foreach", "switch", "case", "default",
    "return", "thread", "wait", "do", "in", "breakpoint", "waittill",
    "waittillmatch", "waittillframeend", "endon", "notify",
]);

function isIdentStart(c: number): boolean {
    return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
}

function isIdentPart(c: number): boolean {
    return isIdentStart(c) || (c >= 48 && c <= 57);
}

function isDigit(c: number): boolean {
    return c >= 48 && c <= 57;
}

function isSpace(c: number): boolean {
    return c === 32 || c === 9 || c === 12 || c === 11 || c === 13 || c === 10;
}

function trimRight(s: string): string {
    let end = s.length;
    while (end > 0 && isSpace(s.charCodeAt(end - 1))) {
        end--;
    }
    return end === s.length ? s : s.slice(0, end);
}

function trimAscii(s: string): string {
    let start = 0;
    let end = s.length;
    while (start < end && isSpace(s.charCodeAt(start))) {
        start++;
    }
    while (end > start && isSpace(s.charCodeAt(end - 1))) {
        end--;
    }
    return start === 0 && end === s.length ? s : s.slice(start, end);
}

/*
 * Line-by-line GSC formatter.
 * Works on physical lines rather than rebuilding from a whole-file token stream
 * so stacked comments, commented-out code, strings, and manual alignment stay intact.
 */
export class GscFormatter implements vscode.DocumentFormattingEditProvider, vscode.DocumentRangeFormattingEditProvider {

    static async activate(context: vscode.ExtensionContext) {
        LoggerOutput.log("[GscFormatter] Activating");
        const provider = new GscFormatter();
        context.subscriptions.push(
            vscode.languages.registerDocumentFormattingEditProvider('gsc', provider),
            vscode.languages.registerDocumentRangeFormattingEditProvider('gsc', provider)
        );
    }

    public async provideDocumentFormattingEdits(
        document: vscode.TextDocument,
        options: vscode.FormattingOptions,
        _token: vscode.CancellationToken
    ): Promise<vscode.TextEdit[] | undefined> {
        try {
            LoggerOutput.log("[GscFormatter] Formatting document", vscode.workspace.asRelativePath(document.uri));

            const content = document.getText();
            const braceStyle = GscConfig.getFormattingBraceStyle(document.uri);
            const formatted = GscFormatter.formatContent(content, options, braceStyle);

            const edit = GscFormatter.computeMinimalEdit(content, formatted);
            if (!edit) {
                return [];
            }

            const range = new vscode.Range(
                document.positionAt(edit.startOffset),
                document.positionAt(edit.endOffset)
            );
            return [vscode.TextEdit.replace(range, edit.newText)];
        } catch (error) {
            Issues.handleError(error);
            return [];
        }
    }

    public async provideDocumentRangeFormattingEdits(
        document: vscode.TextDocument,
        range: vscode.Range,
        options: vscode.FormattingOptions,
        _token: vscode.CancellationToken
    ): Promise<vscode.TextEdit[] | undefined> {
        try {
            const startLine = range.start.line;
            // Exclude the end line when the selection stops at column 0
            let endLine = range.end.line;
            if (endLine > startLine && range.end.character === 0) {
                endLine--;
            }
            LoggerOutput.log(`[GscFormatter] Formatting range ${startLine}-${endLine}`, vscode.workspace.asRelativePath(document.uri));

            const braceStyle = GscConfig.getFormattingBraceStyle(document.uri);
            const formatted = GscFormatter.formatRange(document.getText(), startLine, endLine, options, braceStyle);

            const replaceRange = new vscode.Range(startLine, 0, endLine, document.lineAt(endLine).text.length);
            if (formatted === document.getText(replaceRange)) {
                return [];
            }
            return [vscode.TextEdit.replace(replaceRange, formatted)];
        } catch (error) {
            Issues.handleError(error);
            return [];
        }
    }

    public static computeMinimalEdit(
        original: string,
        formatted: string
    ): { startOffset: number; endOffset: number; newText: string } | undefined {
        if (original === formatted) {
            return undefined;
        }
        const origLen = original.length;
        const fmtLen = formatted.length;
        const minLen = origLen < fmtLen ? origLen : fmtLen;

        let prefix = 0;
        while (prefix < minLen && original.charCodeAt(prefix) === formatted.charCodeAt(prefix)) {
            prefix++;
        }

        let suffix = 0;
        const maxSuffix = minLen - prefix;
        while (
            suffix < maxSuffix &&
            original.charCodeAt(origLen - 1 - suffix) === formatted.charCodeAt(fmtLen - 1 - suffix)
        ) {
            suffix++;
        }

        // Keep CRLF and UTF-16 surrogate pairs intact across edit boundaries
        if (prefix > 0) {
            const prev = original.charCodeAt(prefix - 1);
            const origCur = prefix < origLen ? original.charCodeAt(prefix) : 0;
            const fmtCur = prefix < fmtLen ? formatted.charCodeAt(prefix) : 0;
            const splitsCrlf = prev === 13 && (origCur === 10 || fmtCur === 10);
            const splitsSurrogate = prev >= 0xd800 && prev <= 0xdbff &&
                ((origCur >= 0xdc00 && origCur <= 0xdfff) || (fmtCur >= 0xdc00 && fmtCur <= 0xdfff));
            if (splitsCrlf || splitsSurrogate) {
                prefix--;
            }
        }
        if (suffix > 0) {
            const origEnd = origLen - suffix;
            const fmtEnd = fmtLen - suffix;
            const cur = original.charCodeAt(origEnd);
            const origPrev = origEnd > 0 ? original.charCodeAt(origEnd - 1) : 0;
            const fmtPrev = fmtEnd > 0 ? formatted.charCodeAt(fmtEnd - 1) : 0;
            const splitsCrlf = cur === 10 && (origPrev === 13 || fmtPrev === 13);
            const splitsSurrogate = cur >= 0xdc00 && cur <= 0xdfff &&
                ((origPrev >= 0xd800 && origPrev <= 0xdbff) || (fmtPrev >= 0xd800 && fmtPrev <= 0xdbff));
            if (splitsCrlf || splitsSurrogate) {
                suffix--;
            }
        }

        return {
            startOffset: prefix,
            endOffset: origLen - suffix,
            newText: formatted.slice(prefix, fmtLen - suffix),
        };
    }

    public static formatContent(
        content: string,
        options: vscode.FormattingOptions,
        braceStyle: ConfigFormattingBraceStyle = ConfigFormattingBraceStyle.Allman
    ): string {
        if (content.length === 0) {
            return content;
        }

        const hasBom = content.charCodeAt(0) === 0xfeff;
        const body = hasBom ? content.slice(1) : content;
        if (body.length === 0) {
            return content;
        }

        const eol = body.includes("\r\n") ? "\r\n" : "\n";
        const indentUnit = options.insertSpaces ? " ".repeat(options.tabSize) : "\t";
        const rawLines = body.split(/\r?\n/);

        // Re-space first, apply brace layout second, and indent last for idempotency
        const respaced = GscFormatter.respaceLines(rawLines);

        let styled = respaced;
        if (braceStyle === ConfigFormattingBraceStyle.Allman) {
            styled = GscFormatter.toAllman(respaced);
        } else if (braceStyle === ConfigFormattingBraceStyle.KnR) {
            styled = GscFormatter.toKnR(respaced);
        }

        const indented = GscFormatter.indentLinesWithMeta(styled, indentUnit);

        /*
         * Collapse blank runs to one, drop blank lines at block edges, and trim
         * leading/trailing blank lines. Block-comment interiors stay verbatim.
         */
        const finalLines: IndentedLine[] = [];
        let blanks = 0;
        for (let i = 0; i < indented.length; i++) {
            const entry = indented[i];
            if (entry.startedInBlock) {
                blanks = 0;
                finalLines.push(entry);
                continue;
            }
            if (entry.text === "") {
                const prevKept = finalLines[finalLines.length - 1];
                const afterOpen = prevKept !== undefined && prevKept.endsWithOpenBrace;
                let j = i + 1;
                while (j < indented.length && !indented[j].startedInBlock && indented[j].text === "") {
                    j++;
                }
                const next = j < indented.length ? indented[j] : undefined;
                const beforeClose = next !== undefined && next.startsWithCloseBrace;
                if (afterOpen || beforeClose) {
                    continue;
                }
                if (++blanks <= 1) {
                    finalLines.push(entry);
                }
            } else {
                blanks = 0;
                finalLines.push(entry);
            }
        }
        while (finalLines.length > 0 && !finalLines[0].startedInBlock && finalLines[0].text === "") {
            finalLines.shift();
        }
        // Always trim trailing empty lines so unclosed block comments stay idempotent
        while (finalLines.length > 0 && finalLines[finalLines.length - 1].text === "") {
            finalLines.pop();
        }

        if (finalLines.length === 0) {
            return hasBom ? "\uFEFF" : "";
        }
        const out: string[] = new Array(finalLines.length);
        for (let i = 0; i < finalLines.length; i++) {
            out[i] = finalLines[i].text;
        }
        return (hasBom ? "\uFEFF" : "") + out.join(eol) + eol;
    }

    public static formatRange(
        content: string,
        startLine: number,
        endLine: number,
        options: vscode.FormattingOptions,
        braceStyle: ConfigFormattingBraceStyle = ConfigFormattingBraceStyle.Allman
    ): string {
        const hasBom = content.charCodeAt(0) === 0xfeff;
        const body = hasBom ? content.slice(1) : content;
        const eol = body.includes("\r\n") ? "\r\n" : "\n";
        const indentUnit = options.insertSpaces ? " ".repeat(options.tabSize) : "\t";
        const lines = body.split(/\r?\n/);

        startLine = Math.max(0, startLine);
        endLine = Math.min(lines.length - 1, endLine);
        if (startLine > endLine) {
            return "";
        }

        // Seed depth state from preceding lines without formatting their text
        const state = GscFormatter.newIndentState();
        for (let i = 0; i < startLine; i++) {
            GscFormatter.advanceIndentState(state, lines[i]);
        }
        const seedInBlock = state.inBlock;

        const selection = lines.slice(startLine, endLine + 1);
        const respaced = GscFormatter.respaceLines(selection, seedInBlock);

        let styled = respaced;
        if (braceStyle === ConfigFormattingBraceStyle.Allman) {
            styled = GscFormatter.toAllman(respaced, seedInBlock);
        } else if (braceStyle === ConfigFormattingBraceStyle.KnR) {
            styled = GscFormatter.toKnR(respaced, seedInBlock);
        }

        const out: string[] = new Array(styled.length);
        for (let i = 0; i < styled.length; i++) {
            out[i] = GscFormatter.indentLineWithMeta(state, styled[i], indentUnit).text;
        }
        return (hasBom && startLine === 0 ? "\uFEFF" : "") + out.join(eol);
    }

    private static respaceLines(rawLines: string[], seedInBlock = false): string[] {
        const res: string[] = new Array(rawLines.length);
        let inBlock = seedInBlock;
        for (let i = 0; i < rawLines.length; i++) {
            const rawLine = rawLines[i];
            const info = GscFormatter.analyzeLine(rawLine, inBlock, false);
            const startedInBlock = inBlock;
            inBlock = info.endsInBlockComment;

            if (info.isBlank) {
                res[i] = "";
                continue;
            }
            if (startedInBlock) {
                res[i] = info.trimmedEnd;
                continue;
            }
            if (info.isCommentOnly || !info.respaceable) {
                res[i] = info.trimmed;
                continue;
            }

            if (info.commentAt >= 0) {
                const codeRaw = rawLine.slice(0, info.commentAt);
                const codeEnd = trimRight(codeRaw).length;
                const code = trimAscii(codeRaw.slice(0, codeEnd));
                const respaced = GscFormatter.respaceCode(code);
                const gap = codeRaw.slice(codeEnd);
                const comment = rawLine.slice(info.commentAt);
                res[i] = respaced + (respaced.length > 0 ? (gap.length > 0 ? gap : " ") : "") + comment;
            } else {
                res[i] = GscFormatter.respaceCode(info.trimmed);
            }
        }
        return res;
    }

    private static indentLinesWithMeta(lines: string[], indentUnit: string, state: IndentState = GscFormatter.newIndentState()): IndentedLine[] {
        const out: IndentedLine[] = new Array(lines.length);
        for (let i = 0; i < lines.length; i++) {
            out[i] = GscFormatter.indentLineWithMeta(state, lines[i], indentUnit);
        }
        return out;
    }

    private static newIndentState(): IndentState {
        return {
            stack: [],
            inBlock: false,
            pendingSwitchBrace: false,
            pendingControlHeader: false,
            parenCarry: 0,
            prevContinuesExpr: false,
        };
    }

    private static advanceIndentState(state: IndentState, line: string): void {
        const info = GscFormatter.analyzeLine(line, state.inBlock, state.pendingSwitchBrace);
        const startedInBlock = state.inBlock;
        state.inBlock = info.endsInBlockComment;
        state.pendingSwitchBrace = info.endsExpectingSwitchBrace;

        if (info.isBlank) {
            return;
        }
        if (startedInBlock) {
            if (info.codeStarted) {
                if (info.startsWithOpenBrace) {
                    const t = state.stack[state.stack.length - 1];
                    if (t !== undefined && t.virtual) {
                        state.stack.pop();
                    }
                }
                const fw = info.firstWord.toLowerCase();
                const isLabel = fw === "case" || fw === "default";
                GscFormatter.updateStateAfterLine(state, info, isLabel);
            }
            return;
        }

        const stack = state.stack;
        if (info.startsWithOpenBrace) {
            const t = stack[stack.length - 1];
            if (t !== undefined && t.virtual) {
                stack.pop();
            }
        }

        const firstWordLower = info.firstWord.toLowerCase();
        const isLabel = firstWordLower === "case" || firstWordLower === "default";
        GscFormatter.updateStateAfterLine(state, info, isLabel);
    }

    private static indentLineWithMeta(state: IndentState, line: string, indentUnit: string): IndentedLine {
        const info = GscFormatter.analyzeLine(line, state.inBlock, state.pendingSwitchBrace);
        const startedInBlock = state.inBlock;
        state.inBlock = info.endsInBlockComment;
        state.pendingSwitchBrace = info.endsExpectingSwitchBrace;

        if (info.isBlank) {
            return { text: "", startedInBlock: false, endsWithOpenBrace: false, startsWithCloseBrace: false };
        }
        if (startedInBlock) {
            // Keep block-comment line text verbatim, but track braces if code follows */
            if (info.codeStarted) {
                if (info.startsWithOpenBrace) {
                    const t = state.stack[state.stack.length - 1];
                    if (t !== undefined && t.virtual) {
                        state.stack.pop();
                    }
                }
                const fw = info.firstWord.toLowerCase();
                const isLabel = fw === "case" || fw === "default";
                GscFormatter.updateStateAfterLine(state, info, isLabel);
            }
            return {
                text: info.trimmedEnd,
                startedInBlock: true,
                endsWithOpenBrace: info.endsWithOpenBrace,
                startsWithCloseBrace: false,
            };
        }

        const stack = state.stack;
        if (info.startsWithOpenBrace) {
            const t = stack[stack.length - 1];
            if (t !== undefined && t.virtual) {
                stack.pop();
            }
        }

        const firstWordLower = info.firstWord.toLowerCase();
        const isLabel = firstWordLower === "case" || firstWordLower === "default";
        const continuation = (info.leadingClosers === 0 && (state.parenCarry > 0 || state.prevContinuesExpr)) ? 1 : 0;
        const indentLevel = GscFormatter.indentForLine(stack, info.leadingClosers, isLabel) + continuation;
        const out = indentLevel > 0 ? indentUnit.repeat(indentLevel) + info.trimmed : info.trimmed;

        GscFormatter.updateStateAfterLine(state, info, isLabel);

        return {
            text: out,
            startedInBlock: false,
            endsWithOpenBrace: info.endsWithOpenBrace,
            startsWithCloseBrace: info.startsWithCloseBrace,
        };
    }

    private static updateStateAfterLine(state: IndentState, info: AnalyzedLine, isLabel: boolean): void {
        const stack = state.stack;
        state.parenCarry = Math.max(0, state.parenCarry + info.openDelta);
        if (!info.isCommentOnly) {
            state.prevContinuesExpr = info.endsMidExpr;
        }

        // Update switch case indent when a label opens a brace ("case 1: {" vs "case 1: do {")
        if (isLabel && info.realNetBraceDelta > 0) {
            const prevTop = stack[stack.length - 1];
            if (prevTop !== undefined && prevTop.isSwitch) {
                prevTop.caseOpen = !info.isBracedCase;
            }
        }

        GscFormatter.applyBraces(stack, info);

        if (info.hasRealCloseBrace && info.lastCodeChar === 125) {
            state.parenCarry = 0;
            state.pendingControlHeader = false;
        }

        const top = stack[stack.length - 1];
        if (isLabel && top !== undefined && top.isSwitch) {
            top.caseOpen = true;
        }

        if (info.isCommentOnly) {
            return;
        }

        if (info.isBracelessHeader) {
            state.pendingControlHeader = false;
            stack.push({ isSwitch: false, caseOpen: false, virtual: true });
            return;
        }

        // Control header whose condition wraps onto later lines (e.g. multi-line if)
        if (!state.pendingControlHeader && state.parenCarry > 0 && info.realNetBraceDelta <= 0 &&
            CONTROL_KEYWORDS.has(info.controlWord.toLowerCase())) {
            state.pendingControlHeader = true;
            return;
        }

        if (state.pendingControlHeader) {
            if (state.parenCarry === 0) {
                state.pendingControlHeader = false;
                if (!info.hasRealOpenBrace && !info.endsMidExpr && info.lastCodeChar !== 59) {
                    stack.push({ isSwitch: false, caseOpen: false, virtual: true });
                    return;
                }
            } else {
                return;
            }
        }

        if (state.parenCarry === 0 && !state.prevContinuesExpr) {
            while (stack.length > 0 && stack[stack.length - 1].virtual) {
                stack.pop();
            }
        }
    }

    // Brace style

    private static splitCodeComment(line: string, inBlock: boolean): SplitLine {
        const n = line.length;
        let i = 0;
        let blk = inBlock;
        let str = false;
        let commentAt = -1;
        let hasInlineBlock = false;
        let indentEnd = 0;
        while (indentEnd < n && isSpace(line.charCodeAt(indentEnd))) {
            indentEnd++;
        }

        while (i < n) {
            const c = line.charCodeAt(i);
            const c2 = i + 1 < n ? line.charCodeAt(i + 1) : 0;
            if (blk) {
                if (c === 42 && c2 === 47) { blk = false; i += 2; continue; }
                i++; continue;
            }
            if (str) {
                if (c === 13 || c === 10) { break; }
                if (c === 92 && (c2 === 92 || c2 === 34)) { i += 2; continue; }
                if (c === 34) { str = false; }
                i++; continue;
            }
            if (c === 47 && c2 === 47) { commentAt = i; break; }
            if (c === 47 && c2 === 42) { hasInlineBlock = true; blk = true; i += 2; continue; }
            if ((c === 47 && c2 === 35) || (c === 35 && c2 === 47)) { i += 2; continue; }
            if (c === 34) { str = true; i++; continue; }
            i++;
        }

        const indent = indentEnd > 0 ? line.slice(0, indentEnd) : "";
        const codeRaw = commentAt >= 0 ? line.slice(0, commentAt) : line;
        const code = trimAscii(codeRaw);
        const comment = commentAt >= 0 ? line.slice(commentAt) : "";
        const transformable = !inBlock && !hasInlineBlock && !str && code.length > 0;
        return { indent, code, comment, startedInBlock: inBlock, endsInBlock: blk, transformable };
    }

    private static toAllman(lines: string[], seedInBlock = false): string[] {
        const res: string[] = [];
        let inBlock = seedInBlock;
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const s = GscFormatter.splitCodeComment(line, inBlock);
            inBlock = s.endsInBlock;
            if (!s.transformable) {
                res.push(line);
                continue;
            }

            let cur = s.code;
            const pieces: string[] = [];

            const closeElse = /^(\}+)[ \t\f\v\r\n]*else\b/i.exec(cur);
            if (closeElse) {
                pieces.push(s.indent + closeElse[1]);
                cur = trimAscii(cur.slice(closeElse[1].length));
            }

            let trailingOpens = 0;
            while (cur.length > 1 && cur.charCodeAt(cur.length - 1) === 123) {
                const header = trimRight(cur.slice(0, -1));
                if (header.length === 0) {
                    break;
                }
                trailingOpens++;
                cur = header;
            }
            if (trailingOpens > 0) {
                pieces.push(s.indent + cur);
                for (let k = 0; k < trailingOpens; k++) {
                    const isLast = k === trailingOpens - 1;
                    pieces.push(s.indent + "{" + (isLast && s.comment ? " " + s.comment : ""));
                }
            } else {
                pieces.push(s.indent + cur + (s.comment ? " " + s.comment : ""));
            }

            if (pieces.length === 1 && pieces[0] === s.indent + s.code + (s.comment ? " " + s.comment : "")) {
                res.push(line);
            } else {
                res.push(...pieces);
            }
        }
        return res;
    }

    private static toKnR(lines: string[], seedInBlock = false): string[] {
        const res: string[] = [];
        const resMeta: SplitLine[] = [];
        let inBlock = seedInBlock;
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const s = GscFormatter.splitCodeComment(line, inBlock);
            inBlock = s.endsInBlock;
            if (!s.transformable) {
                res.push(line);
                resMeta.push(s);
                continue;
            }

            if (s.code === "{" && !s.comment) {
                const idx = GscFormatter.lastNonBlank(res);
                if (idx >= 0) {
                    const prev = resMeta[idx];
                    if (prev.transformable && !prev.startedInBlock && !prev.endsInBlock && !prev.comment &&
                        (/\)[ \t\f\v\r\n]*$/.test(prev.code) || /(?:^|[ \t\f\v\r\n});])(else|do)$/i.test(prev.code))) {
                        res.length = idx + 1;
                        resMeta.length = idx + 1;
                        res[idx] = trimRight(res[idx]) + " {";
                        prev.code = prev.code + " {";
                        continue;
                    }
                }
                res.push(line);
                resMeta.push(s);
                continue;
            }

            if (/^else\b/i.test(s.code) && !s.comment) {
                const idx = GscFormatter.lastNonBlank(res);
                if (idx >= 0) {
                    const prev = resMeta[idx];
                    if (prev.transformable && !prev.startedInBlock && !prev.endsInBlock && !prev.comment && prev.code === "}") {
                        res.length = idx + 1;
                        resMeta.length = idx + 1;
                        res[idx] = trimRight(res[idx]) + " " + s.code;
                        prev.code = prev.code + " " + s.code;
                        continue;
                    }
                }
                res.push(line);
                resMeta.push(s);
                continue;
            }

            res.push(line);
            resMeta.push(s);
        }
        return res;
    }

    private static lastNonBlank(lines: string[]): number {
        for (let i = lines.length - 1; i >= 0; i--) {
            if (trimAscii(lines[i]).length > 0) {
                return i;
            }
        }
        return -1;
    }

    // Spacing

    public static respaceCode(code: string): string {
        if (code.length === 0) {
            return "";
        }

        const tokens = GscFormatter.tokenizeLine(code);
        if (tokens === null || tokens.length === 0) {
            return code;
        }

        let result = code.slice(0, tokens[0].end);
        let ternaryDepth = 0;
        const firstWord = tokens[0].type === TokenType.Keyword
            ? code.slice(tokens[0].start, tokens[0].end).toLowerCase()
            : "";
        let expectingLabelColon = firstWord === "case" || firstWord === "default";

        for (let i = 1; i < tokens.length; i++) {
            const prev = tokens[i - 1];
            const cur = tokens[i];

            if (cur.type === TokenType.QuestionMark) {
                ternaryDepth++;
            } else if (cur.type === TokenType.Keyword && !GscFormatter.isMemberOrPath(tokens, i)) {
                const len = cur.end - cur.start;
                if (len === 4 || len === 7) {
                    const w = code.slice(cur.start, cur.end).toLowerCase();
                    if (w === "case" || w === "default") {
                        expectingLabelColon = true;
                    }
                }
            }
            let curIsLabelColon = false;
            if (cur.type === TokenType.Colon) {
                if (ternaryDepth > 0) {
                    ternaryDepth--;
                } else if (expectingLabelColon) {
                    curIsLabelColon = true;
                    expectingLabelColon = false;
                }
            }

            const wantSpace = GscFormatter.wantSpaceBetween(prev, cur, tokens, code, i, curIsLabelColon);
            const ws = code.slice(prev.end, cur.start);
            const isAlignment = ws.length >= 2 || ws.indexOf("\t") !== -1;
            const separator = wantSpace ? (isAlignment ? ws : " ") : "";
            result += separator + code.slice(cur.start, cur.end);
        }

        const last = tokens[tokens.length - 1];
        if (last.end < code.length) {
            result += code.slice(last.end);
        }
        return result;
    }

    /*
     * Lightweight single-line tokenizer without vscode.Range allocations.
     * Returns null on comments or unclosed strings so the caller keeps the line verbatim.
     */
    private static tokenizeLine(code: string): LineToken[] | null {
        const n = code.length;
        const tokens: LineToken[] = [];
        let i = 0;

        while (i < n) {
            const c = code.charCodeAt(i);
            if (isSpace(c)) {
                i++;
                continue;
            }
            const c2 = i + 1 < n ? code.charCodeAt(i + 1) : 0;

            if (c === 47) { // /
                if (c2 === 47 || c2 === 42) { return null; }
                if (c2 === 35) { tokens.push({ type: TokenType.DeveloperStart, start: i, end: i + 2 }); i += 2; continue; }
                if (c2 === 61) { tokens.push({ type: TokenType.Assignment2, start: i, end: i + 2 }); i += 2; continue; }
                tokens.push({ type: TokenType.Operator, start: i, end: i + 1 });
                i++;
                continue;
            }

            if (c === 35) { // #
                if (c2 === 47) { tokens.push({ type: TokenType.DeveloperEnd, start: i, end: i + 2 }); i += 2; continue; }
                if (isIdentStart(c2)) {
                    let j = i + 2;
                    while (j < n && isIdentPart(code.charCodeAt(j))) { j++; }
                    tokens.push({ type: TokenType.Preprocessor, start: i, end: j });
                    i = j;
                    continue;
                }
                if (c2 === 34) {
                    const end = GscFormatter.scanStringEnd(code, i + 1);
                    if (end < 0) { return null; }
                    tokens.push({ type: TokenType.CvarString, start: i, end });
                    i = end;
                    continue;
                }
                tokens.push({ type: TokenType.Hashtag, start: i, end: i + 1 });
                i++;
                continue;
            }

            if (c === 34) { // "
                const end = GscFormatter.scanStringEnd(code, i);
                if (end < 0) { return null; }
                tokens.push({ type: TokenType.String, start: i, end });
                i = end;
                continue;
            }

            if (c === 38) { // &
                if (c2 === 34) {
                    const end = GscFormatter.scanStringEnd(code, i + 1);
                    if (end < 0) { return null; }
                    tokens.push({ type: TokenType.LocalizedString, start: i, end });
                    i = end;
                    continue;
                }
                if (c2 === 61) { tokens.push({ type: TokenType.Assignment2, start: i, end: i + 2 }); i += 2; continue; }
                if (c2 === 38) { tokens.push({ type: TokenType.Operator, start: i, end: i + 2 }); i += 2; continue; }
                tokens.push({ type: TokenType.Operator, start: i, end: i + 1 });
                i++;
                continue;
            }

            if (isIdentStart(c)) {
                let j = i + 1;
                while (j < n && isIdentPart(code.charCodeAt(j))) { j++; }
                tokens.push({ type: TokenType.Keyword, start: i, end: j });
                i = j;
                continue;
            }

            if (isDigit(c)) {
                let j = i + 1;
                while (j < n && isDigit(code.charCodeAt(j))) { j++; }
                if (j < n && code.charCodeAt(j) === 46) {
                    j++;
                    while (j < n && isDigit(code.charCodeAt(j))) { j++; }
                }
                tokens.push({ type: TokenType.Number, start: i, end: j });
                i = j;
                continue;
            }

            switch (c) {
                case 44: tokens.push({ type: TokenType.ParameterSeparator, start: i, end: i + 1 }); i++; continue;
                case 123: tokens.push({ type: TokenType.ScopeStart, start: i, end: i + 1 }); i++; continue;
                case 125: tokens.push({ type: TokenType.ScopeEnd, start: i, end: i + 1 }); i++; continue;
                case 40: tokens.push({ type: TokenType.ExpressionStart, start: i, end: i + 1 }); i++; continue;
                case 41: tokens.push({ type: TokenType.ExpressionEnd, start: i, end: i + 1 }); i++; continue;
                case 91: tokens.push({ type: TokenType.ArrayStart, start: i, end: i + 1 }); i++; continue;
                case 93: tokens.push({ type: TokenType.ArrayEnd, start: i, end: i + 1 }); i++; continue;
                case 92: tokens.push({ type: TokenType.PathSeparator, start: i, end: i + 1 }); i++; continue;
                case 63: tokens.push({ type: TokenType.QuestionMark, start: i, end: i + 1 }); i++; continue;
                case 59: tokens.push({ type: TokenType.Semicolon, start: i, end: i + 1 }); i++; continue;
                case 126: tokens.push({ type: TokenType.OperatorLeft, start: i, end: i + 1 }); i++; continue;
                case 46: // .
                    if (isDigit(c2)) {
                        let j = i + 2;
                        while (j < n && isDigit(code.charCodeAt(j))) { j++; }
                        tokens.push({ type: TokenType.Number, start: i, end: j });
                        i = j;
                    } else {
                        tokens.push({ type: TokenType.Structure, start: i, end: i + 1 });
                        i++;
                    }
                    continue;
                case 58: // :
                    if (c2 === 58) {
                        tokens.push({ type: TokenType.FunctionPointer, start: i, end: i + 2 });
                        i += 2;
                    } else {
                        tokens.push({ type: TokenType.Colon, start: i, end: i + 1 });
                        i++;
                    }
                    continue;
                case 43: // +
                case 45: // -
                    if (c2 === 61) {
                        tokens.push({ type: TokenType.Assignment2, start: i, end: i + 2 });
                        i += 2;
                    } else if (c2 === c) {
                        tokens.push({ type: TokenType.Assignment3, start: i, end: i + 2 });
                        i += 2;
                    } else {
                        tokens.push({ type: TokenType.Operator, start: i, end: i + 1 });
                        i++;
                    }
                    continue;
                case 42: // *
                case 37: // %
                case 94: // ^
                    if (c2 === 61) {
                        tokens.push({ type: TokenType.Assignment2, start: i, end: i + 2 });
                        i += 2;
                    } else {
                        tokens.push({ type: TokenType.Operator, start: i, end: i + 1 });
                        i++;
                    }
                    continue;
                case 124: // |
                    if (c2 === 61) {
                        tokens.push({ type: TokenType.Assignment2, start: i, end: i + 2 });
                        i += 2;
                    } else if (c2 === 124) {
                        tokens.push({ type: TokenType.Operator, start: i, end: i + 2 });
                        i += 2;
                    } else {
                        tokens.push({ type: TokenType.Operator, start: i, end: i + 1 });
                        i++;
                    }
                    continue;
                case 60: // <
                case 62: // >
                    if (c2 === 61 || c2 === c) {
                        tokens.push({ type: TokenType.Operator, start: i, end: i + 2 });
                        i += 2;
                    } else {
                        tokens.push({ type: TokenType.Operator, start: i, end: i + 1 });
                        i++;
                    }
                    continue;
                case 33: // !
                    if (c2 === 61) {
                        tokens.push({ type: TokenType.Operator, start: i, end: i + 2 });
                        i += 2;
                    } else {
                        tokens.push({ type: TokenType.OperatorLeft, start: i, end: i + 1 });
                        i++;
                    }
                    continue;
                case 61: // =
                    if (c2 === 61) {
                        tokens.push({ type: TokenType.Operator, start: i, end: i + 2 });
                        i += 2;
                    } else {
                        tokens.push({ type: TokenType.Assignment, start: i, end: i + 1 });
                        i++;
                    }
                    continue;
                default:
                    tokens.push({ type: TokenType.Unknown, start: i, end: i + 1 });
                    i++;
                    continue;
            }
        }
        return tokens;
    }

    private static scanStringEnd(code: string, quoteIndex: number): number {
        const n = code.length;
        let j = quoteIndex + 1;
        while (j < n) {
            const c = code.charCodeAt(j);
            if (c === 13 || c === 10) {
                return -1;
            }
            if (c === 92) {
                const next = j + 1 < n ? code.charCodeAt(j + 1) : 0;
                if (next === 92 || next === 34) {
                    j += 2;
                    continue;
                }
            }
            if (c === 34) {
                return j + 1;
            }
            j++;
        }
        return -1;
    }

    private static wantSpaceBetween(
        prev: LineToken,
        cur: LineToken,
        tokens: LineToken[],
        code: string,
        i: number,
        curIsLabelColon: boolean
    ): boolean {
        const L = prev.type;
        const R = cur.type;
        const curFirst = code.charCodeAt(cur.start);

        if (R === TokenType.Semicolon) { return false; }
        if (R === TokenType.ParameterSeparator) { return false; }
        if (R === TokenType.ExpressionEnd || R === TokenType.ArrayEnd) { return false; }
        if (L === TokenType.ScopeStart && R === TokenType.ScopeEnd) { return false; }
        if (L === TokenType.ScopeEnd && R === TokenType.ScopeEnd) { return false; }
        if (R === TokenType.Structure) {
            // Avoid merging an integer and a dot into a float (e.g. "1 ." -> "1.")
            if (L === TokenType.Number) {
                const dotIdx = code.indexOf(".", prev.start);
                if (dotIdx === -1 || dotIdx >= prev.end) {
                    return true;
                }
            }
            return false;
        }
        if (R === TokenType.PathSeparator) { return false; }

        if (R === TokenType.FunctionPointer) {
            if (L === TokenType.Keyword && (
                GscFormatter.isMemberOrPath(tokens, i - 1) ||
                !NON_VALUE_KEYWORDS.has(code.slice(prev.start, prev.end).toLowerCase())
            )) {
                return false;
            }
            if (L === TokenType.ExpressionStart || L === TokenType.ExpressionEnd ||
                L === TokenType.ArrayStart || L === TokenType.ArrayEnd) {
                return false;
            }
            return true;
        }

        if (R === TokenType.Assignment3) {
            if ((L === TokenType.Keyword && (
                GscFormatter.isMemberOrPath(tokens, i - 1) ||
                !NON_VALUE_KEYWORDS.has(code.slice(prev.start, prev.end).toLowerCase())
            )) ||
                L === TokenType.ExpressionEnd || L === TokenType.ArrayEnd) {
                return false;
            }
        }
        if (R === TokenType.Colon && curIsLabelColon) {
            // Avoid merging two colons into "::"
            if (L === TokenType.Colon) { return true; }
            return false;
        }

        if (L === TokenType.ExpressionStart || L === TokenType.ArrayStart) { return false; }
        if (L === TokenType.Structure) {
            // Avoid merging a dot and digits into a float (e.g. ". 1" -> ".1")
            return isDigit(curFirst);
        }
        if (L === TokenType.PathSeparator) { return false; }
        if (L === TokenType.FunctionPointer) { return false; }
        if (L === TokenType.OperatorLeft) {
            // Avoid merging "!" and "=" into "!="
            if (code.charCodeAt(prev.start) === 33 && curFirst === 61) {
                return true;
            }
            return false;
        }

        // Unary +/- and %xanim attach to their operand; binary modulo keeps spaces
        if (L === TokenType.Operator && prev.end - prev.start === 1) {
            const opChar = code.charCodeAt(prev.start);
            if ((opChar === 45 || opChar === 43) && GscFormatter.isUnary(tokens, code, i - 1)) {
                // Keep space before strings or for spaced leading +/- continuations (e.g. "+ b")
                if (R === TokenType.String || R === TokenType.LocalizedString || R === TokenType.CvarString) {
                    return true;
                }
                if (i - 1 === 0 && cur.start > prev.end) {
                    return true;
                }
                // Keep space if adjoining would merge into ++, --, +=, or -=
                if (curFirst === opChar || curFirst === 61) {
                    return true;
                }
                return false;
            }
            if (opChar === 37 && R === TokenType.Keyword && GscFormatter.isUnary(tokens, code, i - 1)) {
                if (i - 1 === 0 && cur.start > prev.end) {
                    return true;
                }
                return false;
            }
        }

        if (L === TokenType.Assignment3 && GscFormatter.isUnary(tokens, code, i - 1)) {
            if (curFirst === 43 || curFirst === 45 || curFirst === 61) {
                return true;
            }
            return false;
        }

        if (R === TokenType.ExpressionStart) {
            if (L === TokenType.Keyword) {
                if (GscFormatter.isMemberOrPath(tokens, i - 1)) {
                    return false;
                }
                return KEYWORDS_SPACE_BEFORE_PAREN.has(code.slice(prev.start, prev.end).toLowerCase());
            }
            if (L === TokenType.ExpressionEnd || L === TokenType.ArrayEnd) {
                return false;
            }
        }

        if (R === TokenType.ArrayStart) {
            // Keep space before [[func]]() dereference (e.g. self [[level.cb]]())
            const isFuncDeref = i + 1 < tokens.length &&
                tokens[i + 1].type === TokenType.ArrayStart;
            if (!isFuncDeref && (
                (L === TokenType.Keyword && (
                    GscFormatter.isMemberOrPath(tokens, i - 1) ||
                    !NON_VALUE_KEYWORDS.has(code.slice(prev.start, prev.end).toLowerCase())
                )) ||
                L === TokenType.ExpressionEnd || L === TokenType.ArrayEnd
            )) {
                return false;
            }
        }

        if (L === TokenType.Preprocessor) {
            return R !== TokenType.ExpressionStart;
        }

        return true;
    }

    private static isMemberOrPath(tokens: LineToken[], idx: number): boolean {
        if (idx <= 0) {
            return false;
        }
        const prevType = tokens[idx - 1].type;
        return prevType === TokenType.Structure ||
            prevType === TokenType.PathSeparator ||
            prevType === TokenType.FunctionPointer;
    }

    private static isUnary(tokens: LineToken[], code: string, idx: number): boolean {
        // Postfix ++/-- produces a value; developer markers /# #/ are transparent
        while (idx > 0 && (
            tokens[idx - 1].type === TokenType.Assignment3 ||
            tokens[idx - 1].type === TokenType.DeveloperStart ||
            tokens[idx - 1].type === TokenType.DeveloperEnd
        )) {
            idx--;
        }
        if (idx === 0) {
            return true;
        }
        const p = tokens[idx - 1];
        switch (p.type) {
            case TokenType.Number:
            case TokenType.String:
            case TokenType.LocalizedString:
            case TokenType.CvarString:
            case TokenType.ExpressionEnd:
            case TokenType.ArrayEnd:
                return false;
            case TokenType.Keyword:
                if (GscFormatter.isMemberOrPath(tokens, idx - 1)) {
                    return false;
                }
                return NON_VALUE_KEYWORDS.has(code.slice(p.start, p.end).toLowerCase());
            default:
                return true;
        }
    }

    // Indentation depth model

    private static applyBraces(stack: Frame[], info: AnalyzedLine): void {
        for (let i = 0; i < info.braces.length; i++) {
            const ev = info.braces[i];
            if (ev.open) {
                stack.push({ isSwitch: ev.isSwitch, caseOpen: false, virtual: false });
            } else {
                while (stack.length > 0 && stack[stack.length - 1].virtual) {
                    stack.pop();
                }
                if (stack.length > 0) {
                    stack.pop();
                }
            }
        }
    }

    private static countCaseOpen(frames: Frame[], limit: number): number {
        let count = 0;
        for (let i = 0; i < limit; i++) {
            const f = frames[i];
            if (f.isSwitch && f.caseOpen) {
                count++;
            }
        }
        return count;
    }

    private static indentForLine(stack: Frame[], leadingClosers: number, isLabel: boolean): number {
        if (leadingClosers > 0) {
            let realToClose = leadingClosers;
            let idx = stack.length;
            while (idx > 0 && realToClose > 0) {
                idx--;
                if (!stack[idx].virtual) {
                    realToClose--;
                }
            }
            return idx + GscFormatter.countCaseOpen(stack, idx);
        }

        const top = stack[stack.length - 1];
        let indent = stack.length + GscFormatter.countCaseOpen(stack, stack.length);
        if (isLabel && top !== undefined && top.isSwitch && top.caseOpen) {
            indent -= 1;
        }
        return Math.max(0, indent);
    }

    // Line scanner

    private static analyzeLine(line: string, inBlockComment: boolean, pendingSwitchBrace: boolean): AnalyzedLine {
        const n = line.length;
        let i = 0;

        let inBlock = inBlockComment;
        let inString = false;

        let firstSig = -1;
        let firstSigChar = 0;
        let firstCodeChar = 0;
        let firstWord = "";
        let lastStmtWord = "";
        let hasOpenAfterClose = false;
        let canStartStmt = true;
        let expectingLabelColon = false;
        let justAfterLabelColon = false;
        let isBracedCase = false;
        let codeStarted = false;
        let sawNonCloser = false;
        let leadingClosers = 0;
        let parenDepth = 0;
        let bracketDepth = 0;
        let ternaryDepth = 0;
        let openDelta = 0;
        let lastCodeChar = 0;
        let endsMidExpr = false;
        let pendingSwitch = pendingSwitchBrace;
        let commentAt = -1;
        let hasInlineBlockComment = false;
        let hasRealOpenBrace = false;
        let hasRealCloseBrace = false;
        let realNetBraceDelta = 0;

        const braces: BraceEvent[] = [];

        while (i < n) {
            const c = line.charCodeAt(i);
            const c2 = i + 1 < n ? line.charCodeAt(i + 1) : 0;

            if (inBlock) {
                if (c === 42 && c2 === 47) {
                    inBlock = false;
                    i += 2;
                    continue;
                }
                i++;
                continue;
            }

            if (inString) {
                if (c === 13 || c === 10) {
                    inString = false;
                    i++;
                    continue;
                }
                if (c === 92 && (c2 === 92 || c2 === 34)) {
                    i += 2;
                    continue;
                }
                if (c === 34) {
                    inString = false;
                    lastCodeChar = 34;
                }
                i++;
                continue;
            }

            if (c === 47 && c2 === 47) { // //
                if (firstSig < 0) { firstSig = i; firstSigChar = 47; }
                commentAt = i;
                break;
            }
            if (c === 47 && c2 === 42) { // /*
                if (firstSig < 0) { firstSig = i; firstSigChar = 47; }
                hasInlineBlockComment = true;
                inBlock = true;
                i += 2;
                continue;
            }

            // Developer blocks /# ... #/ act like braces for indentation
            if (c === 47 && c2 === 35) {
                if (firstSig < 0) { firstSig = i; firstSigChar = 47; }
                if (firstCodeChar === 0) { firstCodeChar = 47; }
                braces.push({ open: true, isSwitch: false });
                if (parenDepth === 0 && bracketDepth === 0) {
                    hasOpenAfterClose = true;
                    canStartStmt = true;
                }
                justAfterLabelColon = false;
                codeStarted = true;
                sawNonCloser = true;
                endsMidExpr = false;
                i += 2;
                continue;
            }
            if (c === 35 && c2 === 47) {
                if (firstSig < 0) { firstSig = i; firstSigChar = 35; }
                if (firstCodeChar === 0) { firstCodeChar = 35; }
                braces.push({ open: false, isSwitch: false });
                if (parenDepth === 0 && bracketDepth === 0) {
                    hasOpenAfterClose = false;
                    lastStmtWord = "";
                    canStartStmt = true;
                }
                if (!sawNonCloser) { leadingClosers++; }
                justAfterLabelColon = false;
                codeStarted = true;
                endsMidExpr = false;
                i += 2;
                continue;
            }

            if (c === 34) { // "
                if (firstSig < 0) { firstSig = i; firstSigChar = 34; }
                if (firstCodeChar === 0) { firstCodeChar = 34; }
                justAfterLabelColon = false;
                codeStarted = true;
                sawNonCloser = true;
                inString = true;
                lastCodeChar = 34;
                canStartStmt = false;
                endsMidExpr = false;
                i++;
                continue;
            }

            if ((c === 38 || c === 35) && c2 === 34) { // &" or #"
                if (firstSig < 0) { firstSig = i; firstSigChar = c; }
                if (firstCodeChar === 0) { firstCodeChar = c; }
                justAfterLabelColon = false;
                codeStarted = true;
                sawNonCloser = true;
                inString = true;
                lastCodeChar = 34;
                canStartStmt = false;
                endsMidExpr = false;
                i += 2;
                continue;
            }

            if (isSpace(c)) {
                i++;
                continue;
            }

            if (firstSig < 0) { firstSig = i; firstSigChar = c; }
            if (firstCodeChar === 0) { firstCodeChar = c; }

            if (isIdentStart(c) || (c === 35 && isIdentStart(c2))) {
                let j = i + 1;
                while (j < n && isIdentPart(line.charCodeAt(j))) {
                    j++;
                }
                const word = line.slice(i, j);
                const wordLower = word.toLowerCase();
                // Capture first word even after leading } so "} else" is detected
                if (firstWord === "" && !sawNonCloser) {
                    firstWord = word;
                }
                if (lastStmtWord === "") {
                    lastStmtWord = word;
                }
                if (canStartStmt) {
                    if (wordLower === "switch") {
                        let k = j;
                        while (k < n && isSpace(line.charCodeAt(k))) {
                            k++;
                        }
                        const nextC = k < n ? line.charCodeAt(k) : 0;
                        const nextC2 = k + 1 < n ? line.charCodeAt(k + 1) : 0;
                        if (k === n || nextC === 40 || (nextC === 47 && (nextC2 === 47 || nextC2 === 42))) {
                            pendingSwitch = true;
                        }
                    } else if (wordLower === "case" || wordLower === "default") {
                        expectingLabelColon = true;
                    }
                    canStartStmt = wordLower === "else" || wordLower === "do";
                } else {
                    canStartStmt = false;
                }
                justAfterLabelColon = false;
                codeStarted = true;
                sawNonCloser = true;
                lastCodeChar = line.charCodeAt(j - 1);
                endsMidExpr = false;
                i = j;
                continue;
            }

            if (c === 40) { parenDepth++; openDelta++; justAfterLabelColon = false; codeStarted = true; sawNonCloser = true; lastCodeChar = 40; canStartStmt = false; endsMidExpr = false; i++; continue; }
            if (c === 41) { if (parenDepth > 0) { parenDepth--; } openDelta--; justAfterLabelColon = false; codeStarted = true; sawNonCloser = true; lastCodeChar = 41; canStartStmt = parenDepth === 0 && bracketDepth === 0; endsMidExpr = false; i++; continue; }
            if (c === 91) { bracketDepth++; openDelta++; justAfterLabelColon = false; codeStarted = true; sawNonCloser = true; lastCodeChar = 91; canStartStmt = false; endsMidExpr = false; i++; continue; }
            if (c === 93) { if (bracketDepth > 0) { bracketDepth--; } openDelta--; justAfterLabelColon = false; codeStarted = true; sawNonCloser = true; lastCodeChar = 93; canStartStmt = false; endsMidExpr = false; i++; continue; }

            if (c === 123) { // {
                if (justAfterLabelColon) {
                    isBracedCase = true;
                }
                justAfterLabelColon = false;
                braces.push({ open: true, isSwitch: pendingSwitch });
                pendingSwitch = false;
                hasRealOpenBrace = true;
                realNetBraceDelta++;
                hasOpenAfterClose = true;
                canStartStmt = true;
                codeStarted = true;
                sawNonCloser = true;
                lastCodeChar = 123;
                endsMidExpr = false;
                i++;
                continue;
            }
            if (c === 125) { // }
                justAfterLabelColon = false;
                braces.push({ open: false, isSwitch: false });
                hasRealCloseBrace = true;
                realNetBraceDelta--;
                hasOpenAfterClose = false;
                lastStmtWord = "";
                canStartStmt = true;
                if (!sawNonCloser) { leadingClosers++; }
                codeStarted = true;
                lastCodeChar = 125;
                endsMidExpr = false;
                i++;
                continue;
            }

            justAfterLabelColon = false;
            codeStarted = true;
            sawNonCloser = true;
            canStartStmt = false;

            switch (c) {
                case 43: // +
                case 45: // -
                    if (c2 === c) {
                        lastCodeChar = c;
                        endsMidExpr = false;
                        i += 2;
                    } else if (c2 === 61) {
                        lastCodeChar = 61;
                        endsMidExpr = true;
                        i += 2;
                    } else {
                        lastCodeChar = c;
                        endsMidExpr = true;
                        i++;
                    }
                    continue;
                case 42: // *
                case 47: // /
                case 37: // %
                case 94: // ^
                    if (c2 === 61) {
                        lastCodeChar = 61;
                        endsMidExpr = true;
                        i += 2;
                    } else {
                        lastCodeChar = c;
                        endsMidExpr = true;
                        i++;
                    }
                    continue;
                case 38: // &
                case 124: // |
                case 60: // <
                case 62: // >
                    if (c2 === 61 || c2 === c) {
                        lastCodeChar = c2;
                        endsMidExpr = true;
                        i += 2;
                    } else {
                        lastCodeChar = c;
                        endsMidExpr = true;
                        i++;
                    }
                    continue;
                case 61: // =
                    lastCodeChar = 61;
                    endsMidExpr = true;
                    i += (c2 === 61 ? 2 : 1);
                    continue;
                case 33: // !
                    if (c2 === 61) {
                        lastCodeChar = 61;
                        endsMidExpr = true;
                        i += 2;
                    } else {
                        lastCodeChar = 33;
                        endsMidExpr = false;
                        i++;
                    }
                    continue;
                case 46: // .
                    endsMidExpr = !isDigit(lastCodeChar);
                    lastCodeChar = 46;
                    i++;
                    continue;
                case 58: // :
                    if (c2 === 58) {
                        lastCodeChar = 58;
                        endsMidExpr = true;
                        i += 2;
                    } else {
                        lastCodeChar = 58;
                        if (ternaryDepth > 0) {
                            ternaryDepth--;
                            endsMidExpr = true;
                        } else if (expectingLabelColon) {
                            expectingLabelColon = false;
                            endsMidExpr = false;
                            if (parenDepth === 0 && bracketDepth === 0) {
                                lastStmtWord = "";
                                canStartStmt = true;
                                justAfterLabelColon = true;
                            }
                        } else {
                            endsMidExpr = true;
                        }
                        i++;
                    }
                    continue;
                case 59: // ;
                    pendingSwitch = false;
                    expectingLabelColon = false;
                    if (parenDepth === 0 && bracketDepth === 0) {
                        lastStmtWord = "";
                        canStartStmt = true;
                    }
                    lastCodeChar = 59;
                    endsMidExpr = false;
                    i++;
                    continue;
                case 44: // ,
                    lastCodeChar = c;
                    endsMidExpr = true;
                    i++;
                    continue;
                case 63: // ?
                    ternaryDepth++;
                    lastCodeChar = c;
                    endsMidExpr = true;
                    i++;
                    continue;
                default:
                    lastCodeChar = c;
                    endsMidExpr = false;
                    i++;
                    continue;
            }
        }

        const trimmed = trimAscii(line);
        const isBlank = firstSig < 0 && !inBlockComment;
        const isCommentOnly = !codeStarted && !isBlank && !inBlockComment;
        const controlWord = !hasOpenAfterClose && realNetBraceDelta <= 0 && lastCodeChar !== 125
            ? lastStmtWord
            : "";
        const isBracelessHeader =
            codeStarted &&
            controlWord.length > 0 &&
            !endsMidExpr &&
            parenDepth === 0 &&
            bracketDepth === 0 &&
            lastCodeChar !== 59 &&
            CONTROL_KEYWORDS.has(controlWord.toLowerCase());

        return {
            trimmedEnd: trimRight(line),
            trimmed,
            isBlank,
            isCommentOnly,
            codeStarted,
            respaceable: codeStarted && !inBlockComment && !hasInlineBlockComment,
            commentAt,
            startsWithOpenBrace: firstCodeChar === 123,
            endsWithOpenBrace: codeStarted && lastCodeChar === 123,
            startsWithCloseBrace: firstSigChar === 125,
            hasRealOpenBrace,
            hasRealCloseBrace,
            realNetBraceDelta,
            lastCodeChar,
            endsMidExpr,
            isBracelessHeader,
            isBracedCase,
            endsInBlockComment: inBlock,
            endsExpectingSwitchBrace: pendingSwitch,
            leadingClosers,
            firstWord,
            controlWord,
            braces,
            openDelta,
        };
    }
}

interface LineToken {
    type: TokenType;
    start: number;
    end: number;
}

interface Frame {
    isSwitch: boolean;
    caseOpen: boolean;
    virtual: boolean;
}

interface IndentState {
    stack: Frame[];
    inBlock: boolean;
    pendingSwitchBrace: boolean;
    pendingControlHeader: boolean;
    parenCarry: number;
    prevContinuesExpr: boolean;
}

interface IndentedLine {
    text: string;
    startedInBlock: boolean;
    endsWithOpenBrace: boolean;
    startsWithCloseBrace: boolean;
}

interface SplitLine {
    indent: string;
    code: string;
    comment: string;
    startedInBlock: boolean;
    endsInBlock: boolean;
    transformable: boolean;
}

interface BraceEvent {
    open: boolean;
    isSwitch: boolean;
}

interface AnalyzedLine {
    trimmedEnd: string;
    trimmed: string;
    isBlank: boolean;
    isCommentOnly: boolean;
    codeStarted: boolean;
    respaceable: boolean;
    commentAt: number;
    startsWithOpenBrace: boolean;
    endsWithOpenBrace: boolean;
    startsWithCloseBrace: boolean;
    hasRealOpenBrace: boolean;
    hasRealCloseBrace: boolean;
    realNetBraceDelta: number;
    lastCodeChar: number;
    endsMidExpr: boolean;
    isBracelessHeader: boolean;
    isBracedCase: boolean;
    endsInBlockComment: boolean;
    endsExpectingSwitchBrace: boolean;
    leadingClosers: number;
    firstWord: string;
    controlWord: string;
    braces: BraceEvent[];
    openDelta: number;
}
