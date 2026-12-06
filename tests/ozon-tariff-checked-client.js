// v12.9.207: тарифы сверены — напоминание «проверьте тарифы с 01.12.2026»
// больше не выводится; и три ошибки расчёта, найденные при повторной сверке
// правил Ozon.
'use strict';
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const h = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const main = [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]).sort((a, b) => b.length - a.length)[0];

/* ---------- 1. Напоминание выключено, и выключено в одном месте ---------- */
assert(!/id="ozonTariffReminder"/.test(h), 'плашки «проверьте тарифы» в разметке больше нет');
assert(!/id="ozonTariffReminderDismiss"/.test(h), 'кнопки «Скрыть до перезагрузки» больше нет');
assert(/function ozonTariffReminderDue\(\) \{ return false; \}/.test(main),
  'решение выключено в одной функции, а не разбросано по вызовам');
assert(!/Toast\.warn\('Проверьте тарифы Ozon'/.test(main), 'календарный тост не вернулся');
assert(!/guard\.shown=true/.test(main) && !/OzonDeadlineGuard[\s\S]{0,400}Toast\.warn/.test(main),
  'сторож не показывает тостов');

/* ---------- 2. Настоящий расчёт: контекст как в приложении ---------- */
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
function econ(row, settings) {
  vm.runInContext(`(${JSON.stringify(['ozonLimitPrice','ozonFeeModifierPct','ozonShipDiscountPp','ozonCommissionPct','ozonRateConfirmed','taxRegime'])}).forEach(k => { delete S.settings[k]; });`, ctx);
  vm.runInContext(`Object.assign(S.settings, ${JSON.stringify({ ...BASE, ...(settings || {}) })});`, ctx);
  ctx.__row = Object.assign({ article: 'A', brand: 'B', price: 2000, cost: 1000, weight: 2,
    length: 20, width: 15, height: 10, sales: 100 }, row || {});
  vm.runInContext('S.rows=[this.__row]; computeEconomics(S.rows[0]);', ctx);
  return ctx.__row;
}

/* Официальные примеры Ozon: ПЦТ 4000 ₽, ставка 52 %. */
const official = [
  [2000, 80],      // скидка 50 %: 4000 × (52 % − 50 %)
  [1600, 20.8],    // скидка 60 %: нижняя граница 1 % от ставки
  [4000, 2080],
];
for (const [price, want] of official) {
  const p = econ({ price }, { ozonLimitPrice: 4000 });
  assert.strictEqual(p.commission, want, `ПЦТ 4000, цена ${price}: плата ${want} ₽, получено ${p.commission}`);
}

/* 3. Скидка за отгрузку — Км в формуле ПЦТ, а не второй вычет из ставки. */
{
  const withPct = econ({ price: 2000 }, { ozonLimitPrice: 4000, ozonShipDiscountPp: 5 });
  assert.strictEqual(withPct.commission, 80,
    'при заданной ПЦТ скидка за отгрузку не вычитает ставку второй раз: ' + withPct.commission);
  const flat = econ({ price: 2000 }, { ozonShipDiscountPp: 5 });
  assert.strictEqual(flat.commission, 940, 'без ПЦТ скидка по-прежнему уменьшает плоскую ставку: ' + flat.commission);
}

/* 4. Цена выше ПЦТ: на руки — цена минус плата, а не цена и не ПЦТ. */
{
  const p = econ({ price: 5000, cost: 1000 }, { ozonLimitPrice: 4000 });
  assert.strictEqual(p.limitBelowSale, true);
  const eco = vm.runInContext(`(function(){const e=calcMarketplacesEconomics(S.rows[0],{},{}).ozonEco;
    return {seller:e.sellerProceedsRub, fee:e.commissionRub};})()`, ctx);
  assert.strictEqual(eco.fee, 3080, 'плата по формуле: 4000 × (52 % − (−25 %)) = 3080');
  assert.strictEqual(eco.seller, 1920, 'продавцу остаётся 5000 − 3080 = 1920: ' + eco.seller);
  assert.strictEqual(eco.seller, 5000 - eco.fee, 'инвариант «на руки = цена − плата»');
}

console.log('OK: напоминание о тарифах снято, формула сходится с примерами Ozon');

/* 5. Сбор «до СЦ»: отсутствие флага — выключен, явное «да» — включён. */
{
  for (const settings of [{}, { ozonScDeliveryEnabled: '0' }, { ozonScDeliveryEnabled: null }]) {
    const p = econ({ weight: 10 }, settings);
    assert.strictEqual(p.scSortDelivery, 0, 'сбор выключен: ' + JSON.stringify(settings) + ' → ' + p.scSortDelivery);
  }
  const on = econ({ weight: 10 }, { ozonScDeliveryEnabled: '1' });
  assert.strictEqual(on.scSortDelivery, 14, '10 кг: 7 ₽ за первые 3 кг + 7 × 1 ₽ = 14 ₽, получено ' + on.scSortDelivery);
  const heavy = econ({ weight: 60 }, { ozonScDeliveryEnabled: '1' });
  assert.strictEqual(heavy.scSortDelivery, 39, 'потолок 39 ₽ за отправление: ' + heavy.scSortDelivery);
}
console.log('OK: сбор до СЦ включается только по явному «учитывать», потолок 39 ₽');

/* 6. ПЦТ зафиксировала доход: рост цены не даёт прибыли, и приложение
   говорит об этом словами, а не «цена не найдена». */
{
  const p = econ({ price: 2000, cost: 1000 }, { ozonLimitPrice: 2400 });
  assert.strictEqual(p.tgtPriceUnavailable, true, 'цель по марже недостижима при зафиксированной ПЦТ');
  assert(/при заданной ПЦТ 2\s400\s₽ рост цены не увеличивает доход/.test(p.recommendation),
    'рекомендация называет причину: ' + p.recommendation);
  assert(/Увеличьте ПЦТ/.test(p.recommendation), 'и предлагает, что делать');
  /* Доход продавца (цена минус вознаграждение) при неизменной ПЦТ постоянен,
     а прибыль от роста цены даже падает: налог и эквайринг считаются от цены. */
  const lo = econ({ price: 2400, cost: 1000 }, { ozonLimitPrice: 2400 });
  const hi = econ({ price: 5000, cost: 1000 }, { ozonLimitPrice: 2400 });
  assert.ok(hi.netProfit < lo.netProfit,
    'наценка сверх ПЦТ делает прибыль меньше, а не больше: ' + lo.netProfit + ' → ' + hi.netProfit);
}
console.log('OK: при заданной ПЦТ приложение объясняет, что рост цены не помогает');
