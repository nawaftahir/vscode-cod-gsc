import * as vscode from 'vscode';
import { Issues } from './Issues';
import { LoggerOutput } from './LoggerOutput';

const CH_LF = 10;       // \n
const CH_CR = 13;       // \r
const CH_SPACE = 32;    // ' '
const CH_TAB = 9;       // \t
const CH_QUOTE = 34;    // "
const CH_HASH = 35;     // #
const CH_LPAREN = 40;   // (
const CH_RPAREN = 41;   // )
const CH_STAR = 42;     // *
const CH_SLASH = 47;    // /
const CH_LBRACK = 91;   // [
const CH_BSLASH = 92;   // \
const CH_RBRACK = 93;   // ]
const CH_LBRACE = 123;  // {
const CH_RBRACE = 125;  // }

const REGION_START_RE = /^\/\/\s*#region\b/i;
const REGION_END_RE = /^\/\/\s*#endregion\b/i;
const INCLUDE_LINE_RE = /^#include(?:\s|$)/i;

export class GscFoldingRangeProvider implements vscode.FoldingRangeProvider {

    static async activate(context: vscode.ExtensionContext) {
        LoggerOutput.log("[GscFoldingRangeProvider] Activating");

        context.subscriptions.push(
            vscode.languages.registerFoldingRangeProvider('gsc', new GscFoldingRangeProvider())
        );
    }

    public provideFoldingRanges(
        document: vscode.TextDocument,
        _context: vscode.FoldingContext,
        token: vscode.CancellationToken
    ): vscode.FoldingRange[] {
        try {
            if (token.isCancellationRequested) {
                return [];
            }
            return GscFoldingRangeProvider.getFoldingRanges(document.getText());
        } catch (error) {
            Issues.handleError(error);
            return [];
        }
    }

    /*
     * Single-pass scanner over raw GSC text producing folding ranges for:
     * - braced scopes {}, brackets [], and multi-line parens ()
     * - developer blocks /# ... #/
     * - //#region ... //#endregion markers
     * - multi-line /* ... *\/ and consecutive // comment blocks
     * - consecutive #include blocks
     */
    public static getFoldingRanges(content: string): vscode.FoldingRange[] {
        const len = content.length;
        const byStart = new Map<number, vscode.FoldingRange>();

        const addRange = (start: number, end: number, kind?: vscode.FoldingRangeKind) => {
            if (end <= start) {
                return;
            }
            const existing = byStart.get(start);
            if (!existing || end > existing.end || (end === existing.end && kind !== undefined && existing.kind === undefined)) {
                byStart.set(start, new vscode.FoldingRange(start, end, kind));
            }
        };

        const braceStack: number[] = [];
        const bracketStack: number[] = [];
        const parenStack: number[] = [];
        const devStack: number[] = [];
        const regionStack: number[] = [];

        let line = 0;
        let lineHasContent = false;
        let inString = false;
        let inBlockComment = false;
        let blockCommentStartLine = -1;

        let lineCommentRunStart = -1;
        let lineCommentRunEnd = -1;
        let includeRunStart = -1;
        let includeRunEnd = -1;

        const flushLineComments = () => {
            if (lineCommentRunStart >= 0 && lineCommentRunEnd > lineCommentRunStart) {
                addRange(lineCommentRunStart, lineCommentRunEnd, vscode.FoldingRangeKind.Comment);
            }
            lineCommentRunStart = -1;
            lineCommentRunEnd = -1;
        };

        const flushIncludes = () => {
            if (includeRunStart >= 0 && includeRunEnd > includeRunStart) {
                addRange(includeRunStart, includeRunEnd, vscode.FoldingRangeKind.Imports);
            }
            includeRunStart = -1;
            includeRunEnd = -1;
        };

        const hasTrailingCodeOnLine = (fromIndex: number): boolean => {
            let k = fromIndex;
            while (k < len) {
                const c = content.charCodeAt(k);
                if (c === CH_LF || c === CH_CR) {
                    return false;
                }
                if (c === CH_SLASH && k + 1 < len) {
                    const nc = content.charCodeAt(k + 1);
                    if (nc === CH_SLASH) {
                        return false;
                    }
                    if (nc === CH_STAR) {
                        k += 2;
                        while (k < len) {
                            const bc = content.charCodeAt(k);
                            if (bc === CH_LF || bc === CH_CR) {
                                // Unclosed block comment continues onto the next line, so keep this line visible
                                return true;
                            }
                            if (bc === CH_STAR && k + 1 < len && content.charCodeAt(k + 1) === CH_SLASH) {
                                k += 2;
                                break;
                            }
                            k++;
                        }
                        continue;
                    }
                }
                if (c !== CH_SPACE && c !== CH_TAB) {
                    return true;
                }
                k++;
            }
            return false;
        };

        for (let i = 0; i < len; i++) {
            const c = content.charCodeAt(i);
            const next = i + 1 < len ? content.charCodeAt(i + 1) : 0;

            if (c === CH_LF) {
                line++;
                lineHasContent = false;
                inString = false;
                continue;
            }
            if (c === CH_CR) {
                if (next === CH_LF) {
                    i++;
                }
                line++;
                lineHasContent = false;
                inString = false;
                continue;
            }

            if (inBlockComment) {
                if (c === CH_STAR && next === CH_SLASH) {
                    i++;
                    inBlockComment = false;
                    const endLine = hasTrailingCodeOnLine(i + 1) ? line - 1 : line;
                    addRange(blockCommentStartLine, endLine, vscode.FoldingRangeKind.Comment);
                    blockCommentStartLine = -1;
                    lineHasContent = true;
                }
                continue;
            }

            if (inString) {
                if (c === CH_BSLASH && (next === CH_BSLASH || next === CH_QUOTE)) {
                    i++;
                } else if (c === CH_QUOTE) {
                    inString = false;
                }
                continue;
            }

            if (c === CH_SPACE || c === CH_TAB) {
                continue;
            }

            // Single-line comment // and //#region / //#endregion
            if (c === CH_SLASH && next === CH_SLASH) {
                const commentStart = i;
                while (i + 1 < len) {
                    const nc = content.charCodeAt(i + 1);
                    if (nc === CH_LF || nc === CH_CR) {
                        break;
                    }
                    i++;
                }

                if (!lineHasContent) {
                    flushIncludes();
                    const text = content.slice(commentStart, i + 1);
                    if (REGION_START_RE.test(text)) {
                        flushLineComments();
                        regionStack.push(line);
                    } else if (REGION_END_RE.test(text)) {
                        flushLineComments();
                        const startLine = regionStack.pop();
                        if (startLine !== undefined) {
                            addRange(startLine, line, vscode.FoldingRangeKind.Region);
                        }
                    } else if (lineCommentRunStart >= 0 && line === lineCommentRunEnd + 1) {
                        lineCommentRunEnd = line;
                    } else {
                        flushLineComments();
                        lineCommentRunStart = line;
                        lineCommentRunEnd = line;
                    }
                }
                lineHasContent = true;
                continue;
            }

            // Block comment /* ... */
            if (c === CH_SLASH && next === CH_STAR) {
                if (!lineHasContent) {
                    flushLineComments();
                    flushIncludes();
                }
                inBlockComment = true;
                blockCommentStartLine = line;
                lineHasContent = true;
                i++;
                continue;
            }

            // Developer block start /#
            if (c === CH_SLASH && next === CH_HASH) {
                flushLineComments();
                flushIncludes();
                devStack.push(line);
                lineHasContent = true;
                i++;
                continue;
            }

            // Developer block end #/
            if (c === CH_HASH && next === CH_SLASH) {
                flushLineComments();
                flushIncludes();
                const startLine = devStack.pop();
                if (startLine !== undefined) {
                    const endLine = hasTrailingCodeOnLine(i + 2) ? line - 1 : line;
                    addRange(startLine, endLine, vscode.FoldingRangeKind.Region);
                }
                lineHasContent = true;
                i++;
                continue;
            }

            // Consecutive #include directives at start of line
            if (!lineHasContent && c === CH_HASH) {
                flushLineComments();
                const slice = content.slice(i, Math.min(len, i + 10));
                if (INCLUDE_LINE_RE.test(slice)) {
                    if (includeRunStart >= 0 && line === includeRunEnd + 1) {
                        includeRunEnd = line;
                    } else {
                        flushIncludes();
                        includeRunStart = line;
                        includeRunEnd = line;
                    }
                    lineHasContent = true;
                    continue;
                }
            }

            if (!lineHasContent) {
                flushLineComments();
                flushIncludes();
                lineHasContent = true;
            }

            if (c === CH_QUOTE) {
                inString = true;
            } else if (c === CH_LBRACE) {
                braceStack.push(line);
            } else if (c === CH_RBRACE) {
                const startLine = braceStack.pop();
                if (startLine !== undefined) {
                    addRange(startLine, line - 1);
                }
            } else if (c === CH_LBRACK) {
                bracketStack.push(line);
            } else if (c === CH_RBRACK) {
                const startLine = bracketStack.pop();
                if (startLine !== undefined) {
                    addRange(startLine, line - 1);
                }
            } else if (c === CH_LPAREN) {
                parenStack.push(line);
            } else if (c === CH_RPAREN) {
                const startLine = parenStack.pop();
                if (startLine !== undefined) {
                    addRange(startLine, line - 1);
                }
            }
        }

        flushLineComments();
        flushIncludes();

        return Array.from(byStart.values()).sort((a, b) => a.start - b.start);
    }
}
