// Регресс: выгрузка «данные без расчётов» (XLSX) обязана возвращать те же
// символы, что лежат в каталоге, — включая литералы вида _x0041_ и
// управляющие символы.
//   node tests/xlsx-cell-escape-client.js
/* Что чинилось (v12.9.207). xlsxCell сначала вызывал truncateCellText, а тот
   внутри чистит управляющие символы через xCtrlClean и заменяет их ПРОБЕЛОМ.
   Экранирование _xHHHH_ стояло ПОСЛЕ чистки, поэтому ветка escape не
   срабатывала никогда: «OE;1 _x0041_ \u0001» попадало в файл как
   «OE;1 _x005F_x0041_» + пробел, и данные терялись молча. Правильный порядок —
   сначала экранировать, потом обрезать: в XML не остаётся недопустимых для
   XML 1.0 символов, а SheetJS/Excel читают строку обратно без потерь.

   Тест прогоняет НАСТОЯЩИЙ xlsxCell из index.html, упаковывает ячейки
   встроенным fflate и читает файл встроенным SheetJS — тем же кодом, что
   работает в браузере. */
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const h = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const scripts = [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const pick = mark => { const s = scripts.find(x => x.includes(mark)); assert(s, 'не найден скрипт ' + mark); return s; };
const main = pick('const DataOnlyExport');
const grab = re => { const m = main.match(re); assert(m, 'не найден фрагмент ' + re); return m[0]; };

const ctx = { console, setTimeout, clearTimeout, Promise, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, Date };
ctx.window = ctx; ctx.self = ctx; ctx.global = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(pick('fflate встроен офлайн'), ctx);
vm.runInContext(pick('xlsx встроен офлайн'), ctx);

// Ровно те зависимости, что нужны xlsxCell, — берутся из сборки, не копируются.
vm.runInContext([
  grab(/var XML_ILLEGAL_RE = [^\n]*/),
  'var XCTRL_RE = null;',
  grab(/function xCtrlClean\(s\) \{[\s\S]*?\n\}/),
  grab(/var XLSX_CELL_MAX\s*=[^\n]*/),
  grab(/function xlsxTruncationMarker\([\s\S]*?\n\}/),
  grab(/function truncateCellText\([\s\S]*?\n\}/),
  /* xescFn занимает две строки и содержит ';' внутри литералов — берём блок
     целиком от XESC до XESC_TEST, а не до первого ';'. */
  main.slice(main.indexOf('const XESC ='), main.indexOf('const XESC_TEST =')).trimEnd(),
  grab(/const XESC_TEST = [^\n]*/),
  'const Exp={_xE(s){const t=String(s);if(!XESC_TEST.test(t))return t;return t.replace(XESC,xescFn);}};',
  grab(/const COL_LET\s*=[^\n]*/),
  'const DataOnlyExport={_cutStart(){this._cut={cells:0,columns:new Map()};},_cutNote(){},' +
    grab(/xlsxCell\(column,row,value,name\)\{[\s\S]*?\n  \},/),
  '};',
  'this.Exp=Exp;this.DataOnlyExport=DataOnlyExport;',
].join('\n'), ctx);

const S = ctx.DataOnlyExport;
const cases = [
  'OE;1 _x0041_ \u0001',      // литерал-токен + управляющий символ
  'a\u0001b',                  // один управляющий символ внутри текста
  'x_x0041_y',                 // токен без символов вокруг
  '_x0001_',                   // уже экранированный на вид токен
  'обычное название',          // обычный текст не меняется
  'Амортизатор & < KYB > "кавычки"', // XML-спецсимволы
  '😀 эмодзи',
  'таб\tтаб',
];
const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/;

S._cutStart();
const cells = cases.map(v => {
  const xml = S.xlsxCell(0, 2, v, 'Прочие');
  const inner = xml.replace(/^<c[^>]*><is><t[^>]*>/, '').replace(/<\/t><\/is><\/c>$/, '');
  assert(!CTRL.test(inner), 'в XML остался недопустимый для XML 1.0 символ: ' + JSON.stringify(v));
  return inner;
});

const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sheetXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
  cells.map((t, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t xml:space="preserve">${t}</t></is></c></row>`).join('') +
  '</sheetData></worksheet>';
const files = {
  '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
  '_rels/.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  'xl/workbook.xml': '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Данные" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/worksheets/sheet1.xml': sheetXml,
};
const enc = {};
for (const k of Object.keys(files)) enc[k] = ctx.fflate.strToU8(files[k]);
const zip = ctx.fflate.zipSync(enc);
ctx.__bytes = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength);
vm.runInContext(`
  const wb = XLSX.read(__bytes, {type:'array'});
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['Данные'], {header:1, raw:true, defval:''});
  this.roundTrip = rows.map(r => r[0]);
`, ctx);

cases.forEach((v, i) => {
  assert.strictEqual(ctx.roundTrip[i], v,
    'круглый путь потерял данные: ' + JSON.stringify(v) + ' → ' + JSON.stringify(ctx.roundTrip[i]));
});

/* Длинная ячейка по-прежнему обрезается с видимым маркером — экранирование
   не должно отменять лимит Excel. */
const long = 'x'.repeat(40000);
const cutXml = S.xlsxCell(0, 2, long, 'Прочие');
assert(cutXml.includes('сокращено до 32767'), 'длинная ячейка потеряла маркер сокращения');
const cutText = cutXml.replace(/^<c[^>]*><is><t[^>]*>/, '').replace(/<\/t><\/is><\/c>$/, '');
assert(cutText.length <= 32767, 'ячейка длиннее лимита Excel: ' + cutText.length);

/* Управляющие символы в длинной строке не должны просочиться в XML. */
S._cutStart();
const dirty = 'y\u0001'.repeat(20000);
const dirtyXml = S.xlsxCell(0, 2, dirty, 'Прочие');
assert(!CTRL.test(dirtyXml.replace(/^<c[^>]*><is><t[^>]*>/, '').replace(/<\/t><\/is><\/c>$/, '')),
  'управляющий символ попал в XML длинной ячейки');

console.log('OK: xlsxCell — ' + cases.length + ' строк переживают запись и чтение без потерь ' +
  '(_x0041_, \\u0001, XML-спецсимволы, эмодзи, таб), лимит 32 767 с маркером сохранён');
