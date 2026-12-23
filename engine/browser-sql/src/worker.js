import SQLiteESMFactory from 'wa-sqlite/dist/wa-sqlite-async.mjs';
import * as SQLite from 'wa-sqlite';
import { IDBBatchAtomicVFS } from 'wa-sqlite/src/examples/IDBBatchAtomicVFS.js';

let sqlite3, db, ready;
const DB_NAME = 'UC_LargeCatalog_v1';
function quote(value) { return "'" + String(value).replace(/'/g, "''") + "'"; }
async function initialize(wasmBinary) {
  const module = await SQLiteESMFactory({ wasmBinary, locateFile: () => 'data:application/octet-stream;base64,' });
  sqlite3 = SQLite.Factory(module);
  const vfs = new IDBBatchAtomicVFS(DB_NAME);
  await sqlite3.vfs_register(vfs, true);
  db = await sqlite3.open_v2('catalog.sqlite', SQLite.SQLITE_OPEN_READWRITE | SQLite.SQLITE_OPEN_CREATE, vfs.name);
  await sqlite3.exec(db, 'PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS catalog_rows (id INTEGER PRIMARY KEY, payload TEXT NOT NULL);');
  return { sqlite: sqlite3.libversion(), storage: 'IndexedDB VFS', database: DB_NAME };
}
async function exec(sql) { await sqlite3.exec(db, sql); }
async function query(sql) {
  const results=[];
  await sqlite3.exec(db, sql, (row, columns) => results.push(Object.fromEntries(columns.map((c,i)=>[c,row[i]]))));
  return results;
}
async function handle(message) {
  if (message.type === 'init') return await (ready ||= initialize(new Uint8Array(message.wasm)));
  await ready;
  if (message.type === 'replace') {
    await exec('BEGIN IMMEDIATE; DELETE FROM catalog_rows;');
    return { ok: true };
  }
  if (message.type === 'append') {
    const values=message.rows.map(row=>'('+quote(JSON.stringify(row))+')').join(',');
    if(values) await exec('INSERT INTO catalog_rows(payload) VALUES '+values+';');
    return { inserted: message.rows.length };
  }
  if (message.type === 'commit') { await exec('COMMIT;'); return { ok: true }; }
  if (message.type === 'rollback') { await exec('ROLLBACK;'); return { ok: true }; }
  if (message.type === 'count') return { count: (await query('SELECT COUNT(*) AS n FROM catalog_rows'))[0].n };
  if (message.type === 'page') {
    const limit=Math.max(1,Math.min(50,Number(message.limit)||50));
    const offset=Math.max(0,Number(message.offset)||0);
    return await query(`SELECT id, payload FROM catalog_rows ORDER BY id LIMIT ${limit} OFFSET ${offset}`);
  }
  throw new Error('Unknown catalog command');
}
let commandQueue = Promise.resolve();
self.onmessage = event => {
  const { id, ...message } = event.data || {};
  commandQueue = commandQueue.then(async () => {
    try { self.postMessage({ id, ok: true, result: await handle(message) }); }
    catch (error) { self.postMessage({ id, ok: false, error: String(error?.message || error) }); }
  });
};
