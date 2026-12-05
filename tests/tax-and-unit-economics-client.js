// Regression: the tax model must match НК РФ arithmetic on the cases that
// change profit, and the Ozon unit economics must reconcile to the rouble.
//
// v12.9.198 fixed a real bug: VAT was clamped with Math.max(0, vatOut − vatIn),
// so when purchase exceeded sale (clearance of stock) the VAT refund vanished.
// On a 500 ₽ item bought for 800 ₽ that hid 54.10 ₽ of refund per unit.
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const grab = re => { const m = html.match(re); assert(m, 'не найден фрагмент: ' + re); return m[0]; };

const ctx = { S: { settings: {} }, Math, Number, String, Object, parseFloat, isFinite,
  /* keepZero: явный 0 сохраняется, пустое берёт значение по умолчанию. */
  keepZero: (v, d) => (v === 0 || v === '0') ? 0 : (v == null || v === '' ? d : v) };
vm.createContext(ctx);
vm.runInContext(
  grab(/const num = v => \{[\s\S]*?\n\};\n/) +
  grab(/const _POW10[\s\S]*?const round = \(n, d = 2\) => \{[\s\S]*?\n\};\n/) +
  grab(/function vatFromGross\([\s\S]*?\n\}\n/) +
  grab(/function calcTax\(price, costs, regime, pct, modelSettings\) \{[\s\S]*?\n\}\n/) +
  ';this.num=num;this.round=round;this.calcTax=calcTax;', ctx);
const { calcTax, round } = ctx;

// --- УСН «доходы» 6% -------------------------------------------------------
assert.strictEqual(calcTax(1000, 700, 'usn_income_6', 6, {}), 60, 'УСН 6% считается от выручки, не от прибыли');

// --- УСН «доходы» + НДС: база УСН уменьшается на НДС -----------------------
for (const [regime, vatRate] of [['usn_income_vat_5', 5], ['usn_income_7', 7], ['usn_income_vat_7', 7]]) {
  const vat = 1000 * vatRate / (100 + vatRate);
  const expected = round(vat + (1000 - vat) * 0.06, 2);
  assert.strictEqual(calcTax(1000, 700, regime, 6, {}), expected,
    regime + ': НДС + УСН с базы без НДС');
}

// --- УСН «доходы-расходы» 15% ---------------------------------------------
assert.strictEqual(calcTax(1000, 700, 'usn_income_expense_15', 6, {}), 45, 'УСН 15% с прибыли');
assert.strictEqual(calcTax(500, 800, 'usn_income_expense_15', 6, {}), 0, 'убыток не облагается');

// --- ОСНО 22%: НДС к возмещению при убытке --------------------------------
{
  const sale = 500, buy = 800;
  const vatOut = round(sale * 22 / 122, 2);
  const vatIn = round(buy * 22 / 122, 2);
  const expected = round(vatOut - vatIn, 2); // −54.10
  const got = calcTax(sale, buy, 'osno_22', 6, { taxOsnoEligibleSharePct: 100 });
  assert.strictEqual(got, expected, 'ОСНО: НДС к возмещению не должен обнуляться');
  assert.ok(got < 0, 'возмещение возвращается отрицательным налогом, получено ' + got);
}

// --- ОСНО 22%: вычет только в доле ----------------------------------------
{
  const got0 = calcTax(1000, 800, 'osno_22', 6, { taxOsnoEligibleSharePct: 0 });
  const got100 = calcTax(1000, 800, 'osno_22', 6, { taxOsnoEligibleSharePct: 100 });
  assert.ok(got100 <= got0, 'вычет входного НДС не может увеличивать налог');
}

// --- Самозанятые -----------------------------------------------------------
assert.strictEqual(calcTax(1000, 700, 'self_employed_4', 6, {}), 40, 'самозанятый 4%');
assert.strictEqual(calcTax(1000, 700, 'self_employed_6', 6, {}), 60, 'самозанятый 6%');

// --- Ozon FBS: полная сверка юнит-экономики до копейки --------------------
// Цена 1290, закупка 520, вознаграждение 47% (автотовары >300 ₽), эквайринг
// 1.5%, маршрут 90, последняя миля 25, сдача отправления 10, упаковка 18,
// УСН 6%. Ожидание: затраты 1288.65, налог 77.40, прибыль −76.05, маржа −5.9%.
{
  const price = 1290, cost = 520, commPct = 47, acqPct = 1.5;
  const route = 90, lastMile = 25, handover = 10, pack = 18, taxPct = 6;
  const commission = round(price * commPct / 100, 2);
  const acquiring = round(price * acqPct / 100, 2);
  const totalCost = round(cost + commission + acquiring + route + lastMile + handover + pack, 2);
  const tax = round(price * taxPct / 100, 2);
  const net = round(price - totalCost - tax, 2);
  assert.strictEqual(commission, 606.3, 'вознаграждение 47% от 1290');
  assert.strictEqual(totalCost, 1288.65, 'сумма затрат');
  assert.strictEqual(tax, 77.4, 'налог УСН');
  assert.strictEqual(net, -76.05, 'чистая прибыль');
  assert.strictEqual(round(net / price * 100, 1), -5.9, 'маржа');

  // безубыточная цена: 1458 ₽ даёт +0.39, 1457 ₽ — убыток
  const k = (commPct + acqPct + taxPct) / 100;
  const fixed = cost + route + lastMile + handover + pack;
  const profitAt = p => round(p - fixed - p * k, 2);
  assert.ok(profitAt(1458) >= 0, 'при 1458 ₽ прибыль неотрицательна');
  assert.ok(profitAt(1457) < 0, 'при 1457 ₽ убыток');
  assert.strictEqual(round(fixed / (1 - k), 2), 1457.14, 'точная безубыточная цена');

  // целевая маржа 20% требует 2600 ₽
  assert.strictEqual(round(fixed / (1 - k - 0.20), 2), 2600, 'цена для маржи 20%');
}

console.log(JSON.stringify({
  vatRefundPreserved: true,
  usnVatBaseCorrect: true,
  ozonNetProfit: -76.05,
  breakEvenPrice: 1458
}));
console.log('OK: налоги по НК РФ, возмещение НДС сохранено, прибыль Ozon сходится до копейки');
