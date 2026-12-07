const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Solo pantalla actualiza los préstamos, presta por nombre, devuelve y vuelve al reloj', async () => {
  class Element {
    constructor(){this.children=[];this.value='';this.dataset={};this.textContent='';}
    append(...items){this.children.push(...items);}
    replaceChildren(...items){this.children=items;}
    setAttribute(){}
    addEventListener(){}
    focus(){}
  }
  const dir=path.join(__dirname,'../public');
  const html=fs.readFileSync(path.join(dir,'pantalla.html'),'utf8');
  const js=fs.readFileSync(path.join(dir,'pantalla.js'),'utf8');
  const elements=new Map([...html.matchAll(/id="([\w-]+)"/g)].map(([,id])=>[id,new Element()]));
  const $=id=>elements.get(id);
  const buttons=['lend','return','inventory'].map(view=>Object.assign(new Element(),{dataset:{view}}));
  const timers=new Map(),posted=[];
  let now=Date.now();
  const state={mode:'AUTOSERVICIO',loans:[]};
  const available={id:4,name:'Nivel láser',barcode:'UN-CTH000001-01',module:'Taller'};
  const personnel={id:7,name:'Ana Pérez'};
  function lent(id,tool,borrower=personnel.name){return {id,asset_id:tool.id,name:tool.name,borrower,barcode:tool.barcode,module:tool.module,loaned_at:new Date().toISOString()};}
  const sandbox={
    document:{getElementById:$,querySelectorAll:()=>buttons,querySelector:()=>buttons[0],addEventListener(){},createElement:()=>new Element(),hidden:false},
    Date:class extends Date{static now(){return now;}},
    matchMedia:()=>({matches:false}),navigator:{},setInterval:(fn,ms)=>timers.set(ms,fn),AbortSignal,crypto:require('node:crypto').webcrypto,
    Option:function Option(label,value){this.label=label;this.value=String(value);},
    async fetch(url,options){
      let output=state;
      if(url.endsWith('/catalog'))output={tools:[available],workers:[personnel],products:[{...available,stock:1,availability:'Disponible'}]};
      if(options.body){
        posted.push({url,body:JSON.parse(options.body)});
        const body=posted.at(-1).body;
        if(url.endsWith('/unregistered-loans'))state.loans.push({id:'material-11',material_id:11,name:body.material_name,
          quantity:body.quantity,borrower:body.guest_name,loaned_at:new Date().toISOString()});
        else if(url.endsWith('/loans'))state.loans.push(lent(11,available,body.guest_name));
        else state.loans=state.loans.filter(loan=>loan.id!==(url.includes('/unregistered-loans/')?'material-11':11));
        output={ok:true};
      }
      return {ok:true,json:async()=>JSON.parse(JSON.stringify(output))};
    }
  };
  vm.runInNewContext(js,sandbox);
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  await settle();
  assert.match($('clock-time').textContent,/^\d{2}:\d{2}:\d{2}$/);

  state.loans.push(lent(10,{id:3,name:'Llave mixta',barcode:'LL-1',module:'Taller'}));
  await timers.get(30_000)();
  assert.equal($('idle-loans').children[0].children[0].textContent,'Ana Pérez');
  assert.match($('idle-loans').children[0].children[1].textContent,/Llave mixta/);
  assert.doesNotMatch($('idle-loans').children[0].children[1].textContent,/LL-1/);
  $('wake-screen').onclick();
  assert.equal($('work-title').textContent,'Herramientas por devolver');
  assert.equal($('results').children[0].children[2].textContent,'Devolver');
  buttons[0].onclick();
  await settle();
  $('worker-search').value='Ana Perez';
  $('worker-search').oninput();
  $('results').children[0].onclick();
  assert.equal($('confirm-action').disabled,false);
  await $('confirm-action').onclick();
  assert.equal(posted[0].body.borrower_id,7);
  assert.equal(posted[0].body.asset_id,4);

  buttons[1].onclick();
  $('screen-search').value='UN-CTH000001-01';
  $('screen-search').oninput();
  $('results').children[0].onclick();
  await $('confirm-action').onclick();
  assert.equal(posted[1].url,'/api/kiosk/loans/11/return');
  assert.equal($('idle-loans').children.length,1);

  buttons[0].onclick();
  await settle();
  $('worker-search').value='Nombre sin coincidencias';
  $('worker-search').oninput();
  assert.ok($('worker-list').children.some(option=>option.value==='guest'));
  $('worker-list').value='guest';
  $('worker-list').onchange();
  assert.equal($('guest-fields').hidden,false);
  $('results').children[0].onclick();
  assert.equal($('confirm-action').disabled,true);
  $('guest-name').value='  Persona sin cuenta  ';
  $('guest-name').oninput();
  assert.equal($('confirm-action').disabled,false);
  await $('confirm-action').onclick();
  assert.equal(posted[2].body.guest_name,'Persona sin cuenta');
  assert.equal(posted[2].body.borrower_id,undefined);
  assert.equal($('idle-loans').children.at(-1).children[0].textContent,'Persona sin cuenta');
  assert.equal($('guest-name').value,'');
  buttons[1].onclick();
  $('screen-search').value='Persona sin cuenta';
  $('screen-search').oninput();
  $('results').children[0].onclick();
  await $('confirm-action').onclick();
  assert.equal(posted[3].url,'/api/kiosk/loans/11/return');

  buttons[0].onclick();
  await settle();
  $('worker-list').value='guest';
  $('worker-list').onchange();
  $('guest-name').value='Persona sin cuenta';
  $('screen-material-name').value='Candado';
  $('screen-material-name').oninput();
  assert.equal($('screen-material-submit').disabled,false);
  await $('screen-material-form').onsubmit({preventDefault(){}});
  assert.equal(posted[4].url,'/api/kiosk/unregistered-loans');
  assert.equal(posted[4].body.material_name,'Candado');
  assert.equal(posted[4].body.quantity,1);
  buttons[1].onclick();
  $('screen-search').value='candado';
  $('screen-search').oninput();
  $('results').children[0].onclick();
  await $('confirm-action').onclick();
  assert.equal(posted[5].url,'/api/kiosk/unregistered-loans/11/return');

  state.mode='ADMIN_PRESENTE';
  await timers.get(30_000)();
  assert.equal(buttons[0].disabled,false);
  assert.equal(buttons[1].disabled,false);
  assert.equal(buttons[2].disabled,false);
  buttons[1].onclick();
  $('screen-search').value='ana perez';
  $('screen-search').oninput();
  assert.equal($('results').children[0].children[0].textContent,'Ana Pérez');
  assert.match($('results').children[0].children[1].textContent,/Llave mixta/);
  $('results').children[0].onclick();
  assert.equal($('confirm-action').disabled,true);
  buttons[0].onclick();
  assert.equal($('worker-fields').hidden,false);
  assert.equal($('results').children[0].children[0].textContent,'Nivel láser');
  $('worker-search').value='Ana';
  $('worker-search').oninput();
  $('results').children[0].onclick();
  assert.equal($('confirm-action').disabled,true);
  now+=61_000;
  timers.get(1000)();
  assert.equal($('idle-view').hidden,false);
  assert.equal($('active-view').hidden,true);
  for(const button of buttons){
    $('wake-screen').onclick();
    button.onclick();
    assert.equal($('work-panel').hidden,false);
    $('back-to-clock').onclick();
    assert.equal($('idle-view').hidden,false);
    assert.equal($('active-view').hidden,true);
    assert.equal($('screen-search').value,'');
  }
  assert.equal(posted.length,6);
});
