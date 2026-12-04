// Chromium: duplicate option/cache ownership in the real application page.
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
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.waitForFunction(() => S._bootReady || S._bootError, undefined, { timeout: 120000 });
    const bootError = await page.evaluate(() => S._bootError);
    if (bootError) throw Error(bootError);

    const result = await page.evaluate(() => {
      const removed = { article: 'AUDIT-A', brand: 'Audit brand', name: 'Фильтр масляный' };
      const retained = { article: 'AUDIT-B', brand: 'Other brand', name: 'Фильтр воздушный' };
      replaceCatalogRows([removed, retained]);
      S.catalogVersion = 1;
      HVC.parts.clear(); HVC.prices.clear(); HVC.byArt.clear(); HVC.byOe.clear();
      HVC.bySku.clear(); HVC.cross.clear(); HVC._agg.clear(); HVC._graph.clear();
      const removedKey = HVC.keyOf(removed), retainedKey = HVC.keyOf(retained);
      for (const key of [removedKey, retainedKey]) {
        HVC.parts.set(key, { key });
        HVC.prices.set(key, { key });
        HVC.byArt.set(key, new Set(['AUDIT-OE']));
        HVC.byOe.set('AUDIT-OE', new Set([key]));
        const sku = key.split('|')[0];
        if (!HVC.bySku.has(sku)) HVC.bySku.set(sku, new Set());
        HVC.bySku.get(sku).add(key);
      }
      const originalRows = S.rows;
      S._dedupedRowsRef = new WeakRef(originalRows);
      HVC._identityCache = { rows: originalRows };
      HVC._indexRows = originalRows;
      HVC._indexVersion = 1;
      const noopCount = HVC.deleteByBrand('not present');
      const noopKeptIdentity = S.rows === originalRows && HVC._identityCache.rows === originalRows;
      const deleteCount = HVC.deleteByBrand('audit brand');
      const deletion = {
        noopCount, noopKeptIdentity, deleteCount,
        rows: S.rows.map(row => row.article),
        dedupeReleased: S._dedupedRowsRef === null,
        identityReleased: HVC._identityCache === null,
        indexReleased: HVC._indexRows === null && HVC._indexVersion === -1,
        removedParts: !HVC.parts.has(removedKey),
        retainedParts: HVC.parts.has(retainedKey),
        removedSku: !HVC.bySku.has(removedKey.split('|')[0]),
        retainedSku: HVC.bySku.get(retainedKey.split('|')[0]).has(retainedKey),
        aggregatesCleared: HVC._agg.size === 0 && HVC._graph.size === 0
      };

      const first = CsvNameMatcher.stem('фильтры');
      const second = CsvNameMatcher.stem('фильтры');
      const singleStemCache = !('_scache' in CsvNameMatcher) && OzonAuto._mem.stem.has('фильтры');
      const sharedStemEntries = OzonAuto._mem.stem.size;
      const piston = CsvNameMatcher.stem('поршня');
      const exceptionIsolated = !OzonAuto._mem.stem.has('поршня');
      const ozonPiston = OzonAuto._stem('поршня');
      const pistonAfterBaseLookup = CsvNameMatcher.stem('поршня');
      CsvNameMatcher._idx = { audit: true };
      OzonAuto._idx = { audit: true };
      CsvNameMatcher._cache.set('audit', {});
      OzonAuto._cache.set('audit', {});
      CsvNameMatcher._wcache.set('audit', []);
      for (const cache of Object.values(OzonAuto._mem)) cache.set('audit', ['retained']);
      CategoryTnved._normCache.set('audit', 'retained');
      OzonReference._skCache.set('audit', 'retained');
      S._dedupedRowsRef = new WeakRef(S.rows);
      HVC._identityCache = { rows: S.rows };
      HVC._indexRows = S.rows;
      StdDimsApply.lastPlan = { exact: [{ p: retained }] };
      MemGuard.level = 0;
      MemGuard._lastActionAt = 0;
      MemGuard.relief(2, 'duplicate-options-audit');
      const relief = {
        dedupeReleased: S._dedupedRowsRef === null,
        identityReleased: HVC._identityCache === null,
        indexReleased: HVC._indexRows === null,
        planReleased: StdDimsApply.lastPlan === null,
        csvIndexReleased: CsvNameMatcher._idx === null && CsvNameMatcher._cache.size === 0 && CsvNameMatcher._wcache.size === 0,
        ozonIndexReleased: OzonAuto._idx === null && OzonAuto._cache.size === 0,
        lexicalCachesReleased: Object.values(OzonAuto._mem).every(cache => cache.size === 0),
        categoryCacheReleased: CategoryTnved._normCache.size === 0,
        referenceCacheReleased: OzonReference._skCache.size === 0
      };
      const recovered = CsvNameMatcher.stem('фильтры');

      // Exercise a real open preview, not just a synthetic lastPlan object.
      const std = STD_DIMS.find(candidate => {
        if (!['l', 'w', 'h', 'wt'].some(field => Number(candidate[field]) > 0)) return false;
        const found = StdDims.match({ name: candidate.c }, false);
        return found.status === 'match' && found.match === 'exact' && found.std === candidate;
      });
      if (!std) throw Error('No unique standard-dimension fixture');
      const previewRow = { article: 'ACTIVE-PREVIEW', brand: 'Audit', name: std.c, category: 'Без категории', dimensionAnomalyBlocked: true };
      replaceCatalogRows([previewRow]);
      AnomalyDetector.found = [{ p: previewRow, _sel: false }];
      StdDimsApply.open();
      const activeBefore = StdDimsApply.lastPlan && StdDimsApply.lastPlan.exact.some(entry => entry.p === previewRow) && document.querySelector('#mStdApply').classList.contains('on');
      MemGuard.level = 0; MemGuard._lastActionAt = 0;
      MemGuard.relief(2, 'active-preview-audit');
      const activeReleased = StdDimsApply.lastPlan === null;
      StdDimsApply.render();
      const activeRebuilt = StdDimsApply.lastPlan && StdDimsApply.lastPlan.exact.some(entry => entry.p === previewRow);
      const activePreview = { activeBefore, activeReleased, activeRebuilt, modalOpen: document.querySelector('#mStdApply').classList.contains('on') };
      document.querySelector('#mStdApply').classList.remove('on');
      return { deletion, classifier: { first, second, singleStemCache, sharedStemEntries, piston, exceptionIsolated, ozonPiston, pistonAfterBaseLookup, recovered }, relief, activePreview };
    });

    assert.deepStrictEqual(result.deletion, {
      noopCount: 0, noopKeptIdentity: true, deleteCount: 1, rows: ['AUDIT-B'],
      dedupeReleased: true, identityReleased: true, indexReleased: true,
      removedParts: true, retainedParts: true, removedSku: true, retainedSku: true,
      aggregatesCleared: true
    });
    assert.deepStrictEqual(result.classifier, {
      first: 'фильтр', second: 'фильтр', singleStemCache: true,
      sharedStemEntries: 1, piston: 'поршень', exceptionIsolated: true,
      ozonPiston: 'поршн', pistonAfterBaseLookup: 'поршень', recovered: 'фильтр'
    });
    for (const [name, passed] of Object.entries(result.relief)) assert.strictEqual(passed, true, name);
    assert.deepStrictEqual(result.activePreview, { activeBefore: true, activeReleased: true, activeRebuilt: true, modalOpen: true });
    assert.strictEqual(errors.length, 0, errors.join('\n'));
    console.log(JSON.stringify({ ...result, pageErrors: 0 }));
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
