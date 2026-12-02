// Реальный UI массового редактирования аномалий: импорт → scan → preview →
// отмена/подтверждение → pipeline/IndexedDB → reload. Без прямого вызова apply().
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
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
    const boot=async()=>{
      await page.waitForFunction(()=>S._bootReady||S._bootError,undefined,{timeout:120000});
      const error=await page.evaluate(()=>S._bootError);if(error)throw Error(error);
    };
    await page.goto('http://127.0.0.1:'+server.address().port);await boot();
    const csv='\uFEFFАртикул;Бренд;Название;Вес в упаковке, кг;Длина, см;Ширина, см;Высота, см;Вес товара без упаковки, кг;Цена;Себестоимость\r\n'+
      'A-BULK;Brand;Деталь A;5000;2000;1000;500;0,5;1000;500\r\n'+
      'B-BULK;Brand;Деталь B;2;20;10;5;5;1000;500\r\n'+
      'C-BULK;Brand;Деталь C;1;10;10;10;5;1000;500\r\n';
    await page.evaluate(async csv=>{
      await Import.read(new File([csv],'anomaly-bulk.csv',{type:'text/csv;charset=utf-8'}));
      Import.normalize();Import.render();document.querySelector('#impKey').value='article+brand';
      await Import.apply();
    },csv);
    assert.strictEqual(await page.evaluate(()=>S.rows.length),3,'импортированы не все строки');
    await page.evaluate(()=>{AnomalyDetector.scan();UI.go('anomaly');});
    assert.strictEqual(await page.evaluate(()=>AnomalyDetector.found.length),3,'не все аномалии найдены');

    /* Существующий applyFix содержит одно подтверждение: новая кнопка не должна
       добавлять второе и обязана называть полный, а не selected-only scope. */
    const heuristicDialogs=[];
    const onHeuristicDialog=async d=>{heuristicDialogs.push(d.message());await d.dismiss();};
    page.on('dialog',onHeuristicDialog);
    await page.locator('#btnAnomalyFixAll').click();await page.waitForTimeout(500);
    page.off('dialog',onHeuristicDialog);
    assert.strictEqual(heuristicDialogs.length,1,'эвристика для всех показала не одно подтверждение');
    assert(/всем подходящим/.test(heuristicDialogs[0]),'в подтверждении неверный scope: '+heuristicDialogs[0]);
    assert.strictEqual(await page.evaluate(()=>S.rows.find(p=>p.article==='A-BULK').weight),5000,'отмена эвристики изменила каталог');

    await page.locator('#btnAnomalyBulkEdit').click();
    await page.waitForSelector('#mGen.on #anomalyBulkSummary',{state:'visible'});
    assert(await page.locator('#mgApply').isDisabled(),'пустая форма должна быть неактивна');
    const before=await page.evaluate(()=>JSON.stringify(S.rows));
    await page.locator('#anomalyBulkUnit').selectOption('mm');
    await page.locator('#anomalyBulkweight').fill('1');
    await page.locator('#anomalyBulklength').fill('100');
    await page.locator('#anomalyBulkwidth').fill('100');
    await page.locator('#anomalyBulkheight').fill('100');
    await page.waitForFunction(()=>/будет изменено:\s*2/.test(document.querySelector('#anomalyBulkSummary').innerText));
    const summary=await page.locator('#anomalyBulkSummary').innerText();
    assert(/Всего аномалий:\s*3/.test(summary),summary);
    assert(/будет изменено:\s*2/.test(summary),summary);
    assert(/уже совпадают:\s*1/.test(summary),summary);
    assert(/Выйдут из карантина:\s*1/.test(summary),summary);
    assert(/останутся с нарушениями:\s*1/.test(summary),summary);
    assert.strictEqual(await page.evaluate(()=>JSON.stringify(S.rows)),before,'preview изменил реальный каталог');
    assert.strictEqual(await page.locator('#anomalyBulkPreview tbody tr').count(),2,'preview показывает не все изменяемые строки');

    /* askConfirm использует тот же mGen и Promise, не window.confirm. Первый
       клик лишь открывает подтверждение; закрытие обязано отменить операцию. */
    await page.locator('#mgApply').click();
    await page.waitForFunction(()=>document.querySelector('#mgTitle').textContent==='Изменить все аномальные весогабариты?');
    assert(/2 SKU из 3/.test(await page.locator('#mgBody').innerText()),'в подтверждении нет числа SKU');
    assert.strictEqual(await page.evaluate(()=>JSON.stringify(S.rows)),before,'запись началась до подтверждения');
    await page.locator('#mGen .mhead [data-close]').click();
    await page.waitForFunction(()=>!AnomalyBulkEdit.busy&&!document.querySelector('#mGen').classList.contains('on'));
    assert.strictEqual(await page.evaluate(()=>JSON.stringify(S.rows)),before,'отмена массовой правки изменила каталог');

    /* Отмена закрывает mGen: повторяем ввод и подтверждаем уже второй кнопкой. */
    await page.locator('#btnAnomalyBulkEdit').click();
    await page.locator('#anomalyBulkUnit').selectOption('mm');
    await page.locator('#anomalyBulkweight').fill('1');
    await page.locator('#anomalyBulklength').fill('100');
    await page.locator('#anomalyBulkwidth').fill('100');
    await page.locator('#anomalyBulkheight').fill('100');
    await page.waitForFunction(()=>!document.querySelector('#mgApply').disabled);
    await page.locator('#mgApply').click();
    await page.waitForFunction(()=>document.querySelector('#mgTitle').textContent==='Изменить все аномальные весогабариты?');
    await page.locator('#mgApply').click();
    await page.waitForFunction(()=>!AnomalyBulkEdit.busy && !document.querySelector('#mGen').classList.contains('on'),undefined,{timeout:180000}).catch(async e=>{
      console.error(await page.locator('#toasts').innerText().catch(()=>''));throw e;
    });
    const changed=await page.evaluate(()=>S.rows.map(p=>({
      article:p.article,weight:p.weight,length:p.length,width:p.width,height:p.height,volume:p.volume,
      blocked:!!p.dimensionAnomalyBlocked,ack:p.dimensionAnomalyAck||null,
      source:p._sources&&p._sources.weight||null,net:p.net_weight,
    })));
    const by=Object.fromEntries(changed.map(p=>[p.article,p]));
    for(const article of ['A-BULK','B-BULK']) {
      const p=by[article];
      assert.deepStrictEqual([p.weight,p.length,p.width,p.height,p.volume],[1,10,10,10,1],article+' канонические значения');
      assert.strictEqual(p.ack,null,article+' получил автоматическое acknowledgement');
      assert(p.source&&p.source.manualBulk===true,article+' потерял источник массовой правки');
    }
    assert.strictEqual(by['A-BULK'].blocked,false,'A-BULK не вышел из карантина');
    assert.strictEqual(by['B-BULK'].blocked,true,'B-BULK с net>gross не должен выйти из карантина');
    assert.strictEqual(by['C-BULK'].weight,1,'C-BULK уже совпадал, но значение изменилось');
    assert.strictEqual(by['C-BULK'].source,null,'C-BULK получил ложный источник без изменения');

    await page.locator('#btnAnomalyScan').click();
    await page.waitForFunction(()=>S._pipeActive===0&&AnomalyDetector.found.length===2,undefined,{timeout:180000});
    const remaining=await page.evaluate(()=>AnomalyDetector.found.map(f=>f.p.article).sort());
    assert.deepStrictEqual(remaining,['B-BULK','C-BULK'],'после повторного сканирования неверный список');

    /* persistNow уже дождался pipeline. Reload проверяет не только память, но и
       восстановленный карантин как область кнопки до нового сканирования. */
    await page.reload();await boot();
    const restored=await page.evaluate(()=>({
      rows:S.rows.map(p=>({article:p.article,weight:p.weight,length:p.length,blocked:!!p.dimensionAnomalyBlocked})),
      found:AnomalyDetector.found.length,scope:AnomalyBulkEdit.scope().map(p=>p.article).sort(),
    }));
    const a=restored.rows.find(p=>p.article==='A-BULK');
    assert(a&&a.weight===1&&a.length===10&&!a.blocked,'исправление не сохранилось после reload');
    assert.deepStrictEqual(restored.scope,['B-BULK','C-BULK'],'восстановленный карантин не попал в массовый scope');
    assert.strictEqual(errors.length,0,errors.join('\n'));
    console.log(JSON.stringify({imported:3,previewChanged:2,already:1,released:1,stillBlocked:2,canonical:'1 kg / 10 cm',persistedAfterReload:true,pageErrors:0}));
  } finally {
    if(browser)await browser.close();
    await new Promise(r=>server.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
