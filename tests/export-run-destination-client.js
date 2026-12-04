// Regression: File System Access picker must run before long export preparation.
// A late picker loses transient user activation and silently falls back to OPFS.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const html=fs.readFileSync(__dirname+'/../index.html','utf8');
const start=html.indexOf('  async run(forceRows) {',html.indexOf('const Exp = {'));
const end=html.indexOf('  async _releaseAfterExport()',start);assert(start>0&&end>start);
const source=html.slice(start,end);
(async()=>{
 let format='xlsx',mode='browser',order=[],aborts=0,builds=0,pickerOptions,cancelPicks=0;
 const target={disk:true,userFile:true,abort:async()=>{aborts++}};
 const ctx={console,Date,window:{isSecureContext:true},format,
  $:()=>({get value(){return format}}),mpTag:()=> 'OZON',
  Toast:{warn(){},info(){},ok(){}},
  BrowserExportSpool:{openDisk:async()=>{order.push('open');return target}},
  PyEngine:{processingMode:()=>mode,processingAvailable:async()=>{order.push('processing');return false}},
  exportGuard:async(name,fn)=>{order.push('guard');return fn()},
  S:{rows:[{article:'A'}],settings:{}},
  Import:{cancelPick:()=>{cancelPicks++}}
 };
 ctx.window.showSaveFilePicker=async options=>{order.push('picker');pickerOptions=options;return {}};
 vm.createContext(ctx);vm.runInContext('this.Exp={'+source+'};',ctx);
 ctx.Exp._runImpl=async(rows,destination)=>{order.push('build');builds++;assert.strictEqual(destination,target);return true};
 assert.strictEqual(await ctx.Exp.run(),true);
 assert.strictEqual(cancelPicks,1,'export revokes a pending import picker before destination selection');
 assert.deepStrictEqual(order,['picker','open','processing','guard','build']);
 assert.strictEqual(builds,1);assert.strictEqual(aborts,1,'finally releases the writer after the operation');
 assert(pickerOptions.suggestedName.endsWith('.xlsx'));
 // CSV gets its own extension, and the same early destination path.
 order=[];aborts=0;format='csv';assert.strictEqual(await ctx.Exp.run(),true);
 assert.strictEqual(cancelPicks,2);assert.strictEqual(order[0],'picker');assert(pickerOptions.suggestedName.endsWith('.csv'));
 // Cancelling the system picker is a clean no-op: no engine probe, recalculation,
 // export guard, or partial output follows it.
 order=[];builds=0;ctx.window.showSaveFilePicker=async()=>{order.push('picker');throw Object.assign(Error('cancel'),{name:'AbortError'})};
 assert.strictEqual(await ctx.Exp.run(),false);assert.strictEqual(cancelPicks,3);assert.deepStrictEqual(order,['picker']);assert.strictEqual(builds,0);
 // If preparation returns early (empty selection/unsupported columns), the
 // destination is still aborted rather than left open.
 order=[];aborts=0;ctx.window.showSaveFilePicker=async()=>{order.push('picker');return {}};
 ctx.Exp._runImpl=async()=>false;assert.strictEqual(await ctx.Exp.run(),false);assert.strictEqual(cancelPicks,4);assert.strictEqual(aborts,1);
 console.log('OK: early XLSX/CSV destination picker, pending-import cancellation, writer cleanup, no late OPFS fallback');
})().catch(e=>{console.error(e);process.exitCode=1});
