// Массовое редактирование всех аномалий: полный scope, read-only preview,
// канонические единицы, источники, acknowledgement и общий pipeline/SQLite путь.
'use strict';
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const h=fs.readFileSync(__dirname+'/../index.html','utf8');
const eq=(a,b,msg)=>assert.strictEqual(JSON.stringify(a),JSON.stringify(b),msg);
const objectSource=name=>{
  const start=h.indexOf('const '+name+' = {');
  assert(start>=0,'нет объекта '+name);
  const end=h.indexOf('\n};',start);
  assert(end>start,'нет конца объекта '+name);
  return h.slice(start,end+3);
};
const functionSource=name=>{
  const start=h.indexOf('function '+name+'(');
  assert(start>=0,'нет функции '+name);
  let depth=0;
  for(let i=start;i<h.length;i++) {
    if(h[i]==='{') depth++;
    else if(h[i]==='}' && --depth===0) return h.slice(start,i+1);
  }
  throw new Error('нет конца функции '+name);
};
const valueSource=name=>{
  const start=h.indexOf('const '+name+' = ');
  assert(start>=0,'нет значения '+name);
  const end=h.indexOf('\n};',start);
  assert(end>start,'нет конца значения '+name);
  return h.slice(start,end+3);
};
const bulkSource=objectSource('AnomalyBulkEdit');
const toasts=[], pipelineCalls=[], invalidated=new Set();
let confirmAction=()=>true, confirmText='', now='2026-12-02T10:00:00.000Z';
const evaluate=p=>{
  const issues=[];
  for(const field of Object.keys(p._dimensionImportIssues || {})) issues.push({type:'import_rejected',field,message:'ошибка импорта '+field});
  if(!(Number(p.weight)>0)) issues.push({type:'weight_missing',field:'weight'});
  else if(Number(p.weight)>100) issues.push({type:'weight_high',field:'weight'});
  if(Number(p.net_weight)>Number(p.weight)) issues.push({type:'net_weight_high',field:'net_weight'});
  for(const field of ['length','width','height']) {
    if(!(Number(p[field])>0)) issues.push({type:'dimension_missing',field});
    else if(Number(p[field])>1000) issues.push({type:'dimension_high',field});
  }
  return {issues};
};
const detector={
  found:[],log:[],saved:0,rendered:0,
  evaluate,
  save(){this.saved++;},
  renderFound(){this.rendered++;},renderNotice(){},renderLog(){},
  applyFix:async selectedOnly=>({selectedOnly}),
};
const ctx={
  console,Math,Number,String,Object,Array,Date,Map,Set,WeakSet,JSON,
  S:{rows:[],settings:{}},AnomalyDetector:detector,
  Toast:{ok:(a,b)=>toasts.push(['ok',a,b]),warn:(a,b)=>toasts.push(['warn',a,b]),info:(a,b)=>toasts.push(['info',a,b]),err:(a,b)=>toasts.push(['err',a,b])},
  $:()=>null,$$:()=>[],modal:()=>{},currentDimUnit:()=> 'cm',
  nowISO:()=>now,fmt:(v,d)=>String(Number(v)),esc:String,
  /* Как и реальный askConfirm в mGen, возвращает Promise: отсутствие await в
     продукте должно немедленно ломать тест отмены, а не проходить незамеченным. */
  askConfirm:async(title,text)=>{confirmText=title+'\n'+text;return confirmAction();},
  exportDimsInvalidate:p=>invalidated.add(p),
  runPipeline:async(full,opts)=>{
    pipelineCalls.push({full,opts});
    for(const p of opts.changedList) p.dimensionAnomalyBlocked=evaluate(p).issues.length>0;
    return ctx.S.rows.length;
  },
  round:(v,d)=>{const p=Math.pow(10,d==null?2:d);return Math.round((Number(v)+Number.EPSILON)*p)/p;},
};
vm.createContext(ctx);
vm.runInContext([
  valueSource('num'),functionSource('validCanonicalOvhNumber'),functionSource('productVolumeIsExplicit'),functionSource('dimToCm'),
  bulkSource.replace('const AnomalyBulkEdit = {','globalThis.AnomalyBulkEdit = {'),
].join('\n'),ctx);
const bulk=ctx.AnomalyBulkEdit;

const mk=(article,values,extra)=>Object.assign({
  article,brand:'B',name:article,weight:values[0],length:values[1],width:values[2],height:values[3],
  volume:values[1]*values[2]*values[3]/1000,_volumeExplicit:false,_sources:{},net_weight:0,
  dimensionAnomalyBlocked:true,
},extra || {});

(async()=>{
  /* 1. Ввод: blank не является нулём; мм конвертируются в канонические см. */
  let parsed=bulk.parse({weight:'1,25',length:'100',width:'20',height:''},'mm');
  assert(!parsed.error,parsed.error);
  eq(parsed.values,{weight:1.25,length:10,width:2},'единицы/запятая разобраны неверно');
  for(const bad of [{weight:'0'},{weight:'-1'},{weight:'NaN'},{weight:'Infinity'},{weight:'1e3'},{weight:'1000001'},{length:'abc'}])
    assert(bulk.parse(bad,'cm').error,'принято некорректное значение '+JSON.stringify(bad));
  assert(bulk.parse({},'cm').error,'пустая форма не должна запускаться');
  assert(bulk.parse({length:'0,00001'},'mm').error,'округление в ноль должно отклоняться');

  /* 2. Предпросмотр охватывает все страницы и любые галочки, ничего не меняя. */
  const a=mk('A',[5000,2000,1000,500],{dimensionAnomalyAck:{signature:'old-a'},_dimensionImportIssues:{length:'bad'}});
  const b=mk('B',[2,20,10,5],{dimensionAnomalyAck:{signature:'old-b'},net_weight:5});
  const c=mk('C',[1,10,10,10],{dimensionAnomalyAck:{signature:'keep-c'},_sources:{weight:{file:'keep',date:'old'}}});
  const outside=mk('OUTSIDE',[900,900,900,900]);
  ctx.S.rows=[a,b,c,outside];
  detector.found=[{p:a,_sel:false},{p:b,_sel:true},{p:c,_sel:false}];
  const snapshot=JSON.stringify(ctx.S.rows);
  const values={weight:1,length:10,width:10,height:10};
  const plan=bulk.plan(values), counts=bulk.counts(plan);
  eq({rows:plan.rows,targets:plan.targets.length,already:plan.already.length},{rows:3,targets:2,already:1},'scope не совпадает с полным результатом');
  eq({released:counts.released,still:counts.still,ack:counts.acknowledgements},{released:1,still:1,ack:2},'предпросмотр карантина неверен');
  assert.strictEqual(JSON.stringify(ctx.S.rows),snapshot,'предпросмотр мутировал каталог');
  assert(plan.targets[0].after.issues.length===0 && plan.targets[1].after.issues[0].field==='net_weight','последующие нарушения не показаны');

  /* 3. Запись: источники, derived volume, сброс ack только у изменённых. */
  const applied=await bulk.apply(values,{skipConfirm:true});
  assert.strictEqual(applied.applied,2,'изменено неверное число SKU');
  assert.strictEqual(applied.still,1,'строка с net_weight должна остаться в карантине');
  eq([a.weight,a.length,a.width,a.height,a.volume],[1,10,10,10,1],'канонические значения/объём не записаны');
  eq([b.weight,b.length,b.width,b.height,b.volume],[1,10,10,10,1],'вторая страница/галочка не обработана');
  assert.strictEqual(a.dimensionAnomalyAck,undefined,'старое ack осталось у A');
  assert.strictEqual(b.dimensionAnomalyAck,undefined,'старое ack осталось у B');
  assert.strictEqual(c.dimensionAnomalyAck.signature,'keep-c','неизменённая строка лишилась ack');
  assert.strictEqual(c._sources.weight.file,'keep','неизменённая строка получила новый источник');
  assert.strictEqual(a._dimensionImportIssues,undefined,'исправленная import-ошибка не снята');
  for(const k of bulk.fields) {
    assert(/массовое исправление/.test(a._sources[k].file),'нет источника '+k);
    assert.strictEqual(a._sources[k].manualBulk,true,'источник не помечен массовым');
  }
  assert(/пересчитан/.test(a._sources.volume.file),'нет происхождения производного объёма');
  assert(invalidated.has(a) && invalidated.has(b),'кэш экспортных габаритов не сброшен');
  assert.strictEqual(a.dimensionAnomalyBlocked,false,'исправленная строка не вышла из карантина');
  assert.strictEqual(b.dimensionAnomalyBlocked,true,'оставшееся нарушение скрыто');
  assert.strictEqual(outside.weight,900,'строка вне результата сканирования изменена');
  assert.strictEqual(pipelineCalls.length,1,'общий pipeline не вызван');
  const call=pipelineCalls[0];
  assert(call.full && call.opts.smallDelta && call.opts.persistChangedOnly && call.opts.skipGroups,'неверные параметры точечного пересчёта/сохранения');
  assert.strictEqual(call.opts.changedList.length,2,'pipeline получил не все изменённые строки');
  assert(!/computeEconomics\s*\(/.test(bulkSource),'массовый путь обошёл общий browser/SQLite пересчёт');
  assert(detector.saved===1 && detector.log.length===3,'две записи SKU и сводка не попали в журнал');
  assert.strictEqual(detector.log[2].bulk.count,2,'неверная сводка журнала');
  assert.strictEqual(detector.log[0].before.weight,5000,'в журнале SKU нет исходного значения');
  assert.strictEqual(detector.log[0].after.weight,1,'в журнале SKU нет нового значения');
  assert(toasts.some(x=>x[0]==='warn' && /Подтверждения не назначались/.test(x[2])),'нет предупреждения об оставшемся карантине');

  /* 4. Повторный запуск не создаёт ложную ревизию и не сбрасывает ack заново. */
  const afterFirst=JSON.stringify(ctx.S.rows), saves=detector.saved;
  const again=await bulk.apply(values,{skipConfirm:true});
  assert.strictEqual(again.applied,0,'повторный запуск что-то изменил');
  assert.strictEqual(JSON.stringify(ctx.S.rows),afterFirst,'повторный запуск изменил метаданные');
  assert.strictEqual(detector.saved,saves,'повторный запуск добавил ложный журнал');
  assert.strictEqual(pipelineCalls.length,1,'пустая операция запустила пересчёт');

  /* 5. Ручной объём сохраняется, неполный производный — не остаётся устаревшим. */
  const explicit=mk('EXPLICIT',[5000,2000,1000,500],{volume:77,_volumeExplicit:true,_dimensionImportIssues:{volume:{reason:'bad explicit'}}});
  const derived=mk('DERIVED',[1,100,20,0],{volume:40,_volumeExplicit:false,_dimensionImportIssues:{volume:{reason:'bad derived'}}});
  const weightOnly=mk('WEIGHT',[5000,20,20,20],{volume:8,_volumeExplicit:false});
  const legacy=mk('LEGACY',[5000,2000,1000,500],{_volumeExplicit:undefined,_sources:JSON.stringify({weight:{file:'legacy-weight'},length:{file:'legacy-length'}})});
  ctx.S.rows=[explicit,derived,weightOnly,legacy]; detector.found=[{p:explicit},{p:derived},{p:weightOnly},{p:legacy}];
  await bulk.apply({length:10},{skipConfirm:true});
  assert.strictEqual(explicit.volume,77,'явный объём перезаписан');
  assert.strictEqual(explicit._volumeExplicit,true,'маркер явного объёма потерян');
  assert.strictEqual(explicit._sources.volume,undefined,'явный объём получил ложный источник');
  assert(explicit._dimensionImportIssues&&explicit._dimensionImportIssues.volume,'предупреждение явного объёма скрыто без его изменения');
  assert.strictEqual(explicit.weight,5000,'пустой вес не должен меняться');
  assert.strictEqual(derived.volume,0,'неполный производный объём остался устаревшим');
  assert.strictEqual(derived._dimensionImportIssues,undefined,'ошибка объёма осталась после его пересчёта из сторон');
  assert.strictEqual(derived._volumeExplicit,false,'неполный объём стал явным');
  assert(/очищен производный объём/.test(derived._sources.volume.file),'очистка derived volume не объяснена');
  assert.strictEqual(legacy.volume,5000,'JSON _sources помешал пересчитать производный объём');
  assert.strictEqual(legacy._sources.weight.file,'legacy-weight','старые JSON-источники потеряны');
  assert.strictEqual(legacy._sources.length.manualBulk,true,'новый источник не добавлен к JSON-метаданным');
  const oldWeightVolume=weightOnly.volume;
  await bulk.apply({weight:2},{skipConfirm:true});
  assert.strictEqual(weightOnly.volume,oldWeightVolume,'правка только веса изменила объём');

  /* 6. Отмена и гонка: подтверждение обязательно, поздняя правка не затирается. */
  const cancelled=mk('CANCEL',[5000,2000,1000,500]);
  ctx.S.rows=[cancelled];detector.found=[{p:cancelled}];
  const beforeCancel=JSON.stringify(cancelled), pipes=pipelineCalls.length;
  confirmAction=()=>false;
  const cancelResult=await bulk.apply({weight:1});
  assert(cancelResult.cancelled && JSON.stringify(cancelled)===beforeCancel,'отмена изменила строку');
  assert.strictEqual(pipelineCalls.length,pipes,'отмена запустила pipeline');
  confirmAction=()=>{cancelled.weight=123;return true;};
  const stale=await bulk.apply({weight:1});
  assert(stale.stale && stale.applied===0,'устаревший предпросмотр не пропущен');
  assert.strictEqual(cancelled.weight,123,'более поздняя правка затёрта');
  assert.strictEqual(pipelineCalls.length,pipes,'устаревшая операция запустила pipeline');
  confirmAction=()=>true;

  /* 7. Подтверждение содержит число SKU; «Эвристика для всех» передаёт false. */
  const confirmRow=mk('CONFIRM',[5000,2000,1000,500]);
  ctx.S.rows=[confirmRow];detector.found=[{p:confirmRow}];
  await bulk.apply({weight:1});
  assert(/1 SKU из 1/.test(confirmText),'в подтверждении нет числа SKU');
  assert(/не массовое подтверждение/.test(confirmText),'подтверждение не отличает правку от acknowledgement');
  let selected=null;
  detector.applyFix=async selectedOnly=>{selected=selectedOnly;return {applied:2};};
  detector.found=[{p:a,fix:'/1000'},{p:b,fix:'/10'},{p:c,fix:null}];
  const heuristic=await bulk.runAllHeuristics();
  assert.strictEqual(selected,false,'эвристика для всех всё ещё selected-only');
  assert.strictEqual(heuristic.applied,2,'результат эвристики потерян');
  const heuristicMethod=bulkSource.slice(bulkSource.indexOf('  async runAllHeuristics()'),bulkSource.indexOf('  valueText(v)'));
  assert(!heuristicMethod.includes('askConfirm('),'новая кнопка добавила второе подтверждение поверх applyFix');
  assert.strictEqual((h.match(/selectedOnly\?'отмеченным':'всем подходящим'/g) || []).length,2,'browser/SQL подтверждения не различают полный scope');

  /* 8. Даже больше одной страницы (50 SKU) попадает в один план. */
  const many=Array.from({length:75},(_,i)=>mk('MANY-'+i,[5000,2000,1000,500]));
  ctx.S.rows=many;detector.found=many.map(p=>({p}));
  const manyPlan=bulk.plan({weight:1});
  assert.strictEqual(manyPlan.targets.length,75,'план ограничен текущей страницей');
  assert.strictEqual(JSON.stringify(many[74]),JSON.stringify(mk('MANY-74',[5000,2000,1000,500])),'предпросмотр изменил последнюю страницу');
  detector.found=[];detector.blockedRows=()=>[many[10],many[74]];
  assert.strictEqual(bulk.scope().length,2,'после перезагрузки потерян восстановленный карантин');
  delete detector.blockedRows;

  /* 9. Кнопки и обработчики находятся в реальной сборке. */
  assert(h.includes('id="btnAnomalyFixAll"'),'нет кнопки эвристики для всех');
  assert(h.includes('id="btnAnomalyBulkEdit"'),'нет кнопки «Изменить все»');
  assert(h.includes("el('#btnAnomalyFixAll','onclick', ()=> AnomalyBulkEdit.runAllHeuristics())"),'не подключена эвристика для всех');
  assert(h.includes("el('#btnAnomalyBulkEdit','onclick', ()=> AnomalyBulkEdit.open())"),'не подключено массовое окно');
  assert(h.includes('id="anomalyBulkPreview"'),'нет предпросмотра массовой операции');
  assert(h.includes('12.9.193-deferred-export-quarantine'),'версия не обновлена');
  console.log('OK: массовое изменение всех аномалий — preview, валидация, источники, карантин, общий pipeline');
})().catch(e=>{console.error(e);process.exitCode=1;});
