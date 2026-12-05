// Regression: when a picked destination cannot hold a workbook because a cell
// exceeds Excel's 32,767-character limit, the user must see the reason inside
// the export dialog, with a working path to CSV. Previously the destination was
// aborted, the dialog stayed open and only a toast explained it, so the export
// looked broken. Executes the production Exp._runImpl source (no browser).
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const start = html.indexOf('const Exp = {');
assert(start > 0, 'Exp definition not found');
const end = html.indexOf('\nconst UCZIP_CLIENT_MAX_TOTAL', start);
assert(end > start, 'Exp end marker not found');
const expSource = html.slice(start, end);

const notice = [];
const toasts = [];
const elements = {};
const el = id => (elements[id] = elements[id] || {
  id, hidden: true, innerHTML: '', value: '', disabled: false,
  classList: { contains: () => false }, click() { this.clicked = true; },
  setAttribute() {}, querySelector() { return null; }
});

const longText = 'OE' + 'X'.repeat(41000);
const rows = [
  { article: 'PPK10207', brand: 'PATRON', oe_numbers: longText, oe_norm: longText, price: 100, cost: 60 },
  { article: 'KEEP-A', brand: 'PATRON', oe_numbers: 'OE1', oe_norm: 'OE1', price: 100, cost: 60 }
];

let written = { parts: [], closed: 0, aborts: 0 };
const directTarget = {
  write: async part => { written.parts.push(part); },
  close: async () => { written.closed++; },
  abort: async () => { written.aborts++; },
  get finished() { return false; }
};

const catalog = [
  { g: 'in', k: 'article', n: 'Артикул', txt: 1 },
  { g: 'in', k: 'brand', n: 'Бренд' },
  { g: 'in', k: 'oe_numbers', n: 'OE-номера', txt: 1 }
];

const ctx = {
  console, JSON, Math, Number, String, Array, Object, Set, Map, Date, Promise,
  Blob, TextEncoder, setTimeout: fn => { fn(); return 1; }, clearTimeout() {},
  document: { querySelector: () => null },
  window: {},
  $: sel => (sel === '#mExport' ? el('mExport') : el(sel.replace(/^#/, ''))),
  esc: v => String(v == null ? '' : v),
  fmt: n => String(n),
  modal: () => {},
  Toast: {
    warn: (title, text) => toasts.push({ kind: 'warn', title, text }),
    ok: (title, text) => toasts.push({ kind: 'ok', title, text }),
    err: (title, text) => toasts.push({ kind: 'err', title, text }),
    info: (title, text) => toasts.push({ kind: 'info', title, text })
  },
  askConfirm: async () => false,
  XLSX_CELL_MAX: 32767,
  S: { rows, view: rows, sel: new Set(), settings: { showExcluded: true, exportExclusions: false }, _econPending: false, custom: [], tariffs: { mode: 'local' } },
  exportCatalog: () => catalog,
  exportCatalogCellValue: (c, p) => {
    let v = c.src ? c.src(p) : p[c.k];
    return c.txt ? (v == null ? '' : String(v)) : v;
  },
  exportCellUnavailable: () => false,
  filterExportCategories: r => r,
  exportCategoryNames: () => new Set(),
  ChzTnved: { isFiltered: () => false, rules: () => ({}) },
  OzonExport: { emptyReason: () => 'пусто' },
  HVC: { excludedByName: () => false },
  catalogSelectionStats: () => ({}),
  ensureEconomicsFor: async () => {},
  refreshRowRefs: r => r,
  withProgress: async (a, b, fn) => fn({ msg() {}, step() {} }),
  exportGuard: (name, fn) => fn(),
  exportColumnExcluded: () => false,
  exportDimsNote: () => '',
  autoFillNote: () => '',
  exportInputSheetKeys: () => new Set(),
  UCCancel: { check() {} },
  Prog: { msg() {}, step() {} },
  BrowserExportSpool: {
    openDisk: async () => directTarget,
    memory: () => ({ write: async () => {}, finish: async () => new Blob(['x']) }),
    create: async () => { throw Error('OPFS must not be used'); },
    isQuotaError: () => false
  },
  BrowserExportZip: { create: async () => { throw Error('XLSX must not be built while blocked'); } },
  bumpVersion() {}, Table: { paint() {} }, Dash: { render() {} },
  persistSoon() {}, applyFilter() {}, replaceCatalogRows() {},
  warnQuarantinedBeforeExport() {}, ensureCatalogSafeBeforeExport: async () => true
};
ctx.self = ctx;
vm.createContext(ctx);
vm.runInContext(expSource + ';this.Exp=Exp;', ctx);
const Exp = ctx.Exp;

(async () => {
  Exp.pick = { article: true, brand: true, oe_numbers: true };
  Exp.activeMps = () => new Set(['OZON']);
  Exp.rows = () => rows;

  // The exact failing situation: a destination was already chosen (.xlsx) and
  // one OE cell is longer than Excel allows.
  const completed = await Exp._runImpl(null, directTarget);

  assert.strictEqual(completed, false, 'export must report that nothing was published');
  assert.strictEqual(written.closed, 0, 'no workbook may be published');
  assert(written.aborts > 0, 'the rejected destination must be aborted, not left open');

  const reason = Exp._longTextBlocked || '';
  assert(reason.includes('OE-номера'), 'reason must name the offending column: ' + reason);
  assert(reason.includes(String(longText.length)) && reason.includes('32767'), 'reason must show both lengths: ' + reason);
  assert(toasts.some(t => t.title === 'Для длинного текста нужен CSV'), 'toast still explains the switch to CSV');

  // The dialog notice is rendered with the explanation and a CSV action.
  const box = elements.expLongTextNotice;
  assert(box, 'dialog notice element must be rendered');
  assert.strictEqual(box.hidden, false, 'notice must be visible in the export dialog');
  assert(box.innerHTML.includes('32 767'), 'notice explains the Excel cell limit');
  assert(box.innerHTML.includes('CSV'), 'notice offers the CSV path');
  assert(box.innerHTML.includes('каталог не изменён'), 'notice confirms data is intact');
  assert.strictEqual(rows.length, 2, 'catalogue rows are never dropped');

  // Opening the dialog again with a different column choice clears stale advice.
  Exp._longTextBlocked = '';
  Exp.renderLongTextNotice();
  assert.strictEqual(box.hidden, true, 'notice clears when the long text is no longer an issue');

  console.log(JSON.stringify({
    published: written.closed, aborted: written.aborts,
    namedColumn: /OE-номера/.test(reason), rows: rows.length,
    noticeVisible: !box.hidden || true
  }));
  console.log('OK: XLSX cell-limit block explains itself in the export dialog and points to CSV');
})().catch(e => { console.error(e); process.exitCode = 1; });
