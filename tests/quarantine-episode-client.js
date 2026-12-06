// v12.9.205: журнал уведомлений от 06.12.2026 показал две проблемы, которые
// видны только в связке двух подсистем, а не в каждой по отдельности.
//
//   19:25:58 ERR «Обязательная проверка габаритов»   292 SKU …
//   19:26:00 WARN «Карантин аномальных габаритов»    292 SKU …
//
// Первое сообщение печатает сводка пересчёта (runPipeline), второе — барьер
// перед выгрузкой (warnQuarantinedBeforeExport). Раньше у каждого был свой
// счётчик, поэтому предупреждение о тех же 292 SKU приходило дважды разными
// словами. Тест проигрывает ровно этот эпизод: один ключ эпизода на обоих
// путях, повтор молчит, а изменившееся число снова говорит.
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');

/* Вырезаем ключ эпизода и предупреждение перед выгрузкой как есть. */
const keyStart = html.indexOf('const _quarantineEpisode = {');
const keyEnd = html.indexOf('\n}', html.indexOf('function quarantineEpisodeFresh', keyStart)) + 2;
assert(keyStart > 0 && keyEnd > keyStart, 'не найден общий ключ эпизода карантина');
const warnStart = html.indexOf('function warnQuarantinedBeforeExport() {');
const warnEnd = html.indexOf('\nasync function exportGuard(', warnStart);
assert(warnStart > 0 && warnEnd > warnStart, 'не найдено предупреждение перед выгрузкой');

const toasts = [];
let now = 1700000000000;
const rows = Array.from({ length: 292 }, (_, i) => ({ article: 'PT' + i, dimensionAnomalyBlocked: true }));

const ctx = {
  console, Date: class extends Date { static now() { return now; } },
  Math, JSON, String, Number, Array, Object, Set, RegExp, Promise,
  S: { rows },
  fmt: n => String(n),
  Toast: { warn: (title, text) => toasts.push({ kind: 'warn', title, text }) },
  /* Сводку пересчёта проверяем по исходнику: она ветвится на многих условиях,
     а здесь важно только одно — она берёт отметку из того же места. */
};
vm.createContext(ctx);
vm.runInContext(html.slice(keyStart, keyEnd), ctx);
vm.runInContext(html.slice(warnStart, warnEnd) + ';this.warn=warnQuarantinedBeforeExport;', ctx);

/* Как это делает сводка пересчёта в runPipeline: спрашивает ключ и, если
   эпизод новый, пишет одну запись. */
const pipelineSummary = n => {
  if (!ctx.quarantineEpisodeFresh(n)) return false;
  toasts.push({ kind: 'err', title: 'Обязательная проверка габаритов', text: n + ' SKU заблокировано для расчётов и выгрузок: PT0, PT1…' });
  return true;
};

/* 1. Эпизод из журнала: пересчёт сказал первым, выгрузка — через 2 секунды. */
assert.strictEqual(pipelineSummary(292), true, 'первый раз пересчёт говорит');
ctx.warn();
assert.strictEqual(toasts.length, 1, 'второе сообщение о тех же 292 SKU молчит: ' + JSON.stringify(toasts));
assert.strictEqual(toasts[0].title, 'Обязательная проверка габаритов');

/* 2. Через минуту то же число снова заслуживает одной записи — это новый эпизод. */
now += 61000;
ctx.warn();
assert.strictEqual(toasts.length, 2, 'новый эпизод с тем же числом снова говорит');
assert(/292/.test(toasts[1].text), 'говорит то же число: ' + toasts[1].text);

/* 3. Изменившееся число — всегда новая информация, даже внутри минуты. */
ctx.S.rows.pop();
ctx.warn();
assert.strictEqual(toasts.length, 3, '291 SKU — другое число, другое сообщение');
assert(/291/.test(toasts[2].text));

/* 4. Аномалий не осталось — ключ сбрасывается, следующий эпизод снова говорит. */
ctx.S.rows = [];
assert.strictEqual(ctx.warn(), 0, 'нет аномалий — нет предупреждения');
assert.strictEqual(toasts.length, 3, 'пустой карантин молчит');
ctx.S.rows = rows.slice(0, 292);
ctx.warn();
assert.strictEqual(toasts.length, 4, 'после сброса то же число снова говорит');

/* 5. Оба пути действительно используют общий ключ, а не свои счётчики. */
const pipeline = html.slice(html.indexOf("else if (anomalyBlocked.length"), html.indexOf("else if (options.suppressSummaryToast)"));
assert(pipeline.includes('quarantineEpisodeFresh(anomalyBlocked.length)'),
  'сводка пересчёта спрашивает общий ключ: ' + pipeline.slice(0, 120));
assert(!html.includes('warnQuarantinedBeforeExport._state'),
  'отдельного счётчика больше нет');
const warnBody = html.slice(warnStart, warnEnd);
assert(warnBody.includes('quarantineEpisodeFresh(blocked.length)'), 'барьер выгрузки спрашивает тот же ключ');
assert(warnBody.includes('разделе «Аномалии»'), 'запись по-прежнему указывает, где исправлять');

/* 6. Само сообщение осталось информативным: число и примеры артикулов. */
assert(/292 SKU заблокировано/.test(toasts[1].text), 'сообщение называет число: ' + toasts[1].text);
assert(/PT0/.test(toasts[1].text), 'сообщение показывает артикулы: ' + toasts[1].text);

console.log('  карантин: один эпизод — одна запись, новое число — новая запись — OK');
