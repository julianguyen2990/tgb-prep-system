const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, '../db.json');
const REPORT_PATH = 'D:\\AMZ VEEFOOD APP\\TGB\\All+Listings+Report_07-07-2026.txt';

if (!fs.existsSync(DB_PATH)) {
  console.error(`❌ DB file not found at ${DB_PATH}`);
  process.exit(1);
}

if (!fs.existsSync(REPORT_PATH)) {
  console.error(`❌ Listing report not found at ${REPORT_PATH}`);
  process.exit(1);
}

// 1. Read db.json
const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
console.log(`Original ASIN list count: ${db.asinList.length}`);
console.log(`Original Stock count: ${db.stock.length}`);

// 2. Read and parse report
const reportContent = fs.readFileSync(REPORT_PATH, 'utf8');
const lines = reportContent.split(/\r?\n/);
if (lines.length < 2) {
  console.error('❌ Report file is empty or invalid.');
  process.exit(1);
}

const headers = lines[0].split('\t').map(h => h.trim());
const nameIdx = headers.indexOf('item-name');
const skuIdx = headers.indexOf('seller-sku');
const asin1Idx = headers.indexOf('asin1');
const prodIdIdx = headers.indexOf('product-id');
const statusIdx = headers.indexOf('status');

console.log('Headers mapping:', { nameIdx, skuIdx, asin1Idx, prodIdIdx, statusIdx });

const newAsinList = [];
const seenKeys = new Set();

for (let i = 1; i < lines.length; i++) {
  const line = lines[i];
  if (!line.trim()) continue;
  
  const cols = line.split('\t');
  const description = cols[nameIdx] ? cols[nameIdx].trim() : '';
  const sku = cols[skuIdx] ? cols[skuIdx].trim() : '';
  const status = cols[statusIdx] ? cols[statusIdx].trim() : '';
  
  let asin = cols[asin1Idx] ? cols[asin1Idx].trim().toUpperCase() : '';
  if (!asin || !asin.startsWith('B0')) {
    asin = cols[prodIdIdx] ? cols[prodIdIdx].trim().toUpperCase() : '';
  }
  
  if (asin && sku && asin.startsWith('B0')) {
    const key = `${asin}::${sku}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      newAsinList.push({ asin, sku, description });
    }
  }
}

console.log(`Parsed ${newAsinList.length} unique ASIN-SKU mappings from report.`);

// 3. Overwrite db.asinList
db.asinList = newAsinList;

// 4. Recalculate stock dynamically
// Helper to format date
function getFormattedDate(date = new Date()) {
  const d = new Date(date);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}

// Helpers
function lookupDescription(asin, asinList) {
  const cleanAsin = String(asin || '').toUpperCase().trim();
  const found = asinList.find(item => item.asin.toUpperCase().trim() === cleanAsin);
  return found ? found.description : "Sản phẩm mới (Chưa có mô tả)";
}

function lookupSku(asin, asinList) {
  const cleanAsin = String(asin || '').toUpperCase().trim();
  const found = asinList.find(item => item.asin.toUpperCase().trim() === cleanAsin);
  return found ? (found.sku || "") : "";
}

const asins = new Set();
(db.asinList || []).forEach(item => asins.add(item.asin.toUpperCase().trim()));
(db.purchasingSheet || []).forEach(item => asins.add(item.asin.toUpperCase().trim()));
(db.fbm || []).forEach(item => asins.add(item.asin.toUpperCase().trim()));
(db.fba || []).forEach(shipment => {
  if (Array.isArray(shipment.items)) {
    shipment.items.forEach(i => { if (i.asin) asins.add(i.asin.toUpperCase().trim()); });
  }
  if (shipment.asin) asins.add(shipment.asin.toUpperCase().trim());
});

db.stock = Array.from(asins).map(asin => {
  const existing = db.stock ? db.stock.find(s => s.asin.toUpperCase().trim() === asin) : null;
  const description = lookupDescription(asin, db.asinList);
  
  // Inbound
  let inboundQty = 0;
  (db.purchasingSheet || []).forEach(po => {
    if (po.asin.toUpperCase().trim() === asin && po.status === "Đã nhập kho") {
      inboundQty += Number(po.qtyReceived || 0);
    }
  });

  // Outbound FBM
  let outboundQty = 0;
  (db.fbm || []).forEach(f => {
    if (f.asin.toUpperCase().trim() === asin) {
      outboundQty += Number(f.qty || 0);
    }
  });

  // Outbound FBA
  (db.fba || []).forEach(shipment => {
    if (Array.isArray(shipment.items)) {
      shipment.items.forEach(i => {
        if (i.asin && i.asin.toUpperCase().trim() === asin) {
          outboundQty += Number(i.totalQty || 0);
        }
      });
    } else if (shipment.asin && shipment.asin.toUpperCase().trim() === asin) {
      outboundQty += Number(shipment.qty || 0);
    }
  });

  const sku = lookupSku(asin, db.asinList);
  return {
    date: existing ? existing.date : getFormattedDate(),
    asin,
    sku,
    description,
    inboundQty,
    outboundQty,
    lastUpdated: getFormattedDate()
  };
});

// 5. Save back to db.json
fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
console.log(`✅ Successfully imported! New ASIN list size: ${db.asinList.length}, New Stock size: ${db.stock.length}`);
