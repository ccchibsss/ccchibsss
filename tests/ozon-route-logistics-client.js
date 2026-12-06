// Regression: Ozon route logistics since 06.04.2026 is a directional table —
// a rate inside the warehouse cluster and a rate for the farthest direction.
// Asking for a single number forced the seller to guess, and a guessed number
// moves profit by 100–170 ₽ per unit. The weighted route uses the local share.
'use strict';
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const h=fs.readFileSync(__dirname+'/../index.html','utf8');
const a=h.indexOf('    /* v12.9.198: приоритет — тариф SKU, затем взвешенный маршрут');
const b=h.indexOf('    const routeSource =',a);
const end=h.indexOf('\n',h.indexOf("'не задана'));",b))+1;
const src=h.slice(a,end);
const calc=(cfg,p={})=>{
  const num=v=>{const n=parseFloat(v);return isFinite(n)?n:0;};
  const keepZero=(v,d)=>(v===0||v==='0')?0:(v==null||v===''?d:v);
  const round=(v,n)=>Math.round(v*10**n)/10**n;
  const ctx={cfg,p,num,keepZero,round,Math};
  vm.createContext(ctx);
  vm.runInContext(src+';this.manualLogistics=manualLogistics;this.routeWeighted=routeWeighted;this.routeSource=routeSource;',ctx);
  return ctx;
};

console.log('=== маршрут Ozon: взвешивание по доле локальных продаж ===');
const cases=[
  [{ozonRouteLocal:69,ozonRouteFar:234,ozonLocalSharePct:100}, 69,   '100% локально'],
  [{ozonRouteLocal:69,ozonRouteFar:234,ozonLocalSharePct:0},   234,  'всё дальнее'],
  [{ozonRouteLocal:69,ozonRouteFar:234,ozonLocalSharePct:70},  118.5,'70% локально'],
  [{ozonRouteLocal:67,ozonRouteFar:205,ozonLocalSharePct:50},  136,  '50% локально, 1–2 л'],
];
for(const [cfg,exp,label] of cases){
  const c=calc(cfg);
  console.log('  '+label.padEnd(22)+String(c.manualLogistics).padEnd(8)+'ожидалось '+exp+'  '+(Math.abs(c.manualLogistics-exp)<0.01?'OK':'ОШИБКА')+'   ['+c.routeSource+']');
  assert.strictEqual(c.manualLogistics,exp,label);
}

console.log('\n=== приоритет источников ===');
const sku=calc({ozonRouteLocal:69,ozonRouteFar:234,ozonLocalSharePct:70},{ozon_logistics:150});
console.log('  тариф SKU перекрывает таблицу:',sku.manualLogistics,'['+sku.routeSource+']');
assert.strictEqual(sku.manualLogistics,150);

const manual=calc({ozonLogisticsManual:90});
console.log('  одно ручное число (прежнее поведение):',manual.manualLogistics,'['+manual.routeSource+']');
assert.strictEqual(manual.manualLogistics,90);

const none=calc({});
console.log('  ничего не задано:',none.manualLogistics,'['+none.routeSource+']');
assert.strictEqual(none.manualLogistics,0);
assert.strictEqual(none.routeSource,'не задана');

const oneTier=calc({ozonRouteLocal:69});
console.log('  задан только локальный тариф:',oneTier.manualLogistics,'['+oneTier.routeSource+'] → маршрут не считается, нужно два тарифа');
assert.strictEqual(oneTier.manualLogistics,0,'один тариф без второго недостаточен');

console.log('\nOK: маршрут взвешивается, приоритет источников верный');
