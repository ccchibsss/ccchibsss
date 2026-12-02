// Real Chromium: crash-interrupted source staging, exact resume, Apply/reload,
// Web Locks coordination and persistent diagnostic breadcrumbs.
const fs=require('fs'),http=require('http'),assert=require('assert');
const {chromium:playwright}=require('playwright-core'),chromium=require('@sparticuz/chromium');
(async()=>{
 const html=fs.readFileSync(__dirname+'/../index.html'),server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 const origin=()=>'http://127.0.0.1:'+server.address().port;
 try{
  browser=await playwright.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||await chromium.executablePath(),args:chromium.args,headless:true});
  const context=await browser.newContext(),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.goto(origin());await page.waitForFunction(()=>S._bootReady||S._bootError,null,{timeout:60000});
  const n=10000,lastModified=1700000000000;
  await page.evaluate(async({n,lastModified})=>{
   const parts=['article;brand;cost\n'];for(let i=0;i<n;i++)parts.push('A'+String(i).padStart(8,'0')+';Brand;12.5\n');
   const file=new File(parts,'resume.csv',{type:'text/csv',lastModified}),d=BrowserImportSources.database(),add=d.sources.add.bind(d.sources),put=d.sources.put.bind(d.sources),pack=BrowserImportSources.packPage;
   d.sources.add=async record=>{window.resumeSourceId=record.id;return add(record);};
   d.sources.put=async record=>{if(record.status==='ready'){window.stageProgress=record.written;await new Promise(()=>{});}return put(record);};
   BrowserImportSources.packPage=async(...args)=>{await new Promise(r=>setTimeout(r,10));return pack.apply(BrowserImportSources,args);};
   window.stageDone=BrowserImportSources.exclusive(()=>BrowserImportSources.stage(file)).then(()=>window.stageFinished=true).catch(error=>{window.stageError=String(error&&error.message||error);});
  },{n,lastModified});
  await page.waitForFunction(()=>window.stageProgress>=1000,null,{timeout:30000,polling:20});
  const interrupted=await page.evaluate(async()=>{const s=await BrowserImportSources.database().sources.get(window.resumeSourceId);return {id:s.id,written:s.written,total:s.total,resume:s.resume};});
  assert(interrupted.written>0&&interrupted.written<=n,JSON.stringify(interrupted));assert.strictEqual(interrupted.total,interrupted.written);assert.strictEqual(interrupted.resume,'pages-v1');
  // A real navigation destroys the parser/closures before its catch cleanup.
  await page.reload({waitUntil:'load'});await page.waitForFunction(()=>S._bootReady||S._bootError,null,{timeout:60000});
  const resumed=await page.evaluate(async({n,lastModified,id})=>{
   if(S._bootError)throw Error(JSON.stringify(S._bootError));
   const before=await BrowserImportSources.database().sources.get(id);if(!before||before.status!=='loading'||before.written<1000)throw Error('loading journal did not survive reload');
   const parts=['article;brand;cost\n'];for(let i=0;i<n;i++)parts.push('A'+String(i).padStart(8,'0')+';Brand;12.5\n');
   const file=new File(parts,'resume.csv',{type:'text/csv',lastModified});
   await BrowserImportSources.exclusive(()=>BrowserImportSources.stage(file,{resumeId:id}));
   await Import.read({name:'resume.csv'},id);
   if(S.pending.body.length!==n)throw Error('resumed source length '+S.pending.body.length);const sourceRows=S.pending.body.length;
   const fields=['article','brand','cost'];S.pending.map=S.pending.headers.map((src,i)=>({src,field:fields[i],target:src,type:fields[i]==='cost'?'num':'text',enabled:true}));
   Import.normalize();document.querySelector('#impKey').value='article+brand';document.querySelector('#impMode').value='upsert';document.querySelector('#impEnrichRelated').checked=false;
   await Import.apply();if(S.rows.length!==n)throw Error('Apply after resume changed row count');
   const tail=await BrowserImportSources.page(id,n-1,1);if(tail[0][0]!=='A'+String(n-1).padStart(8,'0'))throw Error('resumed tail mismatch');
   const diagnostics=BrowserDiagnostics.read();if(!diagnostics.some(e=>e.stage==='source-pages')||!diagnostics.some(e=>e.stage==='boot-start'))throw Error('crash breadcrumbs did not survive reload');
   return {rows:S.rows.length,written:before.written,sourceRows,diagnostics:diagnostics.length,last:S.rows[n-1].article};
  },{n,lastModified,id:interrupted.id});
  assert.strictEqual(resumed.rows,n);assert.strictEqual(resumed.sourceRows,n);assert(resumed.diagnostics>0&&resumed.diagnostics<=40);
  await page.reload({waitUntil:'load'});await page.waitForFunction(()=>S._bootReady||S._bootError,null,{timeout:60000});
  const reopened=await page.evaluate(n=>{
   if(S._bootError||S.rows.length!==n)throw Error('exact reopen after resumed Apply failed');
   for(let i=0;i<n;i++){const row=S.rows[i];if(row.article!=='A'+String(i).padStart(8,'0')||row.brand!=='Brand'||row.cost!==12.5)throw Error('reopened row mismatch '+i);}
   return {rows:S.rows.length,last:S.rows[n-1].article};
  },n);assert.strictEqual(reopened.rows,n);

  // Web Locks: a second tab must fail fast instead of adding another heavy peak.
  await page.evaluate(()=>{window.heavyHeld=false;window.heavyDone=BrowserImportSources.exclusive(()=>{window.heavyHeld=true;return new Promise(resolve=>{window.releaseHeavy=()=>{window.heavyHeld=false;resolve();};});});});
  await page.waitForFunction(()=>window.heavyHeld===true);
  const second=await context.newPage();await second.goto(origin());await second.waitForFunction(()=>S._bootReady||S._bootError,null,{timeout:60000});
  const conflict=await second.evaluate(async()=>{try{await BrowserImportSources.exclusive(()=>{});return '';}catch(error){return String(error&&error.message||error);}});
  assert(/другой вкладке/.test(conflict),conflict);await second.close();
  await page.evaluate(()=>window.releaseHeavy());await page.evaluate(()=>window.heavyDone);
  assert.deepStrictEqual(errors,[]);console.log(JSON.stringify({interrupted,resumed,reopened,heavyTabConflict:true,diagnosticsPersisted:true}));
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;});
