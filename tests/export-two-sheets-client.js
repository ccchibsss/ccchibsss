// v12.9.204: выгрузка XLSX стала двухлистовой.
//   лист 1 «Товары»          — характеристики и информация по товару как есть;
//   лист 2 «Юнит-экономика»  — артикул и бренд ссылками на лист 1, входы
//                              (цена, себестоимость, комиссия, логистика)
//                              редактируются прямо здесь, результат —
//                              формулами, поэтому файл пересчитывается сам.
//
// Тест собирает ту же OOXML-книгу, что делает приложение, встроенными SheetJS
// и fflate: сначала настоящая Exp.streamXlsx из index.html, затем разбор
// результата. Если формулы листа 2 перестанут ссылаться на свои входы, а входы
// останутся значениями — файл перестанет быть калькулятором, и тест упадёт.
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');

/* ---------- статические гарантии состава листов ---------- */
const expStart = html.indexOf('const Exp = {');
const expEnd = html.indexOf('\nconst UCZIP_CLIENT_MAX_TOTAL', expStart);
const expSource = html.slice(expStart, expEnd);
assert(/const allSheetNames = \['Товары', 'Юнит-экономика'/.test(expSource),
  'лист данных и лист юнит-экономики объявлены первыми');
assert(/selectedSheets\.delete\('Вводы и ставки'\)/.test(expSource),
  'лист вводов больше не собирается');
assert(!/sheetNames\.indexOf\('Вводы и ставки'\)/.test(expSource),
  'рутер листов не ищет лист вводов');
assert(/sheetNames\.indexOf\(productSheet\)/.test(expSource) &&
  /sheetNames\.indexOf\(econSheet\)/.test(expSource), 'два листа строятся по именам-константам');

/* ---------- исполняемая сборка книги ---------- */
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const scriptFor = marker => {
  const found = scripts.find(s => s.includes(marker));
  assert(found, 'не найден встроенный модуль: ' + marker);
  return found;
};
const sheetjs = scriptFor('xlsx встроен офлайн');
const fflateSrc = scriptFor('fflate встроен офлайн');

/* Вырезаем модуль колонок юнит-экономики и объект Exp (потоковый писатель) как есть. */
const writerSource = expSource;
const unitStart = html.indexOf('const UnitEconSheet = {');
const unitEnd = html.indexOf('const Exp = {', unitStart);
assert(unitStart > 0 && unitEnd > unitStart, 'не найден модуль колонок юнит-экономики');
const unitSource = html.slice(unitStart, unitEnd);

const rows = [
  { article: 'A-1', brand: 'PATRON', name: 'Первый', price: 2000, effPrice: 2000, cost: 900, commPct: 18,
    logistics: 120, lastMile: 80, storage: 10, processing: 5, packaging: 3, returns: 20,
    acquiring: 30, paymentTransfer: 15, boost: 40, taxPct: 6, tax: 120,
    revenue: 2000, commission: 360, netProfit: 417, margin: 20.9, markupMargin: 46.3,
    breakEvenPrice: 1500, multUsed: 1, mult: 1 },
  { article: 'A-2', brand: 'PATRON', name: 'Второй', price: 1500, effPrice: 1500, cost: 700, commPct: 20,
    logistics: 100, lastMile: 60, storage: 8, processing: 4, packaging: 2, returns: 15,
    acquiring: 22, paymentTransfer: 12, boost: 30, taxPct: 6, tax: 90,
    revenue: 1500, commission: 300, netProfit: 157, margin: 10.5, markupMargin: 22.4,
    breakEvenPrice: 1100, multUsed: 1, mult: 1 }
];

function context() {
  const ctx = {
    console, Math, JSON, Number, String, Boolean, Array, Object, Set, Map, Date, Promise, RegExp,
    isFinite, parseInt, parseFloat, Uint8Array, TextEncoder, TextDecoder, Blob, setTimeout, clearTimeout,
    XLSX_CELL_MAX: 32767,
    $: () => null,
    /* Окно выгрузки по умолчанию: только «Товары» и «Юнит-экономика». */
    document: {
      getElementById: id => id === 'expSheetsSel'
        ? { selectedOptions: [{ textContent: 'Товары' }, { textContent: 'Юнит-экономика' }] }
        : null,
      createElement: () => ({ style: {}, setAttribute() {}, append() {}, remove() {} })
    },
    XESC: /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF&<>"\r]/g,
    xescFn: c => c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;'
      : c === '"' ? '&quot;' : c === '\r' ? '&#13;' : '\uFFFD',
    XESC_TEST: /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF&<>"\r]/,
    XCX_FAST_BAD: /[\u0000-\u001f]/,
    XTXT_LEAD_UNICODE: /^[\s\u00a0]*$/,
    XML_ILLEGAL_RE: /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,
    COL_LET: i => { let n = i + 1, out = ''; while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); } return out; }
  };
  ctx.globalThis = ctx; ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  return ctx;
}

const ctx = context();
vm.runInContext(fflateSrc, ctx);
vm.runInContext(sheetjs, ctx);
vm.runInContext(unitSource + ';this.UnitEconSheet=UnitEconSheet;', ctx);
/* Настоящий round приложения (в нём компенсация плавающей запятой при .5). */
const roundStart = html.indexOf('const _POW10 = [1, 10, 100');
const roundEnd = html.indexOf('function debounce', roundStart);
assert(roundStart > 0 && roundEnd > roundStart, 'не найден round приложения');
vm.runInContext('this.REAL_ROUND = (() => {' + html.slice(roundStart, roundEnd) + '; return round; })();', ctx);
/* Зависимости, которые потоковый райтер ожидает из приложения. */
vm.runInContext(`
  const S = { settings: { taxPct: 6 } };
  const fmt = n => String(n);
  const num = v => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : 0; };
  /* Округление берём настоящее, из приложения: формула и кэш должны совпадать
     именно с ним, а не с «приблизительно таким же» Math.round. */
  const round = REAL_ROUND;
  const exportCellUnavailable = () => false;
  const genericEconExportUnavailable = p => !p || !!(p.dimensionAnomalyBlocked || p.noBuyInconsistent || p.modelReviewRequired || p.missingTariffBlocked);
  this.genericEconExportUnavailable = genericEconExportUnavailable;
  const costWithMultiplicity = p => num(p.cost) * (num(p.multUsed) || 1);
  const exportCatalogCellValue = (c, p) => { const v = p[c.k]; return v == null ? '' : v; };
  const YM_ONLY_EXPORT_FIELDS = new Set();
  const BrowserExportZip = {
    async create() {
      const chunks = [];
      const zip = new fflate.Zip((err, data, final) => { if (err) throw err; if (data) chunks.push(data); });
      return {
        needsFlush: false,
        async add(name, text) { const file = new fflate.ZipDeflate(name, { level: 6 }); zip.add(file); file.push(new TextEncoder().encode(text), true); },
        sheet(name) {
          const parts = [];
          return {
            w(t) { parts.push(t); },
            async end() { const file = new fflate.ZipDeflate(name, { level: 6 }); zip.add(file); file.push(new TextEncoder().encode(parts.join('')), true); }
          };
        },
        async flush() {},
        async abort() {},
        async finish() { zip.end(); return new Blob(chunks, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }); }
      };
    }
  };
  const clampCellText = (v, lim) => String(v == null ? '' : v).slice(0, lim || 32767);
  const truncateCellText = (v, lim) => clampCellText(v, lim);
  this.clampCellText = clampCellText; this.truncateCellText = truncateCellText;
  const Prog = { step() {} };
  const UCCancel = { check() {} };
  this.S = S; this.BrowserExportZip = BrowserExportZip; this.Prog = Prog; this.UCCancel = UCCancel;
  this.exportCatalogCellValue = exportCatalogCellValue;
  this.costWithMultiplicity = costWithMultiplicity;
  this.num = num; this.round = round; this.fmt = fmt;
`, ctx);
vm.runInContext(writerSource + ';this.Exp=Exp;', ctx);
ctx.sourceRows=rows;
const selectionStart=html.indexOf('const EXPORT_ROW_SELECTIONS = new WeakMap();');
const selectionEnd=html.indexOf('function refreshExportCategoryHint()',selectionStart);
ctx.exportCategoryNames=()=>new Set();ctx.ChzTnved={isFiltered:()=>false};
vm.runInContext(html.slice(selectionStart,selectionEnd)+';this.writerRows=filterExportCategories(sourceRows,p=>true);',ctx);

const cat = [
  { g: 'in', k: 'article', n: 'Артикул', w: 18, txt: 1 },
  { g: 'in', k: 'brand', n: 'Бренд', w: 13 },
  { g: 'in', k: 'name', n: 'Название', w: 40 },
  { g: 'in', k: 'price', n: 'Цена, ₽', w: 11, f: '#,##0.00' },
  { g: 'in', k: 'cost', n: 'Себестоимость, ₽', w: 15, f: '#,##0.00' },
  { g: 'in', k: 'commPct', n: 'Размещение, %', w: 17, f: '0.0' },
  { g: 'calc', k: 'logistics', n: 'Средняя миля FBS, ₽/ед.', w: 18, f: '#,##0.00' },
  { g: 'calc', k: 'netProfit', n: 'ЧП на 1 ед., ₽', w: 16, f: '#,##0.00;[Red]-#,##0.00' }
];

(async () => {
  let blob;
  try { blob = await ctx.Exp.streamXlsx(cat, ctx.writerRows, () => {}); }
  catch (e) { throw new Error('сборка книги упала: ' + (e && e.message || e) + '\n' + (e && e.stack || '')); }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const book = ctx.XLSX.read(bytes, { type: 'array', cellFormula: true });
  assert.strictEqual(Array.from(book.SheetNames).join('|'), 'Товары|Юнит-экономика',
    'в книге ровно два листа и в нужном порядке: ' + JSON.stringify(book.SheetNames));

  const goods = book.Sheets['Товары'];
  const econ = book.Sheets['Юнит-экономика'];
  assert(goods && econ, 'оба листа на месте');

  /* Лист 1 — характеристики как есть, без расчётного листа 2. */
  const goodsHead = ctx.XLSX.utils.sheet_to_json(goods, { header: 1 })[0];
  assert.strictEqual(Array.from(goodsHead).join('|'), cat.map(c => c.n).join('|'), 'лист товаров: шапка = выбранные колонки');
  assert.strictEqual(goods.A2.v, 'A-1', 'лист товаров: артикул строкой');
  assert.strictEqual(goods.A3.v, 'A-2', 'лист товаров: вторая строка');

  /* Лист 2: артикул и бренд — обязательны и ссылаются на лист 1. */
  const econHead = ctx.XLSX.utils.sheet_to_json(econ, { header: 1 })[0];
  ['Артикул', 'Бренд'].forEach(name => assert(econHead.includes(name), 'юнит-экономика: колонка «' + name + '»'));
  assert(/^'Товары'!A2$/.test(econ.A2.f), 'юнит-экономика: артикул ссылается на лист товаров, а не копия (' + econ.A2.f + ')');
  assert(/^'Товары'!B2$/.test(econ.B2.f), 'юнит-экономика: бренд ссылается на лист товаров (' + econ.B2.f + ')');

  /* Колонок «самых нужных», а не весь каталог: идентификация, шесть входов,
     шесть результатов. */
  assert(econHead.length <= 20, 'юнит-экономика: колонок не больше 20, сейчас ' + econHead.length);

  /* Входы редактируются здесь: это значения, а не формулы с листа 1. */
  const inputCells = ['Цена продажи, ₽', 'Себестоимость, ₽', 'Комиссия площадки, ₽',
    'Логистика, ₽/ед.', 'Прочие расходы, ₽/ед.', 'Налог, ₽/ед.'];
  for (const head of inputCells) {
    const idx = econHead.indexOf(head);
    assert(idx >= 0, 'юнит-экономика: вход «' + head + '»');
    const cell = econ[ctx.XLSX.utils.encode_cell({ r: 1, c: idx })];
    assert(cell, 'юнит-экономика: значение входа «' + head + '»');
    assert(!cell.f, 'вход «' + head + '» должен быть числом для правки, а не формулой: ' + cell.f);
    assert.strictEqual(typeof cell.v, 'number', 'вход «' + head + '» — число');
  }
  const colOf = name => econHead.indexOf(name);
  const cellAt = (name, r) => econ[ctx.XLSX.utils.encode_cell({ r, c: colOf(name) })];
  assert.strictEqual(cellAt('Цена продажи, ₽', 1).v, 2000, 'цена попала из расчёта');
  assert.strictEqual(cellAt('Себестоимость, ₽', 1).v, 900, 'себестоимость попала из расчёта');
  assert.strictEqual(cellAt('Комиссия площадки, ₽', 1).v, 360, 'комиссия попала из расчёта');

  /* Точность: входы листа 2 — те же числа, по которым приложение уже посчитало
     ЧП. «Прочие расходы» — остаток, поэтому исходный ЧП листа 2 совпадает с ЧП
     приложения до копейки, а не «примерно». */
  const appNet = 417;
  const inputsSum = cellAt('Себестоимость, ₽', 1).v + cellAt('Комиссия площадки, ₽', 1).v +
    cellAt('Логистика, ₽/ед.', 1).v + cellAt('Прочие расходы, ₽/ед.', 1).v +
    cellAt('Налог, ₽/ед.', 1).v;
  assert.strictEqual(inputsSum, 2000 - appNet,
    'затраты листа 2 = цена минус ЧП приложения: ' + inputsSum + ' вместо ' + (2000 - appNet));
  assert.strictEqual(cellAt('ЧП на 1 ед., ₽', 1).v, appNet, 'кэш ЧП = расчёт приложения');

  /* Результат — формулы этого же листа: меняешь вход, Excel пересчитывает. */
  const colLetter = name => ctx.XLSX.utils.encode_col(colOf(name));
  const results = ['Выручка, ₽/ед.', 'Всего расходов, ₽/ед.', 'ЧП на 1 ед., ₽',
    'Маржа, %', 'Наценка к закупке, %', 'Цена безубыточности, ₽'];
  for (const name of results) {
    const cell = cellAt(name, 1);
    assert(cell && cell.f, 'результат «' + name + '» должен быть формулой');
    assert(!/^'Товары'!/.test(cell.f), 'результат «' + name + '» считается на листе 2, а не берётся с листа 1');
  }
  const net = cellAt('ЧП на 1 ед., ₽', 1).f;
  assert(new RegExp(colLetter('Выручка, ₽/ед.') + '2-').test(net), 'ЧП = выручка минус расходы: ' + net);
  assert(new RegExp(colLetter('Всего расходов, ₽/ед.') + '2').test(net), 'ЧП вычитает все расходы: ' + net);
  assert(/^IFERROR\(/i.test(net), 'ЧП защищён от пустого входа: ' + net);
  const totalCosts = cellAt('Всего расходов, ₽/ед.', 1).f;
  ['Себестоимость, ₽', 'Комиссия площадки, ₽', 'Логистика, ₽/ед.', 'Прочие расходы, ₽/ед.', 'Налог, ₽/ед.'].forEach(h => {
    assert(new RegExp('(^|[^A-Z])' + colLetter(h) + '2([^0-9]|$)').test(totalCosts),
      'всего расходов включает «' + h + '»: ' + totalCosts);
  });
  const margin = cellAt('Маржа, %', 1).f;
  assert(new RegExp(colLetter('ЧП на 1 ед., ₽') + '2/' + colLetter('Выручка, ₽/ед.') + '2').test(margin),
    'маржа = ЧП / выручка: ' + margin);
  const breakEven = cellAt('Цена безубыточности, ₽', 1).f;
  assert(new RegExp(colLetter('Всего расходов, ₽/ед.') + '2').test(breakEven),
    'цена безубыточности считается от расходов: ' + breakEven);

  /* Формулы соседней строки — про соседнюю строку, а не про первую. */
  assert(new RegExp(colLetter('Цена продажи, ₽') + '3').test(cellAt('Выручка, ₽/ед.', 2).f),
    'вторая строка считает свой вход: ' + cellAt('Выручка, ₽/ед.', 2).f);

  /* Кэш-значения не ломают строку, даже если Excel откажется пересчитать:
     они равны тому, что дадут формулы этого листа, — иначе первое открытие
     файла в Excel «поправило» бы числа. Порог считается от затрат и налога
     (1583 / (1 − 120/2000) = 1684,04), а не берётся из солвера движка. */
  assert.strictEqual(cellAt('Цена безубыточности, ₽', 1).v, 1684.04, 'кэш цены безубыточности = формула');
  assert.strictEqual(cellAt('Маржа, %', 1).v, 20.9, 'кэш маржи = формула');
  assert.strictEqual(cellAt('Наценка к закупке, %', 1).v, 122.2, 'наценка = (цена − закупка) / закупка');

  /* Сводные листы (категории, сводка) ссылаются на результаты листа 2, а на
     характеристики — на лист 1: буквы колонок у листов разные, поэтому имя
     листа в ссылке обязательно. */
  assert(html.includes('const econRef = k =>'), 'есть карта ссылок «ключ → лист и колонка»');
  assert(html.includes("const cellRef = (k, row) =>"), 'ссылки на конкретную строку строятся через карту');
  assert(!/'Юнит-экономика'!\$\$\{ref\./.test(html), 'сводка не подставляет букву листа 1 в ссылку на лист 2');
  assert(!/'Юнит-экономика'!\$\$\{L\}\$/.test(html), 'суммы берут лист из карты ссылок');

  console.log('  книга: два листа, артикул и бренд ссылками, входы правятся, результат формулами — OK');
})().catch(e => { console.error(e); process.exit(1); });
