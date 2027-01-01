'use strict';
const fs=require('fs'),vm=require('vm');
function createBrowserApp(){
  const html=fs.readFileSync(__dirname+'/../index.html','utf8');
  const main=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x=>x[1]).sort((a,b)=>b.length-a.length)[0];
  const keepZero=(v,d)=>(v===0||v==='0')?0:(v==null||v===''?d:v),noop=()=>{};
  const dex={stores:()=>dex,upgrade:()=>dex,version:()=>dex,open:()=>Promise.resolve(dex),table:()=>({toArray:()=>Promise.resolve([])})};
  const el={style:{},appendChild:noop,setAttribute:noop,classList:{add:noop,remove:noop,toggle:noop,contains:()=>false}};
  const ctx={Math,Number,String,Object,Array,JSON,Date,RegExp,parseFloat,parseInt,isFinite,keepZero,console,
    S:{settings:{},rows:[],tariffs:{},eprof:[],custom:[],cols:[],sel:new Set()},
    document:{getElementById:()=>null,querySelectorAll:()=>[],querySelector:()=>null,addEventListener:noop,createElement:()=>el,body:el},
    window:{addEventListener:noop,removeEventListener:noop,matchMedia:()=>({matches:false,addEventListener:noop})},
    localStorage:{getItem:()=>null,setItem:noop},setTimeout:()=>0,clearTimeout:noop,setInterval:()=>0,clearInterval:noop,
    requestAnimationFrame:()=>0,cancelAnimationFrame:noop,addEventListener:noop,matchMedia:()=>({matches:false,addEventListener:noop}),
    navigator:{userAgent:'node'},fetch:()=>Promise.reject(new Error('no net')),Dexie:function(){return dex},
    XLSX:{utils:{}},JSZip:function(){return {}},Chart:function(){return {destroy:noop}},money:String,toast:noop};
  ctx.window=ctx;ctx.globalThis=ctx;vm.createContext(ctx);vm.runInContext(main,ctx,{timeout:60000});
  vm.runInContext('this.OzonExport=OzonExport;this.OzonReference=OzonReference;',ctx);
  const baseSettings=vm.runInContext('JSON.stringify(S.settings||{})',ctx);
  function setupCase(product,settings){ctx.__baseSettings=baseSettings;ctx.__caseSettings=settings||{};ctx.__caseProduct=product;
    vm.runInContext('S.settings=Object.assign({},JSON.parse(this.__baseSettings),this.__caseSettings);S.rows=[this.__caseProduct];',ctx);}
  return {ctx,vm,html,setupCase};
}
module.exports={createBrowserApp};
