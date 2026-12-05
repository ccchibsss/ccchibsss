// Regression: export presets must reference real catalogue keys. A typo in a
// preset silently drops a column — the user gets a file without the field they
// asked for, and nothing warns. This test caught `mult` vs `multUsed`.
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');

// --- collect the real catalogue -------------------------------------------------
const catStart = html.indexOf('function exportCatalog(');
const catEnd = html.indexOf('\nfunction ', catStart + 10);
const stub = new Proxy({}, {
  get: (t, k) => {
    if (k === 'rules') return () => ({});
    if (k === 'typeInfo') return () => ({ value: '' });
    if (k === 'result') return () => ({ label: '' });
    if (k === 'exportPair') return () => ({ category: '', type: '', reason: '', catId: '', typeId: '' });
    if (k === 'priceFor') return () => ({ price: 0, currency: 'RUB' });
    if (k === 'exportRow') return () => ({ description: '' });
    return () => '';
  }
});
const ctx = {
  console, Math, Number, String, Array, Object, Set, Map, Date, JSON,
  ChzTnved: stub, RecommendedPrice: stub, CategoryTnved: stub, CategoryKindAuto: stub,
  OzonReference: stub, HVC: stub,
  markupForProduct: () => ({ pct: 0 }), markupLabelFor: () => '', priceByMarkup: () => 0,
  multiplicityFactor: () => 1, costWithMultiplicity: () => 0,
  num: v => Number(v) || 0, round: v => Math.round(v), normArticle: x => String(x || ''),
  dimFieldLabel: x => x, dimFromCm: v => v, exportDimsFor: () => ({}),
  normalizedOeForExport: () => '', normalizedCodesForExport: () => '',
  ozonActiveScheme: () => 'FBO', ozonRateReviewed: () => false, exportCellUnavailable: () => false,
  S: { settings: {}, custom: [] }, fmt: String, supportedCustomColumn: () => true
};
vm.createContext(ctx);
vm.runInContext(html.slice(catStart, catEnd) + ';this.C=exportCatalog();', ctx);
const known = new Set(ctx.C.map(c => c.k));
assert.ok(known.size > 100, 'каталог колонок загружен: ' + known.size);

// --- presets -------------------------------------------------------------------
const prStart = html.indexOf('const EXPORT_PRESETS = [');
const prEnd = html.indexOf('\n];', prStart) + 3;
assert(prStart > 0, 'не найдены пресеты');
vm.runInContext(html.slice(prStart, prEnd) + ';this.P=EXPORT_PRESETS;', ctx);
const presets = ctx.P;
assert.strictEqual(presets.length, 5, 'пять готовых наборов');

const ids = new Set();
for (const pr of presets) {
  assert.ok(pr.id && pr.name && pr.note, 'у набора есть id, имя и пояснение');
  assert.ok(!ids.has(pr.id), 'id уникален: ' + pr.id);
  ids.add(pr.id);
  /* Массивы приходят из другого vm-контекста, поэтому сравниваем содержимое. */
  const missing = Array.from(pr.keys.filter(k => !known.has(k)));
  assert.strictEqual(missing.length, 0, pr.name + ': ключи отсутствуют в каталоге — ' + missing.join(', '));
  const dup = Array.from(pr.keys.filter((k, i) => pr.keys.indexOf(k) !== i));
  assert.strictEqual(dup.length, 0, pr.name + ': дубли в списке — ' + dup.join(', '));
  assert.ok(pr.keys.length >= 10 && pr.keys.length <= 60,
    pr.name + ': рабочих колонок ' + pr.keys.length + ' — набор должен быть обозримым');
}

// --- the upload preset must not carry the OE columns that break XLSX ----------
const upload = presets.find(p => p.id === 'ozon_upload');
const oeKeys = ['oe_numbers', 'oe_norm', 'oe_norm_slash', 'oe_list'];
for (const k of oeKeys) {
  assert.ok(!upload.keys.includes(k),
    'набор загрузки не должен содержать ' + k + ': длинные OE-списки упираются в лимит ячейки Excel');
}
assert.ok(upload.keys.includes('article') && upload.keys.includes('cost') && upload.keys.includes('ozon_type'),
  'набор загрузки содержит артикул, себестоимость и тип Ozon');

// --- enrichment preset keeps them, and is meant for CSV ----------------------
const enrich = presets.find(p => p.id === 'oe_enrich');
assert.ok(enrich.keys.includes('oe_numbers'), 'набор обогащения сохраняет OE-списки');
assert.ok(!upload.keys.every(k => enrich.keys.includes(k)), 'наборы различаются по составу');

console.log(JSON.stringify({
  presets: presets.map(p => ({ id: p.id, columns: p.keys.length })),
  uploadExcludesOe: true,
  allKeysExist: true
}));
console.log('OK: пресеты ссылаются на существующие колонки, набор загрузки без OE-списков');
