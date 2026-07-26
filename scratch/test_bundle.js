const db = {
  asinList: [
    { asin: "CRAYON-24", sku: "CRAYON-24", description: "Crayon 24 pack physical" },
    { asin: "ASIN-A", sku: "ASIN-A", description: "Crayon 24 pack of 10", parentAsin: "CRAYON-24", multiplier: 10 },
    { asin: "ASIN-B", sku: "ASIN-B", description: "Crayon 24 pack of 20", parentAsin: "CRAYON-24", multiplier: 20 }
  ],
  purchasingSheet: [],
  ra: [
    { asin: "CRAYON-24", quantity: 1000, warehouseId: "TX" }
  ],
  fbm: [
    { asin: "ASIN-A", quantity: 1, warehouseId: "TX" },
    { asin: "ASIN-B", quantity: 2, warehouseId: "TX" }
  ],
  fba: []
};

// Copying recalculateStock logic simplified:
const rawStock = {};
function addRaw(asin, whId, inb, outb) {
  const key = `${asin}_${whId}`;
  if (!rawStock[key]) rawStock[key] = { asin, warehouseId: whId, inbound: 0, outbound: 0 };
  rawStock[key].inbound += inb;
  rawStock[key].outbound += outb;
}

db.ra.forEach(r => addRaw(r.asin, r.warehouseId, Number(r.quantity), 0));
db.fbm.forEach(r => addRaw(r.asin, r.warehouseId, 0, Number(r.quantity)));

const childMap = {};
db.asinList.forEach(item => {
  if (item.parentAsin) {
    childMap[item.asin] = { parentAsin: item.parentAsin, multiplier: Number(item.multiplier) || 1 };
  }
});

const finalStock = {};
function getFinal(asin, whId) {
  const key = `${asin}_${whId}`;
  if (!finalStock[key]) {
    finalStock[key] = {
      asin, warehouseId: whId, inboundQty: 0, outboundQty: 0,
      isChild: !!childMap[asin],
      parentAsin: childMap[asin] ? childMap[asin].parentAsin : null,
      multiplier: childMap[asin] ? childMap[asin].multiplier : 1
    };
  }
  return finalStock[key];
}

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

const stock = Object.values(finalStock).map(info => {
  let inb = info.inboundQty;
  let outb = info.outboundQty;
  let currentStock = Math.max(0, inb - outb);

  if (info.isChild) {
    const parentInfo = finalStock[`${info.parentAsin}_${info.warehouseId}`];
    if (parentInfo) {
      const parentRemaining = Math.max(0, parentInfo.inboundQty - parentInfo.outboundQty);
      currentStock = Math.floor(parentRemaining / info.multiplier);
      inb = Math.floor(parentInfo.inboundQty / info.multiplier);
      outb = Math.floor(parentInfo.outboundQty / info.multiplier);
    }
  }
  return { asin: info.asin, inb, outb, currentStock, isChild: info.isChild, parent: info.parentAsin };
});

console.log(JSON.stringify(stock, null, 2));
