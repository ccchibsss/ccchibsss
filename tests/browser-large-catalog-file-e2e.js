// Real Chromium regression for the embedded SQLite path under file://.
// Optional dependencies, kept outside the repository:
// npm install --prefix .arena/browser-tests playwright-core@1.58.2 @sparticuz/chromium@143.0.4 --no-save
// NODE_PATH=.arena/browser-tests/node_modules node tests/browser-large-catalog-file-e2e.js
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert');
const {chromium:playwright}=require('playwright-core');
const imported=require('@sparticuz/chromium'),chromium=imported.default||imported;
const appPath=path.resolve(__dirname,'../index.html');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'uc-large-file-'));
 const good=path.join(dir,'catalog.csv'),bad=path.join(dir,'bad.csv'),large=path.join(dir,'large.csv');let browser;
 try{
  fs.writeFileSync(good,'article;brand;name;note\nA1;B;"Помпа; водяная";"строка с ""кавычками"""\nA2;B;"Название\nв две строки";проверка\nA3;B;;тест\n');
  fs.writeFileSync(bad,'article;article\nBAD;ROW\n');
  fs.writeFileSync(large,'sku,name\n'+Array.from({length:450},(_,i)=>`S${i},"wide, ${i}"`).join('\n')+'\n');
  const profile=path.join(dir,'profile');
  const args=(chromium.args||[]).filter(arg=>arg!=='--disable-web-security');
  browser=await playwright.launchPersistentContext(profile,{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||await chromium.executablePath(),args,headless:true});
  const page=browser.pages()[0]||await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  await page.goto('file://'+appPath,{waitUntil:'domcontentloaded',timeout:90000});
  const open=async()=>{await page.evaluate(()=>{const view=document.querySelector('#v-data');view.style.display='block';document.querySelector('#btnLargeCatalog').click();});try{await page.waitForFunction(()=>/строк · показаны .* · SQLite \/ IndexedDB/.test(document.querySelector('#largeCatalogStatus')?.textContent||''),null,{timeout:30000});}catch(e){const status=await page.locator('#largeCatalogStatus').innerText().catch(()=>'<missing>');throw new Error(`large catalog init did not become ready; status=${status}; pageErrors=${errors.join(' | ')}`);}};
  await open();
  await page.locator('#largeCatalogFile').setInputFiles(good);await page.locator('#largeCatalogImport').click();
  await page.waitForFunction(()=>/3 строк/.test(document.querySelector('#largeCatalogStatus')?.textContent||''),null,{timeout:30000});
  let table=await page.locator('#largeCatalogTable tbody').innerText();
  assert(table.includes('Помпа; водяная')&&table.includes('кавычками')&&table.includes('в две строки'),'CSV quoting/multiline round-trip failed: '+table);
  // A bad replacement must roll back, not destroy the prior committed catalog.
  await page.locator('#largeCatalogFile').setInputFiles(bad);await page.locator('#largeCatalogImport').click();
  await page.waitForFunction(()=>/повторяются названия колонок/.test(document.querySelector('#largeCatalogStatus')?.textContent||''),null,{timeout:30000});
  await page.reload({waitUntil:'domcontentloaded',timeout:90000});await open();
  await page.waitForFunction(()=>/3 строк/.test(document.querySelector('#largeCatalogStatus')?.textContent||''),null,{timeout:30000});
  table=await page.locator('#largeCatalogTable tbody').innerText();
  assert(table.includes('Помпа; водяная')&&table.includes('в две строки'),'persistent IndexedDB reopen/rollback failed: '+table);
  await page.locator('#largeCatalogFile').setInputFiles(large);await page.locator('#largeCatalogImport').click();
  await page.waitForFunction(()=>/450 строк/.test(document.querySelector('#largeCatalogStatus')?.textContent||''),null,{timeout:60000});
  assert((await page.locator('#largeCatalogTable tbody').innerText()).includes('wide, 0'),'comma CSV import failed');
  await page.locator('#largeCatalogNext').click();
  await page.waitForFunction(()=>/показаны 51–100/.test(document.querySelector('#largeCatalogStatus')?.textContent||''),null,{timeout:30000});
  assert((await page.locator('#largeCatalogTable tbody').innerText()).includes('S50'),'SQL page transition failed');
  assert.deepEqual(errors,[],'browser page errors: '+errors.join('; '));
  console.log('PASS file:// Blob Worker + IndexedDB VFS + quoted/multiline and comma CSV + bounded batch/paging + reload persistence + rollback');
 }finally{await browser?.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
