import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { GscFileParser } from '../GscFileParser';
import { GscFile } from '../GscFile';
import { GscDocumentSymbolProvider } from '../GscDocumentSymbolProvider';
import { GscWorkspaceSymbolProvider } from '../GscWorkspaceSymbolProvider';
import * as tests from './Tests.test';

function makeGscFile(content: string, fakePath: string): GscFile {
    const uri = vscode.Uri.file(fakePath);
    const file = new GscFile(GscFileParser.parse(content), uri);
    file.gamePath = fakePath.replace(/^\//, '').replace(/\//g, '\\');
    return file;
}

suite('GscDocumentSymbolProvider & GscWorkspaceSymbolProvider', () => {

    test('DocumentSymbolProvider returns functions with detail and valid ranges', () => {
        const gsc = `
#include maps\\mp\\_utility;

main()
{
    thread helper(1, 2);
}

helper(alpha, beta)
{
    return alpha + beta;
}

/#
debugCheck(flag)
{
}
#/
`;
        const file = makeGscFile(gsc, '/maps/mp/test.gsc');
        const symbols = GscDocumentSymbolProvider.getDocumentSymbols(file);

        assert.strictEqual(symbols.length, 3);

        assert.strictEqual(symbols[0].name, 'main');
        assert.strictEqual(symbols[0].detail, '()');
        assert.strictEqual(symbols[0].kind, vscode.SymbolKind.Function);
        assert.ok(symbols[0].range.contains(symbols[0].selectionRange));

        assert.strictEqual(symbols[1].name, 'helper');
        assert.strictEqual(symbols[1].detail, '(alpha, beta)');
        assert.strictEqual(symbols[1].kind, vscode.SymbolKind.Function);
        assert.ok(symbols[1].range.contains(symbols[1].selectionRange));

        assert.strictEqual(symbols[2].name, 'debugCheck');
        assert.strictEqual(symbols[2].detail, '(flag)');
        assert.ok(symbols[2].range.contains(symbols[2].selectionRange));
    });

    test('DocumentSymbolProvider handles empty file', () => {
        const file = makeGscFile('// only comments\n', '/maps/mp/empty.gsc');
        const symbols = GscDocumentSymbolProvider.getDocumentSymbols(file);
        assert.deepStrictEqual(symbols, []);
    });

    test('WorkspaceSymbolProvider filters by exact, substring, fuzzy subsequence, and multi-term queries', () => {
        const f1 = makeGscFile(
            'CodeCallback_StartGameType() {}\nCodeCallback_PlayerDamage(eInflictor, eAttacker) {}\nCodeCallback_PlayerKilled() {}\n',
            '/maps/mp/gametypes/_callbacksetup.gsc'
        );
        const f2 = makeGscFile(
            'graphInit() {}\nfindShortestPath(g, a, b) {}\n',
            '/scripts/nav.gsc'
        );
        const files = [f1, f2];

        // Empty query returns all functions
        const all = GscWorkspaceSymbolProvider.getWorkspaceSymbols(files, '');
        assert.strictEqual(all.length, 5);
        assert.strictEqual(all[0].containerName, 'maps\\mp\\gametypes\\_callbacksetup.gsc');
        assert.strictEqual(all[3].containerName, 'scripts\\nav.gsc');

        // Case-insensitive substring
        const sub = GscWorkspaceSymbolProvider.getWorkspaceSymbols(files, 'player');
        assert.deepStrictEqual(sub.map(s => s.name), ['CodeCallback_PlayerDamage', 'CodeCallback_PlayerKilled']);

        // Fuzzy subsequence (acronym)
        const fuzzy = GscWorkspaceSymbolProvider.getWorkspaceSymbols(files, 'cbpk');
        assert.deepStrictEqual(fuzzy.map(s => s.name), ['CodeCallback_PlayerKilled']);

        // Multi-term query
        const multi = GscWorkspaceSymbolProvider.getWorkspaceSymbols(files, 'player dmg');
        assert.deepStrictEqual(multi.map(s => s.name), ['CodeCallback_PlayerDamage']);

        // No matches
        const none = GscWorkspaceSymbolProvider.getWorkspaceSymbols(files, 'nonexistent_xyz');
        assert.deepStrictEqual(none, []);

        // Cancellation token stops traversal immediately
        const cts = new vscode.CancellationTokenSource();
        cts.cancel();
        const cancelled = GscWorkspaceSymbolProvider.getWorkspaceSymbols(files, '', cts.token);
        assert.deepStrictEqual(cancelled, []);
        cts.dispose();
    });

    test('VS Code command integration for DocumentSymbol and WorkspaceSymbol providers', async () => {
        await tests.activateExtension();

        const uri = vscode.Uri.file(path.join(tests.testWorkspaceDir, 'GscAll.CoD2MPZkLibcod', 'optionalAndVariadic.gsc'));
        await vscode.workspace.openTextDocument(uri);

        const docSymbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
            'vscode.executeDocumentSymbolProvider',
            uri
        );
        assert.ok(docSymbols, 'Expected DocumentSymbol[] from VS Code command');
        assert.deepStrictEqual(
            docSymbols.map(s => s.name),
            ['main', 'onDone', 'onError', 'onOpen', 'onMsg', 'onClose']
        );
        assert.strictEqual(docSymbols[1].detail, '(status, body, headers)');

        const wsSymbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>(
            'vscode.executeWorkspaceSymbolProvider',
            'onClose'
        );
        assert.ok(wsSymbols && wsSymbols.length >= 1, 'Expected WorkspaceSymbol results for onClose');
        assert.ok(
            wsSymbols.some(s => s.name === 'onClose' && s.location.uri.fsPath === uri.fsPath),
            'Expected onClose from optionalAndVariadic.gsc in workspace symbols'
        );
    });
});
