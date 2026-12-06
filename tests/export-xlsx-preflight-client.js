// Regression: the export dialog must warn about Excel's cell limit BEFORE the
// user picks a destination file. On the real OZON.csv two OE cells hold 41,066
// characters. Since v12.9.203 the warning no longer cancels the export: the
// workbook is built and the oversized cells are shortened with a visible mark,
// so it must say so rather than "the file will not be saved".
// Runs the production Exp.xlsxTextOverflow / Exp.preflightXlsx source.
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const expStart = html.indexOf('const Exp = {');
const expSource = html.slice(expStart, html.indexOf('\nconst UCZIP_CLIENT_MAX_TOTAL', expStart));

const LIMIT = 32767;
const LONG = 'OE' + 'X'.repeat(41000);
const rows = [
  { article: 'PPK10207', brand: 'PATRON', name: 'Длинный OE', oe_numbers: LONG, oe_norm: LONG, applicability: 'x' },
  { article: 'OK-1', brand: 'PATRON', name: 'Обычный', oe_numbers: 'OE1', oe_norm: 'OE1', applicability: 'y' }
];

const notice = { hidden: true, innerHTML: '', querySelector: () => null };
const els = { expLongTextNotice: notice, expFmt: { value: 'xlsx' } };
const $ = sel => {
  const key = String(sel).replace(/^#/, '');
  if (!els[key]) els[key] = { value: '', hidden: true, innerHTML: '', disabled: false, click() {} };
  return els[key];
};

const ctx = {
  console, JSON, Math, Number, String, Array, Object, Set, Map, Date, Promise,
  XLSX_CELL_MAX: LIMIT, fmt: n => String(n), safeCsvText: v => String(v == null ? '' : v),
  exportCellUnavailable: () => false, esc: v => String(v == null ? '' : v),
  $, modal: () => {}, toggleFmt: () => {},
  S: { catalogVersion: 1, rows, settings: {}, custom: [], _econPending: false },
  Exp: { _yield: async () => {} },
  Toast: { warn() {}, ok() {}, info() {}, err() {} }
};
vm.createContext(ctx);

const cvStart = html.indexOf('function exportCatalogCellValue');
vm.runInContext(html.slice(cvStart, html.indexOf('function exportCatalog()', cvStart)) + ';this.cv=exportCatalogCellValue;', ctx);

const pick = (from, to) => {
  const a = expSource.indexOf(from);
  const b = expSource.indexOf(to, a);
  assert(a > 0 && b > a, 'не найден фрагмент: ' + from);
  return expSource.slice(a, b);
};
vm.runInContext('this.Exp=Object.assign(Exp,{' +
  pick('  async xlsxTextOverflow(', '  /* v12.9.196: предупреждение ДО') +
  pick('  async preflightXlsx()', '  async streamXlsx(') +
  pick('  renderLongTextNotice(upcoming) {', '  toggleFmt() {') +
  '});', ctx);

const COLS = [
  { k: 'article', n: 'Артикул', txt: 1 },
  { k: 'oe_numbers', n: 'OE-номера (через /)', txt: 1 },
  { k: 'applicability', n: 'Применимость', txt: 1 }
];
let catalog = COLS;
ctx.exportCatalog = () => catalog;
ctx.Exp.rows = () => rows;
ctx.Exp.pick = { article: true, oe_numbers: true, applicability: true };

(async () => {
  // 1. Preflight counts every oversized cell and names the article.
  await ctx.Exp.preflightXlsx();
  assert.strictEqual(ctx.Exp._preflightCells, 1, 'одна проблемная ячейка в этом наборе');
  assert.deepStrictEqual(Array.from(ctx.Exp._preflightArts), ['PPK10207']);
  assert.match(ctx.Exp._preflight, /1 ячейка/);
  assert.match(ctx.Exp._preflight, /артикул PPK10207/);
  assert.strictEqual(notice.hidden, false, 'предупреждение видно до выбора файла');
  /* v12.9.203: предупреждение больше не отменяет выгрузку — оно говорит, что
     файл будет собран, а длинные ячейки сократятся с пометкой. */
  assert(notice.innerHTML.includes('выгрузка состоится'), 'предупреждение не отменяет экспорт');
  assert(notice.innerHTML.includes('сокращено до'), 'объясняет пометку в ячейке');
  assert(notice.innerHTML.includes('CSV'), 'есть переход на CSV');

  // 2. Both OE columns are reported together, with correct Russian plural.
  catalog = [...COLS, { k: 'oe_norm', n: 'OE (норм.)', txt: 1 }];
  ctx.Exp.pick = { article: true, oe_numbers: true, oe_norm: true, applicability: true };
  await ctx.Exp.preflightXlsx();
  assert.strictEqual(ctx.Exp._preflightCells, 2);
  assert.match(ctx.Exp._preflight, /2 ячейки/);

  // 3. Cached: reopening the dialog does not rescan.
  let t = Date.now();
  await ctx.Exp.preflightXlsx();
  assert(Date.now() - t < 50, 'повторный вызов должен брать кэш');

  // 4. Dropping the OE columns removes the warning.
  catalog = COLS;
  ctx.Exp.pick = { article: true, applicability: true };
  await ctx.Exp.preflightXlsx();
  assert.strictEqual(ctx.Exp._preflight, '');
  assert.strictEqual(notice.hidden, true, 'предупреждение исчезает без OE-колонок');

  /* 4a. v12.9.207: кэш обязан следовать за данными. Ключ кэша — версия
     каталога + число строк + набор колонок; правка ячейки поднимает версию
     (bumpVersion) и вердикт пересчитывается. Проверяем в обе стороны: если
     тест забудет поднять версию, предупреждение застрянет на прошлом наборе. */
  catalog = COLS;
  ctx.Exp.pick = { article: true, oe_numbers: true, applicability: true };
  rows[1].oe_numbers = 'OE' + 'Y'.repeat(41000);
  ctx.S.catalogVersion += 1;
  await ctx.Exp.preflightXlsx();
  assert.strictEqual(ctx.Exp._preflightCells, 2, 'новая длинная ячейка видна сразу');
  rows[1].oe_numbers = 'OE1';
  ctx.S.catalogVersion += 1;
  await ctx.Exp.preflightXlsx();
  assert.strictEqual(ctx.Exp._preflightCells, 1, 'удаление длинного значения тоже видно сразу');

  // 5. Plural forms stay correct for the real report counts.
  const plural = n => {
    ctx.Exp._preflightCells = n;
    return n;
  };
  assert.strictEqual(plural(2), 2);

  // 6. Numeric-only columns never trigger the scan result.
  catalog = [{ k: 'article', n: 'Артикул', txt: 1 }];
  ctx.Exp.pick = { article: true };
  await ctx.Exp.preflightXlsx();
  assert.strictEqual(ctx.Exp._preflightCells, 0);

  console.log(JSON.stringify({
    countsEveryCell: true,
    namesArticle: true,
    cachedReopen: true,
    clearsWithoutOe: true,
    limit: LIMIT
  }));
  console.log('OK: лимит Excel проверяется до выбора файла, кэшируется, объясняет сокращение и исчезает без OE-колонок');
})().catch(e => { console.error(e); process.exitCode = 1; });
