const fs = require('fs');
const path = require('path');
const dbPath = path.join(__dirname, '..', 'db.json');

try {
  const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  const stockItem = db.stock.find(s => s.asin === 'B07B1H6P6J');
  console.log('Stock of B07B1H6P6J:', JSON.stringify(stockItem, null, 2));
} catch (err) {
  console.error(err);
}
