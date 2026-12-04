// The WYSIWYG view for HTML files: the page itself, shown in a frame and made editable with the
// browser's design mode (the way TinyMCE's full-page mode and Dreamweaver's design view work).
//
// Three things keep the file safe:
// - The frame is sandboxed without scripts, so a script in the file never runs, and neither do
//   onclick-style attributes or javascript: links.
// - Pictures and stylesheets the file links by relative path are pointed at MdGeek's own file
//   server, and an auto-refresh <meta> is switched off. Each changed attribute keeps its original
//   value beside it (data-mdg-was-*), which goes back in place when the page is written out, so the
//   file never sees these changes.
// - The browser writes the HTML out in its own style (quotes, <br> for <br/>, and so on). Edits are
//   merged into the original text line by line (keep-format.ts), so lines the user didn't touch keep
//   their exact text, and nothing is written at all until the user edits in this view.
import { backend } from './backend';
import DOMPurify from 'dompurify';
import type { EditorHandle, SourceLook } from './editors';
import { makeCssPanel, type CssPanel } from './html-css-panel';
import { appendLines, headStyleBlocks, mergeStyleBlocks, topRules } from './html-stylesheet';
import { keepFormatting } from './keep-format';
import { dirname, localImagePath } from './paths';
import {
  attachResize, basicStyle, columnAdded, columnRemoved, dropRulesForMissingTables, ensureSheet, fixedWidths, makeDesignPanel, retag, type Styler,
} from './html-table-design';

const SWAPPED = 'data-mdg-swap'; // marks an element with attributes to put back
const WAS = 'data-mdg-was-'; // + attribute name: the original value
const UI = 'data-mdg-ui'; // marks elements MdGeek added, which are left out when writing
/** Sent on the app's window when the text size (--doc-zoom on <html>) changes; see "text size" in main.ts. */
export const DOC_ZOOM_EVENT = 'mdgeek-doc-zoom';

/**
 * The element a selection point is in. Checked by node type, not `instanceof Element`: nodes in the
 * frame belong to the frame's own copy of Element, so instanceof is always false for them.
 */
const elementOf = (node: Node | null | undefined): Element | null =>
  !node ? null : node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const isScriptUrl = (url: string) => /^\s*(javascript|vbscript|data:text\/html)/i.test(url);

/** Whether the file is a whole page (with an <html> tag) rather than a piece of one. */
const isWholePage = (text: string) => /<html[\s>]/i.test(text);

function swapAttr(el: Element, name: string, value: string): void {
  if (!el.hasAttribute(WAS + name)) el.setAttribute(WAS + name, el.getAttribute(name) ?? '');
  el.setAttribute(name, value);
  el.setAttribute(SWAPPED, '');
}

/** Points relative pictures and stylesheets at files MdGeek can serve, and turns off auto-refresh. */
async function prepare(doc: Document, baseDir: string): Promise<void> {
  const jobs: Promise<void>[] = [];
  const point = (el: Element, attr: string) => {
    const value = el.getAttribute(attr);
    if (!value) return;
    const local = localImagePath(baseDir, value);
    if (local === null) return;
    jobs.push(
      Promise.resolve(backend.imageUrl(local)).then((url) => {
        if (url) swapAttr(el, attr, url);
      }),
    );
  };
  doc.querySelectorAll('img[src], source[src], video[poster], input[type=image][src]').forEach((el) =>
    point(el, el.hasAttribute('poster') ? 'poster' : 'src'),
  );
  doc.querySelectorAll('link[rel~=stylesheet][href], link[rel~=icon][href]').forEach((el) => point(el, 'href'));
  doc.querySelectorAll('meta[http-equiv]').forEach((el) => {
    if (/refresh/i.test(el.getAttribute('http-equiv') ?? '')) swapAttr(el, 'http-equiv', 'x-mdgeek-off');
  });
  await Promise.all(jobs);
}

const IMPLIED = 'data-mdg-implied';
const NATIVE_FRAGMENT = 'about:srcdoc#';

/** WebKit can block the parent's event listeners in an iframe with scripts disabled. */
function frameEventsWork(doc: Document): boolean {
  const event = new Event('mdgeek-frame-probe', { cancelable: true });
  const received = (event: Event) => event.preventDefault();
  doc.addEventListener(event.type, received, { once: true });
  const handled = !doc.dispatchEvent(event);
  doc.removeEventListener(event.type, received);
  return handled;
}

/** Give WebKit links that it can follow inside srcdoc without running a click handler. */
function prepareNativeFragmentLinks(doc: Document): void {
  for (const link of doc.querySelectorAll('a[href^="#"]')) {
    swapAttr(link, 'href', NATIVE_FRAGMENT + link.getAttribute('href')!.slice(1));
  }
}

/** A copy of the page with everything MdGeek changed put back. `restore` false keeps the changes, for showing it. */
function cleanCopy(doc: Document, restore = true): HTMLElement {
  const root = doc.documentElement.cloneNode(true) as HTMLElement;
  if (!restore) return root;
  // A <tbody> the browser added to the file's tables (marked on loading) is left out again here.
  // That keeps the browser's text in line with the file's (the page means the same either way).
  // A table added in MdGeek keeps the <tbody> it was written with.
  root.querySelectorAll(`tbody[${IMPLIED}]`).forEach((b) => {
    b.removeAttribute(IMPLIED);
    if (!b.attributes.length) b.replaceWith(...Array.from(b.childNodes));
  });
  root.querySelectorAll(`[${UI}]`).forEach((el) => el.remove());
  dropRulesForMissingTables(root, Array.from(root.querySelectorAll<HTMLStyleElement>(':scope > head > style')));
  root.querySelectorAll(`[${SWAPPED}]`).forEach((el) => {
    for (const a of Array.from(el.attributes)) {
      if (!a.name.startsWith(WAS)) continue;
      el.setAttribute(a.name.slice(WAS.length), a.value);
      el.removeAttribute(a.name);
    }
    el.removeAttribute(SWAPPED);
  });
  return root;
}

/** The page as the browser writes it: its whole text, and the insides of <head> and <body>. */
interface Written {
  whole: string;
  head: string;
  body: string;
}

function writeOut(doc: Document, original: string, restore = true): Written {
  const root = cleanCopy(doc, restore);
  const head = root.querySelector(':scope > head')?.innerHTML ?? '';
  const body = root.querySelector(':scope > body')?.innerHTML ?? '';
  // A piece of a page: the browser wrapped it in <html>, <head> and <body>, which the file never had.
  if (!isWholePage(original)) return { whole: head + body, head, body };
  // Whatever came before <html> (the doctype, comments) and after </html> is kept exactly.
  const start = original.search(/<html[\s>]/i);
  const end = original.toLowerCase().lastIndexOf('</html>');
  const after = end >= 0 ? original.slice(end + '</html>'.length) : '';
  return { whole: original.slice(0, start) + root.outerHTML + after, head, body };
}

/**
 * Where the insides of <head> and <body> are in the file's text. Head is null if the file has no <head>
 * tag (the browser adds an empty one). Returns null if the file doesn't write out <body> and </body>.
 */
function innerRanges(text: string): { head: [number, number] | null; body: [number, number] } | null {
  const range = (tag: string): [number, number] | null => {
    const open = new RegExp(`<${tag}(\\s[^>]*)?>`, 'i').exec(text);
    const close = text.toLowerCase().lastIndexOf(`</${tag}>`);
    if (!open || close < open.index + open[0].length) return null;
    return [open.index + open[0].length, close];
  };
  const head = range('head');
  const body = range('body');
  if (!body || (head && head[1] > body[0])) return null;
  return { head, body };
}

/** The page's meaning, ignoring how it's laid out in the text: for checking that nothing was lost. */
const meaning = (html: string) =>
  new DOMParser().parseFromString(html, 'text/html').documentElement.outerHTML.replace(/\s+/g, ' ');

/**
 * The original text with the user's edits applied, keeping the original's own text wherever it wasn't
 * edited. For a whole page, only the insides of <head> and <body> are merged and the tags around them
 * stay exactly as written, because the browser writes those tags its own way and they don't line up.
 * If the merge would change what the page means (it can't always line the lines up), the browser's
 * version is used as it is: some lines lose their original layout, but nothing is lost.
 */
function mergeEdit(original: string, base: Written, now: Written): string {
  if (now.whole === base.whole) return original;
  const at = isWholePage(original) ? innerRanges(original) : null;
  // Without a <head> tag, anything before <body> stays as written, as long as the head wasn't changed.
  const split = at && (at.head || base.head === now.head);
  const merged = split
    ? (at.head
        ? original.slice(0, at.head[0]) +
          keepFormatting(original.slice(...at.head), base.head, now.head) +
          original.slice(at.head[1], at.body[0])
        : original.slice(0, at.body[0])) +
      keepFormatting(original.slice(...at.body), base.body, now.body) +
      original.slice(at.body[1])
    : keepFormatting(original, base.whole, now.whole);
  return meaning(merged) === meaning(now.whole) ? merged : now.whole;
}

/** The text the frame is given: the prepared page, in the same standards or quirks mode the file asks for. */
async function framedHtml(text: string, filePath: string): Promise<string> {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  await prepare(doc, dirname(filePath));
  // A file that never writes <tbody> relies on the browser adding it; those are marked so saving leaves them out.
  if (!/<tbody[\s>]/i.test(text)) doc.querySelectorAll('tbody').forEach((b) => b.setAttribute(IMPLIED, ''));
  const page = writeOut(doc, text, false).whole;
  return isWholePage(text) ? page : `<!DOCTYPE html>${doc.documentElement.outerHTML}`;
}

function makeFrame(parent: HTMLElement, html: string, sandbox: string): Promise<HTMLIFrameElement> {
  const frame = document.createElement('iframe');
  frame.className = 'html-frame';
  frame.setAttribute('sandbox', sandbox);
  frame.title = 'Page';
  return new Promise((resolve) => {
    frame.addEventListener('load', () => resolve(frame), { once: true });
    frame.srcdoc = html;
    parent.appendChild(frame);
  });
}

/** Prints an HTML file as it looks in a browser, for Export PDF. Scripts stay off here too. */
export async function printHtml(text: string, filePath: string): Promise<void> {
  const holder = document.createElement('div');
  holder.className = 'html-print';
  document.body.appendChild(holder);
  try {
    const frame = await makeFrame(holder, await framedHtml(text, filePath), 'allow-same-origin allow-modals');
    const doc = frame.contentDocument!;
    const images = Array.from(doc.images);
    await Promise.race([
      Promise.all(images.map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; })))),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
    frame.contentWindow!.print();
  } finally {
    holder.remove();
  }
}

/** The formatting bar's buttons: [command, label, content]. Content is text or an SVG path. */
const BUTTONS: [string, string, string][] = [
  ['bold', 'Bold (Ctrl+B)', '<b>B</b>'],
  ['italic', 'Italic (Ctrl+I)', '<i>I</i>'],
  ['underline', 'Underline (Ctrl+U)', '<u>U</u>'],
  ['strikeThrough', 'Strikethrough', '<s>S</s>'],
  ['|', '', ''],
  ['insertUnorderedList', 'Bulleted list', 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01'],
  ['insertOrderedList', 'Numbered list', 'M10 6h10M10 12h10M10 18h10M4 4v4M3 8h2M3 14h2l-2 3h2'],
  ['checklist', 'Checklist: a list with a checkbox on each item', 'M3 4h5v5H3zM3 15h5v5H3zM11 6.5h10M11 17.5h10M4.3 6.6l1.2 1.2 2-2.3'],
  ['outdent', 'Decrease indent', 'M20 6H10M20 12H10M20 18H10M7 9l-3 3 3 3'],
  ['indent', 'Increase indent', 'M20 6H10M20 12H10M20 18H10M4 9l3 3-3 3'],
  ['|', '', ''],
  ['link', 'Link', 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
  ['unlink', 'Remove link', 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7M4 4l16 16'],
  ['image', 'Picture', 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15 9h.01'],
  ['table', 'Table', 'M4 5h16v14H4zM4 10h16M4 15h16M10 5v14M15 5v14'],
  ['table-design', 'Table design: header row, colours and borders', 'M4 4h12v5H4zM16 6.5h3V12h-8v3M10 15h2v5h-2z'],
  ['insertHorizontalRule', 'Divider', 'M4 12h16'],
  ['|', '', ''],
  ['removeFormat', 'Clear formatting', 'M6 5h12M12 5l-3 14M4 20l16-16'],
  ['undo', 'Undo (Ctrl+Z)', 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3'],
  ['redo', 'Redo (Ctrl+Y)', 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3'],
  ['|', '', ''],
  ['styles', "Edit styles: the page's CSS, beside the page", 'M8 4c-2 0-2 1-2 3v2c0 1.5-1 3-2 3 1 0 2 1.5 2 3v2c0 2 0 3 2 3M16 4c2 0 2 1 2 3v2c0 1.5 1 3 2 3-1 0-2 1.5-2 3v2c0 2 0 3-2 3'],
];

type TableOp = 'row-above' | 'row-below' | 'col-left' | 'col-right' | 'delete-row' | 'delete-col' | 'delete-table' | 'design';

const BLOCKS: [string, string][] = [
  ['p', 'Paragraph'],
  ['h1', 'Heading 1'],
  ['h2', 'Heading 2'],
  ['h3', 'Heading 3'],
  ['h4', 'Heading 4'],
  ['pre', 'Preformatted'],
  ['blockquote', 'Quote'],
];

export async function createHtmlEditor(
  parent: HTMLElement,
  text: string,
  filePath: string,
  onChange: (text: string) => void,
  onLink: (href: string) => void,
  look: SourceLook = 'light',
): Promise<EditorHandle> {
  parent.classList.add('html-host');
  const bar = document.createElement('div');
  bar.className = 'html-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Formatting');
  parent.appendChild(bar);

  // The page, and beside it the "Edit styles" panel when that's open.
  const main = document.createElement('div');
  main.className = 'html-main';
  parent.appendChild(main);
  const frame = await makeFrame(main, await framedHtml(text, filePath), 'allow-same-origin');
  const win = frame.contentWindow!;
  const doc = frame.contentDocument!;
  const nativeFragments = !frameEventsWork(doc);
  if (nativeFragments) prepareNativeFragmentLinks(doc);

  const theme = doc.createElement('style');
  theme.setAttribute(UI, '');
  const appearance = getComputedStyle(parent);
  const ink = appearance.getPropertyValue('--document-ink');
  // Resolve theme images against the app in case the file sets its own base URL.
  const background = appearance.getPropertyValue('--document-background').replace(
    /url\("([^"]+)"\)/g, (_, url: string) => `url("${new URL(url, document.baseURI).href}")`,
  );
  const applyThemeDefaults = () => {
    // A background on the file's html element already supplies the page background.
    const root = win.getComputedStyle(doc.documentElement);
    const pageBackground = root.backgroundImage === 'none' && root.backgroundColor === 'rgba(0, 0, 0, 0)'
      ? `:where(body) { background: ${background}; }`
      : '';
    theme.textContent = `@layer { :where(html) { color: ${ink}; } ${pageBackground} }`;
  };
  applyThemeDefaults();
  doc.head.prepend(theme);

  const ui = doc.createElement('style');
  ui.setAttribute(UI, '');
  ui.textContent =
    '::highlight(find-match){background-color:rgba(255,196,0,.35)}' +
    '::highlight(find-current){background-color:rgba(255,140,0,.75)}' +
    'a[href^="#"], a[href^="#"] * {cursor:pointer}' +
    // WebKit follows links in design mode when their text is read-only.
    (nativeFragments ? `a[href^="${NATIVE_FRAGMENT}"][${WAS}href] {
      -webkit-user-modify: read-only !important; cursor: pointer;
    }` : '') +
    // Empty table cells get some room while editing, so there's something to click. Only this view
    // has this rule; it isn't saved, and cells with anything in them size as the page says.
    ':is(td,th):is(:empty,:has(>br:only-child)){min-width:3em;height:1.5em}';
  doc.head.appendChild(ui);

  // Text size (the toolbar's A− / A+, or Ctrl + = / - / 0). The page's own CSS sets its sizes, often in
  // pixels, so instead of changing font sizes the whole page is zoomed, as a browser does. Like the
  // style above, this is only for this view and isn't saved into the file.
  const zoomStyle = doc.createElement('style');
  zoomStyle.setAttribute(UI, '');
  doc.head.appendChild(zoomStyle);
  const applyZoom = () => {
    const z = parseFloat(document.documentElement.style.getPropertyValue('--doc-zoom')) || 1;
    zoomStyle.textContent = z === 1 ? '' : `:root{zoom:${z}}`;
  };
  applyZoom();
  window.addEventListener(DOC_ZOOM_EVENT, applyZoom);

  doc.designMode = 'on';
  doc.execCommand('styleWithCSS', false, 'false'); // <b> and <i>, not <span style="…">

  // What the browser writes for the file as loaded; edits are merged into the original against it.
  let base = writeOut(doc, text);
  let fileText = text;
  const changed = () => {
    if (nativeFragments) prepareNativeFragmentLinks(doc);
    const now = mergeEdit(text, base, writeOut(doc, text));
    if (now !== fileText) onChange((fileText = now));
  };
  doc.addEventListener('input', changed);

  // Pasted content is cleaned first: no scripts or on… handlers (they'd be saved into the file), and no
  // style attributes, since the page's styling lives in its CSS. Plain text pastes as it is.
  doc.addEventListener('paste', (e) => {
    const html = e.clipboardData?.getData('text/html');
    if (!html) return;
    e.preventDefault();
    const clean = DOMPurify.sanitize(html, { FORBID_ATTR: ['style'], FORBID_TAGS: ['style', 'font', 'meta', 'link'] });
    doc.execCommand('insertHTML', false, clean);
  });

  // The selection is remembered, because using the block list or the address box moves focus away.
  let saved: Range | null = null;
  const sel = () => win.getSelection();
  doc.addEventListener('selectionchange', () => {
    const s = sel();
    if (s && s.rangeCount) saved = s.getRangeAt(0).cloneRange();
    syncBlock();
    if (designButton) designButton.disabled = !cellAtCursor();
    // Outside a list, the browser indents with an inline-styled <blockquote>; styling belongs in the
    // page's CSS, so indenting is for lists only (where it nests the list).
    const inList = !!elementOf(sel()?.anchorNode)?.closest('li');
    for (const cmd of ['indent', 'outdent']) if (buttons[cmd]) buttons[cmd].disabled = !inList;
  });
  const restore = () => {
    win.focus();
    const s = sel();
    if (saved && s) {
      s.removeAllRanges();
      s.addRange(saved);
    }
  };
  const run = (cmd: string, value?: string) => {
    restore();
    doc.execCommand(cmd, false, value);
    changed();
  };

  // ---- the formatting bar ----
  const blockSel = document.createElement('select');
  blockSel.className = 'html-block';
  blockSel.title = blockSel.ariaLabel = 'Paragraph or heading';
  blockSel.append(new Option('', ''));
  for (const [tag, label] of BLOCKS) blockSel.append(new Option(label, tag));
  blockSel.addEventListener('change', () => {
    if (blockSel.value) run('formatBlock', `<${blockSel.value}>`);
  });
  bar.appendChild(blockSel);
  function syncBlock(): void {
    const node = sel()?.anchorNode;
    const el = elementOf(node);
    const block = el?.closest(BLOCKS.map(([t]) => t).join(','));
    blockSel.value = block ? block.tagName.toLowerCase() : '';
  }

  // The address box for links and pictures, shown in the bar in place of a pop-up.
  const ask = document.createElement('form');
  ask.className = 'html-ask';
  ask.hidden = true;
  const askInput = document.createElement('input');
  askInput.type = 'text';
  askInput.spellcheck = false;
  const askOk = document.createElement('button');
  askOk.type = 'submit';
  askOk.textContent = 'OK';
  const askCancel = document.createElement('button');
  askCancel.type = 'button';
  askCancel.textContent = 'Cancel';
  ask.append(askInput, askOk, askCancel);
  let onAsk: ((url: string) => void) | null = null;
  const closeAsk = () => {
    ask.hidden = true;
    onAsk = null;
    restore();
  };
  const openAsk = (label: string, value: string, then: (url: string) => void) => {
    askInput.placeholder = label;
    askInput.ariaLabel = label;
    askInput.value = value;
    onAsk = then;
    ask.hidden = false;
    askInput.focus();
    askInput.select();
  };
  ask.addEventListener('submit', (e) => {
    e.preventDefault();
    const url = askInput.value.trim();
    const then = onAsk;
    closeAsk();
    if (!url || !then) return;
    if (isScriptUrl(url)) return; // a link that runs code isn't allowed in the page
    then(url);
  });
  askCancel.addEventListener('click', closeAsk);
  askInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeAsk();
    }
  });

  // ---- tables ----
  // The Table button opens a grid picker, as in Word and Google Docs: hover (or use the arrow keys)
  // to choose the size shown under the grid, then click (or press Enter) to put the table in.
  const GRID_COLS = 10;
  const GRID_ROWS = 8;

  /** A new table with a header row (as Word starts one) and an empty, clickable cell in each place. */
  function tableHtml(rows: number, cols: number): string {
    const row = (tag: string) => '    <tr>\n' + `      <${tag}><br></${tag}>\n`.repeat(cols) + '    </tr>\n';
    const body = rows > 1 ? `  <tbody>\n${row('td').repeat(rows - 1)}  </tbody>\n` : '';
    return `<table data-mdg-new>\n  <thead>\n${row('th')}  </thead>\n${body}</table>`;
  }

  function insertTable(rows: number, cols: number): void {
    restore();
    doc.execCommand('insertHTML', false, tableHtml(rows, cols));
    const table = doc.querySelector<HTMLTableElement>('table[data-mdg-new]');
    table?.removeAttribute('data-mdg-new');
    // Borders, as rules in the page's style block, so the cells can be seen.
    if (table) {
      gatherStyles();
      basicStyle(table, { win, sheet: () => ensureSheet(doc) });
    }
    stylesChanged();
    const first = table?.querySelector('th, td');
    if (first) placeCaret(first);
    changed();
  }

  function placeCaret(cell: Element): void {
    const r = doc.createRange();
    r.selectNodeContents(cell);
    r.collapse(true);
    const s = sel();
    s?.removeAllRanges();
    s?.addRange(r);
  }

  function tablePicker(button: HTMLButtonElement): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'html-pick';
    const pop = document.createElement('div');
    pop.className = 'html-grid';
    pop.hidden = true;
    pop.tabIndex = -1;
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Insert table: arrow keys choose the size, Enter puts it in');
    const cells = document.createElement('div');
    cells.className = 'html-grid-cells';
    cells.style.gridTemplateColumns = `repeat(${GRID_COLS}, auto)`;
    const label = document.createElement('div');
    label.className = 'html-grid-label';
    label.setAttribute('aria-live', 'polite');
    pop.append(cells, label);
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'false');

    let rows = 1;
    let cols = 1;
    const show = () => {
      cells.querySelectorAll<HTMLElement>('span').forEach((c) => {
        c.classList.toggle('on', Number(c.dataset.r) <= rows && Number(c.dataset.c) <= cols);
      });
      label.textContent = `${cols} × ${rows} table`;
    };
    for (let r = 1; r <= GRID_ROWS; r++)
      for (let c = 1; c <= GRID_COLS; c++) {
        const cell = document.createElement('span');
        cell.dataset.r = String(r);
        cell.dataset.c = String(c);
        cells.appendChild(cell);
      }
    cells.addEventListener('mouseover', (e) => {
      const cell = (e.target as HTMLElement).closest<HTMLElement>('span');
      if (!cell) return;
      rows = Number(cell.dataset.r);
      cols = Number(cell.dataset.c);
      show();
    });
    cells.addEventListener('mousedown', (e) => e.preventDefault());
    cells.addEventListener('click', (e) => {
      const cell = (e.target as HTMLElement).closest<HTMLElement>('span');
      if (!cell) return;
      close(false);
      insertTable(Number(cell.dataset.r), Number(cell.dataset.c));
    });
    pop.addEventListener('keydown', (e) => {
      const moves: Record<string, [number, number]> = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] };
      const m = moves[e.key];
      if (m) {
        rows = Math.min(GRID_ROWS, Math.max(1, rows + m[0]));
        cols = Math.min(GRID_COLS, Math.max(1, cols + m[1]));
        show();
      } else if (e.key === 'Enter' || e.key === ' ') {
        close(false);
        insertTable(rows, cols);
      } else if (e.key === 'Escape' || e.key === 'Tab') {
        close(true);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });

    const outside = (e: Event) => {
      if (!wrap.contains(e.target as Node)) close(false);
    };
    function open(): void {
      rows = 1;
      cols = 1;
      show();
      pop.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      pop.focus({ preventScroll: true });
      document.addEventListener('mousedown', outside, true);
      doc.addEventListener('mousedown', outside, true);
    }
    function close(refocus: boolean): void {
      if (pop.hidden) return;
      pop.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      document.removeEventListener('mousedown', outside, true);
      doc.removeEventListener('mousedown', outside, true);
      if (refocus) button.focus();
    }
    actions.table = () => (pop.hidden ? open() : close(false));
    wrap.append(button, pop);
    return wrap;
  }

  /** The table cell the cursor is in, if any. */
  const cellAtCursor = (): HTMLTableCellElement | null => {
    const node = sel()?.anchorNode;
    const el = elementOf(node);
    return el?.closest<HTMLTableCellElement>('td, th') ?? null;
  };

  // Tab and Shift+Tab move between table cells, as in Word.
  doc.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
    const cell = cellAtCursor();
    const table = cell?.closest('table');
    if (!cell || !table) return;
    const all = Array.from(table.querySelectorAll('td, th')).filter((c) => c.closest('table') === table);
    const next = all[all.indexOf(cell) + (e.shiftKey ? -1 : 1)];
    e.preventDefault();
    if (next) placeCaret(next);
  });

  // ---- the table menu ----
  // Right-click in a table (or press the Menu key or Shift+F10 there) for row and column commands,
  // as in Word and TinyMCE. Each change is made on a copy of the table, which then takes the table's
  // place, so the file's line breaks and indents inside the table stay as they were. (The browser's own
  // "replace" command drops some of them.) These changes keep their own undo list, below.
  const tableMenu = makeTableMenu();

  // Undo and redo for table changes. Each entry holds pairs of elements (a table, and the page's
  // MdGeek style block when its rules changed); of each pair one is on the page, and undo and redo swap
  // them. The element taken out is the very one that was there, so the browser's own undo list, which
  // points at its rows and cells, still works for older edits once the swap is undone.
  // Typing, or editing the page's CSS, starts a new history, so these entries are cleared then.
  type Pair = { before: Element; after: Element };
  type Swap = { pairs: Pair[] };
  let undoTables: Swap[] = [];
  let redoTables: Swap[] = [];
  const forgetTableHistory = () => {
    undoTables = [];
    redoTables = [];
    session = null;
  };
  doc.addEventListener('input', forgetTableHistory);
  function swapTables(from: Swap[], to: Swap[], undo: boolean): boolean {
    const entry = from.pop();
    if (!entry) return false;
    session = null;
    const pairs = undo ? [...entry.pairs].reverse() : entry.pairs;
    let table: Element | null = null;
    for (const p of pairs) {
      const [out, back] = undo ? [p.after, p.before] : [p.before, p.after];
      if (out.isConnected) out.replaceWith(back);
      if (back.tagName === 'TABLE') table = back;
    }
    to.push(entry);
    const first = table?.querySelector('td, th');
    if (first) placeCaret(first);
    changed();
    stylesChanged();
    return true;
  }
  /** Shows the page's CSS again in the Edit styles panel after table styling or undo changed it. */
  let cssPanelRef: CssPanel | null = null;
  function stylesChanged(): void {
    applyThemeDefaults();
    cssPanelRef?.refresh();
  }
  const undo = () => swapTables(undoTables, redoTables, true) || (run('undo'), true);
  const redo = () => swapTables(redoTables, undoTables, false) || (run('redo'), true);

  // A change made over time (a border being dragged, or the design panel open) is one undo step: the
  // first change to an element swaps in a copy of it, and later ones change that same copy.
  let session: Swap | null = null;
  function gatherStyles(): void {
    if (!mergeStyleBlocks(doc)) return;
    forgetTableHistory();
    stylesChanged();
  }
  function beginChange<T extends Element>(el: T): T {
    if (session?.pairs.some((p) => p.after === el) && el.isConnected) return el;
    if (!session) {
      // A page whose CSS is spread over several blocks has it moved into one first. That step
      // can't be undone, like an edit in the styles panel.
      gatherStyles();
      session = { pairs: [] };
      undoTables.push(session);
      redoTables = [];
    }
    const copy = el.cloneNode(true) as T;
    el.replaceWith(copy);
    session.pairs.push({ before: el, after: copy });
    return copy;
  }
  function beginTableChange(table: HTMLTableElement): HTMLTableElement {
    if (session?.pairs.some((p) => p.after === table) && table.isConnected) return table;
    // The cursor goes to the same cell in the copy.
    const cell = cellAtCursor();
    const at = cell ? Array.from(table.querySelectorAll('td, th')).indexOf(cell) : -1;
    const copy = beginChange(table);
    const same = at >= 0 ? copy.querySelectorAll('td, th')[at] : null;
    if (same) placeCaret(same);
    return copy;
  }
  function endTableChange(): void {
    session = null;
  }
  function cancelTableChange(): void {
    if (!session) return;
    for (const p of [...session.pairs].reverse()) if (p.after.isConnected) p.after.replaceWith(p.before);
    undoTables = undoTables.filter((x) => x !== session);
    session = null;
  }
  // Table styling is written to the page's MdGeek style block, as part of the same undo step.
  const styler: Styler = {
    win,
    sheet: () => {
      const sheet = beginChange(ensureSheet(doc));
      queueMicrotask(stylesChanged);
      return sheet;
    },
  };

  // Dragging column borders resizes columns, and the table's right edge resizes the table.
  const cursorStyle = doc.createElement('style');
  cursorStyle.setAttribute(UI, '');
  doc.head.appendChild(cursorStyle);
  attachResize({
    doc,
    styler,
    begin: beginTableChange,
    end: endTableChange,
    cancel: cancelTableChange,
    changed,
    setCursor: (on) => (cursorStyle.textContent = on ? '*{cursor:col-resize!important}' : ''),
  });

  doc.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    const isUndo = k === 'z' && !e.shiftKey;
    const isRedo = k === 'y' || (k === 'z' && e.shiftKey);
    if ((isUndo && undoTables.length) || (isRedo && redoTables.length)) {
      e.preventDefault();
      (isUndo ? undo : redo)();
    }
  });

  /** Rows and the cell's place in them. Tables with merged cells only get the commands that are safe for them. */
  function tableEdit(cell: HTMLTableCellElement, op: TableOp): void {
    const table = cell.closest('table')!;
    const r = (cell.parentElement as HTMLTableRowElement).rowIndex;
    const c = cell.cellIndex;
    if (op === 'delete-table') {
      selectNode(table);
      doc.execCommand('delete');
      changed();
      return;
    }
    const widths = fixedWidths(table, win);
    const copy = beginTableChange(table);
    const rows = Array.from(copy.rows);
    let focus: Element | null = null;
    /** An empty copy of a cell or row: same tag and look, no content, no id. */
    const blank = <T extends Element>(like: T): T => {
      const n = like.cloneNode(like.tagName === 'TR') as T;
      n.removeAttribute('id');
      n.removeAttribute('rowspan');
      const cells = n.tagName === 'TR' ? Array.from((n as unknown as HTMLTableRowElement).cells) : [n];
      for (const c of cells) {
        c.removeAttribute('id');
        c.removeAttribute('rowspan');
        c.replaceChildren(doc.createElement('br'));
      }
      return n;
    };
    if (op === 'row-above' || op === 'row-below') {
      const row = rows[r];
      const fresh = blank(row);
      const body = copy.tBodies[0];
      if (op === 'row-below' && row.parentElement?.tagName === 'THEAD' && body) {
        // Below the header row is the first ordinary row, not a second header row.
        for (const cellOf of Array.from(fresh.cells)) retag(cellOf, 'td');
        if (body.rows[0]) insertNear(body.rows[0], fresh, false);
        else body.appendChild(fresh);
      } else insertNear(row, fresh, op === 'row-below');
      focus = fresh.cells[Math.min(c, fresh.cells.length - 1)];
    } else if (op === 'col-left' || op === 'col-right') {
      for (const row of rows) {
        const at = row.cells[Math.min(c, row.cells.length - 1)];
        if (!at) continue;
        const n = blank(at);
        insertNear(at, n, op === 'col-right');
        if (row === rows[r]) focus = n;
      }
      columnAdded(copy, op === 'col-left' ? c : c + 1, widths, styler);
    } else if (op === 'delete-row') {
      if (isBlankText(rows[r].previousSibling)) rows[r].previousSibling!.remove();
      rows[r].remove();
      const left = Array.from(copy.rows);
      focus = left[Math.min(r, left.length - 1)]?.cells[c] ?? null;
    } else if (op === 'delete-col') {
      for (const row of rows) {
        const at = row.cells[c];
        if (!at) continue;
        if (isBlankText(at.previousSibling)) at.previousSibling!.remove();
        at.remove();
      }
      columnRemoved(copy, c, widths, styler);
      const row = copy.rows[r];
      focus = row?.cells[Math.min(c, row.cells.length - 1)] ?? null;
    }
    // Rows or columns all gone: the table goes too.
    if (!Array.from(copy.rows).some((row) => row.cells.length)) {
      cancelTableChange();
      return tableEdit(cell, 'delete-table');
    }
    endTableChange();
    win.focus();
    if (focus) placeCaret(focus);
    changed();
  }

  const isBlankText = (n: Node | null) => n?.nodeType === Node.TEXT_NODE && !n.textContent!.trim();
  /**
   * Puts a new row or cell beside `like`, with the same indent before it, so the file stays tidy:
   * each row or cell in the file has its line break and spaces just before it.
   */
  function insertNear(like: Element, node: Element, after: boolean): void {
    const parentEl = like.parentNode!;
    // The browser files the space before a table's first row outside the row group, so for that row the
    // space after it (before the next row) is copied instead.
    const near = isBlankText(like.previousSibling)
      ? like.previousSibling
      : isBlankText(like.nextSibling) && like.nextSibling!.nextSibling
        ? like.nextSibling
        : null;
    const indent = near ? near.cloneNode() : null;
    if (after) {
      const next = like.nextSibling;
      if (indent) parentEl.insertBefore(indent, next);
      parentEl.insertBefore(node, next);
    } else {
      parentEl.insertBefore(node, like);
      if (indent) parentEl.insertBefore(indent, like);
    }
  }

  function selectNode(node: Node): void {
    win.focus();
    const r = doc.createRange();
    r.selectNode(node);
    const s = sel();
    s?.removeAllRanges();
    s?.addRange(r);
  }

  function makeTableMenu() {
    const menu = document.createElement('div');
    menu.className = 'html-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Table');
    menu.hidden = true;
    let cell: HTMLTableCellElement | null = null;
    const ITEMS: [TableOp | '|', string][] = [
      ['row-above', 'Insert row above'],
      ['row-below', 'Insert row below'],
      ['col-left', 'Insert column left'],
      ['col-right', 'Insert column right'],
      ['|', ''],
      ['delete-row', 'Delete row'],
      ['delete-col', 'Delete column'],
      ['delete-table', 'Delete table'],
      ['|', ''],
      ['design', 'Table design…'],
    ];
    const buttons: HTMLButtonElement[] = [];
    for (const [op, label] of ITEMS) {
      if (op === '|') {
        const sep = document.createElement('div');
        sep.className = 'html-menu-sep';
        sep.setAttribute('role', 'separator');
        menu.appendChild(sep);
        continue;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.textContent = label;
      b.dataset.op = op;
      b.tabIndex = -1;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => {
        if (b.getAttribute('aria-disabled') === 'true' || !cell) return;
        const target = cell;
        close();
        // The right-clicked table, since a right-click doesn't move the cursor in every browser.
        if (op === 'design') designPanel?.open(target.closest('table') ?? undefined);
        else tableEdit(target, op);
      });
      buttons.push(b);
      menu.appendChild(b);
    }
    document.body.appendChild(menu);

    const enabled = () => buttons.filter((b) => b.getAttribute('aria-disabled') !== 'true');
    menu.addEventListener('keydown', (e) => {
      const list = enabled();
      const i = list.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown') list[(i + 1) % list.length]?.focus();
      else if (e.key === 'ArrowUp') list[(i - 1 + list.length) % list.length]?.focus();
      else if (e.key === 'Home') list[0]?.focus();
      else if (e.key === 'End') list[list.length - 1]?.focus();
      else if (e.key === 'Escape' || e.key === 'Tab') close(true);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    const outside = (e: Event) => {
      if (!menu.contains(e.target as Node)) close();
    };
    const onScroll = () => close();

    function open(at: HTMLTableCellElement, x: number, y: number, fromKey: boolean): void {
      cell = at;
      // Merged cells (colspan or rowspan) make rows and columns uneven, so those commands are left off.
      const table = at.closest('table')!;
      const cells = Array.from(table.querySelectorAll<HTMLTableCellElement>('td, th')).filter((c) => c.closest('table') === table);
      const rowSpans = cells.some((c) => c.rowSpan > 1);
      const colSpans = cells.some((c) => c.colSpan > 1);
      for (const b of buttons) {
        const op = b.dataset.op as TableOp;
        const off = (op.startsWith('col') || op === 'delete-col') ? colSpans || rowSpans : op.startsWith('row') || op === 'delete-row' ? rowSpans : false;
        b.setAttribute('aria-disabled', String(off));
      }
      menu.hidden = false;
      const box = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - box.width - 4))}px`;
      menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - box.height - 4))}px`;
      document.addEventListener('mousedown', outside, true);
      doc.addEventListener('mousedown', outside, true);
      win.addEventListener('scroll', onScroll);
      window.addEventListener('resize', onScroll);
      if (fromKey) enabled()[0]?.focus();
      else menu.focus();
    }
    function close(refocus = false): void {
      if (menu.hidden) return;
      menu.hidden = true;
      document.removeEventListener('mousedown', outside, true);
      doc.removeEventListener('mousedown', outside, true);
      win.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (refocus) restore();
    }
    menu.tabIndex = -1;
    return { open, close, remove: () => (close(), menu.remove()) };
  }

  doc.addEventListener('contextmenu', (e) => {
    const cell = (e.target as Element).closest?.<HTMLTableCellElement>('td, th');
    if (!cell) return; // outside a table: the browser's own menu (spelling and so on)
    e.preventDefault();
    // Put the cursor where the click was, so the menu acts on that cell.
    const at = doc.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (at && cell.contains(at.startContainer)) {
      const s = sel();
      s?.removeAllRanges();
      s?.addRange(at);
    } else placeCaret(cell);
    const f = frame.getBoundingClientRect();
    tableMenu.open(cell, f.left + e.clientX, f.top + e.clientY, false);
  });
  doc.addEventListener('keydown', (e) => {
    if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
    const cell = cellAtCursor();
    if (!cell) return;
    e.preventDefault();
    const f = frame.getBoundingClientRect();
    const r = cell.getBoundingClientRect();
    tableMenu.open(cell, f.left + r.left, f.top + r.bottom, true);
  });

  // ---- checklists ----
  // A checklist is a <ul class="checklist"> whose items each start with <input type="checkbox">, the
  // same shape as GitHub's task lists. The Checklist button turns the paragraphs or list items at the
  // cursor into one, or, when they all have checkboxes already, takes the checkboxes off again.
  // Clicking a checkbox ticks it; the tick is saved as the checkbox's `checked` attribute.
  const boxOf = (li: Element) => li.querySelector<HTMLInputElement>(':scope > input[type="checkbox"]');
  const isChecklist = (li: Element | null | undefined) => !!li?.parentElement?.classList.contains('checklist');
  const newBox = () => {
    const box = doc.createElement('input');
    box.type = 'checkbox';
    return box;
  };
  /** The innermost list items the selection touches. */
  const itemsInSelection = (): Element[] => {
    const r = sel()?.rangeCount ? sel()!.getRangeAt(0) : null;
    if (!r) return [];
    if (r.collapsed) {
      const li = elementOf(r.startContainer)?.closest('li');
      return li ? [li] : [];
    }
    const hit = Array.from(doc.querySelectorAll('li')).filter((li) => r.intersectsNode(li));
    return hit.filter((li) => !hit.some((other) => other !== li && li.contains(other)));
  };
  /** Where a node sits under `root`, as child numbers, so the same place can be found in a copy. */
  const pathTo = (node: Node, root: Node): number[] | null => {
    const path: number[] = [];
    for (let n: Node | null = node; n !== root; n = n.parentNode) {
      if (!n || !n.parentNode) return null;
      path.unshift(Array.prototype.indexOf.call(n.parentNode.childNodes, n));
    }
    return path;
  };
  const nodeAt = (root: Node, path: number[]): Node | null =>
    path.reduce<Node | null>((n, i) => n?.childNodes[i] ?? null, root);

  /** Bullets off, and a little room after each checkbox. Added to the page's style block the first time. */
  function ensureChecklistCss(): void {
    if (topRules(ensureSheet(doc).textContent ?? '').some((r) => r.selector === 'ul.checklist')) return;
    const sheet = styler.sheet(); // part of the same undo step as the checkboxes
    sheet.textContent = appendLines(sheet.textContent ?? '', [
      'ul.checklist { list-style: none; padding-left: 1.2em; }',
      'ul.checklist > li > input[type="checkbox"] { margin: 0 .5em 0 0; vertical-align: middle; }',
    ]);
  }

  // Adding or taking off checkboxes is one undo step, like a table change: each list changed is
  // swapped for a changed copy, which undo swaps back.
  function toggleChecklist(): void {
    restore();
    if (!itemsInSelection().length) doc.execCommand('insertUnorderedList'); // a paragraph becomes a list first
    const items = itemsInSelection();
    if (!items.length) return;
    const removing = items.every((li) => boxOf(li));
    const s = sel();
    const caret = s?.rangeCount ? s.getRangeAt(0) : null;
    let caretNode: Node | null = null;
    const caretOffset = caret?.startOffset ?? 0;

    const lists = [...new Set(items.map((li) => li.parentElement!))];
    for (const list of lists) {
      const path = caret && list.contains(caret.startContainer) ? pathTo(caret.startContainer, list) : null;
      const index = (li: Element) => Array.prototype.indexOf.call(list.children, li);
      const mine = items.filter((li) => li.parentElement === list).map(index);
      const copy = beginChange(list);
      // Found before the checkboxes change, while the copy still matches the original exactly.
      if (path) caretNode = nodeAt(copy, path);
      for (const i of mine) {
        const li = copy.children[i];
        if (removing) boxOf(li)?.remove();
        else if (!boxOf(li)) li.prepend(newBox());
      }
      if (copy.tagName === 'UL') {
        if (!removing) copy.classList.add('checklist');
        else if (!Array.from(copy.children).some((c) => boxOf(c))) {
          copy.classList.remove('checklist');
          if (!copy.classList.length) copy.removeAttribute('class');
        }
      }
    }
    if (!removing) ensureChecklistCss();
    endTableChange();

    // The cursor goes back to the same place in the copy. When it sat directly in an item, its offset
    // counts the item's children, so it moves one along for a checkbox added in front of it (which also
    // puts a cursor at the item's start after the checkbox), and one back for one taken away.
    if (caretNode && caretNode.isConnected && s) {
      let o = caretOffset;
      if (caretNode.nodeType === Node.ELEMENT_NODE && (caretNode as Element).tagName === 'LI') {
        o = removing ? Math.max(0, o - 1) : o + 1;
      }
      const max = caretNode.nodeType === Node.TEXT_NODE ? (caretNode as Text).length : caretNode.childNodes.length;
      const r = doc.createRange();
      r.setStart(caretNode, Math.min(o, max));
      s.removeAllRanges();
      s.addRange(r);
    }
    changed();
  }

  // In design mode the browser doesn't tick checkboxes itself, so a click does it here, as its own
  // undo step. The tick goes on just after the browser has finished with the click, so the browser
  // can't put it back.
  doc.addEventListener('click', (e) => {
    const box = (e.target as Element).closest?.('input[type="checkbox"]') as HTMLInputElement | null;
    if (!box) return;
    e.preventDefault();
    const on = !box.hasAttribute('checked');
    setTimeout(() => {
      if (!box.isConnected) return;
      const copy = beginChange(box);
      copy.toggleAttribute('checked', on);
      copy.checked = on;
      endTableChange();
      changed();
    });
  });

  // Enter in a checklist item starts the next item with its own checkbox. Enter in an empty item ends
  // the list there, as in other editors. Both use the browser's own editing commands, so Ctrl+Z undoes them.
  doc.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const li = elementOf(sel()?.anchorNode)?.closest('li');
    if (!li || !isChecklist(li) || !boxOf(li)) return;
    e.preventDefault();
    if (!li.textContent?.trim()) {
      const box = boxOf(li)!;
      const r = doc.createRange();
      r.selectNode(box);
      sel()?.removeAllRanges();
      sel()?.addRange(r);
      doc.execCommand('delete');
      doc.execCommand('insertUnorderedList');
    } else {
      doc.execCommand('insertParagraph');
      const next = elementOf(sel()?.anchorNode)?.closest('li');
      if (next && next !== li && !boxOf(next)) doc.execCommand('insertHTML', false, '<input type="checkbox">');
    }
    changed();
  });

  const linkAtSelection = () => {
    const node = saved?.commonAncestorContainer;
    const el = elementOf(node);
    return el?.closest('a[href]') ?? null;
  };
  const actions: Record<string, () => void> = {
    checklist: toggleChecklist,
    undo: () => void undo(),
    redo: () => void redo(),
    link: () =>
      openAsk('Link address', linkAtSelection()?.getAttribute('href') ?? 'https://', (url) => {
        if (saved && !saved.collapsed) run('createLink', url);
        else run('insertHTML', `<a href="${escapeAttr(url)}">${escapeAttr(url)}</a>`);
      }),
    image: () =>
      openAsk('Picture address or file path', '', async (url) => {
        const local = localImagePath(dirname(filePath), url);
        const shown = local === null ? url : await backend.imageUrl(local);
        const swap = shown !== url ? ` ${SWAPPED} ${WAS}src="${escapeAttr(url)}"` : '';
        run('insertHTML', `<img src="${escapeAttr(shown || url)}" alt=""${swap}>`);
      }),
  };

  const buttons: Record<string, HTMLButtonElement> = {};
  let designButton: HTMLButtonElement | null = null;
  let designPanel: ReturnType<typeof makeDesignPanel> | null = null;
  for (const [cmd, label, content] of BUTTONS) {
    if (cmd === '|') {
      const sep = document.createElement('span');
      sep.className = 'html-sep';
      bar.appendChild(sep);
      continue;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'html-b';
    b.title = b.ariaLabel = label;
    b.innerHTML = content.startsWith('<')
      ? content
      : `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${content}"/></svg>`;
    // Pressing a button mustn't take the selection out of the page.
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => (actions[cmd] ?? (() => run(cmd)))());
    buttons[cmd] = b;
    if (cmd === 'table') bar.appendChild(tablePicker(b));
    else if (cmd === 'table-design') {
      designButton = b;
      b.disabled = true; // until the cursor is in a table
      designPanel = makeDesignPanel(
        {
          styler,
          currentTable: () => cellAtCursor()?.closest('table') ?? null,
          begin: beginTableChange,
          end: endTableChange,
          changed,
          restore,
        },
        b,
      );
      actions['table-design'] = () => designPanel!.open();
      bar.appendChild(designPanel.wrap);
    } else bar.appendChild(b);
  }
  bar.appendChild(ask);

  // ---- keys, links ----
  // Keys pressed in the frame don't reach the app's window, so the app's shortcuts (Ctrl+S, Ctrl+E,
  // Ctrl+F and the rest, plus F11 and Esc for full screen) are passed on. Any the app doesn't use carry
  // on as usual (Ctrl+B, Ctrl+Z).
  doc.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) && e.key !== 'F11' && e.key !== 'Escape') return;
    if (e.defaultPrevented) return;
    const copy = new KeyboardEvent('keydown', {
      key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey,
      bubbles: true, cancelable: true,
    });
    if (!window.dispatchEvent(copy)) e.preventDefault();
  });
  // Section links stay in the preview. Other links use Ctrl+Click, as in the Markdown view.
  const linkAt = (e: Event) => elementOf(e.target as Node | null)?.closest('a[href]');
  doc.addEventListener('click', (e) => {
    const a = linkAt(e);
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href') ?? '';
    if (href.startsWith('#')) {
      if (e.shiftKey) return; // Shift+Click extends the selection for editing.
      const fragment = href.slice(1);
      let name = fragment;
      try {
        name = decodeURIComponent(fragment);
      } catch {
        // A literal percent sign can still be part of the target's name.
      }
      const target = doc.getElementById(name) ??
        Array.from(doc.getElementsByName(name)).find((el) => el.localName === 'a');
      if (target) target.scrollIntoView();
      else if (!name || name.toLowerCase() === 'top') win.scrollTo(0, 0);
    } else if ((e.ctrlKey || e.metaKey) && !isScriptUrl(href)) {
      onLink(href);
    }
  }, true);
  doc.addEventListener('auxclick', (e) => {
    if (linkAt(e)) e.preventDefault();
  }, true);
  doc.addEventListener('mouseover', (e) => {
    const a = linkAt(e);
    const href = a?.getAttribute('href');
    frame.title = href ? (href.startsWith('#') ? href : `${href}\nCtrl+Click to open`) : 'Page';
  });
  // Dropped files would replace the page (or the whole app); the desktop app opens them from the
  // window instead. Some file managers send a dropped file only as a link (text/uri-list), so that counts too.
  // A drag that starts in the page (moving a link or text) is left to the page.
  let dragFromPage = false;
  doc.addEventListener('dragstart', () => (dragFromPage = true));
  doc.addEventListener('dragend', () => (dragFromPage = false));
  const fileOrLink = (e: DragEvent) => {
    if (dragFromPage) return false;
    const types = e.dataTransfer?.types ?? [];
    return types.includes('Files') || types.includes('text/uri-list');
  };
  doc.addEventListener('dragover', (e) => {
    if (fileOrLink(e)) e.preventDefault();
  });
  doc.addEventListener('drop', (e) => {
    if (fileOrLink(e)) e.preventDefault();
  });

  // ---- find ----
  // The frame is its own page, with its own set of highlights.
  type Hl = { add(r: Range): void; delete(r: Range): void; clear(): void; priority: number };
  const W = win as unknown as { Highlight?: new () => Hl; CSS: { highlights?: Map<string, Hl> } };
  const matchHl = W.Highlight ? new W.Highlight() : null;
  const currentHl = W.Highlight ? new W.Highlight() : null;
  if (matchHl && currentHl) {
    currentHl.priority = 1;
    W.CSS.highlights?.set('find-match', matchHl);
    W.CSS.highlights?.set('find-current', currentHl);
  }
  let found: Range[] = [];
  const clearFound = () => {
    matchHl?.clear();
    currentHl?.clear();
    found = [];
  };
  /** The text of the page, grouped by the block (paragraph, cell, heading) it's in, so matches don't run across blocks. */
  function textGroups(): Text[][] {
    const groups = new Map<Element, Text[]>();
    const blockOf = new Map<Element, Element>();
    const findBlock = (el: Element): Element => {
      const known = blockOf.get(el);
      if (known) return known;
      const inline = win.getComputedStyle(el).display.startsWith('inline') && el.parentElement;
      const b = inline ? findBlock(el.parentElement!) : el;
      blockOf.set(el, b);
      return b;
    };
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const t = walker.currentNode as Text;
      const p = t.parentElement;
      if (!p || p.closest('script, style, template, noscript') || !t.data) continue;
      const b = findBlock(p);
      if (!groups.has(b)) groups.set(b, []);
      groups.get(b)!.push(t);
    }
    return [...groups.values()];
  }

  // ---- Edit styles ----
  const cssPanel: CssPanel = makeCssPanel(
    {
      doc,
      look,
      edited: () => {
        applyThemeDefaults();
        forgetTableHistory();
        changed();
      },
      gather: () => {
        const before = headStyleBlocks(doc).map((b) => b.textContent).join('\0');
        mergeStyleBlocks(doc);
        dropRulesForMissingTables(doc, headStyleBlocks(doc));
        if (headStyleBlocks(doc).map((b) => b.textContent).join('\0') === before) return;
        forgetTableHistory();
        changed();
      },
    },
    (open) => {
      buttons.styles?.setAttribute('aria-pressed', String(open));
      main.classList.toggle('with-css', open);
    },
  );
  main.appendChild(cssPanel.el);
  cssPanelRef = cssPanel;
  buttons.styles?.setAttribute('aria-pressed', 'false');
  actions.styles = () => (cssPanel.isOpen() ? cssPanel.close() : cssPanel.open());

  const lineCount = () => fileText.split('\n').length;
  const scroller = () => doc.scrollingElement ?? doc.documentElement;

  // setText prepares the page out of sight first (that waits on image and stylesheet links), so a newer
  // call can overtake an older one; only the latest is shown.
  let latest = 0;
  let destroyed = false;

  return {
    destroy: () => {
      destroyed = true;
      clearFound();
      tableMenu.remove();
      cssPanel.destroy();
      doc.removeEventListener('input', changed);
      window.removeEventListener(DOC_ZOOM_EVENT, applyZoom);
    },
    focus: () => win.focus(),
    setText: (next) => {
      if (next === fileText) return;
      const ticket = ++latest;
      void framedHtml(next, filePath).then((html) => {
        if (ticket !== latest || destroyed) return;
        const fresh = new DOMParser().parseFromString(html, 'text/html');
        const s = scroller();
        const top = s.scrollTop;
        clearFound();
        const ours = Array.from(doc.head.children).filter((el) => el !== theme && el.hasAttribute(UI));
        doc.head.replaceChildren(theme, ...Array.from(fresh.head.childNodes, (n) => doc.importNode(n, true)), ...ours);
        doc.body.replaceWith(doc.importNode(fresh.body, true));
        if (nativeFragments) prepareNativeFragmentLinks(doc);
        s.scrollTop = top;
        saved = null;
        forgetTableHistory();
        // From now on, edits here are merged into the new text.
        text = fileText = next;
        base = writeOut(doc, next);
        stylesChanged();
      });
    },
    // The source view counts by file line; here the place is the same fraction of the way down.
    getScroll: () => {
      const s = scroller();
      const room = s.scrollHeight - s.clientHeight;
      return room > 0 ? clamp01(s.scrollTop / room) * (lineCount() - 1) : 0;
    },
    setScroll: (line) => {
      const s = scroller();
      const lines = lineCount();
      s.scrollTop = lines > 1 ? (line / (lines - 1)) * (s.scrollHeight - s.clientHeight) : 0;
    },
    find: (q) => {
      clearFound();
      if (!q) return 0;
      const needle = q.toLowerCase();
      for (const nodes of textGroups()) {
        const all = nodes.map((n) => n.data).join('');
        const hay = all.toLowerCase();
        const at = (i: number): [Text, number] => {
          for (const n of nodes) {
            if (i <= n.length) return [n, i];
            i -= n.length;
          }
          const last = nodes[nodes.length - 1];
          return [last, last.length];
        };
        for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) {
          const r = doc.createRange();
          r.setStart(...at(i));
          r.setEnd(...at(i + needle.length));
          found.push(r);
          matchHl?.add(r);
        }
      }
      return found.length;
    },
    showMatch: (i, scroll = true) => {
      const r = found[i];
      if (!r) return;
      currentHl?.clear();
      currentHl?.add(r);
      if (!scroll) return;
      const box = r.getBoundingClientRect();
      if (box.top < 40 || box.bottom > win.innerHeight) scroller().scrollTop += box.top - win.innerHeight / 3;
    },
    selectMatch: (i) => {
      const r = found[i];
      const s = sel();
      if (!r || !s) return;
      s.removeAllRanges();
      s.addRange(r);
    },
  };
}
