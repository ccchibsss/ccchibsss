// Regression: every browser export path must bypass OPFS when it is full.
// Run with NODE_PATH pointing at playwright-core + @sparticuz/chromium.
const fs=require('fs'),http=require('http'),assert=require('assert');
const {chromium:pw}=require('playwright-core'),ch=require('@sparticuz/chromium');
(async()=>{
 const file=process.env.E2E_HTML||__dirname+'/../index.html',html=fs.readFileSync(file);
 const server=http.createServer((q,r)=>{r.setHeader('Content-Type','text/html; charset=utf-8');r.end(html)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await pw.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||await ch.executablePath(),args:ch.args,headless:true});
  const page=await browser.newPage({acceptDownloads:true}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await page.goto('http://127.0.0.1:'+server.address().port+'/#export');
  await page.waitForFunction(()=>S._bootReady||S._bootError,null,{timeout:60000});
  // UI.go('export') schedules Exp.render() 30 ms after boot. Let that initial
  // render finish before instrumenting the tab click; otherwise its bounded
  // preview races the measured click and converted is intermittently 20, not 10.
  await page.waitForFunction(()=>document.querySelector('#expSheets').children.length>0);
  await page.evaluate(()=>OzonExport.renderInView());
  const n=Number(process.env.E2E_ROWS||250);
  await page.evaluate(n=>{
   if(S._bootError)throw Error(S._bootError);
   const rows=Array.from({length:n},(_,i)=>({id:i+1,article:String(i).padStart(8,'0'),brand:'Brand',name:'Товар 😀 & < > '+i,category:'Детали',cost:12.5,price:30,weight:1,length:20,width:10,height:5,oe_numbers:'OE'+i,custom:{extra:'raw '+i}}));
   S.rows=rows;S.view=rows;S.custom=[{key:'extra',name:'Своя',type:'text'}];S.settings.exportExclusions=false;S.settings.importLightMode=false;S.settings.activeMarketplace='OZON';S._econPending=false;
   _persistDirty=false;_persistPending=0;S._catalogConflict=false;S._cacheWriteError='';
   window.__exports={history:[],current:null,opfs:0,pickers:0,directoryPickers:0,downloads:0};
   BrowserExportSpool.create=async()=>{window.__exports.opfs++;throw new DOMException('injected full OPFS','QuotaExceededError')};
   Exp.download=()=>{window.__exports.downloads++;throw Error('direct export must not trigger a second Blob download')};
   window.__makeExportHandle=name=>{
    const state=window.__exports,rec=state.current={name,parts:[],writes:0,closed:0,aborts:0,file:null};state.history.push(rec);
    return {createWritable:async()=>({
     write:async part=>{rec.writes++;if(state.failWrite){state.failWrite=false;throw Error('injected direct write failure')}if(part instanceof Blob)rec.parts.push(new Uint8Array(await part.arrayBuffer()));else if(ArrayBuffer.isView(part))rec.parts.push(new Uint8Array(part.buffer.slice(part.byteOffset,part.byteOffset+part.byteLength)));else if(part instanceof ArrayBuffer)rec.parts.push(new Uint8Array(part));else rec.parts.push(new TextEncoder().encode(String(part)))},
     close:async()=>{if(state.failClose){state.failClose=false;throw Error('injected direct close failure')}rec.closed++},abort:async()=>{rec.aborts++}
    }),getFile:async()=>rec.file=new File(rec.parts,rec.name)};
   };
   window.showSaveFilePicker=async options=>{window.__exports.pickers++;return window.__makeExportHandle(options.suggestedName)};
   window.showDirectoryPicker=async()=>{window.__exports.directoryPickers++;return{getFileHandle:async name=>window.__makeExportHandle(name)}};
   Exp.activeMps();Exp.pick=Object.fromEntries(exportCatalog().map(c=>[c.k,true]));
  },n);
  // The only preview must type/render its bounded sample, never the full selection.
  await page.evaluate(()=>{
   const prep=PyEngine.prepareOzonTyping,convert=OzonExport.rowToOzon;
   window.__previewAudit={typing:[],converted:0,before:JSON.stringify(S.rows),prep,convert};
   PyEngine.prepareOzonTyping=async function(rows){window.__previewAudit.typing.push(rows.length);return prep.call(this,rows)};
   OzonExport.rowToOzon=function(...args){window.__previewAudit.converted++;return convert.apply(this,args)};
  });
  await page.locator('[data-etab="ozon"]').click();
  await page.waitForFunction(()=>window.__previewAudit.converted===10&&document.querySelectorAll('#ozViewPreviewTable tbody tr').length===10);
  const preview=await page.evaluate(()=>{
   const a=window.__previewAudit,result={typing:a.typing,converted:a.converted,rendered:document.querySelectorAll('#ozViewPreviewTable tbody tr').length,unchanged:a.before===JSON.stringify(S.rows)};
   PyEngine.prepareOzonTyping=a.prep;OzonExport.rowToOzon=a.convert;delete window.__previewAudit;
   return result;
  });
  assert.deepEqual(preview.typing,[10]);assert.equal(preview.converted,10);assert.equal(preview.rendered,10);assert(preview.unchanged,'preview mutated catalogue');
  async function waitFile(action,label){
   await page.evaluate(()=>document.querySelector('#toasts').replaceChildren());
   const before=await page.evaluate(()=>window.__exports.history.length);
   await action();
   await page.waitForFunction(before=>{
    const d=window.__exports;if(d.history.length>before&&d.current.file)return true;
    return /Ошибка выгрузки|Ошибка · Экспорт|Экспорт данных\n/.test(document.querySelector('#toasts').innerText);
   },before,{timeout:90000,polling:250});
   const result=await page.evaluate(()=>{const d=window.__exports,r=d.current;return{pickers:d.pickers,opfs:d.opfs,downloads:d.downloads,file:r&&!!r.file,closed:r&&r.closed,aborts:r&&r.aborts,name:r&&r.name,toasts:document.querySelector('#toasts').innerText}});
   assert(result.file,label+' did not produce a direct file: '+JSON.stringify(result));
   assert.equal(result.closed,1,label+' writer close');assert.equal(result.aborts,0,label+' successful writer aborted');assert.equal(result.opfs,0,label+' touched OPFS');assert.equal(result.downloads,0,label+' duplicate download');
   return result;
  }
  async function runOzon(format,split='one'){
   await page.locator('[data-etab="ozon"]').click();
   await page.evaluate(({format,split})=>{document.querySelector('#ozViewFmt').value=format;document.querySelector('#ozViewScope').value='all';document.querySelector('#ozViewMassSplit').value=split;},{format,split});
   await page.click('#ozBtnDownload');
  }
  for(const kind of ['failWrite','failClose']){
   await page.evaluate(kind=>{window.__exports[kind]=true;document.querySelector('#toasts').replaceChildren()},kind);
   const before=await page.evaluate(()=>window.__exports.history.length);
   await runOzon('csv_utf8');
   await page.waitForFunction(before=>{const d=window.__exports;return d.history.length>before&&d.current.aborts===1&&document.querySelector('#toasts').innerText.includes('данные НЕ потеряны')},before,{timeout:30000});
   const failed=await page.evaluate(()=>{const d=window.__exports,r=d.current;return{closed:r.closed,aborts:r.aborts,file:!!r.file,opfs:d.opfs,downloads:d.downloads,rows:S.rows.length}});
   assert.deepEqual(failed,{closed:0,aborts:1,file:false,opfs:0,downloads:0,rows:n},kind);
  }
  // Post-import/recalculation rescue: dirty RAM must not force an IndexedDB save.
  await page.evaluate(()=>{_persistDirty=true});
  const csv=await waitFile(()=>runOzon('csv_utf8'),'Ozon unified CSV');assert(csv.name.endsWith('.csv'));assert(csv.toasts.includes('Каталог не записан на диск'),'dirty catalogue warning missing');
  await page.evaluate(()=>{_persistDirty=false});
  const csvText=await page.evaluate(()=>window.__exports.current.file.text());assert(csvText.includes(String(n-1).padStart(8,'0')));
  const xlsx=await waitFile(()=>runOzon('xlsx'),'Ozon unified XLSX');assert(xlsx.name.endsWith('.xlsx'));
  const ozRead=await page.evaluate(async()=>{const bytes=new Uint8Array(await window.__exports.current.file.arrayBuffer()),wb=XLSX.read(bytes,{type:'array'}),rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true});return{signature:bytes[0]+bytes[1]*256,count:rows.length,headers:OzonExport.HEADERS.length,last:rows[rows.length-1][1]}});
  assert.equal(ozRead.signature,0x4b50);assert.equal(ozRead.count,ozRead.headers+n);assert.equal(ozRead.last,String(n-1).padStart(8,'0'));
  await page.click('[data-etab="data"]');
  await page.evaluate(()=>{document.querySelector('#dataExportFormat').value='xlsx'});
  const values=await waitFile(()=>page.click('#dataExportRun'),'values-only XLSX');assert(values.name.endsWith('.xlsx'));
  const valuesRead=await page.evaluate(async()=>{const wb=XLSX.read(new Uint8Array(await window.__exports.current.file.arrayBuffer()),{type:'array'}),rows=XLSX.utils.sheet_to_json(wb.Sheets['Данные'],{header:1,raw:true});return{count:rows.length,last:rows[rows.length-1][0],econPending:S._econPending}});
  assert.equal(valuesRead.count,n+1);assert.equal(valuesRead.last,String(n-1).padStart(8,'0'));assert.equal(valuesRead.econPending,false);
  await page.evaluate(()=>{document.querySelector('#dataExportFormat').value='csv'});
  const valuesCsv=await waitFile(()=>page.click('#dataExportRunCsv'),'values-only CSV');assert(valuesCsv.name.endsWith('.csv'));
  // v12.9.205: an oversized cell no longer cancels the file — the same contract
  // as the main export. The workbook is published and the toast reports the cut.
  await page.evaluate(()=>{S.rows[0].custom.extra='x'.repeat(32768);document.querySelector('#dataExportFormat').value='xlsx';document.querySelector('#toasts').replaceChildren()});
  await page.click('#dataExportRun');
  await page.waitForFunction(()=>/сокращено 1 ячейка/.test(document.querySelector('#toasts').innerText)&&!document.querySelector('#dataExportRun').disabled,null,{timeout:30000});
  const overflow=await page.evaluate(async()=>{const d=window.__exports,r=d.current;const wb=XLSX.read(new Uint8Array(await r.file.arrayBuffer()),{type:'array'});const rows=XLSX.utils.sheet_to_json(wb.Sheets['Данные'],{header:1,raw:true});const idx=rows[0].findIndex(h=>String(h).startsWith('Своя')),cell=String(idx>=0?rows[1][idx]:'');return{closed:r.closed,aborts:r.aborts,file:!!r.file,opfs:d.opfs,downloads:d.downloads,rows:S.rows.length,text:S.rows[0].custom.extra.length,cut:cell.length<=32767&&cell.includes('сокращено до 32767')}});
  assert.deepEqual(overflow,{closed:1,aborts:0,file:true,opfs:0,downloads:0,rows:n,text:32768,cut:true});
  await page.evaluate(()=>{S.rows[0].custom.extra='raw 0'});
  // Grouped files use the same full panel and the same disk sink contract.
  await waitFile(()=>runOzon('csv_utf8','cat'),'Ozon grouped CSV');
  const final=await page.evaluate(()=>({exports:window.__exports.history.map(x=>({name:x.name,writes:x.writes,closed:x.closed,aborts:x.aborts})),opfs:window.__exports.opfs,directoryPickers:window.__exports.directoryPickers,downloads:window.__exports.downloads,rows:S.rows.length}));
  assert.equal(final.rows,n);assert.equal(final.opfs,0);assert.equal(final.directoryPickers,1);assert.equal(final.downloads,0);assert.equal(errors.length,0,errors.join('\n'));
  // Cancellation and SQL dispatch acquire no unused browser destination.
  const lifecycle=await page.evaluate(async()=>{
   const d=window.__exports,before={files:d.history.length,opfs:d.opfs,downloads:d.downloads},picker=window.showSaveFilePicker;
   window.showSaveFilePicker=async()=>{d.pickers++;throw new DOMException('cancelled by test','AbortError')};
   document.querySelector('#ozViewFmt').value='csv_utf8';document.querySelector('#ozViewMassSplit').value='one';
   await OzonExport.run();await new Promise(r=>setTimeout(r,50));
   const cancelled={files:d.history.length,opfs:d.opfs,downloads:d.downloads};
   window.showSaveFilePicker=picker;
   const mode=PyEngine.processingMode,available=PyEngine.processingAvailable,sqlExport=PyEngine.exportOzon,calls=[];
   PyEngine.processingMode=()=> 'sql';PyEngine.processingAvailable=async()=>true;PyEngine.exportOzon=async(...args)=>{calls.push(args);return true};
   let sqlPickers=0;window.showSaveFilePicker=async()=>{sqlPickers++;throw Error('SQL must not pick a browser target')};
   try{document.querySelector('#ozViewFmt').value='xlsx';await OzonExport.run();document.querySelector('#ozViewFmt').value='csv_utf8';await OzonExport.run();}finally{PyEngine.processingMode=mode;PyEngine.processingAvailable=available;PyEngine.exportOzon=sqlExport;window.showSaveFilePicker=picker;}
   return{before,cancelled,sqlPickers,calls:calls.map(x=>x[0]),after:{files:d.history.length,opfs:d.opfs,downloads:d.downloads}};
  });
  assert.deepEqual(lifecycle.cancelled,lifecycle.before);assert.deepEqual(lifecycle.after,lifecycle.before);assert.equal(lifecycle.sqlPickers,0);assert.deepEqual(lifecycle.calls,['xlsx','csv']);
  console.log(JSON.stringify({rows:n,paths:['ozon-write-failure','ozon-close-failure','ozon-unified-csv','ozon-unified-xlsx','values-xlsx','values-csv','values-xlsx-overflow','ozon-grouped-csv','picker-cancel','sql-dispatch'],...final,lifecycle}));
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
