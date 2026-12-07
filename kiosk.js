const jwt = require('jsonwebtoken');
const { randomUUID } = require('node:crypto');
const { invalid, listAreaProducts, TALLER_ID } = require('./inventory-area');
const { getMode } = require('./workshop-control');
const { listToolAssets } = require('./tool-inventory');
const { loanBlockReason } = require('./public/tool-availability');
const { listUnregisteredLoans } = require('./unregistered-loans');

const COOKIE = 'inventario_pantalla';
const lifetime = 30 * 24 * 60 * 60 * 1000;
const audience = 'inventario-solo-pantalla';

function pairKiosk(res, adminId) {
  const pass = jwt.sign({ adminId }, process.env.JWT_SECRET, { algorithm:'HS256', audience, jwtid:randomUUID(), expiresIn:'30d' });
  res.cookie(COOKIE, pass, { httpOnly:true, sameSite:'strict', secure:process.env.NODE_ENV==='production', path:'/api/kiosk', maxAge:lifetime });
}

async function kioskOperator(pool, req) {
  const cookie=(req.headers.cookie||'').split(';').map(value=>value.trim()).find(value=>value.startsWith(COOKIE+'='));
  let claims;
  try {
    if(cookie)claims=jwt.verify(cookie.slice(COOKIE.length+1),process.env.JWT_SECRET,{algorithms:['HS256'],audience});
  } catch {
    throw invalid('Activa Solo pantalla desde una cuenta de administrador.',401);
  }
  if(!Number.isSafeInteger(claims?.adminId)||claims.adminId<1||typeof claims.jti!=='string')throw invalid('Activa Solo pantalla desde una cuenta de administrador.',401);
  const [[admin]]=await pool.query("SELECT id FROM users WHERE id=? AND role='administrador' AND active=1",[claims.adminId]);
  if(!admin)throw invalid('Activa Solo pantalla desde una cuenta de administrador.',401);
  return { id:claims.jti, adminId:admin.id };
}

async function kioskState(pool) {
  const [control,[loans],materials]=await Promise.all([
    getMode(pool),
    pool.query(`SELECT l.id,t.id asset_id,t.asset_barcode barcode,p.name,m.name module,l.loaned_at,
      COALESCE(l.guest_name,u.full_name) borrower
      FROM loans l JOIN tool_assets t ON t.id=l.asset_id JOIN products p ON p.id=t.product_id
      LEFT JOIN users u ON u.id=l.borrower_id
      JOIN modules m ON m.id=p.module_id WHERE l.returned_at IS NULL ORDER BY l.loaned_at DESC,l.id DESC`),
    listUnregisteredLoans(pool,{area:'taller',open:true})
  ]);
  const pendingMaterials=materials.map(row=>({id:`material-${row.id}`,material_id:row.id,name:row.product,quantity:row.quantity,
    module:'Material sin registrar',loaned_at:row.loaned_at,borrower:row.collaborator}));
  return {mode:control.mode,loans:[...loans,...pendingMaterials].sort((a,b)=>new Date(b.loaned_at)-new Date(a.loaned_at))};
}

async function kioskCatalog(pool) {
  const [valves,workshop,workshopTools,[workers]]=await Promise.all([
    listAreaProducts(pool,'valvulas'),listAreaProducts(pool,'taller'),listToolAssets(pool,'taller'),
    pool.query("SELECT id,full_name name FROM users WHERE active=1 AND role IN ('colaborador','encargado') ORDER BY name,id")
  ]);
  const products=[...valves,...workshop].map(p=>({name:p.name,barcode:p.barcode,module:p.module,location:p.location,stock:p.stock_units,provisional:Boolean(p.provisional_stock),availability:p.availability}));
  const tools=workshopTools.filter(asset=>asset.module_id===TALLER_ID&&!loanBlockReason(asset)&&!asset.loaned_at&&
    asset.stock_units&&(asset.last_counted_at||asset.provisional_stock))
    .map(asset=>({id:asset.id,name:asset.name,barcode:asset.asset_barcode,product_barcode:asset.product_barcode,module:asset.module,location:asset.location}));
  return {products,tools,workers};
}

module.exports={pairKiosk,kioskOperator,kioskState,kioskCatalog};
