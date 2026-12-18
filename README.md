<img src="assets/icon.svg" width="64" height="64" alt="">

# commenter

Extract highlighted text and comments from a PDF for easy copy-pasting.

Open `index.html` in a browser (double-clicking works, no server needed) and drop in a PDF.
Everything runs locally; the file is never uploaded. pdf.js is loaded from jsDelivr, so the first load needs internet.

## What it reads

- Highlight, underline, strikeout and squiggly annotations, with the text under them and their comment
- Sticky notes and text boxes (comment only)
- Replies, attached to the annotation they answer
- Author and date

## Line numbers

- **Auto**: uses line numbers printed in the margin (e.g. manuscripts with `lineno`) when a page has them, otherwise counts lines on the page
- **Count per page** / **Count across document**: counts text lines, including headers and footers
- **Printed only**: blank when the page has no printed numbers

## Export formats

- Text templates: *Quote, then comment*, *Line: comment*, *Page & line: comment*, *Markdown list*, *Comments only*, or your own.
  Placeholders: `{page} {line} {lineStart} {lineEnd} {text} {comment} {author} {date} {type} {replies} {n}`.
  Wrap a part in `[[ ]]` to drop it when a placeholder inside is empty.
- Spreadsheet (TSV), CSV, Markdown table, JSON, with columns you choose

Copy everything, copy one entry, or download. Untick entries to leave them out, or tick **Skip highlights without comments** in the Export panel. Settings are remembered.

Whatever the format, two buttons export the ticked entries as a document (heading, then each entry's page and line, highlighted text as a quote, comment and replies), following the line-number and text options:

- **Download .md**: saves `<pdf name>-comments.md`
- **Copy for Google Docs**: copies the document as formatted text and opens a new Google Doc ([docs.new](https://docs.new)); paste with Ctrl+V. No Google sign-in is involved.

## Development

```
npm install
npm test          # extraction tests against tests/fixture.pdf
npm run fixture   # regenerate the fixture
```

`js/extract.js` holds extraction and formatting (no DOM, also loadable in Node); `js/app.js` is the UI.
