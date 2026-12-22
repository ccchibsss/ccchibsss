# Browser-only SQLite catalog prototype

This prototype is embedded into the single-file `index.html` by `npm run build`. It uses the pinned `wa-sqlite@1.0.0` async WASM build, `IDBBatchAtomicVFS`, a Blob Dedicated Worker and an IndexedDB database named `UC_LargeCatalog_v1`. No Python process, localhost endpoint, CDN or separate application is used by this new path.

The `Большой каталог · браузерный SQL` control is intentionally separate from the existing catalog and Python SQL toggle. It currently supports a UTF-8 CSV import (replace-only) with bounded row/byte batches (max 200 rows / 384 KiB per write; 64 KiB per row), persistent SQLite rows and 50-row SQL paging (bounded response size). It stores each record as JSON text in SQLite. It does **not** yet map fields into the production schema, enrich, calculate economics, export, cancel an import, or publish data into `S.rows`; none of those are claimed as implemented. Do not use it as the sole copy of production data.

## Build and local smoke test

From this directory:

```sh
npm ci
npm test
npm run build
```

`smoke.mjs` verifies the async SQLite/WASM build and SQL operations using the upstream memory VFS. It does not prove that IndexedDB VFS works from `file://`.

## Required next validation before production data

Run the embedded page directly from `file://` in supported browsers and test IndexedDB availability, first open, reload persistence, Unicode/quoted/multiline CSV, failed import rollback, quota exhaustion, concurrent tabs, and interrupted writes. Then benchmark 100k / 500k wide rows and measure memory/quota. The embedded runtime has been exercised in real Chromium from `file://` with normal web security enabled: Blob Worker startup, IndexedDB VFS, UTF-8 quoted/multiline CSV, semicolon and comma delimiters, a 450-row multi-batch import, SQL paging, reload persistence and rollback of a rejected replacement all pass. This does not establish behavior in Firefox/Safari, storage quota exhaustion, abrupt browser/process termination, or 100k/500k-row performance. Exact enrichment/economics parity must be differential-tested before those actions can be enabled.

Optional Chromium end-to-end test (test dependencies remain outside the tracked tree):

```sh
npm install --prefix .arena/browser-tests playwright-core@1.58.2 @sparticuz/chromium@143.0.4 --no-save
NODE_PATH=.arena/browser-tests/node_modules node tests/browser-large-catalog-file-e2e.js
```
