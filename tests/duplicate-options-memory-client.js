// Whole-application duplicate options / retained-memory regressions.
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');

function between(start, end, from = 0) {
  const a = html.indexOf(start, from);
  assert(a >= 0, 'missing fragment: ' + start);
  const b = html.indexOf(end, a + start.length);
  assert(b >= 0, 'missing fragment end: ' + end);
  return html.slice(a, b);
}
function objectLiteralAt(start) {
  const open = html.indexOf('{', start);
  assert(open >= 0);
  let depth = 0, quote = '', escaped = false, lineComment = false, blockComment = false;
  for (let i = open; i < html.length; i++) {
    const c = html[i], next = html[i + 1];
    if (lineComment) { if (c === '\n') lineComment = false; continue; }
    if (blockComment) { if (c === '*' && next === '/') { blockComment = false; i++; } continue; }
    if (quote) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '/' && next === '/') { lineComment = true; i++; continue; }
    if (c === '/' && next === '*') { blockComment = true; i++; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    if (c === '}' && --depth === 0) return html.slice(open, i + 1);
  }
  throw Error('unterminated object at ' + start);
}

// A single settings owner: obsolete aliases and dead tariff knobs must not be
// recreated. The similarly named result field p.cheapFbsRate is intentional.
const settingsStart = html.indexOf('  settings: {', html.indexOf('const S = {'));
const settings = vm.runInNewContext('(' + objectLiteralAt(settingsStart) + ')');
for (const key of [
  'wbFulfillment', 'mmFulfillment', 'avitoAcquiringPct', 'fbsTariffProfile',
  'fbsPick', 'fbsWhRent', 'fbsSla', 'fbsRevLog', 'cheapFbsRate',
  'cheapFbsPriceLimit', 'cheapFbsVolumeLimit', 'cheapFbsUntil'
]) assert(!(key in settings), 'duplicate/dead setting returned: ' + key);
assert.strictEqual(settings.slaHours, 48, 'the live processing-time setting remains');
assert.strictEqual(settings.cheapFbsEnabled, true, 'the live special-tariff switch remains');
assert.strictEqual(settings.activeFulfillment, 'FBS');
assert.strictEqual(settings.ozonFulfillment, 'FBS');
assert(!html.includes('S.settings.fbsSla'), 'dead SLA mirror must not be recreated by TransitOps');

// Both former declarations are merged: extended supplier headers must not be
// overwritten by the later short currency alias array.
const variantsText = between('  variants: {', '\n  expectedMap:', html.indexOf('const HVC = {'))
  .replace(/^  variants:\s*/, '').replace(/,\s*$/, '');
const variants = vm.runInNewContext('(' + variantsText + ')');
assert.strictEqual((variantsText.match(/\bcurrency\s*:/g) || []).length, 1, 'one currency registry entry');
for (const alias of ['валюта', 'currency', 'валюта цены', 'валюта прайса'])
  assert(variants.currency.includes(alias), 'lost currency alias: ' + alias);
assert.strictEqual(new Set(variants.currency).size, variants.currency.length, 'currency aliases are unique');
const expectedMapText = objectLiteralAt(html.indexOf('  expectedMap:', html.indexOf('const HVC = {')));
const detectColumnsText = between('  detectColumns(actual, expectedKeys) {', '\n  fileTypeOf', html.indexOf('const HVC = {'));
const detector = vm.runInNewContext('const HVC = { variants: ' + variantsText + ', expectedMap: ' + expectedMapText + ', ' + detectColumnsText + ' }; HVC;');
for (const alias of ['Валюта', 'Currency', 'Валюта цены', 'Валюта прайса'])
  assert.strictEqual(detector.detectColumns([alias], Object.keys(detector.expectedMap))[alias], 'currency', 'header mapping: ' + alias);

// Real HVC deletion methods with compact registry stubs. No match must retain
// array identity; a real deletion must drop every strong reference to the old
// array and remove only the deleted keys from registries.
const deletionMethods = between('  deleteByBrand(brand) {', '\n  /* Четыр', html.indexOf('const HVC = {'));
const releaseMethod = between('  releaseCatalogRefs() {', '\n  identityBulkBegin()', html.indexOf('const HVC = {'));
const hvcContext = {
  console, WeakRef,
  S: { rows: [], catalogVersion: 7 },
};
vm.createContext(hvcContext);
const replaceRowsFunction = between('function replaceCatalogRows(nextRows) {', '\n/* Crash breadcrumbs');
vm.runInContext(replaceRowsFunction, hvcContext);
vm.runInContext(`
  const HVC = {
    normalizeKey: value => String(value == null ? '' : value).trim().toLowerCase(),
    keyOf: row => HVC.normalizeKey(row.article) + '|' + HVC.normalizeKey(row.brand),
    crossKey: (oe, key) => oe + '\\u001f' + key,
    parts: new Map(), prices: new Map(), byArt: new Map(), byOe: new Map(),
    bySku: new Map(), cross: new Map(), _agg: new Map(), _graph: new Map(),
    _oeAggCache: new Map(), _oeSetCache: new Map(),
    _clearEnrichCaches() {
      this._oeAggCache = null; this._oeSetCache = null;
      this._agg = new Map(); this._graph = new Map();
    },
    ${releaseMethod}
    ${deletionMethods}
  };
  this.HVC = HVC;
`, hvcContext);

function seedDeletion() {
  const { S, HVC } = hvcContext;
  const removed = { article: 'A-1', brand: 'Brand' };
  const retained = { article: 'B-2', brand: 'Other' };
  S.rows = [removed, retained];
  const oldRows = S.rows, removedKey = HVC.keyOf(removed), retainedKey = HVC.keyOf(retained);
  S._dedupedRowsRef = new WeakRef(oldRows);
  HVC._identityCache = { rows: oldRows };
  HVC._indexRows = oldRows; HVC._indexVersion = 7;
  for (const key of [removedKey, retainedKey]) {
    HVC.parts.set(key, { key }); HVC.prices.set(key, { key });
    HVC.byArt.set(key, new Set(['OE-1'])); HVC.byOe.set('OE-1', new Set([key]));
    HVC.cross.set(HVC.crossKey('OE-1', key), { key });
    const sku = key.split('|')[0];
    if (!HVC.bySku.has(sku)) HVC.bySku.set(sku, new Set());
    HVC.bySku.get(sku).add(key);
  }
  HVC._agg.set('old', {}); HVC._graph.set('old', {});
  return { oldRows, removedKey, retainedKey };
}
{
  const { S, HVC } = hvcContext;
  const seeded = seedDeletion();
  assert.throws(() => hvcContext.replaceCatalogRows(null), /массивом строк/);
  assert.strictEqual(S.rows, seeded.oldRows, 'invalid replacement cannot clear the catalog');
  assert.strictEqual(HVC._identityCache.rows, seeded.oldRows);
  assert.strictEqual(hvcContext.replaceCatalogRows(S.rows), S.rows, 'same-array publication is a no-op');
  assert.strictEqual(HVC._identityCache.rows, seeded.oldRows);
  assert.strictEqual(HVC.deleteByBrand('missing'), 0);
  assert.strictEqual(S.rows, seeded.oldRows, 'zero deletion must not copy the catalogue');
  assert.strictEqual(HVC._identityCache.rows, seeded.oldRows, 'valid cache survives a no-op');

  assert.strictEqual(HVC.deleteByBrand('brand'), 1);
  assert.notStrictEqual(S.rows, seeded.oldRows);
  assert.deepStrictEqual(Array.from(S.rows, row => row.article), ['B-2']);
  assert.strictEqual(S._dedupedRowsRef, null, 'old dedupe marker released');
  assert.strictEqual(HVC._identityCache, null, 'old identity index released');
  assert.strictEqual(HVC._indexRows, null, 'old OE index rows released');
  assert.strictEqual(HVC._indexVersion, -1);
  assert(!HVC.parts.has(seeded.removedKey) && HVC.parts.has(seeded.retainedKey));
  assert(!HVC.bySku.has('a-1') && HVC.bySku.get('b-2').has(seeded.retainedKey));
  assert.strictEqual(HVC._agg.size, 0);
  assert.strictEqual(HVC._graph.size, 0);
}
{
  const { S, HVC } = hvcContext;
  const seeded = seedDeletion();
  assert.strictEqual(HVC.deleteByArtikul('a-1'), 1);
  assert.strictEqual(S._dedupedRowsRef, null);
  assert.strictEqual(HVC._identityCache, null);
  assert.strictEqual(HVC._indexRows, null);
  assert(!HVC.parts.has(seeded.removedKey) && HVC.parts.has(seeded.retainedKey));
}

// The import fast-path marker is weak: it can compare array identity without
// becoming an additional owner of a replaced catalogue.
assert(html.includes("S._dedupedRowsRef && S._dedupedRowsRef.deref() === S.rows"));
assert(html.includes("new WeakRef(S.rows)"));
assert(!html.includes('S._dedupedRowsRef = S.rows;'));
const directRowAssignments = html.match(/\bS\.rows\s*=(?!=)/g) || [];
assert.strictEqual(directRowAssignments.length, 1, 'only replaceCatalogRows may directly replace the catalog array');

// Both classifiers share one stem dictionary and expose explicit relief.
const csvStart = html.indexOf('const CsvNameMatcher = {');
const csvMethods = between('  clearCache() {', '\n  stemRaw(word) {', csvStart);
const ozonStart = html.indexOf('const OzonAuto = {');
const ozonClear = between('  clearCache() {', '\n  _memo(map, key, cap, make) {', ozonStart);
const classifierContext = { console };
vm.createContext(classifierContext);
vm.runInContext(`
  const OzonAuto = {
    _idx: { retained: true }, _cache: new Map([['result', {}]]),
    _mem: { exp: new Map(), stem: new Map(), tok: new Map(), lit: new Map() },
    ${ozonClear}
    _stem(word) {
      const key = String(word).toLowerCase();
      if (this._mem.stem.has(key)) return this._mem.stem.get(key);
      const value = key.replace(/ы$/, '');
      this._mem.stem.set(key, value);
      return value;
    }
  };
  const CsvNameMatcher = {
    _idx: { retained: true }, _cache: new Map([['result', {}]]),
    _wcache: new Map([['words', []]]),
    ${csvMethods}
    stemRaw(word) {
      const key = String(word).toLowerCase();
      return key === 'поршня' ? 'поршень' : OzonAuto._stem(key);
    }
  };
  this.OzonAuto = OzonAuto; this.CsvNameMatcher = CsvNameMatcher;
`, classifierContext);
{
  const { CsvNameMatcher: csv, OzonAuto: ozon } = classifierContext;
  assert.strictEqual(csv.stem('фильтры'), 'фильтр');
  assert(!('_scache' in csv), 'the redundant 60k-entry final-stem cache is removed');
  assert.strictEqual(ozon._mem.stem.size, 1, 'the existing base-stem cache is reused');
  csv.stem('фильтры');
  assert.strictEqual(ozon._mem.stem.size, 1, 'repeated word is not duplicated');
  assert.strictEqual(csv.stem('поршня'), 'поршень', 'CSV exception is preserved');
  assert(!ozon._mem.stem.has('поршня'), 'CSV exception does not pollute Ozon base cache');
  assert.notStrictEqual(ozon._stem('поршня'), 'поршень', 'Ozon keeps its own stemming semantics');
  assert.strictEqual(csv.stem('поршня'), 'поршень', 'reverse cache order is also safe');
  csv.clearCache();
  assert.strictEqual(csv._idx, null);
  assert.strictEqual(csv._cache.size, 0);
  assert.strictEqual(csv._wcache.size, 0);
  assert(ozon._mem.stem.size > 0, 'CSV cleanup does not erase the independent Ozon cache');
  for (const cache of Object.values(ozon._mem)) cache.set('retained', []);
  ozon.clearCache();
  assert.strictEqual(ozon._idx, null);
  assert.strictEqual(ozon._cache.size, 0);
  for (const cache of Object.values(ozon._mem)) assert.strictEqual(cache.size, 0);
}

console.log('OK: duplicate options merged, dead settings removed, replaced catalogues released, classifier caches shared/clearable');
