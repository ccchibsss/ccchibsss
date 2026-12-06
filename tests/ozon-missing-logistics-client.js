// Regression: an Ozon SKU without a route logistics figure must NOT show a
// profit. Before v12.9.198 the missing route only produced a quality label, so
// profit was overstated by the whole delivery cost (75–270 ₽ per unit on a
// 300–5000 ₽ item) and the margin was fictitious.
'use strict';
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const h=fs.readFileSync(__dirname+'/../index.html','utf8');

const grab=re=>{const m=h.match(re);assert(m,'нет '+re);return m[0];};
const ctx={skuStatus:()=>'нет логистики'};
vm.createContext(ctx);
vm.runInContext(
  grab(/const ANOMALY_ECON_ZERO_FIELDS = [\s\S]*?;\n/)+
  grab(/function clearMissingLogisticsEconomics\(p\) \{[\s\S]*?\n\}\n/)+
  ';this.clear=clearMissingLogisticsEconomics;this.F=ANOMALY_ECON_ZERO_FIELDS;',ctx);
const p={netProfit:500,margin:38,breakEvenPrice:1200,tgtPrice:1500,price:1290,cost:520,category:'Автотовары',
  mp:{OZON:{netProfit:500}},bestMp:'OZON',tariffQuality:'ставка категории'};
ctx.clear(p);
assert.strictEqual(p.netProfit,0,'прибыль не показывается');
assert.strictEqual(p.margin,0,'маржа не показывается');
assert.strictEqual(p.breakEvenPrice,0,'безубыток не выдумывается');
assert.strictEqual(p.tariffQuality,'нет логистики');
assert(/логистик/i.test(p.recommendation),'в рекомендации сказано про логистику');
assert.strictEqual(p.logisticsMissing,true);
console.log(JSON.stringify({zeroedFields: ctx.F.length, profit: 0, margin: 0}));
console.log('OK: без логистики SKU уходит в карантин вместо фиктивной прибыли');
