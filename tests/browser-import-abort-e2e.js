// Real Chromium: transient read abort, atomic rollback retry, manual recovery,
// and late post-commit errors during actual paged Apply persistence.
const fs=require('fs'),http=require('http'),assert=require('assert');
const {chromium:pw}=require('playwright-core'),chromium=require('@sparticuz/chromium');
(async()=>{
 const html=fs.readFileSync(__dirname+'/../index.html'),server=http.createServer((q,r)=>{r.setHeader('Content-Type','text/html;charset=utf-8');r.end(html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await pw.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||await chromium.executablePath(),args:chromium.args,headless:true});
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await page.goto('http://127.0.0.1:'+server.address().port+'/#export');
  const ready=()=>page.waitForFunction(()=>S._bootReady||S._bootError,null,{timeout:60000});await ready();
  await page.evaluate(async()=>{
   S.rows=[];S.settings.autoStdDims=false;S.settings.autoOeAnomalyOnImport=false;S.settings.enrichRelatedOnImport=false;
   await Import.read(new File(['Артикул;Бренд;Себестоимость\nA1;B;10\nA2;B;20\n'],'price.csv',{type:'text/csv'}));
   S.pending.map=S.pending.headers.map((src,i)=>({src,field:['article','brand','cost'][i],target:src,enabled:true,type:i===2?'num':'text'}));Import.normalize();Import.render();document.querySelector('#impKey').value='article+brand';await Import.apply();
  });
  async function prepare(cost,mode){await page.evaluate(async({cost,mode})=>{
   let text='Артикул;Бренд;Себестоимость\n';for(let i=0;i<5001;i++)text+='A'+(i%2+1)+';B;'+cost+'\n';
   await Import.read(new File([text],'update.csv',{type:'text/csv'}));
   S.pending.map=S.pending.headers.map((src,i)=>({src,field:['article','brand','cost'][i],target:src,enabled:true,type:i===2?'num':'text'}));Import.normalize();Import.render();document.querySelector('#impKey').value='article+brand';
   window.probe={reads:0,restores:0};sessionStorage.setItem('abortProbe','{}');
   const B=BrowserImportSources,read=B.readConflicts;
   B.readConflicts=async function(...args){
    probe.reads++;sessionStorage.setItem('abortProbe',JSON.stringify(probe));
    if(mode==='key-repair'){
     if(probe.reads===2){const table=this.database().keyPages,page=await table.where('run').equals(args[0]).first(),records=this.validateKeyPage(page).records;delete records[0].conflict;await table.put({run:page.run,first:page.first,records});this.invalidateKeyIndex(args[0]);}
     return read.apply(this,args);
    }
    if(mode!=='late-catalog-publish'&&probe.reads>=2&&(mode!=='transient'||probe.reads===2)){
     const d=this.database();return d.transaction('r',d.keyPages,tx=>d.keyPages.limit(1).toArray().then(()=>{tx.abort();throw Object.assign(Error('injected read abort'),{name:'AbortError'})}));
    }
    return read.apply(this,args);
   };
   if(mode==='late-catalog-publish'){
    // Two logical rows are enough: lowering the threshold exercises the shipped
    // gzip COW writer without making this fault-injection test a memory benchmark.
    BrowserProductStore.THRESHOLD=1;S.cats=[{id:91,name:'late-category'}];S.rules=[{id:92,name:'late-rule'}];S.excs=[{id:93,name:'late-exclusion'}];
    Object.assign(probe,{pageAttempts:0,pageRecovered:false,rawInvalidated:false,publicationAttempts:0,auxAttempts:0,hvcAtomicAttempts:0,failPage:true,failPublication:true,failAux:true,failHvc:true});
    const native=db.transaction.bind(db),abort=label=>Object.assign(Error('injected late '+label),{name:'AbortError'});
    db.transaction=async function(...args){
     const stores=args.slice(1,-1),names=stores.map(table=>table&&table.name),owner=BrowserApplyCheckpoint.owner;
     const pageWrite=args[0]==='rw'&&owner&&names.length===2&&names[0]==='productPages'&&names[1]==='meta'&&!probe.pageRecovered;
     if(pageWrite){
      probe.pageAttempts++;
      // Close ONLY the native connection while Dexie still considers it open.
      // transaction.create() must take Dexie's InvalidStateError reopen path.
      if(probe.failPage&&!probe.rawInvalidated){db.idbdb.close();probe.rawInvalidated=true;}
      const result=await native(...args);if(probe.failPage){probe.failPage=false;throw abort('product page abort');}probe.pageRecovered=true;return result;
     }
     const publication=args[0]==='rw'&&owner&&names.length===4&&['products','products_stage','productPages','meta'].every(name=>names.includes(name));
     if(publication){
      probe.publicationAttempts++;const result=await native(...args);if(probe.failPublication){probe.failPublication=false;throw abort('catalog publication abort');}return result;
     }
     const aux=args[0]==='rw'&&owner&&names.length===4&&['cats','rules','excs','meta'].every(name=>names.includes(name));
     if(aux){
      probe.auxAttempts++;const result=await native(...args);if(probe.failAux){probe.failAux=false;throw abort('aux abort');}return result;
     }
     const hvc=args[0]==='rw'&&owner&&names.length===5&&['hvcOe','hvcParts','hvcCross','hvcPrices','meta'].every(name=>names.includes(name));
     if(hvc){
      probe.hvcAtomicAttempts++;const result=await native(...args);if(probe.failHvc){probe.failHvc=false;throw abort('HVC atomic abort');}return result;
     }
     return native(...args);
    };
   }
   if(mode==='late-restore'){
    const atomic=BrowserApplyCheckpoint.restoreAtomic;
    BrowserApplyCheckpoint.restoreAtomic=async function(owner){await atomic.call(this,owner);probe.restores++;sessionStorage.setItem('abortProbe',JSON.stringify(probe));if(probe.restores===1)throw Object.assign(Error('late restore abort'),{name:'AbortError'});};
   }else if(!['transient','key-repair','late-catalog-publish'].includes(mode)){
    window.abortRestoreHook=(key,obj,tx)=>{if(mode==='manual'||probe.restores===0){probe.restores++;sessionStorage.setItem('abortProbe',JSON.stringify(probe));tx.abort()}};
    db.products.hook('creating',abortRestoreHook);
   }
  },{cost,mode});}
  // One abort after the first 4000 rows: retry only read; Apply succeeds.
  await prepare(77,'transient');await page.click('#impApply');
  await page.waitForFunction(()=>!document.querySelector('#impApply').disabled&&!document.querySelector('#mImport').classList.contains('on'),null,{timeout:60000});
  assert(await page.evaluate(async()=>probe.reads===3&&S.rows.every(p=>p.cost===77)&&!await db.meta.get(BrowserApplyCheckpoint.KEY)));
  // Reset functions by reload, keeping the real persisted catalog/source DB.
  await page.reload();await ready();
  // Persistent read abort exhausts 3 attempts; first restore aborts after
  // clears begin, second atomic restore succeeds and reloads the app.
  await prepare(88,'rollback');const nav=page.waitForEvent('load');await page.click('#impApply');await nav;await ready();
  assert(await page.evaluate(async()=>{const p=JSON.parse(sessionStorage.getItem('abortProbe'));return p.reads===4&&p.restores===1&&S.rows.every(r=>r.cost===77)&&!await db.meta.get(BrowserApplyCheckpoint.KEY)}));
  // Both reading and all automatic restore attempts abort. Keep backup and
  // block saves, then let the user retry restoration without clearing IDB.
  await prepare(99,'manual');await page.click('#impApply');await page.waitForSelector('#impRestoreActions:not([hidden])',{timeout:60000});
  assert(await page.evaluate(async()=>!S._bootReady&&!!S._bootError&&!!await db.meta.get(BrowserApplyCheckpoint.KEY)&&await db.applyUndo.count()>0&&S.pending.body.length===5001&&await persistNow()===false));
  await page.evaluate(()=>db.products.hook('creating').unsubscribe(abortRestoreHook));
  const restored=page.waitForEvent('load');await page.click('#impRestoreRetry');await restored;await ready();
  assert(await page.evaluate(async()=>S.rows.every(r=>r.cost===77)&&!await db.meta.get(BrowserApplyCheckpoint.KEY)&&await db.applyUndo.count()===0));
  // Malformed source index after one batch is repaired without replaying Apply.
  await prepare(101,'key-repair');await page.click('#impApply');
  await page.waitForFunction(()=>!document.querySelector('#impApply').disabled&&!document.querySelector('#mImport').classList.contains('on'),null,{timeout:60000});
  assert(await page.evaluate(()=>S.rows.every(r=>r.cost===101)&&probe.reads===3));
  await page.reload();await ready();
  // A late abort after COMMITTED rollback is recovered via its durable receipt.
  await prepare(102,'late-restore');const receiptNav=page.waitForEvent('load');await page.click('#impApply');await receiptNav;await ready();
  assert(await page.evaluate(async()=>{const p=JSON.parse(sessionStorage.getItem('abortProbe'));return p.restores===2&&S.rows.every(r=>r.cost===101)&&!await db.meta.get(BrowserApplyCheckpoint.KEY)&&!!await db.meta.get('browserApplyRestoreReceipt');}));
  // Actual Import.apply + gzip COW: every late error below is thrown only AFTER
  // its real Chromium transaction committed. Reload proves the recovered state.
  await prepare(103,'late-catalog-publish');await page.click('#impApply');
  await page.waitForFunction(()=>!document.querySelector('#impApply').disabled&&!document.querySelector('#mImport').classList.contains('on'),null,{timeout:60000});
  const recovered=await page.evaluate(async()=>({probe:{...probe},costs:S.rows.map(row=>row.cost),pointer:await BrowserProductStore.pointer(),pages:await db.productPages.count(),legacy:await db.products.count(),auxError:S._cacheAuxError,hvcError:S._hvcPersistError,writeError:S._cacheWriteError,checkpoint:!!await db.meta.get(BrowserApplyCheckpoint.KEY)}));
  assert.equal(recovered.probe.pageAttempts,2);assert(recovered.probe.rawInvalidated,'native InvalidStateError reopen path was not exercised');assert.equal(recovered.probe.publicationAttempts,1,'catalog pointer must not be replayed');assert.equal(recovered.probe.auxAttempts,2);assert.equal(recovered.probe.hvcAtomicAttempts,2);
  assert(recovered.costs.every(cost=>cost===103));assert.equal(recovered.pointer.count,2);assert.equal(recovered.pages,1);assert.equal(recovered.legacy,0);assert(!recovered.auxError&&!recovered.hvcError&&!recovered.writeError&&!recovered.checkpoint);
  await page.reload();await ready();
  assert(await page.evaluate(async()=>S.rows.length===2&&S.rows.every(row=>row.cost===103)&&S.cats[0]?.id===91&&S.rules[0]?.id===92&&S.excs[0]?.id===93&&HVC.parts.size===2&&(await BrowserProductStore.pointer()).count===2&&(await BrowserProductStore.toArray()).every(row=>row.cost===103)&&!S._cacheWriteError&&!S._cacheAuxError&&!S._hvcPersistError));
  assert.equal(errors.length,0,errors.join('\n'));
  console.log('OK: real read transaction abort resumes without replaying Apply; persistent read failure + first atomic restore abort recover; exhausted restores preserve backup/block saves; manual restore succeeds; native reopen + late page/catalog/aux/HVC commits recover and survive reload');
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
