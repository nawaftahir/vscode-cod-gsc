import * as vscode from 'vscode';
import { GscFiles } from './GscFiles';
import { GscFile } from './GscFile';
import { Issues } from './Issues';
import { LoggerOutput } from './LoggerOutput';

export class GscWorkspaceSymbolProvider implements vscode.WorkspaceSymbolProvider {

    static async activate(context: vscode.ExtensionContext) {
        LoggerOutput.log("[GscWorkspaceSymbolProvider] Activating");

        context.subscriptions.push(
            vscode.languages.registerWorkspaceSymbolProvider(new GscWorkspaceSymbolProvider())
        );
    }

    public async provideWorkspaceSymbols(
        query: string,
        token: vscode.CancellationToken
    ): Promise<vscode.SymbolInformation[]> {
        try {
            if (token.isCancellationRequested) {
                return [];
            }
            const files = GscFiles.getCachedFiles();
            return GscWorkspaceSymbolProvider.getWorkspaceSymbols(files, query, token);
        } catch (error) {
            Issues.handleError(error);
            return [];
        }
    }

    public static getWorkspaceSymbols(
        files: GscFile[],
        query: string,
        token?: vscode.CancellationToken
    ): vscode.SymbolInformation[] {
        const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const symbols: vscode.SymbolInformation[] = [];

        for (const gscFile of files) {
            if (token?.isCancellationRequested) {
                break;
            }

            const containerName = gscFile.gamePath !== ""
                ? gscFile.gamePath
                : vscode.workspace.asRelativePath(gscFile.uri, false);

            for (const func of gscFile.data.functions) {
                if (!func.name) {
                    continue;
                }
                if (terms.length > 0 && !terms.every(term => GscWorkspaceSymbolProvider.isSubsequence(term, func.nameId))) {
                    continue;
                }

                symbols.push(new vscode.SymbolInformation(
                    func.name,
                    vscode.SymbolKind.Function,
                    containerName,
                    new vscode.Location(gscFile.uri, func.rangeFunctionName)
                ));
            }
        }

        return symbols;
    }

    private static isSubsequence(needle: string, haystack: string): boolean {
        let j = 0;
        for (let i = 0; i < haystack.length && j < needle.length; i++) {
            if (haystack.charCodeAt(i) === needle.charCodeAt(j)) {
                j++;
            }
        }
        return j === needle.length;
    }
}
