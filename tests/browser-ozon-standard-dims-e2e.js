// Chromium: реальный просмотрщик 869 оценок, фильтры/CSV и границы matching.
'use strict';
const fs=require('fs'),http=require('http'),assert=require('assert');
const {chromium:pw}=require('playwright-core'),ch=require('@sparticuz/chromium');

(async()=>{
  const html=fs.readFileSync(__dirname+'/../index.html');
  const server=http.createServer((q,r)=>{r.setHeader('Content-Type','text/html; charset=utf-8');r.end(html);});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try {
    browser=await pw.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||await ch.executablePath(),args:ch.args,headless:true});
    const page=await browser.newPage({acceptDownloads:true});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.waitForFunction(()=>S._bootReady||S._bootError,undefined,{timeout:120000});
    const bootError=await page.evaluate(()=>S._bootError);if(bootError)throw Error(bootError);

    const matching=await page.evaluate(()=>{
      const direct=StdDims.match({ozon_type:'Маховик одномассовый',name:'Маховик одномассовый'},false);
      const old=StdDims.match({name:'Маховик одномассовый'},false);
      const conflict=StdDims.match({ozon_type:'Хомут выхлопной системы'},false);
      const resolved=StdDims.match({ozon_type:'Хомут выхлопной системы',category:'Впуск, турбонаддув и выпуск'},false);
      return {count:OZON_STD_DIMS.length,oldCount:STD_DIMS.length,directId:direct.std.id,directWeight:direct.std.wt,
        oldWeight:old.std.wt,conflict:conflict.status,variants:conflict.choices.map(x=>x.std.id),resolvedId:resolved.std.id};
    });
    assert.deepStrictEqual(matching,{count:869,oldCount:1789,directId:'AP-0018',directWeight:9.38,oldWeight:7,
      conflict:'ambiguous',variants:['AP-0138','AP-0553'],resolvedId:'AP-0138'});

    await page.evaluate(()=>UI.go('cats'));
    await page.locator('#ozonStdDimsReferenceBtn').click();
    await page.waitForSelector('#mOzonStdDims.on',{state:'visible'});
    assert.strictEqual(await page.locator('#ozonStdDimsTbody tr').count(),300,'первая отрисовка не ограничена 300 строками');
    assert(/869/.test(await page.locator('#ozonStdDimsCount').innerText()));
    assert(/не официальные константы Ozon/.test(await page.locator('#mOzonStdDims').innerText()));

    await page.locator('#ozonStdDimsSearch').fill('AP-0018');
    await page.waitForFunction(()=>document.querySelectorAll('#ozonStdDimsTbody tr').length===1);
    const row=await page.locator('#ozonStdDimsTbody tr').innerText();
    assert(/AP-0018/.test(row)&&/Маховик одномассовый/.test(row),row);
    assert(/35[.,]00×35[.,]00×8[.,]00/.test(row)&&/9[.,]38/.test(row),row);
    assert(/Оценка: заменить фактическими данными упаковки/.test(row),row);

    const downloadEvent=page.waitForEvent('download');
    await page.locator('#ozonStdDimsExport').click();
    const download=await downloadEvent,path=await download.path();
    const csv=fs.readFileSync(path,'utf8');
    assert(/AP-0018/.test(csv)&&/9[.,]38/.test(csv)&&/Оценка: заменить фактическими данными упаковки/.test(csv),'CSV потерял значения или статус');
    assert(!/AP-0019/.test(csv),'CSV содержит строки вне текущего фильтра');

    await page.locator('#ozonStdDimsSearch').fill('AP-0001');
    await page.waitForFunction(()=>document.querySelectorAll('#ozonStdDimsTbody tr').length===1);
    assert(/Выше общего предела/.test(await page.locator('#ozonStdDimsTbody tr').innerText()),'потеряно предупреждение AP-0001');
    await page.locator('#ozonStdDimsSearch').fill('');
    await page.locator('#ozonStdDimsCategory').selectOption({label:'Двигатель и комплектующие'});
    const categoryFilter=await page.evaluate(()=>({selected:document.querySelector('#ozonStdDimsCategory').value,
      count:OzonStdDimsUI.filtered().length,valid:OzonStdDimsUI.filtered().every(x=>x.cat==='Двигатель и комплектующие')}));
    assert(categoryFilter.count>0&&categoryFilter.valid,'фильтр категории вернул чужие строки');

    const applied=await page.evaluate(()=>{
      const p={article:'OZON-ESTIMATE',name:'Маховик одномассовый',ozon_type:'Маховик одномассовый',category:'',category_type:'',
        weight:12,length:0,width:0,height:0,volume:0,dimensionAnomalyBlocked:true,_sources:{}};
      const plan=StdDimsApply.plan(false,[p]);
      const changed=StdDimsApply.applyToRow(plan.exact[0],'exact');
      return {changed,weight:p.weight,length:p.length,referenceId:p._stdDimsApplied.referenceId,estimated:p._stdDimsApplied.estimated};
    });
    assert.deepStrictEqual(applied,{changed:['length','width','height'],weight:12,length:35,referenceId:'AP-0018',estimated:true});
    assert.strictEqual(errors.length,0,errors.join('\n'));
    console.log(JSON.stringify({entries:matching.count,renderedInitially:300,search:'AP-0018',downloadFiltered:true,
      warningVisible:'AP-0001',categoryFilter:categoryFilter.count,preservedWeight:12,pageErrors:0}));
  } finally {
    if(browser)await browser.close();
    await new Promise(r=>server.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
