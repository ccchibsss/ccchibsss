// Ozon tariff matrix import and exact lookup: no closest-band inference and no
// silent rate selection when rows overlap.
'use strict';
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const html=fs.readFileSync(__dirname+'/../index.html','utf8');
const start=html.indexOf('function parseOzonMatrixCsvText(text)');
const end=html.indexOf('\nfunction calcMarketplacesEconomics',start);
const fileParserStart=html.indexOf('async function parseOzonLogisticsMatrixFile(file)',start);
assert(start>=0&&end>start,'matrix helpers exist');
const src=html.slice(start,end);
const ctx={
  num:v=>{const n=Number(v);return Number.isFinite(n)?n:0;},
  round:(v,n=2)=>Math.round(v*10**n)/10**n,
  Math,Date,String,Array,Error,Number
};
vm.createContext(ctx);vm.runInContext(src+';this.parse=parseOzonMatrixCsvText;this.lookup=findOzonLogisticsMatrixRate;',ctx);
const csv='origin_cluster,destination_cluster,volume_min_l,volume_max_l,price_min_rub,price_max_rub,rate_rub,effective_from,effective_to,source\n"Москва, МО и Дальние регионы","Москва, МО и Дальние регионы",0,1,300,,76,2026-10-30,,Ozon account export\n"Москва, МО и Дальние регионы","Москва, МО и Дальние регионы",1.001,3,300,,84,2026-10-30,,Ozon account export';
const rows=ctx.parse(csv);
assert.strictEqual(rows.length,2);
assert.strictEqual(ctx.lookup(rows,500,0.5,'Москва, МО и Дальние регионы','Москва, МО и Дальние регионы','2026-12-01').rate,76);
assert.strictEqual(ctx.lookup(rows,500,1.5,'Москва, МО и Дальние регионы','Москва, МО и Дальние регионы','2026-12-01').rate,84);
assert.strictEqual(ctx.lookup(rows,500,1.0005,'Москва, МО и Дальние регионы','Москва, МО и Дальние регионы','2026-12-01'),null,'no extrapolation into uncovered gap');
assert.strictEqual(ctx.lookup(rows,200,0.5,'Москва, МО и Дальние регионы','Москва, МО и Дальние регионы','2026-12-01'),null,'price tier mismatch');
assert.strictEqual(ctx.lookup(rows,500,0.5,'Москва, МО и Дальние регионы','Казань','2026-12-01'),null,'route mismatch');
assert.strictEqual(ctx.lookup(rows,500,0.5,'Москва, МО и Дальние регионы','Москва, МО и Дальние регионы','2026-10-01'),null,'not yet effective');
const dup=rows.concat({...rows[0],rate_rub:99});
assert.strictEqual(ctx.lookup(dup,500,0.5,'Москва, МО и Дальние регионы','Москва, МО и Дальние регионы','2026-12-01'),null,'overlap is ambiguous');
assert.throws(()=>ctx.parse('origin_cluster,destination_cluster,rate_rub\na,b,12'),/Нет колонки/);
console.log('Ozon logistics matrix: CSV import, exact route/price/volume/date match, gaps, and ambiguous rows OK');
const parserEnd=html.indexOf('\n/* Route × volume × price Ozon matrix',fileParserStart);
vm.runInContext(html.slice(fileParserStart,parserEnd)+';this.parseFile=parseOzonLogisticsMatrixFile;',ctx);
(async()=>{
  const imported=await ctx.parseFile({name:'ozon.csv',text:async()=>csv});
  assert.strictEqual(imported.length,2,'CSV filename parser must dispatch to CSV reader');
  await assert.rejects(()=>ctx.parseFile({name:'ozon.xlsx',text:async()=>csv}),/Модуль Excel не загружен/);
  console.log('Ozon logistics matrix file dispatch: CSV and XLSX capability checks OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
