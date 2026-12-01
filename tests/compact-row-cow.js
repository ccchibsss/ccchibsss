// Пустые CALC-блоки делят один NaN-template; первая запись обязана делать COW.
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const start = html.indexOf('const CALC_NUM_FIELDS =');
const end = html.indexOf('/* Поля площадок в порядке', start);
assert(start >= 0 && end > start, 'compact-row production slice not found');
const context = vm.createContext({ console });
vm.runInContext(html.slice(start, end) + '\n;globalThis.api={compactRowNumeric,setRowNum,cloneRowForCalc,CALC_NAN_TEMPLATE,CALC_N,ROW_PROTO};', context,
  { filename: 'index.html#compact-row' });
const { compactRowNumeric, setRowNum, cloneRowForCalc, CALC_NAN_TEMPLATE, CALC_N, ROW_PROTO } = context.api;

const a = compactRowNumeric({ article: 'A', originalArticle: 'A', excluded: false });
const b = compactRowNumeric({ article: 'B', volume: undefined });
assert.strictEqual(a._c, CALC_NAN_TEMPLATE);
assert.strictEqual(b._c, CALC_NAN_TEMPLATE, 'all-NaN rows must share their backing store');
assert.strictEqual(a.originalArticle, 'A');
assert.strictEqual(a.excluded, false);
assert.strictEqual(Object.getPrototypeOf(a), ROW_PROTO);

// Clearing pending economics must not allocate a private 186-double array.
a.volume = undefined;
setRowNum(a, 'margin', undefined);
a.profitWB = NaN;
assert.strictEqual(a._c, CALC_NAN_TEMPLATE);
assert(Number.isNaN(a.profitWB));

// Both the prototype setter and the hot writer must copy before finite mutation.
a.volume = 1.25;
assert.notStrictEqual(a._c, CALC_NAN_TEMPLATE);
assert.strictEqual(b._c, CALC_NAN_TEMPLATE);
assert.strictEqual(a.volume, 1.25);
assert.strictEqual(b.volume, undefined);
setRowNum(b, 'margin', 12.5);
assert.notStrictEqual(b._c, CALC_NAN_TEMPLATE);
assert.notStrictEqual(a._c, b._c);
assert.strictEqual(b.margin, 12.5);
assert.strictEqual(a.margin, undefined);
assert(CALC_NAN_TEMPLATE.every(Number.isNaN), 'a row write corrupted the shared NaN template');

// A row with real numeric data keeps its own full array and all non-number types.
const c = compactRowNumeric({ article: 'C', volume: 2.5, margin: 0, originalArticle: 'C', excluded: false });
assert.notStrictEqual(c._c, CALC_NAN_TEMPLATE);
assert.strictEqual(c._c.length, CALC_N);
assert.strictEqual(c.volume, 2.5);
assert.strictEqual(c.margin, 0);
assert.strictEqual(c.originalArticle, 'C');
assert.strictEqual(c.excluded, false);
const calcClone = cloneRowForCalc(c);
assert.strictEqual(calcClone.volume, 2.5);
assert.strictEqual(calcClone.margin, 0);
c.volume = null;
assert.strictEqual(c.volume, null);
assert.strictEqual(c.margin, 0, 'non-number write must not reset other numeric fields');
c.volume = undefined;
assert.strictEqual(c.volume, undefined);
setRowNum(c, 'margin', NaN);
assert(Number.isNaN(c.margin), 'explicit NaN keeps the pre-existing non-number semantics');
setRowNum(c, 'margin', undefined);
assert.strictEqual(c.margin, undefined);

console.log('OK: compact rows share all-NaN storage and copy on setter/setRowNum; values and calc clones stay exact');
