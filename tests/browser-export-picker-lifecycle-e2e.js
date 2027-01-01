// Regression: a stale import picker must never surface as an export error.
// Also covers first post-import export while another tab owns UC-heavy-operation.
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
    r.setHeader('Content-Type', 'text/html; charset=utf-8'); r.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await pw.launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || await ch.executablePath(),
      args: ch.args, headless: true
    });
    const context = await browser.newContext();
    const first = await context.newPage();
    const page = await context.newPage();
    const errors = [];
    for (const p of [first, page]) {
      p.on('pageerror', error => errors.push(error.message));
      await p.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    }
    const url = 'http://127.0.0.1:' + server.address().port + '/#export';
    await first.goto(url); await page.goto(url);
    for (const p of [first, page]) {
      await p.waitForFunction(() => S._bootReady || S._bootError, null, { timeout: 120000 });
      if (await p.evaluate(() => S._bootError)) throw Error(await p.evaluate(() => String(S._bootError)));
    }
    await page.waitForFunction(() => document.querySelector('#expSheets').children.length > 0);

    await page.evaluate(() => {
      const rows = Array.from({ length: 5 }, (_, i) => ({
        article: String(i).padStart(8, '0'), brand: 'Picker test', name: 'Деталь ' + i,
        category: 'Детали', cost: 10 + i, price: 30 + i,
        weight: 1, length: 20, width: 10, height: 5
      }));
      replaceCatalogRows(rows); S.view = rows; S.custom = [];
      S.settings.exportExclusions = false; S.settings.showExcluded = true;
      S.settings.importLightMode = false; S.settings.activeMarketplace = 'OZON';
      S._econPending = false; S._volatileStorage = false; S.settings.ueWorkflowStage='calculated';
      _persistDirty = false; _persistPending = 0; S._catalogConflict = false;
      S._cacheWriteError = ''; S._cacheAuxError = ''; S._hvcPersistError = '';
      document.querySelector('#expScope').value = 'all';
      document.querySelector('#expCategories').value = '';
      document.querySelector('#expDelim').value = ';';
      document.querySelector('#expEnc').value = 'utf8';
      Exp.activeMps();
      const wanted = new Set(['article', 'brand', 'cost', 'price', 'netProfit']);
      Exp.pick = Object.fromEntries(exportCatalog().map(c => [c.k, wanted.has(c.k)]));
      window.__articles = rows.map(row => row.article).join('|');
      window.__fileInputs = [];
      const inputClick = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function () {
        if (this.type === 'file') { window.__fileInputs.push(this); return; }
        return inputClick.call(this);
      };
      window.__realImportRead = Import.read;
      window.__importReads = 0;
      Import.read = async () => { window.__importReads++; };
      window.__exports = [];
      window.showSaveFilePicker = async options => {
        const record = { name: options.suggestedName, parts: [], writes: 0, closed: 0, aborts: 0, file: null };
        window.__exports.push(record);
        return {
          createWritable: async () => ({
            write: async part => { record.parts.push(part); record.writes++; },
            close: async () => { record.closed++; },
            abort: async () => { record.aborts++; }
          }),
          getFile: async () => {
            record.file = new File(record.parts, record.name);
            return record.file;
          }
        };
      };
      Exp.snap = async () => true;
      Exp._releaseAfterExport = async () => {};
      const ensure = ensureEconomicsFor;
      window.__econCalls = [];
      ensureEconomicsFor = async rows => { window.__econCalls.push(rows.length); return ensure(rows); };
    });

    const pendingState = () => page.evaluate(() => ({
      pending: !!Import._picker,
      inputs: window.__fileInputs.map(input => ({ connected: input.isConnected, handler: typeof input.onchange }))
    }));

    // A second Import.pick revokes the first pending input; cancel cleans the second.
    await page.evaluate(() => document.querySelector('#btnImport').click());
    await page.evaluate(() => document.querySelector('#btnImport').click());
    let state = await pendingState();
    assert.strictEqual(state.pending, true);
    assert.deepStrictEqual(state.inputs[0], { connected: false, handler: 'object' }); // null typeof
    assert.deepStrictEqual(state.inputs[1], { connected: true, handler: 'function' });
    await page.evaluate(() => Import._picker.dispatchEvent(new Event('cancel')));
    state = await pendingState();
    assert.strictEqual(state.pending, false);
    assert.strictEqual(state.inputs[1].connected, false);
    assert.strictEqual(state.inputs[1].handler, 'object');

    // A real change is detached before awaiting Import.read, so export cannot
    // accidentally cancel an import which has already started.
    await page.evaluate(() => document.querySelector('#btnImport').click());
    await page.evaluate(() => {
      const input = Import._picker, transfer = new DataTransfer();
      transfer.items.add(new File(['Артикул;Бренд\nA;B'], 'one.csv', { type: 'text/csv' }));
      input.files = transfer.files; input.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => window.__importReads === 1 && !Import._picker);
    state = await pendingState();
    assert.strictEqual(state.inputs[2].connected, false);
    assert.strictEqual(state.inputs[2].handler, 'object');

    // Restore the actual import and hold the real cross-tab heavy lock.
    await page.evaluate(() => { Import.read = window.__realImportRead; window.__importReads = 0; });
    await first.evaluate(() => {
      window.__lockAcquired = false;
      navigator.locks.request('UC-heavy-operation', { mode: 'exclusive' }, async () => {
        window.__lockAcquired = true;
        await new Promise(resolve => { window.__releaseLock = resolve; });
      });
    });
    await first.waitForFunction(() => window.__lockAcquired === true);

    // Exact production conflict: it is now an honest warning, not a red file-
    // reading error. Parsing is never entered and the picker is cleaned up.
    await page.evaluate(() => {
      document.querySelector('#toasts').replaceChildren();
      window.__stageCalls = 0;
      const stage = BrowserImportSources.stage;
      window.__realStage = stage;
      BrowserImportSources.stage = async (...args) => { window.__stageCalls++; return stage.apply(BrowserImportSources, args); };
    });
    await page.evaluate(() => document.querySelector('#btnImport').click());
    await page.evaluate(() => {
      const input = Import._picker, transfer = new DataTransfer();
      transfer.items.add(new File(['Артикул;Бренд\nA;B'], 'locked.csv', { type: 'text/csv' }));
      input.files = transfer.files; input.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => document.querySelector('#toasts').innerText.includes('Импорт уже выполняется'));
    const conflict = await page.evaluate(() => ({
      text: document.querySelector('#toasts').innerText,
      errors: document.querySelectorAll('#toasts .toast.err').length,
      stageCalls: window.__stageCalls,
      pickerPending: !!Import._picker
    }));
    assert.strictEqual(conflict.errors, 0);
    assert.strictEqual(conflict.stageCalls, 0);
    assert.strictEqual(conflict.pickerPending, false);
    assert(conflict.text.includes('Экспорт уже загруженного каталога доступен без ожидания'));
    assert(!conflict.text.includes('Чтение файла\n'));
    await page.evaluate(() => { BrowserImportSources.stage = window.__realStage; });

    // Export after the explicit calculation stage: a stale import picker and
    // occupied cross-tab lock must not block the output or start another calc.
    async function exportWithStalePicker(format) {
      await page.evaluate(() => {
        document.querySelector('#toasts').replaceChildren();
        window.__importReads = 0;
        Import.read = async () => { window.__importReads++; };
      });
      await page.evaluate(() => document.querySelector('#btnImport').click());
      const staleIndex = await page.evaluate(() => window.__fileInputs.length - 1);
      await page.click('#btnExportOpen');
      await page.click(format === 'csv' ? '#expRunCsv' : '#expRun');
      // Deliver the stale event while the asynchronous export is still running.
      await page.evaluate(index => window.__fileInputs[index].dispatchEvent(new Event('change')), staleIndex);
      await page.waitForFunction(index => {
        const e = window.__exports[index];
        return e && e.file && e.closed === 1 && !document.querySelector('#expRun').disabled;
      }, await page.evaluate(() => window.__exports.length - 1), { timeout: 120000 });
      return page.evaluate(staleIndex => {
        const e = window.__exports[window.__exports.length - 1];
        return {
          name: e.name, closed: e.closed, aborts: e.aborts, writes: e.writes,
          importReads: window.__importReads,
          staleConnected: window.__fileInputs[staleIndex].isConnected,
          staleHandler: window.__fileInputs[staleIndex].onchange,
          pickerPending: !!Import._picker,
          articles: S.rows.map(row => row.article).join('|'),
          toasts: document.querySelector('#toasts').innerText,
          econCalls: window.__econCalls.slice(),
          econPending: S._econPending
        };
      }, staleIndex);
    }

    const xlsx = await exportWithStalePicker('xlsx');
    assert(xlsx.name.endsWith('.xlsx'));
    assert.strictEqual(xlsx.closed, 1); assert.strictEqual(xlsx.aborts, 0);
    assert(xlsx.writes > 0);
    assert.strictEqual(xlsx.importReads, 0);
    assert.strictEqual(xlsx.staleConnected, false);
    assert.strictEqual(xlsx.staleHandler, null);
    assert.strictEqual(xlsx.pickerPending, false);
    assert.strictEqual(xlsx.articles, await page.evaluate(() => window.__articles));
    assert.deepStrictEqual(xlsx.econCalls, [], 'explicitly calculated export must not rerun economics');
    assert.strictEqual(xlsx.econPending, false);
    assert(!xlsx.toasts.includes('Чтение файла'));
    assert(!xlsx.toasts.includes('Импорт уже выполняется'));
    assert(!xlsx.toasts.includes('Ошибка экспорта'));

    const csv = await exportWithStalePicker('csv');
    assert(csv.name.endsWith('.csv'));
    assert.strictEqual(csv.closed, 1); assert.strictEqual(csv.aborts, 0);
    assert(csv.writes > 0);
    assert.strictEqual(csv.importReads, 0);
    assert.strictEqual(csv.staleConnected, false);
    assert.strictEqual(csv.staleHandler, null);
    assert.strictEqual(csv.pickerPending, false);
    assert.strictEqual(csv.articles, await page.evaluate(() => window.__articles));
    assert(!csv.toasts.includes('Чтение файла'));
    assert(!csv.toasts.includes('Ошибка экспорта'));

    assert.strictEqual(await first.evaluate(() => window.__lockAcquired), true, 'export must not steal the import lock');
    await first.evaluate(() => window.__releaseLock());
    await first.waitForFunction(async () => !(await navigator.locks.query()).held.some(lock => lock.name === 'UC-heavy-operation'));

    // Cleanup must not disable the normal import path after the lock is gone.
    await page.evaluate(() => {
      Import.read = window.__realImportRead;
      Import.pick();
      const input = Import._picker, transfer = new DataTransfer();
      transfer.items.add(new File(['Артикул;Бренд\nAFTER;Brand'], 'after.csv', { type: 'text/csv' }));
      input.files = transfer.files; input.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => S.pending?.file === 'after.csv' && document.querySelector('#mImport').classList.contains('on'));
    const normalImport = await page.evaluate(() => ({ file: S.pending.file, pickerPending: !!Import._picker }));
    assert.strictEqual(normalImport.file, 'after.csv');
    assert.strictEqual(normalImport.pickerPending, false);

    assert.strictEqual(errors.length, 0, errors.join('\n'));
    console.log(JSON.stringify({
      pickerInputs: (await pendingState()).inputs.length,
      normalImport: normalImport.file,
      conflict: { stageCalls: conflict.stageCalls, redErrors: conflict.errors },
      xlsx: { writes: xlsx.writes, closed: xlsx.closed, econCalls: xlsx.econCalls, importReads: xlsx.importReads },
      csv: { writes: csv.writes, closed: csv.closed, importReads: csv.importReads },
      catalogueRows: 5, pageErrors: 0
    }));
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
