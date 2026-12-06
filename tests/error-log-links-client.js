// v12.9.206: сообщение в журнале — это не тупик. «292 SKU заблокировано» раньше
// ничего не предлагало: приходилось помнить, что чинится это в «Аномалиях».
// Теперь у записи есть адрес (кнопка «Открыть …» в журнале и в тосте), а старые
// записи из sessionStorage без адреса обязаны продолжать читаться.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const html=fs.readFileSync(__dirname+'/../index.html','utf8');
const start=html.indexOf('const ErrLog = {');
const end=html.indexOf('/* Ошибки предыдущей загрузки этой вкладки не теряются',start);
assert(start>=0&&end>start,'журнал ошибок найден в сборке');

const store={};
const ctx={
  console,
  sessionStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=String(v)},removeItem:k=>{delete store[k]}},
  document:{getElementById:()=>null,querySelector:()=>null},
  esc:s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])),
  Toast:{info(){},warn(){}},
};
vm.createContext(ctx);
vm.runInContext(html.slice(start,end)+'\nthis.ErrLog=ErrLog;',ctx);
const {ErrLog}=ctx;

/* 1. Адреса, которые предлагает журнал, — настоящие разделы приложения. */
const views=new Set([...html.matchAll(/<div class="navitem" data-v="([a-z-]+)"/g)].map(m=>m[1]));
for(const to of Object.keys(ErrLog.LINKS)){
  assert(views.has(to),'ссылка журнала ведёт в несуществующий раздел: '+to);
  assert(/^Открыть /.test(ErrLog.LINKS[to]),'подпись ссылки должна начинаться с «Открыть»: '+ErrLog.LINKS[to]);
}

/* 2. Сообщение с адресом сохраняет его, запись без адреса — остаётся читаемой. */
ErrLog.add('err','Обязательная проверка габаритов','292 SKU заблокировано','anomaly');
ErrLog.add('warn','Мало памяти','Занято 400 МБ из 1000 МБ (40% лимита вкладки)','data');
assert.strictEqual(ErrLog.items[0].go,'anomaly');
assert.strictEqual(ErrLog.items[1].go,'data');
assert.strictEqual(ErrLog.items.length,2);

/* 3. Перезагрузка вкладки: адреса переживают restore, мусор в поле не ломает журнал. */
store[ErrLog.KEY]=JSON.stringify([
  {k:'err',t:'Старая запись',x:'без адреса',d:1},
  {k:'warn',t:'С адресом',x:'есть куда идти',g:'anomaly',d:2},
  {k:'err',t:'Опасное',x:'javascript:alert(1)',g:'javascript:alert(1)',d:3},
]);
ErrLog.items=[];
ErrLog.restore();
// Сравниваем строкой: deepStrictEqual сверяет прототипы, а объекты пришли из vm.
assert.strictEqual(ErrLog.items.map(x=>x.go).join('|'),'|anomaly|javascript:alert(1)',
  'адреса читаются из sessionStorage, отсутствие адреса — пустая строка');

/* 4. Чужой адрес не превращается в ссылку: goLink отдаёт пустую строку. */
assert.strictEqual(ErrLog.goLink(ErrLog.items[2]),'','посторонний адрес не рендерится как кнопка');
assert(/data-elog-go="anomaly"/.test(ErrLog.goLink(ErrLog.items[1])),'кнопка ведёт в «Аномалии»');

/* 5. Сборка: каждое сообщение из журнала 06.12 знает свой адрес. */
const at=(needle,from=0)=>{const i=html.indexOf(needle,from);assert(i>0,'не найдено в сборке: '+needle);return i;};
assert(/'Обязательная проверка габаритов'[\s\S]{0,400}?'anomaly'\)/.test(html),'тост пересчёта ведёт в «Аномалии»');
assert(/'Карантин аномальных габаритов',[\s\S]{0,400}?'anomaly'\)/.test(html),'тост карантина ведёт в «Аномалии»');
assert(/'Excel: сокращено '[\s\S]{0,700}?'export'\)/.test(html),'тост о сокращении ведёт в «Экспорт»');
assert(/'Мало памяти', text, 'data'\)/.test(html),'«Мало памяти» ведёт в раздел «Данные»');
assert(/'Проверьте тарифы',[\s\S]{0,200}?'finance'\)/.test(html),'предупреждение о тарифах ведёт в «Сверку финансов»');

console.log('OK: у предупреждений есть адрес — журнал ведёт в раздел, где это чинится');
