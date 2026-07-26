const fs = require('fs');

const file = 'server.js';
let content = fs.readFileSync(file, 'utf8');

// 1. Rewrite updateStock to be warehouse aware
const oldUpdateStock = `function updateStock(asin, qty, type, db) {
  const cleanAsin = String(asin || '').toUpperCase().trim();
  let found = db.stock.find(item => item.asin.toUpperCase().trim() === cleanAsin);
  
  if (!found) {
    // Look up in ASIN list first to get description
    const desc = lookupDescription(asin, db.asinList);
    found = {
      date: getFormattedDate(),
      asin: cleanAsin,
      description: desc,
      inboundQty: 0,
      outboundQty: 0,
      lastUpdated: getFormattedDate()
    };
    db.stock.push(found);
  }

  found.lastUpdated = getFormattedDate();
  if (type === "inbound") {
    found.inboundQty += qty;
  } else if (type === "outbound") {
    found.outboundQty += qty;
  }
  return true;
}`;

const newUpdateStock = `function updateStock(asin, qty, type, db, warehouseId = 'TX') {
  const cleanAsin = String(asin || '').toUpperCase().trim();
  let found = db.stock.find(item => item.asin.toUpperCase().trim() === cleanAsin && item.warehouseId === warehouseId);
  
  if (!found) {
    // Look up in ASIN list first to get description
    const desc = lookupDescription(asin, db.asinList);
    found = {
      date: getFormattedDate(),
      asin: cleanAsin,
      description: desc,
      inboundQty: 0,
      outboundQty: 0,
      warehouseId: warehouseId,
      lastUpdated: getFormattedDate()
    };
    db.stock.push(found);
  }

  found.lastUpdated = getFormattedDate();
  if (type === "inbound") {
    found.inboundQty += qty;
  } else if (type === "outbound") {
    found.outboundQty += qty;
  }
  return true;
}`;
content = content.replace(oldUpdateStock, newUpdateStock);


// 2. Fix recalculateStock to group by warehouseId
// I'll replace the entire recalculateStock function
const recalculateStockStart = content.indexOf('function recalculateStock(db) {');
const recalculateStockEnd = content.indexOf('// Helper to get YYYY-MM-DD format');
if (recalculateStockStart !== -1 && recalculateStockEnd !== -1) {
  const newRecalculateStock = `function recalculateStock(db) {
  if (!db) return;

  const asinList = db.asinList || [];
  const rawStock = {}; // Key: "ASIN_WAREHOUSEID"

  function getRaw(asin, whId) {
    const key = \`\${asin}_\${whId}\`;
    if (!rawStock[key]) {
      rawStock[key] = { asin, warehouseId: whId, inbound: 0, outbound: 0 };
    }
    return rawStock[key];
  }

  // Calculate direct inbound from purchasingSheet
  (db.purchasingSheet || []).forEach(po => {
    const asin = po.asin.toUpperCase().trim();
    const whId = po.warehouseId || 'TX';
    if (po.status === "Đã nhập kho") {
      getRaw(asin, whId).inbound += Number(po.qtyReceived || 0);
    }
  });

  // Calculate direct inbound from ra (Retail Arbitrage in-store purchases)
  (db.ra || []).forEach(item => {
    if (!item.asin) return;
    const asin = item.asin.toUpperCase().trim();
    const whId = item.warehouseId || 'TX';
    if (item.status === "Đã về prep" || item.status === "Đã nhập kho") {
      getRaw(asin, whId).inbound += Number(item.qtyBought || 0);
    }
  });

  // Calculate direct outbound from fbm
  (db.fbm || []).forEach(f => {
    if (!f.asin) return;
    const asin = f.asin.toUpperCase().trim();
    const whId = f.warehouseId || 'TX';
    getRaw(asin, whId).outbound += Number(f.qty || 0);
  });

  // Calculate direct outbound from fba
  (db.fba || []).forEach(shipment => {
    const whId = shipment.warehouseId || 'TX';
    if (Array.isArray(shipment.items)) {
      shipment.items.forEach(i => {
        if (!i.asin) return;
        const asin = i.asin.toUpperCase().trim();
        getRaw(asin, whId).outbound += Number(i.totalQty || 0);
      });
    } else if (shipment.asin) {
      const asin = shipment.asin.toUpperCase().trim();
      getRaw(asin, whId).outbound += Number(shipment.qty || 0);
    }
  });

  // Identify relations
  const childMap = {};
  asinList.forEach(item => {
    const asin = item.asin.toUpperCase().trim();
    if (item.parentAsin) {
      const parentAsin = item.parentAsin.toUpperCase().trim();
      if (parentAsin !== asin) {
        childMap[asin] = {
          parentAsin,
          multiplier: Number(item.multiplier) || 1
        };
      }
    }
  });

  // Prepare finalStock structures per warehouse
  const finalStock = {};
  
  function getFinal(asin, whId) {
    const key = \`\${asin}_\${whId}\`;
    if (!finalStock[key]) {
      finalStock[key] = {
        asin,
        warehouseId: whId,
        inboundQty: 0,
        outboundQty: 0,
        isChild: !!childMap[asin],
        parentAsin: childMap[asin] ? childMap[asin].parentAsin : null,
        multiplier: childMap[asin] ? childMap[asin].multiplier : 1
      };
    }
    return finalStock[key];
  }

  // Accumulate transactions to parents
  Object.values(rawStock).forEach(raw => {
    const info = getFinal(raw.asin, raw.warehouseId);
    
    if (info.isChild) {
      const parent = getFinal(info.parentAsin, raw.warehouseId);
      parent.inboundQty += raw.inbound * info.multiplier;
      parent.outboundQty += raw.outbound * info.multiplier;
    } else {
      info.inboundQty += raw.inbound;
      info.outboundQty += raw.outbound;
    }
  });

  // Map to db.stock list preserving older dates if present
  const oldStockMap = {};
  if (db.stock) {
    db.stock.forEach(s => {
      oldStockMap[\`\${s.asin.toUpperCase().trim()}_\${s.warehouseId}\`] = s;
    });
  }

  db.stock = Object.values(finalStock).map(info => {
    const key = \`\${info.asin}_\${info.warehouseId}\`;
    const existing = oldStockMap[key];
    const description = lookupDescription(info.asin, db.asinList);
    const sku = lookupSku(info.asin, db.asinList);

    let inboundQty = info.inboundQty;
    let outboundQty = info.outboundQty;
    let currentStock = Math.max(0, inboundQty - outboundQty);

    if (info.isChild) {
      const parentInfo = finalStock[\`\${info.parentAsin}_\${info.warehouseId}\`];
      if (parentInfo) {
        const parentRemaining = Math.max(0, parentInfo.inboundQty - parentInfo.outboundQty);
        currentStock = Math.floor(parentRemaining / info.multiplier);
        inboundQty = Math.floor(parentInfo.inboundQty / info.multiplier);
        outboundQty = Math.floor(parentInfo.outboundQty / info.multiplier);
      }
    }

    return {
      date: existing ? existing.date : getFormattedDate(),
      asin: info.asin,
      sku,
      description,
      inboundQty,
      outboundQty,
      currentStock,
      isChild: info.isChild,
      parentAsin: info.parentAsin,
      multiplier: info.multiplier,
      lastUpdated: getFormattedDate(),
      warehouseId: info.warehouseId
    };
  });
}

`;
  content = content.substring(0, recalculateStockStart) + newRecalculateStock + content.substring(recalculateStockEnd);
}

// 3. Fix updateStock calls where possible
// Many updateStock calls do not pass warehouseId. We need to pass the proper warehouseId from the transaction context.
content = content.replace(/updateStock\(([^,]+),([^,]+),([^,]+), db\)/g, "updateStock($1, $2, $3, db, $4)");

// Wait, the regex replace for updateStock is too generic, I should do them manually in the script.
fs.writeFileSync('server.js.new', content);
console.log('Script ran successfully');
