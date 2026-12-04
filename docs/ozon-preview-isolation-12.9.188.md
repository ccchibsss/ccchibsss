# v12.9.188 — предпросмотр Ozon не изменяет каталог

## Симптом

PR-проверка `browser-import-conflict-e2e.js` нерегулярно находила новую ревизию после сохранения неизменного baseline. Первая точная сверка завершалась `VERIFY false reason=rows`, затем выполнялась полная запись, а повторная сверка возвращала `VERIFY true reason=equal`. Локальные повторы могли проходить, потому что результат зависел от завершения фонового предпросмотра страницы `#export`.

## Доказанная причина

В тест добавлено сохранение фактического diff память/IndexedDB. CI-run `47221351144` показал, что на диске осталась исходная строка, а в памяти между сохранениями появились:

- `ozon_category`, `ozon_type`, `ozon_type_src`, `ozon_type_conf`, `ozon_type_score`, `ozon_type_basis`;
- `ozon_oe`, `ozon_applicability`, `ozon_error`, `ozon_sig`;
- `_ozonNameSourceName`, `_ozonNameSourceBrand`, `_ozonNameVersion`, `_ozonNameCategorySignature`, `_ozonNameReason`, `_ozonNameStatus`, `_ozonNameChoices`, `_ozonNameSuggestedType`.

`OzonExport._renderInView()` вызывал `await PyEngine.prepareOzonTyping(rows)`, а затем `rowToOzon()` для живых строк. Даже немедленно разрешённый `await` отдаёт управление event loop: сохранение могло завершиться до продолжения предпросмотра. В browser mode `prepareOzonTyping()` сам ничего не меняет, но `rowToOzon()` лениво вызывает `OzonAuto.applyPreferred(p)` и дописывает перечисленные поля. Это не было действием пользователя и не сопровождалось отдельной фиксацией изменения.

Таким образом, вторая запись не была ложным срабатыванием `StorageCtl.same()`: строка действительно изменилась. Проверки ревизий и deep equality не ослаблены.

## Исправление

Предпросмотр теперь:

1. создаёт поверхностные копии только первых **10 отображаемых строк**;
2. передаёт в `prepareOzonTyping()` только эти копии;
3. вызывает `rowToOzon()` и `OzonReference.exportPair()` для копий.

`prepareOzonTyping()` и browser lazy typing дописывают только верхнеуровневые `ozon_`/`_ozonName` поля, поэтому копии строки достаточно; вложенные входные данные остаются read-only. Предпросмотр больше не типизирует весь каталог и не меняет живые SKU. Настоящие CSV/XLSX-генераторы по-прежнему отдельно вызывают `prepareOzonTyping(rows)` для полной выбранной выгрузки; явное обогащение и пересчёт не изменены.

## Регрессионные проверки

- `tests/enrichment-lifecycle-client.js` выполняет настоящий renderer: 12 живых строк, подготовлены ровно 10 копий, изменения typing и `rowToOzon()` не появляются ни в одной живой строке.
- `tests/browser-import-conflict-e2e.js` теперь явно дожидается `OzonExport.renderInView()` между baseline и no-op записью. На прежнем коде этот порядок детерминированно приводит к изменению строки и новой ревизии; на исправленном baseline остаётся неизменным.
- Диагностический diff память/IndexedDB оставлен в сообщении об ошибке E2E, чтобы следующий сбой показывал конкретные поля, а не только `reason=rows`.

Локально после исправления прошли полный CI-набор Node без зависимостей, **279 Python tests**, **20 подряд** многовкладочных browser conflict E2E, browser export E2E (1 000 строк, включая fallback длинного исходного OE) и export-memory-reuse E2E (1 200 строк). `git diff --check` чистый.
