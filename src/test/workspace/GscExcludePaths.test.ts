import * as vscode from 'vscode';
import * as tests from '../Tests.test';
import assert from 'assert';
import { GscFiles } from '../../GscFiles';
import { GscWorkspaceFileData } from '../../GscFileCache';
import { LoggerOutput } from '../../LoggerOutput';
import { Issues } from '../../Issues';
import { GscConfig } from '../../GscConfig';
import { GscSemanticTokensProvider } from '../../GscSemanticTokensProvider';


suite('GscExcludePaths', () => {

    setup(async () => {
        await tests.activateExtension();
    });


    // ---------------------------------------------------------------
    // Unit tests for isFileExcluded (pure logic, no VS Code APIs)
    // ---------------------------------------------------------------

    test('isFileExcluded - matches glob patterns', () => {
        const patterns = ['**/excluded_folder/**', '**/animtrees/**'];

        // Should be excluded
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('excluded_folder/should_be_excluded.gsc', patterns), true);
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('GscExcludePaths/excluded_folder/should_be_excluded.gsc', patterns), true);
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('animtrees/tree1.gsc', patterns), true);
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('GscExcludePaths/animtrees/tree1.gsc', patterns), true);

        // Should NOT be excluded
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('scripts/included.gsc', patterns), false);
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('GscExcludePaths/scripts/included.gsc', patterns), false);
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('scripts/also_included.gsc', patterns), false);
    });

    test('isFileExcluded - empty patterns excludes nothing', () => {
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('anything/file.gsc', []), false);
    });

    test('isFileExcluded - case insensitive', () => {
        const patterns = ['**/Excluded_Folder/**'];
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('excluded_folder/file.gsc', patterns), true);
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('EXCLUDED_FOLDER/file.gsc', patterns), true);
    });

    test('isFileExcluded - backslash normalization', () => {
        const patterns = ['**/excluded_folder/**'];
        // Backslashes in path should be normalized to forward slashes before matching
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('GscExcludePaths\\excluded_folder\\file.gsc', patterns), true);
    });

    test('isFileExcluded - malformed pattern does not throw', () => {
        const patterns = ['[invalid-glob'];
        // Should not throw, just return false
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('some/file.gsc', patterns), false);
    });

    test('isFileExcluded - backslash patterns, bare folder names, and leading slashes', () => {
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('raw/animtrees/a.gsc', ['**\\animtrees\\**']), true);
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('Refrences/mod/a.gsc', ['Refrences']), true);
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('sub/Refrences/a.gsc', ['Refrences']), true);
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('Refrences/mod/a.gsc', ['Refrences/']), true);
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('sub/Refrences/a.gsc', ['Refrences/']), true);
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('Dev/mod/a.gsc', ['./Dev/**', '/other/**']), true);
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('other/mod/a.gsc', ['./Dev/**', '/other/**']), true);
        assert.strictEqual(GscWorkspaceFileData.isFileExcluded('scripts/main.gsc', ['Refrences', 'Dev/']), false);
    });

    test('isDirectoryExcluded - recursive excludes skip directory, single-level file globs do not', async () => {
        const wsUri = tests.filePathToUri('GscExcludePaths');
        const wsFolder = vscode.workspace.getWorkspaceFolder(wsUri);
        assert.ok(wsFolder, 'Expected GscExcludePaths workspace folder');

        const excludedDir = vscode.Uri.joinPath(wsFolder.uri, 'excluded_folder');
        const scriptsDir = vscode.Uri.joinPath(wsFolder.uri, 'scripts');
        assert.strictEqual(GscFiles.isDirectoryExcluded(excludedDir, wsFolder), true);
        assert.strictEqual(GscFiles.isDirectoryExcluded(scriptsDir, wsFolder), false);

        const origGetExcludePaths = GscConfig.getExcludePaths;
        try {
            GscConfig.getExcludePaths = () => ['*.gsc', 'scripts/*.gsc'];
            assert.strictEqual(GscFiles.isDirectoryExcluded(wsFolder.uri, wsFolder), false);
            assert.strictEqual(GscFiles.isDirectoryExcluded(scriptsDir, wsFolder), false);

            GscConfig.getExcludePaths = () => ['scripts/**'];
            assert.strictEqual(GscFiles.isDirectoryExcluded(scriptsDir, wsFolder), true);

            // File patterns must never skip a whole folder
            GscConfig.getExcludePaths = () => ['**/_*.gsc', '**/*_*.gsc', '**/_*'];
            assert.strictEqual(GscFiles.isDirectoryExcluded(wsFolder.uri, wsFolder), false);
        } finally {
            GscConfig.getExcludePaths = origGetExcludePaths;
        }
    });


    test('isUriExcluded - only patterns naming the workspace folder match its name', () => {
        const wsUri = tests.filePathToUri('GscExcludePaths');
        const wsFolder = vscode.workspace.getWorkspaceFolder(wsUri);
        assert.ok(wsFolder, 'Expected GscExcludePaths workspace folder');
        const file = vscode.Uri.joinPath(wsFolder.uri, 'maps', 'main.gsc');
        const rootFile = vscode.Uri.joinPath(wsFolder.uri, '_x.gsc');

        const origGetExcludePaths = GscConfig.getExcludePaths;
        try {
            for (const pattern of ['**/GscExcludePaths/**', 'GscExcludePaths', 'GscExcludePaths/maps/**']) {
                GscConfig.getExcludePaths = () => [pattern];
                assert.strictEqual(GscFiles.isUriExcluded(file, wsFolder), true, pattern);
            }
            GscConfig.getExcludePaths = () => ['!maps/**'];
            assert.strictEqual(GscFiles.isUriExcluded(file, wsFolder), false);
            GscConfig.getExcludePaths = () => ['*/_x.gsc'];
            assert.strictEqual(GscFiles.isUriExcluded(rootFile, wsFolder), false);
        } finally {
            GscConfig.getExcludePaths = origGetExcludePaths;
        }
    });


    // ---------------------------------------------------------------
    // Integration tests - verify excluded files are not in the cache
    // ---------------------------------------------------------------

    test('excluded files are not cached on startup', async () => {
        try {
            LoggerOutput.log("[Tests][GscExcludePaths] excluded files not cached - start");

            const workspaceUri = tests.filePathToUri('GscExcludePaths');

            // Get all cached files for the GscExcludePaths workspace
            const cachedFiles = GscFiles.getCachedFiles([workspaceUri]);
            const cachedPaths = cachedFiles.map(f => vscode.workspace.asRelativePath(f.uri));

            LoggerOutput.log("[Tests][GscExcludePaths] cached files: " + cachedPaths.join(', '));

            // Included files should be in cache
            assert.ok(
                cachedPaths.some(p => p.includes('scripts/included.gsc')),
                "scripts/included.gsc should be cached. Cached: " + cachedPaths.join(', ')
            );
            assert.ok(
                cachedPaths.some(p => p.includes('scripts/also_included.gsc')),
                "scripts/also_included.gsc should be cached. Cached: " + cachedPaths.join(', ')
            );

            // Excluded files should NOT be in cache
            assert.ok(
                !cachedPaths.some(p => p.includes('excluded_folder/should_be_excluded.gsc')),
                "excluded_folder/should_be_excluded.gsc should NOT be cached. Cached: " + cachedPaths.join(', ')
            );
            assert.ok(
                !cachedPaths.some(p => p.includes('animtrees/tree1.gsc')),
                "animtrees/tree1.gsc should NOT be cached. Cached: " + cachedPaths.join(', ')
            );

            // Exactly 2 files should be cached
            assert.strictEqual(cachedFiles.length, 2, "Expected 2 cached files, got " + cachedFiles.length + ": " + cachedPaths.join(', '));

            LoggerOutput.log("[Tests][GscExcludePaths] excluded files not cached - done");

            Issues.checkForNewError();
        } catch (error) {
            tests.printDebugInfoForError(error);
        }
    });


    test('creating file in excluded folder does not cache it', async () => {
        try {
            LoggerOutput.log("[Tests][GscExcludePaths] create in excluded folder - start");

            const workspaceUri = tests.filePathToUri('GscExcludePaths');

            // Baseline: should have 2 cached files
            const cachedBefore = GscFiles.getCachedFiles([workspaceUri]);
            assert.strictEqual(cachedBefore.length, 2, "Baseline: expected 2 cached files");

            // Create a new file in the excluded folder
            const newFileUri = tests.filePathToUri('GscExcludePaths', 'excluded_folder', 'new_excluded.gsc');
            // Listen before writing, the event can arrive before writeFile returns
            const created = tests.waitForFileSystemChange("create", newFileUri);
            await vscode.workspace.fs.writeFile(newFileUri, new TextEncoder().encode("newExcludedFunc() { err }"));
            await created;

            // Small delay to let any debounced processing finish
            await tests.sleep(500);

            // Cache should still have only 2 files
            const cachedAfter = GscFiles.getCachedFiles([workspaceUri]);
            const cachedPathsAfter = cachedAfter.map(f => vscode.workspace.asRelativePath(f.uri));

            assert.ok(
                !cachedPathsAfter.some(p => p.includes('new_excluded.gsc')),
                "new_excluded.gsc should NOT be cached. Cached: " + cachedPathsAfter.join(', ')
            );
            assert.strictEqual(cachedAfter.length, 2, "Expected 2 cached files after creating excluded file, got " + cachedAfter.length + ": " + cachedPathsAfter.join(', '));

            // Cleanup
            const deleted = tests.waitForFileSystemChange("delete", newFileUri);
            await vscode.workspace.fs.delete(newFileUri);
            await deleted;

            LoggerOutput.log("[Tests][GscExcludePaths] create in excluded folder - done");

            Issues.checkForNewError();
        } catch (error) {
            tests.printDebugInfoForError(error);
        }
    });


    test('creating file in included folder does cache it', async () => {
        try {
            LoggerOutput.log("[Tests][GscExcludePaths] create in included folder - start");

            const workspaceUri = tests.filePathToUri('GscExcludePaths');

            // Baseline
            const cachedBefore = GscFiles.getCachedFiles([workspaceUri]);
            assert.strictEqual(cachedBefore.length, 2, "Baseline: expected 2 cached files");

            // Create a new file in a non-excluded folder
            const newFileUri = tests.filePathToUri('GscExcludePaths', 'scripts', 'new_included.gsc');
            void vscode.workspace.fs.writeFile(newFileUri, new TextEncoder().encode("newIncludedFunc() { err_new }"));

            // Wait for diagnostics which means the file was parsed and cached
            await tests.waitForDiagnosticsChange(newFileUri, "create included file");

            // Cache should now have 3 files
            const cachedAfter = GscFiles.getCachedFiles([workspaceUri]);
            const cachedPathsAfter = cachedAfter.map(f => vscode.workspace.asRelativePath(f.uri));

            assert.ok(
                cachedPathsAfter.some(p => p.includes('scripts/new_included.gsc')),
                "scripts/new_included.gsc should be cached. Cached: " + cachedPathsAfter.join(', ')
            );
            assert.strictEqual(cachedAfter.length, 3, "Expected 3 cached files after creating included file, got " + cachedAfter.length + ": " + cachedPathsAfter.join(', '));

            // Cleanup: delete the new file
            void vscode.workspace.fs.delete(newFileUri);
            await tests.waitForDiagnosticsChange(tests.filePathToUri('GscExcludePaths', 'scripts', 'included.gsc'), "delete included file");

            // Should be back to 2
            const cachedFinal = GscFiles.getCachedFiles([workspaceUri]);
            assert.strictEqual(cachedFinal.length, 2, "Expected 2 cached files after cleanup, got " + cachedFinal.length);

            LoggerOutput.log("[Tests][GscExcludePaths] create in included folder - done");

            Issues.checkForNewError();
        } catch (error) {
            tests.printDebugInfoForError(error);
        }
    });


    test('getFileData returns empty data for excluded file', async () => {
        try {
            LoggerOutput.log("[Tests][GscExcludePaths] getFileData excluded - start");

            // Try to load an excluded file directly via getFileData
            const excludedUri = tests.filePathToUri('GscExcludePaths', 'excluded_folder', 'should_be_excluded.gsc');
            const gscFile = await GscFiles.getFileData(excludedUri, true, "test excluded file");

            // The file should return with empty parse data (no functions)
            assert.strictEqual(gscFile.data.functions.length, 0,
                "Excluded file should have 0 functions but has " + gscFile.data.functions.length);

            // And it should NOT be in the cache
            const workspaceUri = tests.filePathToUri('GscExcludePaths');
            const cachedFiles = GscFiles.getCachedFiles([workspaceUri]);
            const cachedPaths = cachedFiles.map(f => vscode.workspace.asRelativePath(f.uri));
            assert.ok(
                !cachedPaths.some(p => p.includes('should_be_excluded.gsc')),
                "should_be_excluded.gsc should NOT be in cache. Cached: " + cachedPaths.join(', ')
            );

            LoggerOutput.log("[Tests][GscExcludePaths] getFileData excluded - done");

            Issues.checkForNewError();
        } catch (error) {
            tests.printDebugInfoForError(error);
        }
    });


    test('semantic tokens return immediately for excluded file', async () => {
        const excludedUri = tests.filePathToUri('GscExcludePaths', 'excluded_folder', 'should_be_excluded.gsc');
        const doc = await vscode.workspace.openTextDocument(excludedUri);
        const provider = new GscSemanticTokensProvider();
        const start = performance.now();
        const tokens = await provider.provideDocumentSemanticTokens(doc);
        const elapsed = performance.now() - start;

        assert.strictEqual(tokens, undefined, "Expected undefined semantic tokens for excluded file");
        assert.ok(elapsed < 500, `Expected fast short-circuit for excluded file, took ${Math.round(elapsed)}ms`);
    });
});
