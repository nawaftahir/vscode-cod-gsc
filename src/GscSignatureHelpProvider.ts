import * as vscode from 'vscode';
import { GscFiles } from './GscFiles';
import { GscFile } from './GscFile';
import { GscToken, TokenType } from './GscFileParser';
import { CodFunction, CodFunctionParameter } from './CodFunction';
import { CodFunctions } from './CodFunctions';
import { GscConfig } from './GscConfig';
import { GscFunction, GscFunctionDefinition, GscFunctions } from './GscFunctions';
import { Issues } from './Issues';
import { LoggerOutput } from './LoggerOutput';

export interface ActiveCallContext {
    name: string;
    path: string;
    hasCallOn: boolean;
    paramIndex: number;
}

const NON_CALL_KEYWORDS = new Set([
    'if', 'else', 'for', 'foreach', 'while', 'do', 'switch', 'case', 'default',
    'return', 'break', 'continue', 'thread', 'wait', 'waittillframeend',
    'waittill', 'waittillmatch', 'endon', 'notify', 'breakpoint',
    'true', 'false', 'undefined'
]);

const CONTROL_HEADER_KEYWORDS = new Set([
    'if', 'for', 'foreach', 'while', 'switch'
]);

const CAST_TYPE_KEYWORDS = new Set([
    'int', 'float', 'bool', 'string'
]);

export class GscSignatureHelpProvider implements vscode.SignatureHelpProvider {

    static async activate(context: vscode.ExtensionContext) {
        LoggerOutput.log("[GscSignatureHelpProvider] Activating");

        context.subscriptions.push(
            vscode.languages.registerSignatureHelpProvider(
                'gsc',
                new GscSignatureHelpProvider(),
                '(',
                ','
            )
        );
    }

    public async provideSignatureHelp(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken
    ): Promise<vscode.SignatureHelp | undefined> {
        try {
            if (token.isCancellationRequested) {
                return undefined;
            }
            const gscFile = await GscFiles.getFileData(document.uri, true, "provide signature help");
            return GscSignatureHelpProvider.getSignatureHelp(gscFile, position);
        } catch (error) {
            Issues.handleError(error);
            return undefined;
        }
    }

    public static getSignatureHelp(gscFile: GscFile, position: vscode.Position): vscode.SignatureHelp | undefined {
        const call = GscSignatureHelpProvider.findActiveCall(gscFile.data.root.tokensAll, position);
        if (!call) {
            return undefined;
        }

        const signatures: vscode.SignatureInformation[] = [];
        let isVariadic = false;

        // Resolve user-defined functions first (local, #include, or external path::func)
        const userDefs = GscSignatureHelpProvider.resolveUserDefinitions(gscFile, call);
        if (userDefs.length > 0) {
            for (const def of userDefs) {
                signatures.push(GscSignatureHelpProvider.buildUserSignature(def, gscFile.uri));
            }
        } else if (call.path === "") {
            const isUniversal = GscConfig.isUniversalGame(gscFile.config.currentGame);
            const lookupGame = isUniversal ? undefined : gscFile.config.currentGame;

            let codFunc = CodFunctions.getByName(call.name, call.hasCallOn, lookupGame);
            if (!codFunc) {
                codFunc = CodFunctions.getByName(call.name, undefined, lookupGame);
            }
            if (codFunc) {
                signatures.push(GscSignatureHelpProvider.buildCodSignature(codFunc, isUniversal));
                const callParams = codFunc.parameters.filter(p => !p.isCallOn);
                isVariadic = callParams.length > 0 && callParams[callParams.length - 1].isVariableLength;
            }
        }

        if (signatures.length === 0) {
            return undefined;
        }

        const help = new vscode.SignatureHelp();
        help.signatures = signatures;

        // When multiple definitions exist, prefer the first signature that accepts the active parameter
        let activeSig = 0;
        if (signatures.length > 1) {
            const matchingIdx = signatures.findIndex(s => call.paramIndex < s.parameters.length);
            if (matchingIdx >= 0) {
                activeSig = matchingIdx;
            }
        }
        help.activeSignature = activeSig;

        const paramCount = signatures[activeSig].parameters.length;
        if (paramCount === 0 && signatures.length === 1) {
            help.activeParameter = 0;
        } else if (isVariadic && call.paramIndex >= paramCount) {
            help.activeParameter = paramCount - 1;
        } else {
            help.activeParameter = call.paramIndex;
        }

        return help;
    }

    private static resolveUserDefinitions(gscFile: GscFile, call: ActiveCallContext): GscFunctionDefinition[] {
        const defs = GscFunctions.getFunctionDefinitions(gscFile, { name: call.name, path: call.path });
        if (defs && defs.length > 0) {
            return defs;
        }
        // Fallback for standalone files outside a workspace folder
        if (!gscFile.workspaceFolder && call.path === "") {
            return GscFunctions.getLocalFunctionDefinitions(gscFile, call.name).map(func => ({
                func,
                uri: gscFile.uri,
                reason: ""
            }));
        }
        return [];
    }

    /*
     * Scan backwards from the cursor across tokenized GSC tokens to locate the
     * innermost enclosing function call and count top-level commas for it.
     * Using tokens skips commas/parens inside strings and comments automatically
     * and works on incomplete calls while typing.
     */
    public static findActiveCall(tokens: GscToken[], position: vscode.Position): ActiveCallContext | undefined {
        const lastIdx = GscSignatureHelpProvider.findLastTokenBeforePosition(tokens, position);
        if (lastIdx < 0) {
            return undefined;
        }

        let parenDepth = 0;
        let bracketDepth = 0;
        let commaCount = 0;

        for (let i = lastIdx; i >= 0; i--) {
            const t = tokens[i];
            switch (t.type) {
                case TokenType.ExpressionEnd:
                    parenDepth++;
                    break;

                case TokenType.ExpressionStart:
                    if (parenDepth > 0) {
                        parenDepth--;
                        break;
                    }
                    if (bracketDepth > 0) {
                        break;
                    }

                    // Dynamic function pointer call like [[fn]](a, b) cannot be resolved statically
                    if (i > 0 && tokens[i - 1].type === TokenType.ArrayEnd) {
                        return undefined;
                    }

                    const target = GscSignatureHelpProvider.parseCallTarget(tokens, i);
                    if (target) {
                        // Exclude top-level function definitions and definitions followed by `{`
                        if (GscSignatureHelpProvider.isTopLevelDefinitionHeader(tokens, target.targetStartIdx) ||
                            GscSignatureHelpProvider.isFollowedByScopeStart(tokens, i)) {
                            return undefined;
                        }
                        return {
                            name: target.name,
                            path: target.path,
                            hasCallOn: target.hasCallOn,
                            paramIndex: commaCount
                        };
                    }

                    // Enclosing non-call parens such as (a + b) or vector (0, 0, 1): keep scanning outward
                    commaCount = 0;
                    break;

                case TokenType.ArrayEnd:
                    bracketDepth++;
                    break;

                case TokenType.ArrayStart:
                    if (bracketDepth > 0) {
                        bracketDepth--;
                    } else {
                        // Cursor is inside an array index expression within an outer argument
                        commaCount = 0;
                    }
                    break;

                case TokenType.ParameterSeparator:
                    if (parenDepth === 0 && bracketDepth === 0) {
                        commaCount++;
                    }
                    break;

                case TokenType.Semicolon:
                case TokenType.ScopeStart:
                case TokenType.ScopeEnd:
                    if (parenDepth === 0 && bracketDepth === 0) {
                        return undefined;
                    }
                    break;
            }
        }

        return undefined;
    }

    private static findLastTokenBeforePosition(tokens: GscToken[], position: vscode.Position): number {
        let lo = 0;
        let hi = tokens.length - 1;
        let ans = -1;
        while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            if (tokens[mid].range.start.isBefore(position)) {
                ans = mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        return ans;
    }

    private static parseCallTarget(
        tokens: GscToken[],
        openParenIdx: number
    ): { name: string; path: string; hasCallOn: boolean; targetStartIdx: number } | undefined {
        const nameIdx = openParenIdx - 1;
        if (nameIdx < 0) {
            return undefined;
        }

        const nameToken = tokens[nameIdx];
        if (nameToken.type !== TokenType.Keyword) {
            return undefined;
        }
        if (NON_CALL_KEYWORDS.has(nameToken.name.toLowerCase())) {
            return undefined;
        }
        if (nameIdx >= 1 && tokens[nameIdx - 1].type === TokenType.Structure) {
            return undefined;
        }

        let targetStartIdx = nameIdx;
        let callPath = "";

        // Check for external path::func( syntax
        if (nameIdx >= 1 && tokens[nameIdx - 1].type === TokenType.FunctionPointer) {
            const fpToken = tokens[nameIdx - 1];
            const pathParts: string[] = [];
            let j = nameIdx - 2;
            let lastWasKeyword = false;

            while (j >= 0) {
                const tok = tokens[j];
                if (tok.range.start.line !== fpToken.range.start.line) {
                    break;
                }
                if (tok.type === TokenType.Keyword) {
                    if (lastWasKeyword) {
                        break;
                    }
                    pathParts.push(tok.name);
                    lastWasKeyword = true;
                    targetStartIdx = j;
                    j--;
                } else if (tok.type === TokenType.PathSeparator) {
                    pathParts.push(tok.name);
                    lastWasKeyword = false;
                    targetStartIdx = j;
                    j--;
                } else {
                    break;
                }
            }

            if (pathParts.length > 0) {
                pathParts.reverse();
                callPath = pathParts.join("");
            } else {
                // Bare ::func( is a function pointer, not a call
                return undefined;
            }
        }

        const hasCallOn = GscSignatureHelpProvider.detectCallOn(tokens, targetStartIdx);
        return { name: nameToken.name, path: callPath, hasCallOn, targetStartIdx };
    }

    private static detectCallOn(tokens: GscToken[], targetStartIdx: number): boolean {
        let prevIdx = targetStartIdx - 1;
        if (prevIdx >= 0 && tokens[prevIdx].type === TokenType.Keyword && tokens[prevIdx].name.toLowerCase() === 'thread') {
            prevIdx--;
        }
        if (prevIdx < 0) {
            return false;
        }

        const prev = tokens[prevIdx];
        if (prev.type === TokenType.Keyword) {
            if (prevIdx >= 1 && tokens[prevIdx - 1].type === TokenType.Structure) {
                return true;
            }
            return !NON_CALL_KEYWORDS.has(prev.name.toLowerCase());
        }
        if (prev.type === TokenType.ArrayEnd) {
            return true;
        }
        if (prev.type === TokenType.ExpressionEnd) {
            // Distinguish control-flow headers (`if (cond) func()`) and CoD1 casts (`(int)func()`) from chained calls
            const matchIdx = GscSignatureHelpProvider.findMatchingOpenParen(tokens, prevIdx);
            if (matchIdx > 0 && tokens[matchIdx - 1].type === TokenType.Keyword) {
                if (CONTROL_HEADER_KEYWORDS.has(tokens[matchIdx - 1].name.toLowerCase())) {
                    return false;
                }
            }
            if (matchIdx >= 0 && prevIdx - matchIdx === 2 &&
                tokens[matchIdx + 1].type === TokenType.Keyword &&
                CAST_TYPE_KEYWORDS.has(tokens[matchIdx + 1].name.toLowerCase())) {
                return false;
            }
            return true;
        }
        return false;
    }

    private static findMatchingOpenParen(tokens: GscToken[], closeParenIdx: number): number {
        let depth = 0;
        for (let i = closeParenIdx; i >= 0; i--) {
            if (tokens[i].type === TokenType.ExpressionEnd) {
                depth++;
            } else if (tokens[i].type === TokenType.ExpressionStart) {
                depth--;
                if (depth === 0) {
                    return i;
                }
            }
        }
        return -1;
    }

    private static isTopLevelDefinitionHeader(tokens: GscToken[], targetStartIdx: number): boolean {
        if (GscSignatureHelpProvider.getBraceDepth(tokens, targetStartIdx) !== 0) {
            return false;
        }
        if (targetStartIdx === 0) {
            return true;
        }
        const prevType = tokens[targetStartIdx - 1].type;
        return prevType === TokenType.ScopeEnd ||
            prevType === TokenType.Semicolon ||
            prevType === TokenType.DeveloperStart ||
            prevType === TokenType.DeveloperEnd;
    }

    private static getBraceDepth(tokens: GscToken[], beforeIdx: number): number {
        let depth = 0;
        for (let i = 0; i < beforeIdx; i++) {
            if (tokens[i].type === TokenType.ScopeStart) {
                depth++;
            } else if (tokens[i].type === TokenType.ScopeEnd && depth > 0) {
                depth--;
            }
        }
        return depth;
    }

    private static isFollowedByScopeStart(tokens: GscToken[], openParenIdx: number): boolean {
        let depth = 0;
        for (let i = openParenIdx; i < tokens.length; i++) {
            const t = tokens[i].type;
            if (t === TokenType.ExpressionStart) {
                depth++;
            } else if (t === TokenType.ExpressionEnd) {
                depth--;
                if (depth === 0) {
                    return i + 1 < tokens.length && tokens[i + 1].type === TokenType.ScopeStart;
                }
            } else if (t === TokenType.ScopeStart || t === TokenType.ScopeEnd || t === TokenType.Semicolon) {
                return false;
            }
        }
        return false;
    }

    private static buildCodSignature(func: CodFunction, showSupportedGames: boolean): vscode.SignatureInformation {
        const callOnParam = func.parameters.find(p => p.isCallOn);
        const callParams = func.parameters.filter(p => !p.isCallOn);

        let label = callOnParam ? `${callOnParam.name} ` : "";
        label += `${func.name}(`;

        const paramInfos: vscode.ParameterInformation[] = [];
        for (let i = 0; i < callParams.length; i++) {
            if (i > 0) {
                label += ", ";
            }
            const p = callParams[i];
            const paramText = GscSignatureHelpProvider.formatCodParamLabel(p);
            const start = label.length;
            label += paramText;
            const end = label.length;

            paramInfos.push(new vscode.ParameterInformation([start, end], GscSignatureHelpProvider.buildCodParamDoc(p)));
        }

        label += ")";
        if (func.returnType !== "") {
            label += ` -> ${func.returnType}`;
        }

        const doc = new vscode.MarkdownString();
        doc.isTrusted = true;
        if (func.desc !== "") {
            doc.appendMarkdown(func.desc);
        }
        const meta: string[] = [];
        if (callOnParam) {
            meta.push(`**Call on:** \`${callOnParam.name}\`${callOnParam.desc ? ` (${callOnParam.desc})` : ""}`);
        }
        if (func.module !== "") {
            meta.push(`**Module:** \`${func.module}\``);
        }
        if (showSupportedGames && func.games.length > 0) {
            meta.push(`**Games:** ${func.games.join(", ")}`);
        }
        if (func.supportedAt !== "") {
            meta.push(`**Supported:** ${func.supportedAt}`);
        }
        if (meta.length > 0) {
            if (doc.value !== "") {
                doc.appendMarkdown("\n\n");
            }
            doc.appendMarkdown(meta.join(" · "));
        }

        const sig = new vscode.SignatureInformation(label, doc.value !== "" ? doc : undefined);
        sig.parameters = paramInfos;
        return sig;
    }

    private static formatCodParamLabel(p: CodFunctionParameter): string {
        let text = p.name;
        if (p.type !== "") {
            text += `: ${p.type}`;
        }
        if (p.isVariableLength) {
            text += ", ...";
        }
        if (p.isOptional) {
            text = `[${text}]`;
        }
        return text;
    }

    private static buildCodParamDoc(p: CodFunctionParameter): vscode.MarkdownString | undefined {
        const parts: string[] = [];
        if (p.isOptional) {
            parts.push("*(optional)*");
        }
        if (p.type !== "") {
            parts.push(`\`${p.type}\``);
        }
        if (p.desc !== "") {
            parts.push(p.desc);
        }
        if (parts.length === 0) {
            return undefined;
        }
        return new vscode.MarkdownString(parts.join(" "));
    }

    private static buildUserSignature(def: GscFunctionDefinition, currentUri: vscode.Uri): vscode.SignatureInformation {
        const func: GscFunction = def.func;
        let label = `${func.name}(`;

        const paramInfos: vscode.ParameterInformation[] = [];
        for (let i = 0; i < func.parameters.length; i++) {
            if (i > 0) {
                label += ", ";
            }
            const p = func.parameters[i];
            const start = label.length;
            label += p.name;
            const end = label.length;

            const paramComment = p.commentBefore?.trim();
            paramInfos.push(new vscode.ParameterInformation(
                [start, end],
                paramComment ? new vscode.MarkdownString(paramComment) : undefined
            ));
        }

        label += ")";

        const doc = new vscode.MarkdownString();
        const headerComment = func.group.getFirstToken().commentBefore?.trim();
        if (headerComment) {
            doc.appendMarkdown(headerComment + "\n\n");
        }

        const isLocal = def.uri.toString() === currentUri.toString();
        if (isLocal) {
            doc.appendMarkdown("`Local function`");
        } else {
            const rel = vscode.workspace.asRelativePath(def.uri);
            doc.appendMarkdown(`File: \`${rel}\``);
        }
        if (def.reason !== "") {
            doc.appendMarkdown(` · ${def.reason}`);
        }

        const sig = new vscode.SignatureInformation(label, doc);
        sig.parameters = paramInfos;
        return sig;
    }
}
