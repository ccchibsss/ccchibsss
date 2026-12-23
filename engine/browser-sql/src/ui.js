(() => {
  const $ = id => document.getElementById(id);
  const panel=$('largeCatalogPanel'),status=$('largeCatalogStatus');
  let worker=null,pending=new Map(),seq=0,offset=0,headers=[];
  const PAGE=50,BATCH=200,MAX_ROW_BYTES=64*1024,MAX_BATCH_BYTES=384*1024;
  function rpc(type,data={}){
    if(!worker)return Promise.reject(new Error('SQLite Worker ещё не запущен'));
    const id=++seq;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(id);reject(new Error('SQLite Worker не ответил за 60 секунд'));},60000);pending.set(id,{resolve,reject,timer});worker.postMessage({id,type,...data});});
  }
  async function ensureWorker(){
    if(worker){if(!worker.__ready)await worker.__ready;return;}
    const text=atob($('ucSqliteWorkerPayload').textContent.trim()),url=URL.createObjectURL(new Blob([text],{type:'text/javascript'}));worker=new Worker(url);worker.__url=url;
    worker.onmessage=e=>{const m=e.data||{},p=pending.get(m.id);if(!p)return;clearTimeout(p.timer);pending.delete(m.id);m.ok?p.resolve(m.result):p.reject(new Error(m.error||'SQLite error'));};
    worker.onerror=e=>{status.textContent='Ошибка Worker: '+e.message;for(const p of pending.values()){clearTimeout(p.timer);p.reject(new Error(e.message||'Worker failed'));}pending.clear();};
    const bytes=Uint8Array.from(atob($('ucSqliteWasmPayload').textContent.trim()),c=>c.charCodeAt(0));
    worker.__ready=rpc('init',{wasm:bytes.buffer}).then(info=>{status.textContent=`SQLite ${info.sqlite} · IndexedDB · ${info.database}`;URL.revokeObjectURL(worker.__url);delete worker.__url;});await worker.__ready;
  }
  async function parseCSV(file,onRecord){
    const reader=file.stream().getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let field='',record=[],quoted=false,afterQuote=false,firstLine=true,delimiter=';',done=false,carry='',rowUnits=0;
    const consume=async text=>{for(let i=0;i<text.length;i++){const c=text[i];
      if(firstLine&&!quoted&&(c==='\n'||c==='\r')){
        const raw=record.length?record.join(delimiter)+delimiter+field:field,counts={',':0,';':0,'\t':0};let inQuotes=false;
        for(const ch of raw){if(ch==='"')inQuotes=!inQuotes;else if(!inQuotes&&Object.hasOwn(counts,ch))counts[ch]++;}
        delimiter=Object.entries(counts).sort((a,b)=>b[1]-a[1])[0][0];const header=[];let value='',inside=false;
        for(let j=0;j<raw.length;j++){const ch=raw[j];if(inside){if(ch==='"'&&raw[j+1]==='"'){value+='"';j++;}else if(ch==='"')inside=false;else value+=ch;}else if(ch==='"'&&value==='')inside=true;else if(ch===delimiter){header.push(value);value='';}else value+=ch;}
        if(inside)throw new Error('В заголовке CSV незакрытая кавычка');header.push(value);field='';record=[];quoted=false;afterQuote=false;rowUnits=0;firstLine=false;if(c==='\r'&&text[i+1]==='\n')i++;await onRecord(header);continue;
      }
      if(quoted){if(c==='"'&&text[i+1]==='"'){field+='"';rowUnits++;i++;}else if(c==='"'){quoted=false;afterQuote=true;}else{field+=c;rowUnits++;}if(rowUnits>16384)throw new Error('Строка CSV превышает лимит размера');continue;}
      if(c==='"'&&field===''&&!afterQuote){quoted=true;continue;}
      if(c===delimiter){record.push(field);field='';afterQuote=false;continue;}
      if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;record.push(field);field='';afterQuote=false;if(record.some(v=>v!==''))await onRecord(record);record=[];rowUnits=0;firstLine=false;continue;}
      field+=c;rowUnits++;if(rowUnits>16384)throw new Error('Строка CSV превышает лимит размера');afterQuote=false;
    }};
    try{while(!done){const {value,done:ended}=await reader.read();done=ended;let text=carry+decoder.decode(value||new Uint8Array(),{stream:!done});carry='';if(!done&&text){carry=text.slice(-1);text=text.slice(0,-1);}await consume(text);}
      const tail=carry+decoder.decode();if(tail)await consume(tail);if(quoted)throw new Error('CSV содержит незакрытую кавычку');if(field!==''||record.length){record.push(field);if(record.some(v=>v!==''))await onRecord(record);}
    }catch(e){try{await reader.cancel();}catch{}throw e;}
  }
  function render(rows){const thead=$('largeCatalogTable').tHead,tbody=$('largeCatalogTable').tBodies[0];thead.replaceChildren();tbody.replaceChildren();if(!headers.length&&rows.length)headers=Object.keys(JSON.parse(rows[0].payload));const cols=headers.slice(0,30),tr=document.createElement('tr');for(const h of cols){const th=document.createElement('th');th.textContent=h;tr.append(th);}thead.append(tr);for(const item of rows){const obj=JSON.parse(item.payload),row=document.createElement('tr');for(const h of cols){const td=document.createElement('td');td.textContent=String(obj[h]??'').slice(0,250);row.append(td);}tbody.append(row);}}
  async function refresh(){await ensureWorker();const [c,rows]=await Promise.all([rpc('count'),rpc('page',{offset,limit:PAGE})]);render(rows);status.textContent=`${c.count.toLocaleString('ru-RU')} строк · показаны ${c.count?offset+1:0}–${Math.min(offset+PAGE,c.count)} · SQLite / IndexedDB`;$('largeCatalogPrev').disabled=offset===0;$('largeCatalogNext').disabled=offset+PAGE>=c.count;}
  $('btnLargeCatalog').addEventListener('click',()=>{panel.style.display='block';refresh().catch(e=>status.textContent='Ошибка открытия: '+e.message);});
  $('largeCatalogClose').addEventListener('click',()=>panel.style.display='none');
  $('largeCatalogPrev').addEventListener('click',()=>{offset=Math.max(0,offset-PAGE);refresh().catch(e=>status.textContent=e.message);});
  $('largeCatalogNext').addEventListener('click',()=>{offset+=PAGE;refresh().catch(e=>status.textContent=e.message);});
  $('largeCatalogImport').addEventListener('click',async()=>{
    const file=$('largeCatalogFile').files[0];if(!file){status.textContent='Выберите CSV-файл';return;}if(!confirm('Полностью заменить изолированный браузерный SQL-каталог этим CSV? Обычный каталог приложения не изменится.'))return;
    const button=$('largeCatalogImport');button.disabled=true;status.textContent='Подготовка SQLite…';headers=[];offset=0;let batch=[],batchBytes=0,seenHeader=false,count=0;
    try{await ensureWorker();await rpc('replace');
      await parseCSV(file,async record=>{
        if(!seenHeader){headers=record.map((v,i)=>(v.trim()||`column_${i+1}`).slice(0,128));if(headers.length>200)throw new Error('Слишком много колонок (лимит 200)');if(new Set(headers).size!==headers.length)throw new Error('В заголовке повторяются названия колонок');seenHeader=true;return;}
        if(record.length>headers.length)throw new Error('В строке больше значений, чем колонок в заголовке ('+record.length+' > '+headers.length+')');
        const obj={};headers.forEach((h,i)=>obj[h]=String(record[i]??''));const json=JSON.stringify(obj),bytes=new TextEncoder().encode(json).length;
        if(bytes>MAX_ROW_BYTES)throw new Error('Одна строка превышает лимит 64 КБ');
        if(batch.length&&(batch.length>=BATCH||batchBytes+bytes>MAX_BATCH_BYTES)){await rpc('append',{rows:batch});batch=[];batchBytes=0;status.textContent=`Импортировано ${count.toLocaleString('ru-RU')} строк…`;}
        batch.push(obj);batchBytes+=bytes;count++;
      });
      if(!seenHeader)throw new Error('CSV пуст или не содержит заголовка');if(batch.length)await rpc('append',{rows:batch});await rpc('commit');await refresh();
    }catch(e){try{await rpc('rollback');}catch{}status.textContent='Импорт не завершён: '+e.message;}
    finally{button.disabled=false;}
  });
})();
