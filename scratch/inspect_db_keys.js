const fs = require('fs');
const path = require('path');
const dbPath = path.join(__dirname, '..', 'db.json');

try {
  const data = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  console.log('Keys in db.json:', Object.keys(data));
  console.log('asinList length:', data.asinList ? data.asinList.length : 0);
  console.log('stock length:', data.stock ? data.stock.length : 0);
  console.log('purchasingSheet length:', data.purchasingSheet ? data.purchasingSheet.length : 0);
  console.log('fbm length:', data.fbm ? data.fbm.length : 0);
  console.log('fba length:', data.fba ? data.fba.length : 0);
  console.log('ra length:', data.ra ? data.ra.length : 0);
  if (data.ra && data.ra.length > 0) {
    console.log('First 3 RA items:', JSON.stringify(data.ra.slice(0, 3), null, 2));
  }
} catch (err) {
  console.error(err);
}
