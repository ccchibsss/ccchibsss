const fs=require('fs'),vm=require('vm'),assert=require('assert'),h=fs.readFileSync(__dirname+'/../index.html','utf8');
let mode='sql',writes=0,upload,revision='',fail=false;
const ctx={BrowserImportSources:{exclusive:fn=>fn()},$ :()=>null,applyFilter:()=>{},S:{rows:[],sel:new Set(),settings:{},catalogVersion:1,_bootReady:true},_persistDirty:true,_persistPending:0,
 lsGet:()=>mode,lsSet:(k,v)=>{mode=v},productVolumeIsExplicit:p=>p._volumeExplicit===true,
 codeFieldsToStr:()=>{},normalizeFormatSettings:()=>{},HVC:{load:async()=>{}},
 db:{meta:{get:async()=>null}},Toast:{warn:()=>{},err:()=>{},info:()=>{}},StorageCtl:{catalogToken:()=>'',withWriteLock:()=>{throw Error('SQL must not acquire IndexedDB lock')}},
 askConfirm:async()=>true};
vm.createContext(ctx);
const replaceRows=h.slice(h.indexOf('function replaceCatalogRows(nextRows) {'),h.indexOf('/* Crash breadcrumbs',h.indexOf('function replaceCatalogRows(nextRows) {')));
vm.runInContext(replaceRows,ctx);
const a=h.indexOf('  async saveSqlCatalog()'),b=h.indexOf('  async enrichBrowser(',a),x=h.indexOf('  encodeRuleRows('),y=h.indexOf('  async enrichRules(',x);
vm.runInContext('this.P={'+h.slice(a,b)+h.slice(x,y)+'};this.S.rows=[{article:"A",brand:"B",custom:{x:42},flag:Infinity,date:new Date(0),_categoryNameExplicit:true}];',ctx);
const P=ctx.P;
P._fetch=async(path,opts)=>{
 if(fail)throw Error('offline');
 if(path==='/app/catalog/query'){const body=JSON.parse(opts.body);if(body.offset>=1000)return {exists:!!revision,revision,total:1001,offset:body.offset,rows:[{article:'NEXT',brand:'B'}],rownums:[1000],special_values:[]};const all=[];for(const ch of upload?.chunks||[])for(const row of ch?.rows||[])all.push(row);const q=String(body.q||'').toLowerCase(),matches=all.map((row,i)=>({row,i})).filter(x=>!q||JSON.stringify(x.row).toLowerCase().includes(q)),slice=matches.slice(body.offset,body.offset+body.limit);return {exists:!!revision,revision,total:matches.length,offset:body.offset,rows:slice.map(x=>x.row),rownums:slice.map(x=>x.i),special_values:[]};}
 if(path.startsWith('/app/catalog/page?')){const q=new URL('http://test'+path).searchParams,offset=Number(q.get('offset')),part=Math.floor(offset/1000),within=offset%1000,chunk=upload?.chunks[part];const end=Math.min(chunk?.rows.length||0,within+Number(q.get('limit')||1000));return {exists:!!revision,revision,total:upload?.total||0,offset,rows:chunk?.rows.slice(within,end)||[],special_values:(chunk?.special_values||[]).filter(e=>within<=e.path[0]&&e.path[0]<end).map(e=>({...e,path:[e.path[0]-within,...e.path.slice(1)]}))};}
 if(path.startsWith('/app/catalog?')){const part=Number(new URL('http://test'+path).searchParams.get('part'));return {exists:!!revision,revision,total:upload?.total||0,metadata:upload?.metadata||{},chunk:upload?.chunks[part]||null};}
 const p=JSON.parse(opts.body);writes++;
 if(p.action==='begin'){const prior=upload;upload={...p,chunks:p.preserve?(prior?.chunks||[]).slice():[]};return {token:'t'};}
 if(p.action==='chunk'){upload.chunks[p.part]=p.chunk;return {};}
 if(p.action==='patch_rows'){for(const change of p.rows){const part=Math.floor(change.rownum/1000),within=change.rownum%1000;upload.chunks[part].rows[within]=change.row;}return {patched:p.rows.length};}
 if(p.action==='commit'){revision='r1';return {revision};}
 throw Error('unknown request');
};
(async()=>{
 await P.saveSqlCatalog();assert.equal(writes,3);
 assert.equal(ctx.S._sqlCatalogRevision,'r1');
 const restored=await P.readSqlCatalog();assert.equal(restored.rows[0].flag,Infinity);assert.equal(restored.rows[0].date.getTime(),0);assert.equal(restored.rows[0].custom.x,42);assert(restored.rows[0]._categoryNameExplicit);
 await P.saveSqlCatalogPage(0,[{...restored.rows[0],name:'updated'}]);
 assert.equal((await P.readSqlCatalog()).rows[0].name,'updated');
 ctx.S.rows=[];await P.loadSqlCatalog();assert.equal(ctx.S.rows.length,1);assert.equal(ctx.S._sqlPaged.part,0);
 upload.total=1001;ctx.S._sqlPaged.total=1001;upload.chunks[1]={rows:[{article:'NEXT',brand:'B'}],special_values:[]};
 await P.loadSqlCatalogPage(1);assert.equal(ctx.S.rows[0].article,'NEXT');assert.equal(ctx.S._sqlPaged.part,1);
 ctx.S.rows[0].name='changed on filtered page';await P.saveSqlCatalog();assert.equal(upload.chunks[1].rows[0].name,'changed on filtered page');
 fail=true;await assert.rejects(()=>P.saveSqlCatalog(),/offline/);assert.equal(mode,'sql');
 // Execute the actual persistence entry: neither the local writer nor its lock
 // may be touched when a selected SQL engine is offline.
 Object.assign(ctx,{PyEngine:P,_persistQueue:Promise.resolve(),_cancelPersistSoon:null});
 const start=h.indexOf('function persistNow(changedList, options={})'),end=h.indexOf('async function storageFreeInfo',start);
 vm.runInContext(h.slice(start,end),ctx);
 await assert.rejects(()=>ctx.persistNow(),/offline/);
 assert(h.includes("if(!legacySqlMigration&&PyEngine.processingMode()==='sql')return PyEngine.loadSqlCatalog();"));
 assert(!h.includes('async _pullProducts()'),'SQL refresh must not materialize every product in one return array');
 assert(h.includes("'/catalog/products?offset='+off+'&limit=1000'"),'engine product refresh should stream bounded 1000-row pages');
 assert(!h.includes('const _prods = await PyEngine._pullProducts()'),'SQL export recovery must restore only the current page');
 assert(h.includes("if(PyEngine.processingMode()==='sql')return Import.pick();"));
 ctx._persistPending=0;ctx.S._bootReady=true;ctx.S._bootError=false;
 ctx.persistEconPending=()=>{};P.renderProcessingMode=()=>{};
 ctx.StorageCtl.withWriteLock=fn=>fn();
 ctx._persistNowImpl=async(list,force)=>{assert.equal(mode,'sql');assert.equal(force,true);return false;};
 await P.toggleProcessingMode();assert.equal(mode,'sql'); // failed target write
 ctx._persistNowImpl=async()=>true;
 await P.toggleProcessingMode();assert.equal(mode,'browser');
 P.health=async()=>true;P.verifyAuth=async()=> 'ok';
 await P.toggleProcessingMode();assert.equal(mode,'browser'); // SQL offline: no switch
 fail=false;await P.toggleProcessingMode();assert.equal(mode,'sql');
 // Bounded parallel upload: five parts, at most three in flight; commit
 // only after ALL workers have finished, even when one request fails.
 ctx.S._sqlPaged=null;
 ctx.S.rows=Array.from({length:4501},(_,i)=>({article:String(i),brand:'B'}));
 let active=0,peak=0,commits=0,parts=[],breakPart=-1;
 P._fetch=async(path,opts)=>{
  const p=JSON.parse(opts.body);
  if(p.action==='begin')return {token:'parallel'};
  if(p.action==='commit'){assert.equal(active,0);commits++;return {revision:'parallel'};}
  active++;peak=Math.max(peak,active);
  try {await new Promise(r=>setTimeout(r,p.part%2?2:5));if(p.part===breakPart)throw Error('chunk failure');parts.push(p.part);return {};}
  finally{active--;}
 };
 await P.saveSqlCatalog();assert.equal(peak,3);assert.equal(commits,1);assert.deepEqual(parts.sort((a,b)=>a-b),[0,1,2,3,4]);
 parts=[];breakPart=1;commits=0;
 await assert.rejects(()=>P.saveSqlCatalog(),/chunk failure/);assert.equal(active,0);assert.equal(commits,0);
 console.log('OK: SQLite-only persistence, typed reload and no IndexedDB fallback');
})().catch(e=>{console.error(e);process.exitCode=1});
