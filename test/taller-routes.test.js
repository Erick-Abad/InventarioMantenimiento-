const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

test('Taller HTTP workflow requires a physical count and records only verified tools and authorized operations', async () => {
  const product = { module_id:11, barcode:'CTH000001', kind:'herramienta', active:0, stock_units:null, last_counted_at:null };
  const assets = [];
  const loans = [];
  const materials = [], createdProducts=[];
  const catalogMaterials=new Map();
  const audit = [];
  const password = 'test-password-42';
  const account = { id:4, full_name:'Prueba', role:'administrador', active:1, password_hash:await bcrypt.hash(password,4) };
  const worker = {...account,id:5,full_name:'Colaborador',role:'colaborador'};
  const users = new Map([[4,account],[5,worker]]), sessions = new Map();
  let mode='ADMIN_PRESENTE';
  let lockedReads = 0;
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query(sql, args) {
      if (sql.includes('FOR UPDATE')) lockedReads++;
      if (sql.startsWith('INSERT INTO app_sessions')) {sessions.set(args[0],{id:args[1],ended_at:null});return [{affectedRows:1}];}
      if (sql.includes('FROM app_sessions s JOIN users')) {
        const session=sessions.get(args[1]),user=users.get(args[2]);
        return [session?.id===user?.id?[{...user,...session,name:user.full_name,expired:0}]:[]];
      }
      if (sql.startsWith('UPDATE app_sessions SET last_seen')) return [{affectedRows:1}];
      if (sql.startsWith('UPDATE app_sessions SET ended_at')) {sessions.get(args[0]).ended_at=new Date();return [{affectedRows:1}];}
      if (sql.includes('FROM workshop_control'))return [[{mode}]];
      if (sql.includes("role='administrador' AND active=1"))return [users.get(args[0])?.role==='administrador'?[account]:[]];
      if (sql.includes("active=1 AND role IN ('colaborador','encargado') FOR SHARE"))return [args[0]===worker.id&&worker.active?[worker]:[]];
      if (sql.includes('SELECT l.id,t.id asset_id'))return [loans.filter(loan=>!loan.returned_at)];
      if (sql.startsWith('UPDATE workshop_control')) {mode=args[0];return [{affectedRows:1}];}
      if (sql.includes('WHERE id=? AND employee_barcode=?')) return [args[0]===4&&args[1]==='EMP-4' ? [account] : []];
      if (sql.includes('SELECT id,full_name,password_hash,role,active')) return [[users.get(Number(args[0]))]];
      if (sql.startsWith('SELECT id FROM users WHERE id=? AND active=1 FOR SHARE')) return [users.get(args[0])?.active?[users.get(args[0])]:[]];
      if (sql.startsWith('SELECT id FROM modules WHERE id=? FOR UPDATE')) return [args[0]===11?[{id:11}]:[]];
      if (sql.startsWith('SELECT id FROM tool_assets WHERE asset_barcode=')) return [[]];
      if (sql.includes('MAX(source_row)')) return [[{source_row:2}]];
      if (sql.startsWith('INSERT INTO products')) {
        createdProducts.push({name:args[2],sap:args[3],barcode:args[4]});
        return [{insertId:createdProducts.length+100}];
      }
      if (sql.startsWith('INSERT INTO inventory(product_id,stock_units)')) return [{affectedRows:1}];
      if(sql.startsWith('INSERT INTO unregistered_loans')){
        if(materials.some(row=>row.request_id===args[8]))throw Object.assign(Error('duplicate'),{code:'ER_DUP_ENTRY'});
        materials.push({id:materials.length+1,area:args[0],product:args[1],quantity:args[2],borrower_id:args[3],
          collaborator:args[4]||users.get(args[3])?.full_name,loaned_by:args[5],loaned_at:new Date(),request_id:args[8],returned_at:null});
        return [{insertId:materials.length}];
      }
      if(sql.includes('SELECT l.id,l.material_name product'))return [materials.filter(row=>row.area===args[0]&&
        (!sql.includes('l.returned_at IS NULL ORDER')||!row.returned_at)&&(!args[1]||row.borrower_id===args[1]))];
      if(sql.startsWith('SELECT id FROM unregistered_loans WHERE area='))return [materials.filter(row=>row.area===args[0]&&row.product===args[1])];
      if(sql.startsWith('INSERT INTO unregistered_material_catalog')){
        catalogMaterials.set(args[1],createdProducts[args[2]-101].barcode);
        return [{affectedRows:1}];
      }
      if(sql.startsWith('SELECT summary.*,p.barcode catalog_barcode'))return [materials.filter(row=>row.area===args[0]).map(row=>
        ({material_name:row.product,catalog_barcode:catalogMaterials.get(row.product)||null}))];
      if(sql.startsWith('SELECT id,borrower_id,returned_at FROM unregistered_loans'))return [materials.filter(row=>row.id===args[0]&&row.area===args[1])];
      if(sql.startsWith('UPDATE unregistered_loans SET returned_at')){
        const material=materials.find(row=>row.id===args[2]);
        material.returned_at=new Date();material.received_by=args[0];
        return [{affectedRows:1}];
      }
      if (sql.includes('credential_matches FROM users')) return [[{...users.get(args[1]),credential_matches:args[0]===`EMP-${args[1]}`}]];
      if (sql.includes('SELECT role,active FROM users')) return [[account]];
      if (sql.includes("SELECT id FROM users WHERE id=? AND role='administrador'"))return [args[0]===account.id&&account.active?[account]:[]];
      if (sql.includes("role IN ('colaborador','encargado') FOR SHARE"))return [args[0]===worker.id&&worker.active?[worker]:[]];
      if (sql.includes('SELECT l.id,t.id asset_id'))return [loans.filter(loan=>!loan.returned_at)];
      if (sql.startsWith('SELECT p.module_id')) return [[product]];
      if (sql.startsWith('SELECT COUNT(*) total FROM tool_assets')) return [[{ total:assets.length }]];
      if (sql.startsWith('SELECT id FROM products WHERE barcode')) return [[]];
      if (sql.startsWith('UPDATE inventory SET stock_units')) {
        product.stock_units=args[0];
        if (args[1]) product.last_counted_at=new Date();
      } else if (sql.startsWith('UPDATE products SET name')) {
        product.active=args[4];
      } else if (sql.startsWith('INSERT INTO tool_assets')) {
        assets.push({ id:1, asset_status:args[3] });
        return [{ insertId:1 }];
      } else if (sql.includes('SELECT ta.id,ta.asset_status')) {
        return [[{ ...product, ...assets[0] }]];
      } else if (sql.startsWith('SELECT id FROM loans WHERE open_asset_id')) {
        return [loans.filter(loan=>!loan.returned_at)];
      } else if (sql.startsWith('SELECT id FROM loans WHERE asset_id')) {
        return [loans.filter(loan=>loan.notes===args[1])];
      } else if (sql.startsWith('INSERT INTO loans')) {
        loans.push({ id:loans.length+1, asset_id:1, borrower_id:args[1], loaned_by:args[2], returned_at:null, notes:args[4], guest_name:args[5], module_id:11 });
        return [{ insertId:loans.length }];
      } else if (sql.includes('SELECT l.id,l.asset_id,l.returned_at')) {
        return [loans.filter(loan=>sql.includes('WHERE l.id=?')?loan.id===args[0]:!loan.returned_at)
          .map(loan=>({...loan,asset_status:assets[0].asset_status}))];
      } else if (sql.startsWith('UPDATE loans SET returned_at')) {
        loans.find(loan=>loan.id===args[2]).returned_at=new Date();
        loans.find(loan=>loan.id===args[2]).condition=args[1];
        loans.find(loan=>loan.id===args[2]).received_by=args[0];
      } else if (sql.startsWith('UPDATE tool_assets SET asset_status')) {
        assets[0].asset_status=sql.includes("'prestada'")?'prestada':args[0];
      } else if (sql.startsWith('INSERT INTO audit_logs')) {
        audit.push({ action:args[1], details:JSON.parse(args[4]) });
      } else if (sql.startsWith('DELETE FROM workshop_provisional_stock')) {
        product.provisional_stock=0;
      } else if (!sql.startsWith('INSERT INTO movements')&&!sql.startsWith('UPDATE inventory SET min_stock_units')) {
        assert.fail('Consulta inesperada: '+sql);
      }
      return [{ affectedRows:1 }];
    }
  };
  const storagePath=require.resolve('../storage');
  require.cache[storagePath]={ exports:{ pool:{ query:connection.query, getConnection:async()=>connection } } };
  process.env.JWT_SECRET='local-test-secret-taller-not-production';
  const server=require('../server').listen(0,'127.0.0.1');
  await once(server,'listening');
  const root='http://127.0.0.1:'+server.address().port+'/api';
  let token='';
  async function call(path,data,expected,method='POST') {
    const response=await fetch(root+path,{ method, headers:{ Authorization:'Bearer '+token, 'Content-Type':'application/json' }, body:JSON.stringify(data) });
    const result=await response.json();
    assert.equal(response.status,expected,JSON.stringify(result));
    return result;
  }
  try {
    const edit={ area:'taller', name:'Herramienta', kind:'herramienta', active:true, barcode:product.barcode };
    const adjust={ area:'taller', product_id:1, new_stock_units:0, reason:'Conteo de prueba' };
    const login=await call('/login',{ user_id:4, barcode:'', password },200);
    assert.equal(login.user.credentialVerified,false);
    token=login.token;
    await call('/admin/products/1',edit,400,'PATCH');
    await call('/admin/adjust',{ ...adjust, physical_verification:true },403);
    await call('/session/credential',{ barcode:'EMP-5' },403);
    token=(await call('/session/credential',{ barcode:'EMP-4' },200)).token;
    await call('/admin/adjust',adjust,400);
    assert.equal(product.stock_units,null);
    await call('/admin/adjust',{ ...adjust, physical_verification:true },200);
    assert.equal(audit.at(-1).action,'verificar_conteo');
    assert.equal(audit.at(-1).details.before,null);
    await call('/admin/products/1',edit,200,'PATCH');
    const individual={ area:'taller', product_id:1, asset_barcode:'TALLER-IND-001', physical_verification:true };
    await call('/admin/tools',individual,400);
    await call('/admin/adjust',{ ...adjust, new_stock_units:1 },200);
    await call('/admin/tools',{ ...individual, physical_verification:false },400);
    await call('/admin/tools',individual,200);
    await call('/admin/tools',{ ...individual, asset_barcode:'TALLER-IND-002' },400);
    await call('/admin/adjust',adjust,400);
    const loan={ area:'taller', asset_id:1, request_id:randomUUID() };
    await call('/loans',{ ...loan, area:'valvulas' },409);
    await call('/loans',loan,200);
    await call('/loans',loan,409);
    assert.equal(loans[0].borrower_id,4);
    await call('/loans/1/return',{ area:'taller', condition:'Requiere reparación', maintenance:true },200);
    await call('/loans/1/return',{ area:'taller' },409);
    assert.equal(assets[0].asset_status,'mantenimiento');
    assert.equal(product.stock_units,1);
    assert.equal(audit.at(-1).action,'devolucion');
    const provisional={...loan,request_id:randomUUID()};
    product.last_counted_at=null;
    assets[0].asset_status='disponible';
    await call('/loans',provisional,409);
    product.provisional_stock=1;
    const secondLoan=await call('/loans',provisional,200);
    assert.equal(product.last_counted_at,null);
    await call('/loans/'+secondLoan.id+'/return',{area:'taller',maintenance:true},200);
    await call('/admin/adjust',{...adjust,new_stock_units:1},400);
    await call('/admin/adjust',{...adjust,new_stock_units:1,physical_verification:true},200);
    assert.ok(product.last_counted_at);
    assert.equal(product.provisional_stock,0);
    assets[0].asset_status='disponible';
    const guestRequest={...loan,guest_name:'  Persona puntual  ',request_id:randomUUID()};
    await call('/loans',{...guestRequest,guest_name:'   '},400);
    await call('/loans',{...guestRequest,borrower_id:4},400);
    const guestLoan=await call('/loans',guestRequest,200);
    const guest=loans.find(row=>row.id===guestLoan.id);
    assert.equal(guest.guest_name,'Persona puntual');
    assert.equal(guest.borrower_id,null);
    assert.equal(guest.loaned_by,4);
    await call('/loans/'+guest.id+'/return',{area:'taller',maintenance:true},200);
    assert.ok(lockedReads>=12);
    const adminToken=token;
    const workerToken=(await call('/login',{user_id:5,password},200)).token;
    token=workerToken;
    const selfLoan={...loan,employee_barcode:'EMP-5',request_id:randomUUID()};
    await call('/loans',{...selfLoan,guest_name:'Persona puntual'},403);
    await call('/loans',selfLoan,403);
    await call('/admin/workshop/mode',{mode:'AUTOSERVICIO'},403,'PATCH');
    await call('/movements',{},400);
    await call('/admin/movements',{},403);
    await call('/admin/products/1',edit,403,'PATCH');
    await call('/admin/tools/1',{description:'Cambio por colaborador'},403,'PATCH');
    await call('/admin/tools',individual,403);
    await call('/admin/adjust',adjust,403);
    await call('/admin/entry-alerts',undefined,403,'GET');
    await call('/admin/kiosk',{},403);
    await call('/kiosk/state',undefined,401,'GET');
    token=adminToken;
    await call('/admin/workshop/mode',{mode:'AUTOSERVICIO'},200,'PATCH');
    token=workerToken;
    await call('/loans',selfLoan,409);
    assets[0].asset_status='disponible';
    await call('/loans',{...selfLoan,employee_barcode:'EMP-4'},403);
    const borrowed=await call('/loans',selfLoan,200);
    assert.equal(loans.find(row=>row.id===borrowed.id).loaned_by,5);
    await call('/loans/return-by-code',{area:'taller',asset_barcode:'TALLER-IND-001',employee_barcode:'EMP-5'},200);
    assert.ok(loans.find(row=>row.id===borrowed.id).returned_at);
    token=adminToken;
    await call('/admin/workshop/mode',{mode:'ADMIN_PRESENTE'},200,'PATCH');
    const paired=await fetch(root+'/admin/kiosk',{method:'POST',headers:{Authorization:'Bearer '+adminToken}});
    assert.equal(paired.status,200);
    const cookie=paired.headers.get('set-cookie');
    assert.match(cookie,/HttpOnly/i);
    assert.match(cookie,/Path=\/api\/kiosk/i);
    const key=cookie.split(';')[0];
    async function screen(endpoint,expected,data){
      const response=await fetch(root+endpoint,{method:data?'POST':'GET',headers:{Cookie:key,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
      const result=await response.json();
      assert.equal(response.status,expected,JSON.stringify(result));
      return result;
    }
    assert.equal((await screen('/kiosk/state',200)).mode,'ADMIN_PRESENTE');
    const screenLoan={borrower_id:5,asset_id:1,request_id:randomUUID()};
    const guestScreenLoan={asset_id:1,guest_name:'  Persona sin cuenta  ',request_id:randomUUID()};
    await screen('/kiosk/loans',403,screenLoan);
    await screen('/kiosk/loans',403,guestScreenLoan);
    await screen('/session',401);
    await call('/admin/workshop/mode',{mode:'AUTOSERVICIO'},200,'PATCH');
    await screen('/kiosk/loans',400,{...screenLoan,borrower_id:4});
    product.module_id=1;
    await screen('/kiosk/loans',409,screenLoan);
    product.module_id=11;
    const selected=await screen('/kiosk/loans',200,screenLoan);
    const ticket=loans.find(row=>row.id===selected.id);
    assert.equal(ticket.borrower_id,5);
    assert.equal(ticket.loaned_by,5);
    assert.ok((await screen('/kiosk/state',200)).loans.some(item=>item.id===ticket.id));
    await screen('/kiosk/loans/'+ticket.id+'/return',200,{});
    assert.equal(ticket.received_by,null);
    assert.ok(!(await screen('/kiosk/state',200)).loans.some(item=>item.id===ticket.id));
    await screen('/kiosk/loans',400,{...guestScreenLoan,guest_name:'   '});
    await screen('/kiosk/loans',400,{...guestScreenLoan,borrower_id:5});
    const guestSelected=await screen('/kiosk/loans',200,guestScreenLoan);
    const guestTicket=loans.find(row=>row.id===guestSelected.id);
    assert.equal(guestTicket.guest_name,'Persona sin cuenta');
    assert.equal(guestTicket.borrower_id,null);
    assert.equal(guestTicket.loaned_by,4);
    assert.ok(audit.at(-1).details.station_id);
    await screen('/kiosk/loans/'+guestTicket.id+'/return',200,{});
    const materialRequest={material_name:'  Candado   de 40 mm ',quantity:3,guest_name:'Persona sin cuenta',request_id:randomUUID()};
    await screen('/kiosk/unregistered-loans',400,{...materialRequest,quantity:0});
    const material=await screen('/kiosk/unregistered-loans',201,materialRequest);
    await screen('/kiosk/unregistered-loans',409,materialRequest);
    assert.equal(materials[0].product,'Candado de 40 mm');
    assert.equal(materials[0].loaned_by,4);
    assert.equal(audit.at(-1).action,'prestamo_material_sin_registro');
    const openMaterial=(await screen('/kiosk/state',200)).loans.find(row=>row.material_id===material.id);
    assert.equal(openMaterial.quantity,3);
    assert.equal(openMaterial.borrower,'Persona sin cuenta');
    await call('/unregistered-loans/'+material.id+'/return',{area:'valvulas'},409);
    await call('/unregistered-loans/'+material.id+'/return',{area:'taller'},200);
    await screen('/kiosk/unregistered-loans/'+material.id+'/return',409,{});
    assert.ok(!(await screen('/kiosk/state',200)).loans.some(row=>row.material_id===material.id));
    const reflector={material_name:'Reflector 50 W',quantity:2,request_id:randomUUID(),area:'taller',borrower_id:5};
    const adminMaterial=await call('/unregistered-loans',reflector,201);
    const guestMaterial=await call('/unregistered-loans',{material_name:'Candado 50 mm',quantity:1,area:'taller',
      guest_name:'  Persona de visita  ',request_id:randomUUID()},201);
    const listedMaterials=await call('/unregistered-loans?area=taller',undefined,200,'GET');
    assert.equal(listedMaterials.find(row=>row.id===adminMaterial.id).collaborator,worker.full_name);
    assert.equal(listedMaterials.find(row=>row.id===guestMaterial.id).collaborator,'Persona de visita');
    await screen('/kiosk/unregistered-loans/'+adminMaterial.id+'/return',200,{});
    const created=await call('/admin/products',{name:'Linterna LED',module_id:11,kind:'herramienta'},201);
    assert.match(created.barcode,/^PRD-[A-F0-9]{20}$/);
    assert.equal(createdProducts[0].sap,null);
    assert.equal(createdProducts[0].barcode,created.barcode);
    const reportEndpoint='/admin/unregistered-loans/report?area=taller';
    assert.equal((await call(reportEndpoint,undefined,200,'GET')).find(row=>row.material_name===reflector.material_name).catalog_barcode,null);
    const linked=await call('/admin/products',{name:'Reflector LED 50 W',module_id:11,kind:'herramienta',area:'taller',material_source:reflector.material_name},201);
    assert.equal((await call(reportEndpoint,undefined,200,'GET')).find(row=>row.material_name===reflector.material_name).catalog_barcode,linked.barcode);
    await call('/admin/workshop/mode',{mode:'ADMIN_PRESENTE'},200,'PATCH');
    await screen('/kiosk/unregistered-loans',403,{...materialRequest,request_id:randomUUID()});
    token=workerToken;
    await call(reportEndpoint,undefined,403,'GET');
    await call('/loans',{...selfLoan,request_id:randomUUID()},403);
    worker.active=0;
    await call('/loans',{...selfLoan,request_id:randomUUID()},401);
    assert.equal(audit.at(-1).action,'cierre_sesion');
  } finally {
    server.close();
    await once(server,'close');
  }
});
