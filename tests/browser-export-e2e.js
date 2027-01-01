// Real UI clicks + actual Chromium downloads, including failed/hung persistence.
const fs=require('fs'),http=require('http'),assert=require('assert');
const {chromium:pw}=require('playwright-core'),ch=require('@sparticuz/chromium');
(async()=>{
 const html=fs.readFileSync(__dirname+'/../index.html'),server=http.createServer((q,r)=>{r.setHeader('Content-Type','text/html; charset=utf-8');r.end(html)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await pw.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||await ch.executablePath(),args:ch.args,headless:true});
  const page=await browser.newPage({acceptDownloads:true}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(['error','warn'].includes(m.type()))console.log('browser:',m.text())});
  await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>S._bootReady||S._bootError);
  const n=Number(process.env.EXPORT_ROWS||1000);
  await page.evaluate(n=>{
   if(S._bootError)throw Error(S._bootError);
   window.showSaveFilePicker=undefined; // Exercise portable Blob/download path.
   S.rows=Array.from({length:n},(_,i)=>({id:i+1,article:String(i).padStart(8,'0'),brand:'Brand',name:'Товар '+i,cost:12.5,custom:{extra:'исходное😀'},oe_numbers:'OE'+i}));
   S.view=S.rows;S._econPending=true;S.settings.ueWorkflowStage='calculated';S.settings.exportExclusions=false;S.settings.importLightMode=false;S._cacheWriteError='injected conflict';S._catalogConflict=true;
   _persistDirty=true;_persistPending=1;window.persistAttempts=0;
   persistNow=()=>{window.persistAttempts++;return new Promise(()=>{})};
   ensureEconomicsFor=()=>{throw Error('input-only export must not calculate economics')};
   Exp.activeMps();Exp.pick=Object.fromEntries(exportCatalog().map(c=>[c.k,['article','oe_norm_slash'].includes(c.k)]));
  },n);
  async function open(format){await page.evaluate(()=>Exp.open());await page.selectOption('#expFmt',format);await page.selectOption('#expScope','all');if(format==='csv')await page.selectOption('#expEnc','utf8')}
  async function download(action){const event=page.waitForEvent('download',{timeout:180000});await action();const file=await event.catch(async e=>{console.log(await page.locator('#toasts').innerText());console.log(await page.evaluate(()=>({onclick:document.querySelector('#expRun').onclick?.toString(),disabled:document.querySelector('#expRun').disabled,attempts:persistAttempts,errors:window.__errors,rows:S.rows.length,trace:window.trace,progress:document.querySelector('#prMsg').textContent})));throw e});assert.equal(await file.failure(),null);return {name:file.suggestedFilename(),bytes:fs.readFileSync(await file.path())}}
  await open('xlsx');const csv=await download(()=>page.click('#expRunCsv'));assert(csv.name.endsWith('.csv'));assert.equal(csv.bytes.toString('utf8').trim().split('\r\n').length,n+1);assert(csv.bytes.toString('utf8').includes(String(n-1).padStart(8,'0')));
  await page.waitForFunction(()=>!document.querySelector('#expRun').disabled);assert.equal(await page.evaluate(()=>persistAttempts),0);
  // XLSX is a real ZIP workbook; read it with shipped SheetJS, not a mock.
  await open('csv');const xlsx=await download(()=>page.click('#expRun'));assert(xlsx.name.endsWith('.xlsx'));assert.equal(xlsx.bytes.readUInt16LE(0),0x4b50);
  const readback=await page.evaluate(bytes=>{const wb=XLSX.read(new Uint8Array(bytes),{type:'array'});const rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true});return {count:rows.length,first:rows[1][0],last:rows[rows.length-1][0],allArticles:rows.slice(1).every((row,i)=>row[0]===String(i).padStart(8,'0'))}},Array.from(xlsx.bytes));
  assert.equal(readback.count,n+1);assert(readback.allArticles);assert.equal(readback.first,'00000000');assert.equal(readback.last,String(n-1).padStart(8,'0'));
  await page.waitForFunction(()=>!document.querySelector('#expRun').disabled);
  // Long normalized OE: actual confirmation dialog and CSV download.
  const expected=await page.evaluate(()=>{const long=Array.from({length:9000},(_,i)=>'LONG'+String(i).padStart(5,'0')).join(' / ');
   S.rows[0].oe_numbers=long;bumpVersion(); /* путь реальной правки: версия каталога растёт, кэш предупреждения пересчитывается */
   return normalizedOeForExport(S.rows[0])});assert(expected.length>32767);
  await open('xlsx');const longCsv=await download(()=>page.click('#expRunCsv'));assert(longCsv.name.endsWith('.csv'));assert(longCsv.bytes.toString('utf8').includes(expected));
  await page.waitForFunction(()=>!document.querySelector('#expRun').disabled);
  /* v12.9.205: длинная ячейка больше не отменяет XLSX и не спрашивает
     подтверждения через mGen. Предупреждение стоит в самом окне выгрузки
     (с кнопкой CSV), а XLSX собирается с видимой пометкой «сокращено». */
  await open('xlsx');
  await page.waitForFunction(()=>{const b=document.querySelector('#expLongTextNotice');return b&&!b.hidden&&b.innerText.includes('32767')});
  /* Ужатый файл не скачиваем: 1000 строк × сокращённый OE — лишние секунды.
     Достаточно, что диалога нет и пометка о сокращении видна в самом окне.
     Содержимое сокращённой ячейки проверяет клиентский
     export-xlsx-long-text-client.js — там это стоит миллисекунды. */
  assert(!await page.locator('#mGen').evaluate(el=>el.classList.contains('on')),'диалог подтверждения больше не открывается');
  await page.waitForFunction(()=>!document.querySelector('#expRun').disabled);
  const fallback=await download(()=>page.click('#expLongTextToCsv'));assert(fallback.name.endsWith('.csv'));assert(fallback.bytes.toString('utf8').includes(expected));
  await page.waitForFunction(()=>!document.querySelector('#expRun').disabled);
  // Automatic click might be blocked by browser policy: ready URL still works
  // after the old 800ms lifetime and lets the user click a real visible link.
  await page.waitForTimeout(1200);const retry=await download(()=>page.locator('a[download]').last().click());assert.deepEqual(retry.bytes,fallback.bytes);
  // v12.9.187: original OE columns need the same protection as the normalized
  // export-only list. Real OZON.csv had 41,066 characters in oe_numbers/oe_norm.
  await page.evaluate(()=>{Exp.pick=Object.fromEntries(exportCatalog().map(c=>[c.k,['article','oe_numbers','oe_norm'].includes(c.k)]))});
  await open('xlsx');
  await page.waitForFunction(()=>{const b=document.querySelector('#expLongTextNotice');return b&&!b.hidden&&b.innerText.includes('32767')&&b.innerText.includes('OE-номера')});
  const originalFallback=await download(()=>page.click('#expLongTextToCsv'));assert(originalFallback.name.endsWith('.csv'));assert(originalFallback.bytes.toString('utf8').includes(expected));
  await page.waitForFunction(()=>!document.querySelector('#expRun').disabled);
  /* Закрытие окна выгрузки по-прежнему ничего не публикует: файла нет,
     каталог не изменился. Раньше здесь отменялся диалог mGen — его больше нет. */
  let unexpected=0;const observe=()=>unexpected++;page.on('download',observe);
  await open('xlsx');await page.locator('#mExport [data-close]').first().click();
  await page.waitForFunction(()=>!document.querySelector('#mExport').classList.contains('on'));assert.equal(unexpected,0);page.off('download',observe);
  // Failure also keeps modal open, restores the button and does not clear data.
  await page.evaluate(()=>{window.savedCsv=Exp.csvAsync;Exp.csvAsync=async()=>{throw Error('injected export failure')}});
  await open('csv');await page.click('#expRunCsv');await page.waitForFunction(()=>!document.querySelector('#expRun').disabled);
  assert(await page.locator('#mExport').evaluate(el=>el.classList.contains('on')));assert.equal(await page.evaluate(()=>S.rows.length),n);
  await page.evaluate(()=>{Exp.csvAsync=window.savedCsv});
  // Values-only XLSX has the same Excel limit; do not silently truncate it.
  await page.evaluate(()=>{document.querySelector('#mExport').classList.remove('on');UI.go('export');document.querySelector('#exportPanelData').style.display='block';document.querySelector('#dataExportFormat').value='xlsx'});
  /* v12.9.205: и здесь нет диалога mGen — XLSX собирается, длинная ячейка
     сокращается с пометкой, а полный список забирает CSV. */
  const values=await download(()=>page.click('#dataExportRun'));assert(values.name.endsWith('.xlsx'));
  /* Считаем по всем ячейкам листа: важно, что длинный OE не потерялся молча,
     а несёт видимую пометку. Привязка к номеру строки хрупкая — SheetJS
     нумерует строки листа с нуля, а у нас есть шапка. */
  const valuesCut=await page.evaluate(bytes=>{const wb=XLSX.read(new Uint8Array(bytes),{type:'array'});
   const rows=XLSX.utils.sheet_to_json(wb.Sheets['Данные'],{header:1,raw:true,defval:''});
   let n=0;for(const r of rows)for(const v of r)if(typeof v==='string'&&v.includes('сокращено до'))n++;
   return n},Array.from(values.bytes));
  assert.equal(valuesCut,1,'в листе «Данные» ровно одна сокращённая ячейка с пометкой');
  await page.waitForFunction(()=>!document.querySelector('#dataExportRun').disabled);
  /* Полный текст забирает CSV-кнопка выгрузки «без расчётов». */
  const valuesCsv=await download(()=>page.click('#dataExportRunCsv'));assert(valuesCsv.name.endsWith('.csv'));assert(valuesCsv.bytes.toString('utf8').includes('LONG08999'));
  await page.waitForFunction(()=>!document.querySelector('#dataExportRunCsv').disabled);
  // v12.9.181: a real UI click chooses the destination BEFORE preparation.
  // OPFS is poisoned: success proves both formats never touch browser quota.
  await page.evaluate(()=>{
   S.rows[0].oe_numbers='OE0';bumpVersion();
   window.__direct={current:null,opfs:0,pickers:0,order:[]};
   BrowserExportSpool.create=async()=>{window.__direct.opfs++;throw new DOMException('injected quota','QuotaExceededError')};
   const guard=exportGuard;exportGuard=async(...args)=>{window.__direct.order.push('guard');return guard(...args)};
   window.showSaveFilePicker=async options=>{
    const d=window.__direct;d.pickers++;d.order.push('picker');
    const run=d.current={parts:[],closed:0,aborts:0,file:null,name:options.suggestedName};
    return {createWritable:async()=>({
     write:async part=>{if(part instanceof Blob)run.parts.push(new Uint8Array(await part.arrayBuffer()));else if(ArrayBuffer.isView(part))run.parts.push(new Uint8Array(part.buffer.slice(part.byteOffset,part.byteOffset+part.byteLength)));else run.parts.push(new TextEncoder().encode(String(part)))},
     close:async()=>{run.closed++},abort:async()=>{run.aborts++}
    }),getFile:async()=>run.file=new File(run.parts,run.name)};
   };
  });
  await open('csv');await page.click('#expRunCsv');
  await page.waitForFunction(()=>window.__direct.current?.closed===1&&!document.querySelector('#expRun').disabled);
  const directCsv=await page.evaluate(async()=>({text:await window.__direct.current.file.text(),name:window.__direct.current.name,aborts:window.__direct.current.aborts,opfs:window.__direct.opfs,order:window.__direct.order}));
  assert(directCsv.name.endsWith('.csv'));assert.equal(directCsv.aborts,0);assert.equal(directCsv.opfs,0);assert.deepEqual(directCsv.order.slice(0,2),['picker','guard']);assert(directCsv.text.includes(String(n-1).padStart(8,'0')));
  await open('xlsx');await page.click('#expRun');
  await page.waitForFunction(()=>window.__direct.current?.closed===1&&!document.querySelector('#expRun').disabled);
  const directXlsx=await page.evaluate(async()=>{const d=window.__direct,bytes=new Uint8Array(await d.current.file.arrayBuffer()),wb=XLSX.read(bytes,{type:'array'}),rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true});return {name:d.current.name,count:rows.length,last:rows[rows.length-1][0],aborts:d.current.aborts,opfs:d.opfs,signature:bytes[0]+bytes[1]*256}});
  assert(directXlsx.name.endsWith('.xlsx'));assert.equal(directXlsx.signature,0x4b50);assert.equal(directXlsx.count,n+1);assert.equal(directXlsx.last,String(n-1).padStart(8,'0'));assert.equal(directXlsx.aborts,0);assert.equal(directXlsx.opfs,0);
  assert.equal(await page.evaluate(()=>persistAttempts),0);assert.equal(errors.length,0,errors.join('\n'));
  console.log(JSON.stringify({rows:n,csvBytes:csv.bytes.length,xlsxBytes:xlsx.bytes.length,xlsxReadback:readback,longOeLength:expected.length,overflowCsvBytes:fallback.bytes.length,originalOeCsvBytes:originalFallback.bytes.length,manualRetry:true,declineKeepsModal:true,valuesOnlyCsv:true,directCsv:true,directXlsx:true,opfsCallsUnderQuota:0,persistAttempts:0}));
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
