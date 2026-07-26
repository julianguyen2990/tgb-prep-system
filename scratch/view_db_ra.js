const fs = require('fs');
const path = require('path');
const dbPath = path.join(__dirname, '..', 'db.json');

try {
  const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  console.log('Total RA records in db.json:', db.ra ? db.ra.length : 'undefined');
  if (db.ra && db.ra.length > 0) {
    console.log('First 5 RA records:', JSON.stringify(db.ra.slice(0, 5), null, 2));
  }
} catch (err) {
  console.error(err);
}
