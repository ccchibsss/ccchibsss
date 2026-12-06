// Regression: every text column must trigger CSV fallback before Excel truncates it.
// Reproduced with the user's OZON.csv: oe_numbers/oe_norm held 41,066 characters.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const html=fs.readFileSync(__dirname+'/../index.html','utf8');
const valueStart=html.indexOf('function exportCatalogCellValue(c, p) {');
const valueEnd=html.indexOf('function exportCatalog()',valueStart);
const start=html.indexOf('  async xlsxTextOverflow(cat,rows) {');
const end=html.indexOf('  async streamXlsx(cat, rows, prog, target) {',start);
assert(valueStart>=0&&valueEnd>valueStart&&start>=0&&end>start);
const ctx={console,XLSX_CELL_MAX:32767,UCCancel:{check(){}},num:v=>Number(v)||0,exportCellUnavailable:()=>false};
vm.createContext(ctx);
vm.runInContext(html.slice(valueStart,valueEnd)+'\nthis.Exp={_yield:async()=>{},'+html.slice(start,end)+'};',ctx);
(async()=>{
 const long='X'.repeat(32768),boundary='Y'.repeat(32767);
 const oe={k:'oe_numbers',n:'OE-номера (через /)',txt:1}; // deliberately no rejectLongText
 assert.strictEqual(await ctx.Exp.xlsxTextOverflow([oe],[{oe_numbers:boundary}]),'','the exact Excel boundary remains valid');
 const original=await ctx.Exp.xlsxTextOverflow([oe],[{oe_numbers:long}]);
 assert(original.includes('OE-номера')&&original.includes('строка 2')&&original.includes('32768'),original);
 const custom={k:'c_note',custom:'note',n:'Пользовательское поле',txt:1};
 const customResult=await ctx.Exp.xlsxTextOverflow([custom],[{custom:{note:'ok'}},{custom:{note:long}}]);
 assert(customResult.includes('Пользовательское поле')&&customResult.includes('строка 3'),customResult);
 const source={k:'oe_norm',n:'OE (норм.)',txt:1,src:p=>p.normalized};
 assert((await ctx.Exp.xlsxTextOverflow([source],[{normalized:long}])).includes('OE (норм.)'));
 // Numeric columns are converted with num() before writing and cannot lose a long string.
 assert.strictEqual(await ctx.Exp.xlsxTextOverflow([{k:'price',n:'Цена',f:'0.00'}],[{price:long}]),'');
 // The writer itself must retain a guard even if streamXlsx is called without preflight.
 const cellStart=html.indexOf('    const cellFor = (p, R, c, letter) => {');
 const cellEnd=html.indexOf('    for (let i = 0; i < rows.length; i += CH)',cellStart);
 const cellSource=html.slice(cellStart,cellEnd);
 assert(cellStart>=0&&cellEnd>cellStart);
 assert(cellSource.includes("if (typeof v === 'string' && v.length > XLSX_CELL_MAX)"));
 assert(!cellSource.includes('c.rejectLongText &&'),'the writer guard must not be limited to two normalized list columns');
 /* v12.9.205: это больше не «отказ в пользу CSV», а опись того, что будет
    сокращено в собранной книге. Текст подсказки обновился, поэтому проверяем
    поведение (что именно найдено), а не прежнюю формулировку. Длинная ячейка
    теперь не отменяет файл — ср. tests/data-only-export-client.js. */
 assert(!/Toast\.warn\('Для длинного текста нужен CSV'/.test(html),'подсказка «нужен CSV» больше не отменяет выгрузку');
 console.log('OK: длинные OE/пользовательские ячейки находятся (для пометки о сокращении), граница и числа не затронуты');
})().catch(e=>{console.error(e);process.exitCode=1});
