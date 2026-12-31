import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { GscFormatter } from '../GscFormatter';
import { GscFileParser, TokenType } from '../GscFileParser';
import { ConfigFormattingBraceStyle } from '../GscConfig';

const TAB: vscode.FormattingOptions = { insertSpaces: false, tabSize: 4 };

function fmt(src: string, style = ConfigFormattingBraceStyle.Allman): string {
    return GscFormatter.formatContent(src, TAB, style);
}

/** Format a single statement placed inside a function body (Allman). */
function fmtStmt(stmt: string): string {
    return fmt(`f()\n{\n${stmt}\n}`);
}

/** Concatenation of all non-whitespace characters — must be invariant. */
function bare(s: string): string {
    return s.replace(/\s/g, '');
}

/** Token name/type stream — must be invariant (no token merged or split). */
function tokenStream(s: string): string {
    return GscFileParser.tokenize(s).map(t => TokenType[t.type] + ':' + t.name).join('|');
}


// =============================================================================
suite('GscFormatter: indentation', () => {
// =============================================================================

    test('fixes messy indentation', () => {
        assert.strictEqual(fmt(`main()\n{\nfoo();\n\t\tbar();\n}`),
            `main()\n{\n\tfoo();\n\tbar();\n}\n`);
    });

    test('nested braces', () => {
        assert.strictEqual(fmt(`f()\n{\nif (a)\n{\ng();\n}\n}`),
            `f()\n{\n\tif (a)\n\t{\n\t\tg();\n\t}\n}\n`);
    });

    test('braceless single-statement body is indented one level', () => {
        assert.strictEqual(fmt(`f()\n{\nif (a)\nb();\n}`),
            `f()\n{\n\tif (a)\n\t\tb();\n}\n`);
    });

    test('else-if chain', () => {
        assert.strictEqual(fmt(`f()\n{\nif (a)\nb();\nelse if (c)\nd();\n}`),
            `f()\n{\n\tif (a)\n\t\tb();\n\telse if (c)\n\t\td();\n}\n`);
    });

    test('switch / case (incl. nested brace in a case body)', () => {
        assert.strictEqual(
            fmt(`f()\n{\nswitch (x)\n{\ncase 1:\na();\nbreak;\ndefault:\nb();\n}\n}`),
            `f()\n{\n\tswitch (x)\n\t{\n\t\tcase 1:\n\t\t\ta();\n\t\t\tbreak;\n\t\tdefault:\n\t\t\tb();\n\t}\n}\n`);
    });

    test('already-formatted code is left unchanged (no-op)', () => {
        const clean = `main()\n{\n\tif (a)\n\t{\n\t\tfoo();\n\t}\n}\n`;
        assert.strictEqual(fmt(clean), clean);
    });

    test('continuation lines of a multi-line call are indented one extra level', () => {
        assert.strictEqual(fmt(`f()\n{\naddHUD(a,\nb,\nc);\n}`),
            `f()\n{\n\taddHUD(a,\n\t\tb,\n\t\tc);\n}\n`);
    });

    test('developer block /# #/ indents its contents', () => {
        assert.strictEqual(fmt(`f()\n{\n/#\nprintln("dbg");\n#/\nreal();\n}`),
            `f()\n{\n\t/#\n\t\tprintln("dbg");\n\t#/\n\treal();\n}\n`);
    });

    test('indents operator-continuation lines (expression split across lines)', () => {
        assert.strictEqual(fmt(`f()\n{\nx = a +\nb +\nc;\nnext();\n}`),
            `f()\n{\n\tx = a +\n\t\tb +\n\t\tc;\n\tnext();\n}\n`);
    });

    test('preserves tab-based column alignment', () => {
        assert.strictEqual(fmt(`f()\n{\na\t\t= 1;\nbb\t= 2;\n}`),
            `f()\n{\n\ta\t\t= 1;\n\tbb\t= 2;\n}\n`);
    });

    test('braceless body that is a multi-line statement indents its continuation', () => {
        assert.strictEqual(fmt(`f()\n{\nif (a)\nfoo(x,\ny);\nbar();\n}`),
            `f()\n{\n\tif (a)\n\t\tfoo(x,\n\t\t\ty);\n\tbar();\n}\n`);
    });

    test('multi-line braceless if condition indents its body', () => {
        assert.strictEqual(
            fmt(`f()\n{\nif (a ||\nb)\ndoThing();\nnext();\n}`),
            `f()\n{\n\tif (a ||\n\t\tb)\n\t\tdoThing();\n\tnext();\n}\n`
        );
    });

    test('multi-line braceless for header indents its body', () => {
        assert.strictEqual(
            fmt(`f()\n{\nfor (i = 0;\ni < 10;\ni++)\ndoThing(i);\nnext();\n}`),
            `f()\n{\n\tfor (i = 0;\n\t\ti < 10;\n\t\ti++)\n\t\tdoThing(i);\n\tnext();\n}\n`
        );
    });

    test('multi-line if condition with Allman opening brace aligns brace with if', () => {
        assert.strictEqual(
            fmt(`f()\n{\nif (a ||\nb)\n{\ndoThing();\n}\nnext();\n}`),
            `f()\n{\n\tif (a ||\n\t\tb)\n\t{\n\t\tdoThing();\n\t}\n\tnext();\n}\n`
        );
    });

    test('multi-line do-while condition ending in semicolon does not indent next line', () => {
        assert.strictEqual(
            fmt(`f()\n{\ndo\n{\nx();\n}\nwhile (a ||\nb);\nnext();\n}`),
            `f()\n{\n\tdo\n\t{\n\t\tx();\n\t}\n\twhile (a ||\n\t\tb);\n\tnext();\n}\n`
        );
    });

    test('nested braceless if with multi-line inner condition', () => {
        assert.strictEqual(
            fmt(`f()\n{\nif (a)\nif (b ||\nc)\nd();\nnext();\n}`),
            `f()\n{\n\tif (a)\n\t\tif (b ||\n\t\t\tc)\n\t\t\td();\n\tnext();\n}\n`
        );
    });

    test('multi-line ternary keeps space before colon and indents else branch', () => {
        assert.strictEqual(
            fmt(`f()\n{\nx = a ?\nb :\nc;\nnext();\n}`),
            `f()\n{\n\tx = a ?\n\t\tb :\n\t\tc;\n\tnext();\n}\n`
        );
    });

    test('inline braceless if with wrapped expression does not double-indent', () => {
        assert.strictEqual(
            fmt(`f()\n{\nif (a) x = 1 +\n2;\nnext();\n}`),
            `f()\n{\n\tif (a) x = 1 +\n\t\t2;\n\tnext();\n}\n`
        );
    });

    test('nested switch and struct field named switch indent cleanly', () => {
        const src = `f()\n{\n\tself.switch = 1;\n\tswitch (a)\n\t{\n\t\tcase 1:\n\t\t\tswitch (b)\n\t\t\t{\n\t\t\t\tcase 2:\n\t\t\t\t\tx();\n\t\t\t\t\tbreak;\n\t\t\t}\n\t\t\tbreak;\n\t\tdefault:\n\t\t\ty();\n\t\t\tbreak;\n\t}\n}\n`;
        assert.strictEqual(fmt(src), src);
    });

    test('switch inside braceless if aligns its block with switch', () => {
        const src = `f()\n{\n\tif (a)\n\t\tswitch (x)\n\t\t{\n\t\t\tcase 1:\n\t\t\t\tb();\n\t\t\t\tbreak;\n\t\t}\n\tnext();\n}\n`;
        assert.strictEqual(fmt(src), src);
    });

    test('braced case after braceless case in Preserve style does not double-indent', () => {
        const src = `f()\n{\n\tswitch (x)\n\t{\n\t\tcase 1:\n\t\t\ta();\n\t\t\tbreak;\n\t\tcase 2: {\n\t\t\tb();\n\t\t\tbreak;\n\t\t}\n\t}\n}\n`;
        assert.strictEqual(fmt(src, ConfigFormattingBraceStyle.Preserve), src);
    });

    test('block comment before brace or case preserves virtual frame and switch label state', () => {
        const inlineCommentBrace = `f()\n{\n\tif (a)\n\t/* comment */ {\n\t\tx();\n\t}\n\tnext();\n}\n`;
        assert.strictEqual(fmt(inlineCommentBrace), inlineCommentBrace);

        const multiCommentBrace = `f()\n{\n\tif (a)\n\t\t/* multi\n\t*/ {\n\t\tx();\n\t}\n\tnext();\n}\n`;
        assert.strictEqual(fmt(multiCommentBrace), multiCommentBrace);

        const multiCommentCase = `f()\n{\n\tswitch (x)\n\t{\n\t\t/* comment\n\t\t*/ case 1:\n\t\t\ta();\n\t\t\tbreak;\n\t}\n}\n`;
        assert.strictEqual(fmt(multiCommentCase), multiCommentCase);
    });

    test('single-line block inside nested braceless if pops outer virtual frame', () => {
        const src = `f()\n{\n\tif (a)\n\t\tif (b)\n\t\t{ x(); }\n\tnext();\n}\n`;
        assert.strictEqual(fmt(src), src);
    });

    test('braceless else after single-line braced if indents its body', () => {
        assert.strictEqual(
            fmt(`f()\n{\nif (a) { x(); } else\ny();\nnext();\n}`),
            `f()\n{\n\tif (a) { x(); } else\n\t\ty();\n\tnext();\n}\n`
        );
        assert.strictEqual(
            fmt(`f()\n{\nif (a) { x(); } else if (b)\ny();\nnext();\n}`),
            `f()\n{\n\tif (a) { x(); } else if (b)\n\t\ty();\n\tnext();\n}\n`
        );
    });

    test('inline braceless control statements with multi-line calls, brackets, and trailing operators', () => {
        const nestedCall = `f()\n{\n\tif (outer)\n\t\tif (a) foo(\n\t\t\tx,\n\t\t\ty);\n\tnext();\n}\n`;
        assert.strictEqual(fmt(nestedCall), nestedCall);

        const multiBracket = `f()\n{\n\tif (a) x = arr[\n\t\t0\n\t\t];\n\tnext();\n}\n`;
        assert.strictEqual(fmt(multiBracket), multiBracket);

        const callThenOp = `f()\n{\n\tif (a)\n\t\tb();\n\telse x = foo(\n\t\t1) +\n\t\t2;\n\tnext();\n}\n`;
        assert.strictEqual(fmt(callThenOp), callThenOp);
    });

    test('identifier switch in parameter list does not mark function body as switch', () => {
        const src = `myFunc(switch)\n{\n\tcase_like();\n\tdefault:\n\tx();\n}\n`;
        assert.strictEqual(fmt(src), src);
    });

    test('dev block closer immediately after identifier updates depth', () => {
        const src = `f()\n{\n\t/#\n\t\t/* c */ a#/\n\tnext();\n}\n`;
        assert.strictEqual(fmt(src), src);
    });

    test('unclosed paren inside a function does not leak indent into next function', () => {
        const src = `f()\n{\n\tfoo(a;\n}\ng()\n{\n\tbar();\n}\n`;
        assert.strictEqual(fmt(src), src);
    });

    test('K&R multi-line braceless else-if after closing brace indents its body', () => {
        const src = `f()\n{\n\tif (a)\n\t{\n\t\tx();\n\t}\n\telse if (a ||\n\t\tb)\n\t\ty();\n\tnext();\n}\n`;
        const expected = `f() {\n\tif (a) {\n\t\tx();\n\t} else if (a ||\n\t\tb)\n\t\ty();\n\tnext();\n}\n`;
        assert.strictEqual(fmt(src, ConfigFormattingBraceStyle.KnR), expected);
    });

    test('braceless else after chained } else if (...) { ... } else indents its body', () => {
        const src = `f()\n{\n\tif (a) {\n\t\tx();\n\t} else if (b) { y(); } else\n\t\tz();\n\tnext();\n}\n`;
        assert.strictEqual(fmt(src, ConfigFormattingBraceStyle.Preserve), src);
        assert.strictEqual(fmt(src, ConfigFormattingBraceStyle.KnR),
            `f() {\n\tif (a) {\n\t\tx();\n\t} else if (b) { y(); } else\n\t\tz();\n\tnext();\n}\n`);
    });

    test('closing brace after inline block comment and dev closer do not get continuation indent', () => {
        const blockClose = `f()\n{\n\t{\n\t\tx = a +\n\t/* end */ }\n}\n`;
        assert.strictEqual(fmt(blockClose), blockClose);

        const devClose = `f()\n{\n\t/#\n\t\tx = a +\n\t#/\n\ty();\n}\n`;
        assert.strictEqual(fmt(devClose), devClose);
    });

    test('multi-line ternary on a case line and braceless if after inline dev block indent cleanly', () => {
        const caseTernary = `f()\n{\n\tswitch (x)\n\t{\n\t\tcase 1: y = a ? b :\n\t\t\t\tc;\n\t\t\tbreak;\n\t}\n}\n`;
        assert.strictEqual(fmt(caseTernary), caseTernary);

        const devIf = `f()\n{\n\t/# x(); #/ if (a)\n\t\ty();\n\tnext();\n}\n`;
        assert.strictEqual(fmt(devIf), devIf);

        const ifWithDev = `f()\n{\n\tif (a /# && debug #/)\n\t\tx();\n\tnext();\n}\n`;
        assert.strictEqual(fmt(ifWithDev), ifWithDev);

        const multiLineIfWithDev = `f()\n{\n\tif (a /# ||\n\t\t\tb #/)\n\t\tx();\n\tnext();\n}\n`;
        assert.strictEqual(fmt(multiLineIfWithDev), multiLineIfWithDev);
    });

    test('case label with inline switch, braceless if, or braced control block indents cleanly', () => {
        const inlineSwitch = `f()\n{\n\tswitch (a)\n\t{\n\t\tcase 1: switch (b)\n\t\t\t{\n\t\t\t\tcase 2:\n\t\t\t\t\tx();\n\t\t\t\t\tbreak;\n\t\t\t}\n\t\t\tbreak;\n\t}\n}\n`;
        assert.strictEqual(fmt(inlineSwitch), inlineSwitch);

        const inlineIf = `f()\n{\n\tswitch (x)\n\t{\n\t\tcase 1: if (a)\n\t\t\t\tb();\n\t\t\tbreak;\n\t}\n}\n`;
        assert.strictEqual(fmt(inlineIf), inlineIf);

        const inlineDoKnR = `f() {\n\tswitch (x) {\n\t\tcase 1: do {\n\t\t\t\tx();\n\t\t\t} while (a);\n\t\t\tbreak;\n\t\tcase 2:\n\t\t\ty();\n\t\t\tbreak;\n\t}\n}\n`;
        assert.strictEqual(fmt(inlineDoKnR, ConfigFormattingBraceStyle.KnR), inlineDoKnR);
    });

    test('switch used as an expression operand across lines does not mark next block as switch', () => {
        const src = `f()\n{\n\tif (a + switch\n\t\t|| b)\n\t{\n\t\tcase_x();\n\t\tdefault:\n\t\tx();\n\t}\n}\n`;
        assert.strictEqual(fmt(src), src);
    });

    test('lines ending with :: or member dot indent their continuation', () => {
        const src = `f()\n{\n\tmaps\\mp\\_utility::\n\t\tfunc();\n\tself.\n\t\torigin = (0, 0, 0);\n\tnext();\n}\n`;
        assert.strictEqual(fmt(src), src);
    });
});


// =============================================================================
suite('GscFormatter: spacing', () => {
// =============================================================================

    const cases: Array<[string, string]> = [
        // input statement                 expected (one body line, 1 tab)
        ['x=a+b;',                          'x = a + b;'],
        ['if(a==1)b();',                    'if (a == 1) b();'],
        ['foo (a,b);',                      'foo(a, b);'],
        ['v=(1,2,3);',                      'v = (1, 2, 3);'],
        ['a . b = c [ i ];',               'a.b = c[i];'],
        ['z=a?b:c;',                        'z = a ? b : c;'],
        ['x=-5;',                           'x = -5;'],
        ['y=a - -b;',                       'y = a - -b;'],   // unary stays separate
        ['i++;',                            'i++;'],
        ['x=!flag;',                        'x = !flag;'],
        ['p=maps\\mp\\x::func();',          'p = maps\\mp\\x::func();'],
        ['level.cb=::local;',               'level.cb = ::local;'], // pointer literal
        ['self thread foo();',              'self thread foo();'],
        ['anim=%idle;',                     'anim = %idle;'],       // xanim ref, no space
        ['return(a,b);',                    'return (a, b);'],      // return is not a call
        ['self thread [[level.cb]](a,b);',  'self thread [[level.cb]](a, b);'], // func deref
        ['self [[level.cb]](a,b);',         'self [[level.cb]](a, b);'],        // object func deref
        ['players[i][[level.cb]]();',       'players[i] [[level.cb]]();'],      // indexed object func deref
        ['x=arr[i][j];',                    'x = arr[i][j];'],                  // nested indexing stays tight
        ['x=a % 2;',                        'x = a % 2;'],                      // modulo keeps spaces
        ['x=a%2;',                          'x = a % 2;'],                      // tight modulo gets spaces
        ['if(randomInt(99)%2==0)',          'if (randomInt(99) % 2 == 0)'],     // modulo after call
        ['x=--R;',                          'x = --R;'],                        // prefix decrement
        ['i--;',                            'i--;'],                            // postfix decrement
        ['x=- -5;',                         'x = - -5;'],                       // double unary minus stays separate
        ['x=+ +5;',                         'x = + +5;'],                       // double unary plus stays separate
        ['x=- --a;',                        'x = - --a;'],                      // unary minus before -- stays separate
        ['x=a-- - b;',                      'x = a-- - b;'],                    // binary minus after postfix --
        ['x=a++ + +b;',                     'x = a++ + +b;'],                   // postfix ++ then + then unary +
        ['if(! = 1)x();',                   'if (! = 1) x();'],                 // ! and = never merge into !=
        ['x=1 .foo;',                       'x = 1 .foo;'],                     // integer and . never merge into float
        ['x=a . 5;',                        'x = a. 5;'],                       // . and digit never merge into float
        ['x=z [ [fn]]();',                  'x = z [[fn]]();'],                 // spaced [ [ stays idempotent as [[
        ['+ "msg" + x',                     '+ "msg" + x'],                     // leading + string continuation keeps space
        ['+"msg"',                          '+ "msg"'],                         // + before string is always binary
        ['+ val',                           '+ val'],                           // spaced leading + continuation keeps space
        ['-1,',                             '-1,'],                             // tight leading unary - stays tight
        ['maps\\mp\\default::func();',      'maps\\mp\\default::func();'],      // keyword path segment before ::
        ['self.wait++;',                    'self.wait++;'],                    // keyword struct field before ++
        ['self.in[0]=1;',                   'self.in[0] = 1;'],                 // keyword struct field before [
        ['x=self.wait - 1;',                'x = self.wait - 1;'],              // keyword struct field before binary -
        ['self.return(x);',                 'self.return(x);'],                 // keyword struct field before (
        ['maps\\mp\\x::return(1);',         'maps\\mp\\x::return(1);'],         // keyword name after :: before (
        ['x=maps\\mp\\x::wait - 1;',        'x = maps\\mp\\x::wait - 1;'],      // keyword name after :: before binary -
        ['% b;',                            '% b;'],                            // spaced leading % continuation keeps space
        ['%idle,',                          '%idle,'],                          // tight leading %xanim stays attached
        ['x=a /# + 1 #/ - 2;',              'x = a /# + 1 #/ - 2;'],            // binary + and - across /# #/ markers
        ['x=/# -1 #/;',                     'x = /# -1 #/;'],                   // unary - inside /# #/ marker
        ['case 1: case 2: x();',            'case 1: case 2: x();'],            // multiple case labels on one line
    ];

    for (const [input, expected] of cases) {
        test(`${input}  ->  ${expected}`, () => {
            assert.strictEqual(fmtStmt(input), `f()\n{\n\t${expected}\n}\n`);
        });
    }

    test('for-loop spacing', () => {
        assert.strictEqual(fmtStmt(`for(i=0;i<10;i++)\nx();`),
            `f()\n{\n\tfor (i = 0; i < 10; i++)\n\t\tx();\n}\n`);
    });

    test('preprocessor include keeps path intact', () => {
        assert.strictEqual(fmt(`#include maps\\mp\\_utility;\nmain()\n{\nx();\n}`),
            `#include maps\\mp\\_utility;\nmain()\n{\n\tx();\n}\n`);
    });
});


// =============================================================================
suite('GscFormatter: brace styles', () => {
// =============================================================================

    test('Allman: opening brace on its own line', () => {
        assert.strictEqual(fmt(`f() {\nif (a) {\nb();\n}\n}`, ConfigFormattingBraceStyle.Allman),
            `f()\n{\n\tif (a)\n\t{\n\t\tb();\n\t}\n}\n`);
    });

    test('K&R: opening brace and else on the same line', () => {
        assert.strictEqual(
            fmt(`f()\n{\nif (a)\n{\nb();\n}\nelse\n{\nc();\n}\n}`, ConfigFormattingBraceStyle.KnR),
            `f() {\n\tif (a) {\n\t\tb();\n\t} else {\n\t\tc();\n\t}\n}\n`);
    });

    test('Preserve: brace placement untouched (only indent/spacing fixed)', () => {
        assert.strictEqual(fmt(`f() {\nfoo();\n}`, ConfigFormattingBraceStyle.Preserve),
            `f() {\n\tfoo();\n}\n`);
    });

    test('do-while', () => {
        assert.strictEqual(fmt(`f()\n{\ndo\n{\nx();\n}\nwhile (a);\n}`, ConfigFormattingBraceStyle.Allman),
            `f()\n{\n\tdo\n\t{\n\t\tx();\n\t}\n\twhile (a);\n}\n`);
    });

    test('Allman: multiple trailing opening braces split in a single idempotent pass', () => {
        const src = `f()\n{\n\tif (a) { {\n\t\tx();\n\t}\n\t}\n}\n`;
        const expected = `f()\n{\n\tif (a)\n\t{\n\t\t{\n\t\t\tx();\n\t\t}\n\t}\n}\n`;
        const once = fmt(src, ConfigFormattingBraceStyle.Allman);
        assert.strictEqual(once, expected);
        assert.strictEqual(fmt(once, ConfigFormattingBraceStyle.Allman), once);
    });

    test('Allman: multiple closing braces before else split cleanly', () => {
        const src = `f()\n{\n\tif (a)\n\t{\n\t\tif (b)\n\t\t{\n\t\t\tx();\n\t\t} } else {\n\t\t\ty();\n\t\t}\n}\n`;
        const expected = `f()\n{\n\tif (a)\n\t{\n\t\tif (b)\n\t\t{\n\t\t\tx();\n\t}}\n\telse\n\t{\n\t\ty();\n\t}\n}\n`;
        const once = fmt(src, ConfigFormattingBraceStyle.Allman);
        assert.strictEqual(once, expected);
        assert.strictEqual(fmt(once, ConfigFormattingBraceStyle.Allman), once);
    });

    test('Allman: dev block closer immediately before slash-star comment is not split into //', () => {
        const src = `f()\n{\n\tif (a)\n\t{\n\t\t/# x(); #/\n\t} else #//**/;\n}\n`;
        const out = fmt(src, ConfigFormattingBraceStyle.Allman);
        assert.strictEqual(tokenStream(out), tokenStream(src));
        assert.strictEqual(fmt(out, ConfigFormattingBraceStyle.Allman), out);
    });
});


// =============================================================================
suite('GscFormatter: comments, strings & alignment (never altered)', () => {
// =============================================================================

    test('stacked // comments are all preserved', () => {
        const out = fmt(`f()\n{\n// one\n// two\n// three\nfoo();\n}`);
        assert.strictEqual(out, `f()\n{\n\t// one\n\t// two\n\t// three\n\tfoo();\n}\n`);
    });

    test('localized string &"..." prefix preserved', () => {
        assert.strictEqual(fmtStmt(`precacheString(&"RE_X");`),
            `f()\n{\n\tprecacheString(&"RE_X");\n}\n`);
    });

    test('manual column alignment (2+ spaces) preserved', () => {
        assert.strictEqual(fmt(`f()\n{\nlevel.a   = 1;\nlevel.bb  = 2;\n}`),
            `f()\n{\n\tlevel.a   = 1;\n\tlevel.bb  = 2;\n}\n`);
    });

    test('block comment interior kept verbatim', () => {
        const src = `f()\n{\n/* line a\n   line b */\nfoo();\n}`;
        const out = fmt(src);
        assert.ok(out.includes('/* line a'), out);
        assert.ok(out.includes('   line b */'), out);
        assert.strictEqual(bare(out), bare(src));
    });
});


// =============================================================================
suite('GscFormatter: options & edge cases', () => {
// =============================================================================

    test('respects insertSpaces / tabSize', () => {
        const out = GscFormatter.formatContent(`f()\n{\nif (a)\nb();\n}`,
            { insertSpaces: true, tabSize: 2 }, ConfigFormattingBraceStyle.Allman);
        assert.strictEqual(out, `f()\n{\n  if (a)\n    b();\n}\n`);
    });

    test('preserves CRLF line endings', () => {
        assert.strictEqual(fmt(`f()\r\n{\r\nx();\r\n}`), `f()\r\n{\r\n\tx();\r\n}\r\n`);
    });

    test('removes blank lines at block edges (after { and before })', () => {
        assert.strictEqual(fmt(`f()\n{\n\n\n\nx();\n\n\n}`), `f()\n{\n\tx();\n}\n`);
    });

    test('collapses blank runs between statements to one', () => {
        assert.strictEqual(fmt(`f()\n{\nx();\n\n\n\ny();\n}`), `f()\n{\n\tx();\n\n\ty();\n}\n`);
    });

    test('preserves a blank line between functions', () => {
        assert.strictEqual(fmt(`f()\n{\nx();\n}\n\n\ng()\n{\ny();\n}`),
            `f()\n{\n\tx();\n}\n\ng()\n{\n\ty();\n}\n`);
    });

    test('empty input is unchanged', () => {
        assert.strictEqual(fmt(''), '');
    });

    test('empty block has no inner space', () => {
        assert.strictEqual(fmt(`g(){}`), `g() {}\n`);
    });

    test('case-insensitive GSC keywords are spaced, indented, and brace-styled properly', () => {
        assert.strictEqual(
            fmt(`f()\n{\nIf(a==1)\nReturn(-5);\nElse\nThread [[cb]](x,y);\nSwitch(z)\n{\nCase 1:\nWait -1;\nBreak;\nDefault:\nReturn;\n}\n}`),
            `f()\n{\n\tIf (a == 1)\n\t\tReturn (-5);\n\tElse\n\t\tThread [[cb]](x, y);\n\tSwitch (z)\n\t{\n\t\tCase 1:\n\t\t\tWait -1;\n\t\t\tBreak;\n\t\tDefault:\n\t\t\tReturn;\n\t}\n}\n`
        );
        assert.strictEqual(
            fmt(`f()\n{\nIf (a)\n{\nx();\n}\nElse\n{\ny();\n}\n}`, ConfigFormattingBraceStyle.KnR),
            `f() {\n\tIf (a) {\n\t\tx();\n\t} Else {\n\t\ty();\n\t}\n}\n`
        );
    });

    test('trailing comments ending with { do not strip following blank lines', () => {
        const src = `f()\n{\n\tx(); // open {\n\n\ty();\n}\n`;
        assert.strictEqual(fmt(src), src);
    });

    test('blank lines inside multi-line block comments are preserved verbatim', () => {
        const src = `f()\n{\n\t/* line 1\n\n\n\t} not a real closer\n\t*/\n\tx();\n}\n`;
        assert.strictEqual(fmt(src), src);
    });

    test('K&R does not append { onto the closing line of a multi-line block comment', () => {
        const src = `f()\n{\n\t/* comment ending with paren )\n\t   still comment) */\n\t{\n\t\tx();\n\t}\n}\n`;
        assert.strictEqual(
            fmt(src, ConfigFormattingBraceStyle.KnR),
            `f() {\n\t/* comment ending with paren )\n\t   still comment) */\n\t{\n\t\tx();\n\t}\n}\n`
        );
    });

    test('apostrophes inside comments or non-string code do not swallow braces', () => {
        const src = `f()\n{\n\tif (a) // don't break\n\t{\n\t\tx();\n\t}\n}\n`;
        assert.strictEqual(fmt(src), src);
    });

    test('whitespace-only input formats to empty string', () => {
        assert.strictEqual(fmt('   \n\t\n  '), '');
    });

    test('unclosed block comment with trailing blank lines is idempotent', () => {
        const src = `f()\n{\n\t/* unclosed\n\tline\n\n\n`;
        const once = fmt(src);
        const twice = fmt(once);
        assert.strictEqual(twice, once);
        assert.strictEqual(bare(once), bare(src));
    });

    test('code brace after closing block comment updates indentation depth', () => {
        const src = `f()\n{\n\tif (a)\n\t{\n\t\t/* comment\n\t\t*/ }\n\tnext();\n}\n`;
        assert.strictEqual(fmt(src), src);
    });

    test('K&R joining brace or else drops intervening blank lines', () => {
        assert.strictEqual(
            fmt(`f()\n\n{\nif (a)\n{\nb();\n}\n\nelse\n\n{\nc();\n}\n}`, ConfigFormattingBraceStyle.KnR),
            `f() {\n\tif (a) {\n\t\tb();\n\t} else {\n\t\tc();\n\t}\n}\n`
        );
    });

    test('respaceCode leaves unclosed strings and comments untouched', () => {
        assert.strictEqual(GscFormatter.respaceCode('x="unclosed'), 'x="unclosed');
        assert.strictEqual(GscFormatter.respaceCode('x=1; // keep'), 'x=1; // keep');
    });

    test('computeMinimalEdit narrows replacement to changed slice', () => {
        assert.strictEqual(GscFormatter.computeMinimalEdit('abc\n', 'abc\n'), undefined);
        const orig = 'main()\n{\n\tx=1;\n\ty = 2;\n}\n';
        const formatted = fmt(orig);
        const edit = GscFormatter.computeMinimalEdit(orig, formatted);
        assert.ok(edit);
        const applied = orig.slice(0, edit.startOffset) + edit.newText + orig.slice(edit.endOffset);
        assert.strictEqual(applied, formatted);
        assert.ok(edit.newText.length < formatted.length);
    });

    test('computeMinimalEdit does not split CRLF or UTF-16 surrogate pairs', () => {
        const mixed = 'f()\n{\r\n\tx();\r\n}\r\n';
        const norm = fmt(mixed);
        const crlfEdit = GscFormatter.computeMinimalEdit(mixed, norm);
        assert.ok(crlfEdit);
        assert.strictEqual(crlfEdit.newText, '\r\n');
        assert.strictEqual(mixed.slice(0, crlfEdit.startOffset) + crlfEdit.newText + mixed.slice(crlfEdit.endOffset), norm);

        const emojiA = 'x = "😀";';
        const emojiB = 'x = "😁";';
        const emojiEdit = GscFormatter.computeMinimalEdit(emojiA, emojiB);
        assert.ok(emojiEdit);
        assert.strictEqual(emojiEdit.newText, '😁');
        assert.strictEqual(emojiA.slice(0, emojiEdit.startOffset) + emojiEdit.newText + emojiA.slice(emojiEdit.endOffset), emojiB);
    });

    test('preserves UTF-8 BOM in full document and range formatting', () => {
        const src = '\uFEFF#include maps\\mp\\_utility;\nmain()\n{\nx=1;\n}\n';
        const expected = '\uFEFF#include maps\\mp\\_utility;\nmain()\n{\n\tx = 1;\n}\n';
        assert.strictEqual(fmt(src), expected);
        assert.strictEqual(GscFormatter.formatRange(src, 0, 1, TAB, ConfigFormattingBraceStyle.Allman),
            '\uFEFF#include maps\\mp\\_utility;\nmain()');
    });

    test('unclosed string ending with brace is not split by Allman', () => {
        const src = 'f()\n{\n\tx = "unclosed {\n\ty = 1;\n}\n';
        assert.strictEqual(fmt(src), src);
    });

    test('bare carriage return inside string leaves line untouched to preserve tokens', () => {
        for (const src of [
            'f()\n{\n\tx="a\rb"+1;\n}\n',
            'f()\n{\n\tx="a\\\rb"+1;\n}\n',
            'f()\n{\n\tx="a\\\rb" {\n\ty=1;\n}\n',
        ]) {
            const out = fmt(src);
            assert.strictEqual(tokenStream(out), tokenStream(src));
            assert.strictEqual(fmt(out), out);
        }
    });

    test('non-ASCII characters like NBSP and mid-file BOM are never stripped by trimming', () => {
        for (const src of [
            'f()\n{\n\t\u00A0x = 1;\n}\n',
            'f()\n{\n\tx = 1;\u00A0\n}\n',
            'f()\n{\n\t\u00A0\n}\n',
            'f()\n{\n\t\uFEFFx = 1;\n}\n',
        ]) {
            const out = fmt(src);
            assert.strictEqual(tokenStream(out), tokenStream(src));
            assert.strictEqual(fmt(out), out);
        }
    });

    test('long run of consecutive ++ tokens does not overflow the call stack', () => {
        const src = 'f()\n{\n\tx = ' + '++ '.repeat(15000) + 'a;\n}\n';
        const out = fmt(src);
        assert.strictEqual(bare(out), bare(src));
        assert.strictEqual(fmt(out), out);
    });
});


// =============================================================================
suite('GscFormatter: safety invariants', () => {
// =============================================================================

    const SAMPLE = [
        '#include maps\\mp\\_utility;',
        '',
        '// stacked comment 1',
        '// stacked comment 2',
        'main()',
        '{',
        '\tlevel.a   = 1;',
        '\tlevel.msg = &"LOC";  // trailing comment',
        '\tif(health>0){',
        '\tfoo(a,b);',
        '\tfor(i=0;i<10;i++)',
        '\tdoThing(i);',
        '\t}else{',
        '\tbar();',
        '\t}',
        '\tswitch(mode){',
        '\tcase 1:',
        '\tx();',
        '\tbreak;',
        '\tdefault:',
        '\ty();',
        '\t}',
        '\t/* block',
        '\t   comment */',
        '\tcb = ::callback;',
        '}',
    ].join('\n');

    const styles = [
        ConfigFormattingBraceStyle.Allman,
        ConfigFormattingBraceStyle.KnR,
        ConfigFormattingBraceStyle.Preserve,
    ];

    for (const style of styles) {
        test(`[${style}] only whitespace changes (no code/comment loss)`, () => {
            assert.strictEqual(bare(fmt(SAMPLE, style)), bare(SAMPLE));
        });

        test(`[${style}] token stream is unchanged (no merges/splits)`, () => {
            assert.strictEqual(tokenStream(fmt(SAMPLE, style)), tokenStream(SAMPLE));
        });

        test(`[${style}] is idempotent`, () => {
            const once = fmt(SAMPLE, style);
            assert.strictEqual(fmt(once, style), once);
        });
    }
});


// =============================================================================
suite('GscFormatter: range formatting (Format Selection)', () => {
// =============================================================================

    const DOC = `main()\n{\nif(x){\nfoo();\nbar();\n}\n}`;

    function range(src: string, a: number, b: number, style = ConfigFormattingBraceStyle.Allman): string {
        return GscFormatter.formatRange(src, a, b, TAB, style);
    }

    test('formats a selected block at the correct absolute indent', () => {
        assert.strictEqual(range(DOC, 2, 5),
            `\tif (x)\n\t{\n\t\tfoo();\n\t\tbar();\n\t}`);
    });

    test('seeds depth from preceding code (inner statements only)', () => {
        assert.strictEqual(range(DOC, 3, 4), `\t\tfoo();\n\t\tbar();`);
    });

    test('a selected case body is indented from the enclosing switch', () => {
        const sw = `f()\n{\nswitch (x)\n{\ncase 1:\na();\nbreak;\n}\n}`;
        assert.strictEqual(range(sw, 5, 6), `\t\t\ta();\n\t\t\tbreak;`);
    });

    test('brace style does not cross the selection boundary', () => {
        // The lone `{` (line 1) must not be pulled up onto foo() outside the range.
        assert.strictEqual(range(`foo()\n{\nx();\n}`, 1, 1, ConfigFormattingBraceStyle.KnR), `{`);
    });

    test('only whitespace changes within the selection', () => {
        assert.strictEqual(range(DOC, 2, 5).replace(/\s/g, ''),
            DOC.split('\n').slice(2, 6).join('\n').replace(/\s/g, ''));
    });
});


// =============================================================================
suite('GscFormatter: VS Code provider', () => {
// =============================================================================

    test('provideDocumentFormattingEdits returns minimal edit that matches formatContent', async () => {
        const provider = new GscFormatter();
        const cts = new vscode.CancellationTokenSource();
        try {
            const src = `main()\n{\n\tx=1;\n\ty = 2;\n}\n`;
            const doc = await vscode.workspace.openTextDocument({ content: src, language: 'plaintext' });
            const edits = await provider.provideDocumentFormattingEdits(doc, TAB, cts.token);
            assert.ok(edits && edits.length === 1);
            const edit = edits[0];
            const start = doc.offsetAt(edit.range.start);
            const end = doc.offsetAt(edit.range.end);
            const applied = src.slice(0, start) + edit.newText + src.slice(end);
            assert.strictEqual(applied, fmt(src));
            assert.ok(edit.newText.length < src.length);

            const cleanDoc = await vscode.workspace.openTextDocument({ content: applied, language: 'plaintext' });
            const noEdits = await provider.provideDocumentFormattingEdits(cleanDoc, TAB, cts.token);
            assert.deepStrictEqual(noEdits, []);
        } finally {
            cts.dispose();
        }
    });

    test('provideDocumentRangeFormattingEdits excludes trailing col-0 line and returns no-op when clean', async () => {
        const provider = new GscFormatter();
        const cts = new vscode.CancellationTokenSource();
        try {
            const src = `main()\n{\n\tif(x){\n\tfoo();\n\t}\n\tbar();\n}\n`;
            const doc = await vscode.workspace.openTextDocument({ content: src, language: 'plaintext' });
            // Selecting lines 2..5 with end at col 0 must only format lines 2..4
            const edits = await provider.provideDocumentRangeFormattingEdits(
                doc,
                new vscode.Range(2, 0, 5, 0),
                TAB,
                cts.token
            );
            assert.ok(edits && edits.length === 1);
            const edit = edits[0];
            assert.strictEqual(edit.range.start.line, 2);
            assert.strictEqual(edit.range.end.line, 4);
            const applied = src.slice(0, doc.offsetAt(edit.range.start)) + edit.newText + src.slice(doc.offsetAt(edit.range.end));
            assert.strictEqual(applied, `main()\n{\n\tif (x)\n\t{\n\t\tfoo();\n\t}\n\tbar();\n}\n`);

            const cleanDoc = await vscode.workspace.openTextDocument({ content: applied, language: 'plaintext' });
            const noEdits = await provider.provideDocumentRangeFormattingEdits(
                cleanDoc,
                new vscode.Range(2, 0, 6, 0),
                TAB,
                cts.token
            );
            assert.deepStrictEqual(noEdits, []);
        } finally {
            cts.dispose();
        }
    });
});


// =============================================================================
// Fixture-driven tests: real .gsc before/after files under
// src/test/fixtures/formatting/. Each `<name>.input.gsc` is formatted and
// compared against any sibling `<name>.<style>.gsc` (allman | knr | preserve).
// To add a case: drop in an input file and its expected output(s) — they are
// auto-discovered, no code change needed. You can also open the input files in
// VS Code and run Format Document to see the behaviour interactively.
// =============================================================================
suite('GscFormatter: .gsc fixtures', () => {

    // __dirname at runtime is out/test → fixtures live in the source tree.
    const fixturesDir = path.join(__dirname, '..', '..', 'src', 'test', 'fixtures', 'formatting');
    const styleBySuffix: Record<string, ConfigFormattingBraceStyle> = {
        allman: ConfigFormattingBraceStyle.Allman,
        knr: ConfigFormattingBraceStyle.KnR,
        preserve: ConfigFormattingBraceStyle.Preserve,
    };

    const inputs = fs.existsSync(fixturesDir)
        ? fs.readdirSync(fixturesDir).filter(f => f.endsWith('.input.gsc')).sort()
        : [];

    test('fixtures folder is present and non-empty', () => {
        assert.ok(inputs.length > 0, `No fixtures found in ${fixturesDir}`);
    });

    for (const inputFile of inputs) {
        const base = inputFile.replace(/\.input\.gsc$/, '');
        for (const [suffix, style] of Object.entries(styleBySuffix)) {
            const expectedFile = `${base}.${suffix}.gsc`;
            if (!fs.existsSync(path.join(fixturesDir, expectedFile))) {
                continue;
            }
            test(`${inputFile} → ${expectedFile}`, () => {
                const input = fs.readFileSync(path.join(fixturesDir, inputFile), 'utf8');
                const expected = fs.readFileSync(path.join(fixturesDir, expectedFile), 'utf8');
                assert.strictEqual(fmt(input, style), expected);
            });
        }
    }
});


// =============================================================================
suite('GscFormatter: property & corpus invariants', () => {
// =============================================================================

    const ALL_STYLES = [
        ConfigFormattingBraceStyle.Allman,
        ConfigFormattingBraceStyle.KnR,
        ConfigFormattingBraceStyle.Preserve,
    ];

    function makeRng(initialSeed: number): () => number {
        let seed = initialSeed >>> 0;
        return () => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 4294967296;
        };
    }

    function pick<T>(rng: () => number, items: readonly T[]): T {
        return items[Math.floor(rng() * items.length)];
    }

    // Normalize trailing ASCII whitespace on Unknown tokens (unclosed strings trimmed at EOL)
    function tokenStreamNorm(src: string): string {
        return GscFileParser.tokenize(src)
            .map(t => TokenType[t.type] + ':' + (t.type === TokenType.Unknown ? t.name.replace(/[ \t\f\v\r]+$/, '') : t.name))
            .join('|');
    }

    function astSignature(src: string): string | null {
        try {
            const root = GscFileParser.group(GscFileParser.tokenize(src));
            const out: string[] = [];
            const stack: Array<typeof root | null> = [root];
            while (stack.length > 0) {
                const g = stack.pop()!;
                if (g === null) {
                    out.push(')');
                    continue;
                }
                out.push(g.type + '(');
                stack.push(null);
                for (let i = g.items.length - 1; i >= 0; i--) {
                    stack.push(g.items[i]);
                }
            }
            return out.join(',');
        } catch {
            return null;
        }
    }

    test('exhaustive 2-token matrix preserves token stream and is idempotent', function () {
        this.timeout(10000);
        const atoms = [
            'a', 'if', 'return', 'case', 'default', 'wait', 'else', 'do', 'switch',
            '1', '1.5', '1.', '.5',
            '"s"', '&"s"', '#"s"',
            '#include', '#animtree', '#',
            '/#', '#/',
            '{', '}', '(', ')', '[', ']', ',', ';', '.', '\\', '?', ':', '::',
            '+', '-', '*', '/', '%', '^', '&', '|', '<', '>', '!', '~', '=',
            '+=', '-=', '*=', '/=', '%=', '^=', '&=', '|=',
            '++', '--', '&&', '||', '<<', '>>', '<=', '>=', '!=', '==',
            '@', '$', "'", '\u00A0',
        ];
        for (let i = 0; i < atoms.length; i++) {
            for (let j = 0; j < atoms.length; j++) {
                const line = atoms[i] + ' ' + atoms[j];
                const once = GscFormatter.respaceCode(line);
                const twice = GscFormatter.respaceCode(once);
                assert.strictEqual(tokenStream(once), tokenStream(line), `Token mismatch for "${line}" -> "${once}"`);
                assert.strictEqual(twice, once, `Not idempotent for "${line}"`);
            }
        }
    });

    test('computeMinimalEdit property test never splits CRLF or UTF-16 surrogates', function () {
        this.timeout(10000);
        const rng = makeRng(0xdeadbeef);
        const pieces = ['a', 'b', ' ', '\t', '\r', '\n', '\r\n', '\r\r\n', '\n\r', '😀', '😁', '🚀', '\uFEFF', '\uD83D', '\uDE00'];
        const isHi = (c: number) => c >= 0xd800 && c <= 0xdbff;
        const isLo = (c: number) => c >= 0xdc00 && c <= 0xdfff;

        const genStr = () => {
            const len = Math.floor(rng() * 14);
            let s = '';
            for (let k = 0; k < len; k++) {
                s += pick(rng, pieces);
            }
            return s;
        };

        for (let i = 0; i < 2000; i++) {
            const a = genStr();
            const b = genStr();
            const edit = GscFormatter.computeMinimalEdit(a, b);
            if (a === b) {
                assert.strictEqual(edit, undefined);
                continue;
            }
            assert.ok(edit !== undefined);
            assert.ok(edit.startOffset >= 0 && edit.endOffset >= edit.startOffset && edit.endOffset <= a.length);
            assert.strictEqual(a.slice(0, edit.startOffset) + edit.newText + a.slice(edit.endOffset), b);

            const startSplitsCrlf = edit.startOffset > 0 && a.charCodeAt(edit.startOffset - 1) === 13 &&
                (a.charCodeAt(edit.startOffset) === 10 || edit.newText.charCodeAt(0) === 10);
            const endSplitsCrlf = edit.endOffset < a.length && a.charCodeAt(edit.endOffset) === 10 &&
                ((edit.endOffset > 0 && a.charCodeAt(edit.endOffset - 1) === 13) ||
                    (edit.newText.length > 0 && edit.newText.charCodeAt(edit.newText.length - 1) === 13));
            const startSplitsSur = edit.startOffset > 0 && isHi(a.charCodeAt(edit.startOffset - 1)) &&
                (isLo(a.charCodeAt(edit.startOffset)) || (edit.newText.length > 0 && isLo(edit.newText.charCodeAt(0))));
            const endSplitsSur = edit.endOffset < a.length && isLo(a.charCodeAt(edit.endOffset)) &&
                ((edit.endOffset > 0 && isHi(a.charCodeAt(edit.endOffset - 1))) ||
                    (edit.newText.length > 0 && isHi(edit.newText.charCodeAt(edit.newText.length - 1))));

            assert.strictEqual(startSplitsCrlf || endSplitsCrlf, false, `Split CRLF on case ${i}`);
            assert.strictEqual(startSplitsSur || endSplitsSur, false, `Split surrogate on case ${i}`);
        }
    });

    test('seeded structural GSC fuzzer preserves tokens, idempotency, depth, and ranges', function () {
        this.timeout(10000);
        const rng = makeRng(0xcafebabe);
        const sp2: vscode.FormattingOptions = { insertSpaces: true, tabSize: 2 };

        const genExpr = (depth = 0): string => {
            if (depth > 2) {
                return pick(rng, ['a', 'b', '1', '.5', '"hi"', '&"LOC"', '#"CV"', '%idle', 'self.wait', 'arr[i]', 'arr[i][j]', '::cb', 'maps\\mp\\default::return']);
            }
            const r = rng();
            if (r < 0.2) {
                return `${genExpr(depth + 1)} ${pick(rng, ['+', '-', '*', '/', '%', '&&', '||', '==', '!=', '<', '>='])} ${genExpr(depth + 1)}`;
            }
            if (r < 0.35) {
                return `${pick(rng, ['!', '~', '-', '+'])}${genExpr(depth + 1)}`;
            }
            if (r < 0.5) {
                return `${genExpr(depth + 1)} ? ${genExpr(depth + 1)} : ${genExpr(depth + 1)}`;
            }
            if (r < 0.65) {
                return `foo(${genExpr(depth + 1)}, ${genExpr(depth + 1)})`;
            }
            if (r < 0.78) {
                return `self [[level.cb]](${genExpr(depth + 1)})`;
            }
            if (r < 0.88) {
                return `${pick(rng, ['a', 'self.wait', 'arr[i]'])}${pick(rng, ['++', '--'])}`;
            }
            return `(${genExpr(depth + 1)}, 0, 1)`;
        };

        const genStmt = (depth = 0): string => {
            const cmt = rng() < 0.2 ? ' // cmt' : '';
            const sp = rng() < 0.3 ? '\n\n' : '\n';
            if (depth > 2) {
                return pick(rng, [
                    `x = ${genExpr()};${cmt}`,
                    `foo(${genExpr()},\n${genExpr()});${cmt}`,
                    `x = a\n+ "s"\n+ b;${cmt}`,
                    `maps\\mp\\_utility::\nfunc();${cmt}`,
                    `self.\norigin = (0, 0, 0);${cmt}`,
                    `wait -1;${cmt}`,
                    `/#\nprintln("dbg");\n#/`,
                    `// standalone comment\nx = 1;`,
                    `/* multi\n   comment */\nx = 1;`,
                ]);
            }
            const r = rng();
            if (r < 0.25) {
                const cond = pick(rng, [`(${genExpr()})`, `(${genExpr()} ||\n${genExpr()})`, `(a /# ||\nb #/)`]);
                const body = rng() < 0.5
                    ? (rng() < 0.5 ? `\n{\n${genStmt(depth + 1)}\n}` : ` {\n${genStmt(depth + 1)}\n}`)
                    : `\n${genStmt(depth + 1)}`;
                if (rng() < 0.5) {
                    const eBody = rng() < 0.5
                        ? (rng() < 0.5 ? `\n{\n${genStmt(depth + 1)}\n}` : ` {\n${genStmt(depth + 1)}\n}`)
                        : `\n${genStmt(depth + 1)}`;
                    const elseKw = rng() < 0.5 ? 'else' : 'else if (c)';
                    return `if ${cond}${body}${rng() < 0.4 ? ' ' : sp}${elseKw}${eBody}`;
                }
                return `if ${cond}${body}`;
            }
            if (r < 0.45) {
                return `switch (${genExpr()})${rng() < 0.5 ? ' {' : '\n{'}\ncase 1: if (a)\n${genStmt(3)}\nbreak;\ncase 2: {\n${genStmt(depth + 1)}\nbreak;\n}\ncase 3: switch (y)\n{\ncase 4:\nx();\nbreak;\n}\nbreak;\ndefault:\n${genStmt(depth + 1)}\nbreak;\n}`;
            }
            if (r < 0.6) {
                const hdr = pick(rng, [`for (i = 0; i < 10; i++)`, `for (i = 0;\ni < 10;\ni++)`, `while (a)`, `foreach (k, v in arr)`]);
                return rng() < 0.5 ? `${hdr} {\n${genStmt(depth + 1)}\n}` : `${hdr}\n${genStmt(depth + 1)}`;
            }
            if (r < 0.72) {
                return `do${rng() < 0.5 ? ' {' : '\n{'}\n${genStmt(depth + 1)}\n}${rng() < 0.5 ? ' ' : '\n'}while (a ||\nb);`;
            }
            return `if (a) { x(); }${rng() < 0.5 ? ' else\ny();' : ' else if (b) { y(); } else\nz();'}`;
        };

        for (let t = 0; t < 200; t++) {
            const useCrlf = t % 3 === 0;
            const eol = useCrlf ? '\r\n' : '\n';
            const opts = t % 2 === 0 ? sp2 : TAB;
            const parts: string[] = [];
            if (rng() < 0.3) {
                parts.push('#include maps\\mp\\_utility;');
            }
            const nFuncs = 1 + Math.floor(rng() * 2);
            for (let f = 0; f < nFuncs; f++) {
                const body: string[] = [];
                const nStmts = 2 + Math.floor(rng() * 2);
                for (let s = 0; s < nStmts; s++) {
                    body.push(genStmt(0));
                }
                parts.push(`func_${f}(p1, p2)${rng() < 0.5 ? ' {' : '\n{'}\n${body.join('\n')}\n}`);
            }
            let prog = parts.join('\n\n') + '\n';
            if (useCrlf) {
                prog = prog.replace(/\n/g, '\r\n');
            }

            const origBare = bare(prog);
            const origTok = tokenStream(prog);
            for (const style of ALL_STYLES) {
                const once = GscFormatter.formatContent(prog, opts, style);
                const twice = GscFormatter.formatContent(once, opts, style);
                assert.strictEqual(bare(once), origBare);
                assert.strictEqual(tokenStream(once), origTok);
                assert.strictEqual(twice, once);
                const outLines = once.trimEnd().split(/\r?\n/);
                assert.strictEqual(outLines[outLines.length - 1], '}');
            }

            const pLines = prog.split(/\r?\n/);
            if (pLines.length > 3) {
                const a = Math.floor(rng() * (pLines.length - 1));
                const b = Math.min(pLines.length - 1, a + Math.floor(rng() * 6));
                const style = pick(rng, ALL_STYLES);
                const sub = GscFormatter.formatRange(prog, a, b, opts, style);
                const origSlice = pLines.slice(a, b + 1).join(eol);
                assert.strictEqual(bare(sub), bare(origSlice));
                const subLines = sub.split(/\r?\n/);
                const spliced = [...pLines.slice(0, a), ...subLines, ...pLines.slice(b + 1)].join(eol);
                assert.strictEqual(GscFormatter.formatRange(spliced, a, a + subLines.length - 1, opts, style), sub);
            }
        }
    });

    test('seeded chaos fuzzer preserves tokens and idempotency on malformed inputs and ranges', function () {
        this.timeout(10000);
        const rng = makeRng(0x55aa1234);
        const sp4: vscode.FormattingOptions = { insertSpaces: true, tabSize: 4 };
        const pieces = [
            '"', '\\', '\\\\', '\\"', '&"', '#"', 'a', '1', '1.', '.5', '+', '-', '++', '--', '%', '/', '*', '#', '&', '|', '!', '~', '=', '?', '.', ',',
            '//', '/*', '*/', '/#', '#/', '{', '}', '(', ')', '[', ']', ';', ':', '::', ' ', '\t',
            'else', 'case', 'default', 'do', 'if', 'switch', 'return', '#include', '@', "'", '\u00A0',
        ];
        const docPieces = [...pieces, '\r', '\n', '\r\n'];

        for (let t = 0; t < 400; t++) {
            const len = 4 + Math.floor(rng() * 14);
            let s = 'f()\n{\n';
            for (let k = 0; k < len; k++) {
                s += pick(rng, docPieces);
            }
            s += '\n}\n';
            const origBare = bare(s);
            const origTok = tokenStreamNorm(s);
            for (const style of ALL_STYLES) {
                const once = GscFormatter.formatContent(s, TAB, style);
                const twice = GscFormatter.formatContent(once, TAB, style);
                assert.strictEqual(bare(once), origBare);
                assert.strictEqual(tokenStreamNorm(once), origTok);
                assert.strictEqual(twice, once);
                const edit = GscFormatter.computeMinimalEdit(s, once);
                if (edit) {
                    assert.strictEqual(s.slice(0, edit.startOffset) + edit.newText + s.slice(edit.endOffset), once);
                }
            }
        }

        for (let t = 0; t < 400; t++) {
            const useCrlf = t % 2 === 0;
            const eol = useCrlf ? '\r\n' : '\n';
            const hasBom = t % 5 === 0;
            const nLines = 3 + Math.floor(rng() * 7);
            const lines: string[] = [];
            for (let li = 0; li < nLines; li++) {
                let l = '';
                const kMax = Math.floor(rng() * 7);
                for (let k = 0; k < kMax; k++) {
                    l += pick(rng, pieces);
                }
                lines.push(l);
            }
            const doc = (hasBom ? '\uFEFF' : '') + lines.join(eol) + eol;
            const docLines = (hasBom ? doc.slice(1) : doc).split(/\r?\n/);
            const a = Math.floor(rng() * docLines.length);
            const b = Math.min(docLines.length - 1, a + Math.floor(rng() * 5));
            const style = pick(rng, ALL_STYLES);
            const opts = t % 3 === 0 ? sp4 : TAB;

            const sub = GscFormatter.formatRange(doc, a, b, opts, style);
            const origSlice = (a === 0 && hasBom ? '\uFEFF' : '') + docLines.slice(a, b + 1).join(eol);
            assert.strictEqual(bare(sub), bare(origSlice));
            assert.strictEqual(sub.startsWith('\uFEFF'), a === 0 && hasBom);

            const subNoBom = (a === 0 && hasBom) ? sub.slice(1) : sub;
            const subLines = subNoBom.split(/\r?\n/);
            const spliced = (hasBom ? '\uFEFF' : '') + [...docLines.slice(0, a), ...subLines, ...docLines.slice(b + 1)].join(eol);
            assert.strictEqual(tokenStreamNorm(spliced), tokenStreamNorm(doc));
            assert.strictEqual(GscFormatter.formatRange(spliced, a, a + subLines.length - 1, opts, style), sub);
        }
    });

    test('all workspace .gsc fixtures preserve tokens, AST, and idempotency across all brace styles', function () {
        this.timeout(10000);
        const wsDir = path.join(__dirname, '..', '..', 'src', 'test', 'workspace');
        const files: string[] = [];
        const walk = (dir: string) => {
            for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, ent.name);
                if (ent.isDirectory()) {
                    walk(full);
                } else if (ent.name.toLowerCase().endsWith('.gsc')) {
                    files.push(full);
                }
            }
        };
        walk(wsDir);
        assert.ok(files.length > 0, `No .gsc files found under ${wsDir}`);

        for (const file of files) {
            const src = fs.readFileSync(file, 'utf8');
            const origBare = bare(src);
            const origTok = tokenStream(src);
            const origAst = astSignature(src);
            for (const style of ALL_STYLES) {
                const once = GscFormatter.formatContent(src, TAB, style);
                const twice = GscFormatter.formatContent(once, TAB, style);
                assert.strictEqual(bare(once), origBare, `Bare mismatch in ${file} (${style})`);
                assert.strictEqual(tokenStream(once), origTok, `Token mismatch in ${file} (${style})`);
                if (origAst !== null) {
                    assert.strictEqual(astSignature(once), origAst, `AST mismatch in ${file} (${style})`);
                }
                assert.strictEqual(twice, once, `Not idempotent in ${file} (${style})`);
            }
        }
    });
});
