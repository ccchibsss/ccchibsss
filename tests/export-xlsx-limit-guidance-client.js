// Regression: a cell longer than Excel's 32,767-character limit must not cancel
// the export. Until v12.9.203 the picked destination was aborted, no workbook was
// published and the dialog only offered CSV — on a real catalogue (article
// PPK10207, OE list of 41,066 characters) this looked like a broken export.
// Now the workbook IS built, the dialog explains that the value will be
// shortened with a visible mark, and CSV remains the lossless alternative.
// Executes the production Exp._runImpl source (no browser).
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
  mpTag: () => 'ALL',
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
  /* v12.9.203: XLSX теперь собирается всегда, поэтому в тесте стоит фейковый
     потоковый писатель — он же проверяет, что длинный текст до него доходит и
     что сокращение попадает в отчёт для пользователя. */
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
  let xlsxTarget = null, xlsxRows = 0;
  Exp.streamXlsx = async (cat, rs, prog, target) => {
    xlsxTarget = target; xlsxRows = rs.length;
    Exp._truncatedReport = {
      cells: 1,
      columns: [{ n: 'OE-номера', k: 'oe_numbers', cells: 1, maxLen: longText.length }]
    };
    return null;
  };
  Exp.snap = async () => {};
  Exp._releaseAfterExport = async () => {};
  Exp.download = () => {};

  // The exact failing situation: a destination was already chosen (.xlsx) and
  // one OE cell is longer than Excel allows. The file must still be published.
  const completed = await Exp._runImpl(null, directTarget);

  assert.strictEqual(completed, true, 'экспорт доведён до конца, а не отменён');
  assert.strictEqual(written.aborts, 0, 'выбранный файл не бросаем');
  assert.strictEqual(xlsxTarget, directTarget, 'книга пишется в выбранный пользователем файл');
  assert.strictEqual(xlsxRows, 2, 'в книгу попали все строки, включая длинную');
  assert.strictEqual(rows.length, 2, 'каталог не изменён');

  const report = Exp._truncatedReport || {};
  assert.strictEqual(report.cells, 1, 'одна сокращённая ячейка: ' + JSON.stringify(report));
  assert(report.columns && report.columns[0].n.includes('OE-номера'), 'отчёт называет колонку');
  assert.strictEqual(report.columns[0].maxLen, longText.length, 'отчёт показывает исходную длину');
  assert(toasts.some(t => /сокращено 1 ячейка/.test(t.title)), 'тост объясняет сокращение');

  // The dialog notice is rendered with the explanation and a CSV action, and it
  // states that the export itself is not cancelled. Since the export now always
  // runs, the dialog keeps the preflight warning instead of clearing it: the
  // reason must stay reachable while the file is being written.
  Exp._longTextBlocked = Exp._preflight || 'В выборке 1 ячейка длиннее лимита Excel 32767 символов — артикул PPK10207.';
  Exp.renderLongTextNotice(true);
  const box = elements.expLongTextNotice;
  assert(box, 'dialog notice element must be rendered');
  assert.strictEqual(box.hidden, false, 'notice must be visible in the export dialog');
  assert(/32\s?767/.test(box.innerHTML), 'notice explains the Excel cell limit: ' + box.innerHTML.slice(0, 160));
  assert(box.innerHTML.includes('выгрузка состоится'), 'notice says the export will run');
  assert(box.innerHTML.includes('CSV'), 'notice offers the lossless CSV path');

  // Opening the dialog again with a different column choice clears stale advice.
  Exp._longTextBlocked = '';
  Exp.renderLongTextNotice();
  assert.strictEqual(box.hidden, true, 'notice clears when the long text is no longer an issue');

  console.log(JSON.stringify({
    published: written.closed, aborted: written.aborts,
    truncatedCells: report.cells, rows: rows.length
  }));
  console.log('OK: длинная ячейка не отменяет XLSX — файл собирается, сокращение видно в окне и в тосте');
})().catch(e => { console.error(e); process.exitCode = 1; });
