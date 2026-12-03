// Large primary products: real Dexie + fake-indexeddb, gzip COW pages and undo.
const fs=require('fs'),vm=require('vm'),assert=require('assert'),fidb=require('fake-indexeddb');
const h=fs.readFileSync(__dirname+'/../index.html','utf8');let seq=0;
const c={...fidb,console,setTimeout,clearTimeout,queueMicrotask,AbortController,structuredClone,performance,
  CustomEvent:class{},location:{protocol:'http:'},navigator:{},uid:()=> 'owner-'+(++seq),
  S:{settings:{},custom:[],tariffs:{},_volatileStorage:false},UCCancel:{check(){}},askConfirm:async()=>true,
  rev:()=>++seq};
c.window=c;c.self=c;vm.createContext(c);
vm.runInContext([...h.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1],c);
vm.runInContext([...h.matchAll(/<script>([\s\S]*?)<\/script>/g)][3][1],c);
vm.runInContext(h.slice(h.indexOf('const BrowserImportIO = {'),h.indexOf('/* Temporary target identity indexes:'))+
  ';this.P=BrowserProductStore;this.C=BrowserApplyCheckpoint;this.IO=BrowserImportIO;',c);
vm.runInContext("this.db=new Dexie('product-pages-test');db.version(1).stores({products:'++id',products_stage:'++id',productPages:'id',meta:'key',cats:'++id',rules:'++id',excs:'++id',imports:'++id',hvcOe:'++id,&oeNorm',hvcParts:'++id,&key',hvcCross:'++id,&key',hvcPrices:'++id,&key',applyUndo:'++id,table,[table+pos]'});",c);
const same=h.indexOf('  same(a, b,'),recordBytes=h.indexOf('  recordBytes(');
vm.runInContext('this.StorageCtl={refresh(){},assertCatalogFresh:async()=>C.assertWriter(),newRevision:()=>"generation-"+rev(),catalogValue:(count,fp)=>({revision:"revision-"+rev(),count,fp}),acceptCatalog(value){S._catalogToken=value.revision},isQuotaError:()=>false};Object.assign(StorageCtl,{'+h.slice(same,h.indexOf('  productIds(',same))+'});Object.assign(StorageCtl,{'+h.slice(recordBytes,h.indexOf('  *productBatches(',recordBytes))+'});',c);
c.catFp=rows=>({count:rows.length,fp:'exact-test-'+rows.length});c.persistNow=async()=>true;
const P=c.P,C=c.C,db=c.db,plain=x=>JSON.parse(JSON.stringify(x));
const slim=vm.runInContext('row=>({...row})',c),ensure=row=>{if(row.id==null)row.id=++seq;return row.id};
const sorted=rows=>rows.slice().sort((a,b)=>a.id-b.id);
async function logical(){return P.toArray();}
(async()=>{
 await db.open();
 vm.runInContext('this.rehome=function rehome(x){if(x==null||typeof x!=="object")return x;if(Array.isArray(x)){const out=[];for(const v of x)out.push(rehome(v));return out}if(Object.prototype.toString.call(x)==="[object Object]"){const out={};for(const k of Object.keys(x))out[k]=rehome(x[k]);return out}return x};',c);
 for(const table of db.tables)table.hook('reading',c.rehome);
 // If Dexie itself already exhausted reopen, open() alone is a no-op. The native
 // health probe must prove the stale connection and replace it BEFORE retrying.
 const staleConnection=db.idbdb;let reconnectAttempts=0;
 assert.equal(await c.IO.run(db,async()=>{
  reconnectAttempts++;if(reconnectAttempts===1){staleConnection.close();throw Object.assign(Error('injected stale native connection'),{name:'InvalidStateError'});}
  assert.notStrictEqual(db.idbdb,staleConnection,'retry must receive a fresh native connection');return 'reconnected';
 }), 'reconnected');assert.equal(reconnectAttempts,2);
 P.BATCH=3;P.PAGE_BYTES=64*1024;
 const rows=c.rehome([7,2,5,1,6,3,4].map(id=>({id,article:'A'+String(id).padStart(4,'0'),brand:'BRAND',cost:id+.25,custom:{code:'000'+id},oe_numbers:'OE'+id})));
 c.S.rows=rows;
 assert(await P.save(rows,slim,ensure));let pointer=await P.pointer();
 assert.equal(pointer.count,7);assert.equal(pointer.keys.length,3);assert.equal(await db.products.count(),0);assert.equal(await db.productPages.count(),3);
 assert(pointer.storedBytes<pointer.rawBytes,'primary products must actually gzip');assert((await db.productPages.toArray()).some(page=>/^gzip-json-v[12]$/.test(page.encoding)));
 assert.deepEqual(await logical(),sorted(rows));assert.deepEqual((await P.bulkGet([6,999,2])).map(row=>row&&row.article),['A0006',undefined,'A0002']);
 const originalKeys=pointer.keys.map(key=>JSON.stringify(key));rows.find(row=>row.id===4).cost=99.5;
 assert(await P.save(rows,slim,ensure));const second=c.S._cacheLastWrite;
 assert.equal(second.newPages,1);assert.equal(second.reusedPages,2);assert.equal(await db.productPages.count(),3);
 assert.equal(JSON.stringify((await P.pointer()).keys.filter((_,i)=>i!==1).map(key=>JSON.stringify(key))),JSON.stringify(originalKeys.filter((_,i)=>i!==1)));
 assert.equal((await P.bulkGet([4]))[0].cost,99.5);
 assert(await P.save(rows,slim,ensure));assert.equal(c.S._cacheLastWrite.newPages,0);assert.equal(c.S._cacheLastWrite.reusedPages,3);
 // A changed-list is only a hint: exact ID/layout verification precedes page reuse.
 rows.find(row=>row.id===5).cost=105.25;let projected=0;
 const countingSlim=row=>{projected++;return slim(row)};
 assert(await P.save(rows,countingSlim,ensure,{changedList:[rows.find(row=>row.id===5)]}));
 assert.equal(c.S._cacheLastWrite.fastPartial,true);assert.equal(c.S._cacheLastWrite.newPages,1);assert.equal(c.S._cacheLastWrite.reusedPages,2);
 assert(projected<=3,'partial COW must not serialize unchanged pages');assert.equal((await P.bulkGet([5]))[0].cost,105.25);
 // Add + delete with the same count must never trust count/changed ratio alone.
 rows.splice(rows.findIndex(row=>row.id===2),1);rows.push({id:8,article:'A0008',brand:'BRAND',cost:8.25,custom:{code:'0008'},oe_numbers:'OE8'});
 assert(await P.save(rows,slim,ensure,{changedList:[rows.find(row=>row.id===8)]}));
 assert.notEqual(c.S._cacheLastWrite.fastPartial,true);assert.deepEqual(await logical(),sorted(rows));
 // A larger changed ratio is still correct; a full list deliberately uses the full writer.
 for(const row of rows.filter(row=>row.id<=6))row.cost+=1;
 const changed=rows.filter(row=>row.id<=6);assert(await P.save(rows,slim,ensure,{changedList:changed}));assert.deepEqual(await logical(),sorted(rows));
 assert(await P.save(rows,slim,ensure,{changedList:rows.slice()}));assert.notEqual(c.S._cacheLastWrite.fastPartial,true);assert.deepEqual(await logical(),sorted(rows));
 // Restore the canonical seven-row fixture for checkpoint tests below.
 rows.splice(0,rows.length,...c.rehome([7,2,5,1,6,3,4].map(id=>({id,article:'A'+String(id).padStart(4,'0'),brand:'BRAND',cost:id+.25,custom:{code:'000'+id},oe_numbers:'OE'+id}))));
 assert(await P.save(rows,slim,ensure));
 // COW checkpoint does not copy logical products; old pages survive until restore/commit.
 const baseline=plain(await logical()),baselinePointer=plain(await db.meta.get(P.KEY)),owner=await C.begin();
 const marker=(await db.meta.get(C.KEY)).value;assert.equal(marker.productMode,'cow-pages-v1');assert.equal(marker.productCount,7);
 assert.equal(await db.applyUndo.where('table').equals('products').count(),0);
 rows.find(row=>row.id===2).article='CHANGED';rows.push({id:8,article:'A0008',brand:'BRAND',cost:8.25,custom:{code:'0008'},oe_numbers:'OE8'});
 assert(await P.save(rows,slim,ensure));assert((await P.pointer()).count===8);assert((await db.productPages.count())>3,'checkpoint must retain old generation');
 await C.restore(owner);assert.deepEqual(await logical(),baseline);assert.deepEqual(await db.meta.get(P.KEY),baselinePointer);assert.equal(await db.productPages.count(),3);assert.equal(C.owner,null);
 rows.splice(rows.findIndex(row=>row.id===8),1);Object.assign(rows.find(row=>row.id===2),baseline.find(row=>row.id===2));
 const commitOwner=await C.begin();rows.find(row=>row.id===6).cost=60.25;assert(await P.save(rows,slim,ensure));
 assert((await db.productPages.count())>3);await C.commit(commitOwner);assert.equal(await db.productPages.count(),3);assert.equal((await P.bulkGet([6]))[0].cost,60.25);
 // A late AbortError can arrive AFTER an otherwise successful commit. Only the
 // identical unpublished page transaction is retried; no logical row is applied twice.
 const realTransaction=db.transaction.bind(db),lateAbort=()=>Object.assign(Error('injected late AbortError'),{name:'AbortError'}),liveConnection=db.idbdb;
 let pageAttempts=0,failPageOnce=true;
 db.transaction=async function(...args){
  const stores=args.slice(1,-1),pageWrite=args[0]==='rw'&&stores.length===2&&stores[0]===db.productPages&&stores[1]===db.meta;
  if(!pageWrite)return realTransaction(...args);pageAttempts++;
  const result=await realTransaction(...args);if(failPageOnce){failPageOnce=false;throw lateAbort();}db.transaction=realTransaction;return result;
 };
 rows.find(row=>row.id===1).cost=101.25;assert(await P.save(rows,slim,ensure));db.transaction=realTransaction;
 assert.equal(pageAttempts,2);assert.strictEqual(db.idbdb,liveConnection,'a late abort on a healthy connection must not close parallel work');assert.equal((await P.bulkGet([1]))[0].cost,101.25);assert.equal((await P.pointer()).count,7);assert.equal(await db.productPages.count(),3);
 // Publication itself is never replayed. If its commit is proved by BOTH exact
 // pointers, recover success and retain every newly referenced page.
 let publicationAttempts=0,failPublicationOnce=true;
 db.transaction=async function(...args){
  const stores=args.slice(1,-1),publication=args[0]==='rw'&&stores.length===4&&stores.includes(db.products)&&stores.includes(db.products_stage)&&stores.includes(db.productPages)&&stores.includes(db.meta);
  if(!publication)return realTransaction(...args);publicationAttempts++;
  const result=await realTransaction(...args);if(failPublicationOnce){failPublicationOnce=false;throw lateAbort();}return result;
 };
 rows.find(row=>row.id===3).cost=103.25;assert(await P.save(rows,slim,ensure));db.transaction=realTransaction;
 assert.equal(publicationAttempts,1,'catalog publication must not be retried after an ambiguous result');
 assert.equal((await P.bulkGet([3]))[0].cost,103.25);assert.equal(await db.productPages.count(),3);assert.equal(await logical().then(x=>x.length),7);
 // A genuine pre-commit publication abort retains the old pointer. Cleanup is an
 // atomic pointer check + delete and is itself safe to repeat after a late error.
 const priorPointer=plain(await db.meta.get(P.KEY)),priorDisk=plain(await logical()),realMetaPut=db.meta.put.bind(db.meta);
 let pointerPuts=0,cleanupAttempts=0,cleanupActive=false,failCleanupOnce=true;
 db.transaction=async function(...args){
  const stores=args.slice(1,-1),cleanup=cleanupActive&&args[0]==='rw'&&stores.length===2&&stores[0]===db.productPages&&stores[1]===db.meta;
  if(!cleanup)return realTransaction(...args);cleanupAttempts++;
  const result=await realTransaction(...args);if(failCleanupOnce){failCleanupOnce=false;throw lateAbort();}return result;
 };
 db.meta.put=async record=>{
  if(record&&record.key===P.KEY&&pointerPuts===0){pointerPuts++;cleanupActive=true;throw lateAbort();}
  return realMetaPut(record);
 };
 rows.find(row=>row.id===5).cost=105.25;
 await assert.rejects(()=>P.save(rows,slim,ensure),error=>error.name==='AbortError');
 db.meta.put=realMetaPut;db.transaction=realTransaction;
 assert.equal(pointerPuts,1,'aborted catalog publication must not be retried');assert.equal(cleanupAttempts,2);
 assert.deepEqual(plain(await db.meta.get(P.KEY)),priorPointer);assert.deepEqual(plain(await logical()),priorDisk);assert.equal(await db.productPages.count(),3);
 // Corruption is never an empty catalog or a partial restore.
 const intact=await db.productPages.get((await P.pointer()).keys[0]);await db.productPages.put({id:intact.id,__ucProductPage:'v1',payload:new Uint8Array([1,2,3]).buffer,encoding:'gzip-json-v1',rawBytes:99,count:3});
 await assert.rejects(()=>logical(),/Повреждена gzip/);assert.equal((await P.pointer()).count,7);await db.productPages.put(intact);assert.equal((await logical()).length,7);
 await db.delete();console.log('OK: primary gzip products, stale-native reconnect, healthy-connection retention, late-abort page/publication recovery, safe cleanup, sorted reads/bulkGet, unchanged-page reuse, COW undo/commit GC, corrupt-page fail closed');
})().catch(e=>{console.error('checkpoint failure context',c.C&&c.C.lastFailure);console.error(e);process.exitCode=1});
