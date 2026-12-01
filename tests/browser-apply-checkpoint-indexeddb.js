// Shipped Dexie + fake-indexeddb; no mock of transaction/rollback semantics.
const fs=require('fs'),vm=require('vm'),assert=require('assert'),fidb=require('fake-indexeddb');
const h=fs.readFileSync(__dirname+'/../index.html','utf8');let seq=0,cancel=false,confirm=true;
const c={...fidb,console,setTimeout,clearTimeout,queueMicrotask,AbortController,structuredClone,performance,CustomEvent:class{constructor(type){this.type=type}},location:{protocol:'http:'},navigator:{},S:{_volatileStorage:false},uid:()=>String(++seq),persistNow:async()=>true,UCCancel:{check(){if(cancel)throw Error('cancelled')}},askConfirm:async()=>confirm};c.window=c;c.self=c;vm.createContext(c);
vm.runInContext(h.slice(h.indexOf('const BrowserImportIO = {'),h.indexOf('const BrowserApplyCheckpoint = {')),c);
vm.runInContext([...h.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1],c);
vm.runInContext([...h.matchAll(/<script>([\s\S]*?)<\/script>/g)][3][1],c);
const a=h.indexOf('const BrowserApplyCheckpoint = {'),b=h.indexOf('const BrowserImportSources = {',a);vm.runInContext(h.slice(a,b)+';this.C=BrowserApplyCheckpoint;',c);
vm.runInContext("this.db=new Dexie('checkpoint-test');db.version(6).stores({products:'++id',products_stage:'++id',meta:'key',cats:'++id',rules:'++id',excs:'++id',imports:'++id',hvcOe:'++id,&oeNorm',hvcParts:'++id,&key',hvcCross:'++id,&key',hvcPrices:'++id,&key'});",c);
const schemaStart=h.indexOf('db.version(7).stores('),schemaEnd=h.indexOf('db.version(7).upgrade(() => {});',schemaStart)+'db.version(7).upgrade(() => {});'.length;vm.runInContext(h.slice(schemaStart,schemaEnd),c);
c.StorageCtl={assertCatalogFresh:()=>c.C.assertWriter()};vm.runInContext('Object.assign(StorageCtl,{'+h.slice(h.indexOf('  recordBytes('),h.indexOf('  *productBatches('))+'});',c);const C=c.C,db=c.db;const plain=x=>JSON.parse(JSON.stringify(x));
async function readAll(){const out={};for(const n of C.TABLES)out[n]=plain((await db.table(n).toArray()).filter(r=>n!=='meta'||r.key!=='browserApplyRestoreReceipt'));return out;}
(async()=>{
 await db.open();
 await db.products.bulkAdd(Array.from({length:2503},(_,i)=>({id:i+1,article:String(i).padStart(8,'0'),custom:{value:'text'},oe_numbers:'A / B'})));
 await db.meta.bulkAdd([{key:'catalog',value:{revision:'initial'}},{key:'settings',value:{x:true}}]);
 await db.hvcOe.add({id:70,oeNorm:'OE1',article:'00001'});await db.hvcParts.add({id:4,key:'A|B',name:'part'});
 await db.hvcCross.add({id:9,key:'A|OE1'});await db.hvcPrices.add({id:12,key:'A|B',cost:123});
 await db.products_stage.add({id:3,article:'prior-draft'});await db.imports.add({id:10,name:'old'});await db.cats.add({id:5,name:'category'});
 // Wide catalogue: count-only 1000-row pages would exceed the read budget.
 const wide='Ж'.repeat(20000);
 await db.products.bulkPut(Array.from({length:30},(_,i)=>({id:i+1,article:'W'+i,custom:{wide}})));
 const wideBefore=await readAll();const wideOwner=await C.begin();
 const widePages=await db.applyUndo.where('table').equals('products').sortBy('pos');
 assert(widePages.length>3,'wide rows must split by estimated bytes');
 assert(widePages.every(p=>JSON.stringify(C.pageValues(p)).length*2<=C.PAGE_BYTES),'bounded checkpoint values');
 assert(widePages.some(p=>p.encoding==='gzip-json-v1'),'repetitive wide checkpoint must actually use gzip');
 await db.products.clear();await C.restore(wideOwner);assert.deepEqual(await readAll(),wideBefore);
 // Tagged JSON preserves undefined/non-finite numbers/-0/BigInt instead of
 // disabling compression for the ordinary catalog's optional properties.
 await db.products.clear();await db.products.bulkAdd(Array.from({length:40},(_,i)=>({id:i+1,article:'TAGGED',missing:undefined,nan:NaN,inf:Infinity,ninf:-Infinity,negZero:-0,big:12345678901234567890n})));
 const taggedOwner=await C.begin(),taggedPages=await db.applyUndo.where('table').equals('products').toArray();assert(taggedPages.some(p=>p.encoding==='gzip-json-v2'));
 await db.products.clear();await C.restore(taggedOwner);const tagged=await db.products.get(1);
 assert('missing' in tagged&&tagged.missing===undefined);assert(Number.isNaN(tagged.nan)&&tagged.inf===Infinity&&tagged.ninf===-Infinity&&Object.is(tagged.negZero,-0));assert.equal(tagged.big,12345678901234567890n);
 const collision=C.storedPage('products',0,[{__ucIndexedDbPageType:'undefined'}]);assert(!collision.encoding,'user tag collision must use structured clone');
 // Other structured-clone values must never be coerced by compression.
 await db.products.clear();await db.products.add({id:1,article:'SPECIAL',when:new Date('2026-01-02T03:04:05.000Z'),missing:undefined,nan:NaN,negZero:-0,bytes:new Uint8Array([1,2,255])});
 const specialOwner=await C.begin(),specialPages=await db.applyUndo.where('table').equals('products').toArray();
 assert(specialPages.length&&specialPages.every(p=>!p.encoding&&Array.isArray(p.values)),'unsafe values must retain structured clone');
 await db.products.clear();await C.restore(specialOwner);const special=await db.products.get(1);
 assert(special.when instanceof Date&&special.when.toISOString()==='2026-01-02T03:04:05.000Z');assert('missing' in special&&special.missing===undefined);
 assert(Number.isNaN(special.nan)&&Object.is(special.negZero,-0));assert.deepEqual([...special.bytes],[1,2,255]);
 await db.products.clear();await db.products.bulkPut(Array.from({length:2503},(_,i)=>({id:i+1,article:String(i).padStart(8,'0'),custom:{value:'text'},oe_numbers:'A / B'})));
 const before=await readAll();
 vm.runInContext("if(BrowserImportIO.transient({name:'DatabaseClosedError',message:'AbortError DataError: Failed to read large IndexedDB value'}))throw Error('permanent large-value error retried');",c);
 // A stale baseline must fail BEFORE persist or backup writes and retain the
 // typed conflict (no generic "could not save original state" dead end).
 const freshGuard=c.StorageCtl.assertCatalogFresh,persist=c.persistNow;let saves=0;
 c.persistNow=async()=>{saves++;return true};
 c.StorageCtl.assertCatalogFresh=async()=>{const e=Error('stale revision');e.name='CatalogConflictError';throw e};
 await assert.rejects(()=>C.begin(),e=>e.name==='CatalogConflictError');
 assert.equal(saves,0);assert.equal(C.owner,null);assert(!await db.meta.get(C.KEY));assert.equal(await db.applyUndo.count(),0);assert.deepEqual(await readAll(),before);
 c.StorageCtl.assertCatalogFresh=freshGuard;
 // Another writer may win between preflight and queued save as well.
 c.persistNow=async()=>{c.S._catalogConflict=true;return false};
 await assert.rejects(()=>C.begin(),e=>e.name==='CatalogConflictError');
 assert.equal(C.owner,null);assert.deepEqual(await readAll(),before);c.S._catalogConflict=false;c.persistNow=persist;

 // Reproduce the REPORTED error type by injection, not a real disk fault.
 // A failed second backup page must leave the entire saved catalog intact.
 const backupAdd=db.applyUndo.bulkAdd.bind(db.applyUndo);
 const io=Object.assign(Error('DataError Failed to write blobs (IOError)'),{name:'AbortError'});
 // Fail on the SECOND backup page of products. Pages are byte/BATCH bounded
 // (not a fixed 32-row read window), so the failing position and page size are
 // taken from the real first page instead of being hard-coded.
 let firstPageLen=0,failedPos=0,failedPageRows=0;
 const failingAdd=async rows=>{
   if(rows[0].table==='products'){
     const len=rows[0].count??rows[0].values.length;
     if(!firstPageLen){firstPageLen=len;failedPos=len;}
     else if(rows[0].pos===failedPos){failedPageRows=len;throw io;}
   }
   return backupAdd(rows);
 };
 db.applyUndo.bulkAdd=failingAdd;
 await assert.rejects(()=>C.begin(),e=>(e.cause===io||e.cause?.inner===io)&&e.name==='AbortError'&&e._ucCheckpointBeginFailed&&e._ucCheckpointContext.operation==='write-backup'&&e._ucCheckpointContext.table==='products'&&e._ucCheckpointContext.position===failedPos);
 assert(firstPageLen>0&&failedPageRows>0);
 assert.equal(C.lastFailure.completedRows,failedPos);assert.equal(C.lastFailure.pageRows,failedPageRows);assert(/Failed to write blobs/.test(C.lastFailure.message));
 assert.equal(C.owner,null);assert.equal(await db.applyUndo.count(),0);assert(!await db.meta.get(C.KEY));assert.deepEqual(await readAll(),before);
 db.applyUndo.bulkAdd=backupAdd;
 const failRead=()=>{throw io};db.products.hook('reading',failRead);
 await assert.rejects(()=>C.begin(),e=>e._ucCheckpointContext.operation==='read'&&e._ucCheckpointContext.table==='products'&&e._ucCheckpointContext.position===0);
 db.products.hook('reading').unsubscribe(failRead);assert.deepEqual(await readAll(),before);assert.equal(await db.applyUndo.count(),0);
 const failMarker=(key,obj)=>{if(key===C.KEY)throw io};db.meta.hook('creating',failMarker);
 await assert.rejects(()=>C.begin(),e=>e._ucCheckpointContext.operation==='reserve-marker'&&e._ucCheckpointContext.table==='meta');
 db.meta.hook('creating').unsubscribe(failMarker);assert.deepEqual(await readAll(),before);assert.equal(await db.applyUndo.count(),0);assert(!await db.meta.get(C.KEY));
 let peak=0;const bulk=db.applyUndo.bulkAdd.bind(db.applyUndo);db.applyUndo.bulkAdd=async rows=>{peak=Math.max(peak,rows.length);return bulk(rows)};
 let owner=await C.begin();assert.equal(C.lastFailure,null);assert(peak<=1000);assert(await db.meta.get(C.KEY));assert.equal(C.owner,owner);
 const marker=(await db.meta.get(C.KEY)).value;assert.equal(marker.storage,'pages-v2');assert.equal(marker.pageSize,1000);
 const pages=await db.applyUndo.where('table').equals('products').sortBy('pos');
 // Page boundaries are byte/`BATCH` bounded, not a fixed 32-row read window.
 assert.equal(pages.reduce((n,p)=>n+C.pageValues(p).length,0),2503);
 assert(pages.every(p=>C.pageValues(p).length<=C.BATCH));assert(pages.some(p=>p.encoding==='gzip-json-v1'),'ordinary checkpoint must use gzip');
 // Positions are cumulative offsets of the real page sizes.
 let expectPos=0;for(const page of pages){assert.equal(page.pos,expectPos);expectPos+=C.pageValues(page).length;}
 assert((await db.applyUndo.toArray()).every(p=>C.pageValues(p).length<=1000));
 await assert.rejects(()=>C.begin(),/уже используется/);
 // Guard rejects a second tab's writer and never changes its catalog token.
 C.owner=null;await assert.rejects(()=>C.assertWriter(),/другой вкладке/);C.owner=owner;await C.assertWriter();
 await db.products_stage.clear();await db.products_stage.add({article:'PARTIAL-DRAFT'});await db.products.clear();await db.products.add({id:9999,article:'PARTIAL'});await db.hvcOe.clear();await db.imports.add({name:'partial'});await db.meta.put({key:'settings',value:{bad:true}});
 // A failure during restore aborts the WHOLE restore and preserves checkpoint.
 const damaged=await readAll(),failRestore=()=>{throw Error('restore failure')};db.hvcCross.hook('creating',failRestore);
 await assert.rejects(()=>C.restore(owner),/restore failure/);assert.deepEqual(await readAll(),damaged);assert(await db.meta.get(C.KEY));assert(await db.applyUndo.count());db.hvcCross.hook('creating').unsubscribe(failRestore);
 // The first atomic restore aborts AFTER clearing/writing starts. It must
 // roll back in full before the next attempt reads the same checkpoint.
 let restoreAborts=1,restoreAttempts=0;const atomic=C.restoreAtomic;
 const abortRestore=(key,obj,tx)=>{if(restoreAborts>0){restoreAborts--;tx.abort()}};db.products.hook('creating',abortRestore);
 C.restoreAtomic=async function(owner){restoreAttempts++;if(restoreAttempts===2){assert.deepEqual(await readAll(),damaged);assert(await db.meta.get(C.KEY));}return atomic.call(this,owner)};
 await C.restore(owner);assert.equal(restoreAttempts,2);assert.deepEqual(await readAll(),before);assert.equal(await db.applyUndo.count(),0);assert.equal(C.owner,null);
 db.products.hook('creating').unsubscribe(abortRestore);C.restoreAtomic=atomic;
 // Persistent abort exhausts exactly 3 attempts and preserves BOTH the
 // partial catalog and complete backup. Manual retry can recover later.
 owner=await C.begin();await db.products.clear();await db.products.add({article:'PERSISTENT-PARTIAL'});const failedRestoreState=await readAll();
 restoreAttempts=0;const alwaysAbort=(key,obj,tx)=>tx.abort();db.products.hook('creating',alwaysAbort);
 C.restoreAtomic=async function(owner){restoreAttempts++;return atomic.call(this,owner)};
 await assert.rejects(()=>C.restore(owner),e=>['AbortError','InvalidStateError'].includes(e.name));assert.equal(restoreAttempts,3);assert.deepEqual(await readAll(),failedRestoreState);assert(await db.meta.get(C.KEY));assert(await db.applyUndo.count());assert.equal(C.owner,owner);
 db.products.hook('creating').unsubscribe(alwaysAbort);C.restoreAtomic=atomic;
 await C.restore(owner);assert.deepEqual(await readAll(),before);assert.equal(await db.applyUndo.count(),0);assert.equal(C.owner,null);
 // Successful publication retains new rows and removes backup and marker.
 owner=await C.begin();await db.products.add({article:'COMMITTED'});await C.commit(owner);assert.equal(await db.products.count(),2504);assert(!await db.meta.get(C.KEY));assert.equal(await db.applyUndo.count(),0);
 // Cancellation or quota failure while taking checkpoint never publishes it.
 cancel=true;await assert.rejects(()=>C.begin(),/cancelled/);cancel=false;assert(!await db.meta.get(C.KEY));assert.equal(await db.applyUndo.count(),0);assert.equal(C.owner,null);
 let writes=0;db.applyUndo.bulkAdd=async rows=>{if(++writes===2)throw Error('quota');return bulk(rows)};await assert.rejects(()=>C.begin(),/quota/);db.applyUndo.bulkAdd=bulk;assert(!await db.meta.get(C.KEY));assert.equal(await db.applyUndo.count(),0);
 // Marker removal and backup cleanup also commit atomically.
 owner=await C.begin();const clear=db.applyUndo.clear.bind(db.applyUndo);db.applyUndo.clear=async()=>{throw Error('commit failure')};
 await assert.rejects(()=>C.commit(owner),/commit failure/);assert(await db.meta.get(C.KEY));assert(await db.applyUndo.count());db.applyUndo.clear=clear;await C.restore(owner);
 // Browser restart: restore requires confirmation and must not run if the
 // operation lock is still held in a live tab.
 const committed=await readAll();owner=await C.begin();await db.products.clear();C.owner=null;db.close();await db.open();
 c.navigator.locks={request:async(name,opts,fn)=>fn(null)};await assert.rejects(()=>C.recover(),/другой вкладке/);assert.equal(await db.products.count(),0);
 c.navigator.locks={request:async(name,opts,fn)=>fn({name})};confirm=false;await assert.rejects(()=>C.recover(),/требуется восстановление/);assert(await db.meta.get(C.KEY));
 confirm=true;await C.recover();assert.deepEqual(await readAll(),committed);assert(!await db.meta.get(C.KEY));
 // Execute the actual Import.apply orchestration, injecting an exception
 // immediately after checkpoint creation. Ensure catch restores BEFORE reload
 // and never clears the retry input or allows pagehide to persist dirty RAM.
 const applyStart=h.indexOf('  apply() {',h.indexOf('const Import = {')),applyEnd=h.indexOf('  _relatedRows(',applyStart);
 let reloads=0;c.location.reload=()=>reloads++;c.PyEngine={processingMode:()=> 'browser'};
 c.BrowserImportSources={exclusive:fn=>fn(),active:new Set()};c.Toast={warn(){},err(){}};
 c.withProgress=async(name,msg,fn)=>fn(()=>{});c.storageErrorText=String;
 let queuedFinished=false;const restoreMethod=C.restore;
 C.restore=async owner=>{assert(queuedFinished,'must drain already queued saves before restore');return restoreMethod.call(C,owner)};
 c.injectApplyFailure=()=>{c._persistQueue=new Promise(resolve=>setTimeout(async()=>{await db.products.add({article:'QUEUED-PARTIAL'});queuedFinished=true;resolve()},5));throw Error('injected apply failure')};
 vm.runInContext('this.Import={normalize(){},applyPriceIsCost(){return injectApplyFailure()},'+h.slice(applyStart,applyEnd)+'};',c);
 c.S.pending={artCol:0,body:[['RETRY']]};c.S._bootReady=true;
 const preApply=await readAll();await assert.rejects(()=>c.Import.apply(),/injected apply failure/);
 assert.equal(reloads,1);assert.equal(c.S._bootReady,false);assert.equal(c.S.pending.body.length,1);
 assert.deepEqual(await readAll(),preApply);assert(!await db.meta.get(C.KEY));assert.equal(C.owner,null);C.restore=restoreMethod;
 // Old row-per-record backups remain recoverable after upgrading the app.
 owner=await C.begin();
 await db.transaction('rw',db.applyUndo,db.meta,async()=>{
  const pages=await db.applyUndo.toArray();await db.applyUndo.clear();
  for(const page of pages)await db.applyUndo.bulkAdd(C.pageValues(page).map((value,i)=>({table:page.table,pos:page.pos+i,value})));
  const marker=await db.meta.get(C.KEY);delete marker.value.storage;delete marker.value.pageSize;await db.meta.put(marker);
 });
 await db.products.clear();C.owner=null;db.close();await db.open();await C.restore(owner);assert.deepEqual(await readAll(),preApply);
 // Unknown formats and invalid page sizes cannot silently use legacy replay.
 owner=await C.begin();let invalid=await db.meta.get(C.KEY);invalid.value.storage='future-v99';await db.meta.put(invalid);
 const unknown=await readAll();await assert.rejects(()=>C.restore(owner),/Неизвестный формат/);assert.deepEqual(await readAll(),unknown);
 invalid.value.storage='pages-v1';invalid.value.pageSize=0;await db.meta.put(invalid);await assert.rejects(()=>C.restore(owner),/размер страницы/);
 invalid.value.storage='pages-v2';invalid.value.pageSize=1000;await db.meta.put(invalid);await C.restore(owner);
 // A shortened page has the correct record count, but must still fail closed.
 owner=await C.begin();let page=await db.applyUndo.where('table').equals('products').first();const intact=structuredClone(page),shortened=C.pageValues(page);shortened.pop();
 await db.applyUndo.put({id:page.id,table:page.table,pos:page.pos,values:shortened});
 const damagedPage=await readAll();await assert.rejects(()=>C.restore(owner),/Повреждена/);assert.deepEqual(await readAll(),damagedPage);assert(await db.meta.get(C.KEY));
 await db.applyUndo.put(intact);await C.restore(owner);
 // Malformed gzip is a recovery failure, never an empty/partial restore.
 owner=await C.begin();page=(await db.applyUndo.where('table').equals('products').toArray()).find(p=>p.encoding==='gzip-json-v1');assert(page);
 const intactGzip=structuredClone(page);page.payload=new Uint8Array([1,2,3,4]).buffer;await db.applyUndo.put(page);
 const damagedGzip=await readAll();await assert.rejects(()=>C.restore(owner),/Повреждена/);assert.deepEqual(await readAll(),damagedGzip);assert(await db.meta.get(C.KEY));
 await db.applyUndo.put(intactGzip);await C.restore(owner);
 // A shifted page also preserves record count; exact page positions are required.
 owner=await C.begin();page=await db.applyUndo.where('table').equals('products').first();page.pos=1;await db.applyUndo.put(page);
 const shifted=await readAll();await assert.rejects(()=>C.restore(owner),/Повреждена/);assert.deepEqual(await readAll(),shifted);page.pos=0;await db.applyUndo.put(page);await C.restore(owner);
 // Tampered/incomplete checkpoints fail closed without clearing live data.
 owner=await C.begin();await db.applyUndo.where('table').equals('products').first().then(r=>db.applyUndo.delete(r.id));
 const partial=await readAll();await assert.rejects(()=>C.restore(owner),/Неполная/);assert.deepEqual(await readAll(),partial);assert(await db.meta.get(C.KEY));
 // Simulate a late abort reported after the restore transaction committed.
 await C.commit(owner);owner=await C.begin();
 await db.products.add({article:'PARTIAL-RESTORE'});
 const receiptAtomic=C.restoreAtomic;let receiptCalls=0;
 C.restoreAtomic=async function(o){await receiptAtomic.call(this,o);if(++receiptCalls===1){const e=Error('late abort');e.name='AbortError';throw e;}};
 await C.restore(owner);assert.equal(receiptCalls,2);assert.equal(C.owner,null);
 const receipt=await db.meta.get('browserApplyRestoreReceipt');assert.equal(receipt.value.owner,owner);
 await C.restore(owner); // idempotent receipt; never replay data
 await assert.rejects(()=>C.restore('foreign-owner'),e=>e.name==='CheckpointMissingError');
 await db.meta.put({key:'catalog',value:{revision:'after-restore'}});
 await assert.rejects(()=>C.restore(owner),e=>e.name==='CheckpointMissingError');
 C.restoreAtomic=receiptAtomic;
 // Reset only test bookkeeping before the independent preparation-crash case.
 await db.meta.delete('browserApplyRestoreReceipt');
 // Crash during preparation: source is intact, partial undo must never replay.
 const originalAfter=await readAll();
 await db.meta.put({key:C.KEY,value:{owner:'preparation-crash',preparing:true}});
 await db.applyUndo.add({table:'products',pos:0,values:[{id:99999,article:'PARTIAL'}]});
 C.owner=null;db.close();await db.open();
 await assert.rejects(()=>C.restore('preparation-crash'),/не подготовлена/);
 await C.recover();assert.deepEqual(await readAll(),originalAfter);assert.equal(await db.applyUndo.count(),0);
 // An orphaned backup must not be silently cleared by startup or next Apply.
 await db.applyUndo.add({table:'products',pos:0,values:[{id:123,article:'ORPHAN'}]});
 const orphan=await db.applyUndo.toArray();
 await assert.rejects(()=>C.recover(),e=>e.name==='CheckpointMissingError');
 await assert.rejects(()=>C.begin(),e=>e.cause?.name==='CheckpointMissingError');
 assert.deepEqual(await db.applyUndo.toArray(),orphan);
 await db.delete();
 // Source, SQL isolation and publication/error wiring remain explicit.
 const apply=h.slice(h.indexOf('  apply() {',h.indexOf('const Import = {')),h.indexOf('  _relatedRows(',h.indexOf('const Import = {')));
 assert(apply.includes("if(PyEngine.processingMode()==='browser')checkpoint=await BrowserApplyCheckpoint.begin()"));
 assert(apply.indexOf('await BrowserApplyCheckpoint.commit(checkpoint)')<apply.indexOf('try { body.length = 0; }'));
 assert(apply.includes('S._bootReady=false'));assert(apply.includes('await BrowserApplyCheckpoint.restore(checkpoint)'));
 console.log('OK: browser Apply undo checkpoint: bounded backup, atomic restore+failure rollback, quota/cancel, cross-tab writer guard, crash/reopen confirmation, commit and SQL isolation');
})().catch(e=>{console.error(e);process.exitCode=1});
