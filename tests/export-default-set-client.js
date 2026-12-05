// Regression: the default export set used to be "all 214 columns". On a real
// catalogue that meant ~100 columns that are empty for every SKU (OE lists before
// enrichment, Честный знак codes before marking, columns of marketplaces that are
// switched off) plus structural duplicates — «Артикул / Ориг.артикул /
// Артикул (норм.)» are always the same string, «ЧП Ozon» equals «ЧП на 1 ед.» when
// Ozon is the active marketplace, and so on.
//
// The fix must not break the live Excel formulas: a column that a formula refers
// to cannot disappear, otherwise the sheet silently loses the calculation while
// still showing its cached value. This test locks both halves of that rule.
'use strict';
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const h=fs.readFileSync(__dirname+'/../index.html','utf8');
const main=[...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x=>x[1]).sort((a,b)=>b.length-a.length)[0];

const keepZero=(v,d)=>(v===0||v==='0')?0:(v==null||v===''?d:v);
const dex={stores:()=>dex,upgrade:()=>dex,version:()=>dex,open:()=>Promise.resolve(dex),table:()=>({toArray:()=>Promise.resolve([])})};
const c={Math,Number,String,Object,Array,JSON,Date,parseFloat,parseInt,isFinite,keepZero,console,
  S:{settings:{},rows:[],tariffs:{},eprof:[]},
  document:{getElementById:()=>null,querySelectorAll:()=>[],querySelector:()=>null,addEventListener:()=>{},
    createElement:()=>({style:{},appendChild:()=>{},setAttribute:()=>{}})},
  window:{addEventListener:()=>{},removeEventListener:()=>{},matchMedia:()=>({matches:false,addEventListener:()=>{}})},
  localStorage:{getItem:()=>null,setItem:()=>{}},setTimeout:()=>0,clearTimeout:()=>{},setInterval:()=>0,clearInterval:()=>{},
  requestAnimationFrame:()=>0,cancelAnimationFrame:()=>{},addEventListener:()=>{},
  matchMedia:()=>({matches:false,addEventListener:()=>{}}),
  navigator:{userAgent:'node'},fetch:()=>Promise.reject(new Error('no network')),Dexie:function(){return dex;},
  XLSX:{utils:{}},JSZip:function(){return{};},Chart:function(){return{destroy:()=>{}};},money:String,toast:()=>{}};
c.window=c;c.globalThis=c;
vm.createContext(c);
vm.runInContext(main,c,{timeout:60000});

// Каталог как у владельца: цена = себестоимость, нет OE-списков, нет кодов ЧЗ,
// у части товаров нет габаритов.
vm.runInContext(`Object.assign(S.settings,{activeMarketplace:'OZON',calcSelectedMpOnly:true,
  fulfillmentScheme:'FBS',ozonFulfillment:'FBS',taxRegime:'usn_income_6',taxPct:6,fbsPack:18,
  fbsPackTransit:30,ozonLastMileFixed:25,ozonRouteLocal:90,ozonRouteFar:90,ozonLocalSharePct:100,
  ozonProcessingManual:10,ozonRateConfirmed:'1',ozonCommissionPct:47});`,c);
const rows=[];
for(let i=0;i<30;i++) rows.push({art:'A'+i,article:'A'+i,brand:'B',name:'Товар '+i,
  price:400+i*100,cost:400+i*100,weight:(i%4)?1:0,length:(i%4)?20:0,width:(i%4)?15:0,
  height:(i%4)?10:0,sales:(i%3)*5,category:'Автотовары',stock:i});
vm.runInContext('S.rows='+JSON.stringify(rows)+';',c);
vm.runInContext('S.rows.forEach(r=>{try{computeEconomics(r,{targetMargin:20});}catch(e){}});',c);

const cat=vm.runInContext('exportCatalog()',c);
const defOzon=vm.runInContext('exportDefaultKeys(S.rows,new Set(["OZON"]))',c);
const defAll=vm.runInContext('exportDefaultKeys(S.rows,new Set(["WB","OZON","YM","MM","AVITO"]))',c);

console.log('=== стартовый набор выгрузки ===');
console.log('  каталог:',cat.length,'колонок');
console.log('  по умолчанию (только Ozon):',defOzon.size);
console.log('  по умолчанию (все площадки):',defAll.size);

assert.ok(defOzon.size < cat.length*0.75,
  'набор должен быть заметно меньше каталога, получено '+defOzon.size+' из '+cat.length);
assert.ok(defAll.size < cat.length,
  'даже «все площадки» не должны включать дубли и пустые колонки');
assert.ok(defAll.size > defOzon.size,'сравнение площадок добавляет колонки, а не убирает');

console.log('\n=== обязательные колонки на месте ===');
for(const k of ['article','brand','name','price','cost','stock','ozon_category','ozon_type',
  'commission','netProfit','margin','roi','breakEvenPrice','tgtPrice','limitPrice','scSortDelivery']){
  assert.ok(defOzon.has(k), 'в наборе по умолчанию нет колонки ' + k);
}
console.log('  идентификация, цены, расчёт и поля загрузки Ozon — все включены');

console.log('\n=== дубли выключены, но доступны ===');
for(const k of ['article_norm','ozonLiters','ozonScheme','commissionFlat','profitOzon','lastMileP']){
  assert.ok(!defOzon.has(k), 'дубль ' + k + ' не должен попадать в набор по умолчанию');
  const col=cat.find(x=>x.k===k);
  assert.ok(col, 'колонка ' + k + ' пропала из каталога — её могли использовать профили');
  assert.ok(vm.runInContext('exportColumnOptIn',c)(col), k + ' должна быть помечена optIn');
}
console.log('  article_norm, ozonLiters, ozonScheme, commissionFlat, profitOzon, lastMileP — выключены, в каталоге остались');

console.log('\n=== чужие маркетплейсы не попадают в набор ===');
const marketOf=vm.runInContext('exportMarketplaceOf',c);
const foreign=cat.filter(x=>{const mp=marketOf(x); return mp&&mp!=='OZON'&&defOzon.has(x.k);});
assert.strictEqual(foreign.length,0,'в наборе Ozon оказались колонки: '+foreign.map(x=>x.k).join(', '));
assert.ok(defAll.size>defOzon.size,'колонки других площадок появляются вместе с ними');
console.log('  в наборе Ozon нет колонок WB/ЯМ/ММ/Авито');

console.log('\n=== живые формулы не сломаны ===');
// Как в реальном экспорте: ref содержит только выбранные колонки, __ymAbsent
// отбрасывает поля ЯМ, которых в выгрузке другой площадки быть не должно.
const YM_ONLY=vm.runInContext('YM_ONLY_EXPORT_FIELDS',c);
let checked=0, broken=[];
for(const col of cat){
  if(!defOzon.has(col.k)||typeof col.xl!=='function') continue;
  const ref={}; defOzon.forEach(k=>{ref[k]='H'+k;});
  ref.__ymAbsent=k=>YM_ONLY.has(k)&&!Object.prototype.hasOwnProperty.call(ref,k);
  const proxy=new Proxy(ref,{get(t,k){if(typeof k==='symbol')return undefined;
    if(!Object.prototype.hasOwnProperty.call(t,k))throw new Error('нет '+String(k));return t[k];},
    has(t,k){return Object.prototype.hasOwnProperty.call(t,k);}});
  checked++;
  try{ col.xl(2,proxy); }catch(e){ broken.push(col.k+': '+e.message); }
}
console.log('  формул в наборе:',checked,'· сломанных:',broken.length);
assert.strictEqual(broken.length,0,'формулы без своих колонок: '+broken.join('; '));

console.log('\n=== зависимости формул определяются ===');
const deps=vm.runInContext('exportFormulaDeps()',c);
assert.ok(deps.size>20,'зависимостей найдено подозрительно мало: '+deps.size);
/* margin и roi — конечные величины, на них никто не ссылается, поэтому в
   зависимостях их быть не должно; а вот netProfit и служебные ключи обязаны. */
for(const k of ['netProfit','cogs','minStock','effPrice','specialFee']) assert.ok(deps.has(k), 'не найдена зависимость ' + k);
assert.ok(!deps.has('__ymAbsent'), 'служебный ключ __ymAbsent — не колонка и не должен попадать в зависимости');
for(const k of ['margin','roi']) assert.ok(!deps.has(k), 'конечная величина ' + k + ' не может быть зависимостью');
assert.ok(deps.has('specialFee'),'netProfit ссылается на specialFee — зависимость обязана находиться');
console.log('  найдено',deps.size,'зависимостей, включая функции (__ymAbsent)');

console.log('\n=== пустая колонка не «оживает» сама ===');
const blank=vm.runInContext('exportColumnBlankEverywhere',c);
const oenums=cat.find(x=>x.k==='oe_numbers');
assert.ok(blank(oenums,vm.runInContext('S.rows',c)),'OE-номера пусты у всех — колонка должна считаться пустой');
assert.ok(!defOzon.has('oe_numbers'),'пустая колонка не должна попадать в набор по умолчанию');
// но появляется, если данные есть
const withOe=rows.map((r,i)=>i?r:{...r,oe_numbers:'12345'});
vm.runInContext('S.rows='+JSON.stringify(withOe)+';',c);
const cat2=vm.runInContext('exportCatalog()',c);
assert.ok(!blank(cat2.find(x=>x.k==='oe_numbers'),vm.runInContext('S.rows',c)),
  'как только OE появились, колонка перестаёт считаться пустой');
vm.runInContext('S.rows='+JSON.stringify(rows)+';',c);
console.log('  OE-номера появятся в наборе, как только их заполнят');

console.log('\nOK: набор по умолчанию — нужное для выбранной площадки, дубли за галочкой, формулы целы');
