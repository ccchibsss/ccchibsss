'use strict';
const fs=require('fs');const {createBrowserApp}=require('./browser-app-reference');
const {ctx,vm,setupCase}=createBrowserApp();
const cases=JSON.parse(fs.readFileSync(0,'utf8'));
const out=cases.map(c=>{
  const p=c.row,settings=c.settings||{};
  if(typeof p.dimension_context==='string'){try{const d=JSON.parse(p.dimension_context);if(d.blocked)p.dimensionAnomalyBlocked=true;}catch{}}
  else if(p.dimension_context&&p.dimension_context.blocked)p.dimensionAnomalyBlocked=true;
  setupCase(p,settings);
  const result=vm.runInContext('computeEconomics(this.__caseProduct)',ctx);
  const snapshot=vm.runInContext('PyEngine._settingsSnapshot()',ctx);
  const mp=String(snapshot.mp_scope||'OZON').toUpperCase();
  const eco=(result.mp||{})[mp]||{};
  return {settings:snapshot,row:p,metrics:{profit:result.netProfit,total:result.costPerUnit,margin:result.margin,roi:result.roi,
    break_even:result.breakEvenPrice,target:result.tgtPrice,commission:result.commission,tax:result.tax,returns:result.returns,
    revenue:result.revenue,cogs:result.cogs,volume:result.volume,mp:eco}};
});
process.stdout.write(JSON.stringify(out));
