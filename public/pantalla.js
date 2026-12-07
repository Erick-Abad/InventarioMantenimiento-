const $ = id => document.getElementById(id);
const timeZone = 'America/Bogota';
const clock = new Intl.DateTimeFormat('es-CO',{timeZone,hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const date = new Intl.DateTimeFormat('es-CO',{timeZone,dateStyle:'full'});
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const idleDelay = 60_000;
const batchSize = 36;

let view='idle', statusMode=null, loans=[], catalog=null, signature=null, paired=false;
let selectedId=null, limit=batchSize, lastInteraction=Date.now(), busy=false;
let polling=false, loadingCatalog=null, wakeLock=null, requestingWakeLock=false;

function closeExistingSession(){
  const session=globalThis.sessionStorage;
  const token=session?.getItem('invtoken');
  if(!token)return;
  session.removeItem('invtoken');
  session.removeItem('invme');
  fetch('/api/logout',{method:'POST',headers:{Authorization:'Bearer '+token},keepalive:true}).catch(()=>{});
}

async function request(path, body) {
  const response=await fetch('/api/kiosk'+path,{
    cache:'no-store',signal:AbortSignal.timeout(15_000),
    ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw Object.assign(new Error(data.error||'No se pudo conectar con el inventario.'),{status:response.status});
  return data;
}

function updateClock(){
  const now=new Date();
  $('clock-time').textContent=clock.format(now);
  $('clock-date').textContent=date.format(now);
}

async function keepScreenAwake(){
  if(document.hidden||wakeLock||requestingWakeLock||!navigator.wakeLock)return;
  requestingWakeLock=true;
  try{
    wakeLock=await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release',()=>{wakeLock=null;},{once:true});
  }catch{/* The browser or the device controls sleep when a wake lock is unavailable. */}
  finally{requestingWakeLock=false;}
}

function renderIdleLoans(){
  const list=$('idle-loans');
  $('loan-total').textContent=paired?`(${loans.length})`:'';
  if(!loans.length){
    const empty=document.createElement('li');
    empty.textContent=paired?'No hay herramientas prestadas.':'Lista disponible al activar este equipo.';
    list.replaceChildren(empty);
    return;
  }
  list.replaceChildren(...loans.map(loan=>{
    const row=document.createElement('li');
    fillRow(row,loan.borrower||'Prestatario sin nombre',[loan.name,loan.module,loan.quantity&&`${loan.quantity} u.`,clock.format(new Date(loan.loaned_at))].filter(Boolean).join(' · '));
    return row;
  }));
}

async function refreshState(){
  if(polling||document.hidden)return;
  polling=true;
  try{
    const state=await request('/state');
    paired=true;
    statusMode=state.mode;
    const nextSignature=JSON.stringify(state.loans);
    if(signature!==nextSignature){
      loans=state.loans;
      signature=nextSignature;
      renderIdleLoans();
      if(view==='lend'||view==='inventory')loadCatalog();
      else if(view==='return')renderResults();
    }
    $('screen-status').textContent=state.mode==='AUTOSERVICIO'?'Autoservicio abierto':'Autoservicio cerrado · Puedes consultar las listas. Administración debe abrirlo para confirmar préstamos o devoluciones.';
  }catch(error){
    statusMode=null;
    if(error.status===401){
      paired=false;loans=[];catalog=null;signature=null;
      renderIdleLoans();
      renderResults();
      $('screen-status').textContent='Para activar este equipo, inicia sesión como administrador y pulsa «Activar Solo pantalla en este equipo».';
    }else{
      $('screen-status').textContent='Conexión interrumpida · Reintentando';
    }
  }finally{polling=false;renderControls();}
}

function loadCatalog(){
  if(loadingCatalog||!paired)return;
  loadingCatalog=request('/catalog').then(result=>{
    catalog=result;
    renderWorkers();
    renderResults();
  }).catch(error=>{
    if(view==='lend'||view==='inventory')message(error.message,true);
  }).finally(()=>{loadingCatalog=null;});
}

function touch(){lastInteraction=Date.now();}

function changeView(next){
  view=next;selectedId=null;limit=batchSize;
  $('screen-search').value='';$('worker-search').value='';$('worker-list').value='';
  $('guest-name').value='';
  $('screen-material-name').value='';$('screen-material-quantity').value='1';
  $('screen-material-panel').open=false;$('screen-material-panel').hidden=next!=='lend';
  $('feedback').hidden=true;
  $('idle-view').hidden=next!=='idle';
  $('active-view').hidden=next==='idle';
  $('work-panel').hidden=['idle','home'].includes(next);
  $('worker-fields').hidden=next!=='lend';
  document.querySelectorAll('[data-view]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.view===next)));
  $('work-title').textContent={lend:'Herramientas disponibles del Taller',return:'Herramientas por devolver',inventory:'Consultar inventario'}[next]||'';
  $('screen-search-label').textContent=next==='return'?'Buscar herramienta, prestatario o código':'Buscar por nombre o código';
  renderWorkers();renderResults();
  touch();
  if(next==='lend'||next==='inventory')loadCatalog();
  if(next==='home')document.querySelector('[data-view]:not(:disabled)')?.focus();
  if(next==='lend')$('worker-search').focus();
  if(next==='inventory'||next==='return')$('screen-search').focus();
}

function message(text,error=false){
  const box=$('feedback');
  box.textContent=text;
  box.dataset.error=String(error);
  box.hidden=false;
}

function normalize(value){
  return String(value??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').trim().toLocaleLowerCase('es-CO');
}

function renderWorkers(){
  const select=$('worker-list'),previous=select.value,term=normalize($('worker-search').value);
  const found=(catalog?.workers||[]).filter(worker=>normalize(worker.name).includes(term));
  select.replaceChildren(new Option('Selecciona tu nombre',''),...found.map(worker=>new Option(worker.name,worker.id)),new Option('Otro (escribir nombre)','guest'));
  if(previous==='guest'||found.some(worker=>String(worker.id)===previous))select.value=previous;
  else if(term&&found.length===1)select.value=found[0].id;
  renderControls();
}

function resultRows(){
  if(view==='return')return loans;
  if(view==='inventory')return catalog?.products||[];
  if(view==='lend'){
    const open=new Set(loans.map(loan=>loan.asset_id));
    return (catalog?.tools||[]).filter(tool=>!open.has(tool.id));
  }
  return [];
}

function fillRow(row,name,detail){
  const heading=document.createElement('strong');heading.textContent=name;
  const sub=document.createElement('span');sub.className='row-detail';sub.textContent=detail;
  row.append(heading,sub);
}

function renderResults(){
  const search=normalize($('screen-search').value);
  const filtered=resultRows().filter(row=>[row.name,row.borrower,row.barcode,row.product_barcode,row.location,row.module].some(text=>normalize(text).includes(search)));
  if(!filtered.some(row=>row.id===selectedId))selectedId=null;
  const elements=filtered.slice(0,limit).map(row=>{
    const entry=document.createElement(view==='inventory'?'article':'button');entry.className='result';
    const returning=view==='return';
    const title=returning?(row.borrower||'Prestatario sin nombre'):row.name;
    const labels=[returning?row.name:row.barcode,row.location||row.module,row.quantity&&`${row.quantity} u.`];
    if(view==='inventory')labels.push(row.stock===null?'Sin conteo':`${row.stock}${row.provisional?' provisional':''}`,row.availability);
    fillRow(entry,title,labels.filter(Boolean).join(' · '));
    if(view!=='inventory'){
      entry.type='button';
      entry.disabled=busy;
      entry.setAttribute('aria-pressed',String(selectedId===row.id));
      if(view==='return'){
        const action=document.createElement('span');
        action.className='return-action';action.textContent='Devolver';
        entry.append(action);
      }
      entry.onclick=()=>{selectedId=row.id;renderResults();$('confirm-action').focus();};
    }
    return entry;
  });
  if(!elements.length){
    const empty=document.createElement('p');
    empty.textContent=paired&&!catalog&&view!=='return'?'Cargando inventario…':view==='return'&&!loans.length?'No hay préstamos abiertos.':'No hay resultados.';
    elements.push(empty);
  }
  $('results').replaceChildren(...elements);
  $('more-results').hidden=filtered.length<=limit;
  renderControls();
}

function screenBorrower(){
  const worker=$('worker-list').value;
  if(worker==='guest'){
    const name=$('guest-name').value.trim();
    return name?{guest_name:name}:null;
  }
  return worker?{borrower_id:Number(worker)}:null;
}

function renderControls(){
  const available=paired&&statusMode==='AUTOSERVICIO';
  document.querySelectorAll('[data-view]').forEach(button=>{
    button.disabled=busy||!paired;
  });
  $('back-to-clock').disabled=busy;
  $('guest-fields').hidden=view!=='lend'||$('worker-list').value!=='guest';
  const hasBorrower=Boolean(screenBorrower());
  const quantity=Number($('screen-material-quantity').value);
  $('screen-material-submit').disabled=busy||!available||!hasBorrower||!$('screen-material-name').value.trim()||
    !Number.isInteger(quantity)||quantity<1||quantity>9999;
  const row=selectedId===null?null:resultRows().find(item=>item.id===selectedId);
  const action=$('confirm-action');
  $('operation').hidden=!row;
  const details=row&&(view==='return'?[row.borrower,row.name]:[row.name,row.barcode]);
  $('selected-item').textContent=row?[...details,row.quantity&&`${row.quantity} u.`].filter(Boolean).join(' · '):'';
  action.textContent=view==='return'?'Confirmar devolución':'Confirmar préstamo';
  action.disabled=busy||!available||!row||(view==='lend'&&!hasBorrower);
}

async function submitOperation(path,body,returning=false){
  busy=true;renderControls();
  try{
    await request(path,body);
    changeView('home');
    message(returning?'Devolución registrada.':'Préstamo registrado.');
    await refreshState();
  }catch(error){message(error.message,true);await refreshState();}
  finally{busy=false;touch();renderControls();}
}

$('confirm-action').onclick=()=>{
  if($('confirm-action').disabled)return;
  if(view==='return'){
    const row=loans.find(loan=>loan.id===selectedId);
    const path=row.material_id?`/unregistered-loans/${row.material_id}/return`:`/loans/${row.id}/return`;
    return submitOperation(path,{},true);
  }
  return submitOperation('/loans',{asset_id:selectedId,...screenBorrower(),request_id:crypto.randomUUID()});
};

$('screen-material-form').onsubmit=event=>{
  event.preventDefault();
  if(view!=='lend'||$('screen-material-submit').disabled)return;
  return submitOperation('/unregistered-loans',{...screenBorrower(),material_name:$('screen-material-name').value.trim(),
    quantity:Number($('screen-material-quantity').value),request_id:crypto.randomUUID()});
};
$('screen-material-name').oninput=renderControls;
$('screen-material-quantity').oninput=renderControls;

$('wake-screen').onclick=()=>{keepScreenAwake();changeView('return');refreshState();};
$('back-to-clock').onclick=()=>{
  if(busy)return;
  changeView('idle');
  $('wake-screen').focus();
};
$('idle-view').addEventListener('click',event=>{if(event.target!==$('wake-screen'))$('wake-screen').click();});
document.querySelectorAll('[data-view]').forEach(button=>button.onclick=()=>changeView(button.dataset.view));
$('worker-search').oninput=renderWorkers;
$('worker-list').onchange=()=>{
  renderControls();
  if($('worker-list').value==='guest')$('guest-name').focus();
};
$('guest-name').oninput=renderControls;
$('screen-search').oninput=()=>{selectedId=null;limit=batchSize;renderResults();};
$('more-results').onclick=()=>{limit+=batchSize;renderResults();};
for(const event of ['pointerdown','keydown','input','focusin'])document.addEventListener(event,touch,{passive:true});
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden){keepScreenAwake();refreshState();}
});

closeExistingSession();updateClock();renderControls();refreshState();keepScreenAwake();
setInterval(()=>{
  updateClock();
  if(view!=='idle'&&!busy&&Date.now()-lastInteraction>=idleDelay)changeView('idle');
},1000);
setInterval(refreshState,30_000);
setInterval(()=>{
  if(view!=='idle'||document.hidden||reduceMotion.matches)return;
  const list=$('loan-scroll'),max=list.scrollHeight-list.clientHeight;
  if(max>0)list.scrollTop=list.scrollTop>=max-1?0:list.scrollTop+1;
},45);
