// Shipped HVC + Dexie: large registry page migration, exact reload, atomic save.
const fs=require('fs'),vm=require('vm'),assert=require('assert'),fidb=require('fake-indexeddb');
const h=fs.readFileSync(__dirname+'/../index.html','utf8');
const c={...fidb,console,setTimeout,clearTimeout,queueMicrotask,AbortController,structuredClone,performance,CustomEvent:class{},location:{protocol:'http:'},navigator:{},S:{settings:{},_bootReady:true},StorageCtl:{refresh(){},assertCatalogFresh:async()=>{},isQuotaError:()=>false},Toast:{warn(){},err(){}},num:x=>Number(x)||0};c.self=c;c.window=c;vm.createContext(c);
vm.runInContext([...h.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1],c);
vm.runInContext([...h.matchAll(/<script>([\s\S]*?)<\/script>/g)][3][1],c);
vm.runInContext(h.slice(h.indexOf('const BrowserImportIO = {'),h.indexOf('const BrowserApplyCheckpoint = {'))+';this.Codec=BrowserPageCodec;',c);
vm.runInContext(h.slice(h.indexOf('const _normArticleCache ='),h.indexOf('/* Артикул — всегда текст.')),c);
const a=h.indexOf('class BrowserCompactSetRef'),b=h.indexOf('\n};\n/* OzonCat',h.indexOf('const HVC = {',a))+3;vm.runInContext(h.slice(a,b)+';this.H=HVC;',c);
const same=h.indexOf('  same(a, b,');vm.runInContext('Object.assign(StorageCtl,{'+h.slice(same,h.indexOf('  async saveDiffAtomic(',same))+'});this.rehome=function rehome(x){if(x==null||typeof x!=="object")return x;if(Array.isArray(x)){const out=[];for(const v of x)out.push(rehome(v));return out}if(Object.prototype.toString.call(x)==="[object Object]"){const out={};for(const k of Object.keys(x))out[k]=rehome(x[k]);return out}return x};',c);
vm.runInContext('Object.assign(StorageCtl,{'+h.slice(h.indexOf('  recordBytes('),h.indexOf('  async saveChunked('))+'});StorageCtl.newRevision=()=>Date.now().toString(36)+Math.random();',c);
vm.runInContext("this.db=new Dexie('hvc-pages-test');db.version(1).stores({hvcOe:'++id,&oeNorm',hvcParts:'++id,&key',hvcCross:'++id,&key',hvcPrices:'++id,&key',meta:'key',products:'++id',products_stage:'++id',cats:'++id',rules:'++id',excs:'++id',imports:'++id',applyUndo:'++id,table,[table+pos]'});",c);
const H=c.H,db=c.db,Codec=c.Codec,N=20003,tables=['hvcOe','hvcParts','hvcCross','hvcPrices'],names=['oe','parts','cross','prices','byArt','byOe','bySku','ozonApplicability'];
const plain=x=>JSON.parse(JSON.stringify(x)),values=page=>Codec.values(page,'values');
const plainPage=(page,rows)=>({id:page.id,__ucHvcPage:'v1',values:rows});
const state=()=>JSON.stringify(names.map(name=>[name,[...H[name]].map(([k,v])=>[k,Object.prototype.toString.call(v)==='[object Set]'?[...v]:v])]));
(async()=>{
 await db.open();for(const name of [...tables,'meta'])db[name].hook('reading',c.rehome);
 vm.runInContext("HVC.oe.set('OE0',{name:'legacy'});HVC.parts.set('A0|BRAND',{artikul:'A0',brand:'BRAND',name:'legacy'});HVC.cross.set('OE0\\u001fA0|BRAND',{oeNorm:'OE0',artKey:'A0|BRAND'});HVC.prices.set('A0|BRAND',{cost:12.5});",c);
 assert(await H.save());assert(!await db.meta.get('hvcStorage'));await H.load();
 vm.runInContext(`for(let i=1;i<${N};i++){const key='A'+i+'|BRAND',oe='OE'+i;HVC.oe.set(oe,{name:'OE '+i,ozon_conflict:i===1});HVC.parts.set(key,{artikul:'A'+i,brand:'BRAND',name:'Part '+i,custom:{code:'00042'}});HVC.cross.set(oe+'\\u001f'+key,{oeNorm:oe,artKey:key});HVC.prices.set(key,{cost:12.5});}`,c);
 let largest=0;for(const name of tables)db[name].hook('creating',(_id,row)=>{largest=Math.max(largest,row.count??row.values?.length??0)});
 const legacy=await db.hvcOe.toArray();const failMigration=()=>{throw Error('migration quota')};db.hvcPrices.hook('creating',failMigration);
 assert.equal(await H.save(),false);assert.deepEqual(await db.hvcOe.toArray(),legacy);assert(!await db.meta.get('hvcStorage'));db.hvcPrices.hook('creating').unsubscribe(failMigration);
 assert(await H.save());assert.equal(largest,1000);for(const name of tables){const f=(await db.meta.get('hvcStorage')).value[name];assert.equal(await db[name].count(),f.keys.length,name+' physical/manifest pages');const page=await db[name].get(f.keys[f.keys.length-1]);assert.equal(values(page).length,N-(f.keys.length-1)*f.pageSize);assert(page.encoding==='gzip-json-v1')}
 const format=await db.meta.get('hvcStorage');assert(tables.every(name=>format.value[name].count===N));
 assert.equal(await H.load(),N);const before=state();db.close();await db.open();assert.equal(await H.load(),N);assert.equal(state(),before);
 assert.equal(H.parts.get('A20002|BRAND').custom.code,'00042');assert(H.byArt.get('A20002|BRAND').has('OE20002'));assert(H.oe.get('OE1').ozon_conflict);
 let writes=0,writeEvents=[];for(const name of tables)for(const event of ['creating','updating','deleting'])db[name].hook(event,()=>{writes++;writeEvents.push(name+':'+event)});
 assert(await H.save());assert.equal(writes,0,'unchanged pages must not be rewritten');
 H.parts.get('A1234|BRAND').name='changed';assert(await H.save());assert.equal(writes,2,'one changed page is created and old page deleted');
 writes=0;writeEvents=[];for(let i=1000;i<=10000;i+=1000)H.parts.get('A'+i+'|BRAND').name='g';assert(await H.save());
 assert.equal(writes,20,'ten changed pages are created and ten old pages collected');assert.equal(c.S._lastHvcPagedWrite.writeGroups,3,'ten short page writes are grouped 4+4+2');
 assert.equal(writeEvents.filter(e=>e==='hvcParts:creating').length,10);assert(!writeEvents.some(e=>!e.startsWith('hvcParts:')),'unchanged registries stay untouched');
 // Late AbortError AFTER a page commit: repeat only that identical page batch.
 const realHvcTransaction=db.transaction.bind(db),realHvcMetaPut=db.meta.put.bind(db.meta),lateHvcAbort=()=>Object.assign(Error('injected late HVC AbortError'),{name:'AbortError'});
 let hvcPageAttempts=0,failHvcPage=true;
 db.transaction=async function(...args){
  const stores=args.slice(1,-1),pageWrite=args[0]==='rw'&&stores.length===2&&stores[0]?.name==='hvcParts'&&stores[1]===db.meta;
  if(!pageWrite)return realHvcTransaction(...args);hvcPageAttempts++;
  const result=await realHvcTransaction(...args);if(failHvcPage){failHvcPage=false;throw lateHvcAbort();}db.transaction=realHvcTransaction;return result;
 };
 H.parts.get('A1234|BRAND').name='late page commit';assert(await H.save());db.transaction=realHvcTransaction;
 assert.equal(hvcPageAttempts,2);assert.equal(await H.load(),N);assert.equal(H.parts.get('A1234|BRAND').name,'late page commit');
 // Late AbortError AFTER the hvcStorage commit: prove the exact generation and
 // persistent GC job, never replay publication and never delete its new pages.
 let hvcPointerPuts=0,failHvcPublication=true;
 db.meta.put=async record=>{if(record&&record.key==='hvcStorage')hvcPointerPuts++;return realHvcMetaPut(record)};
 db.transaction=async function(...args){
  const publication=args[0]==='rw'&&args.length===3&&args[1]===db.meta;if(!publication)return realHvcTransaction(...args);
  const result=await realHvcTransaction(...args);if(failHvcPublication){failHvcPublication=false;throw lateHvcAbort();}return result;
 };
 H.parts.get('A1234|BRAND').name='late pointer commit';assert(await H.save());db.transaction=realHvcTransaction;db.meta.put=realHvcMetaPut;
 assert.equal(hvcPointerPuts,1,'HVC pointer publication must not be retried');assert.equal(await H.load(),N);assert.equal(H.parts.get('A1234|BRAND').name,'late pointer commit');
 const snapshot=async()=>{const result={};for(const name of [...tables,'meta'])result[name]=structuredClone(await db[name].toArray());return result};
 const stable=await snapshot();
 // A genuine pre-commit pointer abort preserves the complete prior snapshot.
 // Cleanup repeats safely even when its own delete commits before AbortError.
 let abortedHvcPointerPuts=0,hvcCleanupAttempts=0,hvcCleanupActive=false,failHvcCleanup=true;
 db.meta.put=async record=>{
  if(record&&record.key==='hvcStorage'&&abortedHvcPointerPuts===0){abortedHvcPointerPuts++;hvcCleanupActive=true;throw lateHvcAbort();}
  return realHvcMetaPut(record);
 };
 db.transaction=async function(...args){
  const stores=args.slice(1,-1),cleanup=hvcCleanupActive&&args[0]==='rw'&&stores.length===2&&stores[0]?.name==='hvcParts'&&stores[1]===db.meta;
  if(!cleanup)return realHvcTransaction(...args);hvcCleanupAttempts++;
  const result=await realHvcTransaction(...args);if(failHvcCleanup){failHvcCleanup=false;throw lateHvcAbort();}return result;
 };
 H.parts.get('A1234|BRAND').name='must stay unpublished';assert.equal(await H.save(),false);db.transaction=realHvcTransaction;db.meta.put=realHvcMetaPut;
 assert.equal(abortedHvcPointerPuts,1);assert.equal(hvcCleanupAttempts,2);assert.deepEqual(await snapshot(),stable);await H.load();
 format.value=plain(stable.meta.find(r=>r.key==='hvcStorage').value);H.oe.get('OE1').name='uncommitted';H.prices.get('A1|BRAND').cost=99;
 const fail=()=>{throw Error('late page write failure')};db.hvcPrices.hook('creating',fail);assert.equal(await H.save(),false);assert.deepEqual(await snapshot(),stable);db.hvcPrices.hook('creating').unsubscribe(fail);await H.load();
 const loaded=state(),revision=H.ozonRevision,page=await db.hvcPrices.get(stable.meta.find(r=>r.key==='hvcStorage').value.hvcPrices.keys[20]),short=values(page);short.pop();await db.hvcPrices.put(plainPage(page,short));
 assert.equal(await H.load(),0);assert.equal(state(),loaded);assert.equal(H.ozonRevision,revision);assert.equal(await H.save(),false);await db.hvcPrices.put(stable.hvcPrices.find(r=>JSON.stringify(r.id)===JSON.stringify(page.id)));await H.load();
 const duplicate=await db.hvcParts.get(stable.meta.find(r=>r.key==='hvcStorage').value.hvcParts.keys[1]),duplicateValues=values(duplicate);duplicateValues[0].key='A0|BRAND';await db.hvcParts.put(plainPage(duplicate,duplicateValues));assert.equal(await H.load(),0);assert.equal(state(),loaded);await db.hvcParts.put(stable.hvcParts.find(r=>JSON.stringify(r.id)===JSON.stringify(duplicate.id)));await H.load();
 const badGzip=await db.hvcOe.get(stable.meta.find(r=>r.key==='hvcStorage').value.hvcOe.keys[0]),intactGzip=structuredClone(badGzip);badGzip.payload=new Uint8Array([1,2,3]).buffer;await db.hvcOe.put(badGzip);
 assert.equal(await H.load(),0);assert.equal(state(),loaded);await db.hvcOe.put(intactGzip);await H.load();
 await db.meta.delete('hvcStorage');assert.equal(await H.load(),0);assert.equal(state(),loaded);await db.meta.put(format);await H.load();
 const bad=plain(format);bad.value.hvcOe.format='future';await db.meta.put(bad);assert.equal(await H.load(),0);assert.equal(state(),loaded);await db.meta.put(format);await H.load();
 await db.hvcCross.delete(stable.hvcCross[0].id);assert.equal(await H.load(),0);assert.equal(state(),loaded);await db.hvcCross.put(stable.hvcCross[0]);await H.load();
 // Actual Apply undo also restores packed registries AND their format marker.
 const checkpointStart=h.indexOf('const BrowserApplyCheckpoint = {'),checkpointEnd=h.indexOf('/* Temporary target identity indexes:',checkpointStart);
 c.uid=()=> 'packed-undo';c.persistNow=()=>H.save();
 vm.runInContext(h.slice(checkpointStart,checkpointEnd)+';this.C=BrowserApplyCheckpoint;',c);
 const owner=await c.C.begin();H.parts.get('A1234|BRAND').name='rollback this';assert(await H.save());
 await c.C.restore(owner);assert.equal(await H.load(),N);assert.equal(state(),loaded);assert.equal(await db.applyUndo.count(),0);
 // Previously packed registries stay packed after shrinking, including empty.
 for(const name of ['oe','parts','cross','prices'])H[name].clear();vm.runInContext("HVC.oe.set('ONLY',{name:'one'});",c);
 assert(await H.save());assert.equal(await db.hvcOe.count(),1);for(const name of tables.slice(1))assert.equal(await db[name].count(),0);assert.equal(await H.load(),0);assert.equal(H.oe.get('ONLY').name,'one');assert.equal(c.S._hvcLoadError,'');
 // Wide logical rows must shrink packed pageSize and reopen exactly.
 vm.runInContext("for(let i=0;i<30;i++)HVC.oe.set('W'+i,{name:'Ж'.repeat(20000)});",c);
 assert(await H.save());const wideFormat=(await db.meta.get('hvcStorage')).value.hvcOe;
 assert(wideFormat.pageSize<1000);
 for(const row of await db.hvcOe.toArray())assert(JSON.stringify(values(row)).length*2<512*1024);
 db.close();await db.open();await H.load();assert.equal(H.oe.size,31);assert.equal(H.oe.get('W29').name,'Ж'.repeat(20000));
 await db.delete();console.log('OK: HVC pages <=1000, legacy migration, exact reopen, unchanged/one-page delta, late-abort page/pointer recovery, safe cleanup, atomic rollback, corrupt/duplicate/missing pages and metadata fail closed, shrink/empty');
})().catch(e=>{console.error(e);process.exitCode=1});
