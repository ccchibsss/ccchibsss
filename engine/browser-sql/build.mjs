import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
const out = 'worker.bundle.js';
await build({ entryPoints: ['src/worker.js'], outfile: out, bundle: true, format: 'iife', platform: 'browser', target: 'es2022', minify: true, legalComments: 'none' });
const wasm = await readFile('node_modules/wa-sqlite/dist/wa-sqlite-async.wasm');
const worker = await readFile(out, 'utf8');
const payload = Buffer.from(worker + '\n//# sourceURL=uc-large-catalog-worker.js').toString('base64');
const wasm64 = wasm.toString('base64');
const ui = await readFile('src/ui.js', 'utf8');
const tag = `<!-- BEGIN GENERATED UC LARGE CATALOG SQLITE RUNTIME -->\n<script id="ucSqliteWorkerPayload" type="application/octet-stream">${payload}</script>\n<script id="ucSqliteWasmPayload" type="application/octet-stream">${wasm64}</script>\n<script>\n${ui}\n</script>\n<!-- END GENERATED UC LARGE CATALOG SQLITE RUNTIME -->`;
const html = await readFile('../../index.html', 'utf8');
const begin = '<!-- BEGIN GENERATED UC LARGE CATALOG SQLITE RUNTIME -->';
const end = '<!-- END GENERATED UC LARGE CATALOG SQLITE RUNTIME -->';
let clean = html;
if (html.includes(begin)) {
  const start = html.indexOf(begin), finish = html.indexOf(end, start);
  if (finish < 0) throw new Error('generated runtime end marker missing');
  const suffix = html.slice(finish + end.length).replace(/^(?:\r?\n)+/, '');
  clean = html.slice(0, start) + suffix;
}
const closingBody = clean.lastIndexOf('</body>');
if (closingBody < 0) throw new Error('index.html has no closing body tag');
await writeFile('../../index.html', clean.slice(0, closingBody) + `${tag}\n` + clean.slice(closingBody));
console.log(`Embedded worker ${worker.length} chars and WASM ${wasm.length} bytes in index.html`);
