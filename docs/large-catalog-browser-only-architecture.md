# Large Catalog mode — browser-only architecture (file://)

Status: browser-only prototype integrated into the monolithic UI (CSV replace import, IndexedDB-backed SQLite storage, paged review). Chromium has verified the Blob Worker + IndexedDB VFS directly from `file://`, including reload persistence and rollback after a rejected replacement. It remains isolated from `S.rows`; enrichment, exact calculations, export and publication are not implemented. Firefox/Safari, quota exhaustion, crash recovery and 100k/500k performance remain unverified. The existing Python/HTTP SQL route is not the target for this mode.

## Locked requirements

- Runs from the existing monolithic `index.html`, including `file://` launch.
- No Python process, localhost API, network dependency or separately opened app.
- SQLite is embedded as WebAssembly and all database work runs in a Dedicated Worker.
- Durable browser storage must work without COOP/COEP headers. OPFS synchronous VFS is not an acceptable requirement because file origins cannot configure those response headers.
- The Large Catalog workflow is initially a focused mode: import → enrich → explicit exact economics calculation → paged review → streamed export.
- The browser UI must never receive the whole catalog or all calculation results as one message. Main-thread messages are bounded batches and yield between batches.
- Existing business behavior is the source of truth. No approximate Python formulas and no silent formula substitutions.

## GitHub research and selected engine

Star counts checked from the GitHub repository API during this review (they change over time):

| Project | Stars | What it does | Fit for `file://` large catalog |
|---|---:|---|---|
| [`sql-js/sql.js`](https://github.com/sql-js/sql.js) | ~13.7k | Full SQLite compiled to WASM; default DB lives in memory, persistence exports/imports a whole database image. | High adoption, but wrong default persistence/memory model for this workload. |
| [`jlongster/absurd-sql`](https://github.com/jlongster/absurd-sql) | ~4.3k | IndexedDB-backed SQLite VFS, reads/writes blocks rather than the whole image. | Closest high-star precedent, but its documented main path requires Worker + SharedArrayBuffer/COOP/COEP; `file://` cannot set response headers. Fallback mode exists but has concurrency constraints. |
| [`phiresky/sql.js-httpvfs`](https://github.com/phiresky/sql.js-httpvfs) | ~3.7k | HTTP range-backed access to static SQLite databases. | Read-only/static-hosting design; cannot own live import/enrichment/calculation writes. |
| [`rhashimoto/wa-sqlite`](https://github.com/rhashimoto/wa-sqlite) | ~1.4k | SQLite WASM with async API and pluggable VFS. `IDBBatchAtomicVFS` stores DB pages in IndexedDB. | Best technical fit: IDB VFS works in Window/Worker and does not require OPFS or COOP/COEP. It has fewer stars than the alternatives; its IDB VFS is still labeled example/proof-of-concept, so reliability testing is mandatory. |
| [`sqlite/sqlite-wasm`](https://github.com/sqlite/sqlite-wasm) | ~1.1k | Official SQLite WASM package; OPFS and worker demos. | Official and actively maintained, but the OPFS worker path requires isolation headers; the alternative KVVFS is for small key-value storage, not a large catalog. |

The highest-star options are not automatically the right architecture: sql.js materializes its DB in memory, absurd-sql has an origin-isolation requirement in its main path, and sql.js-httpvfs is read-only. The best fit found is wa-sqlite with IndexedDB VFS, subject to validating its example-quality VFS for durability.

Selected design: bundle `wa-sqlite` locally and initialize its async build + IDBBatchAtomicVFS inside a Blob Dedicated Worker. Worker source and WASM bytes must be embedded/generated into the monolithic HTML so direct `file://` does not fetch a separate worker/module/WASM asset. No CDN or runtime install. IndexedDB stores SQLite pages instead of a single serialized database image. The Worker owns the only SQL connection; inputs are staged in a revisioned table and published after validation, with results keyed to the catalog revision and settings fingerprint.

A Worker command protocol provides `open`, `beginImport`, `writeBatch`, `commitImport`, `abort`, `enrich`, `calculate`, `page`, `count`, `exportStream`, `cancel`, and `diagnostics`. Requests have monotonically increasing job IDs, revision checks, progress messages and cancellation. Each command has explicit row/byte caps. Main-thread UI only requests pages and aggregates.

## Accuracy is a release gate

The current Python/SQLite engine is not a sufficient reference for exact parity (see `docs/audit-parity-followup.md`). Porting its approximation would violate the requirement. Before enabling SQL results, differential tests must compare the actual browser algorithms against Worker results for every marketplace, scheme, taxes, per-SKU overrides, tariff thresholds, rounding, anomalies/quarantine, enrichment modes, OE donors and provenance. A mismatch fails the job before publishing; there is no automatic browser fallback that changes semantics.

The exact computation implementation should reuse/transpile the existing JS calculation source into a Worker-compatible bundle where feasible. Where a calculation cannot be run unchanged, port it with input/output parity tests before routing production data to it. The SQL tables handle storage, filtering, joining and paging; exact calculation semantics are a versioned compute layer, not guessed SQL approximations.

## Migration stages

1. **Runtime proof:** vendor and license one SQLite-WASM build; Blob Worker; IndexedDB VFS; Chromium `file://` startup, CSV import, reload persistence and rejected-import rollback are verified (`tests/browser-large-catalog-file-e2e.js`). Remaining gates: interrupted-process recovery, cancellation, quota errors, other supported browsers and 100k / 500k wide-row benchmarks. Do not route production catalog data until these pass.
2. **Large Catalog data store:** revisioned staged import, validated atomic publish, paged queries, bounded memory protocol and diagnostics. Retain existing browser mode unchanged.
3. **Focused UI workflow:** explicit Large Catalog mode with virtualized table and only the agreed core workflow. Do not let existing screens accidentally call `S.rows` as if it were complete; gate unsupported sections explicitly.
4. **Exact enrichment:** port all existing enrichment rules and source/review metadata with differential tests; only then enable the button.
5. **Exact economics:** port/reuse all five marketplace calculations, thresholds, monthly rounding, tax and per-row overrides. Differential suite and large synthetic benchmark required before release.
6. **Streaming export and fault recovery:** page data/results to CSV/XLSX output without full matrices; retain input and published catalog on cancellation, quota or worker failure.

## Acceptance targets

- `file://` works in the supported browsers without external network access.
- A 100k-row wide catalog can import, enrich, calculate, page and export with bounded messages; main-thread responsiveness remains interactive and cancel works.
- 500k-row benchmark records peak Worker memory, main-thread memory, IndexedDB quota use, stage timings and output hash. The product must show a clear, non-destructive capacity warning if browser storage/memory is insufficient.
- Differential tests have no unexplained calculation/enrichment mismatches; all exactness claims cite the covered matrix.

## Current limitation

Do not describe PR #139's local Python SQL mode as this architecture. Its result batching makes that existing route more responsive, but it still hydrates `S.rows`, requires an external process, and Python computation is not the exact browser business engine. The browser-only mode must be a separate, explicitly selected route until its parity and persistence gates pass.
