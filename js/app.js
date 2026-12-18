/* Commenter: UI wiring. Depends on js/extract.js (globalThis.Commenter). */
(function () {
  'use strict';
  const C = window.Commenter;
  const $ = (id) => document.getElementById(id);
  const PREFS_KEY = 'commenter.prefs.v1';

  let pdfjs = null;
  let pdfjsOptions = {};
  let pendingFile = null;
  let entries = [];
  let fileName = 'comments';
  const excluded = new Set();

  const FORMATS = [
    ...Object.entries(C.TEMPLATE_PRESETS).map(([k, p]) => ({ value: 'preset:' + k, label: p.label })),
    { value: 'custom', label: 'Custom template' },
    { value: 'tsv', label: 'Spreadsheet (TSV, pastes into Excel / Sheets)' },
    { value: 'csv', label: 'CSV' },
    { value: 'mdtable', label: 'Markdown table' },
    { value: 'json', label: 'JSON' },
  ];
  const EXT = { tsv: 'tsv', csv: 'csv', mdtable: 'md', json: 'json' };

  // ---------------------------------------------------------------- prefs

  const defaults = {
    lineMode: 'auto',
    wholeWords: true,
    dehyphenate: true,
    onlyCommented: false,
    includeNotes: true,
    format: 'preset:quote',
    template: C.TEMPLATE_PRESETS.quote.template,
    separator: '\\n\\n',
    columns: ['page', 'line', 'text', 'comment'],
  };
  let prefs = { ...defaults };
  try {
    prefs = { ...defaults, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch (_) {
    /* ignore */
  }
  const savePrefs = () => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (_) {
      /* ignore */
    }
  };

  // ---------------------------------------------------------------- setup

  $('format').innerHTML = FORMATS.map((f) => `<option value="${f.value}">${f.label}</option>`).join('');
  $('columns').innerHTML = C.COLUMNS.map(
    (c) => `<label class="check"><input type="checkbox" value="${c.key}"> ${c.label}</label>`,
  ).join('');

  function applyPrefsToControls() {
    $('lineMode').value = prefs.lineMode;
    $('wholeWords').checked = prefs.wholeWords;
    $('dehyphenate').checked = prefs.dehyphenate;
    $('onlyCommented').checked = prefs.onlyCommented;
    $('includeNotes').checked = prefs.includeNotes;
    $('format').value = prefs.format;
    $('template').value = prefs.template;
    $('separator').value = prefs.separator;
    for (const cb of $('columns').querySelectorAll('input')) cb.checked = prefs.columns.includes(cb.value);
  }
  applyPrefsToControls();

  // ---------------------------------------------------------------- loading

  function setStatus(msg, isError) {
    $('status').textContent = msg;
    $('status').classList.toggle('error', !!isError);
  }

  // Glyph widths for estimating where inside a text run a highlight starts/ends.
  const canvas = document.createElement('canvas').getContext('2d');
  const widthCache = new Map();
  function measure(chars, style) {
    const family = (style && style.fontFamily) || 'sans-serif';
    canvas.font = `100px ${family}`;
    return chars.map((ch) => {
      const key = family + '\u0000' + ch;
      let w = widthCache.get(key);
      if (w === undefined) {
        w = canvas.measureText(ch).width;
        widthCache.set(key, w);
      }
      return w;
    });
  }

  async function load(file) {
    if (!pdfjs) {
      pendingFile = file;
      setStatus('Loading PDF reader…');
      return;
    }
    fileName = file.name.replace(/\.pdf$/i, '') || 'comments';
    setStatus(`Reading ${file.name}…`);
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const task = pdfjs.getDocument({ data, ...pdfjsOptions });
      const pdf = await task.promise;
      const res = await C.extractAnnotations(pdf, {
        measure,
        onProgress: (p, n) => setStatus(`Reading ${file.name}: page ${p} of ${n}…`),
      });
      task.destroy();
      entries = res.entries;
      excluded.clear();
      const printed = res.printedPages ? ` Printed line numbers found on ${res.printedPages} page(s).` : '';
      setStatus(
        `${file.name}: ${entries.length} annotation(s) on ${res.pageCount} page(s).${printed} Drop another file to replace.`,
      );
      $('workspace').hidden = false;
      $('drop').classList.add('compact');
      render();
    } catch (err) {
      console.error(err);
      const msg = err && err.name === 'PasswordException' ? 'This PDF is password protected.' : `Could not read this PDF (${err && err.message}).`;
      setStatus(msg, true);
    }
  }

  // ---------------------------------------------------------------- rendering

  function currentOpts() {
    const f = prefs.format;
    const isTemplate = f.startsWith('preset:') || f === 'custom';
    return {
      format: isTemplate ? 'template' : f,
      template: prefs.template,
      separator: prefs.separator,
      columns: prefs.columns,
      lineMode: prefs.lineMode,
      wholeWords: prefs.wholeWords,
      dehyphenate: prefs.dehyphenate,
    };
  }

  function visibleEntries() {
    return entries.filter(
      (e) => (prefs.includeNotes || e.segments.words.length) && (!prefs.onlyCommented || e.comment || e.replies.length),
    );
  }

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  function render() {
    const opts = currentOpts();
    const shown = visibleEntries();
    const isTemplate = opts.format === 'template';
    $('templateOpts').hidden = !isTemplate;
    $('columnOpts').hidden = isTemplate;
    const skipped = prefs.onlyCommented
      ? entries.filter((e) => (prefs.includeNotes || e.segments.words.length) && !e.comment && !e.replies.length).length
      : 0;
    $('count').textContent = `(${shown.length - shown.filter((e) => excluded.has(e.id)).length} of ${shown.length} selected${
      skipped ? ` · ${skipped} hidden without comment` : ''
    })`;

    $('list').innerHTML = shown.length
      ? shown
          .map((e) => {
            const f = C.fields(e, opts);
            const loc = `p. ${f.page}${f.line ? `, l. ${f.line}` : ''}`;
            return `<li class="item${excluded.has(e.id) ? ' off' : ''}" data-id="${esc(e.id)}">
          <input type="checkbox" aria-label="Include in export" ${excluded.has(e.id) ? '' : 'checked'}>
          <div class="body">
            <div class="meta"><span class="loc">${esc(loc)}</span><span class="tag">${esc(e.type)}</span>${f.author ? `<span class="muted">${esc(f.author)}</span>` : ''}</div>
            ${f.text ? `<blockquote>${esc(f.text)}</blockquote>` : ''}
            ${f.comment ? `<p class="comment">${esc(f.comment)}</p>` : '<p class="comment muted">No comment</p>'}
            ${e.replies.map((r) => `<p class="reply"><b>${esc(r.author || 'Reply')}:</b> ${esc(r.comment)}</p>`).join('')}
          </div>
          <button type="button" class="copy-one" title="Copy this entry in the export format">Copy</button>
        </li>`;
          })
          .join('')
      : '<li class="empty">No annotations match. The PDF may have no highlights or notes, or they may be flattened into the page.</li>';

    const chosen = shown.filter((e) => !excluded.has(e.id));
    $('downloadMd').disabled = $('copyGdocs').disabled = !chosen.length;
    $('output').value = C.formatEntries(chosen, opts);
  }

  // ---------------------------------------------------------------- actions

  let toastTimer;
  function toast(msg, ms = 1600) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast('Copied');
  }

  $('copy').addEventListener('click', () => copyText($('output').value));

  function saveFile(text, type, name) {
    const blob = new Blob([text], { type: type + ';charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  $('download').addEventListener('click', () => {
    const opts = currentOpts();
    const ext = EXT[opts.format] || (prefs.format === 'preset:markdown' ? 'md' : 'txt');
    const type = opts.format === 'json' ? 'application/json' : 'text/plain';
    saveFile($('output').value, type, `${fileName}-comments.${ext}`);
  });

  /** Ticked entries among those shown, as exported. */
  const chosenEntries = () => visibleEntries().filter((e) => !excluded.has(e.id));

  $('downloadMd').addEventListener('click', () => {
    saveFile(C.toMarkdown(chosenEntries(), currentOpts(), fileName), 'text/markdown', `${fileName}-comments.md`);
  });

  /** Put rich text on the clipboard; true on success. */
  async function copyRich(html, text) {
    const doc = `<meta charset="utf-8">${html}`;
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([doc], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        }),
      ]);
      return true;
    } catch (_) {
      // Older browsers: copy a selected, rendered copy of the HTML.
      const box = document.createElement('div');
      box.contentEditable = 'true';
      box.innerHTML = html; // PDF-derived text is escaped by Commenter.toHtml
      box.style.cssText = 'position:fixed;left:-10000px;top:0;white-space:normal;';
      document.body.appendChild(box);
      const range = document.createRange();
      range.selectNodeContents(box);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (_) {
        /* ignore */
      }
      sel.removeAllRanges();
      box.remove();
      return ok;
    }
  }

  $('copyGdocs').addEventListener('click', async () => {
    const chosen = chosenEntries();
    const opts = currentOpts();
    const ok = await copyRich(C.toHtml(chosen, opts, fileName), C.toMarkdown(chosen, opts, fileName));
    if (!ok) {
      toast('Could not copy. Use Download .md instead.');
      return;
    }
    window.open('https://docs.new', '_blank', 'noopener');
    toast('Copied. Paste into the new Google Doc (Ctrl+V)', 4000);
  });

  $('list').addEventListener('click', (ev) => {
    const li = ev.target.closest('li.item');
    if (!li) return;
    const id = li.dataset.id;
    if (ev.target.matches('.copy-one')) {
      const e = entries.find((x) => x.id === id);
      const opts = currentOpts();
      // A single entry: no header row for tables.
      const text = ['csv', 'tsv'].includes(opts.format)
        ? C.formatEntries([e], { ...opts, header: false })
        : C.formatEntries([e], opts);
      copyText(text);
    } else if (ev.target.matches('input[type=checkbox]')) {
      if (ev.target.checked) excluded.delete(id);
      else excluded.add(id);
      render();
    }
  });

  $('selectAll').addEventListener('click', () => {
    excluded.clear();
    render();
  });
  $('selectNone').addEventListener('click', () => {
    for (const e of visibleEntries()) excluded.add(e.id);
    render();
  });

  const bind = (id, key, prop = 'value') =>
    $(id).addEventListener(prop === 'checked' ? 'change' : 'input', () => {
      prefs[key] = $(id)[prop];
      savePrefs();
      render();
    });
  bind('lineMode', 'lineMode');
  bind('wholeWords', 'wholeWords', 'checked');
  bind('dehyphenate', 'dehyphenate', 'checked');
  bind('onlyCommented', 'onlyCommented', 'checked');
  bind('includeNotes', 'includeNotes', 'checked');
  bind('separator', 'separator');

  $('format').addEventListener('change', () => {
    prefs.format = $('format').value;
    if (prefs.format.startsWith('preset:')) {
      const p = C.TEMPLATE_PRESETS[prefs.format.slice(7)];
      prefs.template = p.template;
      prefs.separator = JSON.stringify(p.separator).slice(1, -1); // escaped form, matches <option> values
      $('template').value = prefs.template;
      $('separator').value = prefs.separator;
    }
    savePrefs();
    render();
  });

  $('template').addEventListener('input', () => {
    prefs.template = $('template').value;
    if (prefs.format.startsWith('preset:')) {
      prefs.format = 'custom';
      $('format').value = 'custom';
    }
    savePrefs();
    render();
  });

  $('columns').addEventListener('change', () => {
    prefs.columns = [...$('columns').querySelectorAll('input:checked')].map((cb) => cb.value);
    savePrefs();
    render();
  });

  // ---------------------------------------------------------------- file input

  $('file').addEventListener('change', () => {
    const f = $('file').files[0];
    if (f) load(f);
    $('file').value = '';
  });
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach((t) =>
    document.addEventListener(t, (e) => {
      e.preventDefault();
      drop.classList.add('over');
    }),
  );
  ['dragleave', 'drop'].forEach((t) =>
    document.addEventListener(t, (e) => {
      e.preventDefault();
      if (t === 'drop' || e.target === drop) drop.classList.remove('over');
    }),
  );
  document.addEventListener('drop', (e) => {
    const f = [...(e.dataTransfer.files || [])].find((x) => /\.pdf$/i.test(x.name) || x.type === 'application/pdf');
    if (f) load(f);
    else if (e.dataTransfer.files.length) setStatus('That is not a PDF file.', true);
  });

  window.CommenterApp = {
    ready(lib, options) {
      pdfjs = lib;
      pdfjsOptions = options || {};
      if (pendingFile) load(pendingFile);
    },
    fail(msg, err) {
      console.error(err);
      setStatus(msg, true);
    },
  };
})();
