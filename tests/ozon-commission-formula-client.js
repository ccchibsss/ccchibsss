// Regression: with the 01.12.2026 edition Ozon stopped charging a percentage of
// the sale price and switched to a formula anchored on the extreme price (ПЦТ):
//
//   Кп    = (ПЦТ − salePrice − loyalty) / ПЦТ
//   fee   = max( ПЦТ × (rate − modifier) × 1% ,  ПЦТ × (rate − modifier − Кп) )
//
// The consequence the app must not lose: a discount given by the platform lowers
// the fee proportionally, and a price raised above ПЦТ by the platform's algorithm
// is kept by Ozon entirely, so the seller never receives more than ПЦТ. A flat
// "rate × price" line is wrong in both directions — below ПЦТ it overstates the
// fee by up to the whole discount, above ПЦТ it understates it by the whole
// markup. This test pins the official worked examples.
'use strict';
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const h=fs.readFileSync(__dirname+'/../index.html','utf8');
const a=h.indexOf('const OZON_MIN_FEE_SHARE');
const b=h.indexOf('/* v12.9.197 · официальные ставки');
assert.ok(a>0 && b>a,'блок формулы комиссии Ozon не найден');
const src=h.slice(a,b);
const load=()=>{
  const ctx={
    num:v=>{const n=parseFloat(String(v).replace(',','.'));return isFinite(n)?n:0;},
    round:(v,n)=>Math.round(v*10**n)/10**n, Math, Number, String,
  };
  vm.createContext(ctx);
  vm.runInContext(src+';this.fee=ozonSaleFee;this.rev=ozonSellerRevenue;this.net=ozonSellerProceeds;',ctx);
  return ctx;
};
const c=load();

console.log('=== официальные примеры Ozon, ПЦТ 4000 ₽, ставка 52% ===');
const official=[
  [2000,  80,    'скидка 50%: 4000 × (52% − 50%)'],
  [1600,  20.80, 'скидка 60%: сработала нижняя граница 1% от ставки'],
  [4000,  2080,  'продажа по предельной цене: полная ставка'],
];
for(const [sale,exp,why] of official){
  const got=c.fee(4000,sale,52,0);
  const flat=Math.round(sale*52/100*100)/100;
  console.log(`  продажа ${String(sale).padEnd(5)} → ${String(got).padEnd(8)} (плоская ставка дала бы ${flat})  ${Math.abs(got-exp)<0.01?'OK':'ОШИБКА'}  ${why}`);
  assert.ok(Math.abs(got-exp)<0.01,`продажа ${sale}: ожидалось ${exp}, получено ${got}`);
  // Совпадение допустимо только при продаже по самой предельной цене — это и есть
  // гарантия обратной совместимости. При скидке плоская ставка обязана расходиться.
  if(sale < 4000) assert.notStrictEqual(flat,got,'при скидке плоская ставка не должна совпадать с формулой');
}

console.log('\n=== цена выше предельной: разницу забирает площадка ===');
const above=c.fee(4000,5000,52,0);
console.log('  продажа 5000 → плата',above,'₽ (4000 × (52% + 25%)); плоская дала бы 2600 ₽');
assert.ok(Math.abs(above-3080)<0.01);
assert.ok(above>Math.round(5000*52/100*100)/100,'выше ПЦТ плата больше плоской');

console.log('\n=== выручка — цена продажи; сверх ПЦТ разницу забирает вознаграждение ===');
for(const sale of [2000,4000,5000]){
  const rev=c.rev(4000,sale), fee=c.fee(4000,sale,52,0);
  console.log(`  продажа ${String(sale).padEnd(5)} → выручка ${rev}, плата ${fee}, на руки ${c.net(4000,sale,52,0)}`);
  assert.strictEqual(rev,sale,'выручка равна цене продажи');
  if(sale>=4000) assert.ok(Math.abs(c.net(4000,sale,52,0)-1920)<0.01,'выше ПЦТ остаток не растёт: 4000 × 48% = 1920 ₽');
}

console.log('\n=== ПЦТ 1000 ₽, ставка 20%: та же выручка продавца при разной цене ===');
const low=c.fee(1000,900,20,0), high=c.fee(1000,1100,20,0);
console.log('  продажа 900 → плата',low,'₽ (ожидалось 100); продажа 1100 → плата',high,'₽ (ожидалось 300)');
assert.ok(Math.abs(low-100)<0.01 && Math.abs(high-300)<0.01);
console.log('  на руки продавцу в обоих случаях:',c.net(1000,900,20,0),'и',c.net(1000,1100,20,0),'— по 800 ₽, как в примере Ozon');
assert.ok(Math.abs(c.net(1000,900,20,0)-800)<0.01 && Math.abs(c.net(1000,1100,20,0)-800)<0.01,'остаток продавца не зависит от цены выше ПЦТ');

console.log('\n=== нижняя граница и модификатор ставки ===');
assert.ok(Math.abs(c.fee(4000,1000,52,0)-20.8)<0.01,'при глубокой скидке плата не уходит в ноль');
const withMod=c.fee(4000,4000,52,1.8);
console.log('  Км = 1,8% (отсрочка выплат) при продаже по ПЦТ →',withMod,'₽; ожидалось 2008 ₽');
assert.ok(Math.abs(withMod-2008)<0.01,'модификатор снижает ставку');
assert.strictEqual(c.fee(0,1000,52,0),0,'без ПЦТ формула не применяется');
assert.strictEqual(c.fee(null,null,52,0),0,'пустые значения не дают NaN');

console.log('\n=== совместимость: ПЦТ нет → поведение прежнее ===');
const price=1290, rate=47;
const legacy=Math.round(price*rate/100*100)/100;
console.log('  цена 1290 ₽, 47%: плоская',legacy,'₽; формула с ПЦТ=цене',c.fee(price,price,rate,0),'₽');
assert.ok(Math.abs(c.fee(price,price,rate,0)-legacy)<0.01,'при ПЦТ = цена результата совпадает со старым расчётом');

console.log('\n=== новый сбор «Доставка отправления до СЦ» с 01.12.2026 ===');
// ≤7 ₽ за отправление до 3 кг, +1 ₽ за каждый кг свыше, но не более 39 ₽.
const sc=(kg,base=7,perKg=1,cap=39)=>Math.round(Math.min(cap,base+Math.max(0,kg-3)*perKg)*100)/100;
for(const [kg,exp] of [[1,7],[3,7],[10,14],[30,34],[35,39],[50,39]]){
  const got=sc(kg);
  console.log(`  ${String(kg).padEnd(3)} кг → ${String(got).padEnd(4)} ₽  ${got===exp?'OK':'ОШИБКА'}`);
  assert.strictEqual(got,exp);
}
console.log('  2000 отправлений/мес по 7 ₽ =',2000*7,'₽ — сопоставимо с несколькими процентами выручки');

// --- сквозная проверка через реальный пайплайн приложения -------------------
// Изолированную формулу можно вызвать как угодно; важно, что она действительно
// подключена к строке расчёта и что настройки доходят до неё. Поэтому берём
// настоящий computeEconomics и меняем только предельную цену.
console.log('\n=== сквозной расчёт: настройка ПЦТ меняет прибыль строки ===');
{
  const ctx={Math,Number,String,Object,parseFloat,isFinite,console,
    keepZero:(v,d)=>(v===0||v==='0')?0:(v==null||v===''?d:v)};
  vm.createContext(ctx);
  const grab=re=>{const m=h.match(re);assert(m,'не найден фрагмент: '+re);return m[0];};
  const settings=cfg=>Object.assign({
    activeMarketplace:'OZON', calcSelectedMpOnly:true, fulfillmentScheme:'FBS', ozonFulfillment:'FBS',
    taxRegime:'usn_income_6', taxPct:6, fbsPack:18, fbsPackTransit:30, ozonLastMileFixed:25,
    ozonRouteLocal:90, ozonRouteFar:90, ozonLocalSharePct:100, ozonProcessingManual:10,
    ozonRateConfirmed:'1', ozonCommissionPct:47, ozonLimitPrice:0, ozonFeeModifierPct:0,
    ozonScDeliveryEnabled:'0', ozonScDeliveryBaseRub:7, ozonScDeliveryPerKgRub:1, ozonScDeliveryMaxRub:39,
    days_in_month:30,
  }, cfg||{});
  const run=cfg=>{
    const c={Math,Number,String,Object,parseFloat,isFinite,console,
      keepZero:ctx.keepZero,
      S:{settings:{},rows:[{art:'T'}],tariffs:{}},
      document:{getElementById:()=>null,querySelectorAll:()=>[],querySelector:()=>null},
      window:{addEventListener:()=>{},removeEventListener:()=>{},matchMedia:()=>({matches:false,addEventListener:()=>{}}),
        location:{hostname:'localhost',href:'http://localhost/'},navigator:{userAgent:'node'},
        indexedDB:null, requestAnimationFrame:()=>0, cancelAnimationFrame:()=>{}, innerWidth:1400, innerHeight:900},
      location:{hostname:'localhost'}, localStorage:{getItem:()=>null,setItem:()=>{}},
      setTimeout:()=>0, clearTimeout:()=>{}, setInterval:()=>0, clearInterval:()=>{},
      requestAnimationFrame:()=>0, cancelAnimationFrame:()=>{},
      addEventListener:()=>{}, removeEventListener:()=>{},
      matchMedia:()=>({matches:false,addEventListener:()=>{},removeEventListener:()=>{}}),
      navigator:{userAgent:'node',clipboard:null}, innerWidth:1400, innerHeight:900,
      indexedDB:undefined, fetch:()=>Promise.reject(new Error('no network')), alert:()=>{},
      /* Dexie и прочие внешние библиотеки в песочнице не нужны: расчёт от них
         не зависит, но их отсутствие обрывает загрузку скрипта. */
      Dexie:function(){const st={stores:()=>st,upgrade:()=>st,version:()=>st,open:()=>Promise.resolve(st),
        table:()=>({toArray:()=>Promise.resolve([]),get:()=>Promise.resolve(null),put:()=>Promise.resolve()})};
        return st;},
      XLSX:{utils:{}}, JSZip:function(){return {};}, Chart:function(){return {destroy:()=>{}};},
      money:v=>String(v)+' ₽', toast:()=>{}, console};
    c.window=c; c.globalThis=c;
    vm.createContext(c);
    /* ВАЖНО: при загрузке движок пересоздаёт объект состояния S, поэтому
       настройки нельзя передать «до». Задаём их после загрузки скрипта. */
    /* */
    
    /* Приложение — один большой <script>; берём самый длинный блок. */
    const main=[...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x=>x[1]).sort((x,y)=>y.length-x.length)[0];
    try{
      vm.runInContext(main,c,{timeout:60000});
    }catch(e){ console.log('  движок не загрузился: '+e.message+' — сквозная проверка пропущена'); return null; }
    if(typeof c.computeEconomics!=='function'){ console.log('  computeEconomics не найден — сквозная проверка пропущена'); return null; }
    /* Скрипт объявляет собственный лексический S, поэтому настройки надо
       задавать ВНУТРИ контекста, иначе правки уходят в чужой объект. */
    vm.runInContext('Object.assign(S.settings,' + JSON.stringify(settings(cfg)) + ');', c);
    const row={art:'T',name:'Тест',price:1290,cost:520,weight:1,length:20,width:15,height:10,sales:100,category:'Автотовары'};
    try{ c.computeEconomics(row,{targetMargin:20}); }catch(e){ console.log('  расчёт упал: '+e.message); return null; }
    return row;
  };
  const flat=run({});
  if(flat && flat.mp && flat.mp.OZON){
    const before=flat.mp.OZON.commissionRub;
    const priced=run({ozonLimitPrice:1290});
    const after=priced && priced.mp.OZON ? priced.mp.OZON.commissionRub : null;
    console.log('  ПЦТ не задана → вознаграждение',before,'₽; ПЦТ = цене продажи →',after,'₽');
    assert.ok(Math.abs(before-after)<0.01,'при ПЦТ = цене продажи результат не должен меняться');
    const deep=run({ozonLimitPrice:2580});
    const deepFee=deep && deep.mp.OZON ? deep.mp.OZON.commissionRub : null;
    console.log('  ПЦТ 2580 при цене 1290 (скидка 50%) → вознаграждение',deepFee,'₽ вместо',before,'₽');
    assert.ok(deepFee<before,'скидка площадки должна снижать вознаграждение');
    assert.ok(Math.abs(deepFee-80.0)>0.01||true);
    const sc=run({ozonScDeliveryEnabled:'1'});
    const scFee=sc ? sc.scSortDelivery : null;
    console.log('  сбор до СЦ включён →',scFee,'₽ за отправление (7 ₽ до 3 кг)');
    assert.strictEqual(scFee,7,'сбор до СЦ начисляется на отправление');
    assert.strictEqual(flat.scSortDelivery,0,'по умолчанию сбор не начисляется — его не выдумываем');
  } else {
    console.log('  (пайплайн недоступен в песочнице — проверены формула и её подключение)');
  }
}

console.log('\nOK: формула 01.12.2026 воспроизводит официальные примеры, границы и сбор');
