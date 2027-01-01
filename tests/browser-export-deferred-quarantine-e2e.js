// Regression: deferred economics can newly quarantine rows. The FIRST calculated
// export must apply the same quarantine filter as every subsequent export.
// Run with NODE_PATH pointing at playwright-core + @sparticuz/chromium.
'use strict';
const fs = require('fs');
const http = require('http');
const assert = require('assert');
const { chromium: pw } = require('playwright-core');
const ch = require('@sparticuz/chromium');

(async () => {
  const html = fs.readFileSync(__dirname + '/../index.html');
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await pw.launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || await ch.executablePath(),
      args: ch.args, headless: true
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.goto('http://127.0.0.1:' + server.address().port + '/#export');
    await page.waitForFunction(() => S._bootReady || S._bootError, null, { timeout: 120000 });
    if (await page.evaluate(() => S._bootError)) throw Error(await page.evaluate(() => String(S._bootError)));

    await page.evaluate(() => {
      const rows = ['KEEP-A', 'BLOCKED-B', 'KEEP-C'].map((article, i) => ({
        id: i + 1, article, brand: 'Quarantine test', name: 'Деталь ' + i,
        category: 'Детали', cost: 10 + i, price: 30 + i,
        weight: 1, length: 20, width: 10, height: 5, custom: {}
      }));
      replaceCatalogRows(rows); S.view = S.rows; S.custom = [];
      S._econPending = true; S._volatileStorage = false;
      S.settings.exportExclusions = false; S.settings.showExcluded = true; S.settings.ueWorkflowStage='calculated';
      S.settings.importLightMode = false; S.settings.activeMarketplace = 'OZON';
      _persistDirty = false; _persistPending = 0; S._catalogConflict = false;
      S._cacheWriteError = ''; S._cacheAuxError = ''; S._hvcPersistError = '';
      document.querySelector('#expScope').value = 'all';
      document.querySelector('#expCategories').value = '';
      document.querySelector('#expDelim').value = ';';
      document.querySelector('#expEnc').value = 'utf8';
      Exp.activeMps();
      const wanted = new Set(['article', 'brand', 'cost', 'price', 'netProfit']);
      Exp.pick = Object.fromEntries(exportCatalog().map(c => [c.k, wanted.has(c.k)]));
      window.__files = [];
      window.showSaveFilePicker = async options => {
        const record = { name: options.suggestedName, parts: [], closed: 0, aborts: 0, file: null };
        window.__files.push(record);
        return {
          createWritable: async () => ({
            write: async part => {
              if (part instanceof Blob) record.parts.push(new Uint8Array(await part.arrayBuffer()));
              else if (ArrayBuffer.isView(part)) record.parts.push(new Uint8Array(part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength)));
              else if (part instanceof ArrayBuffer) record.parts.push(new Uint8Array(part));
              else record.parts.push(new TextEncoder().encode(String(part)));
            },
            close: async () => { record.closed++; },
            abort: async () => { record.aborts++; }
          }),
          getFile: async () => { record.file = new File(record.parts, record.name); return record.file; }
        };
      };
      const ensure = ensureEconomicsFor;
      window.__econCalls = 0;
      ensureEconomicsFor = async selected => {
        window.__econCalls++;
        const result = await ensure(selected);
        // This is the exact ordering which previously leaked into the first file:
        // quarantine appears only while deferred economics is being built.
        if (window.__blockAll) S.rows.forEach(row => { row.dimensionAnomalyBlocked = true; });
        else S.rows.find(row => row.article === 'BLOCKED-B').dimensionAnomalyBlocked = true;
        return result;
      };
    });

    // Calculation is an explicit workflow step. Run it before export so the
    // export sees the completed quarantine set instead of calculating secretly.
    await page.evaluate(async()=>{await ensureEconomicsFor(S.rows);S.settings.ueWorkflowStage='calculated';UEWorkflow.render();});

    async function run(format, index) {
      await page.evaluate(() => { document.querySelector('#toasts').replaceChildren(); Exp.open(); });
      await page.click(format === 'csv' ? '#expRunCsv' : '#expRun');
      await page.waitForFunction(index => {
        const file = window.__files[index];
        return file && file.file && file.closed === 1 && !document.querySelector('#expRun').disabled;
      }, index, { timeout: 120000 });
      return page.evaluate(async index => {
        const record = window.__files[index];
        let articles;
        if (record.name.endsWith('.xlsx')) {
          const bytes = new Uint8Array(await record.file.arrayBuffer());
          const book = XLSX.read(bytes, { type: 'array' });
          const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, raw: true });
          articles = rows.slice(1).map(row => row[0]);
        } else {
          const rows = (await record.file.text()).replace(/^\uFEFF/, '').trim().split('\r\n');
          articles = rows.slice(1).map(row => row.split(';')[0]);
        }
        return {
          name: record.name, closed: record.closed, aborts: record.aborts, articles,
          toasts: document.querySelector('#toasts').innerText,
          catalogueRows: S.rows.length,
          quarantined: S.rows.filter(row => row.dimensionAnomalyBlocked).length,
          econCalls: window.__econCalls, econPending: !!S._econPending
        };
      }, index);
    }

    const xlsx = await run('xlsx', 0);
    assert.deepStrictEqual(xlsx.articles, ['KEEP-A', 'KEEP-C'], 'first calculated XLSX must refilter new quarantine');
    assert.strictEqual(xlsx.closed, 1); assert.strictEqual(xlsx.aborts, 0);
    assert.strictEqual(xlsx.catalogueRows, 3); assert.strictEqual(xlsx.quarantined, 1);
    assert.strictEqual(xlsx.econCalls, 1); assert.strictEqual(xlsx.econPending, false);
    assert(xlsx.toasts.includes('Карантин аномальных габаритов'));
    assert(xlsx.toasts.includes('НЕ попадёт в выгрузку'),xlsx.toasts);

    const csv = await run('csv', 1);
    assert.deepStrictEqual(csv.articles, xlsx.articles, 'subsequent CSV and first XLSX must select identical rows');
    assert.strictEqual(csv.closed, 1); assert.strictEqual(csv.aborts, 0);
    assert.strictEqual(csv.catalogueRows, 3); assert.strictEqual(csv.quarantined, 1);
    assert.strictEqual(csv.econCalls, 1, 'second export must reuse economics');
    assert.deepStrictEqual(csv.articles,xlsx.articles,'second export must reuse the same quarantine-filtered set');

    // If explicit calculation quarantines every SKU, no destination should be
    // opened and no plausible-looking empty workbook should be published.
    await page.evaluate(() => {
      S.rows.forEach(row => { row.dimensionAnomalyBlocked = false; });
      S._econPending = true; window.__blockAll = true;
      document.querySelector('#toasts').replaceChildren();
    });
    await page.evaluate(async()=>{await ensureEconomicsFor(S.rows);S._econPending=false;});
    const filesBeforeAllBlocked=await page.evaluate(()=>window.__files.length);
    await page.evaluate(()=>Exp.open());
    await page.click('#expRun');
    await page.waitForTimeout(1000);
    const rejected = await page.evaluate(() => ({
      fileCount:window.__files.length,lastFile:window.__files.at(-1),toasts:document.querySelector('#toasts').innerText,
      catalogueRows: S.rows.length, quarantined: S.rows.filter(row => row.dimensionAnomalyBlocked).length,
      econCalls: window.__econCalls
    }));
    assert.strictEqual(rejected.fileCount,filesBeforeAllBlocked+1,'export must open then abort its early destination handle '+JSON.stringify(rejected));
    assert.strictEqual(rejected.lastFile.closed,0);assert(rejected.lastFile.aborts>0);assert.strictEqual(rejected.lastFile.parts.length,0);
    assert.strictEqual(rejected.catalogueRows, 3); assert.strictEqual(rejected.quarantined, 3);
    assert.strictEqual(rejected.econCalls, 2);
    assert(rejected.toasts.includes('3 SKU заблокировано и НЕ попадёт в выгрузку'));
    assert.strictEqual(errors.length, 0, errors.join('\n'));

    console.log(JSON.stringify({
      firstXlsxRows: xlsx.articles.length, subsequentCsvRows: csv.articles.length,
      articles: xlsx.articles, catalogueRows: xlsx.catalogueRows,
      quarantined: xlsx.quarantined, econCalls: csv.econCalls,
      allQuarantinedExportAborted: rejected.fileCount===filesBeforeAllBlocked+1&&rejected.lastFile.aborts>0&&!rejected.lastFile.closed,
      pageErrors: errors.length
    }));
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
