import * as vscode from 'vscode';
import { GscFiles } from './GscFiles';
import { GscFile } from './GscFile';
import { Issues } from './Issues';
import { LoggerOutput } from './LoggerOutput';

export class GscDocumentSymbolProvider implements vscode.DocumentSymbolProvider {

    static async activate(context: vscode.ExtensionContext) {
        LoggerOutput.log("[GscDocumentSymbolProvider] Activating");

        context.subscriptions.push(
            vscode.languages.registerDocumentSymbolProvider('gsc', new GscDocumentSymbolProvider())
        );
    }

    public async provideDocumentSymbols(
        document: vscode.TextDocument,
        token: vscode.CancellationToken
    ): Promise<vscode.DocumentSymbol[]> {
        try {
            if (token.isCancellationRequested) {
                return [];
            }
            const gscFile = await GscFiles.getFileData(document.uri, true, "provide document symbols");
            return GscDocumentSymbolProvider.getDocumentSymbols(gscFile);
        } catch (error) {
            Issues.handleError(error);
            return [];
        }
    }

    public static getDocumentSymbols(gscFile: GscFile): vscode.DocumentSymbol[] {
        const symbols: vscode.DocumentSymbol[] = [];

        for (const func of gscFile.data.functions) {
            if (!func.name) {
                continue;
            }
            const detail = `(${func.parameters.map(p => p.name).join(", ")})`;
            const selectionRange = func.range.contains(func.rangeFunctionName)
                ? func.rangeFunctionName
                : func.range;

            symbols.push(new vscode.DocumentSymbol(
                func.name,
                detail,
                vscode.SymbolKind.Function,
                func.range,
                selectionRange
            ));
        }

        return symbols;
    }
}
