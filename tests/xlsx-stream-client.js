/* Потоковый XLSX-reader (v12.9.177): сверка с SheetJS и протоколы воркеров.
   Тест не требует браузера: File/Blob/DecompressionStream есть в Node 20+. */
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const html=fs.readFileSync(__dirname+'/../index.html','utf8');

function functionSource(name) {
  const at=html.indexOf('function '+name+'(');
  assert(at>=0,'в index.html нет function '+name);
  let i=html.indexOf('{',at),depth=0;
  for(;i<html.length;i++){
    if(html[i]==='{')depth++;
    else if(html[i]==='}'){depth--;if(!depth)return html.slice(at,i+1);}
  }
  throw new Error('не закрыта function '+name);
}
const sheetjs=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('xlsx встроен офлайн'));
assert(sheetjs,'встроенный SheetJS не найден');
const coreSrc=html.slice(html.indexOf('/* XLSX-STREAM-CORE-BEGIN */'),html.indexOf('/* XLSX-STREAM-CORE-END */'));
assert(coreSrc.includes('function XlsxStreamCore'),'маркеры потокового reader не найдены');

function baseContext(extra={}) {
  const ctx={console,Date,Math,JSON,parseInt,parseFloat,isNaN,isFinite,Array,Object,String,Number,Boolean,RegExp,Error,TypeError,
    Uint8Array,ArrayBuffer,DataView,TextDecoder,TextEncoder,Buffer,setTimeout,clearTimeout,Blob,File,DecompressionStream,...extra};
  ctx.global=ctx;ctx.window=ctx;ctx.self=ctx.self||ctx;
  vm.createContext(ctx);
  return ctx;
}
const ctx=baseContext();
vm.runInContext(sheetjs,ctx);
vm.runInContext(coreSrc+';this.XlsxStreamCore=XlsxStreamCore;',ctx);
const X=ctx.XLSX,core=ctx.XlsxStreamCore();

const trimRow=row=>{let n=row.length;while(n&&String(row[n-1]==null?'':row[n-1])==='')n--;return row.slice(0,n);};
const notEmpty=row=>row.some(v=>String(v==null?'':v).trim()!=='');
async function streamRows(bytes,name='fixture.xlsx'){
  const out=[];
  for await(const batch of core.rows(new ctx.File([bytes],name)))out.push(...batch.map(trimRow));
  return out;
}
function sheetRows(bytes){
  const wb=X.read(new Uint8Array(bytes),{type:'array',cellDates:false,sheets:0});
  const ws=wb.Sheets[wb.SheetNames[0]],ref=X.utils.decode_range(ws['!ref']),out=[];
  for(let r=ref.s.r;r<=ref.e.r;r+=1000){
    const rows=X.utils.sheet_to_json(ws,{header:1,raw:true,defval:'',blankrows:false,
      range:{s:{r,c:ref.s.c},e:{r:Math.min(r+999,ref.e.r),c:ref.e.c}}});
    for(const row of rows){const t=trimRow(row);if(notEmpty(t))out.push(t);}
  }
  return out;
}

(async()=>{
  /* ---- 1. Книга, собранная SheetJS: inlineStr, числа, boolean, формула, дата ---- */
  const ws=X.utils.aoa_to_sheet([
    ['Артикул','Бренд','Название','Вес','Флаг','Дата','Формула','Ошибка','Разреженная'],
    ['A001','PATRON','Товар «ёлка» & <тест>',1.25,true,null,null,null,'хвост'],
    [12345,'CTR','  пробелы  ','','','','','',''],
    ['   ','','  ','','','','','','']
  ]);
  ws['F2']={t:'n',v:45322,z:'yyyy-mm-dd'};   /* датная ячейка остаётся серийником */
  ws['G2']={t:'n',f:'1+1',v:2};              /* кэш формулы */
  ws['H2']={t:'e',v:'#N/A'};                 /* ошибка не создаёт значение */
  const wb=X.utils.book_new();X.utils.book_append_sheet(wb,ws,'Данные');
  const inline=Buffer.from(X.write(wb,{type:'array',bookType:'xlsx',compression:true}));
  const gotInline=await streamRows(inline,'inline.xlsx');
  assert.deepStrictEqual(gotInline,sheetRows(inline),'inline: потоковый reader разошёлся с SheetJS');
  assert.strictEqual(gotInline[1][5],45322,'дата должна остаться серийным числом');
  assert.strictEqual(gotInline[1][6],2,'кэш формулы');
  assert.ok(!gotInline[1].includes('#N/A'),'ошибочная ячейка не должна попадать в строку');
  const meta=await core.inspect(new ctx.File([inline],'inline.xlsx'));
  assert.strictEqual(meta.sheet,'xl/worksheets/sheet1.xml');
  assert.ok(meta.sheetBytes>0,'inspect: размер листа');

  /* ---- 2. sharedStrings, _xHHHH_, boolean, inlineStr, пропуски ---- */
  const shared=Buffer.from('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','base64');
  const gotShared=await streamRows(shared,'shared.xlsx');
  assert.deepStrictEqual(gotShared,sheetRows(shared),'sharedStrings: потоковый reader разошёлся с SheetJS');
  assert.strictEqual(gotShared[1][7],'inline','inlineStr внутри sharedStrings-книги');
  assert.strictEqual(gotShared[2][0],'\u007fхвост','_xHHHH_ декодируется как в SheetJS');
  assert.strictEqual(gotShared[2][2],'  пробелы  ','пробелы сохраняются');
  assert.strictEqual(gotShared[1][5],true,'boolean true');
  assert.strictEqual(gotShared[2][4],false,'boolean false');

  /* ---- 3. не-ZIP и протоколы воркеров ---- */
  await assert.rejects(()=>streamRows(Buffer.from('not a zip file')),/ZIP|XLSX/,'не-ZIP должен давать понятную ошибку');

  async function workerRun(fnName,messages){
    const wctx=baseContext({self:{postMessage:m=>messages.push(m)}});
    vm.runInContext(coreSrc+';'+functionSource(fnName)+';'+fnName+'();',wctx);
    return wctx.self;
  }
  const messages=[];
  const self=await workerRun('BrowserSourceXlsxStreamWorker',messages);
  await self.onmessage({data:{type:'init',file:new ctx.File([inline],'inline.xlsx')}});
  assert.ok(messages.some(m=>m.ready),'потоковый воркер не подтвердил init');
  let rows=0,guard=0;
  for(;;){
    await self.onmessage({data:{type:'next'}});
    const last=messages.filter(m=>Array.isArray(m.rows)).at(-1);
    rows+=last.rows.length;
    if(last.done)break;
    if(++guard>50)throw new Error('воркер не завершился');
  }
  assert.strictEqual(rows,sheetRows(inline).length,'воркер потерял строки');
  assert.ok(messages.some(m=>m.error===undefined),'воркер вернул ошибку');

  const diskMessages=[];
  const disk=await workerRun('DiskStreamXlsxWorkerMain',diskMessages);
  await disk.onmessage({data:{type:'load',file:new ctx.File([inline],'inline.xlsx')}});
  const headers=[...diskMessages].reverse().find(m=>m.type==='headers');
  assert.deepStrictEqual([...headers.rows],['Артикул','Бренд','Название','Вес','Флаг','Дата','Формула','Ошибка','Разреженная']);
  let diskRows=0,diskTotal=0,diskGuard=0;
  for(;;){
    await disk.onmessage({data:{type:'go'}});
    const last=diskMessages.at(-1);
    if(last.type==='batch')diskRows+=last.rows.length;
    else if(last.type==='done'){diskTotal=last.total;break;}
    else throw new Error('дисковый воркер: '+JSON.stringify(last));
    if(++diskGuard>50)throw new Error('дисковый воркер не завершился');
  }
  assert.strictEqual(diskRows,sheetRows(inline).length-1,'дисковый воркер: строки без заголовка');
  assert.strictEqual(diskTotal,diskRows,'дисковый воркер: счётчик');

  console.log('OK: потоковый XLSX совпадает с SheetJS (inline/shared/boolean/error/date/formula), воркеры отдают заголовки и строки без потерь');
})().catch(e=>{console.error(e);process.exit(1);});
