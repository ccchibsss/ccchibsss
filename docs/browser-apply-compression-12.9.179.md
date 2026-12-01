# Полный браузерный Apply: gzip-каталог, COW undo и компактный HVC (12.9.179)

## Подтверждённый результат

В реальном headless Chromium пройден **один непрерывный fresh-profile сценарий**:

1. импорт и Apply прайса на 1 000 000 уникальных SKU;
2. импорт и Apply 1 000 000 OE-связей к тому же каталогу;
3. завершение checkpoint/HVC/catalog persistence;
4. настоящий `location.reload()` в той же вкладке и том же persistent profile;
5. повторная загрузка из IndexedDB и проверка **всех 1 000 000 строк**, всех
   OE-связей, размеров четырёх HVC-реестров, gzip-страниц и COW undo.

Проверка завершилась с `verifiedCatalogRows=1000000`, последними значениями
`A00999999` / `OE999999`; оба источника содержат по 1 000 000 строк. Это не
stage-only тест и не открытие ранее подготовленного дампа. Принудительный GC
использовался только для измерения **после** успешной проверки, а не для того,
чтобы сделать reload проходимым.

Это результат для одного повторяющегося синтетического fixture в конкретном
Chromium sandbox, а не гарантия для любого пользовательского файла, устройства
или профиля браузера. Времена ниже — единичный прогон, не benchmark.

## Что изменилось в хранении

### 1. Основной каталог теперь тоже хранится gzip-страницами

Схема Dexie version 8 добавляет `productPages`. Для каталога от 20 000 строк
`BrowserProductStore` публикует `meta.productStorage` формата `pages-v1`:

- строки сортируются по внутреннему ID и делятся на страницы не более 1000
  записей и ориентировочно 512 КиБ;
- `keys` и `lastIds` позволяют читать страницы последовательно и находить строку
  через `bulkGet` без вторичного индекса на каждую запись;
- указатель и ревизия `meta.catalog` меняются атомарно после подготовки всех
  страниц;
- неизменённые страницы сравниваются с прежними и используются повторно;
- до публикации прежний указатель остаётся действующим; после публикации GC
  удаляет legacy `products` и страницы, не входящие в текущее поколение.

Маленькие и старые базы продолжают читаться из `products`. Если существует
корректный page pointer, он авторитетен. Битый gzip, неизвестный encoding,
неправильный count, пропущенная/дополнительная страница, нарушение порядка ID
или несовпадение `lastIds` — fail-closed ошибка, а не пустой каталог.

`toArray()` при paged boot применяет normalization к каждой прочитанной странице.
Это не даёт накапливать одновременно полный массив сырых structured-clone строк
и второй полный массив нормализованных строк. Итоговые `S.rows`/`S.view` всё же
материализуются целиком: UI не стал постраничным.

### 2. Copy-on-write undo вместо второй логической копии products

Для paged-каталога checkpoint сохраняет прежний указатель и удерживает его
поколение страниц. Пока Apply владеет checkpoint, GC старого поколения запрещён.
Новое поколение создаётся отдельно, а restore возвращает прежний pointer в той
же recovery-семантике.

Поэтому во втором million-row Apply `applyUndo` содержит **0 логических страниц
products**; HVC и другие служебные таблицы сохраняют собственный точный backup.
Обычный structured-clone undo остаётся для маленьких/legacy каталогов.
Отмена, quota failure, crash/reopen, persistent/manual recovery и защита от
второй вкладки не заменены best-effort удалением данных.

### 3. Компактный HVC без третьей копии графа связей

- `byArt`, `byOe` и `bySku` используют `BrowserCompactSetIndex`: singleton
  хранится строкой, короткий список — массивом, длинный — `Set`. Наружный API
  остаётся Set/Map-совместимым.
- `cross` — производный `BrowserCrossIndex` поверх канонических `byArt`/`byOe`,
  а не третий Map с повторной конкатенацией всех ключей. Размер, iteration,
  `get/has/set/delete`, save и reload сохраняют прежнюю модель связей.
- Значения `oe`/`parts` убирают повторяющиеся default-поля в prototype, а
  собственная маска сохраняет различие между отсутствующим свойством и явно
  присутствующим default. При persistence значения снова материализуются.
- HVC pages по-прежнему ограничены 1000 записями, имеют собственное поколение,
  exact reuse и post-publish GC.
- Публикация после load перемещает уже проверенные compact raw values из private
  staging в существующие Map. Она не строит второй destination graph из `cross`
  и не клонирует каждый singleton. При ошибке до публикации старый граф не
  подменяется половиной нового.

### 4. Общий совместимый page codec

`keyPages`, обычный `applyUndo`, HVC и `productPages` используют
`BrowserPageCodec` и встроенный синхронный `fflate.gzipSync`/`gunzipSync`.
Асинхронный внешний `CompressionStream` не вставляется в живую Dexie-транзакцию.

Допустимы смешанные поколения:

- прежнее `records`/`values` — structured clone;
- `gzip-json-v1` — обычный JSON UTF-8, затем gzip;
- `gzip-json-v2` — tagged JSON UTF-8, затем gzip.

Tagged формат точно сохраняет собственные `undefined`, `NaN`, бесконечности,
`-0` и `BigInt`. Неподходящие для JSON `Date`, `ArrayBuffer`/typed arrays,
`Map`, `Set`, циклы, повторные ссылки, разреженные массивы и нестандартные
прототипы остаются structured clone. JSON не используется как универсальный
«rehome» произвольной карточки.

Сжатие сохраняется только если payload меньше JSON UTF-8. Неизвестный encoding,
битый gzip, неверный `rawBytes`/`count` или повреждённая структура — ошибка
чтения, не частичная выборка. Старые данные читаются вместе с новыми без
массовой миграции. Переход на SQL не требуется.

## Освобождение RAM перед настоящим reload

Chromium мог удерживать detached heap прежнего realm, пока новый realm читал
миллион строк. `releaseCatalogMemoryOnUnload()` освобождает каталог, HVC и
связанные кэши **только при полностью clean, idle и успешно загруженном
состоянии**.

Перед очисткой устанавливается `S._bootReady=false`, поэтому поздний autosave
не может принять намеренно очищенный RAM за новый пустой каталог. При dirty или
pending persistence, активном pipeline/import/checkpoint, конфликте, ошибке
записи/HVC либо volatile storage граф не очищается. Сохраняются прежние
предупреждение о незавершённой записи и попытка `persistNow()` на `pagehide`.

Обработчик вызывается из `beforeunload`; не-bfCache `pagehide` остаётся fallback.
В использованном headless Chromium наблюдался `beforeunload`, а `pagehide` при
navigation не наблюдался, поэтому pagehide-only вариант не считается проверкой.
Million E2E дополнительно проверяет, что искусственно установленный dirty flag
запрещает release и сохраняет тот же live row array.

## Измерения million-row Apply → reload → exact verification

### Время

| Этап | Время |
| --- | ---: |
| Первый Apply, wall time harness | 63 909 мс |
| Первый `Import.apply()` по журналу приложения | 59 062 мс |
| Второй Apply, wall time harness | 696 940 мс |
| Второй `Import.apply()` по журналу приложения | 687 710 мс |
| Пересчёт и запись второго Apply | 530 895 мс |
| Запись каталога во втором Apply | 456 045 мс |
| HVC-save во втором Apply | 163 234 мс |
| Полный sampled workflow до конца проверки | 1 039 666 мс |

### Память процесса Chromium и CDP heap

| Метрика | Значение |
| --- | ---: |
| Peak `Runtime.getHeapUsage.usedSize` | 1 943 300 652 Б |
| Peak Chromium RSS | 2 533 392 384 Б |
| Peak Chromium PSS | 2 522 372 096 Б |
| CDP heap после финального forced GC | 1 272 094 828 Б |

RSS и PSS peaks относятся к разным samples и не описывают один момент. Это
измерения одного Chromium в sandbox (`--single-process` в использованном
launcher), не бюджет памяти для всех браузеров. Пик близок к 2 ГБ CDP heap:
запас для более широких карточек и более плотного OE-графа не доказан.

Отдельный supplementary probe на сохранённом million profile также прошёл два
последовательных boot в одной вкладке и exact-цикл по 1 000 000 строк: первый
boot 154 761 мс, второй 230 784 мс. Его peak CDP heap — 1 895 858 368 Б,
RSS/PSS — 2 483 142 656 / 2 484 588 544 Б. Этот probe подтверждает повторный
same-tab reopen, но не заменяет описанный выше fresh Apply acceptance.

### IndexedDB

| Область | Страницы | raw JSON UTF-8 | gzip payload |
| --- | ---: | ---: | ---: |
| Primary products | 12 049 / 12 049 packed | 1 589 123 175 Б | 59 570 373 Б |
| Source key index | 1000 / 1000 packed | 84 001 000 Б | 2 925 665 Б |
| Products во втором COW checkpoint | 0 логических страниц | — | — |

HVC после reload:

| Реестр | Записей | Страниц |
| --- | ---: | ---: |
| `hvcOe` | 1 000 000 | 2165 |
| `hvcParts` | 1 000 000 | 2494 |
| `hvcCross` | 1 000 000 | 1000 |
| `hvcPrices` | 1 000 000 | 1000 |

Persistent Chromium profile после успешного сценария занимает **87 284 034 Б**
по `du -sb` (`78M` по `du -sh`). Raw JSON — диагностическая величина codec, а не
точный размер гипотетической прежней IndexedDB. Gzip payload не включает
metadata, источники, индексы, WAL и служебные файлы профиля. Сильная
повторяемость fixture делает коэффициент сжатия непереносимым на произвольные
прайсы.

## Остальные проверки

### Node + shipped Dexie + fake-indexeddb

PASS на финальном revision:

- `tests/run-tests.js` — общий regression suite;
- `tests/browser-product-pages-indexeddb.js` — sorted exact reads/bulkGet,
  unchanged-page reuse, COW undo/commit GC и corrupt-page fail closed;
- `tests/persist-reopen-parity-indexeddb.js` — 8 строк × 16 полей, OE-поля и
  canonical provenance после reopen;
- `tests/compact-row-cow.js` — общее all-NaN storage, copy-on-write setters и
  exact clones;
- `tests/browser-key-pages-indexeddb.js` — 12 000 перемешанных свидетельств,
  arbitrary order, splits, exact signatures, conflict propagation,
  missing-key/corrupt-page fail closed и legacy compatibility;
- `tests/browser-apply-checkpoint-indexeddb.js` — bounded backup, tagged values,
  atomic restore + failure rollback, quota/cancel, cross-tab writer guard,
  crash/reopen, orphan/missing checkpoint и SQL isolation;
- `tests/hvc-pages-indexeddb.js` — 20 003 записи в каждом реестре, exact reopen,
  unchanged/one-page delta, rollback, corrupt/duplicate/missing metadata/pages,
  shrink/empty;
- `tests/hvc-stream-load-indexeddb.js` — streaming load, canonical/legacy merge
  parity, stable Map identities, snapshot consistency и late-failure
  preservation;
- `tests/browser-import-sources-indexeddb.js` — 12 002 строки, gzip/legacy
  source pages, bounded preview, locks, conflicts, remapping, reopen, cleanup и
  SQL isolation;
- `tests/browser-import-sources-xlsx-stream.js`,
  `tests/source-registry-indexeddb.js` — PASS.

Fault-injection stderr в этих suites ожидаем: тесты намеренно вызывают
AbortError, corrupt pages и checkpoint failures. Он не является скрытым PASS
физического повреждения диска.

### Реальный Chromium

- `tests/browser-import-e2e.js`: fresh million-row Apply → OE Apply →
  `location.reload()` → exact verification — PASS; ранее также пройдены
  1000, 20 003 и 100 000 строк.
- `tests/browser-import-abort-e2e.js`: transient read retry, persistent read
  failure, повторная atomic restore, exhausted/manual recovery — PASS.
- `tests/browser-wide-values-e2e.js`: обычный и pre-enriched wide fixtures по
  1200 SKU, exact reopen, source/undo page bounds и cleanup — PASS.
- Syntax check извлечённого inline script и `git diff --check` — PASS.

## Что остаётся ограничением

1. **RAM всё ещё масштабируется от живого каталога и графа.** Постраничное
   IndexedDB не означает постраничный UI: `S.rows`, `S.view`, HVC и merge
   материализуются. Миллион более широких карточек или несколько OE на SKU
   могут потребовать заметно больше подтверждённого пика.
2. **Gzip не ускоряет каждый Apply.** Он добавляет CPU, JSON/payload одной
   страницы и I/O. Второй million Apply занял около 11 минут; общая скорость
   не обещается.
3. **COW временно хранит два поколения.** Это устраняет логическую копию строк
   в `applyUndo`, но не отменяет физическое перекрытие старых и новых страниц
   до commit/GC. Нужен свободный диск и корректная квота.
4. **Не всякая страница сжимаема.** Случайные и бинарные данные могут остаться
   structured clone; маленькие страницы могут не иметь gzip.
5. **Recovery не равен восстановлению любого физического повреждения.** Нельзя
   очищать сайт/БД, слепо повторять запись или молча заменять повреждённые
   данные пустыми. Сначала сохранить доступный экспорт и диагностику этапа.
6. **Пользовательские файлы требуют репетиции на копии профиля.** Проверять
   нужно не только Apply, но и настоящий reload с exact-сверкой, свободное
   место, `navigator.storage.estimate()` и отсутствие persistence errors.

Предыдущий этап source paging/gzip: `browser-source-compression-12.9.178.md`.
