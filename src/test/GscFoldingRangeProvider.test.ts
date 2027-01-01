import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { GscFoldingRangeProvider } from '../GscFoldingRangeProvider';
import * as tests from './Tests.test';

type RangeSpec = { start: number; end: number; kind?: vscode.FoldingRangeKind };

function toSpecs(ranges: vscode.FoldingRange[]): RangeSpec[] {
    return ranges.map(r => (r.kind !== undefined
        ? { start: r.start, end: r.end, kind: r.kind }
        : { start: r.start, end: r.end }));
}

suite('GscFoldingRangeProvider', () => {

    test('Braced blocks (Allman, K&R, nested, and else-if chains)', () => {
        const gsc = [
            'main()',           // 0
            '{',                // 1
            '    if (a) {',     // 2
            '        foo();',   // 3
            '    } else {',     // 4
            '        bar();',   // 5
            '    }',            // 6
            '}',                // 7
        ].join('\n');

        const ranges = toSpecs(GscFoldingRangeProvider.getFoldingRanges(gsc));
        assert.deepStrictEqual(ranges, [
            { start: 1, end: 6 },
            { start: 2, end: 3 },
            { start: 4, end: 5 },
        ]);
    });

    test('Developer blocks /# ... #/ including unindented and trailing code', () => {
        const gsc = [
            'main()',           // 0
            '{',                // 1
            '/#',                   // 2
            'debugPrint();',        // 3
            'debugStep();',         // 4
            '#/ /* end dev */',     // 5
            '/#',                   // 6
            'inlineDebug();',       // 7
            '#/ keepMe();',         // 8
            '/#',                   // 9
            'moreDebug();',         // 10
            '#/ /* multi',          // 11
            'comment */',           // 12
            '}',                // 13
        ].join('\n');

        const ranges = toSpecs(GscFoldingRangeProvider.getFoldingRanges(gsc));
        assert.deepStrictEqual(ranges, [
            { start: 1, end: 12 },
            { start: 2, end: 5, kind: vscode.FoldingRangeKind.Region },
            { start: 6, end: 7, kind: vscode.FoldingRangeKind.Region },
            { start: 9, end: 10, kind: vscode.FoldingRangeKind.Region },
            { start: 11, end: 12, kind: vscode.FoldingRangeKind.Comment },
        ]);
    });

    test('Custom //#region and // #region blocks including nesting', () => {
        const gsc = [
            '//#region Outer',      // 0
            'foo()',                // 1
            '{',                    // 2
            '    // #region Inner', // 3
            '    a = 1;',           // 4
            '    b = 2;',           // 5
            '    // #endregion',    // 6
            '}',                    // 7
            '//#endregion',         // 8
        ].join('\n');

        const ranges = toSpecs(GscFoldingRangeProvider.getFoldingRanges(gsc));
        assert.deepStrictEqual(ranges, [
            { start: 0, end: 8, kind: vscode.FoldingRangeKind.Region },
            { start: 2, end: 6 },
            { start: 3, end: 6, kind: vscode.FoldingRangeKind.Region },
        ]);
    });

    test('Multi-line block comments, consecutive // comments, and #include blocks', () => {
        const gsc = [
            '/*',                           // 0
            ' * File header',               // 1
            ' */',                          // 2
            '#include maps\\mp\\_utility; /* inline */', // 3
            '#include common_scripts\\x; // note',       // 4
            '#include scripts\\y;',                      // 5
            '',                             // 6
            '// Line 1',                    // 7
            '// Line 2',                    // 8
            '// Line 3',                    // 9
            'main() { /* mid',              // 10
            'comment */ x = 1; }',          // 11
        ].join('\n');

        const ranges = toSpecs(GscFoldingRangeProvider.getFoldingRanges(gsc));
        assert.deepStrictEqual(ranges, [
            { start: 0, end: 2, kind: vscode.FoldingRangeKind.Comment },
            { start: 3, end: 5, kind: vscode.FoldingRangeKind.Imports },
            { start: 7, end: 9, kind: vscode.FoldingRangeKind.Comment },
        ]);
    });

    test('Ignores delimiters inside strings, comments, escaped quotes, and unclosed strings', () => {
        const gsc = [
            'main()',                           // 0
            '{',                                // 1
            '    s1 = "{ /# /* //#region";',    // 2
            '    s2 = "escaped \\" } #/";',     // 3
            '    // } #/ //#endregion',         // 4
            '    /* } #/ */',                   // 5
            '    s3 = "unclosed {',             // 6
            '    x = 1;',                       // 7
            '}',                                // 8
        ].join('\r\n');

        const ranges = toSpecs(GscFoldingRangeProvider.getFoldingRanges(gsc));
        assert.deepStrictEqual(ranges, [
            { start: 1, end: 7 },
        ]);
    });

    test('Multi-line parens and brackets keep outermost range on shared start line', () => {
        const gsc = [
            'main()',               // 0
            '{',                    // 1
            '    outer(inner(',     // 2
            '        1,',           // 3
            '        2',            // 4
            '    ),',               // 5
            '    3',                // 6
            '    );',               // 7
            '    arr = [',          // 8
            '        1,',           // 9
            '        2',            // 10
            '    ];',               // 11
            '}',                    // 12
        ].join('\n');

        const ranges = toSpecs(GscFoldingRangeProvider.getFoldingRanges(gsc));
        assert.deepStrictEqual(ranges, [
            { start: 1, end: 11 },
            { start: 2, end: 6 },
            { start: 8, end: 10 },
        ]);
    });

    test('VS Code command integration via executeFoldingRangeProvider', async () => {
        await tests.activateExtension();

        const uri = vscode.Uri.file(path.join(tests.testWorkspaceDir, 'GscAll.CoD2MPZkLibcod', 'optionalAndVariadic.gsc'));
        await vscode.workspace.openTextDocument(uri);

        const ranges = await vscode.commands.executeCommand<vscode.FoldingRange[]>(
            'vscode.executeFoldingRangeProvider',
            uri
        );
        assert.ok(ranges && ranges.length >= 1, 'Expected FoldingRange[] from VS Code command');
        // main() body starts at line 1 (`{`) and closes at line 36 (`}`) -> fold 1..35
        assert.ok(
            ranges.some(r => r.start === 1 && r.end === 35),
            `Expected main() fold range 1..35, got: ${JSON.stringify(ranges)}`
        );
    });
});
