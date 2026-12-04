// Safe memory/import improvements: dependency-free focused regressions.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const h=fs.readFileSync(__dirname+'/../index.html','utf8');
const store=new Map();
const localStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
const c={console,localStorage,navigator:{storage:null,deviceMemory:8},performance:{},S:{rows:[],settings:{},_volatileStorage:false},
  nowISO:()=>new Date().toISOString(),storageFreeInfo:async()=>null,
  BrowserProductStore:{pointer:async()=>null},BrowserImportSources:{source:async id=>({storedBytes:1000000,rawBytes:id==='wide'?16000000000:30000000})},setTimeout,clearTimeout};
c.window=c;vm.createContext(c);
const diagStart=h.indexOf('const BrowserDiagnostics = {'),diagEnd=h.indexOf('/* v12.9.23:',diagStart);
vm.runInContext(h.slice(diagStart,diagEnd)+';this.Diagnostics=BrowserDiagnostics;',c);
const estimateStart=h.indexOf('  estimateApplyRam('),preflightEnd=h.indexOf('  isQuotaError(error) {',estimateStart);
vm.runInContext('this.StorageCtl={'+h.slice(estimateStart,preflightEnd)+'};StorageCtl.bytes=n=>String(n);',c);
const telemetryStart=h.indexOf('  async telemetry(stage,options={})'),telemetryEnd=h.indexOf('  /* v12.9.87:',telemetryStart);
vm.runInContext('this.MemGuard={'+h.slice(telemetryStart,telemetryEnd)+'};',c);
const facetsStart=h.indexOf('function catalogFacets('),facetsEnd=h.indexOf('function filterSignature(',facetsStart);
vm.runInContext(h.slice(facetsStart,facetsEnd)+';this.facets=catalogFacets;this.values=catalogValues;',c);
const exclusiveStart=h.indexOf('  async exclusive(task) {',h.indexOf('const BrowserImportSources = {')),exclusiveEnd=h.indexOf('  database() {',exclusiveStart);
vm.runInContext('this.Heavy={busy:false,'+h.slice(exclusiveStart,exclusiveEnd)+'};',c);

(async()=>{
  const narrow=c.StorageCtl.estimateApplyRam({inputRows:1000,sourceRaw:10000});
  const wide=c.StorageCtl.estimateApplyRam({inputRows:1000,sourceRaw:10000000});
  assert(wide.estimatedBytes>narrow.estimatedBytes,'wide source rows must increase RAM estimate');
  assert.strictEqual(narrow.gate,'unavailable');assert.strictEqual(narrow.deviceMemoryGB,8);
  let report=await c.StorageCtl.preflightApply({inputRows:1000});
  assert.strictEqual(report.ram.gate,'unavailable','missing browser heap API is not a universal block/pass measurement');
  c.performance.memory={usedJSHeapSize:1048576,jsHeapSizeLimit:100*1048576};
  await assert.rejects(()=>c.StorageCtl.preflightApply({inputRows:100000}),error=>error.name==='MemoryPreflightError'&&error._ucImportNotStarted);
  c.performance.memory={usedJSHeapSize:1048576,jsHeapSizeLimit:4*1024*1048576};
  report=await c.StorageCtl.preflightApply({inputRows:1000});assert.strictEqual(report.ram.gate,'estimated');assert.strictEqual(report.ram.heapApi,true);
  c.performance.memory={usedJSHeapSize:1048576,jsHeapSizeLimit:2*1024*1048576};
  report=await c.StorageCtl.preflightApply({inputRows:1000000,sourceId:'light'});assert.strictEqual(report.ram.gate,'estimated','calibrated light million-row Apply must not be falsely blocked');
  c.S.rows={length:1000000};report=await c.StorageCtl.preflightApply({inputRows:1000000,sourceId:'light'});assert.strictEqual(report.ram.workingRows,1000000);assert.strictEqual(report.ram.combinedRows,2000000);assert.strictEqual(report.ram.gate,'estimated');c.S.rows=[];
  await assert.rejects(()=>c.StorageCtl.preflightApply({inputRows:1000000,sourceId:'wide'}),error=>error.name==='MemoryPreflightError','wide million-row source must still fail before mutation');
  delete c.performance.memory;

  c.Diagnostics.MAX=3;
  for(let i=0;i<5;i++)c.Diagnostics.record('step-'+i,{rows:i,secret:'not persisted'});
  const entries=c.Diagnostics.read();assert.strictEqual(entries.length,3);assert.strictEqual(entries[2].stage,'step-4');
  assert(!JSON.stringify(entries).includes('not persisted'),'diagnostics must not persist arbitrary details');

  let detailedCalls=0;c.performance.measureUserAgentSpecificMemory=async()=>{detailedCalls++;return {bytes:123456,breakdown:[{bytes:123456,types:['JavaScript']}]};};
  c.S.settings.memoryTelemetry=false;let memory=await c.MemGuard.telemetry('test');assert.strictEqual(memory.detailed,'disabled');assert.strictEqual(detailedCalls,0);
  c.S.settings.memoryTelemetry=true;memory=await c.MemGuard.telemetry('test');assert.strictEqual(memory.detailed,'measured');assert.strictEqual(memory.bytes,123456);assert.strictEqual(detailedCalls,1);
  delete c.performance.measureUserAgentSpecificMemory;memory=await c.MemGuard.telemetry('test');assert.strictEqual(memory.detailed,'unsupported');

  const iterable={*[Symbol.iterator](){yield {category:'B',brand:'Z'};yield {category:'A',brand:'X'};yield {category:'B',brand:'X'};yield {category:'',brand:''};}};
  const facets=c.facets(iterable);assert.deepStrictEqual(Array.from(facets.categories),['A','B']);assert.deepStrictEqual(Array.from(facets.brands),['X','Z']);
  c.S.rows=[{brand:'Z'},{brand:'X'},{brand:'X'},{}];assert.deepStrictEqual(Array.from(c.values('brand')),['X','Z']);

  const acquired=[];c.navigator.locks={request:async(name,options,callback)=>{acquired.push(name);return callback({name});}};
  let ran=0;await c.Heavy.exclusive(()=>{ran++;return 42;});assert.strictEqual(ran,1);assert.deepStrictEqual(acquired,['UC-heavy-operation','UC-import-mode-operation']);
  c.navigator.locks={request:async(name,options,callback)=>name==='UC-heavy-operation'?callback(null):callback({name})};
  await assert.rejects(()=>c.Heavy.exclusive(()=>{ran++;}),error=>error?._ucImportBusy==='heavy'&&/другой вкладке/.test(error.message));assert.strictEqual(ran,1);assert.strictEqual(c.Heavy.busy,false);

  const bootStart=h.indexOf('  async boot() {',h.indexOf('const UI = {')),bootEnd=h.indexOf('  fillFilters() {',bootStart),boot=h.slice(bootStart,bootEnd);
  assert(!boot.includes('HVC.ensureIndex(S.rows)'),'boot must not rebuild the just-loaded HVC graph');
  console.log('OK: conservative RAM preflight, optional memory telemetry, persistent diagnostics, single-heavy-tab lock, single-pass facets and lazy boot index');
})().catch(error=>{console.error(error);process.exitCode=1;});
