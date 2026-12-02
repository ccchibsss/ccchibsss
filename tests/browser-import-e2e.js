// Optional real Chromium test. Dependencies stay outside the tracked tree:
// npm install --prefix .arena/browser-tests playwright-core@1.58.2 @sparticuz/chromium@143.0.4 --no-save
// NODE_PATH=.arena/browser-tests/node_modules node tests/browser-import-e2e.js
const fs=require('fs'),http=require('http'),assert=require('assert');
const {chromium:playwright}=require('playwright-core'),chromium=require('@sparticuz/chromium');
const html=fs.readFileSync(__dirname+'/../index.html');
(async()=>{
 const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser,deadline,memoryProbe;
 try{
  // A normal browser profile, not Playwright's tiny incognito quota (256 MiB
  // here). Every run gets a new /tmp profile; no existing site data is cleared.
  const profile=process.env.E2E_PROFILE||fs.mkdtempSync('/tmp/uc-import-e2e-');
  browser=await playwright.launchPersistentContext(profile,{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||await chromium.executablePath(),args:chromium.args,headless:true});
  const page=browser.pages()[0]||await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')console.error('browser:',m.text());else if(process.env.E2E_PROGRESS&&m.type()==='info')console.log('browser:',m.text())});
  if(process.env.E2E_MEMORY==='1')memoryProbe=await require('./browser-memory-probe').start(browser,page);
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>S._bootReady||S._bootError,{},{timeout:60000});
  let evaluation=page.evaluate(async ({n,oeRows,stageOnly,preflight,targetIndex,partialWrite})=>{
   if(S._bootError)throw Error(String(S._bootError));
   S.rows=[];S.view=[];S.settings.autoStdDims=false;S.settings.autoOeAnomalyOnImport=false;S.settings.enrichRelatedOnImport=false;
   const related=document.querySelector('#impEnrichRelated');if(related)related.checked=false;
   const stamps={},t=performance.now(),verifiedBaselines=[];const verify=StorageCtl.saveVerifiedMetadata;StorageCtl.saveVerifiedMetadata=async function(rows,...args){const equal=await verify.call(this,rows,...args);verifiedBaselines.push({rows:rows.length,equal});return equal};let diskBuilds=0;const targetRuns=[];const create=BrowserCatalogLookup.create;BrowserCatalogLookup.create=async function(...args){diskBuilds++;const result=await create.apply(this,args);targetRuns.push(result.run);return result};
   const phases=[],checkpointStats=[],keyPageStats=[],productCowCheckpoints=[];
   const instrument=(object,key,label)=>{const original=object[key];object[key]=async function(...args){const t=performance.now();console.info('[E2E] start '+label);try{return await original.apply(this,args)}finally{const phase={phase:label,ms:Math.round(performance.now()-t)};phases.push(phase);console.info('[E2E] end '+JSON.stringify(phase));}};};
   instrument(BrowserApplyCheckpoint,'begin','checkpoint');instrument(BrowserApplyCheckpoint,'commit','checkpoint-commit');
   const checkpointBegin=BrowserApplyCheckpoint.begin;BrowserApplyCheckpoint.begin=async function(...args){const owner=await checkpointBegin.apply(this,args),pages=await db.applyUndo.where('table').equals('products').toArray(),packed=pages.filter(p=>['gzip-json-v1','gzip-json-v2'].includes(p.encoding));
    if(pages.length&&!packed.length)throw Error('ordinary product checkpoint did not use gzip');checkpointStats.push({pages:pages.length,packedPages:packed.length,rawBytes:packed.reduce((n,p)=>n+p.rawBytes,0),storedBytes:packed.reduce((n,p)=>n+p.payload.byteLength,0)});
    productCowCheckpoints.push((await db.meta.get(BrowserApplyCheckpoint.KEY))?.value?.productMode==='cow-pages-v1');return owner;};
   instrument(BrowserCatalogLookup,'create','target-index');instrument(BrowserImportSources,'prepareKeys','source-index');
   const prepareKeys=BrowserImportSources.prepareKeys;BrowserImportSources.prepareKeys=async function(...args){const run=await prepareKeys.apply(this,args),pages=await this.database().keyPages.where('run').equals(run).toArray(),packed=pages.filter(p=>p.encoding==='gzip-json-v1');
    if(pages.length&&!packed.length)throw Error('source key index did not use gzip');keyPageStats.push({pages:pages.length,packedPages:packed.length,rawBytes:packed.reduce((n,p)=>n+p.rawBytes,0),storedBytes:packed.reduce((n,p)=>n+p.payload.byteLength,0)});return run;};
   instrument(StorageCtl,'reconcileProductKeys','product-keys');
   instrument(BrowserImportSources,'stage','source-stage');instrument(HVC,'save','HVC-save');instrument(StorageCtl,'saveVerifiedMetadata','baseline-verify');
   let parts=['Артикул;Бренд;Себестоимость\n'];for(let i=0;i<n;i++)parts.push('A'+String(i).padStart(8,'0')+';Brand;12.5\n');
   await Import.read(new File(parts,'price.csv',{type:'text/csv'}));parts=null;
   const priceSource=S.pending.sourceId;
   if(stageOnly){
    parts=['Артикул;Бренд;OE-номера\n'];for(let i=0;i<n;i++)parts.push('A'+String(i).padStart(8,'0')+';Brand;OE'+i+'\n');
    await Import.read(new File(parts,'oe.csv',{type:'text/csv'}));parts=null;const oeSource=S.pending.sourceId;
    const p=await BrowserImportSources.page(priceSource,n-1,1),o=await BrowserImportSources.page(oeSource,n-1,1);
    if(p[0][0]!=='A'+String(n-1).padStart(8,'0')||o[0][2]!=='OE'+(n-1))throw Error('staging tail lost');
    if(S.rows.length)throw Error('staging must not mutate catalog');
    const d=BrowserImportSources.database(),pageCounts=[await d.rowPages.where('source').equals(priceSource).count(),await d.rowPages.where('source').equals(oeSource).count()];
    if(await d.rows.count())throw Error('new sources still use row-per-record format');
    if(n>=1000&&pageCounts.some(x=>x>n/10))throw Error('packed storage regression');
    d.close();await d.open();
    for(let off=0;off<n;off+=4000){
     const count=Math.min(4000,n-off),price=await BrowserImportSources.page(priceSource,off,count),oes=await BrowserImportSources.page(oeSource,off,count);
     for(let i=0;i<count;i++){const pos=off+i,article='A'+String(pos).padStart(8,'0');if(price[i][0]!==article||price[i][1]!=='Brand'||price[i][2]!=='12.5'||oes[i][0]!==article||oes[i][1]!=='Brand'||oes[i][2]!=='OE'+pos)throw Error('staged row mismatch at '+pos);}
    }
    await Import.read({name:'price.csv'},priceSource);if(S.pending.sourceId!==priceSource||S.pending.body.length!==n||Object.keys(S.pending.body).length>202)throw Error('staged source reopen failed');

    const keyPageCounts=[];let verifiedKeys=0;
    if(preflight){
     for(const [id,price] of [[priceSource,true],[oeSource,false]]){
      const describe=row=>({key:normArticle(row[0])+'|'+normArticle(row[1]),brand:normArticle(row[1]),signature:JSON.stringify(['','',price?String(row[2]).trim():''])});
      const run=await BrowserImportSources.prepareKeys(id,uid('preflight'),describe,'browser-million-key-pages');
      keyPageCounts.push(await d.keyPages.where('run').equals(run).count());d.close();await d.open();
      for(let off=0;off<n;off+=4000){const rows=await BrowserImportSources.page(id,off,Math.min(4000,n-off));if((await BrowserImportSources.conflicts(run,rows,describe)).size)throw Error('unexpected preflight conflict');verifiedKeys+=rows.length;}
      await BrowserImportSources.clearRun(run);
     }
    }
    let targetVerified=0,targetKeyPages=0;
    if(targetIndex){
     let targetRows=[];
     for(let off=0;off<n;off+=4000)for(const row of await BrowserImportSources.page(priceSource,off,Math.min(4000,n-off)))targetRows.push({article:row[0],brand:row[1]});
     const lookup=await BrowserCatalogLookup.create(targetRows,priceSource);
     targetKeyPages=await d.keyPages.where('run').equals(lookup.run+':pair').count()+await d.keyPages.where('run').equals(lookup.run+':article').count();
     for(let off=0;off<n;off+=4000){
      const input=await BrowserImportSources.page(priceSource,off,Math.min(4000,n-off)),found=await lookup.batch(input,r=>normArticle(r[0]),r=>normArticle(r[1]));
      for(let i=0;i<input.length;i++){const a=normArticle(input[i][0]),k=a+'|'+normArticle(input[i][1]);if(found.idx.get(k)!==targetRows[off+i]||found.idxArt.get(a)!==targetRows[off+i]||found.duplicatePair.has(k)||found.duplicateArt.has(a))throw Error('target index mismatch at '+(off+i));targetVerified++;}
     }
     await lookup.dispose();targetRows=[];if(await d.keyPages.count())throw Error('temporary paged index leaked');
    }
    return {stageOnly:true,targetVerified,targetKeyPages,preflight,verifiedKeys,keyPageCounts,keyPageStats,verifiedRows:n*2,reopened:true,sources:[(await BrowserImportSources.source(priceSource)).total,(await BrowserImportSources.source(oeSource)).total],pageCounts,phases,last:p[0][0],oe:o[0][2],catalogRows:S.rows.length,elapsedMs:Math.round(performance.now()-t)};
   }

   const mapping=fields=>{S.pending.map=S.pending.headers.map((src,i)=>({src,field:fields[i],target:STD.find(x=>x.k===fields[i]).n,enabled:true,type:fields[i]==='cost'?'num':'text'}));Import.normalize();document.querySelector('#impMode').value='upsert';document.querySelector('#impKey').value='article+brand';};
   mapping(['article','brand','cost']);await Import.apply();stamps.priceMs=Math.round(performance.now()-t);
   if(S.rows.length!==n)throw Error('price size '+S.rows.length);
   if(HVC.parts.size)throw Error('first price unexpectedly enriched HVC');
   const t2=performance.now();parts=['Артикул;Бренд;OE-номера\n'];for(let i=0;i<oeRows;i++){const j=oeRows===n?i:(i*7919)%n;parts.push('A'+String(j).padStart(8,'0')+';Brand;OE'+j+'\n');}
   await Import.read(new File(parts,'oe.csv',{type:'text/csv'}));parts=null;const oeSource=S.pending.sourceId;mapping(['article','brand','oe_numbers']);await Import.apply();stamps.oeMs=Math.round(performance.now()-t2);
   if(S.rows.length!==n||!S.rows[n-1].oe_numbers.includes('OE'+(n-1)))throw Error('tail lost');
   if(diskBuilds!==1)throw Error('expected exactly one disk target index build, got '+diskBuilds);
   if(await db.meta.get(BrowserApplyCheckpoint.KEY))throw Error('undo marker remains');
   if(await BrowserImportSources.database().catalogKeys.count())throw Error('target index leaked');
   for(const run of targetRuns)for(const kind of ['pair','article','oe'])if(await BrowserImportSources.database().keyPages.where('run').equals(run+':'+kind).count())throw Error('paged target index leaked');
   if(await db.applyUndo.count())throw Error('undo backup leaked');
   return {reloadRequired:true,n,oeRows,partialWrite,priceSource,oeSource,registrySizes:['oe','parts','cross','prices'].map(key=>HVC[key].size),productCowCheckpoints,checkpointStats,keyPageStats,phases,verifiedBaselines,stamps};
  },{n:Number(process.env.E2E_ROWS||1000),oeRows:Number(process.env.E2E_OE_ROWS||process.env.E2E_ROWS||1000),stageOnly:process.env.E2E_STAGE_ONLY==='1',preflight:process.env.E2E_PREFLIGHT==='1',targetIndex:process.env.E2E_TARGET_INDEX==='1',partialWrite:process.env.E2E_PARTIAL_WRITE==='1'});
  const timeout=new Promise((_,reject)=>{deadline=setTimeout(()=>reject(Error('E2E deadline exceeded; run is incomplete')),Number(process.env.E2E_TIMEOUT_MS||180000))});
  let result=await Promise.race([evaluation,timeout]);
  if(result.reloadRequired){
   const applied=result;
   if(process.env.E2E_DEBUG_UNLOAD==='1')console.log('UNLOAD_STATE',await page.evaluate(()=>({boot:S._bootReady,pipe:S._pipeActive,dirty:_persistDirty,pending:_persistPending,soon:persistSoon.pending(),conflict:S._catalogConflict,write:S._cacheWriteError,aux:S._cacheAuxError,hvc:S._hvcPersistError,volatile:S._volatileStorage,owner:BrowserApplyCheckpoint.owner,importBusy:BrowserImportSources.busy})));
   if(process.env.E2E_HEAP_SNAPSHOT_PRE_RELOAD){
    const cdp=await page.context().newCDPSession(page),chunks=[];
    await cdp.send('HeapProfiler.enable');cdp.on('HeapProfiler.addHeapSnapshotChunk',event=>chunks.push(event.chunk));
    await cdp.send('HeapProfiler.collectGarbage');await cdp.send('HeapProfiler.takeHeapSnapshot',{reportProgress:false,captureNumericValue:true});
    fs.writeFileSync(process.env.E2E_HEAP_SNAPSHOT_PRE_RELOAD,chunks.join(''));await cdp.detach();
   }
   // A genuine tab restart: all Apply closures, previews, indexes and RAM rows
   // are destroyed before application boot reconstructs them from IndexedDB.
   const dirtyGuard=await page.evaluate(()=>{const rows=S.rows,length=rows.length,boot=S._bootReady,dirty=_persistDirty;try{_persistDirty=true;const released=releaseCatalogMemoryOnUnload();return released===false&&S.rows===rows&&S.rows.length===length&&S._bootReady===boot;}finally{_persistDirty=dirty;}});
   if(!dirtyGuard)throw Error('dirty unload released the live catalog');
   if(process.env.E2E_DEBUG_UNLOAD==='1')await page.evaluate(()=>{addEventListener('pagehide',event=>console.info('[E2E] pagehide persisted='+event.persisted));addEventListener('beforeunload',()=>console.info('[E2E] beforeunload'));});
   const navigation=page.waitForNavigation({waitUntil:'load',timeout:60000});
   await page.evaluate(()=>location.reload());
   await navigation;
   await page.waitForFunction(()=>S._bootReady||S._bootError,{},{timeout:Number(process.env.E2E_BOOT_TIMEOUT_MS||120000)});
   evaluation=page.evaluate(async pre=>{
   const {n,oeRows,partialWrite,priceSource,oeSource,registrySizes,productCowCheckpoints,checkpointStats,keyPageStats,phases,verifiedBaselines,stamps}=pre;
   if(S._bootError)throw Error('reload boot failed: '+String(S._bootError));
   console.info('[E2E] start verification-reopen');
   const reloaded=HVC.parts.size;
   if(S._hvcLoadError||reloaded!==registrySizes[1]||['oe','parts','cross','prices'].some((key,i)=>HVC[key].size!==registrySizes[i]))throw Error('HVC reload changed registry contents');
   if(S.rows.length!==n)throw Error('real page reload changed row count');
   if(!HVC.byArt.get(HVC.keyOf(S.rows[n-1]))?.has('OE'+(n-1)))throw Error('HVC reload lost last OE link');
   for(let i=0;i<n;i++){
    const row=S.rows[i],article='A'+String(i).padStart(8,'0'),oe='OE'+i;
    if(!Number.isSafeInteger(row.id)||row.article!==article||row.brand!=='Brand'||row.cost!==12.5||row.oe_numbers!==oe||row.oe_list!==oe||row.oe_norm!==oe||!HVC.byArt.get(HVC.keyOf(row))?.has(oe)||!HVC.oe.has(oe))throw Error('catalog/HVC mismatch at '+i);
   }
   let productPageStats=null;
   if(n>=BrowserProductStore.THRESHOLD){
    const pointer=await BrowserProductStore.pointer(),physical=await db.productPages.toArray();
    if(!pointer||pointer.count!==n||await db.products.count()!==0||physical.length!==pointer.keys.length)throw Error('primary product page layout mismatch');
    if(!physical.some(page=>['gzip-json-v1','gzip-json-v2'].includes(page.encoding)))throw Error('primary products did not use gzip');
    if(productCowCheckpoints.length!==2||productCowCheckpoints[0]!==false||productCowCheckpoints[1]!==true)throw Error('large second Apply did not use COW undo');
    productPageStats={pages:physical.length,packedPages:physical.filter(page=>page.encoding).length,rawBytes:pointer.rawBytes,storedBytes:pointer.storedBytes,logicalUndoPages:checkpointStats[1].pages};
    if(productPageStats.logicalUndoPages!==0)throw Error('COW Apply still copied logical products');
   }
   const hvcPageCounts={},hvcStorage=(await db.meta.get('hvcStorage'))?.value||{};
   for(const [key,table] of [['oe','hvcOe'],['parts','hvcParts'],['cross','hvcCross'],['prices','hvcPrices']])if(HVC[key].size>=20000){
    if(hvcStorage[table]?.format!=='pages-v2'||hvcStorage[table]?.count!==HVC[key].size)throw Error('large HVC registry not packed');
    const pageSize=hvcStorage[table].pageSize;
    if(!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>1000)throw Error('invalid HVC page size: '+table);
    hvcPageCounts[table]=await db[table].count();if(hvcPageCounts[table]!==Math.ceil(HVC[key].size/pageSize))throw Error('HVC page count mismatch: '+table);
    // Wide records legitimately reduce pageSize below 1000. Verify the actual
    // layout rather than assuming fixed-size pages, including the short tail.
    for(let page=1;page<=hvcPageCounts[table];page++){
     const stored=await db[table].get(hvcStorage[table].keys[page-1]),expected=Math.min(pageSize,HVC[key].size-(page-1)*pageSize);
     const values=stored&&BrowserPageCodec.values(stored,'values');
     if(stored?.__ucHvcPage!=='v1'||!Array.isArray(values)||values.length!==expected)throw Error('HVC page layout mismatch: '+table+' #'+page);
     if(page===1&&stored.encoding!=='gzip-json-v1')throw Error('large HVC page did not use gzip: '+table);
    }
   }
   await Import.read({name:'oe.csv'},oeSource);if(S.pending.body.length!==oeRows||Object.keys(S.pending.body).length>202)throw Error('saved mapping preview lost bounds');
   let verifiedPartialRows=0,partialWriteStats=null,partialSmallWriteStats=null;
   if(partialWrite){
    const count=Math.floor(n*0.8);if(count<=20000)throw Error('partial-write probe needs >25000 rows');
    const changed=S.rows.slice(0,count);for(const row of changed)row.cost=13.5;
    if(!await persistNow(changed))throw Error('partial write failed: '+S._cacheWriteError);
    if(S._cacheLastWrite.mode!=='paged'||!S._cacheLastWrite.partial||S._cacheLastWrite.written!==n)throw Error('large partial write did not use safe COW pages');
    if(!S._cacheLastWrite.fastPartial&&!BrowserProductStore._lastPartialFallback)throw Error('full partial fallback has no exact-layout/byte-budget reason');
    partialWriteStats={...S._cacheLastWrite,fallback:BrowserProductStore._lastPartialFallback||null};
    const small=S.rows.slice(0,10);for(const row of small)row.cost=14.5;if(!await persistNow(small))throw Error('small partial write failed: '+S._cacheWriteError);
    if(!S._cacheLastWrite.fastPartial||S._cacheLastWrite.newPages!==1||S._cacheLastWrite.writeGroups!==1)throw Error('ten-row partial write did not touch exactly one grouped page: '+JSON.stringify(S._cacheLastWrite)+' fallback='+JSON.stringify(BrowserProductStore._lastPartialFallback));
    partialSmallWriteStats={...S._cacheLastWrite};
    db.close();await db.open();
    for(let off=0;off<n;off+=1000){
     const input=S.rows.slice(off,off+1000),stored=await BrowserProductStore.bulkGet(input.map(row=>row.id));
     for(let i=0;i<stored.length;i++){const row=stored[i],pos=off+i,expected=pos<10?14.5:pos<count?13.5:12.5;if(row.article!==input[i].article||row.cost!==expected||row.oe_numbers!=='OE'+pos)throw Error('partial write mismatch at '+pos);verifiedPartialRows++;}
    }
    if(await db.meta.get('incomplete'))throw Error('partial write incomplete marker leaked');
   }
   const sampleRow=S.rows[n-1],sampleFields=Object.entries(sampleRow).map(([key,value])=>({key,bytes:JSON.stringify(value)?.length||0})).sort((a,b)=>b.bytes-a.bytes).slice(0,30);
   const sampleDetails=n<=1000?{row:JSON.parse(JSON.stringify(sampleRow)),sources:sampleRow._sources,shared:{oeList:sampleRow.oe_list===sampleRow.oe_numbers,oeNorm:sampleRow.oe_norm===sampleRow.oe_numbers,ozonOe:sampleRow.ozon_oe===sampleRow.oe_numbers,original:sampleRow.originalArticle===sampleRow.article,group:sampleRow.group_articles===sampleRow.article},hvc:{oe:[...HVC.oe.entries()].slice(0,1),parts:[...HVC.parts.entries()].slice(0,1),cross:[...HVC.cross.entries()].slice(0,1),prices:[...HVC.prices.entries()].slice(0,1),byArt:[...HVC.byArt.entries()].slice(0,1).map(([k,v])=>[k,[...v]]),byOe:[...HVC.byOe.entries()].slice(0,1).map(([k,v])=>[k,[...v]]),bySku:[...HVC.bySku.entries()].slice(0,1).map(([k,v])=>[k,[...v]])}}:null;
   return {verifiedPartialRows,partialWriteStats,partialSmallWriteStats,hvcReloaded:true,verifiedCatalogRows:n,productPageStats,productCowCheckpoints,hvcPageCounts,checkpointStats,keyPageStats,phases,verifiedBaselines,sampleFieldCount:Object.keys(sampleRow).length,sampleJsonBytes:JSON.stringify(sampleRow).length,sampleFields,sampleDetails,rows:S.rows.length,sources:[(await BrowserImportSources.source(priceSource)).total,(await BrowserImportSources.source(oeSource)).total],last:S.rows[n-1].article,oe:S.rows[n-1].oe_numbers,economicsPending:S._econPending,stamps,heap:performance.memory&&performance.memory.usedJSHeapSize};
  },applied);
   result=await Promise.race([evaluation,timeout]);
  }
  if(process.env.E2E_HEAP_SNAPSHOT){
   const cdp=await page.context().newCDPSession(page),chunks=[];
   await cdp.send('HeapProfiler.enable');cdp.on('HeapProfiler.addHeapSnapshotChunk',event=>chunks.push(event.chunk));
   await cdp.send('HeapProfiler.collectGarbage');await cdp.send('HeapProfiler.takeHeapSnapshot',{reportProgress:false,captureNumericValue:true});
   fs.writeFileSync(process.env.E2E_HEAP_SNAPSHOT,chunks.join(''));await cdp.detach();
  }
  if(!result.stageOnly){assert(result.economicsPending);assert(result.verifiedBaselines.some(x=>x.rows===Number(process.env.E2E_ROWS||1000)&&x.equal),'second Apply must verify the unchanged baseline');}assert.equal(errors.length,0,errors.join('\n'));if(memoryProbe){result.memory=await memoryProbe.stop();memoryProbe=null;}console.log(JSON.stringify(result,null,2));
 }finally{clearTimeout(deadline);if(memoryProbe)await memoryProbe.stop();if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
