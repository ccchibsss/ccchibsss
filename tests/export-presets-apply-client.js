// Regression: applying an export preset must select exactly the preset's
// columns, must never pull in columns of a disabled marketplace (that would
// silently re-enable the block the user switched off), and must keep OE lists
// out of the upload preset.
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const h = fs.readFileSync(__dirname + '/../index.html', 'utf8');

const ra=h.indexOf('  renderPresets() {');
const rb=h.indexOf('  /* v12.9.8: панель готовности');
let body=h.slice(ra,rb);
const cut=body.lastIndexOf('  },')+3;
body=body.slice(0,cut).replace(/,\s*$/,'');
const ctx={console,Math,Number,String,Array,Object,Set,Map,Date,JSON};
vm.createContext(ctx);
const pa=h.indexOf('const EXPORT_PRESETS = ['),pb=h.indexOf('\n];',pa)+3;
vm.runInContext(h.slice(pa,pb)+';this.P=EXPORT_PRESETS;',ctx);

const CAT=[
 {k:'article',g:'in'},{k:'brand',g:'in'},{k:'name',g:'in'},{k:'barcode',g:'hvc'},
 {k:'ozon_category',g:'ozn'},{k:'ozon_type',g:'ozn'},{k:'tnved',g:'in'},
 {k:'applicability',g:'hvc'},{k:'analog_list',g:'hvc'},{k:'multiplicity',g:'hvc'},
 {k:'weight',g:'in'},{k:'length',g:'in'},{k:'width',g:'in'},{k:'height',g:'in'},
 {k:'price',g:'in'},{k:'cost',g:'in'},{k:'stock',g:'in'},{k:'image_url',g:'hvc'},
 {k:'currency',g:'hvc'},{k:'description',g:'hvc'},{k:'oe_numbers',g:'in'},
 {k:'category',g:'in'},{k:'profitOzon',g:'calc'}];
ctx.exportCatalog=()=>CAT;
ctx.exportColumnExcluded=(c,mps)=>c.g==='ozn'&&!mps.has('OZON');
ctx.Toast={ok:(a,b)=>{ctx._ok=b;},warn:(a,b)=>{ctx._warn=b;}};
ctx.$=()=>({innerHTML:'<div class="sp"'});
ctx.$$=()=>[];
ctx.esc=s=>s;
const src='this.Exp={'+body+'\n, open(){this._opened=true;}\n};';
new vm.Script(src);
vm.runInContext(src,ctx);
ctx.Exp.activeMps=()=>new Set(['OZON']);
ctx.Exp.pick=Object.fromEntries(CAT.map(c=>[c.k,true]));

ctx.Exp.applyPreset('ozon_upload');
let on=Object.keys(ctx.Exp.pick).filter(k=>ctx.Exp.pick[k]);
assert.strictEqual(on.length, 20, 'набор загрузки — 20 колонок');
assert(ctx.Exp._opened);
assert(!on.includes('oe_numbers'));
assert(on.includes('article')&&on.includes('cost'));

ctx.Exp.activeMps=()=>new Set(['WB']);
ctx.Exp.applyPreset('ozon_upload');
on=Object.keys(ctx.Exp.pick).filter(k=>ctx.Exp.pick[k]);
assert.strictEqual(on.length, 18, 'две OZON-колонки отброшены при выключенной площадке');
assert(!on.some(k=>k.startsWith('ozon_')),'колонки отключённого МП не включаются');
assert(ctx._warn,'предупреждение о частичном применении');

ctx.Exp.activeMps=()=>new Set(['OZON']);
ctx.Exp.applyPreset('oe_enrich');
on=Object.keys(ctx.Exp.pick).filter(k=>ctx.Exp.pick[k]);

assert(on.includes('oe_numbers'));
console.log(JSON.stringify({upload: 20, withoutOzon: 18, oeInEnrichment: true}));
console.log('OK: наборы применяются точно и уважают отключённые площадки');
