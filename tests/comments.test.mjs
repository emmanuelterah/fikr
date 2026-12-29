import test from 'node:test';
import assert from 'node:assert/strict';
import { comments, wordy } from '../scripts/comments.mjs';
import { judge } from '../scripts/standards.mjs';

const texts = (lang, code) => comments(lang, code).map((c) => c.text);
const wording = (file, text) => judge(file, text, new Set(text.split('\n').map((_, i) => i + 1))).problems.filter((p) => /comment|docstring (names|talks|tells|explains)/.test(p)).map((p) => p.slice(file.length + 1));

test('finds comments, and nothing inside text, addresses or patterns', () => {
  assert.deepEqual(texts('py', 'a = "# no"  # yes\nb = \'it\\\'s # no\'\nc = """\n# no\n"""\n# yes 2\n'), ['# yes', '# yes 2']);
  assert.deepEqual(texts('js', 'const a = "// no", b = `\n// no ${c}`; // yes\nconst r = /[/]\\/\\/ no/g; x = a / b / c; /* yes\n2 */\nreturn /\\/\\*/.test(x);\n<a href="x">https://no.example</a>\n'), ['// yes', '/* yes\n2 */']);
  assert.deepEqual(texts('rs', "fn a<'x>(b: &'x str) { let c = '/'; } // yes\n"), ['// yes']);
  assert.deepEqual(texts('php', "<?php\n#[Attr]\n$a = '# no'; # yes\n// yes 2\n"), ['# yes', '// yes 2']);
  assert.deepEqual(texts('go', 'a := `\n// no`\n// yes\n'), ['// yes']);
});

test('one line is good, two is the most, and sections may follow', () => {
  assert.equal(wordy('Refunds part of a paid order.', 'py'), null);
  assert.equal(wordy('Refunds part of a paid order.\nThe rest stays refundable.', 'py'), null);
  assert.match(wordy('One.\nTwo.\nThree.', 'py'), /3 long lines/);
  assert.match(wordy('word '.repeat(60), 'py'), /long lines/);
  assert.equal(wordy('Refunds.\n\nArgs:\n    a: Cents.\n    b: Text\n        that goes on.\n\nReturns:\n    The refund.\n\nRaises:\n    XError: When.', 'py'), null);
  assert.equal(wordy('/**\n * Refunds.\n *\n * @param a cents\n * @param b text\n * @returns the refund\n * @throws {XError} when\n */', 'js'), null);
  assert.equal(wordy('/// <summary>\n/// Refunds.\n/// </summary>\n/// <param name="a">Cents.</param>\n/// <returns>The refund.</returns>', 'cs'), null);
});

test('history, phases, plans and the future are refused; ordinary words are not', () => {
  for (const t of ['Phase 2 of the payments work.', 'Built in stage 3.', 'Handles T4: refunds.', 'Added for task 3.', 'This was moved from the checkout module.', 'Was previously part of checkout.', 'Extracted from the order service.', 'Previously part of checkout.', 'Refactored to use a queue.', 'This has been moved to its own module.',
    'Replaces the old mailer.', 'TODO: retries.', 'Retries will be added later.', 'Returns zero for now.', 'Follows the approved plan.', 'No longer calls the API.', 'Bugfix for negative totals.', 'As requested, rounds up.']) assert.ok(wordy(t, 'py'), t);
  for (const t of ['Used to sign requests.', 'Returns whether the order was changed.', 'Creates a temporary file.', 'Added rows, newest first.', 'Moves the shipment to its next stage.', 'Updates the status to paid.', 'Finds orders placed before a date.',
    'The new balance, in cents.', 'Lists the phases of a project.', 'Fixes the seat for ten minutes.', 'Plans the route for one truck.', 'Reads the first version of a document.', 'The leave days an employee has left now.', 'Removes expired sessions.', 'Lists employees who no longer work here.', 'Releases a lock that is no longer needed.', 'Restores previously saved filters.', 'The page number to be removed.', 'Extracted text of one page.', 'Moved units per hour.', 'Handles stage 2 of an interview.', 'Goes to step 3 of the checkout.', 'The todo items of a user.', 'Cancels the plan of a customer.']) assert.equal(wordy(t, 'py'), null, t);
});

test('comments are refused everywhere except where the language keeps its docstrings', () => {
  assert.deepEqual(wording('src/a.py', '#!/usr/bin/env python3\n"""Refunds."""\nLIMIT = 5  # cents\n\n\ndef a():\n    """Pays."""\n    # load it\n    # and pay\n    return 1\n').map((x) => x.split(':')[0]), ['3', '8']);
  assert.deepEqual(wording('tests/test_a.py', '# --- helpers ---\nx = 1\n').length, 1);
  assert.deepEqual(wording('src/a.ts', '/** Refunds. */\nexport function a() {\n  // go\n  return b(/* first */ 1);\n}\n/* old */\n').map((x) => x.split(':')[0]), ['3', '4', '6']);
  assert.deepEqual(wording('a.go', '//go:build linux\n\n// Package a refunds.\npackage a\n\n// Pay pays.\nfunc Pay() {\n\t// go\n\tb()\n}\n\ntype T struct {\n\t// Limit in cents.\n\tLimit int\n}\n\n// stray\n\nvar x = 1\n').map((x) => x.split(':')[0]), ['8', '17']);
  assert.deepEqual(wording('a.rs', '//! Refunds.\n/// Pays.\npub fn a() {\n    // go\n}\n').length, 1);
  assert.deepEqual(wording('a.rb', '# frozen_string_literal: true\n\n# Refunds.\nclass A\n  # Pays.\n  def b\n    # go\n    c\n  end\nend\n').map((x) => x.split(':')[0]), ['7']);
  assert.deepEqual(wording('A.cs', '/// <summary>Refunds.</summary>\npublic class A {\n  // go\n}\n').length, 1);
  assert.deepEqual(wording('src/a.py', '"""Refunds.\n\nMoved here in phase 2.\n"""\n'), ['1: the docstring names a step of the build ("phase 2"). Say only what the code does now']);
  assert.deepEqual(judge('src/a.py', '"""Refunds."""\n# old note\nx = 1\n', new Set([3])).problems, []);
});
