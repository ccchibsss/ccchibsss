// Regression: an OPFS quota failure during write must retry once in memory.
// Run with NODE_PATH pointing at playwright-core + @sparticuz/chromium.
'use strict';
const fs = require('fs');
const http = require('http');
const assert = require('assert');
const { chromium: pw } = require('playwright-core');
const ch = require('@sparticuz/chromium');

(async () => {
  const html = fs.readFileSync(__dirname + '/../index.html');
  const server = http.createServer((q, r) => {
    r.setHeader('Content-Type', 'text/html; charset=utf-8');
    r.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await pw.launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || await ch.executablePath(),
      args: ch.args,
      headless: true
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.goto('http://127.0.0.1:' + server.address().port + '/#export');
    await page.waitForFunction(() => S._bootReady || S._bootError, null, { timeout: 120000 });
    if (await page.evaluate(() => S._bootError)) throw Error(await page.evaluate(() => String(S._bootError)));
    await page.waitForFunction(() => document.querySelector('#expSheets').children.length > 0);

    const result = await page.evaluate(async () => {
      const rows = Array.from({ length: 40 }, (_, i) => ({
        article: String(i).padStart(8, '0'), brand: 'Quota test', name: 'Деталь ' + i,
        category: 'Детали', cost: 10 + i, price: 30 + i,
        weight: 1, length: 20, width: 10, height: 5
      }));
      replaceCatalogRows(rows); S.view = rows; S.custom = [];
      S.settings.exportExclusions = false; S.settings.showExcluded = true;
      S.settings.importLightMode = false; S.settings.activeMarketplace = 'OZON';
      S._econPending = false; S._volatileStorage = false;
      _persistDirty = false; _persistPending = 0; S._catalogConflict = false;
      S._cacheWriteError = ''; S._cacheAuxError = ''; S._hvcPersistError = '';
      document.querySelector('#expScope').value = 'all';
      document.querySelector('#expCategories').value = '';
      document.querySelector('#expDelim').value = ';';
      document.querySelector('#expEnc').value = 'utf8';
      Exp.activeMps();
      const wanted = new Set(['article', 'brand', 'cost', 'price']);
      Exp.pick = Object.fromEntries(exportCatalog().map(c => [c.k, wanted.has(c.k)]));

      const original = {
        picker: Object.getOwnPropertyDescriptor(window, 'showSaveFilePicker'),
        create: BrowserExportSpool.create,
        download: Exp.download,
        snap: Exp.snap,
        release: Exp._releaseAfterExport
      };
      const downloads = [];
      let active = null;
      Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
      BrowserExportSpool.create = async function () {
        active.requests++;
        let writes = 0;
        return {
          disk: true,
          async write(parts) {
            for (const _ of parts) {
              writes++; active.writes++;
              if (writes === 3) throw new DOMException('The operation failed because it would cause the application to exceed its storage quota.', 'QuotaExceededError');
            }
          },
          async finish() { active.finishes++; throw Error('failed OPFS sink must not finish'); },
          async abort() { active.aborts++; }
        };
      };
      Exp.download = (blob, name) => { downloads.push({ blob, name }); return true; };
      Exp.snap = async () => true;
      Exp._releaseAfterExport = async () => {};

      async function run(format) {
        active = { requests: 0, writes: 0, aborts: 0, finishes: 0 };
        document.querySelector('#expFmt').value = format; Exp.toggleFmt();
        const beforeDownloads = downloads.length;
        const completed = await Exp.run();
        if (downloads.length !== beforeDownloads + 1) throw Error(format + ': expected exactly one download');
        const download = downloads[downloads.length - 1];
        const bytes = new Uint8Array(await download.blob.arrayBuffer());
        return { format, completed, ...active, name: download.name, bytes, downloads: downloads.length };
      }

      try {
        const csv = await run('csv');
        const csvText = new TextDecoder().decode(csv.bytes);
        const xlsx = await run('xlsx');
        const wb = XLSX.read(xlsx.bytes, { type: 'array' });
        const sheet = XLSX.utils.sheet_to_json(wb.Sheets['Юнит-экономика'], { header: 1, raw: true });
        return {
          csv: { completed: csv.completed, requests: csv.requests, writes: csv.writes, aborts: csv.aborts, finishes: csv.finishes, downloads: csv.downloads, name: csv.name, rows: csvText.split(/\r?\n/).filter(Boolean).length - 1, last: csvText.includes('00000039') },
          xlsx: { completed: xlsx.completed, requests: xlsx.requests, writes: xlsx.writes, aborts: xlsx.aborts, finishes: xlsx.finishes, downloads: xlsx.downloads, name: xlsx.name, signature: xlsx.bytes[0] + xlsx.bytes[1] * 256, rows: sheet.length - 1, units: XLSX.utils.sheet_to_json(wb.Sheets['Товары'], { header: 1, raw: true }).length - 1, last: sheet[sheet.length - 1][0] },
          notices: document.querySelector('#toasts').innerText
        };
      } finally {
        BrowserExportSpool.create = original.create;
        Exp.download = original.download; Exp.snap = original.snap; Exp._releaseAfterExport = original.release;
        if (original.picker) Object.defineProperty(window, 'showSaveFilePicker', original.picker);
        else delete window.showSaveFilePicker;
      }
    });

    for (const key of ['csv', 'xlsx']) {
      const got = result[key];
      assert.strictEqual(got.completed, true, key + ' completed');
      assert.strictEqual(got.requests, 1, key + ' must not retry OPFS');
      assert.strictEqual(got.writes, 3, key + ' must fail during write, not create');
      assert.strictEqual(got.aborts, 1, key + ' failed sink aborted');
      assert.strictEqual(got.finishes, 0, key + ' failed sink finish');
      assert.strictEqual(got.downloads, key === 'csv' ? 1 : 2, key + ' one download per export');
      assert.strictEqual(got.rows, 40, key + ' all rows survived retry');
    }
    assert.strictEqual(result.csv.last, true);
    assert.strictEqual(result.xlsx.signature, 0x4b50);
    assert.strictEqual(result.xlsx.last, '00000039');
    assert.strictEqual(result.xlsx.units, 40, 'xlsx: лист «Товары» со всеми строками');
    assert(result.csv.name.endsWith('.csv') && result.xlsx.name.endsWith('.xlsx'));
    assert(result.notices.includes('Повторяю формирование файла в памяти'), 'fallback notice missing');
    assert.strictEqual(errors.length, 0, errors.join('\n'));
    console.log(JSON.stringify({ ...result, csv: { ...result.csv }, xlsx: { ...result.xlsx }, pageErrors: 0 }));
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
