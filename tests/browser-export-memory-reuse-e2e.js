// Real Chromium: unchanged light-mode catalog must reuse economics across exports.
// Forced memory pressure must still release it and recalculate on demand.
const fs=require('fs'),http=require('http'),assert=require('assert');
const {chromium:pw}=require('playwright-core'),ch=require('@sparticuz/chromium');
(async()=>{
 const html=fs.readFileSync(__dirname+'/../index.html'),server=http.createServer((q,r)=>{r.setHeader('Content-Type','text/html;charset=utf-8');r.end(html)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await pw.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||await ch.executablePath(),args:ch.args,headless:true});
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await page.goto('http://127.0.0.1:'+server.address().port+'/#export');await page.waitForFunction(()=>S._bootReady||S._bootError,null,{timeout:60000});
  const n=Number(process.env.E2E_ROWS||1200);
  const result=await page.evaluate(async n=>{
   if(S._bootError)throw Error(String(S._bootError));
   S.rows=Array.from({length:n},(_,i)=>({id:i+1,article:'A'+String(i).padStart(8,'0'),brand:'Brand',name:'Товар '+i,category:'Детали',cost:12.5,price:100+i%50,stock:10,sales:2,weight:1,length:20,width:10,height:5,custom:{}}));
   S.view=S.rows;S.custom=[];S._econPending=true;S.settings.ueWorkflowStage='enriched';S.settings.importLightMode=true;S.settings.exportExclusions=false;S.settings.autoCategoryByName=false;S.settings.activeMarketplace='OZON';
   _persistDirty=false;_persistPending=0;S._catalogConflict=false;S._cacheWriteError='';
   const trace={pipeline:0,release:0},pipeline=runPipeline,release=releaseEconomics;
   runPipeline=function(...args){trace.pipeline++;return pipeline(...args)};
   releaseEconomics=function(...args){trace.release++;return release(...args)};
   const files=[];
   window.showSaveFilePicker=async options=>{
    const rec={name:options.suggestedName,parts:[],writes:0,closed:0,aborts:0,file:null};files.push(rec);
    return{createWritable:async()=>({
     write:async part=>{rec.writes++;if(part instanceof Blob)rec.parts.push(new Uint8Array(await part.arrayBuffer()));else if(ArrayBuffer.isView(part))rec.parts.push(new Uint8Array(part.buffer.slice(part.byteOffset,part.byteOffset+part.byteLength)));else if(part instanceof ArrayBuffer)rec.parts.push(new Uint8Array(part));else rec.parts.push(new TextEncoder().encode(String(part)))},
     close:async()=>{rec.closed++},abort:async()=>{rec.aborts++}
    }),getFile:async()=>rec.file=new File(rec.parts,rec.name)};
   };
   Exp.activeMps();Exp.pick=Object.fromEntries(exportCatalog().map(c=>[c.k,['article','brand','cost','price','netProfit'].includes(c.k)]));
   await document.querySelector('#btnRecalcAll').onclick();
   const state=()=>({pipeline:trace.pipeline,release:trace.release,pending:!!S._econPending});
   async function run(format){
    Exp.open();document.querySelector('#expFmt').value=format;document.querySelector('#expScope').value='all';
    const before=files.length,completed=await Exp.run(),rec=files[before];
    if(completed!==true||!rec?.file||rec.closed!==1||rec.aborts)throw Error('export '+format+' failed: '+document.querySelector('#toasts').innerText);
    return rec;
   }
   const first=await run('csv'),afterFirst=state();
   if(afterFirst.pipeline!==1||afterFirst.release!==0||afterFirst.pending)throw Error('first export did not retain economics: '+JSON.stringify(afterFirst));
   const second=await run('xlsx'),afterSecond=state();
   if(afterSecond.pipeline!==1||afterSecond.release!==0||afterSecond.pending)throw Error('unchanged second export recalculated/released: '+JSON.stringify(afterSecond));
   UI.go('unit');await new Promise(r=>setTimeout(r,250));const afterNavigation=state();
   if(afterNavigation.pipeline!==1)throw Error('unchanged navigation recalculated: '+JSON.stringify(afterNavigation));
   const pressureLevel=MemGuard.pressureLevel;MemGuard.pressureLevel=()=>2;
   await Exp._releaseAfterExport();MemGuard.pressureLevel=pressureLevel;
   const pressured=state();if(pressured.release!==1||!pressured.pending)throw Error('forced pressure did not release economics: '+JSON.stringify(pressured));
   S.settings.ueWorkflowStage='enriched';await document.querySelector('#btnRecalcAll').onclick();
   const third=await run('csv'),afterRecovery=state();
   if(afterRecovery.pipeline!==2||afterRecovery.release!==1||afterRecovery.pending)throw Error('on-demand recovery is wrong: '+JSON.stringify(afterRecovery));
   const firstText=await first.file.text(),thirdText=await third.file.text(),last='A'+String(n-1).padStart(8,'0');
   if(!firstText.includes(last)||!thirdText.includes(last))throw Error('CSV lost last article');
   const bytes=new Uint8Array(await second.file.arrayBuffer()),wb=XLSX.read(bytes,{type:'array'}),sheet=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true});
   if(bytes[0]+bytes[1]*256!==0x4b50||sheet.length!==n+1||sheet.at(-1)?.[0]!==last)throw Error('XLSX readback mismatch');
   return{rows:n,files:files.map(r=>({name:r.name,bytes:r.file.size,writes:r.writes,closed:r.closed,aborts:r.aborts})),afterFirst,afterSecond,afterNavigation,pressured,afterRecovery,xlsxRows:sheet.length,last};
  },n);
  assert.equal(errors.length,0,errors.join('\n'));console.log(JSON.stringify(result));
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
