const fetch = require('node-fetch');

const payload = {
  date: "18/07/2026",
  buyer: "Sơn",
  store: "TARGET",
  storeAddress: "North Dallas",
  asin: "B07B1H6P6J",
  productId: "016",
  pack: "Pack 12",
  qtyNeeded: 100,
  qtyBought: 80,
  costUnit: 4.5,
  note: "Test purchase of Tamanoi Sushi No Ko",
  status: "Đã về prep"
};

async function test() {
  try {
    const res = await fetch('http://localhost:3000/api/ra/RA-1001', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    
    console.log('Response status:', res.status);
    const result = await res.json();
    console.log('Response body:', JSON.stringify(result, null, 2));
  } catch (err) {
    console.error('Error:', err);
  }
}

test();
