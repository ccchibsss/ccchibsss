// Differential reference executes the actual single-file browser app, including
// its economics, classifier, reference-tree, template-check and StdDims code.
'use strict';
const fs=require('fs');
const {createBrowserApp}=require('./browser-app-reference');
const {ctx,vm,setupCase}=createBrowserApp();
const input=JSON.parse(fs.readFileSync(0,'utf8'));
const hints=[];
const rows=input.map((item,i)=>{
  const p=item.product||item,opts=item.opts||{priceMode:'cost'};
  setupCase(p,{ozonDescMode:'source',ozonScheme:'FBS',ozonRateTtlDays:30,...(item.settings||{})});
  ctx.OzonReference._ref=item.reference||null;ctx.OzonReference._idx=null;
  if(item.classifierFresh){
    p._ozonNameSourceName=String(p.name||'');p._ozonNameSourceBrand=String(p.brand||'').trim();
    p._ozonNameVersion=vm.runInContext('OZON_NAME_RULES_VERSION',ctx)+ctx.OzonReference.version();
    p._ozonNameCategorySignature=ctx.OzonAuto.categorySignature(p);p._ozonNameStatus='auto';
  }
  const pair=ctx.OzonReference.exportPair(p),dims=ctx.exportDimsFor(p);
  const accepted=ctx.ozonRateAcceptedByModel(p,ctx.S.settings);
  let economics=null;
  if(opts.priceMode==='ozon_calc'){
    const calcRow=Object.assign({},p);
    for(const k of ctx.CALC_NUM_FIELDS||[]){const v=p[k];if(v!==undefined)calcRow[k]=v;}
    const eco=ctx.calcMarketplacesEconomics(calcRow,{}).ozonEco;
    economics={tgtPrice:eco.tgtPrice,inputUnavailable:!!eco.inputUnavailable,tariffIncomplete:!!eco.tariffIncomplete,
      commissionRateConfirmed:eco.commissionRateConfirmed!==false,returnRateInvalid:!!eco.returnRateInvalid};
  }
  hints.push({accepted,economics,type_source:String(p.ozon_type_src||''),type_basis:String(p.ozon_type_basis||''),
    pair_status:String(pair.status||''),pair_reason:String(pair.reason||''),
    dims:{weight:dims.weight,length:dims.length,width:dims.width,height:dims.height,stdFields:dims.stdFields||[],
      stdSource:dims.stdSource||'',stdEstimated:!!dims.stdEstimated,stdReferenceId:dims.stdReferenceId||'',
      stdReferenceStatus:dims.stdReferenceStatus||'',stdNote:ctx.exportDimsNote(p)}});
  return ctx.OzonExport.rowToOzon(p,i,opts);
});
process.stdout.write(JSON.stringify({rows,hints}));
