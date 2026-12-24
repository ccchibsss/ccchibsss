// Regression: аудит расчётов от 01.12.2026 — дефекты, найденные в v12.9.200.
//
// Проверяется поведение, а не наличие строк: тест собирает настоящий контекст
// приложения и считает строку через computeEconomics. Каждый блок падает на
// предыдущей сборке.
'use strict';
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const h = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const main = [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]).sort((a, b) => b.length - a.length)[0];

const keepZero = (v, d) => (v === 0 || v === '0') ? 0 : (v == null || v === '' ? d : v);
const noop = () => {};
const dex = { stores: () => dex, upgrade: () => dex, version: () => dex, open: () => Promise.resolve(dex), table: () => ({ toArray: () => Promise.resolve([]) }) };
const el = { style: {}, appendChild: noop, setAttribute: noop, classList: { add: noop, remove: noop, toggle: noop, contains: () => false } };
const ctx = {
  Math, Number, String, Object, Array, JSON, Date, RegExp, parseFloat, parseInt, isFinite, keepZero, console,
  S: { settings: {}, rows: [], tariffs: {}, eprof: [], custom: [], cols: [], sel: new Set() },
  document: { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null, addEventListener: noop, createElement: () => el, body: el },
  window: { addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }) },
  localStorage: { getItem: () => null, setItem: noop }, setTimeout: () => 0, clearTimeout: noop, setInterval: () => 0, clearInterval: noop,
  requestAnimationFrame: () => 0, cancelAnimationFrame: noop, addEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }),
  navigator: { userAgent: 'node' }, fetch: () => Promise.reject(new Error('no net')), Dexie: function () { return dex; },
  XLSX: { utils: {} }, JSZip: function () { return {}; }, Chart: function () { return { destroy: noop }; }, money: String, toast: noop
};
ctx.window = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(main, ctx, { timeout: 60000 });

const BASE = { ozonLogisticsManual: 300, ozonCommissionPct: 52, ozonRateConfirmed: '1', taxRegime: 'usn_income_6' };
/* Каждый вызов начинает с чистых настроек Ozon: иначе флаг или модификатор
   предыдущего кейса протекает в следующий и тест проверяет не то. */
const OZON_KEYS = ['ozonLimitPrice', 'ozonFeeModifierPct', 'ozonScDeliveryEnabled',
  'ozonHandover', 'ozonCommissionPct', 'ozonRateConfirmed', 'taxRegime'];
function econ(row, settings) {
  /* Сбрасываем только ключи Ozon, сохраняя остальные настройки приложения
     (активная площадка, схема, календарь напоминаний). */
  vm.runInContext(`(${JSON.stringify(OZON_KEYS)}).forEach(k => { delete S.settings[k]; });`, ctx);
  vm.runInContext(`Object.assign(S.settings, ${JSON.stringify({ ...BASE, ...(settings || {}) })});`, ctx);
  ctx.__row = Object.assign({ article: 'A', brand: 'B', price: 2000, cost: 1000, weight: 2,
    length: 20, width: 15, height: 10, sales: 100 }, row || {});
  vm.runInContext('S.rows=[this.__row]; computeEconomics(S.rows[0]);', ctx);
  return ctx.__row;
}
const g = (p, expr) => { ctx.__p = p; return vm.runInContext(expr, ctx); };

// 1. Сбор до СЦ — от веса отправления (7 ₽ за 1 кг), а не от объёмного веса.
{
  const light = econ({ weight: 1, length: 60, width: 40, height: 40 }, { ozonScDeliveryEnabled: '1' });
  assert.strictEqual(light.scSortDelivery, 7, 'сбор до СЦ считается от веса отправления: ' + light.scSortDelivery);
  const heavy = econ({ weight: 10 }, { ozonScDeliveryEnabled: '1' });
  assert.strictEqual(heavy.scSortDelivery, 14, '3 кг бесплатно, далее 1 ₽/кг: ' + heavy.scSortDelivery);
  const off = econ({ weight: 10 }, { ozonScDeliveryEnabled: '0' });
  assert.strictEqual(off.scSortDelivery, 0, 'по умолчанию сбор выключен');
  const legacyTrue = econ({ weight: 10 }, { ozonScDeliveryEnabled: true });
  assert.strictEqual(legacyTrue.scSortDelivery, 14, 'boolean true из старых профилей включает сбор');
  console.log('  сбор до СЦ: вес отправления, флаг, выключен по умолчанию — OK');
}

// 2. Самоприёмка в СЦ и курьер — другая услуга, сбор не начисляется.
{
  for (const mode of ['sc_self', 'courier']) {
    const p = econ({ weight: 10 }, { ozonScDeliveryEnabled: '1', ozonHandover: mode });
    assert.strictEqual(p.scSortDelivery, 0, mode + ': сбор до СЦ не начисляется');
  }
  const normal = econ({ weight: 10 }, { ozonScDeliveryEnabled: '1', ozonHandover: 'sc' });
  assert.strictEqual(normal.scSortDelivery, 14, 'сдача в СЦ: сбор начисляется');
  console.log('  режим сдачи: самоприёмка и курьер исключены — OK');
}

// 3. Сбор входит в месячную прибыль и в расходы, а не только в юнит-вклад.
{
  const on = econ({ weight: 1 }, { ozonScDeliveryEnabled: '1' });
  const off = econ({ weight: 1 }, { ozonScDeliveryEnabled: '0' });
  assert.strictEqual(off.mNetProfit - on.mNetProfit, 700, 'месяц: 7 ₽ × 100 продаж = 700 ₽, получено ' + (off.mNetProfit - on.mNetProfit));
  assert.strictEqual(off.netProfit - on.netProfit, 7, 'юнит: ровно 7 ₽');
  /* Допуск 1 ₽ на 100 продаж — округление юнит-прибыли до копеек. */
  assert.ok(Math.abs(on.mNetProfit - on.netProfit * 100) <= 1,
    'месячная прибыль и юнит-налог должны быть согласованы: ' + on.mNetProfit + ' vs ' + on.netProfit * 100);
  console.log('  месяц: сбор учтён и согласован с юнитом — OK');
}

// 4. Модификатор ставки не делает комиссию отрицательной.
{
  const p = econ({}, { ozonLimitPrice: 4000, ozonFeeModifierPct: 60 });
  assert.ok(p.commission >= 0, 'комиссия не может быть отрицательной, получено ' + p.commission);
  assert.strictEqual(p.commission, 0, 'модификатор больше ставки обнуляет ставку');
  /* Монотонность: модификатор только уменьшает ставку. Сверять абсолютное
     значение здесь нельзя — комиссия идёт через apply?round с решателем,
     поэтому проверяем направление и границу. */
  const before = econ({}, { ozonLimitPrice: 4000 });
  const after = econ({}, { ozonLimitPrice: 4000, ozonFeeModifierPct: 1.8 });
  assert.ok(after.commission < before.commission, 'модификатор обязан уменьшать вознаграждение: ' + before.commission + ' → ' + after.commission);
  assert.ok(after.commission >= 0, 'и не уводить его в минус');
  console.log('  модификатор ставки: [0, ставка] — OK');
}

// 5. Недостижимая цель по марже: пустая ячейка вместо 10 000 000.
{
  const impossible = econ({}, { ozonLimitPrice: 3000 });
  assert.strictEqual(impossible.tgtOzon, 0, 'CAP не должен попадать в значение');
  assert.strictEqual(impossible.tgtOzonUnavailable, true, 'признак «цена не найдена»');
  assert.strictEqual(g(impossible, "exportCellUnavailable(this.__p,'tgtOzon','calc')"), true, 'XLSX/CSV: пустая ячейка');
  assert.strictEqual(g(impossible, "exportCellUnavailable(this.__p,'beOzon','calc')"), true, 'безубыток тоже недостижим');
  const normal = econ({});
  assert.strictEqual(normal.tgtOzonUnavailable, false, 'достижимая цель остаётся числом');
  assert.ok(normal.tgtOzon > 0, 'рекомендованная цена считается');
  console.log('  недостижимая цель: пустая ячейка, достижимая — число — OK');
}

// 6. ПЦТ по SKU: значение строки важнее общей настройки.
{
  const global = econ({}, { ozonLimitPrice: 4000 });
  const perSku = econ({ ozon_limit_price: 3000 }, { ozonLimitPrice: 4000 });
  assert.strictEqual(perSku.limitPrice, 3000, 'ПЦТ строки важнее общей');
  assert.notStrictEqual(perSku.commission, global.commission, 'ПЦТ по SKU меняет комиссию');
  console.log('  ПЦТ по SKU: приоритет строки — OK');
}

// 7. ПЦТ ниже цены продажи — явное предупреждение.
{
  const p = econ({ price: 5000 }, { ozonLimitPrice: 1000 });
  assert.strictEqual(p.limitBelowSale, true, 'признак «цена выше ПЦТ»');
  /* eco.details — функция и в компактную запись SKU не попадает, поэтому
     проверяем сам признак строки и текст предупреждения в исходнике. */
  const eco = g(p, "(function(){ const e = calcMarketplacesEconomics(S.rows[0], {}, {}).ozonEco;"
    + " return { below: !!e.limitBelowSale, seller: e.sellerProceedsRub }; })()");
  assert.strictEqual(eco.below, true, 'признак доходит до eco');
  /* v12.9.207: покупатель платит 5 000, вознаграждение 4 520 — продавцу
     остаётся 480 ₽, а не «ПЦТ»: излишек над предельной ценой забирает
     площадка, но выручка продавца всё равно цена минус плата. */
  assert.strictEqual(eco.seller, 480, 'на руки = цена − вознаграждение: ' + eco.seller);
  assert.ok(eco.seller < 1000 && eco.seller > 0, 'продавец не получает ни ПЦТ, ни цену');
  assert.ok(/ВНИМАНИЕ: цена продажи выше ПЦТ/.test(main), 'текст предупреждения есть в детализации');
  assert.ok(/продавцу остаётся/.test(main), 'предупреждение показывает остаток, а не ПЦТ');
  const norm = econ({ price: 900 }, { ozonLimitPrice: 4000 });
  assert.strictEqual(norm.limitBelowSale, false, 'цена ниже ПЦТ — предупреждения нет');
  console.log('  ПЦТ ниже цены: предупреждение — OK');
}

// 8. Для автозапчастей 47% — максимум широкой категории, не минимум/ставка SKU.
{
  const p = econ({ ozon_category: 'Запчасти для легковых автомобилей' }, { ozonCommissionPct: 14, ozonRateConfirmed: '0', ozonLimitPrice: 4000 });
  assert.strictEqual(p.mp.OZON.commissionCategoryCapPct, 47, 'показываем только верхний ориентир категории автозапчастей');
  assert.strictEqual(p.mp.OZON.commissionFloorPct, null, 'не подменяем точный тариф максимумом категории');
  assert.strictEqual(p.mp.OZON.commissionUnderstated, false, 'не называем ставку 14% заведомо заниженной относительно максимума');
  console.log('  автозапчасти: 47% показано как максимум категории, не ставка SKU — OK');
}

// 9. Без ПЦТ не выдаём legacy-комиссию за проверенный расчёт декабря.
{
  const p = econ({}, { ozonLimitPrice: 0 });
  assert.strictEqual(p.mp.OZON.feeFormulaUnavailable, true, 'без ПЦТ расчёт отмечен как недоступный по декабрьской формуле');
  assert.strictEqual(p.priceInputsIncomplete, true, 'без ПЦТ целевые цены/выгрузка должны быть заблокированы');
  assert.ok(/ПЦТ/.test(p.priceInputsReason), 'показываем конкретную причину блокировки');
  console.log('  ПЦТ: старая формула остаётся только заблокированной оценкой — OK');
}

console.log('OK: аудит-фиксы v12.9.201 подтверждены поведением');
