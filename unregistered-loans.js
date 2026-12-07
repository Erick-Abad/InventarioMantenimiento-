const { optionalText } = require('./catalog-admin');
const { invalid } = require('./inventory-area');
const { audit } = require('./workshop-control');

function materialDetails(input) {
  const name=optionalText(input.material_name,255,'Nombre del material')?.replace(/\s+/gu,' ');
  const quantity=input.quantity;
  if(!name||!Number.isSafeInteger(quantity)||quantity<1||quantity>9999)throw invalid('Escribe el nombre del material y una cantidad de 1 a 9999.');
  return {name,quantity,notes:optionalText(input.notes,255,'Observaciones')};
}

async function listUnregisteredLoans(db, {area,borrower,open=false}={}) {
  const filters=[], params=[];
  if(area){filters.push('l.area=?');params.push(area);}
  if(borrower){filters.push('l.borrower_id=?');params.push(borrower);}
  if(open)filters.push('l.returned_at IS NULL');
  const [rows]=await db.query(`SELECT l.id,l.material_name product,l.quantity,l.borrower_id,l.loaned_at,l.due_at,l.returned_at,
    l.return_condition,COALESCE(l.guest_name,u.full_name) collaborator,
    IF(l.returned_at IS NULL,'prestada','devuelta') asset_status
    FROM unregistered_loans l LEFT JOIN users u ON u.id=l.borrower_id
    ${filters.length?'WHERE '+filters.join(' AND '):''} ORDER BY l.returned_at IS NULL DESC,l.id DESC`,params);
  return rows.map(row=>({...row,unregistered:true}));
}

async function saveMaterialLoan(db, {area,material,identity,due,requestId,station}) {
  const {issuer,borrower,guestName}=identity;
  const {name,quantity,notes}=material;
  let result;
  try{
    [result]=await db.query(`INSERT INTO unregistered_loans(area,material_name,quantity,borrower_id,guest_name,loaned_by,due_at,notes,request_id)
      VALUES(?,?,?,?,?,?,?,?,?)`,[area,name,quantity,borrower,guestName,issuer,due,notes,requestId]);
  }catch(error){
    if(error.code==='ER_DUP_ENTRY')throw invalid('Este préstamo ya fue registrado. Actualiza la lista.',409);
    throw error;
  }
  await audit(db,issuer,'prestamo_material_sin_registro','unregistered_loans',result.insertId,
    {area,name,quantity,borrower,guest_name:guestName,due,notes,station_id:station});
  return result.insertId;
}

async function receiveMaterialLoan(db, {id,area,user,station,condition}) {
  const [[loan]]=await db.query('SELECT id,borrower_id,returned_at FROM unregistered_loans WHERE id=? AND area=? FOR UPDATE',[id,area]);
  if(!loan||loan.returned_at)throw invalid('Préstamo inexistente o ya devuelto.',409);
  if(!station&&user.role!=='administrador'&&Number(loan.borrower_id)!==Number(user.id))throw invalid('Solo el prestatario o el administrador puede devolver este material.',403);
  const receiver=station?null:user.id;
  await db.query('UPDATE unregistered_loans SET returned_at=NOW(),received_by=?,return_condition=? WHERE id=?',[receiver,condition,id]);
  await audit(db,receiver,'devolucion_material_sin_registro','unregistered_loans',id,{area,condition,station_id:station});
}

async function materialReport(db, area) {
  const [rows]=await db.query(`SELECT summary.*,p.barcode catalog_barcode FROM (
    SELECT MIN(material_name) material_name,COUNT(*) times,SUM(quantity) units,
      SUM(CASE WHEN returned_at IS NULL THEN quantity ELSE 0 END) open_units,MAX(loaned_at) latest
    FROM unregistered_loans WHERE area=? GROUP BY material_name
    ) summary LEFT JOIN unregistered_material_catalog c ON c.area=? AND c.material_name=summary.material_name
    LEFT JOIN products p ON p.id=c.product_id ORDER BY catalog_barcode IS NOT NULL,times DESC,units DESC,material_name`,[area,area]);
  return rows;
}

async function linkMaterialToProduct(db, {area,name,productId}) {
  const [[material]]=await db.query('SELECT id FROM unregistered_loans WHERE area=? AND material_name=? LIMIT 1',[area,name]);
  if(!material)throw invalid('El material no está en el reporte de esta área.',404);
  try{
    await db.query('INSERT INTO unregistered_material_catalog(area,material_name,product_id) VALUES(?,?,?)',[area,name,productId]);
  }catch(error){
    if(error.code==='ER_DUP_ENTRY')throw invalid('Este material ya fue incorporado al catálogo desde el reporte.',409);
    throw error;
  }
}

module.exports={materialDetails,listUnregisteredLoans,saveMaterialLoan,receiveMaterialLoan,materialReport,linkMaterialToProduct};
