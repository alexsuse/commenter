import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const C = createRequire(import.meta.url)('../js/extract.js');
const data = new Uint8Array(fs.readFileSync(new URL('./fixture.pdf', import.meta.url)));
const pdf = await pdfjs.getDocument({ data, verbosity: 0 }).promise;
const res = await C.extractAnnotations(pdf);
const rows = (opts = {}) => res.entries.map((e) => C.fields(e, opts));

test('finds annotations in reading order, replies folded into parents', () => {
  assert.equal(res.entries.length, 5);
  assert.deepEqual(res.entries.map((e) => e.type), ['Highlight', 'Highlight', 'Highlight', 'Note', 'Underline']);
  assert.equal(rows()[0].replies, 'Author: Agreed, fix it.');
});

test('extracts highlighted text, joining hyphenated line breaks', () => {
  assert.deepEqual(rows().map((r) => r.text), ['brown fox', 'tedious', 'many comments spread', '', 'short remark']);
  assert.equal(rows({ dehyphenate: false })[2].text, 'many com- ments spread');
});

test('line numbers: printed, per page, across document', () => {
  assert.equal(res.printedPages, 1);
  assert.deepEqual(rows({ lineMode: 'auto' }).map((r) => r.line), ['1', '3', '4–5', '6', '2']);
  assert.deepEqual(rows({ lineMode: 'printed' }).map((r) => r.line), ['1', '3', '4–5', '6', '']);
  // Page 1 has 7 text lines plus a footer, so page 2 line 2 is document line 10.
  assert.equal(rows({ lineMode: 'document' })[4].line, '10');
});

test('formats', () => {
  const csv = C.formatEntries(res.entries, { format: 'csv', columns: ['page', 'line', 'comment'] });
  assert.equal(csv.split('\n')[1], '1,1,"Should be ""red fox""?"');
  const quote = C.formatEntries(res.entries.slice(3, 4), {
    format: 'template',
    template: C.TEMPLATE_PRESETS.quote.template,
  });
  assert.equal(quote, 'p. 1, l. 6\nGeneral: add a figure here.');
  const md = C.formatEntries(res.entries.slice(2, 3), { format: 'template', template: C.TEMPLATE_PRESETS.markdown.template });
  assert.equal(md, '- **p. 1, l. 4–5**: "many comments spread"\n  Rephrase.\n  Too long.');
  const json = JSON.parse(C.formatEntries(res.entries, { format: 'json', columns: ['text'] }));
  assert.deepEqual(json[0], { text: 'brown fox' });
});

test('markdown document', () => {
  const md = C.toMarkdown(res.entries.slice(0, 4), {}, 'paper');
  assert.equal(
    md,
    [
      '# paper: comments',
      '**p. 1, l. 1**',
      '> brown fox',
      'Should be "red fox"?',
      '- **Author:** Agreed, fix it.',
      '**p. 1, l. 3**',
      '> tedious',
      '**p. 1, l. 4–5**',
      '> many comments spread',
      'Rephrase.  \nToo long.',
      '**p. 1, l. 6**',
      'General: add a figure here.',
    ].join('\n\n') + '\n',
  );
  // Follows the line-number and text options.
  const printed = C.toMarkdown(res.entries.slice(4), { lineMode: 'printed' }, 'paper');
  assert.match(printed, /\*\*p\. 2\*\*\n\n> short remark/);
  assert.match(C.toMarkdown(res.entries.slice(2, 3), { dehyphenate: false }), /^# comments\n\n.*\n\n> many com- ments spread/);
});

test('html for Google Docs escapes PDF text and keeps line breaks', () => {
  const html = C.toHtml(res.entries.slice(0, 3), {}, 'a <b> & c');
  assert.match(html, /^<h1>a &lt;b&gt; &amp; c: comments<\/h1>/);
  assert.match(html, /<p><b>p\. 1, l\. 1<\/b><\/p>\n<blockquote><i>“brown fox”<\/i><\/blockquote>\n<p>Should be &quot;red fox&quot;\?<\/p>/);
  assert.match(html, /<ul><li><b>Author:<\/b> Agreed, fix it\.<\/li><\/ul>/);
  assert.match(html, /<p>Rephrase\.<br>Too long\.<\/p>/);
  // No comment: no empty paragraph.
  assert.match(html, /“tedious”<\/i><\/blockquote>\n<p><b>p\. 1, l\. 4–5/);
  const evil = { ...res.entries[0], comment: '<img src=x onerror=alert(1)>', author: 'x', replies: [{ author: '<s>', comment: 'a&b' }] };
  const out = C.toHtml([evil], {}, '');
  assert.ok(!/<img|<s>/.test(out));
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(out, /<b>&lt;s&gt;:<\/b> a&amp;b/);
});
