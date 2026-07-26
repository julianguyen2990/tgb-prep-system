/**
 * Migration Script: Add Multi-Warehouse Support to db.json
 * Run ONCE: node migrate-multiwarehouse.js
 * 
 * This will:
 * 1. Add warehouses config
 * 2. Add users with role-based access
 * 3. Add warehouseId to all existing records (default: TX)
 * 4. Preserve all existing data
 */

const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, 'db.json');
const BACKUP_PATH = path.join(__dirname, `db.backup.before-migration.${Date.now()}.json`);

console.log('🔄 TGB Prep — Multi-Warehouse Migration Script');
console.log('================================================');

// Read existing db
const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));

// Step 1: Backup
fs.writeFileSync(BACKUP_PATH, JSON.stringify(db, null, 2));
console.log(`✅ Backup saved: ${BACKUP_PATH}`);

// Step 2: Add warehouses if not exists
if (!db.warehouses) {
  db.warehouses = [
    { id: 'TX', name: 'Texas Prep', location: 'Dallas, TX', color: '#f59e0b', active: true },
    { id: 'WA', name: 'Washington Prep', location: 'Seattle, WA', color: '#3b82f6', active: true },
    { id: 'GA', name: 'Georgia Prep', location: 'Atlanta, GA', color: '#10b981', active: true }
  ];
  console.log('✅ Added 3 warehouses: TX, WA, GA');
} else {
  console.log('⏭️  Warehouses already exist, skipping.');
}

// Step 3: Add users if not exists
if (!db.users) {
  const bcrypt = (pass) => pass; // plain text for now, can hash later
  db.users = [
    {
      id: 'admin-001',
      username: 'admin',
      password: 'tgb@admin2024',
      role: 'admin',
      warehouseId: null,
      displayName: 'Boss / Admin',
      active: true,
      createdAt: new Date().toISOString()
    },
    {
      id: 'tx-001',
      username: 'texas',
      password: 'tx@prep2024',
      role: 'warehouse',
      warehouseId: 'TX',
      displayName: 'TX Manager',
      active: true,
      createdAt: new Date().toISOString()
    },
    {
      id: 'wa-001',
      username: 'washington',
      password: 'wa@prep2024',
      role: 'warehouse',
      warehouseId: 'WA',
      displayName: 'WA Manager',
      active: true,
      createdAt: new Date().toISOString()
    },
    {
      id: 'ga-001',
      username: 'georgia',
      password: 'ga@prep2024',
      role: 'warehouse',
      warehouseId: 'GA',
      displayName: 'GA Manager',
      active: true,
      createdAt: new Date().toISOString()
    }
  ];
  console.log('✅ Added 4 users: admin, texas, washington, georgia');
} else {
  console.log('⏭️  Users already exist, skipping.');
}

// Step 4: Add warehouseId to stock records (default TX)
let stockMigrated = 0;
db.stock = db.stock.map(item => {
  if (!item.warehouseId) {
    stockMigrated++;
    return { ...item, warehouseId: 'TX' };
  }
  return item;
});
console.log(`✅ Migrated ${stockMigrated} stock records → TX`);

// Step 5: Add warehouseId to purchasingSheet
let poMigrated = 0;
db.purchasingSheet = db.purchasingSheet.map(item => {
  if (!item.warehouseId) {
    poMigrated++;
    return { ...item, warehouseId: 'TX' };
  }
  return item;
});
console.log(`✅ Migrated ${poMigrated} purchase orders → TX`);

// Step 6: Add warehouseId to FBM
let fbmMigrated = 0;
db.fbm = db.fbm.map(item => {
  if (!item.warehouseId) {
    fbmMigrated++;
    return { ...item, warehouseId: 'TX' };
  }
  return item;
});
console.log(`✅ Migrated ${fbmMigrated} FBM orders → TX`);

// Step 7: Add warehouseId to FBA
let fbaMigrated = 0;
db.fba = db.fba.map(item => {
  if (!item.warehouseId) {
    fbaMigrated++;
    return { ...item, warehouseId: 'TX' };
  }
  return item;
});
console.log(`✅ Migrated ${fbaMigrated} FBA shipments → TX`);

// Step 8: Add warehouseId to RA
let raMigrated = 0;
if (db.ra) {
  db.ra = db.ra.map(item => {
    if (!item.warehouseId) {
      raMigrated++;
      return { ...item, warehouseId: 'TX' };
    }
    return item;
  });
}
console.log(`✅ Migrated ${raMigrated} RA purchases → TX`);

// Step 9: Add warehouseId to asinList (shared catalog — no warehouseId needed)
// asinList is a SHARED product catalog, all warehouses use it.
console.log(`ℹ️  Product catalog (${db.asinList.length} items) is shared — no migration needed.`);

// Write updated db
fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
console.log('');
console.log('🎉 Migration complete!');
console.log('================================================');
console.log('Default credentials:');
console.log('  Admin:       admin / tgb@admin2024');
console.log('  TX Manager:  texas / tx@prep2024');
console.log('  WA Manager:  washington / wa@prep2024');
console.log('  GA Manager:  georgia / ga@prep2024');
console.log('');
console.log('⚠️  Please change passwords after first login!');
