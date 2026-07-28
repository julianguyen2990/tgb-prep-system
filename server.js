const express = require('express');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const multer = require('multer');
const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
const sharp = require('sharp');
const crypto = require('crypto');
const { GoogleGenerativeAI } = require('@google/generative-ai');

let genAI = null;
if (config.GEMINI_API_KEY && config.GEMINI_API_KEY !== 'DIEN_GEMINI_API_KEY_VAO_DAY' && config.GEMINI_API_KEY.trim() !== '') {
  genAI = new GoogleGenerativeAI(config.GEMINI_API_KEY);
}

const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, 'db.json');
const CSV_PATH = 'd:\\AMZ VEEFOOD APP\\TGB\\All+Listings+Report_07-07-2026.txt';
const UPLOADS_DIR = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// =============================================
// AUTH SYSTEM — In-memory session tokens
// =============================================
const activeSessions = new Map(); // token -> { userId, username, role, warehouseId, displayName, createdAt }

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

function createSession(user) {
  const token = generateToken();
  const session = {
    userId: user.id,
    username: user.username,
    role: user.role,
    warehouseId: user.warehouseId,
    displayName: user.displayName,
    createdAt: Date.now()
  };
  activeSessions.set(token, session);
  // Expire sessions after 24 hours
  setTimeout(() => activeSessions.delete(token), 24 * 60 * 60 * 1000);
  return token;
}

function getSessionFromRequest(req) {
  const authHeader = req.headers['authorization'];
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7);
  return activeSessions.get(token) || null;
}

// Middleware: require valid auth token
function requireAuth(req, res, next) {
  const session = getSessionFromRequest(req);
  if (!session) {
    return res.status(401).json({ error: 'Chưa đăng nhập. Vui lòng đăng nhập lại.', code: 'UNAUTHORIZED' });
  }
  req.session = session;
  next();
}

// Middleware: require admin role
function requireAdmin(req, res, next) {
  const session = getSessionFromRequest(req);
  if (!session) return res.status(401).json({ error: 'Chưa đăng nhập.', code: 'UNAUTHORIZED' });
  if (session.role !== 'admin') return res.status(403).json({ error: 'Không có quyền truy cập.', code: 'FORBIDDEN' });
  req.session = session;
  next();
}

// Helper: get effective warehouseId filter for a session
// Admin can pass ?warehouse=TX to filter. Managers are always locked to their warehouseId.
function getWarehouseFilter(req) {
  const session = req.session;
  if (!session) return null;
  if (session.role === 'admin') {
    return req.query.warehouse || null; // null = all warehouses
  }
  return session.warehouseId; // locked to their warehouse
}

// Multer storage: save original file to uploads/
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `label-orig-${Date.now()}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.png', '.jpg', '.jpeg', '.webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error('Chỉ chấp nhận file PDF, PNG, JPG, WEBP'));
  }
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// =============================================
// AUTH ROUTES
// =============================================

// POST /api/auth/login
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Vui lòng nhập tên đăng nhập và mật khẩu.' });
  }
  const db = readDb();
  const users = db.users || [];
  const user = users.find(u => u.username === username.trim() && u.password === password && u.active !== false);
  if (!user) {
    return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
  }
  const token = createSession(user);
  const wh = (db.warehouses || []).find(w => w.id === user.warehouseId);
  res.json({
    success: true,
    token,
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      warehouseId: user.warehouseId,
      displayName: user.displayName,
      warehouseName: wh ? wh.name : (user.role === 'admin' ? 'All Warehouses' : null),
      warehouseColor: wh ? wh.color : '#6366f1'
    }
  });
});

// GET /api/auth/me
app.get('/api/auth/me', requireAuth, (req, res) => {
  const db = readDb();
  const wh = (db.warehouses || []).find(w => w.id === req.session.warehouseId);
  res.json({
    ...req.session,
    warehouseName: wh ? wh.name : (req.session.role === 'admin' ? 'All Warehouses' : null),
    warehouseColor: wh ? wh.color : '#6366f1'
  });
});

// POST /api/auth/logout
app.post('/api/auth/logout', (req, res) => {
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7);
    activeSessions.delete(token);
  }
  res.json({ success: true });
});

// GET /api/warehouses (public — used in login page too)
app.get('/api/warehouses', (req, res) => {
  const db = readDb();
  res.json(db.warehouses || []);
});

// GET /api/auth/users — admin only: list/manage users
app.get('/api/auth/users', requireAdmin, (req, res) => {
  const db = readDb();
  const users = (db.users || []).map(u => ({ ...u, password: undefined })); // never expose passwords
  res.json(users);
});

// POST /api/auth/users — admin only: create user
app.post('/api/auth/users', requireAdmin, (req, res) => {
  const { username, password, role, warehouseId, displayName } = req.body;
  if (!username || !password || !role) return res.status(400).json({ error: 'Thiếu thông tin bắt buộc.' });
  const db = readDb();
  if (!db.users) db.users = [];
  if (db.users.find(u => u.username === username)) return res.status(409).json({ error: 'Tên đăng nhập đã tồn tại.' });
  const newUser = {
    id: `user-${Date.now()}`,
    username: username.trim(),
    password,
    role,
    warehouseId: warehouseId || null,
    displayName: displayName || username,
    active: true,
    createdAt: new Date().toISOString()
  };
  db.users.push(newUser);
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
  res.json({ success: true, user: { ...newUser, password: undefined } });
});

// PUT /api/auth/users/:id — admin only: update user (e.g. change password, deactivate)
app.put('/api/auth/users/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const { password, displayName, active, warehouseId } = req.body;
  const db = readDb();
  if (!db.users) return res.status(404).json({ error: 'Không tìm thấy người dùng.' });
  const user = db.users.find(u => u.id === id);
  if (!user) return res.status(404).json({ error: 'Không tìm thấy người dùng.' });
  if (password) user.password = password;
  if (displayName) user.displayName = displayName;
  if (active !== undefined) user.active = active;
  if (warehouseId !== undefined) user.warehouseId = warehouseId;
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
  res.json({ success: true });
});

// DELETE /api/auth/users/:id — admin only
app.delete('/api/auth/users/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const db = readDb();
  if (!db.users) return res.status(404).json({ error: 'Không tìm thấy người dùng.' });
  const idx = db.users.findIndex(u => u.id === id);
  if (idx === -1) return res.status(404).json({ error: 'Không tìm thấy người dùng.' });
  db.users.splice(idx, 1);
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
  res.json({ success: true });
});

// GET /api/reports/overview — Admin: cross-warehouse summary
app.get('/api/reports/overview', requireAuth, (req, res) => {
  const db = readDb();
  const warehouses = db.warehouses || [];
  const whFilter = getWarehouseFilter(req);

  const report = warehouses
    .filter(wh => !whFilter || wh.id === whFilter)
    .map(wh => {
      const whId = wh.id;
      const stock = (db.stock || []).filter(s => s.warehouseId === whId);
      const totalUnits = stock.reduce((acc, s) => acc + Math.max(0, (s.inboundQty || 0) - (s.outboundQty || 0)), 0);
      const totalSkus = stock.filter(s => Math.max(0, (s.inboundQty || 0) - (s.outboundQty || 0)) > 0).length;
      const pendingPO = (db.purchasingSheet || []).filter(p => p.warehouseId === whId && p.status !== 'Đã nhập kho').length;
      const pendingFBM = (db.fbm || []).filter(f => f.warehouseId === whId && f.status !== 'Đã gửi').length;
      const pendingFBA = (db.fba || []).filter(f => f.warehouseId === whId && f.status !== 'Đã ship').length;
      const totalRaCost = (db.ra || []).filter(r => r.warehouseId === whId).reduce((acc, r) => acc + (r.totalCost || 0), 0);
      return {
        warehouse: wh,
        totalUnits,
        totalSkus,
        pendingPO,
        pendingFBM,
        pendingFBA,
        totalRaCost
      };
    });
  res.json(report);
});


// Helpers to format date as dd/MM/yyyy
function getFormattedDate(date = new Date()) {
  const d = new Date(date);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}

// Direct carrier tracking link generators
function getCarrierInfo(tracking) {
  const cleanTracking = String(tracking || '').trim().toUpperCase();
  if (!cleanTracking) return { name: 'Unknown', slug: 'unknown', url: '#' };
  
  // UPS: starts with 1Z (18 chars)
  if (/^1Z[A-Z0-9]{16}$/.test(cleanTracking)) {
    return {
      name: 'UPS',
      slug: 'ups',
      url: `https://www.ups.com/track?tracknum=${cleanTracking}`
    };
  }
  // FedEx: 12 or 15 digits
  if (/^\d{12}$/.test(cleanTracking) || /^\d{15}$/.test(cleanTracking)) {
    return {
      name: 'FedEx',
      slug: 'fedex',
      url: `https://www.fedex.com/apps/fedextrack/?tracknumbers=${cleanTracking}`
    };
  }
  // USPS: 20, 22 or 26 digits starting with 9
  if (/^9\d{19,25}$/.test(cleanTracking)) {
    return {
      name: 'USPS',
      slug: 'usps',
      url: `https://tools.usps.com/go/TrackConfirmAction?tLabels=${cleanTracking}`
    };
  }
  
  // Fallback to 17track
  return {
    name: '17Track',
    slug: '17track',
    url: `https://t.17track.net/en#nums=${cleanTracking}`
  };
}

// Sync tracking status with AfterShip
async function syncTrackingWithAfterShip() {
  const apiKey = config.AFTERSHIP_API_KEY;
  if (!apiKey) {
    console.log("ℹ️ AfterShip API Key is empty. Skipping auto-tracking sync.");
    return false;
  }

  const db = readDb();
  const activeOrders = db.purchasingSheet.filter(o => o.status === "Chưa giao" && o.tracking);
  if (activeOrders.length === 0) return false;

  console.log(`🔄 Syncing ${activeOrders.length} active orders with AfterShip...`);
  let hasChanges = false;

  for (const order of activeOrders) {
    try {
      const carrierInfo = getCarrierInfo(order.tracking);
      
      // Register with AfterShip
      await fetch('https://api.aftership.com/v4/trackings', {
        method: 'POST',
        headers: {
          'aftership-api-key': apiKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          tracking: {
            tracking_number: order.tracking,
            slug: carrierInfo.slug !== '17track' ? carrierInfo.slug : undefined
          }
        })
      });
      
      // Fetch latest updates
      const getRes = await fetch(`https://api.aftership.com/v4/trackings?tracking_numbers=${order.tracking}`, {
        method: 'GET',
        headers: {
          'aftership-api-key': apiKey,
          'Content-Type': 'application/json'
        }
      });
      
      if (getRes.ok) {
        const getData = await getRes.json();
        const trackingList = getData.data && getData.data.trackings;
        if (trackingList && trackingList.length > 0) {
          const t = trackingList[0];
          
          const statusMap = {
            'Pending': 'Đang xử lý',
            'InfoReceived': 'Đã tạo nhãn',
            'InTransit': 'Đang vận chuyển',
            'OutForDelivery': 'Đang giao hàng',
            'Delivered': 'Đã phát hàng',
            'Exception': 'Sự cố vận chuyển',
            'Expired': 'Quá hạn',
            'AttemptFail': 'Giao thất bại'
          };
          
          const newTransitStatus = statusMap[t.tag] || 'Đang vận chuyển';
          const newEstDelivery = t.expected_delivery ? getFormattedDate(t.expected_delivery) : '';
          
          if (order.transitStatus !== newTransitStatus || order.estDeliveryDate !== newEstDelivery) {
            order.transitStatus = newTransitStatus;
            if (newEstDelivery) {
              order.estDeliveryDate = newEstDelivery;
            }
            order.carrierName = t.carrier || carrierInfo.name;
            hasChanges = true;
          }
        }
      }
    } catch (err) {
      console.error(`❌ Error tracking PO ${order.id} / ${order.tracking}:`, err.message);
    }
  }

  if (hasChanges) {
    writeDb(db);
    console.log("💾 Saved updated tracking statuses in db.json");
    return true;
  }
  return false;
}

// Custom CSV line parser to handle quotes and commas
function parseCSVLine(text) {
  const result = [];
  let curVal = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      result.push(curVal.trim());
      curVal = "";
    } else {
      curVal += char;
    }
  }
  result.push(curVal.trim());
  return result;
}

// Seeding DB - Fresh database with default admin/warehouse users & warehouses
function seedDb() {
  console.log("🌱 Creating a fresh database with default users & warehouses...");
  const initialDb = {
    asinList: [],
    productMappings: [],
    stock: [],
    purchasingSheet: [],
    fbm: [],
    fba: [],
    ra: [],
    warehouses: [
      { id: 'TX', name: 'Texas Prep', location: 'Dallas, TX', color: '#f59e0b', active: true },
      { id: 'WA', name: 'Washington Prep', location: 'Seattle, WA', color: '#3b82f6', active: true },
      { id: 'GA', name: 'Georgia Prep', location: 'Atlanta, GA', color: '#10b981', active: true }
    ],
    users: [
      { id: 'admin-001', username: 'admin', password: 'tgb@admin2024', role: 'admin', warehouseId: null, displayName: 'Boss / Admin', active: true, createdAt: new Date().toISOString() },
      { id: 'tx-001', username: 'texas', password: 'tx@prep2024', role: 'warehouse', warehouseId: 'TX', displayName: 'TX Manager', active: true, createdAt: new Date().toISOString() },
      { id: 'wa-001', username: 'washington', password: 'wa@prep2024', role: 'warehouse', warehouseId: 'WA', displayName: 'WA Manager', active: true, createdAt: new Date().toISOString() },
      { id: 'ga-001', username: 'georgia', password: 'ga@prep2024', role: 'warehouse', warehouseId: 'GA', displayName: 'GA Manager', active: true, createdAt: new Date().toISOString() }
    ]
  };

  fs.writeFileSync(DB_PATH, JSON.stringify(initialDb, null, 2), 'utf8');
  console.log("💾 Created initial db.json with users and warehouses.");
  return initialDb;
}

// Read database
function readDb() {
  if (!fs.existsSync(DB_PATH)) {
    return seedDb();
  }
  try {
    const data = fs.readFileSync(DB_PATH, 'utf8');
    const db = JSON.parse(data);
    if (!db.ra) db.ra = [];
    if (!db.users || db.users.length === 0) {
      db.users = [
        { id: 'admin-001', username: 'admin', password: 'tgb@admin2024', role: 'admin', warehouseId: null, displayName: 'Boss / Admin', active: true, createdAt: new Date().toISOString() },
        { id: 'tx-001', username: 'texas', password: 'tx@prep2024', role: 'warehouse', warehouseId: 'TX', displayName: 'TX Manager', active: true, createdAt: new Date().toISOString() },
        { id: 'wa-001', username: 'washington', password: 'wa@prep2024', role: 'warehouse', warehouseId: 'WA', displayName: 'WA Manager', active: true, createdAt: new Date().toISOString() },
        { id: 'ga-001', username: 'georgia', password: 'ga@prep2024', role: 'warehouse', warehouseId: 'GA', displayName: 'GA Manager', active: true, createdAt: new Date().toISOString() }
      ];
    }
    if (!db.warehouses || db.warehouses.length === 0) {
      db.warehouses = [
        { id: 'TX', name: 'Texas Prep', location: 'Dallas, TX', color: '#f59e0b', active: true },
        { id: 'WA', name: 'Washington Prep', location: 'Seattle, WA', color: '#3b82f6', active: true },
        { id: 'GA', name: 'Georgia Prep', location: 'Atlanta, GA', color: '#10b981', active: true }
      ];
    }
    return db;
  } catch (err) {
    console.error("❌ Error reading db.json, reseeding...", err);
    return seedDb();
  }
}

// Recalculate stock dynamically based on transaction logs to prevent sync bugs
function recalculateStock(db) {
  if (!db) return;

  const asinList = db.asinList || [];
  const rawStock = {}; // Key: "ASIN_WAREHOUSEID"

  function getRaw(asin, whId) {
    const key = `${asin}_${whId}`;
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
    const key = `${asin}_${whId}`;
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

  // Preserve manually created stock entries from old db.stock (e.g. newly created TGB warehouse codes)
  if (db.stock && Array.isArray(db.stock)) {
    db.stock.forEach(s => {
      if (!s.asin) return;
      const asin = s.asin.toUpperCase().trim();
      const whId = s.warehouseId || 'TX';
      getFinal(asin, whId);
    });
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
      oldStockMap[`${s.asin.toUpperCase().trim()}_${s.warehouseId}`] = s;
    });
  }

  db.stock = Object.values(finalStock).map(info => {
    const key = `${info.asin}_${info.warehouseId}`;
    const existing = oldStockMap[key];
    const description = lookupDescription(info.asin, db.asinList);
    const sku = lookupSku(info.asin, db.asinList);

    let inboundQty = info.inboundQty;
    let outboundQty = info.outboundQty;
    let currentStock = Math.max(0, inboundQty - outboundQty);

    if (info.isChild) {
      const parentInfo = finalStock[`${info.parentAsin}_${info.warehouseId}`];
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

// Helper to get YYYY-MM-DD format
function getISODateOnly(date = new Date()) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Helper to perform database backup
function backupDatabase() {
  try {
    const backupDir = path.join(__dirname, 'backups');
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }
    
    // 1. Create Timestamped Backup (db_YYYY-MM-DDTHH-MM-SS.json)
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(backupDir, `db_${timestamp}.json`);
    fs.copyFileSync(DB_PATH, backupPath);
    console.log(`💾 Created timestamped backup: ${backupPath}`);

    // 2. Create Daily Snapshot Backup (db_daily_YYYY-MM-DD.json)
    const todayStr = getISODateOnly();
    const dailyPath = path.join(backupDir, `db_daily_${todayStr}.json`);
    fs.copyFileSync(DB_PATH, dailyPath);
    console.log(`💾 Created/updated daily snapshot: ${dailyPath}`);

    // 3. Clean up old timestamped backups (keep last 50)
    if (fs.existsSync(backupDir)) {
      const files = fs.readdirSync(backupDir)
        .filter(file => file.startsWith('db_') && !file.startsWith('db_daily_') && file.endsWith('.json'))
        .map(file => ({
          name: file,
          time: fs.statSync(path.join(backupDir, file)).mtime.getTime()
        }))
        .sort((a, b) => b.time - a.time); // newest first

      if (files.length > 50) {
        for (let i = 50; i < files.length; i++) {
          try {
            fs.unlinkSync(path.join(backupDir, files[i].name));
          } catch (e) {
            console.error("⚠️ Failed to delete old backup file:", files[i].name, e.message);
          }
        }
      }

      // 4. Clean up daily backups older than 180 days (keep last 180 daily files)
      const dailyFiles = fs.readdirSync(backupDir)
        .filter(file => file.startsWith('db_daily_') && file.endsWith('.json'))
        .map(file => ({
          name: file,
          time: fs.statSync(path.join(backupDir, file)).mtime.getTime()
        }))
        .sort((a, b) => b.time - a.time);

      if (dailyFiles.length > 180) {
        for (let i = 180; i < dailyFiles.length; i++) {
          try {
            fs.unlinkSync(path.join(backupDir, dailyFiles[i].name));
          } catch (e) {
            console.error("⚠️ Failed to delete old daily backup file:", dailyFiles[i].name, e.message);
          }
        }
      }
    }
  } catch (err) {
    console.error("❌ Failed to create database backup:", err.message);
  }
}

let lastBackupTime = 0;
function backupDatabaseDebounced() {
  const now = Date.now();
  if (now - lastBackupTime > 5 * 60 * 1000) { // 5 minutes rate-limit
    lastBackupTime = now;
    backupDatabase();
  }
}

// Write database
function writeDb(data) {
  try {
    recalculateStock(data);
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf8');
    backupDatabaseDebounced();
  } catch (err) {
    console.error("❌ Error writing to db.json:", err);
  }
}

// Lookup description by ASIN
function lookupDescription(asin, asinList) {
  const cleanAsin = String(asin || '').toUpperCase().trim();
  const found = asinList.find(item => item.asin.toUpperCase().trim() === cleanAsin);
  return found ? found.description : "Sản phẩm mới (Chưa có mô tả)";
}

// Lookup SKU by ASIN
function lookupSku(asin, asinList) {
  const cleanAsin = String(asin || '').toUpperCase().trim();
  const found = asinList.find(item => item.asin.toUpperCase().trim() === cleanAsin);
  return found ? (found.sku || "") : "";
}

// Lookup ASIN by SKU
function lookupAsin(sku, asinList) {
  const cleanSku = String(sku || '').toUpperCase().trim();
  const found = asinList.find(item => String(item.sku || '').toUpperCase().trim() === cleanSku);
  return found ? found.asin : "";
}

// Helper to update stock quantities based on transactions
function updateStock(asin, qty, type, db, warehouseId = 'TX') {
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
}

// -------------------------------------------------------------
// BOT WEBHOOK ENDPOINT (Mirrors Google Apps Script structure)
// -------------------------------------------------------------
app.post('/api/webhook', (req, res) => {
  try {
    const data = req.body;
    const action = data.action || "inbound";
    const db = readDb();
    
    console.log(`📡 Recieved Discord Bot request. Action: ${action}, Payload:`, data);
    
    if (action === "inbound") {
      const tracking = data.tracking;
      const qtyReceived = Number(data.qtyReceived || 0);
      const receiveDate = getFormattedDate();
      const note = data.note || '';
      
      const cleanTracking = String(tracking || '').toUpperCase().replace(/\s+/g, '').replace(/[-_]/g, '');
      
      // Find matching order in purchasing sheet
      let foundIndex = -1;
      for (let i = 0; i < db.purchasingSheet.length; i++) {
        const orderTrackingClean = String(db.purchasingSheet[i].tracking || '').toUpperCase().replace(/\s+/g, '').replace(/[-_]/g, '');
        if (orderTrackingClean === cleanTracking && cleanTracking !== "") {
          foundIndex = i;
          break;
        }
      }
      
      if (foundIndex === -1) {
        return res.json({
          status: "error",
          message: `Không tìm thấy mã Tracking: ${tracking} trong Purchasing Sheet`,
          version: "v5-local-db"
        });
      }
      
      const order = db.purchasingSheet[foundIndex];
      order.qtyReceived = qtyReceived;
      order.receiveDate = receiveDate;
      if (note) {
        order.note = order.note ? `${order.note} | Kho: ${note}` : `Kho: ${note}`;
      }
      order.status = "đã nhập kho";
      
      const isMismatch = (order.qtyOrdered !== qtyReceived);
      order.isMismatch = isMismatch; // Track mismatch flag for dashboard styling
      
      // Update stock
      updateStock(order.asin,  qtyReceived,  "inbound", db);
      writeDb(db);
      
      // Google Apps Script returned 1-indexed row number, we can return the ID or the 1-based index (index + 2 for headers)
      const rowIndex = foundIndex + 2; 
      
      return res.json({
        status: "success",
        message: `Cập nhật thành công dòng ${rowIndex} và cộng dồn tồn kho.`,
        row: rowIndex,
        isMismatch: isMismatch,
        qtyOrdered: order.qtyOrdered,
        qtyReceived: qtyReceived,
        stockUpdated: true,
        version: "v5-local-db"
      });
      
    } else if (action === "fbm") {
      const asin = data.asin;
      const sku = data.sku || asin;
      const qty = Number(data.qty || 1);
      const tracking = data.tracking || '';
      const note = data.note || '';
      
      const description = lookupDescription(asin, db.asinList);
      
      const newFbm = {
        id: "FBM-" + (db.fbm.length + 1001),
        stt: db.fbm.length + 1,
        date: getFormattedDate(),
        asin,
        sku,
        description,
        qty,
        status: "Đã gửi",
        tracking,
        note
      };
      
      db.fbm.push(newFbm);
      
      // Update stock
      const stockUpdated = updateStock(asin,  qty,  "outbound", db);
      writeDb(db);
      
      return res.json({
        status: "success",
        message: `Ghi nhận đơn FBM thành công và trừ tồn kho.`,
        stockUpdated: stockUpdated,
        version: "v5-local-db"
      });
      
    } else if (action === "fbm_shipped") {
      const tracking = data.tracking;
      const note = data.note || '';
      
      if (!tracking || tracking === 'NOT_FOUND') {
        return res.status(400).json({ status: "error", message: "Không tìm thấy mã tracking hợp lệ." });
      }
      
      const cleanTracking = String(tracking).toUpperCase().replace(/\s+/g, '').replace(/[-_]/g, '');
      
      // Find matching FBM order by tracking
      let foundIndex = -1;
      for (let i = 0; i < db.fbm.length; i++) {
        const orderTrackingClean = String(db.fbm[i].tracking || '').toUpperCase().replace(/\s+/g, '').replace(/[-_]/g, '');
        if (orderTrackingClean === cleanTracking && cleanTracking !== "") {
          foundIndex = i;
          break;
        }
      }
      
      if (foundIndex === -1) {
        return res.json({
          status: "error",
          message: `Không tìm thấy đơn FBM nào khớp với mã tracking: ${tracking}`
        });
      }
      
      const fbmOrder = db.fbm[foundIndex];
      fbmOrder.status = "Đã gửi hàng";
      if (note) {
        fbmOrder.note = fbmOrder.note ? `${fbmOrder.note} | Kho: ${note}` : `Kho: ${note}`;
      }
      
      writeDb(db);
      
      return res.json({
        status: "success",
        message: `Đã cập nhật trạng thái đơn FBM mã ${fbmOrder.id} thành "Đã gửi hàng".`,
        fbm: fbmOrder
      });

    } else if (action === "fba") {
      const tracking = data.tracking || ''; // FBA Shipment ID
      const boxes = Number(data.boxes || 1);
      const weight = data.weight || '';
      const note = data.note || '';
      const items = data.items || [];
      
      const shipmentId = "FBA-" + (db.fba.length + 1001);
      const updatedAsins = [];
      const failedAsins = [];
      
      // Build enriched items array with totalQty calculated
      const enrichedItems = [];
      for (const item of items) {
        const asin = String(item.asin || '').toUpperCase().trim();
        if (!asin || asin === 'NOT_FOUND') continue;
        
        const qtyPerBox = Number(item.qtyPerBox || item.qty || 0);
        const totalQty = qtyPerBox * boxes;
        const description = lookupDescription(asin, db.asinList);
        const sku = item.sku ? item.sku.trim() : lookupSku(asin, db.asinList);
        
        enrichedItems.push({
          asin,
          sku,
          description,
          qtyPerBox,
          totalQty
        });
        
        // Deduct from stock by TOTAL qty
        const stockUpdated = updateStock(asin,  totalQty,  "outbound", db);
        if (stockUpdated) {
          updatedAsins.push(`${asin} (x${totalQty})`);
        } else {
          failedAsins.push(asin);
        }
      }
      
      // Store ONE shipment record with all items
      const newFba = {
        id: shipmentId,
        date: getFormattedDate(),
        tracking,
        boxes,
        weight,
        items: enrichedItems,
        status: "Đã gửi",
        note
      };
      
      db.fba.push(newFba);
      writeDb(db);
      
      let msg = `Ghi nhận Shipment FBA ${tracking} thành công: ${enrichedItems.length} ASIN, ${boxes} thùng. Tổng xuất: ${updatedAsins.join(', ')}.`;
      if (failedAsins.length > 0) {
        msg += ` Không tìm thấy ASIN trong Stock: ${failedAsins.join(", ")}`;
      }
      
      return res.json({
        status: "success",
        message: msg,
        updatedAsins,
        failedAsins,
        shipmentId,
        version: "v5-local-db"
      });
    } else if (action === "ra") {
      const { date, buyer, store, storeAddress, asin, productId, pack, qtyNeeded, qtyBought, costUnit, status, note, receiptUrl } = data;
      
      if (!buyer || !store || !qtyBought) {
        return res.status(400).json({ status: "error", message: "Thiếu thông tin bắt buộc (Người mua, Cửa hàng, Số lượng mua)" });
      }

      const cleanAsin = asin ? asin.toUpperCase().trim() : '';
      const description = cleanAsin ? lookupDescription(cleanAsin, db.asinList) : '';

      const newRa = {
        id: "RA-" + ((db.ra || []).length + 1001),
        date: date || getFormattedDate(),
        buyer: buyer.trim(),
        store: store.trim().toUpperCase(),
        storeAddress: storeAddress || '',
        asin: cleanAsin,
        productName: description || '',
        productId: productId || '',
        pack: pack || '',
        qtyNeeded: Number(qtyNeeded) || 0,
        qtyBought: Number(qtyBought) || 0,
        status: status || "Đang chuyển về prep",
        costUnit: Number(costUnit) || 0,
        totalCost: (Number(costUnit) || 0) * (Number(qtyBought) || 0),
        receiptUrl: receiptUrl || '',
        note: note || ''
      };

      if (!db.ra) db.ra = [];
      db.ra.unshift(newRa); // Newest first

      // If status is "Đã về prep" or "Đã nhập kho", update stock (inbound)
      if (newRa.status === "Đã về prep" || newRa.status === "Đã nhập kho") {
        if (cleanAsin) {
          updateStock(cleanAsin,  newRa.qtyBought,  "inbound", db);
        }
      }

      writeDb(db);

      return res.json({
        status: "success",
        message: `Đã tự động ghi nhận đơn RA mua tại ${newRa.store} bởi ${newRa.buyer}.`,
        ra: newRa,
        version: "v5-local-db"
      });
    }
    
    return res.status(400).json({ status: "error", message: "Hành động không hợp lệ." });
  } catch (err) {
    console.error("❌ Webhook error:", err);
    return res.status(500).json({ status: "error", message: err.message });
  }
});

// -------------------------------------------------------------
// MANAGEMENT DASHBOARD API
// -------------------------------------------------------------

// 1. Get Stats Overview
app.get('/api/stats', requireAuth, (req, res) => {
  const db = readDb();
  const whFilter = getWarehouseFilter(req);

  const filterByWh = (arr) => whFilter ? arr.filter(o => o.warehouseId === whFilter) : arr;

  const stock = filterByWh(db.stock || []);
  const purchasingSheet = filterByWh(db.purchasingSheet || []);
  const fbm = filterByWh(db.fbm || []);
  const fba = filterByWh(db.fba || []);
  const ra = filterByWh(db.ra || []);

  const totalAsins = db.asinList.length;
  const pendingOrders = purchasingSheet.filter(o => o.status === "Chưa giao").length;
  const pendingRa = ra.filter(o => o.status === "Chưa mua" || o.status === "Đang chuyển về prep").length;
  const totalFbm = fbm.length;
  const totalFba = fba.length;
  const mismatches = purchasingSheet.filter(o => o.isMismatch).length;

  let totalStockItems = 0;
  stock.forEach(item => {
    if (!item.isChild) {
      totalStockItems += Math.max(0, (item.inboundQty || 0) - (item.outboundQty || 0));
    }
  });

  res.json({
    totalAsins,
    totalStockItems,
    pendingOrders: pendingOrders + pendingRa,
    totalFbm,
    totalFba,
    mismatches,
    warehouseFilter: whFilter
  });
});

// 2. Get Products (Stock) — filtered by warehouse
app.get('/api/products', requireAuth, (req, res) => {
  const db = readDb();
  const whFilter = getWarehouseFilter(req);
  const stock = whFilter ? (db.stock || []).filter(s => s.warehouseId === whFilter) : (db.stock || []);
  res.json(stock);
});

// 2b. Get Product Mappings (ASIN-SKU pairs)
app.get('/api/products/mappings', (req, res) => {
  const db = readDb();
  res.json(db.asinList || []);
});

// 3. Create Product
app.post('/api/products', requireAuth, (req, res) => {
  const { asin, sku, description, parentAsin, multiplier, linkedAsins } = req.body;
  if (!asin || !description) {
    return res.status(400).json({ error: "ASIN và Mô tả không được để trống" });
  }
  
  const db = readDb();
  const cleanAsin = asin.toUpperCase().trim();
  const cleanSku = sku ? sku.trim() : "";
  const cleanParentAsin = parentAsin ? parentAsin.toUpperCase().trim() : "";
  const cleanMultiplier = Number(multiplier) || 1;
  const whFilter = getWarehouseFilter(req) || 'TX';
  
  const existingIndex = db.asinList.findIndex(item => item.asin === cleanAsin && item.sku === cleanSku);
  if (existingIndex !== -1) {
    db.asinList[existingIndex] = {
      asin: cleanAsin,
      sku: cleanSku,
      description,
      parentAsin: cleanParentAsin || undefined,
      multiplier: cleanParentAsin ? cleanMultiplier : undefined
    };
  } else {
    db.asinList.push({
      asin: cleanAsin,
      sku: cleanSku,
      description,
      parentAsin: cleanParentAsin || undefined,
      multiplier: cleanParentAsin ? cleanMultiplier : undefined
    });
  }

  // Ensure stock record exists for this product in db.stock
  if (!db.stock) db.stock = [];
  if (!db.stock.some(s => s.asin === cleanAsin && s.warehouseId === whFilter)) {
    db.stock.push({
      date: getFormattedDate(),
      asin: cleanAsin,
      sku: cleanSku,
      description: description,
      inboundQty: 0,
      outboundQty: 0,
      warehouseId: whFilter,
      lastUpdated: getFormattedDate()
    });
  }

  // Handle linked child ASINs mapping if provided
  if (Array.isArray(linkedAsins)) {
    const linkedSet = new Set(linkedAsins.map(l => (l.asin || '').toUpperCase().trim()));
    // Revert any old children linked to cleanAsin if they were removed
    db.asinList.forEach(item => {
      if (item.parentAsin === cleanAsin && !linkedSet.has(item.asin)) {
        item.parentAsin = undefined;
        item.multiplier = undefined;
      }
    });

    // Link new children
    linkedAsins.forEach(link => {
      const childAsin = (link.asin || '').toUpperCase().trim();
      const childMult = Number(link.multiplier) || 1;
      if (!childAsin || childAsin === cleanAsin) return;

      const childItem = db.asinList.find(item => item.asin.toUpperCase().trim() === childAsin);
      if (childItem) {
        childItem.parentAsin = cleanAsin;
        childItem.multiplier = childMult;
      } else {
        db.asinList.push({
          asin: childAsin,
          sku: childAsin,
          description: `ASIN Amazon liên kết với ${cleanAsin}`,
          parentAsin: cleanAsin,
          multiplier: childMult
        });
      }
    });
  }
  
  writeDb(db);
  res.json({ success: true, message: "Đã thêm sản phẩm thành công" });
});

// 3b. Update Product
app.put('/api/products/:asin', (req, res) => {
  const oldAsin = req.params.asin.toUpperCase().trim();
  const { asin, sku, description, parentAsin, multiplier, linkedAsins } = req.body;
  if (!asin || !description) {
    return res.status(400).json({ error: "ASIN và Mô tả không được để trống" });
  }

  const db = readDb();
  const cleanNewAsin = asin.toUpperCase().trim();
  const cleanSku = sku ? sku.trim() : "";
  const cleanParentAsin = parentAsin ? parentAsin.toUpperCase().trim() : "";
  const cleanMultiplier = Number(multiplier) || 1;
  const whFilter = getWarehouseFilter(req) || 'TX';

  // Find in asinList
  const asinIndex = db.asinList.findIndex(p => p.asin.toUpperCase().trim() === oldAsin);
  if (asinIndex === -1) return res.status(404).json({ error: "Không tìm thấy sản phẩm" });

  // Update asinList
  db.asinList[asinIndex] = {
    asin: cleanNewAsin,
    sku: cleanSku,
    description,
    parentAsin: cleanParentAsin || undefined,
    multiplier: cleanParentAsin ? cleanMultiplier : undefined
  };

  // Ensure stock record
  if (!db.stock) db.stock = [];
  const stockItem = db.stock.find(s => s.asin === oldAsin);
  if (stockItem) {
    stockItem.asin = cleanNewAsin;
    stockItem.sku = cleanSku;
    stockItem.description = description;
    stockItem.lastUpdated = getFormattedDate();
  } else {
    db.stock.push({
      date: getFormattedDate(),
      asin: cleanNewAsin,
      sku: cleanSku,
      description: description,
      inboundQty: 0,
      outboundQty: 0,
      warehouseId: whFilter,
      lastUpdated: getFormattedDate()
    });
  }

  // Handle linked child ASINs mapping if provided
  if (Array.isArray(linkedAsins)) {
    const linkedSet = new Set(linkedAsins.map(l => (l.asin || '').toUpperCase().trim()));
    // Revert any old children linked to cleanNewAsin if removed
    db.asinList.forEach(item => {
      if ((item.parentAsin === oldAsin || item.parentAsin === cleanNewAsin) && !linkedSet.has(item.asin)) {
        item.parentAsin = undefined;
        item.multiplier = undefined;
      }
    });

    // Link new children
    linkedAsins.forEach(link => {
      const childAsin = (link.asin || '').toUpperCase().trim();
      const childMult = Number(link.multiplier) || 1;
      if (!childAsin || childAsin === cleanNewAsin) return;

      const childItem = db.asinList.find(item => item.asin.toUpperCase().trim() === childAsin);
      if (childItem) {
        childItem.parentAsin = cleanNewAsin;
        childItem.multiplier = childMult;
      } else {
        db.asinList.push({
          asin: childAsin,
          sku: childAsin,
          description: `ASIN Amazon liên kết với ${cleanNewAsin}`,
          parentAsin: cleanNewAsin,
          multiplier: childMult
        });
      }
    });
  }

  // Update all related transactions
  db.purchasingSheet.forEach(o => { if (o.asin === oldAsin) { o.asin = cleanNewAsin; o.description = description; } });
  db.fbm.forEach(o => { if (o.asin === oldAsin) { o.asin = cleanNewAsin; o.description = description; } });
  db.fba.forEach(o => { if (o.asin === oldAsin) { o.asin = cleanNewAsin; o.description = description; } });

  writeDb(db);
  res.json({ success: true });
});

// 3c. Delete Product
app.delete('/api/products/:asin', (req, res) => {
  const asin = req.params.asin.toUpperCase().trim();
  const db = readDb();

  // Remove from asinList and stock
  db.asinList = db.asinList.filter(p => p.asin.toUpperCase().trim() !== asin);
  db.stock = db.stock.filter(p => p.asin.toUpperCase().trim() !== asin);

  writeDb(db);
  res.json({ success: true });
});

// 3d. Import Products from Master CSV/TXT
app.post('/api/products/import-csv', (req, res) => {
  try {
    if (!fs.existsSync(CSV_PATH)) {
      return res.status(404).json({ error: "Không tìm thấy file danh sách sản phẩm tại: " + CSV_PATH });
    }
    
    const content = fs.readFileSync(CSV_PATH, 'utf8');
    const lines = content.split(/\r?\n/);
    if (lines.length < 2) {
      return res.status(400).json({ error: "File rỗng hoặc không hợp lệ" });
    }
    
    const headerLine = lines[0];
    const isTab = headerLine.includes('\t');
    const parseLine = (line) => {
      if (isTab) {
        return line.split('\t').map(c => c.replace(/^"|"$/g, '').trim());
      } else {
        return parseCSVLine(line);
      }
    };
    
    const headers = parseLine(headerLine).map(h => h.toUpperCase().trim());
    
    let asinIdx = headers.indexOf('ASIN');
    if (asinIdx === -1) asinIdx = headers.indexOf('ASIN1');
    if (asinIdx === -1) asinIdx = headers.indexOf('PRODUCT-ID');
    
    let titleIdx = headers.indexOf('AMZ TITLE');
    if (titleIdx === -1) titleIdx = headers.indexOf('TITLE');
    if (titleIdx === -1) titleIdx = headers.indexOf('ITEM-NAME');
    
    let skuIdx = headers.indexOf('AMAZON SKU');
    if (skuIdx === -1) skuIdx = headers.indexOf('SKU');
    if (skuIdx === -1) skuIdx = headers.indexOf('SELLER-SKU');
    
    if (asinIdx === -1) {
      return res.status(400).json({ error: "Không tìm thấy cột ASIN/ASIN1/PRODUCT-ID trong file" });
    }
    if (titleIdx === -1) {
      return res.status(400).json({ error: "Không tìm thấy cột Title/AMZ Title/ITEM-NAME trong file" });
    }
    
    const db = readDb();
    const newAsinList = [];
    const seenKeys = new Set();
    
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      const parts = parseLine(lines[i]);
      if (parts.length <= Math.max(asinIdx, titleIdx)) continue;
      
      let asin = parts[asinIdx].toUpperCase().trim();
      if (!asin || !asin.startsWith('B0')) {
        const altAsinIdx = headers.indexOf('PRODUCT-ID');
        if (altAsinIdx !== -1 && parts[altAsinIdx]) {
          asin = parts[altAsinIdx].toUpperCase().trim();
        }
      }
      
      const description = parts[titleIdx].trim();
      const sku = skuIdx !== -1 && parts[skuIdx] ? parts[skuIdx].trim() : '';
      
      if (asin && description && asin.startsWith('B0') && sku) {
        const key = `${asin}::${sku}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          newAsinList.push({ asin, sku, description });
        }
      }
    }
    
    if (newAsinList.length > 0) {
      db.asinList = newAsinList;
      writeDb(db);
    }
    
    res.json({ success: true, message: `Đã nhập và đồng bộ thành công ${newAsinList.length} cặp ASIN-SKU từ báo cáo listings!` });
  } catch (err) {
    console.error("Lỗi khi import file:", err);
    res.status(500).json({ error: "Lỗi hệ thống khi import: " + err.message });
  }
});

// 4. Get Purchasing Sheet — filtered by warehouse
app.get('/api/purchasing', requireAuth, (req, res) => {
  const db = readDb();
  const whFilter = getWarehouseFilter(req);
  const list = whFilter ? db.purchasingSheet.filter(o => o.warehouseId === whFilter) : db.purchasingSheet;
  const enriched = list.map(o => {
    const carrier = getCarrierInfo(o.tracking);
    return { ...o, carrierName: o.carrierName || carrier.name, trackingUrl: carrier.url };
  });
  res.json(enriched);
});

// 4b. Sync Tracking with AfterShip manually
app.post('/api/purchasing/sync-tracking', async (req, res) => {
  try {
    const updated = await syncTrackingWithAfterShip();
    res.json({ success: true, updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4c. Update PO Status and update stock accordingly
app.post('/api/purchasing/update-status', (req, res) => {
  const { id, transitStatus } = req.body;
  if (!id || !transitStatus) {
    return res.status(400).json({ error: "Thiếu ID đơn hàng hoặc trạng thái cần cập nhật" });
  }

  const db = readDb();
  const order = db.purchasingSheet.find(o => o.id === id);
  if (!order) {
    return res.status(404).json({ error: "Không tìm thấy đơn hàng" });
  }

  const oldStatus = order.status;
  const oldQtyReceived = order.qtyReceived || 0;

  if (transitStatus === 'Đã đến kho') {
    order.status = "Đã nhập kho";
    order.transitStatus = "Đã đến kho";
    if (!order.qtyReceived || order.qtyReceived === 0) {
      order.qtyReceived = order.qtyOrdered;
    }
    if (!order.receiveDate) {
      order.receiveDate = getFormattedDate();
    }
    order.isMismatch = (order.qtyOrdered !== order.qtyReceived);

    // Update stock: add the difference
    const addedQty = order.qtyReceived - oldQtyReceived;
    if (addedQty > 0) {
      updateStock(order.asin,  addedQty,  "inbound", db);
    }
  } else {
    // Reverting back to non-delivered state (Đang vận chuyển or Hàng sắp đến)
    order.status = "Chưa giao";
    order.transitStatus = transitStatus;
    order.qtyReceived = 0;
    order.receiveDate = "";
    order.isMismatch = false;

    // Deduct stock if it was previously received
    if (oldQtyReceived > 0) {
      updateStock(order.asin,  -oldQtyReceived,  "inbound", db);
    }
  }

  writeDb(db);
  res.json({ success: true, order });
});

// 5. Create Purchase Order
app.post('/api/purchasing', (req, res) => {
  const { asin, qtyOrdered, orderNumber, tracking, note, newDescription, transitStatus } = req.body;
  if (!asin || !qtyOrdered || !tracking) {
    return res.status(400).json({ error: "Thiếu thông tin bắt buộc (ASIN, Số lượng đặt, Tracking)" });
  }
  
  const db = readDb();
  const cleanAsin = asin.toUpperCase().trim();
  let description = lookupDescription(cleanAsin, db.asinList);
  
  // Auto-register ASIN if it is new and a description is provided
  const existsInAsinList = db.asinList.some(item => item.asin.toUpperCase().trim() === cleanAsin);
  if (!existsInAsinList && newDescription) {
    const descTrimmed = newDescription.trim();
    db.asinList.push({ asin: cleanAsin, description: descTrimmed });
    db.stock.push({
      date: getFormattedDate(),
      asin: cleanAsin,
      description: descTrimmed,
      inboundQty: 0,
      outboundQty: 0,
      lastUpdated: getFormattedDate()
    });
    description = descTrimmed;
  }

  const isArrived = (transitStatus === 'Đã đến kho');
  
  const newOrder = {
    id: "PO-" + (db.purchasingSheet.length + 1001),
    dateOrdered: getFormattedDate(),
    asin: cleanAsin,
    description,
    qtyOrdered: Number(qtyOrdered),
    orderNumber: orderNumber || '',
    tracking: tracking.trim(),
    qtyReceived: isArrived ? Number(qtyOrdered) : 0,
    receiveDate: isArrived ? getFormattedDate() : "",
    note: note || '',
    status: isArrived ? "Đã nhập kho" : "Chưa giao",
    transitStatus: transitStatus || "Đang vận chuyển"
  };

  if (isArrived) {
    updateStock(cleanAsin,  Number(qtyOrdered),  "inbound", db);
  }
  
  db.purchasingSheet.unshift(newOrder); // Put at the top
  writeDb(db);
  
  // Trigger tracking sync in background
  setTimeout(() => {
    syncTrackingWithAfterShip();
  }, 1000);

  res.json({ success: true, order: newOrder });
});

// 6. Resolve mismatch (accepting the received quantity or setting order quantity equal)
app.post('/api/purchasing/resolve-mismatch', (req, res) => {
  const { id, action } = req.body; // action: "match" (set ordered = received) or "dismiss" (clear mismatch alert)
  const db = readDb();
  const order = db.purchasingSheet.find(o => o.id === id);
  
  if (!order) {
    return res.status(404).json({ error: "Không tìm thấy đơn hàng" });
  }
  
  if (action === "match") {
    order.qtyOrdered = order.qtyReceived;
  }
  
  order.isMismatch = false;
  writeDb(db);
  res.json({ success: true });
});

// 6b. Update Purchase Order
app.put('/api/purchasing/:id', (req, res) => {
  const { id } = req.params;
  const { asin, qtyOrdered, orderNumber, tracking, note, transitStatus } = req.body;
  
  const db = readDb();
  const orderIndex = db.purchasingSheet.findIndex(o => o.id === id);
  if (orderIndex === -1) return res.status(404).json({ error: "Không tìm thấy đơn hàng" });

  const order = db.purchasingSheet[orderIndex];
  const oldAsin = order.asin;
  const oldQtyReceived = order.qtyReceived || 0;
  const oldStatus = order.status;

  // Update basic fields
  order.asin = asin.toUpperCase().trim();
  order.qtyOrdered = Number(qtyOrdered);
  order.orderNumber = orderNumber;
  order.tracking = tracking;
  order.note = note;
  order.description = lookupDescription(order.asin, db.asinList);

  // If status changed to delivered manually
  if (transitStatus === 'Đã đến kho' && oldStatus !== 'Đã nhập kho') {
    order.status = "Đã nhập kho";
    order.transitStatus = "Đã đến kho";
    order.qtyReceived = order.qtyOrdered;
    order.receiveDate = getFormattedDate();
    updateStock(order.asin,  order.qtyReceived,  "inbound", db);
  } else if (transitStatus !== 'Đã đến kho' && oldStatus === 'Đã nhập kho') {
    // Revert
    updateStock(oldAsin,  -oldQtyReceived,  "inbound", db);
    order.status = "Chưa giao";
    order.transitStatus = transitStatus;
    order.qtyReceived = 0;
    order.receiveDate = "";
  } else {
    order.transitStatus = transitStatus;
  }

  order.isMismatch = (order.status === 'Đã nhập kho' && order.qtyOrdered !== order.qtyReceived);

  writeDb(db);
  res.json({ success: true });
});

// 6c. Delete Purchase Order
app.delete('/api/purchasing/:id', (req, res) => {
  const { id } = req.params;
  const db = readDb();
  
  const orderIndex = db.purchasingSheet.findIndex(o => o.id === id);
  if (orderIndex === -1) return res.status(404).json({ error: "Không tìm thấy đơn hàng" });

  const order = db.purchasingSheet[orderIndex];
  
  // If it was already received, deduct from stock
  if (order.status === 'Đã nhập kho' && order.qtyReceived > 0) {
    updateStock(order.asin,  -order.qtyReceived,  "inbound", db);
  }

  db.purchasingSheet.splice(orderIndex, 1);
  writeDb(db);
  res.json({ success: true });
});

// 7. Get FBM — filtered by warehouse
app.get('/api/fbm', requireAuth, (req, res) => {
  const db = readDb();
  const whFilter = getWarehouseFilter(req);
  const list = whFilter ? db.fbm.filter(f => f.warehouseId === whFilter) : db.fbm;
  res.json(list);
});

// 7d. Upload + Stamp SKU on Label
app.post('/api/fbm/:id/upload-label', upload.single('label'), async (req, res) => {
  try {
    const { id } = req.params;
    if (!req.file) return res.status(400).json({ error: 'Không tìm thấy file label được upload' });

    const db = readDb();
    const fbmOrder = db.fbm.find(f => f.id === id);
    if (!fbmOrder) {
      fs.unlinkSync(req.file.path);
      return res.status(404).json({ error: 'Không tìm thấy đơn FBM' });
    }

    const sku = fbmOrder.sku || fbmOrder.asin;
    const ext = path.extname(req.file.filename).toLowerCase();
    const stampedName = `label-stamped-${id}-${Date.now()}${ext}`;
    const stampedPath = path.join(UPLOADS_DIR, stampedName);

    // --- SKU stamp text ---
    const stampLine1 = `SKU: ${sku} | QTY: ${fbmOrder.qty || 1}`;
    const stampLine2 = fbmOrder.description ? fbmOrder.description.substring(0, 60) : '';

    if (ext === '.pdf') {
      // Stamp SKU onto every page of the PDF
      const pdfBytes = fs.readFileSync(req.file.path);
      const pdfDoc = await PDFDocument.load(pdfBytes);
      const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const pages = pdfDoc.getPages();

      for (const page of pages) {
        const { width, height } = page.getSize();
        // Draw a white background banner at bottom
        page.drawRectangle({
          x: 0,
          y: 0,
          width,
          height: 48,
          color: rgb(1, 1, 1),
          opacity: 0.92
        });
        // Draw SKU line (bold)
        page.drawText(stampLine1, {
          x: 8,
          y: 28,
          size: 11,
          font,
          color: rgb(0.05, 0.05, 0.05)
        });
        // Draw description line (regular)
        if (stampLine2) {
          page.drawText(stampLine2, {
            x: 8,
            y: 10,
            size: 8,
            font: fontRegular,
            color: rgb(0.3, 0.3, 0.3)
          });
        }
      }

      const modifiedBytes = await pdfDoc.save();
      fs.writeFileSync(stampedPath, modifiedBytes);
    } else {
      // Image: add SKU text as a white banner at bottom using sharp + SVG overlay
      const meta = await sharp(req.file.path).metadata();
      const imgW = meta.width || 800;
      const imgH = meta.height || 600;
      const bannerH = Math.max(48, Math.round(imgH * 0.07));
      const fontSize = Math.max(14, Math.round(bannerH * 0.38));
      const fontSizeSm = Math.max(10, Math.round(bannerH * 0.26));

      const line2Y = bannerH - Math.round(fontSizeSm * 0.4);
      const line1Y = bannerH - Math.round(bannerH * 0.45) - Math.round(fontSizeSm * 0.4);

      const svgOverlay = `<svg width="${imgW}" height="${bannerH}">
        <rect x="0" y="0" width="${imgW}" height="${bannerH}" fill="white" fill-opacity="0.93"/>
        <text x="10" y="${line1Y}" font-family="Arial,Helvetica,sans-serif" font-size="${fontSize}" font-weight="bold" fill="#111">${stampLine1.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</text>
        <text x="10" y="${line2Y}" font-family="Arial,Helvetica,sans-serif" font-size="${fontSizeSm}" fill="#555">${stampLine2.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</text>
      </svg>`;

      await sharp(req.file.path)
        .composite([{
          input: Buffer.from(svgOverlay),
          gravity: 'south'
        }])
        .toFile(stampedPath);
    }

    // Delete original upload
    try { fs.unlinkSync(req.file.path); } catch (_) {}

    // Save stamped file path to FBM record
    fbmOrder.labelFile = `/uploads/${stampedName}`;
    fbmOrder.labelOriginalName = req.file.originalname;
    writeDb(db);

    res.json({ success: true, labelUrl: `/uploads/${stampedName}`, message: `Đã thêm SKU "${sku}" lên label thành công!` });
  } catch (err) {
    console.error('❌ Label upload error:', err);
    if (req.file) try { fs.unlinkSync(req.file.path); } catch (_) {}
    res.status(500).json({ error: 'Lỗi xử lý file label: ' + err.message });
  }
});

// 7a2. Bulk PDF Upload — Split multi-page shipping labels PDF & AI OCR match
app.post('/api/fbm/upload-bulk-pdf', requireAuth, upload.single('labelFile'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Không tìm thấy file PDF được tải lên.' });
  const ext = path.extname(req.file.filename).toLowerCase();
  if (ext !== '.pdf') {
    if (req.file) try { fs.unlinkSync(req.file.path); } catch (_) {}
    return res.status(400).json({ error: 'Vui lòng chọn file định dạng PDF.' });
  }

  try {
    const pdfBytes = fs.readFileSync(req.file.path);
    const pdfDoc = await PDFDocument.load(pdfBytes);
    const pageCount = pdfDoc.getPageCount();

    if (pageCount === 0) {
      if (req.file) try { fs.unlinkSync(req.file.path); } catch (_) {}
      return res.status(400).json({ error: 'File PDF không chứa trang nào.' });
    }

    const db = readDb();
    const whFilter = getWarehouseFilter(req);
    const splitResults = [];
    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

    for (let i = 0; i < pageCount; i++) {
      // Extract page into individual PDF document
      const subDoc = await PDFDocument.create();
      const [copiedPage] = await subDoc.copyPages(pdfDoc, [i]);
      subDoc.addPage(copiedPage);

      const pageNum = i + 1;
      let extracted = { tracking: '', customerName: '', asin: '', sku: '' };

      // Optional AI OCR extraction using Gemini Vision API if enabled
      const subBytesBeforeStamp = await subDoc.save();
      if (genAI) {
        try {
          const model = genAI.getGenerativeModel({ model: 'gemini-1.5-flash' });
          const base64Data = Buffer.from(subBytesBeforeStamp).toString('base64');
          const prompt = `Analyze this shipping label (Page ${pageNum}). Extract and return ONLY a valid JSON object with format:
          {"tracking": "Tracking number found on label (USPS, UPS, FedEx)", "customerName": "Recipient / Ship To Name", "asin": "Amazon ASIN or item ID if visible", "sku": "Seller SKU if visible"}`;

          const result = await model.generateContent([
            prompt,
            { inlineData: { data: base64Data, mimeType: 'application/pdf' } }
          ]);
          const responseText = result.response.text();
          const jsonMatch = responseText.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            extracted = JSON.parse(jsonMatch[0]);
          }
        } catch (aiErr) {
          console.log(`⚠️ Gemini OCR failed for page ${pageNum}:`, aiErr.message);
        }
      }

      // Find matching FBM order by tracking number or customer name
      let matchedOrder = null;
      if (extracted.tracking) {
        const cleanTrk = String(extracted.tracking).toUpperCase().replace(/\s+/g, '');
        matchedOrder = (db.fbm || []).find(f => f.tracking && String(f.tracking).toUpperCase().replace(/\s+/g, '') === cleanTrk);
      }
      if (!matchedOrder && extracted.customerName) {
        const cleanName = extracted.customerName.toLowerCase().trim();
        matchedOrder = (db.fbm || []).find(f => f.customerName && f.customerName.toLowerCase().trim() === cleanName && !f.labelFile);
      }

      // Stamp SKU banner onto page
      const skuText = matchedOrder ? (matchedOrder.sku || matchedOrder.asin) : (extracted.sku || extracted.asin || 'FBM-LABEL');
      const descText = matchedOrder ? matchedOrder.description : (extracted.customerName || `Label Trang ${pageNum}`);
      
      const { width, height } = copiedPage.getSize();
      copiedPage.drawRectangle({
        x: 0,
        y: 0,
        width,
        height: 48,
        color: rgb(1, 1, 1),
        opacity: 0.92
      });
      copiedPage.drawText(`SKU: ${skuText} | QTY: 1 (Trang ${pageNum}/${pageCount})`, {
        x: 8,
        y: 28,
        size: 11,
        font,
        color: rgb(0.05, 0.05, 0.05)
      });
      copiedPage.drawText(descText.substring(0, 60), {
        x: 8,
        y: 10,
        size: 8,
        font: fontRegular,
        color: rgb(0.3, 0.3, 0.3)
      });

      const finalSubBytes = await subDoc.save();
      const pageFileName = `label-split-${Date.now()}-p${pageNum}.pdf`;
      const pageFilePath = path.join(UPLOADS_DIR, pageFileName);
      fs.writeFileSync(pageFilePath, finalSubBytes);
      const labelUrl = `/uploads/${pageFileName}`;

      if (matchedOrder) {
        matchedOrder.labelFile = labelUrl;
        if (extracted.tracking && !matchedOrder.tracking) matchedOrder.tracking = extracted.tracking;
        if (extracted.customerName && !matchedOrder.customerName) matchedOrder.customerName = extracted.customerName;
      } else {
        // Auto-create new FBM order for unmatched label page
        const cleanAsin = (extracted.asin || 'FBM-ITEM').toUpperCase().trim();
        const description = lookupDescription(cleanAsin, db.asinList) || `Đơn FBM từ Label Trang ${pageNum}`;
        const newFbm = {
          id: "FBM-" + ((db.fbm || []).length + 1001),
          stt: (db.fbm || []).length + 1,
          date: getFormattedDate(),
          asin: cleanAsin,
          sku: extracted.sku || cleanAsin,
          description,
          customerName: extracted.customerName || `Khách hàng (Label ${pageNum})`,
          qty: 1,
          status: "Đã gửi",
          tracking: extracted.tracking || '',
          labelFile: labelUrl,
          warehouseId: whFilter || 'TX',
          note: `Tự động tách từ file PDF nhiều label: ${req.file.originalname} (Trang ${pageNum}/${pageCount})`
        };
        db.fbm.push(newFbm);
        updateStock(cleanAsin, 1, "outbound", db);
        matchedOrder = newFbm;
      }

      splitResults.push({
        page: pageNum,
        tracking: extracted.tracking,
        customerName: extracted.customerName,
        orderId: matchedOrder.id,
        labelUrl
      });
    }

    // Clean original uploaded PDF file
    try { fs.unlinkSync(req.file.path); } catch (_) {}
    writeDb(db);

    res.json({
      success: true,
      totalPages: pageCount,
      splitResults,
      message: `Đã bóc tách thành công ${pageCount} trang label từ file PDF và tự động khớp/tạo đơn FBM!`
    });

  } catch (err) {
    console.error('❌ Bulk PDF parse error:', err);
    if (req.file) try { fs.unlinkSync(req.file.path); } catch (_) {}
    res.status(500).json({ error: 'Lỗi bóc tách file PDF nhiều label: ' + err.message });
  }
});

// 7a3. Merge Selected FBM Shipping Labels PDF for Batch Printing
app.post('/api/fbm/merge-labels', requireAuth, async (req, res) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ error: "Vui lòng chọn ít nhất 1 đơn hàng FBM để in gộp label." });
    }

    const db = readDb();
    const whFilter = getWarehouseFilter(req);
    let selectedOrders = db.fbm.filter(f => ids.includes(f.id) && f.labelFile);

    if (whFilter) {
      selectedOrders = selectedOrders.filter(f => f.warehouseId === whFilter);
    }

    if (selectedOrders.length === 0) {
      return res.status(400).json({ error: "Không tìm thấy đơn hàng nào có file label trong số các đơn đã chọn." });
    }

    // Sort by stt or date
    selectedOrders.sort((a, b) => (a.stt || 0) - (b.stt || 0));

    const mergedPdf = await PDFDocument.create();
    let mergedPagesCount = 0;

    for (const order of selectedOrders) {
      const relPath = order.labelFile.startsWith('/') ? order.labelFile.slice(1) : order.labelFile;
      const fullPath = path.join(__dirname, 'public', relPath);

      if (!fs.existsSync(fullPath)) continue;

      const ext = path.extname(fullPath).toLowerCase();
      if (ext === '.pdf') {
        try {
          const pdfBytes = fs.readFileSync(fullPath);
          const pdfDoc = await PDFDocument.load(pdfBytes);
          const pageIndices = pdfDoc.getPageIndices();
          const copiedPages = await mergedPdf.copyPages(pdfDoc, pageIndices);
          copiedPages.forEach(page => mergedPdf.addPage(page));
          mergedPagesCount += copiedPages.length;
        } catch (err) {
          console.error(`❌ Error embedding PDF for FBM order ${order.id}:`, err.message);
        }
      } else if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
        try {
          const imgBytes = fs.readFileSync(fullPath);
          let image;
          if (ext === '.png') {
            image = await mergedPdf.embedPng(imgBytes);
          } else {
            image = await mergedPdf.embedJpg(imgBytes);
          }
          const { width, height } = image.scale(1.0);
          const page = mergedPdf.addPage([width, height]);
          page.drawImage(image, { x: 0, y: 0, width, height });
          mergedPagesCount++;
        } catch (err) {
          console.error(`❌ Error embedding image for FBM order ${order.id}:`, err.message);
        }
      }
    }

    if (mergedPagesCount === 0) {
      return res.status(400).json({ error: "Không thể đọc hoặc gộp file label nào từ các đơn hàng đã chọn." });
    }

    const mergedBytes = await mergedPdf.save();
    const filename = `Batch_Print_Labels_${Date.now()}.pdf`;
    const outputPath = path.join(__dirname, 'public', 'uploads', filename);
    fs.writeFileSync(outputPath, mergedBytes);

    res.json({
      success: true,
      filename,
      fileUrl: `/uploads/${filename}`,
      count: mergedPagesCount,
      totalOrders: selectedOrders.length
    });
  } catch (err) {
    console.error("❌ Lỗi khi gộp file label:", err);
    res.status(500).json({ error: "Lỗi gộp file label: " + err.message });
  }
});

// 7b. Create FBM (Manual input)
app.post('/api/fbm', (req, res) => {
  const { orderNumber, asin, sku, qty, tracking, note, customerName, status, warehouseId } = req.body;
  if (!asin || !qty) {
    return res.status(400).json({ error: "Thiếu thông tin bắt buộc (ASIN, Số lượng)" });
  }

  const db = readDb();
  const cleanAsin = asin.toUpperCase().trim();
  const description = lookupDescription(cleanAsin, db.asinList);

  // Normalize tracking: accept string or array, format into clean newline-separated list
  let normalizedTracking = '';
  if (Array.isArray(tracking)) {
    normalizedTracking = tracking.map(t => String(t).trim()).filter(Boolean).join('\n');
  } else if (typeof tracking === 'string') {
    normalizedTracking = tracking.split(/[\r\n,]+/).map(t => t.trim()).filter(Boolean).join('\n');
  }

  const newFbm = {
    id: "FBM-" + ((db.fbm || []).length + 1001),
    stt: (db.fbm || []).length + 1,
    date: getFormattedDate(),
    orderNumber: (orderNumber || '').trim(),
    asin: cleanAsin,
    sku: (sku || cleanAsin).trim(),
    customerName: (customerName || '').trim(),
    description,
    qty: Number(qty),
    status: status || "Chưa gửi", // Created on dashboard, waiting for Prep to ship
    tracking: normalizedTracking,
    note: (note || '').trim(),
    warehouseId: warehouseId || (req.session ? req.session.warehouseId : null) || 'TX'
  };

  if (!db.fbm) db.fbm = [];
  db.fbm.push(newFbm);
  
  // Deduct stock (outbound)
  updateStock(cleanAsin, Number(qty), "outbound", db);
  writeDb(db);

  res.json({ success: true, fbm: newFbm });
});

// 7e1. Quick Status Update for FBM Order
app.put('/api/fbm/:id/status', requireAuth, (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  const validStatuses = ['Chưa gửi', 'Đang pack', 'Chờ Pick up', 'Đã Drop', 'Đã gửi hàng'];

  if (!status || !validStatuses.includes(status)) {
    return res.status(400).json({ error: "Trạng thái không hợp lệ. Vui lòng chọn 1 trong: Chưa gửi, Đang pack, Chờ Pick up, hoặc Đã Drop." });
  }

  const db = readDb();
  if (!db.fbm) db.fbm = [];

  const order = db.fbm.find(f => f.id === id);
  if (!order) return res.status(404).json({ error: "Không tìm thấy đơn FBM" });

  order.status = status;
  writeDb(db);

  res.json({ success: true, message: `Đã cập nhật trạng thái đơn thành "${status}"`, status });
});

// 7e. Update FBM (Edit existing order)
app.put('/api/fbm/:id', (req, res) => {
  const { id } = req.params;
  const { orderNumber, asin, sku, qty, status, tracking, note, customerName, warehouseId } = req.body;
  
  const db = readDb();
  if (!db.fbm) db.fbm = [];

  const fbmIndex = db.fbm.findIndex(f => f.id === id);
  if (fbmIndex === -1) return res.status(404).json({ error: "Không tìm thấy đơn FBM" });

  const order = db.fbm[fbmIndex];
  const oldAsin = order.asin;
  const oldQty = Number(order.qty || 0);

  // Normalize tracking
  let normalizedTracking = order.tracking || '';
  if (Array.isArray(tracking)) {
    normalizedTracking = tracking.map(t => String(t).trim()).filter(Boolean).join('\n');
  } else if (typeof tracking === 'string') {
    normalizedTracking = tracking.split(/[\r\n,]+/).map(t => t.trim()).filter(Boolean).join('\n');
  }

  if (orderNumber !== undefined) order.orderNumber = String(orderNumber).trim();
  if (customerName !== undefined) order.customerName = String(customerName).trim();
  if (sku !== undefined) order.sku = String(sku).trim();
  if (status !== undefined) order.status = String(status).trim();
  if (tracking !== undefined) order.tracking = normalizedTracking;
  if (note !== undefined) order.note = String(note).trim();
  if (warehouseId !== undefined && warehouseId) order.warehouseId = warehouseId;

  // Handle ASIN and QTY changes and adjust stock
  const newAsin = asin ? asin.toUpperCase().trim() : oldAsin;
  const newQty = qty !== undefined ? Number(qty) : oldQty;

  if (newAsin !== oldAsin || newQty !== oldQty) {
    // Revert old stock outbound
    updateStock(oldAsin, -oldQty, "outbound", db);
    // Apply new stock outbound
    order.asin = newAsin;
    order.description = lookupDescription(newAsin, db.asinList);
    order.qty = newQty;
    updateStock(newAsin, newQty, "outbound", db);
  }

  writeDb(db);
  res.json({ success: true, fbm: order });
});

// 7c. Delete FBM
app.delete('/api/fbm/:id', (req, res) => {
  const { id } = req.params;
  const db = readDb();
  
  const fbmIndex = db.fbm.findIndex(f => f.id === id);
  if (fbmIndex === -1) return res.status(404).json({ error: "Không tìm thấy đơn FBM" });

  const fbmOrder = db.fbm[fbmIndex];
  
  // Restore stock (outboundQty decreases)
  updateStock(fbmOrder.asin, -fbmOrder.qty, "outbound", db);

  db.fbm.splice(fbmIndex, 1);
  
  // Re-index STT for remaining FBM orders to keep them clean
  db.fbm.forEach((f, idx) => {
    f.stt = idx + 1;
  });

  writeDb(db);
  res.json({ success: true });
});

// 8. Get FBA — filtered by warehouse
app.get('/api/fba', requireAuth, (req, res) => {
  const db = readDb();
  const whFilter = getWarehouseFilter(req);
  const list = whFilter ? db.fba.filter(f => f.warehouseId === whFilter) : db.fba;
  res.json(list);
});

// 8b. Create FBA Shipment — multi-box packing list structure
app.post('/api/fba', (req, res) => {
  const { tracking, note, boxes } = req.body;
  // boxes is an array: [{dims:{l,w,h}, weight, contents:[{asin,sku,qty}]}]
  if (!tracking || !boxes || !Array.isArray(boxes) || boxes.length === 0) {
    return res.status(400).json({ error: "Thiếu thông tin bắt buộc (Shipment Name và danh sách thùng hàng)" });
  }

  const db = readDb();
  const shipmentId = "FBA-" + (db.fba.length + 1001);

  // Enrich each box and its contents
  const enrichedBoxes = [];
  const asinTotals = {}; // accumulate total per ASIN for stock deduction

  for (let bi = 0; bi < boxes.length; bi++) {
    const box = boxes[bi];
    const dims = box.dims || {};
    const contents = Array.isArray(box.contents) ? box.contents : [];
    const enrichedContents = [];

    for (const item of contents) {
      const asin = String(item.asin || '').toUpperCase().trim();
      if (!asin) continue;
      const qty = Number(item.qty || 0);
      if (qty <= 0) continue;

      const description = lookupDescription(asin, db.asinList);
      const sku = item.sku ? item.sku.trim() : lookupSku(asin, db.asinList);

      enrichedContents.push({ asin, sku, description, qty });

      // Accumulate for stock deduction
      asinTotals[asin] = (asinTotals[asin] || 0) + qty;
    }

    enrichedBoxes.push({
      boxNo: bi + 1,
      dims: { l: Number(dims.l || 0), w: Number(dims.w || 0), h: Number(dims.h || 0) },
      weight: box.weight || '',
      contents: enrichedContents
    });
  }

  if (enrichedBoxes.length === 0 || Object.keys(asinTotals).length === 0) {
    return res.status(400).json({ error: "Danh sách thùng trống hoặc không có sản phẩm hợp lệ" });
  }

  // Compute summary: unique ASINs with total qty
  const summary = Object.entries(asinTotals).map(([asin, totalQty]) => {
    const sku = lookupSku(asin, db.asinList);
    const description = lookupDescription(asin, db.asinList);
    return { asin, sku, description, totalQty };
  });

  // Deduct stock per ASIN
  for (const [asin, totalQty] of Object.entries(asinTotals)) {
    updateStock(asin,  totalQty,  "outbound", db);
  }

  const newFba = {
    id: shipmentId,
    date: getFormattedDate(),
    tracking: tracking.trim(),
    totalBoxes: enrichedBoxes.length,
    boxes: enrichedBoxes,
    summary, // [{asin, sku, description, totalQty}]
    status: "Chờ tạo Shipment",
    note: note || ''
  };

  db.fba.push(newFba);
  writeDb(db);

  res.json({ success: true, fba: newFba });
});

// 8c. Delete FBA Shipment
app.delete('/api/fba/:id', (req, res) => {
  const { id } = req.params;
  const db = readDb();
  
  const fbaIndex = db.fba.findIndex(f => f.id === id);
  if (fbaIndex === -1) return res.status(404).json({ error: "Không tìm thấy lô FBA" });

  const shipment = db.fba[fbaIndex];
  
  // Restore stock — new multi-box format uses summary[]
  if (Array.isArray(shipment.summary) && shipment.summary.length > 0) {
    shipment.summary.forEach(s => {
      updateStock(s.asin,  -s.totalQty,  "outbound", db);
    });
  } else if (Array.isArray(shipment.items)) {
    // Legacy: items[]
    shipment.items.forEach(item => {
      updateStock(item.asin,  -item.totalQty,  "outbound", db);
    });
  } else if (shipment.asin && shipment.qty) {
    // Oldest legacy flat
    updateStock(shipment.asin,  -shipment.qty,  "outbound", db);
  }

  db.fba.splice(fbaIndex, 1);
  writeDb(db);
  
  res.json({ success: true });
});

// 8d. Update FBA Shipment status (e.g. mark as Shipped)
app.patch('/api/fba/:id/status', (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  if (!status) return res.status(400).json({ error: 'Thiếu trạng thái' });

  const db = readDb();
  const shipment = db.fba.find(f => f.id === id);
  if (!shipment) return res.status(404).json({ error: 'Không tìm thấy lô FBA' });

  shipment.status = status;
  writeDb(db);
  res.json({ success: true });
});

// ==========================================
// 8. RA (RETAIL ARBITRAGE) ROUTES
// ==========================================

// 8a. Get RA Purchases — filtered by warehouse
app.get('/api/ra', requireAuth, (req, res) => {
  const db = readDb();
  const whFilter = getWarehouseFilter(req);
  const list = whFilter ? (db.ra || []).filter(r => r.warehouseId === whFilter) : (db.ra || []);
  res.json(list);
});

// 8b. Create RA Purchase
app.post('/api/ra', requireAuth, (req, res) => {
  const { date, buyer, store, storeAddress, asin, productId, pack, qtyNeeded, qtyBought, status, costUnit, note } = req.body;
  if (!buyer || !store || !asin || !qtyBought) {
    return res.status(400).json({ error: "Thiếu thông tin bắt buộc (Người mua, Cửa hàng, ASIN, Số lượng mua)" });
  }

  const db = readDb();
  const cleanAsin = asin.toUpperCase().trim();
  const description = lookupDescription(cleanAsin, db.asinList);

  const newRa = {
    id: "RA-" + ((db.ra || []).length + 1001),
    date: date || getFormattedDate(),
    buyer: buyer.trim(),
    store: store.trim().toUpperCase(),
    storeAddress: storeAddress || '',
    asin: cleanAsin,
    productName: description,
    productId: productId || '',
    pack: pack || '',
    qtyNeeded: Number(qtyNeeded) || 0,
    qtyBought: Number(qtyBought) || 0,
    status: status || "Đang chuyển về prep",
    costUnit: Number(costUnit) || 0,
    totalCost: (Number(costUnit) || 0) * (Number(qtyBought) || 0),
    receiptUrl: '',
    note: note || '',
    warehouseId: req.session ? req.session.warehouseId : (req.body.warehouseId || 'TX')
  };

  if (!db.ra) db.ra = [];
  db.ra.unshift(newRa); // Newest first

  // If status is "Đã về prep" or "Đã nhập kho", update stock (inbound)
  if (newRa.status === "Đã về prep" || newRa.status === "Đã nhập kho") {
    updateStock(cleanAsin,  newRa.qtyBought,  "inbound", db);
  }

  writeDb(db);
  res.json({ success: true, ra: newRa });
});

// 8c. Update RA Purchase
app.put('/api/ra/:id', (req, res) => {
  const { id } = req.params;
  const { date, buyer, store, storeAddress, asin, productId, pack, qtyNeeded, qtyBought, status, costUnit, note } = req.body;

  const db = readDb();
  if (!db.ra) db.ra = [];
  const raIndex = db.ra.findIndex(item => item.id === id);
  if (raIndex === -1) return res.status(404).json({ error: "Không tìm thấy đơn mua RA" });

  const order = db.ra[raIndex];
  const oldAsin = order.asin;
  const oldQtyBought = order.qtyBought || 0;
  const oldStatus = order.status;

  // Update fields
  order.date = date || order.date;
  order.buyer = buyer || order.buyer;
  order.store = store || order.store;
  order.storeAddress = storeAddress || order.storeAddress;
  order.asin = asin ? asin.toUpperCase().trim() : order.asin;
  order.productName = lookupDescription(order.asin, db.asinList);
  order.productId = productId !== undefined ? productId : order.productId;
  order.pack = pack !== undefined ? pack : order.pack;
  order.qtyNeeded = qtyNeeded !== undefined ? Number(qtyNeeded) : order.qtyNeeded;
  order.qtyBought = qtyBought !== undefined ? Number(qtyBought) : order.qtyBought;
  order.status = status || order.status;
  order.costUnit = costUnit !== undefined ? Number(costUnit) : order.costUnit;
  order.totalCost = order.costUnit * order.qtyBought;
  order.note = note !== undefined ? note : order.note;

  // Handle stock updates
  const isNowInbound = (order.status === "Đã về prep" || order.status === "Đã nhập kho");
  const wasInbound = (oldStatus === "Đã về prep" || oldStatus === "Đã nhập kho");

  if (isNowInbound && !wasInbound) {
    // Just became inbound
    updateStock(order.asin,  order.qtyBought,  "inbound", db);
  } else if (!isNowInbound && wasInbound) {
    // Reverted from inbound
    updateStock(oldAsin,  -oldQtyBought,  "inbound", db);
  } else if (isNowInbound && wasInbound) {
    // Both were inbound, update the difference (also handles ASIN change)
    if (oldAsin !== order.asin) {
      updateStock(oldAsin,  -oldQtyBought,  "inbound", db);
      updateStock(order.asin,  order.qtyBought,  "inbound", db);
    } else {
      const diff = order.qtyBought - oldQtyBought;
      if (diff !== 0) {
        updateStock(order.asin,  diff,  "inbound", db);
      }
    }
  }

  writeDb(db);
  res.json({ success: true, ra: order });
});

// 8d. Delete RA Purchase
app.delete('/api/ra/:id', (req, res) => {
  const { id } = req.params;
  const db = readDb();
  if (!db.ra) db.ra = [];

  const raIndex = db.ra.findIndex(item => item.id === id);
  if (raIndex === -1) return res.status(404).json({ error: "Không tìm thấy đơn mua RA" });

  const order = db.ra[raIndex];
  // Deduct from stock if it was counted as inbound
  if (order.status === "Đã về prep" || order.status === "Đã nhập kho") {
    updateStock(order.asin,  -order.qtyBought,  "inbound", db);
  }

  db.ra.splice(raIndex, 1);
  writeDb(db);
  res.json({ success: true });
});

// 8e. Upload Receipt for RA Purchase
app.post('/api/ra/:id/upload-receipt', upload.single('receipt'), (req, res) => {
  try {
    const { id } = req.params;
    if (!req.file) return res.status(400).json({ error: 'Không tìm thấy file hóa đơn được upload' });

    const db = readDb();
    if (!db.ra) db.ra = [];
    const order = db.ra.find(item => item.id === id);
    if (!order) {
      fs.unlinkSync(req.file.path);
      return res.status(404).json({ error: 'Không tìm thấy đơn mua RA' });
    }

    // Save file path
    order.receiptUrl = `/uploads/${req.file.filename}`;
    writeDb(db);

    res.json({ success: true, receiptUrl: order.receiptUrl, message: 'Đã tải lên hóa đơn thành công!' });
  } catch (err) {
    console.error('❌ Receipt upload error:', err);
    if (req.file) try { fs.unlinkSync(req.file.path); } catch (_) {}
    res.status(500).json({ error: 'Lỗi xử lý file hóa đơn: ' + err.message });
  }
});

// 8f. Export RA Purchases (CSV)
app.get('/api/export-ra', (req, res) => {
  const db = readDb();
  // Include UTF-8 BOM
  let csv = '\uFEFFNgày mua,Người mua,Cửa hàng,Địa chỉ,ASIN,Tên sản phẩm,Mã vạch (UPC),Quy cách,Số lượng cần,Số lượng mua,Giá/Đơn vị,Tổng chi,Trạng thái kho,Ghi chú\n';
  
  (db.ra || []).forEach(item => {
    const buyerEscaped = `"${(item.buyer || '').replace(/"/g, '""')}"`;
    const storeEscaped = `"${(item.store || '').replace(/"/g, '""')}"`;
    const addrEscaped = `"${(item.storeAddress || '').replace(/"/g, '""')}"`;
    const nameEscaped = `"${(item.productName || '').replace(/"/g, '""')}"`;
    const packEscaped = `"${(item.pack || '').replace(/"/g, '""')}"`;
    const noteEscaped = `"${(item.note || '').replace(/"/g, '""')}"`;
    
    csv += `${item.date || ''},${buyerEscaped},${storeEscaped},${addrEscaped},${item.asin},${nameEscaped},"${item.productId || ''}",${packEscaped},${item.qtyNeeded || 0},${item.qtyBought || 0},${item.costUnit || 0},${item.totalCost || 0},"${item.status || ''}",${noteEscaped}\n`;
  });
  
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename=RA_Texas_Purchases_' + getFormattedDate().replace(/\//g, '-') + '.csv');
  res.status(200).send(csv);
});


// 9d. Download Raw JSON Database Backup
app.get('/api/backup/download', (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', 'attachment; filename=TGB_Prep_Database_Backup_' + getFormattedDate().replace(/\//g, '-') + '.json');
  res.sendFile(DB_PATH);
});


// 9. Export Stock Report (CSV)
app.get('/api/export-stock', (req, res) => {
  const db = readDb();
  // Include UTF-8 BOM (\uFEFF) to display Vietnamese characters correctly in Excel
  let csv = '\uFEFFDate,ASIN,SKU,Description,Last Updated,Inbound Qty,Outbound Qty,Current Stock\n';
  
  db.stock.forEach(item => {
    const currentStock = Math.max(0, item.inboundQty - item.outboundQty);
    const descEscaped = `"${(item.description || '').replace(/"/g, '""')}"`;
    csv += `${item.date || item.lastUpdated},${item.asin},"${item.sku || ''}",${descEscaped},${item.lastUpdated},${item.inboundQty},${item.outboundQty},${currentStock}\n`;
  });
  
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename=Stock_Report_' + getFormattedDate().replace(/\//g, '-') + '.csv');
  res.status(200).send(csv);
});

// 9b. Export FBA Shipments Report (CSV)
app.get('/api/export-fba', (req, res) => {
  const db = readDb();
  // Include UTF-8 BOM to display Vietnamese characters correctly in Excel
  let csv = '\uFEFFNgày xuất,Shipment ID / Tracking,Tổng thùng,Cân nặng,ASIN,SKU,Mô tả sản phẩm,Số lượng/thùng,Tổng số lượng,Trạng thái,Ghi chú\n';
  
  (db.fba || []).forEach(shipment => {
    const trackingEscaped = `"${(shipment.tracking || '').replace(/"/g, '""')}"`;
    const weightEscaped = `"${(shipment.weight || '').replace(/"/g, '""')}"`;
    const statusEscaped = `"${(shipment.status || '').replace(/"/g, '""')}"`;
    const noteEscaped = `"${(shipment.note || '').replace(/"/g, '""')}"`;
    
    if (Array.isArray(shipment.items) && shipment.items.length > 0) {
      shipment.items.forEach(item => {
        const descEscaped = `"${(item.description || '').replace(/"/g, '""')}"`;
        csv += `${shipment.date || ''},${trackingEscaped},${shipment.boxes || 1},${weightEscaped},${item.asin},"${item.sku || ''}",${descEscaped},${item.qtyPerBox || 0},${item.totalQty || 0},${statusEscaped},${noteEscaped}\n`;
      });
    } else {
      // Legacy support
      const descEscaped = `"${(shipment.description || '').replace(/"/g, '""')}"`;
      csv += `${shipment.date || ''},${trackingEscaped},${shipment.boxes || 1},${weightEscaped},${shipment.asin || ''},"${shipment.sku || ''}",${descEscaped},${shipment.qtyPerBox || 0},${shipment.qty || 0},${statusEscaped},${noteEscaped}\n`;
    }
  });
  
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename=FBA_Shipments_' + getFormattedDate().replace(/\//g, '-') + '.csv');
  res.status(200).send(csv);
});

// 9c. Export FBM History Report (CSV)
app.get('/api/export-fbm', (req, res) => {
  const db = readDb();
  // Include UTF-8 BOM to display Vietnamese characters correctly in Excel
  let csv = '\uFEFFSTT,Ngày xuất,Mã Order,Tên KH,ASIN,SKU,Mô tả sản phẩm,Số lượng,Trạng thái,Mã vận đơn FBM (Tracking),Ghi chú\n';
  
  (db.fbm || []).forEach((item, index) => {
    const orderNumEscaped = `"${(item.orderNumber || '').replace(/"/g, '""')}"`;
    const custEscaped = `"${(item.customerName || '').replace(/"/g, '""')}"`;
    const descEscaped = `"${(item.description || '').replace(/"/g, '""')}"`;
    const trackingFormatted = (item.tracking || '').split(/[\r\n,]+/).map(t => t.trim()).filter(Boolean).join(' | ');
    const trackingEscaped = `"${trackingFormatted.replace(/"/g, '""')}"`;
    const noteEscaped = `"${(item.note || '').replace(/"/g, '""')}"`;
    
    csv += `${index + 1},${item.date || ''},${orderNumEscaped},${custEscaped},${item.asin},"${item.sku || ''}",${descEscaped},${item.qty || 0},"${item.status || ''}",${trackingEscaped},${noteEscaped}\n`;
  });
  
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename=FBM_History_' + getFormattedDate().replace(/\//g, '-') + '.csv');
  res.status(200).send(csv);
});

// Start Server
app.listen(PORT, () => {
  console.log(`=================================================`);
  console.log(`🚀 Prep Inventory Dashboard Server is running!`);
  console.log(`🌐 Local Web UI: http://localhost:${PORT}`);
  console.log(`🤖 Bot Webhook Target: http://localhost:${PORT}/api/webhook`);
  console.log(`=================================================`);

  // Initial database backup on startup
  backupDatabase();

  // Start-up sync (after 5s)
  setTimeout(() => {
    syncTrackingWithAfterShip();
  }, 5000);

  // Sync every 4 hours
  setInterval(() => {
    syncTrackingWithAfterShip();
  }, 4 * 60 * 60 * 1000);
});
