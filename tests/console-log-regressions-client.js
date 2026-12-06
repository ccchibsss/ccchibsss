// Regression cases from the reported browser console, without hiding errors.
const fs=require('fs'),vm=require('vm'),assert=require('assert'),h=fs.readFileSync(__dirname+'/../index.html','utf8');
(async()=>{
 const ctx={console,Set,Map,Blob,TextEncoder,Date,JSON,XLSX_CELL_MAX:32767,fmt:String,
 Prog:{step(){}},UCCancel:{check(){}},safeCsvText:String,exportCatalogCellValue:(c,p)=>c.src?c.src(p):p[c.k],
 $:id=>({value:id==='#expDelim'?';':'cp1251'}),encodeCp1251Strict:()=>{throw Error('must use UTF8')},
 PyEngine:{processingMode:()=> 'browser'},S:{settings:{}},storageErrorText:String};vm.createContext(ctx);
 vm.runInContext(h.slice(h.indexOf('const BrowserExportSpool = {'),h.indexOf('const PyEngine = {'))+';this.BrowserExportSpool=BrowserExportSpool;',ctx);
 const overflow=h.indexOf('  async xlsxTextOverflow('),overflowEnd=h.indexOf('  async streamXlsx(',overflow);
 const csv=h.indexOf('  async csvAsync('),csvEnd=h.indexOf('\n  /* XLSX:',csv);
 vm.runInContext('this.Exp={_yield:async()=>{},'+h.slice(overflow,overflowEnd)+h.slice(csv,csvEnd)+'};',ctx);
 const long='OE😀/'.repeat(10000),cat=[{k:'oe',n:'OE',rejectLongText:true,txt:1}],rows=[{oe:'short'},{oe:long}];
 assert((await ctx.Exp.xlsxTextOverflow(cat,rows)).includes('строка 3'));assert.equal(rows[1].oe,long);
 const blob=await ctx.Exp.csvAsync(cat,rows,null,undefined,undefined,{utf8:true});assert((await blob.text()).includes(long));
 assert.equal(await ctx.Exp.xlsxTextOverflow(cat,[{oe:'x'.repeat(32767)}]),'');
 // Exercise the real export orchestration: overflow => confirmation => UTF8
 // CSV, never ZIP construction; declining does not publish any file.
 const run=h.indexOf('  async _runImpl(forceRows, directTarget)'),runEnd=h.indexOf('  /* Потоковая сборка ОДНОЙ книги XLSX',run);
 const note=h.indexOf('  renderLongTextNotice(upcoming) {'),noteEnd=h.indexOf('  toggleFmt() {',note);
 assert(note>0&&noteEnd>note,'renderLongTextNotice source missing');
 vm.runInContext('Object.assign(Exp,{'+h.slice(note,noteEnd)+h.slice(run,runEnd)+'});',ctx);
 let published=[],zipCalls=0;
 ctx.exportCatalog=()=>cat;ctx.exportColumnExcluded=()=>false;ctx.filterExportCategories=x=>x;ctx.exportCategoryNames=()=>new Set();ctx.ChzTnved={isFiltered:()=>false};
 ctx.$=id=>({value:id==='#expFmt'?'xlsx':id==='#expDelim'?';':'cp1251'});
 let toastLog=[];
 ctx.Toast={warn:(t,x)=>toastLog.push({t,x}),ok(){},info(){}};ctx.esc=v=>String(v==null?'':v);ctx.fmt=String;ctx.withProgress=async(a,b,fn)=>fn(()=>{});ctx.mpTag=()=> 'ALL';
 let lastZipTarget=null;
 /* v12.9.203: длинная ячейка больше не повод отказаться от XLSX. Потоковый
    писатель вызывает реальная логика, поэтому здесь фейк, который сообщает о
    сокращении так же, как production streamXlsx. */
 Object.assign(ctx.Exp,{pick:{oe:true},activeMps:()=>new Set(),snap:async()=>{},_releaseAfterExport:async()=>{},download:(b,name)=>published.push({b,name}),streamXlsx:async(cat,rows,prog,target)=>{
   zipCalls++;lastZipTarget=target;
   ctx.Exp._truncatedReport={cells:rows.length?1:0,columns:[{n:'OE',k:'oe',cells:1,maxLen:long.length}]};
   return target?null:new Blob(['xlsx']);
 }});
 toastLog=[];
 await ctx.Exp._runImpl(rows);assert.equal(zipCalls,1,'XLSX собирается даже с ячейкой длиннее лимита');
 assert(published[0].name.endsWith('.xlsx'),'файл отдаётся как XLSX');
 assert.equal(ctx.Exp._truncatedReport.cells,1);
 assert(toastLog.some(t=>/сокращено 1 ячейка/.test(t.t)),'пользователь видит, что ячейка сокращена');
 published=[];await ctx.Exp._runImpl([{oe:'short'}]);assert.equal(zipCalls,2);assert.equal(published.length,1);
 // A user-selected destination bypasses OPFS for BOTH formats. In particular,
 // a quota failure in BrowserExportSpool.create must remain unreachable.
 let unexpectedOpfs=0;ctx.BrowserExportSpool.create=async()=>{unexpectedOpfs++;throw Object.assign(Error('injected quota'),{name:'QuotaExceededError'})};
 const xlsxDisk={disk:true,userFile:true,abort:async()=>{}};published=[];
 await ctx.Exp._runImpl([{oe:'short'}],xlsxDisk);assert.equal(lastZipTarget,xlsxDisk);assert.equal(unexpectedOpfs,0);assert.equal(published.length,0,'disk XLSX is not downloaded a second time');
 /* Длинная ячейка в выбранный пользователем .xlsx-файл пишется, а не бросается. */
 const longDisk={disk:true,userFile:true,abort:async()=>{}};published=[];
 await ctx.Exp._runImpl([{oe:long}],longDisk);
 assert.equal(lastZipTarget,longDisk,'длинный OE пишется в тот же выбранный файл');
 assert.equal(ctx.Exp._truncatedReport.cells,1,'отчёт о сокращении есть и при прямой записи на диск');
 const csvParts=[];let csvClosed=0,csvAborted=0;
 const csvDisk={disk:true,userFile:true,write:async parts=>csvParts.push(...parts),finish:async()=>{csvClosed++;return new Blob(csvParts)},abort:async()=>{csvAborted++}};
 ctx.$=id=>({value:id==='#expFmt'?'csv':id==='#expDelim'?';':'utf8'});
 await ctx.Exp._runImpl([{oe:'short'}],csvDisk);assert.equal(unexpectedOpfs,0);assert.equal(csvClosed,1);assert.equal(csvAborted,0);assert.equal(published.length,0,'disk CSV is not downloaded a second time');
 const csvBytes=Buffer.concat(await Promise.all(csvParts.map(async part=>ArrayBuffer.isView(part)?Buffer.from(part.buffer,part.byteOffset,part.byteLength):Buffer.from(await part.arrayBuffer()))));
 assert.deepStrictEqual([...csvBytes.subarray(0,3)],[0xEF,0xBB,0xBF]);
 const csvText=csvBytes.toString('utf8');assert(csvText.includes('short'));
 // Переход на CSV по-прежнему доступен из окна выгрузки, но он больше не
 // обязателен: XLSX с сокращённой ячейкой публикуется в выбранный файл.
 ctx.$=id=>({value:id==='#expFmt'?'xlsx':id==='#expDelim'?';':'cp1251'});
 const beforeZip=zipCalls;
 let overflowAborts=0;
 const overflowDisk={disk:true,userFile:true,abort:async()=>{overflowAborts++}};
 const notice={hidden:true,innerHTML:'',querySelector:()=>null};ctx.$=id=>id==='#expLongTextNotice'?notice:{value:id==='#expFmt'?'xlsx':id==='#expDelim'?';':'cp1251'};
 ctx.modal=()=>{};ctx.esc=v=>String(v==null?'':v);
 ctx.Exp._longTextBlocked='В выборке 1 ячейка длиннее лимита Excel 32767 символов — артикул PPK10207.';
 ctx.Exp.renderLongTextNotice(true);
 assert.equal(notice.hidden,false);assert(/32\s?767/.test(notice.innerHTML));assert(notice.innerHTML.includes('выгрузка состоится'));
 const overflowResult=await ctx.Exp._runImpl([{oe:long}],overflowDisk);
 assert.equal(overflowResult,true,'выгрузка завершена, а не отменена');
 assert.equal(overflowAborts,0,'выбранный файл не бросаем');
 assert.equal(zipCalls,beforeZip+1);
 ctx.$=id=>({value:id==='#expFmt'?'xlsx':id==='#expDelim'?';':'cp1251'});
 // Exporting the WHOLE catalogue must not fall back to ensureEconomics(),
 // whose normal interactive pipeline persists to IndexedDB.
 const econ=h.indexOf('async function ensureEconomicsFor(rows)'),econEnd=h.indexOf('/* v12.9.87: пайплайн при упаковке',econ);
 ctx.S.rows=[{id:1},{id:2}];ctx.S._econPending=true;ctx._econEnsureJob=null;let pipelineOptions;
 ctx.runPipeline=async(full,options)=>{pipelineOptions=options};ctx.ensureEconomics=()=>{throw Error('must not persist whole catalogue')};
 vm.runInContext(h.slice(econ,econEnd),ctx);await ctx.ensureEconomicsFor(ctx.S.rows);assert.equal(pipelineOptions.persist,false);assert.equal(pipelineOptions.changedRows,null);await ctx.ensureEconomicsFor(ctx.S.rows.slice(0,1));assert.equal(pipelineOptions.persist,false);assert(pipelineOptions.changedRows.has(ctx.S.rows[0]));assert(!pipelineOptions.changedRows.has(ctx.S.rows[1]));
 // No implicit SQL localhost probe in browser mode; explicit SQL still probes.
 const status=h.indexOf('  async refreshStatus() {',h.indexOf('const PyEngine = {')),statusEnd=h.indexOf('  async askToken()',status);
 let requests=0,mode='browser';const el={style:{}};ctx.$=()=>el;
 vm.runInContext('this.engine={'+h.slice(status,statusEnd)+'};',ctx);
 Object.assign(ctx.engine,{processingMode:()=>mode,loadSecrets(){},health:async()=>{requests++;return false},_fileModeWatch(){}});
 await ctx.engine.refreshStatus();assert.equal(requests,0);assert(el.textContent.includes('браузерный'));
 mode='sql';await ctx.engine.refreshStatus();assert.equal(requests,1);
 // Memory pressure must not truncate the retry input during active Apply.
 const mem=h.indexOf('const MemGuard = {'),memEnd=h.indexOf('\n};',mem)+3;
 ctx.Toast={warn(){}};ctx.FWorker={release(){}};ctx.clearTariffLookupCache=()=>{};ctx.BrowserImportSources={active:new Set(['source'])};ctx.S.pending={body:[['retry']]};
 let catalogRefReleases=0,csvCacheClears=0,ozonCacheClears=0;
 ctx.HVC={_agg:new Map(),_graph:new Map(),releaseCatalogRefs(){catalogRefReleases++;ctx.S._dedupedRowsRef=null}};
 ctx.StdDimsApply={lastPlan:{rows:[{}]}};
 ctx.CsvNameMatcher={clearCache(){csvCacheClears++}};ctx.OzonAuto={clearCache(){ozonCacheClears++}};
 ctx.CategoryTnved={_normCache:new Map([['retained','value']])};ctx.OzonReference={_skCache:new Map([['retained','value']])};
 vm.runInContext(h.slice(mem,memEnd)+';this.M=MemGuard;',ctx);ctx.M.share=()=>0.4;
 ctx.M.relief(2,'test');assert.equal(ctx.S.pending.body.length,1);
 assert.equal(catalogRefReleases,1);assert.equal(ctx.StdDimsApply.lastPlan,null);
 assert.equal(csvCacheClears,1);assert.equal(ozonCacheClears,1);
 assert.equal(ctx.CategoryTnved._normCache.size,0);assert.equal(ctx.OzonReference._skCache.size,0);
 ctx.BrowserImportSources.active.clear();ctx.S._pipeActive=true;ctx.M._lastActionAt=0;ctx.M.relief(2,'test');assert.equal(ctx.S.pending.body.length,1);
 ctx.S._pipeActive=false;ctx.M._lastActionAt=0;ctx.M.relief(2,'test');assert.equal(ctx.S.pending.body.length,0);
 // Export must reuse calculated economics at normal heap and release it only
 // under the SAME pressure thresholds used by MemGuard.check().
 ctx.performance={memory:{usedJSHeapSize:500*1048576,jsHeapSizeLimit:2000*1048576}};assert.equal(ctx.M.pressureLevel(),0);
 ctx.performance.memory.usedJSHeapSize=700*1048576;assert.equal(ctx.M.pressureLevel(),1);
 ctx.performance.memory.usedJSHeapSize=900*1048576;assert.equal(ctx.M.pressureLevel(),2);
 const releaseAfter=h.indexOf('  async _releaseAfterExport()'),releaseAfterEnd=h.indexOf('  async _runImpl(forceRows, directTarget)',releaseAfter);
 vm.runInContext('this.AfterExport={'+h.slice(releaseAfter,releaseAfterEnd)+'};',ctx);
 let exportReleases=0;ctx.releaseEconomics=async()=>{exportReleases++};ctx.Toast.info=()=>{};ctx.S.settings.importLightMode=true;ctx.M.pressureLevel=()=>0;
 await ctx.AfterExport._releaseAfterExport();assert.equal(exportReleases,0,'normal heap must not force another calculation');
 ctx.M.pressureLevel=()=>1;await ctx.AfterExport._releaseAfterExport();assert.equal(exportReleases,1,'memory pressure relief regressed');
 ctx.S.settings.importLightMode=false;await ctx.AfterExport._releaseAfterExport();assert.equal(exportReleases,1);
 assert(!h.includes('sourceMappingURL=dexie.js.map'));assert(!h.includes('sourceMappingURL=chart.umd.js.map'));assert(h.includes('rel="icon" href="data:'));
 console.log('OK: reported console regressions: long OE is shortened (not blocked) in XLSX, complete Unicode CSV, browser-mode no SQL health probe, pressure-only export relief, favicon/source maps');
})().catch(e=>{console.error(e);process.exitCode=1});
