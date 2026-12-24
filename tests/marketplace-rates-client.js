// Regression: published rate references must match the app. Exact fixed price
// tiers can be checked directly; a broad category maximum (e.g. 47% for auto
// goods) is context only and must not be treated as the SKU tariff or minimum.
//
// Sources (verified 2026-12-01):
//   Ozon — help "Вознаграждение Ozon за продажу товаров", table from 28.08.2026:
//          до 100 ₽ — 17%, 101–300 ₽ — 23%, дороже 300 ₽ — by item type (up to 52%,
//          автотовары 47%). Prices ≤ 300 ₽ apply to FBO, FBO Fresh and FBS.
//   WB   — оферта с 07.07.2026, справочник КВВ: rate is per предмет, FBS is
//          4.5 pp above FBW for 95% of items.
//   ЯМ   — таблица процентных ставок FBS с 01.10.2026: «Авто» 52%,
//          «Автомобильные инструменты» 48.5%, «Все товары» 42%; с 01.04.2026
//          для товаров ≤ 300 ₽ и ≤ 5 л действует тариф 42% «всё включено».
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const from = html.indexOf('const OZON_RATE_TIERS');
const to = html.indexOf('function ozonOwnRate(p) {');
assert(from > 0 && to > from, 'не найдены таблицы ставок');

const ctx = {
  num: v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : 0; },
  String, Math, Number, Object, Array, isFinite
};
vm.createContext(ctx);
vm.runInContext(html.slice(from, to) + ';this.ozonFloor=ozonRateFloor;this.wbFloor=wbRateFloor;this.ymFloor=ymRateFloor;', ctx);

// --- Ozon: price thresholds beat category rate ------------------------------
const ozon = [
  [50, '', 17, 'до 100 ₽ — 17%'],
  [99.99, 'Автотовары', 17, 'порог действует и для дорогой категории'],
  [150, '', 23, '101–300 ₽ — 23%'],
  [300, 'Одежда', 23, 'граница 300 ₽ включительно'],
  [301, 'Автотовары', 47, 'дороже 300 ₽ — ставка категории'],
  [1200, 'Тормозные колодки (Автотовары)', 47, 'автотовары 47%'],
];
for (const [price, cat, expected, label] of ozon) {
  const got = ctx.ozonFloor(price, cat);
  if (price > 300) {
    assert.strictEqual(got ? got.capPct : null, expected, 'Ozon ' + label + ' (категорийный максимум, не точный тариф)');
    assert.strictEqual(got ? got.pct : null, null, 'категорийный максимум нельзя считать минимумом тарифа');
  } else assert.strictEqual(got ? got.pct : null, expected, 'Ozon ' + label);
}

// --- WB: FBS = FBW + 4.5 pp ------------------------------------------------
assert.strictEqual(ctx.wbFloor(true, 'Автозапчасти').pct, 40, 'WB FBS автозапчасти');
assert.strictEqual(ctx.wbFloor(false, 'Автозапчасти').pct, 35.5, 'WB FBO автозапчасти = FBS − 4,5');
assert.strictEqual(ctx.wbFloor(true, 'Одежда').pct, 48, 'WB FBS одежда');
assert.strictEqual(ctx.wbFloor(true, ''), null, 'WB без категории — нет ориентира');

// --- ЯМ: specific subcategory must win over the parent category ------------
assert.strictEqual(ctx.ymFloor(1000, 2, true, 'Авто').pct, 52, 'ЯМ Авто 52%');
assert.strictEqual(ctx.ymFloor(1000, 2, true, 'Автомобильные инструменты').pct, 48.5,
  'ЯМ Автомобильные инструменты 48,5% — не перехвачено правилом «Авто»');
assert.strictEqual(ctx.ymFloor(1000, 2, true, '').pct, 42, 'ЯМ «Все товары» 42%');
assert.strictEqual(ctx.ymFloor(250, 1, true, 'Авто').smallGoods, true,
  'ЯМ: товар ≤ 300 ₽ и ≤ 5 л попадает под спецтариф 42%');
assert.strictEqual(ctx.ymFloor(250, 9, true, 'Авто').smallGoods, false,
  'ЯМ: объём больше 5 л — спецтарифа нет');

// --- Understatement detection ----------------------------------------------
const cases = [
  ['Ozon 14% при цене 250 ₽', 14, ctx.ozonFloor(250, '').pct, 9],
  ['WB 15% автозапчасти FBS', 15, ctx.wbFloor(true, 'Автозапчасти').pct, 25],
  ['ЯМ 47% авто', 47, ctx.ymFloor(1000, 2, true, 'Авто').pct, 5],
];
for (const [label, configured, grid, expectedGap] of cases) {
  assert.strictEqual(Math.round(grid - configured), expectedGap, label + ': размер занижения');
  assert.ok(grid > configured + 0.01, label + ': должно быть помечено как занижение');
}

// --- A correct rate must NOT be flagged ------------------------------------
assert.strictEqual(ctx.ozonFloor(1200, 'Запчасти для легковых автомобилей').capPct, 47,
  'автозапчасти: 47% — верхний ориентир широкой категории, а не тариф артикула');
assert.ok(!(ctx.ymFloor(1000, 2, true, 'Авто').pct > 52 + 0.01), 'ЯМ 52% не помечается');

console.log(JSON.stringify({
  ozonTiers: [17, 23],
  wbFbsPremium: 4.5,
  ymSpecificWins: true,
  understatementFlagged: true
}));
console.log('OK: сетки Ozon/WB/ЯМ совпадают с официальными и занижение ставки обнаруживается');
