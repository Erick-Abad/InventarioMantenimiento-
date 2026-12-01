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
  function lent(id,tool){return {id,asset_id:tool.id,name:tool.name,barcode:tool.barcode,module:tool.module,loaned_at:new Date().toISOString()};}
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
        if(url.endsWith('/loans'))state.loans.push(lent(11,available));
        else state.loans=state.loans.filter(loan=>loan.id!==11);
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
  assert.equal($('idle-loans').children[0].children[0].textContent,'Llave mixta');
  $('wake-screen').onclick();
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

  state.mode='ADMIN_PRESENTE';
  await timers.get(30_000)();
  assert.equal(buttons[0].disabled,true);
  assert.equal(buttons[1].disabled,true);
  assert.equal(buttons[2].disabled,false);
  now+=61_000;
  timers.get(1000)();
  assert.equal($('idle-view').hidden,false);
  assert.equal($('active-view').hidden,true);
});
