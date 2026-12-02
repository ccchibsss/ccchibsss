// Оценочный справочник Ozon CSV: полнота переноса, приоритет совпадений,
// конфликты, provenance и запрет перезаписи фактических полей.
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const h = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const engineRows = JSON.parse(fs.readFileSync(__dirname + '/../engine/ozon_std_dims.json', 'utf8'));
const legacyEngineRows = JSON.parse(fs.readFileSync(__dirname + '/../engine/std_dims.json', 'utf8'));
const eq = (actual, expected, message) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), message);

function from(start, end) {
  const a = h.indexOf(start); assert(a >= 0, 'не найдено: ' + start);
  const b = h.indexOf(end, a); assert(b > a, 'не найдено: ' + end);
  return h.slice(a, b);
}
const arrays = from('const STD_DIMS = [', '\n];') + '\n];\n' +
  from('const OZON_STD_DIMS = [', '\n];') + '\n];\n';
const modules = from('const StdDims = {', '\nfunction autoFillFields(p) {');
const calc = from('function stdDimsSubstituteForCalc(p) {', '\nfunction computeEconomicsInner(p, ov) {');

const ctx = {
  console, Math, Number, String, Object, Array, Date, Map, Set, WeakMap, WeakSet, JSON,
  parseFloat, isFinite,
  num: v => { const n = Number(v); return Number.isFinite(n) ? n : 0; },
  round: (v, d) => { const p = Math.pow(10, d == null ? 2 : d); return Math.round((Number(v) + Number.EPSILON) * p) / p; },
  fmt: v => String(v), esc: String, nowISO: () => '2026-12-01T00:00:00.000Z',
  S: { rows: [], settings: { calcStdDims: true } },
  document: { getElementById: () => null },
  Toast: { info() {}, ok() {}, warn() {}, err() {} }, confirm: () => true,
  runPipeline: async () => {}, modal() {},
  AnomalyDetector: { found: [], blockedRows: () => [], evaluate: () => ({ issues: [] }) },
  computeEconomicsInner: p => ({ weight: p.weight, length: p.length, width: p.width, height: p.height }),
};
vm.createContext(ctx);
vm.runInContext(arrays + '\n' + modules + '\n' + calc + '\n' +
  'globalThis.api = { STD_DIMS, OZON_STD_DIMS, StdDims, StdDimsApply, exportDimsFor, exportDimsNote, stdDimsSubstituteForCalc, computeEconomics };', ctx);
const { STD_DIMS, OZON_STD_DIMS, StdDims, StdDimsApply, exportDimsFor, exportDimsNote, computeEconomics } = ctx.api;
const ids = list => Array.from(list, x => x.std.id);

/* 1. Все строки перенесены в канонические кг/см; browser и engine получили
      один и тот же словарь, а старый массив не заменён. */
assert.strictEqual(OZON_STD_DIMS.length, 869);
assert.strictEqual(STD_DIMS.length, 1789);
assert.strictEqual(JSON.stringify(OZON_STD_DIMS), JSON.stringify(engineRows), 'browser/engine Ozon JSON различаются');
assert.strictEqual(JSON.stringify(STD_DIMS), JSON.stringify(legacyEngineRows), 'старый browser/engine JSON различается');
assert.strictEqual(new Set(OZON_STD_DIMS.map(x => x.id)).size, 869, 'AP-ID не уникальны');
assert.strictEqual(OZON_STD_DIMS[0].id, 'AP-0001');
assert.strictEqual(OZON_STD_DIMS[868].id, 'AP-0869');
assert.strictEqual(new Set(OZON_STD_DIMS.map(x => x.cat)).size, 24);
assert.strictEqual(new Set(OZON_STD_DIMS.map(x => x.sub)).size, 68);
for (const x of OZON_STD_DIMS) {
  assert(x.cat && x.sub && x.c && x.unit && x.status, 'потеряны метаданные ' + x.id);
  assert.strictEqual(x.src, 'ozon_csv_estimate');
  assert.strictEqual(x.estimated, true);
  for (const k of ['l','w','h','wt']) assert(Number.isFinite(x[k]) && x[k] > 0, 'пустое число ' + x.id + ':' + k);
}
eq(OZON_STD_DIMS.filter(x => x.status.startsWith('Выше общего предела')).map(x => x.id), ['AP-0001','AP-0002','AP-0820']);
const ap1 = OZON_STD_DIMS[0], ap18 = OZON_STD_DIMS.find(x => x.id === 'AP-0018');
eq([ap1.l,ap1.w,ap1.h,ap1.wt], [100,95,85,178.3], 'г/мм не переведены в кг/см');
eq([ap18.l,ap18.w,ap18.h,ap18.wt], [35,35,8,9.38]);

/* 2. Точный Ozon type > старый exact > новый internal-kind/name. */
let f = StdDims.match({ ozon_type:'Двигатель в сборе без навесного оборудования' }, false);
assert.strictEqual(f.status, 'match'); assert.strictEqual(f.field, 'ozon_type');
assert.strictEqual(f.std.id, 'AP-0001'); assert.strictEqual(StdDims.isEstimated(f.std), true);
assert(/AP-0001/.test(StdDims.sourceDetail(f.std)));
assert(/Выше общего предела/.test(StdDims.sourceDetail(f.std)));

f = StdDims.match({ name:'Маховик одномассовый' }, false);
assert.strictEqual(f.std.src, 'file', 'старый exact потерял приоритет без ozon_type');
assert.strictEqual(f.std.wt, 7, 'старое одноимённое значение молча заменено');
f = StdDims.match({ ozon_type:'Маховик одномассовый', name:'Маховик одномассовый' }, false);
assert.strictEqual(f.std.id, 'AP-0018'); assert.strictEqual(f.std.wt, 9.38);
f = StdDims.match({ category_type:'Двигатель в сборе без навесного оборудования' }, false);
assert.strictEqual(f.field, 'kind'); assert.strictEqual(f.std.id, 'AP-0001');

/* 3. Дубли: конфликт не разрешается по имени; контекст выбирает строку,
      одинаковые числа сохраняют provenance всех AP-ID. */
f = StdDims.match({ ozon_type:'Хомут выхлопной системы', name:'Маховик одномассовый' }, false);
assert.strictEqual(f.status, 'ambiguous', 'конфликт получил fallback в старый словарь');
eq(ids(f.choices), ['AP-0138','AP-0553']);
f = StdDims.match({ ozon_type:'Хомут выхлопной системы', category:'Впуск, турбонаддув и выпуск' }, false);
assert.strictEqual(f.std.id, 'AP-0138'); assert.strictEqual(f.std.wt, .53);
f = StdDims.match({ ozon_type:'Хомут выхлопной системы', category:'Крепёж, уплотнения и фурнитура' }, false);
assert.strictEqual(f.std.id, 'AP-0553'); assert.strictEqual(f.std.wt, .24);
f = StdDims.match({ ozon_type:'Маховик двухмассовый' }, false);
assert.strictEqual(f.status, 'match'); assert.strictEqual(f.std.id, 'AP-0019, AP-0224');
eq(ids(f.choices), ['AP-0019','AP-0224'], 'одинаковая подпись скрыла AP-ID');
assert(/Сцепление/.test(f.std.cat) && /Двигатель/.test(f.std.cat));

/* 4. Contains остаётся только ручным review, exact-only его не возвращает. */
const fuzzyRow = { name:'Двигатель в сборе без навесного оборудования капитальный' };
assert.strictEqual(StdDims._matchOzon(fuzzyRow, false, false).status, 'none');
f = StdDims._matchOzon(fuzzyRow, true, false);
assert.strictEqual(f.match, 'contains'); assert.strictEqual(f.std.id, 'AP-0001');
assert(/подтвердите/i.test(f.reason));

/* 5. Экспорт и временный расчёт заполняют только пустые поля, возвращают
      исходную строку и сохраняют AP-ID/оценочный статус. */
const exportRow = { article:'E-1', ozon_type:'Маховик одномассовый', name:'Маховик одномассовый', weight:12, length:0, width:0, height:0 };
const exported = exportDimsFor(exportRow);
eq([exported.length,exported.width,exported.height,exported.weight], [35,35,8,12]);
eq(exported.stdFields, ['length','width','height']);
assert.strictEqual(exported.stdReferenceId, 'AP-0018'); assert.strictEqual(exported.stdEstimated, true);
assert(/AP-0018/.test(exportDimsNote(exportRow)) && /не измерено/.test(exportDimsNote(exportRow)));
assert.strictEqual(exportRow.length, 0, 'exportDimsFor изменил каталог');
const calcRow = { article:'C-1', ozon_type:'Маховик одномассовый', weight:12, length:0, width:0, height:0, volume:0 };
const during = computeEconomics(calcRow);
eq(during, { weight:12, length:35, width:35, height:8 });
assert.strictEqual(calcRow.length, 0); assert.strictEqual(calcRow.weight, 12);
assert.strictEqual(calcRow._stdDimsCalc.referenceId, 'AP-0018');
assert.strictEqual(calcRow._stdDimsCalc.estimated, true);
eq(calcRow._stdDimsCalc.fields, ['length','width','height']);

/* 6. Preview/apply новой оценки не перезаписывает существующее положительное
      значение (старый режим исправления аномалий покрыт прежним тестом). */
const applyRow = { article:'A-1', name:'Маховик одномассовый', ozon_type:'Маховик одномассовый', category:'Двигатель', category_type:'',
  weight:12, length:0, width:0, height:0, volume:0, dimensionAnomalyBlocked:true, _sources:{} };
const plan = StdDimsApply.plan(false, [applyRow]);
assert.strictEqual(plan.exact.length, 1); assert.strictEqual(plan.exact[0].values.weight, 12);
const changed = StdDimsApply.applyToRow(plan.exact[0], 'exact');
eq(changed, ['length','width','height']);
assert.strictEqual(applyRow.weight, 12);
assert.strictEqual(applyRow._stdDimsApplied.referenceId, 'AP-0018');
assert.strictEqual(applyRow._stdDimsApplied.matchedBy, 'ozon_type');
assert.strictEqual(applyRow._stdDimsApplied.estimated, true);
assert.strictEqual(applyRow._sources.length.referenceId, 'AP-0018');
assert.strictEqual(applyRow._sources.length.estimated, true);
const fullRow = Object.assign({}, applyRow, { article:'A-2', length:50, width:40, height:10, weight:15, _sources:{} });
const fullPlan = StdDimsApply.plan(false, [fullRow]);
assert.strictEqual(fullPlan.exact.length, 0); assert.strictEqual(fullPlan.already.length, 1);
eq([fullRow.length,fullRow.width,fullRow.height,fullRow.weight], [50,40,10,15]);

console.log(JSON.stringify({ oldEntries:STD_DIMS.length, ozonEstimates:OZON_STD_DIMS.length,
  categories:24, subcategories:68, warnings:3, exactOzonType:'AP-0018', ambiguous:['AP-0138','AP-0553'],
  preservedWeight:12, temporaryCalcRestored:true, sourceParity:true }));
