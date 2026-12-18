/*
 * Commenter: extraction and formatting logic.
 *
 * Classic script (no modules) so the app also works when index.html is opened
 * straight from disk. Exposes `globalThis.Commenter`. Also loadable from Node
 * for testing: `require('./js/extract.js')`.
 */
(function (root) {
  'use strict';

  // Annotation subtypes we report, and the label shown for each.
  const KINDS = {
    Highlight: 'Highlight',
    Underline: 'Underline',
    StrikeOut: 'Strikeout',
    Squiggly: 'Squiggly',
    Text: 'Note',
    FreeText: 'Text box',
    Caret: 'Insertion',
  };
  const TEXT_MARKUP = new Set(['Highlight', 'Underline', 'StrikeOut', 'Squiggly']);
  const WORD_CHAR = /[\p{L}\p{N}]/u;

  // ---------------------------------------------------------------------------
  // Page geometry

  function itemHeight(item) {
    const t = item.transform;
    return item.height > 0 ? item.height : Math.hypot(t[2], t[3]) || 10;
  }

  /** Text items of a page, in PDF user space, horizontal text only. */
  function pageItems(textContent, measure) {
    const out = [];
    for (const item of textContent.items) {
      if (typeof item.str !== 'string' || item.str.length === 0) continue;
      const t = item.transform;
      if (Math.abs(t[1]) > 1e-3 || Math.abs(t[2]) > 1e-3) continue; // rotated / skewed
      const h = itemHeight(item);
      const x = t[4];
      const y = t[5];
      const style = (textContent.styles && textContent.styles[item.fontName]) || {};
      out.push({
        str: item.str,
        x,
        x1: x + item.width,
        y, // baseline
        h,
        yc: y + 0.3 * h, // visual centre of the glyphs
        lo: y - 0.2 * h,
        hi: y + 0.8 * h,
        width: item.width,
        style,
        measure,
        _chars: null,
      });
    }
    return out;
  }

  /** Per-character x extents of an item, scaled so they sum to the item width. */
  function itemChars(item) {
    if (item._chars) return item._chars;
    const chars = Array.from(item.str);
    let widths = item.measure ? item.measure(chars, item.style) : null;
    if (!widths || widths.length !== chars.length) widths = chars.map(() => 1);
    const total = widths.reduce((a, b) => a + b, 0) || 1;
    const scale = item.width / total;
    let x = item.x;
    item._chars = chars.map((ch, i) => {
      const w = widths[i] * scale;
      const c = { ch, x0: x, x1: x + w };
      x += w;
      return c;
    });
    return item._chars;
  }

  /** Group items into visual lines, top to bottom. */
  function buildLines(items) {
    const sorted = items.filter((it) => it.str.trim()).sort((a, b) => b.yc - a.yc || a.x - b.x);
    const lines = [];
    let cur = null;
    for (const it of sorted) {
      if (cur && ((it.yc >= cur.lo && it.yc <= cur.hi) || (cur.yc >= it.lo && cur.yc <= it.hi))) {
        cur.items.push(it);
        cur.lo = Math.min(cur.lo, it.lo);
        cur.hi = Math.max(cur.hi, it.hi);
      } else {
        cur = { items: [it], lo: it.lo, hi: it.hi, yc: it.yc, h: it.h };
        lines.push(cur);
      }
    }
    for (const l of lines) l.items.sort((a, b) => a.x - b.x);
    return lines;
  }

  function median(values) {
    if (!values.length) return 0;
    const s = [...values].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  /**
   * Detect line numbers printed in the margin (e.g. manuscripts typeset with
   * lineno). Returns [{value, yc}] or null when the page has none.
   */
  function detectPrintedNumbers(lines) {
    const pick = (side) => {
      const cands = [];
      for (const l of lines) {
        const it = side === 'left' ? l.items[0] : l.items[l.items.length - 1];
        const s = it.str.trim();
        if (/^\d{1,5}$/.test(s)) cands.push({ value: +s, yc: it.yc, edge: side === 'left' ? it.x1 : it.x, item: it });
      }
      if (cands.length < 5) return null;
      const edge = median(cands.map((c) => c.edge));
      const aligned = cands.filter((c) => Math.abs(c.edge - edge) < 4);
      if (aligned.length < 5) return null;
      aligned.sort((a, b) => b.yc - a.yc);
      let up = 0;
      for (let i = 1; i < aligned.length; i++) if (aligned[i].value > aligned[i - 1].value) up++;
      if (up / (aligned.length - 1) < 0.8) return null;
      return aligned;
    };
    const left = pick('left');
    const right = pick('right');
    const best = (left ? left.length : 0) >= (right ? right.length : 0) ? left : right;
    if (!best) return null;
    const gaps = [];
    for (let i = 1; i < best.length; i++) gaps.push(best[i - 1].yc - best[i].yc);
    best.lineGap = median(gaps) || 12;
    return best;
  }

  // ---------------------------------------------------------------------------
  // Highlighted text

  function quadBoxes(annot) {
    const q = annot.quadPoints;
    const boxes = [];
    if (q && q.length >= 8) {
      if (typeof q[0] === 'number') {
        for (let i = 0; i + 7 < q.length; i += 8) {
          const xs = [q[i], q[i + 2], q[i + 4], q[i + 6]];
          const ys = [q[i + 1], q[i + 3], q[i + 5], q[i + 7]];
          boxes.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
        }
      } else {
        // Older pdf.js: array of 4-point arrays.
        for (const quad of q) {
          const xs = quad.map((p) => p.x);
          const ys = quad.map((p) => p.y);
          boxes.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
        }
      }
    }
    if (!boxes.length && annot.rect) {
      const [x0, y0, x1, y1] = annot.rect;
      boxes.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0: Math.min(y0, y1), y1: Math.max(y0, y1) });
    }
    return boxes;
  }

  /** Merge quads that sit on the same line and touch, so word fragments rejoin. */
  function mergeBoxes(boxes) {
    const out = [];
    for (const b of boxes) {
      const prev = out[out.length - 1];
      const h = b.y1 - b.y0;
      if (prev) {
        const overlapY = Math.min(prev.y1, b.y1) - Math.max(prev.y0, b.y0);
        const sameLine = overlapY > 0.5 * Math.min(h, prev.y1 - prev.y0);
        const gap = b.x0 - prev.x1;
        if (sameLine && gap < 0.5 * h && gap > -h) {
          prev.x0 = Math.min(prev.x0, b.x0);
          prev.x1 = Math.max(prev.x1, b.x1);
          prev.y0 = Math.min(prev.y0, b.y0);
          prev.y1 = Math.max(prev.y1, b.y1);
          continue;
        }
      }
      out.push({ ...b });
    }
    return out;
  }

  /** Characters of the text line covered by a box, ordered left to right. */
  function lineCharsForBox(items, box) {
    const hits = items
      .filter((it) => it.yc >= box.y0 && it.yc <= box.y1 && it.x1 > box.x0 - 2 * it.h && it.x < box.x1 + 2 * it.h)
      .sort((a, b) => a.x - b.x);
    const chars = [];
    let prev = null;
    for (const it of hits) {
      const cs = itemChars(it);
      if (prev && cs.length) {
        const gap = it.x - prev.x1;
        const last = chars[chars.length - 1];
        if (gap > 0.15 * it.h && last && !/\s/.test(last.ch) && !/\s/.test(cs[0].ch)) {
          chars.push({ ch: ' ', x0: prev.x1, x1: it.x });
        }
      }
      chars.push(...cs);
      prev = it;
    }
    return chars;
  }

  function textFromRange(chars, s, e) {
    if (s < 0 || e < s) return '';
    return chars
      .slice(s, e + 1)
      .map((c) => c.ch)
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Characters whose centre falls inside the box. */
  function selectByChars(chars, box) {
    let s = -1;
    let e = -1;
    chars.forEach((c, i) => {
      const mid = (c.x0 + c.x1) / 2;
      if (mid >= box.x0 && mid <= box.x1) {
        if (s < 0) s = i;
        e = i;
      }
    });
    return textFromRange(chars, s, e);
  }

  /**
   * Whole words at least half covered by the box, plus punctuation right next
   * to them that is inside the box. Absorbs small glyph-width estimation errors.
   */
  function selectByWords(chars, box) {
    const words = [];
    for (let i = 0; i < chars.length; ) {
      if (!WORD_CHAR.test(chars[i].ch)) {
        i++;
        continue;
      }
      let j = i;
      // Keep apostrophes / hyphens inside words ("don't", "well-known").
      while (
        j + 1 < chars.length &&
        (WORD_CHAR.test(chars[j + 1].ch) ||
          (/['’\-‐]/.test(chars[j + 1].ch) && j + 2 < chars.length && WORD_CHAR.test(chars[j + 2].ch)))
      ) {
        j++;
      }
      words.push({ s: i, e: j, x0: chars[i].x0, x1: chars[j].x1 });
      i = j + 1;
    }
    const picked = words.filter((w) => {
      const cover = Math.min(w.x1, box.x1) - Math.max(w.x0, box.x0);
      return cover > 0 && cover >= 0.5 * (w.x1 - w.x0);
    });
    if (!picked.length) return selectByChars(chars, box);
    let s = picked[0].s;
    let e = picked[picked.length - 1].e;
    const inside = (c) => {
      const mid = (c.x0 + c.x1) / 2;
      return mid >= box.x0 && mid <= box.x1;
    };
    while (s > 0 && !/\s/.test(chars[s - 1].ch) && !WORD_CHAR.test(chars[s - 1].ch) && inside(chars[s - 1])) s--;
    while (e + 1 < chars.length && !/\s/.test(chars[e + 1].ch) && !WORD_CHAR.test(chars[e + 1].ch) && inside(chars[e + 1])) e++;
    return textFromRange(chars, s, e);
  }

  // ---------------------------------------------------------------------------
  // Line numbers

  function lineIndexAt(lines, yc) {
    let best = -1;
    let bestD = Infinity;
    lines.forEach((l, i) => {
      const d = yc >= l.lo && yc <= l.hi ? 0 : Math.min(Math.abs(yc - l.lo), Math.abs(yc - l.hi));
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  function printedNumberAt(numbers, yc) {
    if (!numbers) return null;
    let best = null;
    let bestD = Infinity;
    for (const n of numbers) {
      const d = Math.abs(n.yc - yc);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best && bestD < 0.75 * numbers.lineGap ? best.value : null;
  }

  // ---------------------------------------------------------------------------
  // Dates

  function parsePdfDate(s) {
    if (!s || typeof s !== 'string') return null;
    const m = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(s);
    if (!m) return null;
    const [, y, mo = '01', d = '01', h = '00', mi = '00'] = m;
    return `${y}-${mo}-${d} ${h}:${mi}`;
  }

  // ---------------------------------------------------------------------------
  // Main extraction

  /**
   * @param pdf  pdf.js PDFDocumentProxy
   * @param opts { measure?: (chars: string[], style) => number[], onProgress?: (done, total) => void }
   * @returns { entries, pageCount, printedPages }
   */
  async function extractAnnotations(pdf, opts = {}) {
    const entries = [];
    const replies = [];
    let lineOffset = 0;
    let printedPages = 0;

    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const [annots, textContent] = await Promise.all([page.getAnnotations(), page.getTextContent()]);
      const items = pageItems(textContent, opts.measure);
      const lines = buildLines(items);
      const numbers = detectPrintedNumbers(lines);
      if (numbers) printedPages++;
      // Do not let printed numbers leak into highlighted text.
      const numberItems = new Set(numbers ? numbers.map((n) => n.item) : []);
      const textItems = items.filter((it) => !numberItems.has(it));

      const lineInfo = (yc) => {
        const idx = lineIndexAt(lines, yc);
        const page = idx >= 0 ? idx + 1 : null;
        return {
          page,
          document: page != null ? page + lineOffset : null,
          printed: printedNumberAt(numbers, yc),
        };
      };

      for (const a of annots) {
        const kind = KINDS[a.subtype];
        if (!kind) continue;
        const comment = ((a.contentsObj && a.contentsObj.str) || a.contents || '').replace(/\r\n?/g, '\n').trim();
        const author = ((a.titleObj && a.titleObj.str) || a.title || '').trim();
        const date = parsePdfDate(a.modificationDate || a.creationDate);

        if (a.inReplyTo) {
          replies.push({ parent: a.inReplyTo, author, comment, date });
          continue;
        }

        const boxes = TEXT_MARKUP.has(a.subtype) ? mergeBoxes(quadBoxes(a)) : [];
        const segWords = [];
        const segChars = [];
        for (const box of boxes) {
          const chars = lineCharsForBox(textItems, box);
          segWords.push(selectByWords(chars, box));
          segChars.push(selectByChars(chars, box));
        }

        let topY;
        let bottomY;
        if (boxes.length) {
          topY = (boxes[0].y0 + boxes[0].y1) / 2;
          const last = boxes[boxes.length - 1];
          bottomY = (last.y0 + last.y1) / 2;
        } else {
          const r = a.rect || [0, 0, 0, 0];
          // Notes: the icon's top edge marks the spot.
          topY = bottomY = Math.max(r[1], r[3]) - 0.3 * Math.min(10, Math.abs(r[3] - r[1]));
        }
        const x = boxes.length ? boxes[0].x0 : a.rect ? Math.min(a.rect[0], a.rect[2]) : 0;

        entries.push({
          id: a.id,
          type: kind,
          page: p,
          sortKey: [p, -topY, x],
          comment,
          author,
          date,
          segments: { words: segWords, chars: segChars },
          lineStart: lineInfo(topY),
          lineEnd: lineInfo(bottomY),
          replies: [],
        });
      }
      lineOffset += lines.length;
      page.cleanup();
      if (opts.onProgress) opts.onProgress(p, pdf.numPages);
    }

    const byId = new Map(entries.map((e) => [e.id, e]));
    for (const r of replies) {
      const parent = byId.get(r.parent);
      if (parent && r.comment) parent.replies.push(r);
    }

    entries.sort((a, b) => {
      for (let i = 0; i < 3; i++) if (a.sortKey[i] !== b.sortKey[i]) return a.sortKey[i] - b.sortKey[i];
      return 0;
    });
    entries.forEach((e, i) => (e.n = i + 1));
    return { entries, pageCount: pdf.numPages, printedPages };
  }

  // ---------------------------------------------------------------------------
  // Views of an entry, given display options

  function joinSegments(segments, dehyphenate) {
    let out = '';
    for (const seg of segments) {
      if (!seg) continue;
      if (!out) out = seg;
      else if (dehyphenate && /[\p{L}][-‐]$/u.test(out) && /^\p{Ll}/u.test(seg)) out = out.slice(0, -1) + seg;
      else out += ' ' + seg;
    }
    return out;
  }

  function lineValue(info, mode) {
    if (mode === 'printed' || mode === 'auto') {
      if (info.printed != null) return info.printed;
      if (mode === 'printed') return null;
      return info.page;
    }
    return mode === 'document' ? info.document : info.page;
  }

  function lineLabel(entry, mode) {
    const a = lineValue(entry.lineStart, mode);
    const b = lineValue(entry.lineEnd, mode);
    if (a == null) return '';
    return b == null || b === a ? String(a) : `${a}–${b}`;
  }

  /** Flatten an entry into plain fields for templates and tables. */
  function fields(entry, opts) {
    const words = opts.wholeWords !== false;
    const text = joinSegments(words ? entry.segments.words : entry.segments.chars, opts.dehyphenate !== false);
    const mode = opts.lineMode || 'auto';
    const a = lineValue(entry.lineStart, mode);
    const b = lineValue(entry.lineEnd, mode);
    return {
      n: String(entry.n),
      page: String(entry.page),
      line: lineLabel(entry, mode),
      lineStart: a == null ? '' : String(a),
      lineEnd: b == null ? (a == null ? '' : String(a)) : String(b),
      text,
      comment: entry.comment,
      author: entry.author,
      date: entry.date || '',
      type: entry.type,
      replies: entry.replies.map((r) => (r.author ? `${r.author}: ${r.comment}` : r.comment)).join(' | '),
    };
  }

  // ---------------------------------------------------------------------------
  // Export formats

  const COLUMNS = [
    { key: 'n', label: '#' },
    { key: 'page', label: 'Page' },
    { key: 'line', label: 'Line' },
    { key: 'text', label: 'Highlighted text' },
    { key: 'comment', label: 'Comment' },
    { key: 'author', label: 'Author' },
    { key: 'date', label: 'Date' },
    { key: 'type', label: 'Type' },
    { key: 'replies', label: 'Replies' },
  ];

  const TEMPLATE_PRESETS = {
    quote: {
      label: 'Quote, then comment',
      template: 'p. {page}[[, l. {line}]][[: "{text}"]]\n{comment}',
      separator: '\n\n',
    },
    lineComment: {
      label: 'Line: comment',
      template: '[[L{line}: ]]{comment}',
      separator: '\n',
    },
    pageLineComment: {
      label: 'Page & line: comment',
      template: 'Page {page}[[, line {line}]]: {comment}',
      separator: '\n',
    },
    markdown: {
      label: 'Markdown list',
      template: '- **p. {page}[[, l. {line}]]**[[: "{text}"]]\n  {comment}',
      separator: '\n',
    },
    commentsOnly: {
      label: 'Comments only',
      template: '{comment}',
      separator: '\n\n',
    },
  };

  /**
   * Fill {placeholders}. `[[ ... ]]` is optional: dropped when any placeholder
   * inside it is empty. A template line whose placeholders are all empty is
   * dropped too, so a missing comment does not leave a blank line.
   */
  function applyTemplate(template, f) {
    // Multi-line values keep the indentation of the template line they sit on.
    const fill = (s) => {
      const indent = /^[ \t]*/.exec(s)[0];
      return s.replace(/\{(\w+)\}/g, (m, k) => (k in f ? String(f[k]).replace(/\n/g, '\n' + indent) : m));
    };
    const keys = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((k) => k in f);
    const withOptional = template.replace(/\[\[([\s\S]*?)\]\]/g, (m, inner) =>
      keys(inner).some((k) => !f[k]) ? '' : inner,
    );
    return withOptional
      .split('\n')
      .filter((line) => {
        const ks = keys(line);
        return !ks.length || ks.some((k) => f[k]);
      })
      .map(fill)
      .join('\n');
  }

  function csvCell(v, delim) {
    const s = String(v);
    return s.includes(delim) || /["\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function mdCell(v) {
    return String(v).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
  }

  /**
   * @param entries  from extractAnnotations (already filtered)
   * @param opts     { format: 'template'|'csv'|'tsv'|'mdtable'|'json', template, separator,
   *                   columns: string[], lineMode, wholeWords, dehyphenate, header }
   */
  function formatEntries(entries, opts) {
    const rows = entries.map((e) => fields(e, opts));
    const cols = COLUMNS.filter((c) => (opts.columns || []).includes(c.key));
    switch (opts.format) {
      case 'csv':
      case 'tsv': {
        const d = opts.format === 'csv' ? ',' : '\t';
        const cell = (v) => (d === '\t' ? String(v).replace(/[\t\r\n]+/g, ' ') : csvCell(v, d));
        const lines = rows.map((r) => cols.map((c) => cell(r[c.key])).join(d));
        if (opts.header !== false) lines.unshift(cols.map((c) => cell(c.label)).join(d));
        return lines.join('\n');
      }
      case 'mdtable': {
        const head = '| ' + cols.map((c) => c.label).join(' | ') + ' |';
        const rule = '| ' + cols.map(() => '---').join(' | ') + ' |';
        return [head, rule, ...rows.map((r) => '| ' + cols.map((c) => mdCell(r[c.key])).join(' | ') + ' |')].join('\n');
      }
      case 'json':
        return JSON.stringify(
          rows.map((r) => Object.fromEntries(cols.map((c) => [c.key, r[c.key]]))),
          null,
          2,
        );
      default: {
        const sep = (opts.separator == null ? '\n\n' : opts.separator).replace(/\\n/g, '\n').replace(/\\t/g, '\t');
        return rows
          .map((r) => applyTemplate(opts.template || '', r))
          .filter((s) => s.trim())
          .join(sep);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Documents: Markdown file and rich text (HTML) for pasting into Google Docs

  /** The parts shown for one entry; empty parts are dropped by the renderers. */
  function documentEntry(entry, opts) {
    const f = fields(entry, opts);
    return {
      location: `p. ${f.page}${f.line ? `, l. ${f.line}` : ''}`,
      text: f.text,
      comment: entry.comment || '',
      replies: entry.replies.filter((r) => r.comment).map((r) => ({ author: r.author || '', comment: r.comment })),
    };
  }

  /** Paragraphs of a multi-line value: split on blank lines, keep single line breaks. */
  function paragraphs(s) {
    return String(s)
      .replace(/\r\n?/g, '\n')
      .split(/\n[ \t]*\n+/)
      .map((p) => p.split('\n').map((l) => l.trim()).filter(Boolean))
      .filter((lines) => lines.length);
  }

  /**
   * Markdown document: `# <title>: comments`, then for each entry its bold
   * location, the highlighted text as a blockquote, the comment and replies.
   */
  function toMarkdown(entries, opts = {}, title = '') {
    const hard = (lines) => lines.join('  \n'); // trailing double space: a line break
    const out = [`# ${title ? title + ': ' : ''}comments`];
    for (const e of entries) {
      const d = documentEntry(e, opts);
      const parts = [`**${d.location}**`];
      if (d.text) parts.push('> ' + d.text.replace(/\n/g, '\n> '));
      for (const p of paragraphs(d.comment)) parts.push(hard(p));
      if (d.replies.length) {
        parts.push(
          d.replies
            .map((r) => {
              // Continuation lines are indented to stay inside the list item.
              const body = paragraphs(r.comment)
                .map((p) => p.join('  \n  '))
                .join('\n\n  ');
              return `- ${r.author ? `**${r.author}:** ` : ''}${body}`;
            })
            .join('\n'),
        );
      }
      out.push(parts.join('\n\n'));
    }
    return out.join('\n\n') + '\n';
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  /** Simple HTML with the same structure as toMarkdown, for the clipboard. */
  function toHtml(entries, opts = {}, title = '') {
    const lines = (p) => p.map(escapeHtml).join('<br>');
    const out = [`<h1>${escapeHtml(`${title ? title + ': ' : ''}comments`)}</h1>`];
    for (const e of entries) {
      const d = documentEntry(e, opts);
      out.push(`<p><b>${escapeHtml(d.location)}</b></p>`);
      if (d.text) out.push(`<blockquote><i>“${escapeHtml(d.text)}”</i></blockquote>`);
      for (const p of paragraphs(d.comment)) out.push(`<p>${lines(p)}</p>`);
      if (d.replies.length) {
        out.push(
          '<ul>' +
            d.replies
              .map((r) => `<li>${r.author ? `<b>${escapeHtml(r.author)}:</b> ` : ''}${paragraphs(r.comment).map(lines).join('<br>')}</li>`)
              .join('') +
            '</ul>',
        );
      }
    }
    return out.join('\n');
  }

  const api = {
    extractAnnotations,
    formatEntries,
    fields,
    toMarkdown,
    toHtml,
    COLUMNS,
    TEMPLATE_PRESETS,
    _internal: { buildLines, detectPrintedNumbers, joinSegments, selectByWords, selectByChars, parsePdfDate },
  };
  root.Commenter = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
