# Large Catalog mode — browser-only architecture (file://)

Status: approved direction from product discussion; implementation is a multi-stage migration. The existing Python/HTTP SQL route is not the target for this mode.

## Locked requirements

- Runs from the existing monolithic `index.html`, including `file://` launch.
- No Python process, localhost API, network dependency or separately opened app.
- SQLite is embedded as WebAssembly and all database work runs in a Dedicated Worker.
- Durable browser storage must work without COOP/COEP headers. OPFS synchronous VFS is not an acceptable requirement because file origins cannot configure those response headers.
- The Large Catalog workflow is initially a focused mode: import → enrich → explicit exact economics calculation → paged review → streamed export.
- The browser UI must never receive the whole catalog or all calculation results as one message. Main-thread messages are bounded batches and yield between batches.
- Existing business behavior is the source of truth. No approximate Python formulas and no silent formula substitutions.

## Proposed engine

SQLite-WASM with an IndexedDB-backed asynchronous VFS, initialized inside a Blob Dedicated Worker so the user can still open the single HTML file directly. The VFS and SQLite runtime are bundled locally in the HTML; no CDN or runtime install. Worker owns the only SQL connection. Inputs are staged in a revisioned SQL table and published atomically after validation. Results are persisted with the same catalog revision and input/settings fingerprint.

A Worker command protocol provides `open`, `beginImport`, `writeBatch`, `commitImport`, `abort`, `enrich`, `calculate`, `page`, `count`, `exportStream`, `cancel`, and `diagnostics`. Requests have monotonically increasing job IDs, revision checks, progress messages and cancellation. Each command has explicit row/byte caps. Main-thread UI only requests pages and aggregates.

## Accuracy is a release gate

The current Python/SQLite engine is not a sufficient reference for exact parity (see `docs/audit-parity-followup.md`). Porting its approximation would violate the requirement. Before enabling SQL results, differential tests must compare the actual browser algorithms against Worker results for every marketplace, scheme, taxes, per-SKU overrides, tariff thresholds, rounding, anomalies/quarantine, enrichment modes, OE donors and provenance. A mismatch fails the job before publishing; there is no automatic browser fallback that changes semantics.

The exact computation implementation should reuse/transpile the existing JS calculation source into a Worker-compatible bundle where feasible. Where a calculation cannot be run unchanged, port it with input/output parity tests before routing production data to it. The SQL tables handle storage, filtering, joining and paging; exact calculation semantics are a versioned compute layer, not guessed SQL approximations.

## Migration stages

1. **Runtime proof:** vendor and license one SQLite-WASM build; Blob Worker; IndexedDB VFS; run under Chromium `file://`; reopen persistence; test interrupted transaction, cancellation and quota errors. Benchmark 100k / 500k wide rows. Do not touch production catalog route until this passes.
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
