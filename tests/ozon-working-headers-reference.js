const fs=require('fs'),vm=require('vm');
const html=fs.readFileSync(__dirname+'/../index.html','utf8');
const start=html.indexOf('const OZON_TEMPLATE_HEADERS =');
const end=html.indexOf('\nconst OzonExport = {',start);
if(start<0||end<0)throw Error('Ozon export headers not found');
const context={};vm.createContext(context);
vm.runInContext(html.slice(start,end)+';this.headers=OZON_WORKING_HEADERS;',context);
process.stdout.write(JSON.stringify(context.headers));
