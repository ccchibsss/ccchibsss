// Regression: Excel does not accept a cell longer than 32,767 characters, and
// the real catalogue has an OE list of 41,066 characters on article PPK10207.
// Until v12.9.203 that cell blocked the whole XLSX export ("Excel не сможет
// сохранить эту выгрузку") — the user got no file at all and had to guess.
//
// Now the workbook is always built: the value is shortened with a visible mark
// that carries both lengths, the dialog explains it in advance, a toast reports
// how many cells were shortened, and CSV remains the lossless path. The same
// contract holds in the Python engine, which used to clip silently.
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const { execFileSync } = require('child_process');
const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');

/* ---------- клиент: маркер и обрезка ---------- */
const a = html.indexOf('function xlsxTruncationMarker');
const b = html.indexOf('/* v12.1: диагностика выборки', a);
assert(a > 0 && b > a, 'не найден блок обрезки текста ячейки');
const ctx = { console, XLSX_CELL_MAX: 32767, String, Math, RegExp, Object,
  XML_ILLEGAL_RE: /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/ };
vm.createContext(ctx);
vm.runInContext(html.slice(a, b) + ';this.truncateCellText=truncateCellText;', ctx);

const LONG = 41066;
const long = 'OE' + 'X'.repeat(LONG - 2);
const cut = ctx.truncateCellText(long, 32767);
assert(cut.length <= 32767, 'ячейка не превышает лимит Excel: ' + cut.length);
assert(cut.length > 32000, 'текст не выброшен целиком: ' + cut.length);
assert(cut.includes('сокращено до 32767 из 41066'), 'маркер несёт обе длины: ' + cut.slice(-90));
assert(cut.endsWith('полный текст — в CSV]'), 'маркер говорит, где взять полный текст');
assert.strictEqual(ctx.truncateCellText('Y'.repeat(32767), 32767), 'Y'.repeat(32767), 'ровно лимит не трогаем');
assert.strictEqual(ctx.truncateCellText('коротко', 32767), 'коротко', 'короткий текст не меняется');
// Суррогатная пара не должна разорваться пополам.
const emoji = 'Z'.repeat(32767 - 2) + '😀' + 'tail';
assert(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(ctx.truncateCellText(emoji, 32767)), 'нет одиночного суррогата');
console.log('  клиент: сокращение с маркером, граница и суррогаты — OK');

/* ---------- клиент: сборка XLSX больше не падает ---------- */
const s0 = html.indexOf('const Exp = {');
const s1 = html.indexOf('\nconst UCZIP_CLIENT_MAX_TOTAL', s0);
const cellStart = html.indexOf('    const cellFor = (p, R, c, letter) => {');
const cellEnd = html.indexOf('    for (let i = 0; i < rows.length; i += CH)', cellStart);
assert(cellStart > 0 && cellEnd > cellStart, 'не найден cellFor в потоковом писателе');
const cellSource = html.slice(cellStart, cellEnd);
assert(/const truncated = Object\.create\(null\)/.test(html), 'в писателе есть сбор отчёта о сокращении');
assert(!/throw new Error\('Колонка/.test(cellSource), 'сборка XLSX не должна бросать на длинной ячейке');
assert(/_truncatedReport/.test(html), 'отчёт о сокращении доходит до интерфейса');
assert(/сокращено ' \+ fmt\(cut\.cells\)/.test(html), 'тост сообщает число сокращённых ячеек');
console.log('  клиент: выгрузка не отменяется, отчёт доходит до тоста — OK');

/* ---------- окно выгрузки: предупреждение без отказа ---------- */
const expSource = html.slice(s0, s1);
const noticeStart = expSource.indexOf('  renderLongTextNotice(upcoming) {');
const noticeEnd = expSource.indexOf('  toggleFmt() {', noticeStart);
const noticeSource = expSource.slice(noticeStart, noticeEnd);
assert(noticeSource.includes('выгрузка состоится'), 'предупреждение говорит, что файл будет собран');
assert(noticeSource.includes('CSV'), 'предупреждение предлагает CSV за полным текстом');
assert(!/Файл ещё не выбирался/.test(noticeSource), 'старая формулировка «файла не будет» убрана');
console.log('  окно выгрузки: предупреждение объясняет, а не запрещает — OK');

/* ---------- Python-движок ---------- */
const py = `
import sys, io, zipfile, re
sys.path.insert(0, ${JSON.stringify(__dirname + '/../engine')})
import uc_engine as U
notes = {}
blob = U._xlsx_from_rows(['OE-номера (через /)', 'Артикул'], [['OE' + 'X' * 41064, 'PPK10207']], 'Каталог', cell_notes=notes)
assert notes, 'engine report is empty'
entry = notes[next(iter(notes))]
assert entry['cells'] == 1 and entry['max_len'] == 41066, entry
assert entry['column'] == 'OE-номера (через /)', entry
with zipfile.ZipFile(io.BytesIO(blob)) as z:
    sheet = z.read('xl/worksheets/sheet1.xml').decode('utf-8')
cells = re.findall(r'<(?:\\w+:)?t>(.*?)</(?:\\w+:)?t>', sheet, re.S)
assert all(len(c) <= 32767 for c in cells), [len(c) for c in cells]
assert any('сокращено до 32767 из 41066' in c for c in cells)
assert 'PPK10207' in sheet
exact = {}
U._xlsx_from_rows(['A'], [['Y' * 32767]], 'Лист', cell_notes=exact)
assert exact == {}, exact
print('ok')
`;
const pyOut = execFileSync('python3', ['-c', py], { encoding: 'utf8' }).trim();
assert.strictEqual(pyOut, 'ok');
console.log('  Python-движок: тот же контракт и отчёт X-UC-Export-Warnings — OK');

console.log('OK: длинный текст не блокирует XLSX — сокращается с пометкой, отчёт виден, CSV без потерь');
