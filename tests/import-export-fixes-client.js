const fs=require('fs'),vm=require('vm'),assert=require('assert'),h=fs.readFileSync(__dirname+'/../index.html','utf8');
(async()=>{
 const ctx={console,Set,Map,JSON,AbortController,setTimeout,clearTimeout,_persistDirty:false,
 S:{rows:[{article:'001',brand:'B',price:0,cost:0,custom:{}}],settings:{},catalogVersion:1},
 num:v=>Number(v)||0,productVolumeIsExplicit:()=>false,tariffFor:()=>({}),tariffQuoteAudit:()=>null,
 currentPayoutSettings:()=>({pct:0}),forecastNoBuyRateInfo:()=>({rate:0}),
 withProgress:async(a,b,fn)=>fn(),Toast:{warn:()=>{},ok:()=>{}},fmt:String,
 OzonReference:{_ref:{items:[{cat:'cat',type:'type',catId:'1',typeId:'2'}],allItems:[{cat:'cat',type:'type',catId:'1',typeId:'2',status:'active',vehicle:true}]},hasData:()=>true,entries:()=>[{cat:'cat',type:'type'}],scope:()=>'auto'},ozonDiscountPct:()=>0};
 vm.createContext(ctx);
 const a=h.indexOf('  async _syncCatalog('),b=h.indexOf('  async exportCatalog()',a);
 vm.runInContext('this.client={'+h.slice(a,b)+'};',ctx);
 let calls=[],failChunk=false;
 const p=ctx.client;
 p._fetch=async(path,opts)=>{const body=JSON.parse(opts.body);calls.push(body);assert.equal(path,'/catalog/sync');if(body.action==='begin')return {token:'t'};if(body.action==='chunk'&&failChunk)throw Error('network');return {};};
 await p._syncCatalog('test');assert.deepEqual(calls.map(c=>c.action),['begin','chunk','commit']);assert.equal(calls[1].rows[0].price,0);
 calls=[];ctx.S.rows=[{article:'A',brand:'B',custom:{'ТН ВЭД':'8708309109','Гарантия':'2 года','Страна':'Россия'},photo_article:'PHOTO',uei_count:'УЕИ',wholesale_min:'5',description:'raw'}];
 ctx.S.settings.ozonDescMode='replace';ctx.HVC={descTemplate:'tpl'};ctx.OzonExport={_renderLiquid:(tpl,row)=>'rendered '+row.article};
 ctx.ozonSourceAttributes=p=>({tnved:p.custom['ТН ВЭД'],warranty:p.custom['Гарантия'],country:p.custom['Страна']});
 await p._syncCatalog('app-ozon-export');assert.deepEqual([calls[1].rows[0].tnved,calls[1].rows[0].warranty,calls[1].rows[0].country,
  calls[1].rows[0].photo_article,calls[1].rows[0].uei_count,calls[1].rows[0].wholesale_min,calls[1].rows[0].ozon_description_override],
  ['8708309109','2 года','Россия','PHOTO','УЕИ','5','rendered A']);
 calls=[];ctx.S.rows=[{article:'001',brand:'B',price:0,cost:0,custom:{}}];failChunk=true;await assert.rejects(()=>p._syncCatalog(),/network/);assert(!calls.some(c=>c.action==='commit'));
 calls=[];failChunk=false;ctx.S.rows=[];await p._syncCatalog();assert.deepEqual(calls.map(c=>c.action),['begin','commit']);
 // SQL sync streams bounded pages from SQLite; it must not call the legacy full hydrator.
 const sqlRows=Array.from({length:1500},(_,i)=>({article:'S'+i,brand:'B',price:10}));let streamed=0,fullHydrates=0;
 ctx.S.rows=sqlRows.slice(0,1000);ctx.S._sqlPaged={revision:'sql-r1',total:1500,part:0};ctx.S._sqlCatalogRevision='sql-r1';
 p.processingMode=()=> 'sql';p.ensureFullSqlCatalog=async()=>{fullHydrates++;throw Error('full hydration forbidden')};
 p.readSqlCatalogHead=async()=>({exists:true,revision:'sql-r1',total:1500});
 p.readSqlCatalogPage=async(offset,revision)=>{assert.equal(revision,'sql-r1');const rows=sqlRows.slice(offset,offset+1000);streamed+=rows.length;return {revision,rows}};
 p.querySqlCatalogPage=async()=>({rows:sqlRows.slice(0,1000),rownums:Array.from({length:1000},(_,i)=>i),total:1500});p.renderSqlCatalogPager=()=>{};
 ctx.applyFilter=()=>{};ctx.replaceCatalogRows=rows=>{ctx.S.rows=rows};ctx.sqlCatalogQuerySignature=()=>'';
 let uploadRows=0;p._fetch=async(path,opts)=>{if(path.startsWith('/app/catalog/normalized'))return {synced:false};const body=JSON.parse(opts.body);
  if(body.action==='begin')return {token:'sql-token'};
  if(body.action==='chunk'){uploadRows+=body.rows.length;return {saved:body.rows.length}};
  if(body.action==='commit')return {revision:'sql-r1'};throw Error('unexpected SQL sync route '+path);
 };
 await p._syncCatalog('stream-check');assert.equal(fullHydrates,0);assert.equal(streamed,1500);assert.equal(uploadRows,1500);
 p.processingMode=()=> 'browser';ctx.S._sqlPaged=null;ctx.S.rows=[{article:'001',brand:'B',price:0,cost:0,custom:{}}];
 p._fetch=async(path,opts)=>{const body=JSON.parse(opts.body);calls.push(body);assert.equal(path,'/catalog/sync');if(body.action==='begin')return {token:'t'};if(body.action==='chunk'&&failChunk)throw Error('network');return {};};
 p._fetch=async(path,opts)=>{const body=JSON.parse(opts.body);if(body.action==='begin'){ctx.S.catalogVersion++;return {token:'t'}}throw Error('must not commit stale snapshot')};
 await assert.rejects(()=>p._syncCatalog(),/изменился/);
 // Ozon: fail closed on reference upload; reject edits while downloading.
 const x=h.indexOf('  async exportOzon('),y=h.indexOf('  async parseFile(',x);
 vm.runInContext('this.ozon={'+h.slice(x,y)+'};',ctx);
 const o=ctx.ozon;o.health=async()=>true;o.prepareOzonTyping=async()=>{};o._syncCatalog=async()=>{};o.processingMode=()=> 'sql';o.base=()=>'';o.token=()=>'';
 let fetched=false,clicked=false,changeBlob=false,exportBody=null;
 ctx.fetch=async(_url,request)=>{fetched=true;exportBody=JSON.parse(request.body);return {ok:true,blob:async()=>{if(changeBlob)ctx.S.catalogVersion++;return {}}}};
 ctx.document={createElement:()=>({click:()=>{clicked=true},remove:()=>{}}),body:{appendChild:()=>{}}};ctx.URL={createObjectURL:()=>'',revokeObjectURL:()=>{}};
 o._fetch=async()=>{throw Error('pairs offline')};await assert.rejects(()=>o.exportOzon('csv',[]),/pairs offline/);assert(!fetched&&!clicked);
 o._fetch=async(path,opts)=>{const body=JSON.parse(opts.body);assert.equal(body.replace,true);assert.deepEqual(body.pairs,[{category:'cat',type:'type'}]);assert.deepEqual(body.snapshot,ctx.OzonReference._ref);assert.equal(body.scope,'auto');return {}};
 changeBlob=true;await assert.rejects(()=>o.exportOzon('csv',[]),/изменились/);assert(!clicked);
 changeBlob=false;ctx.setTimeout=()=>0;await o.exportOzon('csv',[],{vat:'20%',discountPct:12,vehicleType:'Внедорожники',fastReviews:true,installment:'Да',priceMode:'eff',defaultBrand:'Brand X'});assert(clicked);
 assert.deepEqual(JSON.parse(JSON.stringify(exportBody)),{articles:[],rate_context:{scheme:'',global_confirmed:'0',global_scheme:'',global_verified_at:'',ttl_days:30},rate_acceptance:[],discount_pct:12,vat:'20%',vehicle_type:'Внедорожники',fast_reviews:true,installment:'Да',price_mode:'eff',default_brand:'Brand X',chz_codes:[]});
 // SQL parsing feeds the SAME preview/mapping code; no XLSX/CsvStream fallback.
 const r=h.indexOf('  async read(file, savedSourceId) {',h.indexOf('const Import = {'));
 const start=h.indexOf('      let table = [],source=null;',r),end=h.indexOf("      if (!table.length)",start);
 ctx.PyEngine={processingAvailable:async()=>true,parseFile:async(f,opts)=>{assert.equal(opts.table,true);return Object.assign([['0001','x']],{headers:['Артикул','Extra']})}};
 vm.runInContext('this.readTable=async(file)=>{'+h.slice(start,end)+'return table;};',ctx);
 assert.deepEqual(JSON.parse(JSON.stringify(await ctx.readTable({name:'a.csv'}))),[['Артикул','Extra'],['0001','x']]);
 assert(h.includes("$('#btnImport').onclick = async () => { await PyEngine.processingAvailable(); Import.pick(); }"));
 assert(h.includes("if(await this.applySqlParsedEnrichment())return;"));
 assert(h.includes("/app/catalog/import-parsed"));
 assert(h.includes("const runHvc=!firstPrice&&mapping.some(m=>hvcFields.has(m.field))"));
 assert(h.includes("target_source:S.settings.enrichRelatedOnImport===false?String(pending.file||''):null"));
 assert(h.includes('oe_depth:1'),'HVC SQL import must match browser HVC direct-OE donor scope');
 assert(h.includes('hvc_reference_id:hvcReferenceId'),'SQL post-import enrichment must receive the uploaded HVC/OE registry snapshot');
 assert(h.includes('app_revision:S._sqlPaged?.revision||S._sqlCatalogRevision'),'HVC writes must publish against the canonical catalog revision');
 assert(h.includes('hvcResult.canonical?.revision'),'HVC import must reload the new canonical revision');
 assert(h.includes("buildHvcReference() {"));
 assert(h.includes("'/catalog/enrich-full'"));
 const exportMethod=h.slice(h.indexOf('  async exportCatalogFormat('),h.indexOf('  async exportOzon(',h.indexOf('  async exportCatalogFormat(')));
 assert(!exportMethod.includes('ensureFullSqlCatalog'));assert(exportMethod.includes("'/app/catalog/export-stage'"));assert(exportMethod.includes('offset,revision:sqlRevision'));
 // Paged parser must never pass a truncated file to the import wizard.
 const ps=h.indexOf('  async parseFile(f, options) {'),pe=h.indexOf('  async checkMarkStatus(',ps);
 vm.runInContext('this.parser={'+h.slice(ps,pe)+'};',ctx);
 const parser=ctx.parser;parser.base=()=>'';parser.token=()=>'';
 ctx.fetch=async(url,options)=>{assert.equal(options.headers['X-Catalog-Import'],'1');return {ok:true,json:async()=>({parse_id:'p',total:5001,headers:['2','1']})}};
 parser._fetch=async url=>({total:5001,rows:Array.from({length:url.includes('offset=0&')?5000:1},()=>({'2':'a','1':'b'}))});
 const parsed=await parser.parseFile({name:'price.csv'},{catalogImport:true});assert.equal(parsed.length,5001);assert.deepEqual(Array.from(parsed.headers),['2','1']);
 const matrix=await parser.parseFile({name:'price.csv'},{catalogImport:true,table:true});assert.equal(matrix.length,5001);assert.deepEqual(Array.from(matrix[0]),['a','b']);assert.deepEqual(Array.from(matrix.headers),['2','1']);
 parser._fetch=async()=>({total:5001,rows:[{}]});
 await assert.rejects(()=>parser.parseFile({name:'price.csv'},{catalogImport:true}),/Неполный разбор/);
 console.log('OK: exact staged SQL sync, unified SQL parsing/mapping, fail-closed Ozon and stale download guard');
})().catch(e=>{console.error(e);process.exitCode=1});
