// v12.9.206: «Мало памяти … 40%» из журнала 06.12 читается как «памяти ещё полно».
// На деле порог считается в мегабайтах и всегда одинаков: hard = min(0.72·лимит, 820).
// Проверяем, что порог и текст берутся из одного места, и число из сообщения
// сходится с тем порогом, по которому сработала защита.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const html=fs.readFileSync(__dirname+'/../index.html','utf8');
const start=html.indexOf('const MemGuard = {');
const end=html.indexOf('function ensureTariffModelSettings2026()',start);
assert(start>=0&&end>start,'MemGuard найден в сборке');

function make(heap){
  const toasts=[];
  const ctx={console,performance:{memory:heap||undefined},Date,Math,
    fmt:v=>String(Math.round(v*100)/100),
    Toast:{warn:(t,x,go)=>toasts.push({t,x,go})},
    S:{rows:[],settings:{}},FWorker:{release(){}}};
  vm.createContext(ctx);
  vm.runInContext(html.slice(start,end)+'\nthis.MemGuard=MemGuard;',ctx);
  return {MemGuard:ctx.MemGuard,toasts};
}

/* 1. Порог в мегабайтах: на 4-гигабайтном лимите 40% — это 1638 МБ, и порог
      (1640 МБ при лимите 2278) уже пройден. Проценты и мегабайты не спорят. */
const big=make({usedJSHeapSize:900*1048576,jsHeapSizeLimit:2278*1048576});
assert.strictEqual(big.MemGuard.hardMB(2278),820,'hard = min(0.72·лимит, 820)');
assert.strictEqual(big.MemGuard.pressureLevel(),2,'900 МБ при любом лимите — жёсткий уровень');
big.MemGuard.relief(2,'тест');
assert.strictEqual(big.toasts.length,1);
assert(/Занято 900 МБ/.test(big.toasts[0].x),'в сообщении настоящие мегабайты: '+big.toasts[0].x);
assert(/Порог защиты — 820 МБ/.test(big.toasts[0].x),'в сообщении сам порог: '+big.toasts[0].x);
assert(!/40% лимита/.test(big.toasts[0].x.replace(/\d+% лимита вкладки/,'')),'процент без мегабайт больше не единственное объяснение');
assert.strictEqual(big.toasts[0].go,'data','сообщение ведёт в раздел «Данные»');

/* 2. Маленький лимит (1 ГБ): порог пропорционален лимиту, а не константе. */
const small=make({usedJSHeapSize:600*1048576,jsHeapSizeLimit:1024*1048576});
assert.strictEqual(Math.round(small.MemGuard.hardMB(1024)),737);
assert.strictEqual(small.MemGuard.pressureLevel(),1);
small.MemGuard.check('тест');
assert.strictEqual(small.toasts.length,0,'мягкий уровень не показывает панический тост');

/* 3. Без performance.memory (Firefox/Safari) работает оценка по каталогу. */
const est=make(null);
est.MemGuard.softMB=()=>700; est.MemGuard.hardMB=()=>950;
assert.strictEqual(est.MemGuard.pressureLevel(),0,'пустой каталог — давление 0');

/* 4. В сборке нет второго набора порогов: pressureLevel берёт их из softMB/hardMB. */
const body=html.slice(start,end);
assert(!/let soft = Math\.min\(lim \? lim \* 0\.5/.test(body),'пороги не дублируются в pressureLevel');
console.log('OK: «Мало памяти» показывает мегабайты и сам порог, пороги считаются в одном месте');
