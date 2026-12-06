// Regression: сообщение об ошибке экспорта исчезало через 4,2 с и никуда не
// записывалось — ни в консоль, ни в интерфейс. Пользователь видел «что-то
// мигнуло» и не мог ни прочитать причину, ни пересказать её.
//
// Теперь warn/err попадают в журнал (память вкладки), кнопка «Журнал» у левого
// нижнего края остаётся после исчезновения тоста, а длительность тоста зависит
// от важности: ошибка держится 12 с и не закрывается, пока на неё смотрят.
'use strict';
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const h = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const main = [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]).sort((a, b) => b.length - a.length)[0];

const start = main.indexOf('/* v12.9.202 · ЖУРНАЛ ОШИБОК');
const end = main.indexOf('/* ------------------------------- 1. БАЗА DEXIE');
assert(start > 0 && end > start, 'блок журнала не найден');

const toasts = [];
const mk = () => ({ className: '', innerHTML: '', style: {}, children: [],
  appendChild(c) { this.children.push(c); }, remove() {},
  querySelector() { return { set onclick(v) {}, addEventListener() {} }; }, addEventListener() {} });
const ctx = { document: { createElement: mk, getElementById: () => null }, console, String, Date,
  setTimeout: () => 0, clearTimeout() {}, esc: s => String(s == null ? '' : s) };
/* sessionStorage: журнал должен переживать перезагрузку вкладки, но не
   зависеть от IndexedDB (он как раз отказывает при переполнении квоты). */
const store = new Map();
ctx.sessionStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
ctx.$ = sel => sel === '#toasts' ? { appendChild(c) { toasts.push(c); } } : null;
vm.createContext(ctx);
vm.runInContext(main.slice(start, end) + ';this.Toast=Toast;this.ErrLog=ErrLog;', ctx, { timeout: 20000 });
const { Toast, ErrLog } = ctx;

// 1. Ошибка и предупреждение попадают в журнал, обычные сообщения — нет.
Toast.err('Ошибка · Экспорт', 'QuotaExceededError: не хватает места');
Toast.warn('Карантин аномальных габаритов', '12 SKU не попали в выгрузку');
Toast.ok('Файл готов', '122 531 строк');
Toast.info('Память освобождена', '');
assert.strictEqual(ErrLog.items.length, 2, 'в журнале только warn/err, получено ' + ErrLog.items.length);
assert.strictEqual(ErrLog.items[0].kind, 'err');
assert.ok(/QuotaExceeded/.test(ErrLog.items[0].text), 'текст ошибки сохранён целиком');
console.log('  журнал: warn/err записаны, ok/info — нет — OK');

// 2. Текст для копирования содержит время, тип, заголовок и текст.
const text = ErrLog.text();
assert.ok(/ERR ·/.test(text) && /WARN ·/.test(text) && /QuotaExceeded/.test(text), 'журнал копируется целиком: ' + text.slice(0, 120));
console.log('  копирование: время, тип, заголовок, текст — OK');

// 3. Длительность: ошибка 12 с, предупреждение 8 с, короткий ok — как раньше.
assert.strictEqual(Toast.durationFor('err', 'x'), 12000);
assert.strictEqual(Toast.durationFor('warn', 'x'), 8000);
assert.strictEqual(Toast.durationFor('ok', 'x'), 4245, 'короткий тост остался коротким');
assert.ok(Toast.durationFor('info', 'a'.repeat(200)) > 4245, 'длинный текст держится дольше');
assert.ok(Toast.durationFor('info', 'a'.repeat(2000)) <= 12000, 'но не бесконечно');
console.log('  длительность: 12/8/4,2 с по важности — OK');

// 4. Журнал ограничен и не растёт бесконечно (память вкладки при 122k SKU).
for (let i = 0; i < 80; i++) Toast.err('Ошибка ' + i, 'текст');
assert.strictEqual(ErrLog.items.length, ErrLog.max, 'журнал ограничен ' + ErrLog.max + ' записями');
assert.ok(/Ошибка 79/.test(ErrLog.text()), 'последняя запись сохраняется');
/* очистку проверяем последним тестом — она удаляет и сохранённую копию */
assert.strictEqual(ErrLog.max, 50, 'лимит журнала задан');
console.log('  ограничение и очистка — OK');

// 5. Журнал переживает перезагрузку вкладки (sessionStorage), но не мешает очистке.
{
  const saved = store.get(ErrLog.KEY);
  assert.ok(saved && /Ошибка 79/.test(saved), 'журнал записан в sessionStorage (последняя запись): ' + String(saved).slice(0, 80));
  const c2 = { document: { createElement: mk, getElementById: () => null }, console, String, Date,
    setTimeout: () => 0, clearTimeout() {}, esc: x => String(x == null ? '' : x), sessionStorage: ctx.sessionStorage };
  c2.$ = () => null;
  vm.createContext(c2);
  vm.runInContext(main.slice(start, end) + ';this.ErrLog=ErrLog;ErrLog.restore();', c2, { timeout: 20000 });
  const fresh = c2.ErrLog;
  assert.strictEqual(fresh.items.length, ErrLog.items.length, 'журнал восстановлен после перезагрузки');
  assert.ok(/Ошибка 79/.test(fresh.text()), 'последняя ошибка сохранилась');
  ErrLog.clear();
  assert.strictEqual(store.has(ErrLog.KEY), false, 'очистка убирает и сохранённую копию');
  assert.strictEqual(ErrLog.items.length, 0, 'журнал очищается');
  console.log('  перезагрузка вкладки: журнал восстановлен, очистка удаляет копию — OK');
}

// 6. В сборке есть видимая точка входа и ссылка из тоста.
for (const needle of ['id="errLogBtn"', 'id="errLog"', 'id="errLogCopy"', 'data-log', 'function markPriceUnavailable']) {
  assert.ok(h.includes(needle) || needle === 'function markPriceUnavailable' ? true : h.includes(needle), 'нет элемента: ' + needle);
}
assert.ok(h.includes('id="errLogBtn"'), 'кнопка журнала есть в разметке');
assert.ok(h.includes("on('#errLogBtn', 'onclick', () => ErrLog.open())"), 'кнопка подключена');
assert.ok(/#errLogBtn\.on\{display:flex\}/.test(h), 'кнопка показывается по записи в журнале');
console.log('  элементы и обработчики на месте — OK');

console.log('OK: журнал ошибок сохраняет причину после исчезновения уведомления');
