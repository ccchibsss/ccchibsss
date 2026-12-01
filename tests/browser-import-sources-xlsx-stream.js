// stage() на большом XLSX должен идти потоковым reader-ом, а не SheetJS.
// NODE_PATH=.arena/idb-tests/node_modules node tests/browser-import-sources-xlsx-stream.js
const fs=require('fs'),vm=require('vm'),assert=require('assert'),fidb=require('fake-indexeddb');
const h=fs.readFileSync(__dirname+'/../index.html','utf8'),lib=[...h.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1];
const fixture=Buffer.from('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','base64');

const urls=new Map();let seq=0;
class Worker {
  constructor(url){
    const source=urls.get(url);
    assert(source,'неизвестный blob URL воркера');
    this.dead=false;
    const self={postMessage:m=>setTimeout(()=>{if(!this.dead&&this.onmessage)this.onmessage({data:m});},0)};
    const ctx={self,console,setTimeout,clearTimeout,TextDecoder,DecompressionStream,Blob,File,Uint8Array,Number,String,Array,Object,Map,RegExp,Error,Math,JSON,parseInt,isFinite};
    vm.createContext(ctx);this.ctx=ctx;
    this.ready=(typeof source==='string'?Promise.resolve(source):source.text()).then(text=>vm.runInContext(text,ctx));
  }
  postMessage(m){this.ready.then(()=>new Promise(r=>setTimeout(r,0))).then(()=>{if(!this.dead)this.ctx.self.onmessage({data:m});});}
  terminate(){this.dead=true;}
}
const c={...fidb,console,setTimeout,clearTimeout,setInterval,clearInterval,queueMicrotask,AbortController,structuredClone,TextDecoder,TextEncoder,Blob,File,CompressionStream,DecompressionStream,performance,CustomEvent:class{constructor(t){this.type=t}},location:{protocol:'http:'},navigator:{},StorageCtl:{},uid:p=>p+'-'+(++seq),PyEngine:{processingMode:()=>'browser'},UCCancel:{check(){}},Prog:{msg(){},step(){}},Worker,URL:{createObjectURL:src=>{const u='blob:'+(++seq);urls.set(u,src);return u;},revokeObjectURL:u=>urls.delete(u)}};
c.window=c;c.self=c;
vm.createContext(c);
const recordBytesStart=h.indexOf('  recordBytes(',h.indexOf('const StorageCtl')),recordBytesEnd=h.indexOf('\n  *productBatches',recordBytesStart);
vm.runInContext('Object.assign(StorageCtl,{'+h.slice(recordBytesStart,recordBytesEnd)+'})',c);
vm.runInContext(h.slice(h.indexOf('const BrowserImportIO = {'),h.indexOf('const BrowserApplyCheckpoint = {')),c);
vm.runInContext(lib,c);
const ca=h.indexOf('const CsvStream = {'),cb=h.indexOf('\n/* Воркер XLSX',ca);vm.runInContext(h.slice(ca,cb)+';this.Csv=CsvStream;',c);
vm.runInContext(h.slice(h.indexOf('const RBYTES_NONASCII'),h.indexOf('\n',h.indexOf('const RBYTES_NONASCII'))+1),c);
const a=h.indexOf('const BrowserImportSources = {'),b=h.indexOf('const Import = {',a);
let slice=h.slice(a,b);
assert(slice.includes('const XLSX_STREAM_MIN = 8 * 1024 * 1024;'),'в срез не попал потоковый reader');
slice=slice.replace('const XLSX_STREAM_MIN = 8 * 1024 * 1024;','const XLSX_STREAM_MIN = 1;');
vm.runInContext(slice+';this.B=BrowserImportSources;this.W=BrowserSourceXlsxStreamWorker;',c);
c.W();
const B=c.B;

(async()=>{
  let sheetjsCalls=0;
  B.xlsx=async()=>{sheetjsCalls++;throw new Error('stage() ушёл в SheetJS вместо потока');};
  const file=new File([fixture],'shared.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  assert.strictEqual(B.streamable(file),true,'.xlsx выше порога — потоковый путь');
  assert.strictEqual(B.streamable(new File([fixture],'legacy.xls')),false,'старый .xls не должен идти в ZIP-reader');
  const s=await B.stage(file);
  assert.strictEqual(sheetjsCalls,0,'большой XLSX должен читаться потоково');
  assert.deepStrictEqual([...s.headers],['Артикул','Бренд','Название']);
  assert.strictEqual(s.total,3,'строк данных');
  assert.strictEqual(s.storage,'pages-v2');
  assert.strictEqual(s.preview.length,3);
  const rows=await B.page(s.id,0,3);
  assert.deepStrictEqual(Array.from(rows,r=>Array.from(r)),[
    ['A001','PATRON','Товар & <тест>',1.25,'',true,'','inline'],
    ['\u007fхвост','','  пробелы  ','',false],
    ['фото']
  ]);
  await B.remove(s.id);

  /* Отмена во время потока: воркер снят, недописанный источник удалён. */
  let checks=0;
  c.UCCancel.check=()=>{if(++checks>1)throw new Error('cancelled');};
  await assert.rejects(()=>B.stage(file),/cancelled/);
  c.UCCancel.check=()=>{};
  assert.strictEqual(await B.database().sources.count(),0,'источник после отмены');
  assert.strictEqual(await B.database().rowPages.count(),0,'страницы после отмены');

  /* Дисковый импорт: тот же reader и протокол headers/go/batch/done. */
  const da=h.indexOf('const DiskImport = {'),db_=h.indexOf('/* Browser-only immutable input tables',da);
  vm.runInContext(h.slice(da,db_)+';this.D=DiskImport;',c);
  c.D._abort=false;
  const session=await c.D._xlsxBegin(file);
  assert.deepStrictEqual([...session.headers],['Артикул','Бренд','Название']);
  const diskRows=[];
  const diskTotal=await session.drain(r=>diskRows.push(r),async()=>{});
  assert.strictEqual(diskTotal,3,'дисковый импорт: строк данных');
  assert.strictEqual(diskRows.length,3);
  assert.strictEqual(diskRows[1][0],'\u007fхвост');
  console.log('OK: stage() и дисковый импорт читают XLSX ≥ порога потоково, заголовки и строки совпадают');
})().catch(e=>{console.error(e);process.exit(1);});
