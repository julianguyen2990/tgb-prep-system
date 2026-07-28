// AMZ VeeFood — TGB Prep Multi-Warehouse Dashboard v6.0
// =============================================
// AUTH SESSION MANAGEMENT
// =============================================
const AUTH = {
  token: localStorage.getItem('tgb_token'),
  user: JSON.parse(localStorage.getItem('tgb_user') || 'null'),
  // For admin: selected warehouse filter
  adminWarehouse: localStorage.getItem('tgb_admin_warehouse') || '',

  headers() {
    return {
      'Content-Type': 'application/json',
      'Authorization': this.token ? `Bearer ${this.token}` : ''
    };
  },

  logout() {
    if (this.token) {
      fetch('/api/auth/logout', { method: 'POST', headers: { 'Authorization': `Bearer ${this.token}` } }).catch(() => {});
    }
    localStorage.removeItem('tgb_token');
    localStorage.removeItem('tgb_user');
    localStorage.removeItem('tgb_admin_warehouse');
    window.location.href = '/login.html';
  },

  // Returns query string for warehouse filter
  whQuery() {
    if (!this.user) return '';
    if (this.user.role === 'admin') {
      return this.adminWarehouse ? `?warehouse=${this.adminWarehouse}` : '';
    }
    return this.user.warehouseId ? `?warehouse=${this.user.warehouseId}` : '';
  },

  // For POST body: inject warehouseId
  whBody(body = {}) {
    if (!this.user) return body;
    const wh = this.user.role === 'admin'
      ? (this.adminWarehouse || null)
      : this.user.warehouseId;
    return { ...body, warehouseId: wh };
  }
};

// Auth-aware fetch wrapper
async function authFetch(url, options = {}) {
  const headers = { ...AUTH.headers(), ...(options.headers || {}) };
  // Remove Content-Type for FormData (let browser set it)
  if (options.body instanceof FormData) delete headers['Content-Type'];
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) {
    AUTH.logout();
    throw new Error('Session expired');
  }
  return res;
}

// Immediate auth check before rendering
if (!localStorage.getItem('tgb_token')) {
  window.location.href = '/login.html';
}

// Redirect to login if not authenticated
async function checkAuth() {
  const token = localStorage.getItem('tgb_token');
  if (!token) {
    window.location.href = '/login.html';
    return false;
  }
  try {
    const res = await fetch('/api/auth/me', { headers: { 'Authorization': `Bearer ${token}` } });
    if (!res.ok) {
      AUTH.logout();
      return false;
    }
    const me = await res.json();
    AUTH.user = me;
    localStorage.setItem('tgb_user', JSON.stringify(me));
    return true;
  } catch(e) {
    AUTH.logout();
    return false;
  }
}

// Render user/warehouse info in the topbar
function renderAuthUI() {
  const user = AUTH.user;
  if (!user) return;

  // User display name
  const nameEl = document.getElementById('user-display-name');
  const roleEl = document.getElementById('user-role-label');
  if (nameEl) nameEl.textContent = user.displayName || user.username;
  if (roleEl) roleEl.textContent = user.role === 'admin' ? '👑 Admin / Boss' : '🏢 Quản lý kho';

  // Warehouse badge in topbar
  const whDot = document.getElementById('wh-dot-topbar');
  const whName = document.getElementById('wh-name-topbar');
  const whBadgeSidebar = document.getElementById('wh-badge-sidebar');
  const sidebarUserInfo = document.getElementById('sidebar-user-info');

  if (user.role === 'admin') {
    const selectedWh = AUTH.adminWarehouse;
    const whColor = selectedWh ? (user.warehouseColor || '#6366f1') : '#6366f1';
    const whLabel = selectedWh ? `Kho ${selectedWh}` : 'Tất cả kho';
    if (whDot) whDot.style.background = whColor;
    if (whName) whName.textContent = whLabel;
    if (whBadgeSidebar) { whBadgeSidebar.textContent = whLabel; whBadgeSidebar.style.background = 'rgba(99,102,241,0.2)'; whBadgeSidebar.style.color = '#818cf8'; }
    if (sidebarUserInfo) sidebarUserInfo.textContent = `${user.displayName} · Admin`;

    // Show admin warehouse switcher
    const switcher = document.getElementById('admin-wh-switcher');
    if (switcher) {
      switcher.style.display = 'block';
      // Load warehouses into select
      loadWarehousesForAdmin();
    }

    // Show admin-only nav items
    document.querySelectorAll('.admin-only').forEach(el => el.style.display = 'flex');
  } else {
    const whColor = user.warehouseColor || '#10b981';
    if (whDot) whDot.style.background = whColor;
    if (whName) whName.textContent = user.warehouseName || user.warehouseId;
    if (whBadgeSidebar) {
      whBadgeSidebar.textContent = user.warehouseName || user.warehouseId;
      whBadgeSidebar.style.background = `${whColor}22`;
      whBadgeSidebar.style.color = whColor;
    }
    if (sidebarUserInfo) sidebarUserInfo.textContent = `${user.displayName} · ${user.warehouseName || user.warehouseId}`;
  }

  // Logout button
  const btnLogout = document.getElementById('btn-logout');
  if (btnLogout) {
    btnLogout.addEventListener('click', () => {
      if (confirm('Xác nhận đăng xuất?')) AUTH.logout();
    });
  }
}

async function loadWarehousesForAdmin() {
  try {
    const res = await authFetch('/api/warehouses');
    const warehouses = await res.json();
    const select = document.getElementById('admin-wh-select');
    if (!select) return;
    select.innerHTML = '<option value="">🏢 Tất cả kho</option>';
    warehouses.forEach(wh => {
      const opt = document.createElement('option');
      opt.value = wh.id;
      opt.textContent = `${wh.name} (${wh.id})`;
      if (AUTH.adminWarehouse === wh.id) opt.selected = true;
      select.appendChild(opt);
    });
    select.addEventListener('change', () => {
      AUTH.adminWarehouse = select.value;
      localStorage.setItem('tgb_admin_warehouse', select.value);
      renderAuthUI();
      // Reload data with new warehouse filter
      window._fetchData && window._fetchData();
    });
  } catch(e) { console.warn('Could not load warehouses', e); }
}

document.addEventListener('DOMContentLoaded', async () => {
  // Auth check first
  const isAuthed = await checkAuth();
  if (!isAuthed) return;
  renderAuthUI();

  // Navigation State
  let activeTab = 'overview';
  let activeSubtab = 'fbm';
  let currentStockSubtab = 'physical'; // 'physical' = Kho TGB, 'virtual' = Kho ASIN Amazon

  // Stock Subtab DOM Elements
  const btnStockSubtabPhysical = document.getElementById('stock-subtab-physical');
  const btnStockSubtabVirtual = document.getElementById('stock-subtab-virtual');
  const cntPhysicalBadge = document.getElementById('cnt-physical-badge');
  const cntVirtualBadge = document.getElementById('cnt-virtual-badge');

  function updateStockSubtabUI() {
    if (btnStockSubtabPhysical) {
      if (currentStockSubtab === 'physical') {
        btnStockSubtabPhysical.style.background = 'var(--primary-gradient)';
        btnStockSubtabPhysical.style.color = '#fff';
        btnStockSubtabPhysical.classList.add('active');
      } else {
        btnStockSubtabPhysical.style.background = 'rgba(255,255,255,0.05)';
        btnStockSubtabPhysical.style.color = 'var(--text-dark)';
        btnStockSubtabPhysical.classList.remove('active');
      }
    }

    if (btnStockSubtabVirtual) {
      if (currentStockSubtab === 'virtual') {
        btnStockSubtabVirtual.style.background = 'var(--primary-gradient)';
        btnStockSubtabVirtual.style.color = '#fff';
        btnStockSubtabVirtual.classList.add('active');
      } else {
        btnStockSubtabVirtual.style.background = 'rgba(255,255,255,0.05)';
        btnStockSubtabVirtual.style.color = 'var(--text-dark)';
        btnStockSubtabVirtual.classList.remove('active');
      }
    }
  }

  if (btnStockSubtabPhysical) {
    btnStockSubtabPhysical.addEventListener('click', () => {
      currentStockSubtab = 'physical';
      updateStockSubtabUI();
      renderStock();
    });
  }

  if (btnStockSubtabVirtual) {
    btnStockSubtabVirtual.addEventListener('click', () => {
      currentStockSubtab = 'virtual';
      updateStockSubtabUI();
      renderStock();
    });
  }
  
  // Data cache
  let products = [];
  let productMappings = [];
  let purchasing = [];
  let fbm = [];
  let fba = [];
  let ra = [];

  // DOM Elements
  const navItems = document.querySelectorAll('.nav-item');
  const tabViews = document.querySelectorAll('.tab-view');
  const currentTabTitle = document.getElementById('current-tab-title');
  const currentTabSubtitle = document.getElementById('current-tab-subtitle');
  
  // Stats Elements
  const statTotalAsins = document.getElementById('stat-total-asins');
  const statTotalStock = document.getElementById('stat-total-stock');
  const statPendingOrders = document.getElementById('stat-pending-orders');
  const statMismatchCount = document.getElementById('stat-mismatch-count');
  const mismatchBadgeCount = document.getElementById('mismatch-badge-count');
  const mismatchStatCard = document.getElementById('mismatch-stat-card');

  // Search Elements
  const searchStock = document.getElementById('search-stock');
  const searchPo = document.getElementById('search-po');
  const searchPurchasing = document.getElementById('search-purchasing');
  const searchFbm = document.getElementById('search-fbm');
  const searchFba = document.getElementById('search-fba');
  const searchRa = document.getElementById('search-ra');

  // Forms
  const formAddProduct = document.getElementById('form-add-product');
  const formAddOrder = document.getElementById('form-add-order');
  const selectOrderAsin = document.getElementById('order-asin');
  const formAddFbm = document.getElementById('form-add-fbm');
  const formAddRa = document.getElementById('form-add-ra');

  // Modals
  const modalAddProduct = document.getElementById('modal-add-product');
  const btnAddProduct = document.getElementById('btn-add-product');
  const btnCloseModal = document.getElementById('btn-close-modal');
  const btnCancelModal = document.getElementById('btn-cancel-modal');
  
  // Edit Order Modal
  const modalEditOrder = document.getElementById('modal-edit-order');
  const btnCloseEditOrder = document.getElementById('btn-close-edit-order');
  const btnCancelEditOrder = document.getElementById('btn-cancel-edit-order');
  const formEditOrder = document.getElementById('form-edit-order');

  // Edit RA Modal
  const modalEditRa = document.getElementById('modal-edit-ra');
  const btnCloseEditRa = document.getElementById('btn-close-edit-ra');
  const btnCancelEditRa = document.getElementById('btn-cancel-edit-ra');
  const formEditRa = document.getElementById('form-edit-ra');

  // FBA Modal
  const modalAddFba = document.getElementById('modal-add-fba');
  const btnAddFba = document.getElementById('btn-add-fba');
  const btnCloseFbaModal = document.getElementById('btn-close-fba-modal');
  const btnCancelFbaModal = document.getElementById('btn-cancel-fba-modal');
  const formAddFba = document.getElementById('form-add-fba');
  const btnFbaAddItemRow = document.getElementById('btn-fba-add-item-row');
  const fbaItemsContainer = document.getElementById('fba-items-container');

  // CSV Import
  const btnImportCsv = document.getElementById('btn-import-csv');

  // Export
  const btnExport = document.getElementById('btn-export');
  const btnExportFba = document.getElementById('btn-export-fba');
  const btnExportFbm = document.getElementById('btn-export-fbm');
  const btnExportRa = document.getElementById('btn-export-ra');

  // Subtabs
  const subTabItems = document.querySelectorAll('.sub-tab-item');
  const subtabViews = document.querySelectorAll('.subtab-view');

  // Init Lucide Icons
  lucide.createIcons();

  // Tab switching
  navItems.forEach(item => {
    item.addEventListener('click', () => {
      const tabId = item.getAttribute('data-tab');
      switchTab(tabId);
    });
  });

  function switchTab(tabId) {
    activeTab = tabId;
    navItems.forEach(i => i.classList.remove('active'));
    tabViews.forEach(v => v.classList.remove('active'));

    const activeNav = document.querySelector(`.nav-item[data-tab="${tabId}"]`);
    if (activeNav) activeNav.classList.add('active');

    const activeView = document.getElementById(`view-${tabId}`);
    if (activeView) activeView.classList.add('active');

    // Update Titles
    if (tabId === 'overview') {
      currentTabTitle.innerText = "Tổng quan hệ thống";
      currentTabSubtitle.innerText = "Theo dõi trạng thái kho hàng, nhập/xuất thực tế.";
    } else if (tabId === 'stock') {
      currentTabTitle.innerText = "Tồn kho thực tế (Stock)";
      currentTabSubtitle.innerText = "Danh sách ASIN và số lượng hàng đang lưu tại kho Prep.";
    } else if (tabId === 'purchasing') {
      currentTabTitle.innerText = "Đơn mua đặt hàng (Inbound)";
      currentTabSubtitle.innerText = "Quản lý mã vận đơn (Tracking), đối chiếu số lượng đặt hàng với thực tế nhận.";
    } else if (tabId === 'fbm') {
      currentTabTitle.innerText = "Đơn lẻ FBM (BM)";
      currentTabSubtitle.innerText = "Nhật ký xuất hàng lẻ trực tiếp cho khách hàng lẻ.";
    } else if (tabId === 'fba') {
      currentTabTitle.innerText = "Gửi lô FBA";
      currentTabSubtitle.innerText = "Nhật ký xuất hàng lô lớn gửi lên các kho của Amazon FBA.";
    } else if (tabId === 'ra') {
      currentTabTitle.innerText = "Mua hàng RA (Texas)";
      currentTabSubtitle.innerText = "Quản lý mua hàng tại cửa hàng (Retail Arbitrage) từ team Texas.";
    }

    fetchData();
  }

  // Subtab switching
  subTabItems.forEach(item => {
    item.addEventListener('click', () => {
      const subtabId = item.getAttribute('data-subtab');
      switchSubtab(subtabId);
    });
  });

  function switchSubtab(subtabId) {
    activeSubtab = subtabId;
    subTabItems.forEach(i => i.classList.remove('active'));
    subtabViews.forEach(v => v.classList.remove('active'));

    const activeNav = document.querySelector(`.sub-tab-item[data-subtab="${subtabId}"]`);
    if (activeNav) activeNav.classList.add('active');

    const activeView = document.getElementById(`subview-${subtabId}`);
    if (activeView) activeView.classList.add('active');
  }

  // Modal actions for Product Creation (Dual-Mode: Physical TGB vs Virtual ASIN)
  let modalProductMode = 'physical';

  const toggleModalPhysical = document.getElementById('toggle-modal-physical');
  const toggleModalVirtual = document.getElementById('toggle-modal-virtual');
  const physicalLinkedContainer = document.getElementById('physical-linked-asins-container');
  const virtualMappingContainer = document.getElementById('virtual-mapping-container');

  const lblProductCode = document.getElementById('lbl-product-code');
  const lblProductSku = document.getElementById('lbl-product-sku');
  const lblProductDesc = document.getElementById('lbl-product-desc');
  const btnSubmitProduct = document.getElementById('btn-submit-product');

  function setModalProductMode(mode) {
    modalProductMode = mode;
    if (mode === 'physical') {
      if (toggleModalPhysical) {
        toggleModalPhysical.style.background = 'var(--primary-gradient)';
        toggleModalPhysical.style.color = '#fff';
      }
      if (toggleModalVirtual) {
        toggleModalVirtual.style.background = 'transparent';
        toggleModalVirtual.style.color = 'var(--text-muted)';
      }
      const titleEl = document.getElementById('modal-product-title');
      if (titleEl) titleEl.innerText = '📦 Tạo / Sửa Mã Kho TGB (Nhập Mua)';
      if (lblProductCode) lblProductCode.innerText = 'Mã Kho TGB (Mã Sản Phẩm Nhập Mua)';
      if (lblProductSku) lblProductSku.innerText = 'Mã Barcode / SKU Phụ (Không bắt buộc)';
      if (lblProductDesc) lblProductDesc.innerText = 'Mô tả Sản phẩm Thực tế (Mua về kho)';
      if (document.getElementById('product-asin')) document.getElementById('product-asin').placeholder = 'Ví dụ: CRAYON-24 hoặc STUR-STRAWBERRY-1PK';
      if (document.getElementById('product-desc')) document.getElementById('product-desc').placeholder = 'Nhập tên / quy cách sản phẩm thực tế (Ví dụ: Bút màu Crayola 24 cây)...';

      if (physicalLinkedContainer) physicalLinkedContainer.style.display = 'block';
      if (virtualMappingContainer) virtualMappingContainer.style.display = 'none';
      if (btnSubmitProduct) btnSubmitProduct.innerText = 'Lưu Mã Kho TGB';

      document.getElementById('product-parent-asin').value = '';
      document.getElementById('product-multiplier').value = '1';

      initTempLinkedAsins();
    } else {
      if (toggleModalVirtual) {
        toggleModalVirtual.style.background = 'var(--primary-gradient)';
        toggleModalVirtual.style.color = '#fff';
      }
      if (toggleModalPhysical) {
        toggleModalPhysical.style.background = 'transparent';
        toggleModalPhysical.style.color = 'var(--text-muted)';
      }
      const titleEl = document.getElementById('modal-product-title');
      if (titleEl) titleEl.innerText = '🏷️ Tạo / Sửa Mã ASIN Amazon (Bán Hàng)';
      if (lblProductCode) lblProductCode.innerText = 'Mã ASIN Amazon (Mã Bán Hàng)';
      if (lblProductSku) lblProductSku.innerText = 'Mã SKU Amazon (Seller SKU)';
      if (lblProductDesc) lblProductDesc.innerText = 'Mô tả Sản phẩm Amazon (AMZ Title)';
      if (document.getElementById('product-asin')) document.getElementById('product-asin').placeholder = 'Ví dụ: B0G75ZP7L4';
      if (document.getElementById('product-desc')) document.getElementById('product-desc').placeholder = 'Nhập tên sản phẩm hiển thị trên Amazon...';

      if (physicalLinkedContainer) physicalLinkedContainer.style.display = 'none';
      if (virtualMappingContainer) virtualMappingContainer.style.display = 'block';
      if (btnSubmitProduct) btnSubmitProduct.innerText = 'Lưu Mã ASIN Amazon';
    }
  }

  let tempLinkedAsins = [];

  function initTempLinkedAsins(code) {
    const currentCode = (code || document.getElementById('product-asin').value || '').toUpperCase().trim();
    if (!currentCode) {
      tempLinkedAsins = [];
    } else {
      tempLinkedAsins = (productMappings || [])
        .filter(p => p.parentAsin && p.parentAsin.toUpperCase().trim() === currentCode)
        .map(c => ({
          asin: c.asin,
          sku: c.sku || '',
          description: c.description || '',
          multiplier: c.multiplier || 1
        }));
    }
    renderLinkedAsins();
  }

  function renderLinkedAsins() {
    const listEl = document.getElementById('linked-asins-list');
    if (!listEl) return;
    const currentCode = document.getElementById('product-asin').value.toUpperCase().trim();
    if (!currentCode) {
      listEl.innerHTML = '<em style="color: var(--text-dark);">Nhập Mã Kho TGB ở trên để bắt đầu gán liên kết ASIN Amazon.</em>';
      return;
    }
    if (tempLinkedAsins.length === 0) {
      listEl.innerHTML = `<em style="color: var(--text-dark);">Chưa có ASIN Amazon nào liên kết đến Mã Kho TGB <strong>${currentCode}</strong>. Sử dụng khung chọn ở trên để thêm ASIN.</em>`;
    } else {
      listEl.innerHTML = tempLinkedAsins.map(c => `
        <div style="display: flex; justify-content: space-between; align-items: center; padding: 6px 8px; border-bottom: 1px solid rgba(255,255,255,0.08); background: rgba(255,255,255,0.02); border-radius: 4px; margin-bottom: 4px;">
          <div style="flex: 1; overflow: hidden; text-overflow: ellipsis; padding-right: 8px;">
            <strong style="color: #10b981; font-family: monospace;">${c.asin}</strong>
            ${c.sku ? `<span style="font-size: 11px; color: var(--warning); margin-left: 6px;">(${c.sku})</span>` : ''}
            <div style="font-size: 11px; color: var(--text-muted); text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">${c.description || 'ASIN Amazon'}</div>
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            <span class="badge warning" style="font-size: 10px; font-weight: 600;">Pack x${c.multiplier}</span>
            <button type="button" class="btn-remove-link" data-asin="${c.asin}" style="background: none; border: none; color: var(--danger); cursor: pointer; font-size: 14px; padding: 2px 4px;" title="Hủy liên kết">🗑</button>
          </div>
        </div>
      `).join('');

      listEl.querySelectorAll('.btn-remove-link').forEach(btn => {
        btn.addEventListener('click', () => {
          const targetAsin = btn.getAttribute('data-asin');
          tempLinkedAsins = tempLinkedAsins.filter(a => a.asin.toUpperCase() !== targetAsin.toUpperCase());
          renderLinkedAsins();
        });
      });
    }
  }

  const btnAddAmazonLink = document.getElementById('btn-add-amazon-link');
  if (btnAddAmazonLink) {
    btnAddAmazonLink.addEventListener('click', () => {
      const inputAsinEl = document.getElementById('link-amazon-asin-input');
      const inputMultEl = document.getElementById('link-amazon-multiplier-input');
      if (!inputAsinEl) return;

      const rawAsin = inputAsinEl.value.toUpperCase().trim();
      if (!rawAsin) {
        alert('Vui lòng nhập hoặc chọn mã ASIN Amazon');
        return;
      }

      const mult = Number(inputMultEl ? inputMultEl.value : 1) || 1;
      const match = (productMappings || []).find(p => p.asin.toUpperCase().trim() === rawAsin);

      const existingIndex = tempLinkedAsins.findIndex(a => a.asin.toUpperCase().trim() === rawAsin);
      if (existingIndex !== -1) {
        tempLinkedAsins[existingIndex].multiplier = mult;
      } else {
        tempLinkedAsins.push({
          asin: rawAsin,
          sku: match ? match.sku || '' : '',
          description: match ? match.description || '' : 'ASIN Amazon',
          multiplier: mult
        });
      }

      inputAsinEl.value = '';
      if (inputMultEl) inputMultEl.value = '1';
      renderLinkedAsins();
    });
  }

  if (toggleModalPhysical) toggleModalPhysical.addEventListener('click', () => setModalProductMode('physical'));
  if (toggleModalVirtual) toggleModalVirtual.addEventListener('click', () => setModalProductMode('virtual'));

  if (document.getElementById('product-asin')) {
    document.getElementById('product-asin').addEventListener('input', () => {
      if (modalProductMode === 'physical') initTempLinkedAsins();
    });
  }

  const openAddProductModal = (defaultMode = null) => {
    const targetMode = defaultMode || (activeSubtab === 'virtual' ? 'virtual' : 'physical');
    setModalProductMode(targetMode);
    document.getElementById('product-asin').value = '';
    document.getElementById('product-asin').readOnly = false;
    document.getElementById('product-sku').value = '';
    document.getElementById('product-desc').value = '';
    document.getElementById('product-parent-asin').value = '';
    document.getElementById('product-multiplier').value = 1;
    modalAddProduct.classList.add('active');
  };

  if (btnAddProduct) {
    btnAddProduct.addEventListener('click', () => openAddProductModal());
  }

  const btnQuickAddProduct = document.getElementById('btn-quick-add-product');
  if (btnQuickAddProduct) {
    btnQuickAddProduct.addEventListener('click', () => openAddProductModal('physical'));
  }
  
  const closeModal = () => modalAddProduct.classList.remove('active');
  if (btnCloseModal) btnCloseModal.addEventListener('click', closeModal);
  if (btnCancelModal) btnCancelModal.addEventListener('click', closeModal);

  // Refresh button
  const btnRefresh = document.getElementById('btn-refresh');
  if (btnRefresh) {
    btnRefresh.addEventListener('click', () => {
      btnRefresh.classList.add('spin');
      fetchData();
      setTimeout(() => btnRefresh.classList.remove('spin'), 1000);
    });
  }

  const closeEditOrderModal = () => modalEditOrder.classList.remove('active');
  if (btnCloseEditOrder) btnCloseEditOrder.addEventListener('click', closeEditOrderModal);
  if (btnCancelEditOrder) btnCancelEditOrder.addEventListener('click', closeEditOrderModal);

  // Fetch all dashboard data
  async function fetchData() {
    const wq = AUTH.whQuery(); // e.g. '?warehouse=TX' or ''
    try {
      // 1. Stats
      const resStats = await authFetch(`/api/stats${wq}`);
      const stats = await resStats.json();
      if (statTotalAsins) statTotalAsins.innerText = stats.totalAsins || 0;
      if (statTotalStock) statTotalStock.innerText = stats.totalStockItems || 0;
      if (statPendingOrders) statPendingOrders.innerText = stats.pendingOrders || 0;
      if (statMismatchCount) statMismatchCount.innerText = stats.mismatches || 0;
      if (mismatchBadgeCount) mismatchBadgeCount.innerText = `${stats.mismatches || 0} đơn cần xử lý`;

      if (mismatchStatCard) {
        if (stats.mismatches > 0) {
          mismatchStatCard.classList.add('pulse-alert');
        } else {
          mismatchStatCard.classList.remove('pulse-alert');
        }
      }

      // Fetch reference product mappings (shared catalog — no warehouse filter)
      const resMappings = await authFetch('/api/products/mappings');
      productMappings = await resMappings.json();
      window.productMappings = productMappings;
      populateAsinSelect();

      // 2. Fetch specific tab data (all warehouse-scoped)
      if (activeTab === 'overview') {
        const resPurchasing = await authFetch(`/api/purchasing${wq}`);
        purchasing = await resPurchasing.json();
        renderMismatches();
      } else if (activeTab === 'stock') {
        const resProducts = await authFetch(`/api/products${wq}`);
        products = await resProducts.json();
        renderStock();
      } else if (activeTab === 'purchasing') {
        const resPurchasing = await authFetch(`/api/purchasing${wq}`);
        purchasing = await resPurchasing.json();
        renderPo();
        renderPurchasing();
      } else if (activeTab === 'fbm') {
        const resFbm = await authFetch(`/api/fbm${wq}`);
        fbm = await resFbm.json();
        renderFbm();
      } else if (activeTab === 'fba') {
        const resFba = await authFetch(`/api/fba${wq}`);
        fba = await resFba.json();
        renderFba();
      } else if (activeTab === 'ra') {
        const resRa = await authFetch(`/api/ra${wq}`);
        ra = await resRa.json();
        renderRa();
      }

    } catch (err) {
      if (err.message !== 'Session expired') {
        console.error("Error fetching dashboard data:", err);
      }
    }
  }

  // Expose globally for admin warehouse switcher
  window._fetchData = fetchData;


  // Populate datalist in Purchase Order and FBM Forms using reference mappings
  function populateAsinSelect() {
    // PO datalist — prioritize physical items (!p.parentAsin)
    const datalist = document.getElementById('asin-list-data');
    if (datalist) {
      datalist.innerHTML = '';
      const seenAsins = new Set();
      // Physical items first
      const sorted = [...productMappings].sort((a, b) => (a.parentAsin ? 1 : 0) - (b.parentAsin ? 1 : 0));
      sorted.forEach(p => {
        const cleanAsin = p.asin.toUpperCase().trim();
        if (seenAsins.has(cleanAsin)) return;
        seenAsins.add(cleanAsin);
        
        const option = document.createElement('option');
        option.value = p.asin;
        const tag = p.parentAsin ? `[🏷️ ASIN Amazon → ${p.parentAsin}]` : `[📦 Mã Kho TGB]`;
        option.innerText = `${tag} ${p.description.substring(0, 50)}${p.description.length > 50 ? '...' : ''}`;
        datalist.appendChild(option);
      });
    }

    // FBM datalist
    const fbmDatalist = document.getElementById('fbm-asin-list-data');
    if (fbmDatalist) {
      fbmDatalist.innerHTML = '';
      const seenAsins = new Set();
      productMappings.forEach(p => {
        const cleanAsin = p.asin.toUpperCase().trim();
        if (seenAsins.has(cleanAsin)) return;
        seenAsins.add(cleanAsin);
        
        const option = document.createElement('option');
        option.value = p.asin;
        const tag = p.parentAsin ? `[🏷️ ASIN Amazon]` : `[📦 Mã Kho TGB]`;
        option.innerText = `${tag} ${p.description.substring(0, 50)}${p.description.length > 50 ? '...' : ''}`;
        fbmDatalist.appendChild(option);
      });
    }
  }

  // Monitor SKU/ASIN input to reveal new description field if product doesn't exist in catalog yet
  if (selectOrderAsin) {
    const newAsinDescContainer = document.getElementById('new-asin-desc-container');
    const orderNewDescInput = document.getElementById('order-new-desc');
    
    selectOrderAsin.addEventListener('input', () => {
      const val = selectOrderAsin.value.toUpperCase().trim();
      if (!val) {
        newAsinDescContainer.style.display = 'none';
        orderNewDescInput.removeAttribute('required');
        return;
      }
      
      const exists = productMappings.some(p => p.asin.toUpperCase().trim() === val) || products.some(p => p.asin.toUpperCase().trim() === val);
      if (exists) {
        newAsinDescContainer.style.display = 'none';
        orderNewDescInput.removeAttribute('required');
      } else {
        newAsinDescContainer.style.display = 'block';
        orderNewDescInput.setAttribute('required', 'true');
      }
    });
  }

  // Render Mismatches in Overview
  function renderMismatches() {
    const tbody = document.getElementById('mismatch-list-body');
    if (!tbody) return;

    const mismatches = purchasing.filter(o => o.isMismatch);
    
    if (mismatches.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" class="txt-center" style="padding: 24px; color: var(--text-dark);">
            🎉 Không có đơn hàng nào bị lệch số lượng. Mọi thứ đều khớp!
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = '';
    mismatches.forEach(order => {
      const diff = order.qtyReceived - order.qtyOrdered;
      const diffText = diff > 0 ? `+${diff}` : `${diff}`;
      
      const tr = document.createElement('tr');
      tr.className = 'row-mismatch';
      tr.innerHTML = `
        <td>${order.dateOrdered}</td>
        <td><strong class="code-url" style="color: #fff;">${order.asin}</strong></td>
        <td>
          <div style="font-weight: 500;">${order.orderNumber || 'N/A'}</div>
          <small class="text-muted" style="font-family: monospace;">${order.tracking}</small>
        </td>
        <td>${order.qtyOrdered}</td>
        <td class="mismatch-value">${order.qtyReceived}</td>
        <td class="mismatch-value">${diffText}</td>
        <td>
          <button class="btn btn-primary btn-xs btn-match" data-id="${order.id}">
            <i data-lucide="check" style="width:12px; height:12px;"></i> Khớp ${order.qtyReceived}
          </button>
        </td>
      `;
      tbody.appendChild(tr);
    });

    // Add event listeners for Match buttons
    document.querySelectorAll('.btn-match').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const id = btn.getAttribute('data-id');
        if (confirm("Xác nhận khớp số lượng Đặt mua bằng số lượng Thực nhận?")) {
          await resolveMismatch(id, 'match');
        }
      });
    });

    lucide.createIcons();
  }

  // Resolve Mismatch Handler
  async function resolveMismatch(id, action) {
    try {
      const res = await authFetch('/api/purchasing/resolve-mismatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action })
      });
      const result = await res.json();
      if (result.success) {
        fetchData();
      }
    } catch (err) {
      alert("Lỗi khi xử lý khớp: " + err.message);
    }
  }

  // Render Stock Tab Table
  function renderStock() {
    const tbody = document.getElementById('stock-list-body');
    const thead = document.getElementById('stock-table-head');
    if (!tbody || !thead) return;

    // 1. Physical TGB Stock Items (Kho TGB): ONLY items in products (db.stock)
    const stockMap = new Map((products || []).map(s => [s.asin, s]));

    const physicalItems = (products || []).filter(s => !s.isChild).map(s => ({
      asin: s.asin,
      sku: s.sku || '',
      description: s.description || '',
      parentAsin: s.parentAsin || '',
      multiplier: s.multiplier || 1,
      isChild: false,
      inboundQty: s.inboundQty || 0,
      outboundQty: s.outboundQty || 0,
      currentStock: s.currentStock !== undefined ? s.currentStock : ((s.inboundQty || 0) - (s.outboundQty || 0)),
      lastUpdated: s.lastUpdated || s.date || 'Hôm nay'
    }));

    // 2. Virtual Amazon ASIN Items (Kho ASIN Amazon): Items from productMappings
    const virtualItems = (productMappings || []).map(m => {
      const s = stockMap.get(m.asin) || {};
      return {
        asin: m.asin,
        sku: m.sku || s.sku || '',
        description: m.description || s.description || '',
        parentAsin: m.parentAsin || s.parentAsin || '',
        multiplier: m.multiplier || s.multiplier || 1,
        isChild: !!(m.parentAsin || s.parentAsin),
        inboundQty: s.inboundQty || 0,
        outboundQty: s.outboundQty || 0,
        currentStock: s.currentStock !== undefined ? s.currentStock : ((s.inboundQty || 0) - (s.outboundQty || 0)),
        lastUpdated: s.lastUpdated || s.date || m.date || 'Hôm nay'
      };
    });

    if (cntPhysicalBadge) cntPhysicalBadge.innerText = physicalItems.length;
    if (cntVirtualBadge) cntVirtualBadge.innerText = virtualItems.length;

    const currentList = currentStockSubtab === 'physical' ? physicalItems : virtualItems;

    // Update Header
    if (currentStockSubtab === 'physical') {
      thead.innerHTML = `
        <tr>
          <th>Ngày tạo</th>
          <th>Mô tả Sản Phẩm Gốc (Tên hàng)</th>
          <th>Mã Hàng / SKU Nội Bộ</th>
          <th>Cập nhật cuối</th>
          <th class="txt-center">Tổng nhận (Inbound)</th>
          <th class="txt-center">Tổng xuất (FBM/FBA)</th>
          <th class="txt-center">Tồn Kho Thực Tế</th>
          <th class="txt-center">Thao tác</th>
        </tr>
      `;
    } else {
      thead.innerHTML = `
        <tr>
          <th>Ngày tạo</th>
          <th>ASIN Amazon (Mã bán)</th>
          <th>SKU Amazon</th>
          <th>Mô tả Sản Phẩm Amazon</th>
          <th>Ánh Xạ Sản Phẩm Gốc (Parent × Multiplier)</th>
          <th class="txt-center">Đã Xuất Bán (Unit)</th>
          <th class="txt-center">Tồn Quy Đổi Khả Dụng</th>
          <th class="txt-center">Thao tác</th>
        </tr>
      `;
    }

    const searchTerm = searchStock.value.toLowerCase().trim();
    const filtered = currentList.filter(p => 
      p.asin.toLowerCase().includes(searchTerm) || 
      p.description.toLowerCase().includes(searchTerm) ||
      (p.sku && p.sku.toLowerCase().includes(searchTerm)) ||
      (p.parentAsin && p.parentAsin.toLowerCase().includes(searchTerm))
    );

    if (filtered.length === 0) {
      const typeText = currentStockSubtab === 'physical' ? 'Sản phẩm gốc vật lý' : 'ASIN Amazon virtual';
      tbody.innerHTML = `
        <tr>
          <td colspan="8" class="txt-center" style="padding: 24px; color: var(--text-dark);">
            Chưa có ${typeText} nào hoặc không khớp với từ khóa tìm kiếm.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = '';
    filtered.forEach(p => {
      const currentStock = p.currentStock !== undefined ? p.currentStock : (p.inboundQty - p.outboundQty);
      
      let stockBadgeClass = 'success';
      if (currentStock === 0) {
        stockBadgeClass = 'danger';
      } else if (currentStock <= 10) {
        stockBadgeClass = 'warning';
      }

      const tr = document.createElement('tr');

      if (currentStockSubtab === 'physical') {
        tr.innerHTML = `
          <td style="color: var(--text-dark); font-size:12px;">${p.date || p.lastUpdated}</td>
          <td>
            <div class="desc-text" style="font-weight: 600;" title="${p.description}">${p.description}</div>
          </td>
          <td><strong style="color: var(--primary-color); font-family: monospace; font-size: 13px;">${p.asin}</strong></td>
          <td style="color: var(--text-dark); font-size:12px;">${p.lastUpdated}</td>
          <td class="txt-center">${p.inboundQty}</td>
          <td class="txt-center">${p.outboundQty}</td>
          <td class="txt-center">
            <span class="badge ${stockBadgeClass} stock-value" style="font-size:14px; padding: 4px 10px;">${currentStock} unit</span>
          </td>
          <td class="txt-center">
            <div style="display: flex; gap: 8px; justify-content: center;">
              <button class="btn-icon btn-edit-product" data-asin="${p.asin}" title="Sửa">
                <i data-lucide="edit-3" style="width:14px; height:14px;"></i>
              </button>
              <button class="btn-icon btn-delete-product" data-asin="${p.asin}" title="Xóa" style="color: var(--danger);">
                <i data-lucide="trash-2" style="width:14px; height:14px;"></i>
              </button>
            </div>
          </td>
        `;
      } else {
        tr.innerHTML = `
          <td style="color: var(--text-dark); font-size:12px;">${p.date || p.lastUpdated}</td>
          <td><strong style="color: #10b981; font-family: monospace; font-size: 13px;">${p.asin}</strong></td>
          <td><span style="color: var(--warning); font-family: monospace; font-weight: bold;">${p.sku || '-'}</span></td>
          <td>
            <div class="desc-text" title="${p.description}">${p.description}</div>
          </td>
          <td>
            <span style="font-size: 11px; background: rgba(245, 158, 11, 0.15); color: #f59e0b; padding: 4px 8px; border-radius: 6px; font-family: monospace; font-weight: 600; display: inline-flex; align-items: center; gap: 4px;">
              🔗 ${p.parentAsin} (Pack x${p.multiplier})
            </span>
          </td>
          <td class="txt-center">${p.outboundQty} unit</td>
          <td class="txt-center">
            <span class="badge ${stockBadgeClass} stock-value" style="font-size:14px; padding: 4px 10px;">${currentStock} pack</span>
          </td>
          <td class="txt-center">
            <div style="display: flex; gap: 8px; justify-content: center;">
              <button class="btn-icon btn-edit-product" data-asin="${p.asin}" title="Sửa">
                <i data-lucide="edit-3" style="width:14px; height:14px;"></i>
              </button>
              <button class="btn-icon btn-delete-product" data-asin="${p.asin}" title="Xóa" style="color: var(--danger);">
                <i data-lucide="trash-2" style="width:14px; height:14px;"></i>
              </button>
            </div>
          </td>
        `;
      }

      tbody.appendChild(tr);
    });

    // Add event listeners for Product actions
    document.querySelectorAll('.btn-edit-product').forEach(btn => {
      btn.addEventListener('click', () => {
        const asin = btn.getAttribute('data-asin');
        const product = products.find(p => p.asin === asin) || productMappings.find(p => p.asin === asin);
        if (product) {
          setModalProductMode(product.isChild || product.parentAsin ? 'virtual' : 'physical');
          document.getElementById('product-asin').value = product.asin;
          document.getElementById('product-asin').readOnly = true;
          document.getElementById('product-sku').value = product.sku || '';
          document.getElementById('product-desc').value = product.description;
          document.getElementById('product-parent-asin').value = product.parentAsin || '';
          document.getElementById('product-multiplier').value = product.multiplier || 1;
          initTempLinkedAsins(product.asin);
          document.querySelector('#form-add-product button[type="submit"]').innerText = 'Cập nhật sản phẩm';
          modalAddProduct.classList.add('active');
        }
      });
    });

    document.querySelectorAll('.btn-delete-product').forEach(btn => {
      btn.addEventListener('click', async () => {
        const asin = btn.getAttribute('data-asin');
        if (confirm(`Bạn có chắc chắn muốn xóa sản phẩm ${asin}? Việc này sẽ không xóa các giao dịch liên quan nhưng sẽ mất thông tin mô tả.`)) {
          try {
            const res = await authFetch(`/api/products/${asin}`, { method: 'DELETE' });
            if (res.ok) fetchData();
          } catch (err) { alert(err.message); }
        }
      });
    });

    lucide.createIcons();
  }

  // Render PO Table (TGB input — all orders, no receipt data yet)
  function renderPo() {
    const tbody = document.getElementById('po-list-body');
    if (!tbody) return;

    const searchTerm = (searchPo ? searchPo.value : '').toLowerCase().trim();
    const filtered = purchasing.filter(o =>
      o.asin.toLowerCase().includes(searchTerm) ||
      o.tracking.toLowerCase().includes(searchTerm) ||
      (o.orderNumber && o.orderNumber.toLowerCase().includes(searchTerm))
    );

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" class="txt-center" style="padding: 24px; color: var(--text-dark);">
            Chưa có đơn mua nào. Bấm <strong>"Tạo đơn đặt hàng"</strong> để bắt đầu.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = '';
    filtered.forEach(o => {
      const carrier = o.carrierName || '17Track';
      const trackingUrl = o.trackingUrl || `https://t.17track.net/en#nums=${o.tracking}`;

      const isDelivered = (o.status === 'Đã nhập kho' || o.status === 'đã nhập kho');
      const currentTransit = o.transitStatus || (isDelivered ? 'Đã đến kho' : 'Đang vận chuyển');

      const selectHtml = `
        <select class="status-select" data-id="${o.id}" style="background: rgba(0,0,0,0.25); border: 1px solid var(--border-color); color: var(--text-light); padding: 4px 8px; border-radius: 4px; font-size: 12px; font-family: var(--font-body); cursor: pointer; outline: none; transition: all 0.2s;">
          <option value="Đang vận chuyển" ${currentTransit === 'Đang vận chuyển' ? 'selected' : ''}>Đang vận chuyển</option>
          <option value="Hàng sắp đến" ${currentTransit === 'Hàng sắp đến' ? 'selected' : ''}>Hàng sắp đến</option>
          <option value="Đã đến kho" ${currentTransit === 'Đã đến kho' || isDelivered ? 'selected' : ''}>Hàng đã đến kho</option>
        </select>
      `;

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="color: var(--text-muted); font-size:12px;">${o.dateOrdered}</td>
        <td><strong>${o.orderNumber || 'N/A'}</strong></td>
        <td><div style="font-family: monospace; font-weight: bold; color: var(--primary-color);">${o.asin}</div></td>
        <td><div class="desc-text" style="font-size:12px; max-width:180px;" title="${o.description}">${o.description}</div></td>
        <td class="txt-center" style="font-weight: 700; font-size: 16px;">${o.qtyOrdered}</td>
        <td>
          <a href="${trackingUrl}" target="_blank" style="display:inline-flex; align-items:center; gap:6px; text-decoration:none; color:inherit;">
            <code style="font-family:monospace; font-size:11px; color:#fff; background:rgba(0,0,0,0.25); padding:2px 6px; border-radius:4px; max-width:160px; display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${o.tracking}</code>
            <span style="font-size:10px; background:rgba(255,255,255,0.08); color:var(--text-muted); padding:1px 5px; border-radius:3px;">${carrier}</span>
          </a>
        </td>
        <td style="font-size:12px; color:var(--text-muted);">${o.note || '-'}</td>
        <td>${selectHtml}</td>
        <td class="txt-center">
          <div style="display: flex; gap: 8px; justify-content: center;">
            <button class="btn-icon btn-edit-order" data-id="${o.id}" title="Sửa">
              <i data-lucide="edit-3" style="width:14px; height:14px;"></i>
            </button>
            <button class="btn-icon btn-delete-order" data-id="${o.id}" title="Xóa" style="color: var(--danger);">
              <i data-lucide="trash-2" style="width:14px; height:14px;"></i>
            </button>
          </div>
        </td>
      `;
      tbody.appendChild(tr);
    });

    // Bind edit/delete listeners
    document.querySelectorAll('.btn-edit-order').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const order = purchasing.find(o => o.id === id);
        if (order) {
          document.getElementById('edit-order-id').value = order.id;
          document.getElementById('edit-order-asin').value = order.asin;
          document.getElementById('edit-order-qty').value = order.qtyOrdered;
          document.getElementById('edit-order-number').value = order.orderNumber || '';
          document.getElementById('edit-order-tracking').value = order.tracking;
          document.getElementById('edit-order-status').value = order.transitStatus || (order.status === 'Đã nhập kho' ? 'Đã đến kho' : 'Đang vận chuyển');
          document.getElementById('edit-order-note').value = order.note || '';
          modalEditOrder.classList.add('active');
        }
      });
    });

    document.querySelectorAll('.btn-delete-order').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (confirm("Xác nhận xóa đơn hàng này? Nếu hàng đã nhập kho, tồn kho sẽ bị trừ đi tương ứng.")) {
          try {
            const res = await authFetch(`/api/purchasing/${id}`, { method: 'DELETE' });
            if (res.ok) fetchData();
          } catch (err) { alert(err.message); }
        }
      });
    });

    // Bind change listener on status-select dropdowns
    tbody.querySelectorAll('.status-select').forEach(select => {
      select.addEventListener('change', async (e) => {
        const id = e.target.getAttribute('data-id');
        const transitStatus = e.target.value;
        try {
          const res = await authFetch('/api/purchasing/update-status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, transitStatus })
          });
          if (res.ok) {
            fetchData();
          } else {
            alert('Không thể cập nhật trạng thái đơn hàng.');
          }
        } catch (err) {
          console.error(err);
          alert('Lỗi kết nối khi cập nhật trạng thái.');
        }
      });
    });
  }

  // Render Purchasing (Comparison) Table — only orders that have been received by Bot
  function renderPurchasing() {
    const tbody = document.getElementById('purchasing-list-body');
    if (!tbody) return;

    const searchTerm = (searchPurchasing ? searchPurchasing.value : '').toLowerCase().trim();
    // Only show orders that have been matched by the bot (status !== 'Chưa giao')
    const received = purchasing.filter(o => o.status !== 'Chưa giao');
    const filtered = received.filter(o =>
      o.asin.toLowerCase().includes(searchTerm) ||
      o.tracking.toLowerCase().includes(searchTerm) ||
      (o.orderNumber && o.orderNumber.toLowerCase().includes(searchTerm))
    );

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="11" class="txt-center" style="padding: 24px; color: var(--text-dark);">
            ${received.length === 0 
              ? '🤖 Bot chưa báo nhận hàng nào. Khi kho Prep quét tracking lên Discord, dữ liệu sẽ xuất hiện ở đây.' 
              : 'Không tìm thấy kết quả khớp.'}
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = '';
    filtered.forEach(o => {
      const noteText = (o.note || '').toLowerCase();
      const hasDamage = noteText.includes('móp') || noteText.includes('hỏng') || noteText.includes('thiếu') || noteText.includes('rách') || noteText.includes('bể') || noteText.includes('vỡ') || noteText.includes('lỗi') || noteText.includes('sai') || noteText.includes('damage') || noteText.includes('broken') || noteText.includes('missing') || noteText.includes('defect');
      const isMismatch = (o.qtyOrdered !== (o.qtyReceived || 0));

      let statusBadge = '';
      let rowClass = '';

      if (o.status === "Chưa giao") {
        statusBadge = '<span class="badge warning">Đang vận chuyển</span>';
      } else if (hasDamage && isMismatch) {
        statusBadge = '<span class="badge danger" style="background: #ef4444; color: #fff;">Lệch & Hỏng hàng</span>';
        rowClass = 'row-mismatch';
      } else if (isMismatch) {
        statusBadge = '<span class="badge danger">Lệch số lượng</span>';
        rowClass = 'row-mismatch';
      } else if (hasDamage) {
        statusBadge = '<span class="badge warning" style="background: #f59e0b; color: #fff;">Hàng có lỗi/hỏng</span>';
        rowClass = 'row-warning-status';
      } else {
        statusBadge = '<span class="badge success">Đã nhập kho</span>';
      }

      let diffText = '-';
      let diffStyle = '';
      if (o.status !== "Chưa giao") {
        const diff = (o.qtyReceived || 0) - o.qtyOrdered;
        diffText = diff > 0 ? `+${diff}` : `${diff}`;
        diffStyle = diff === 0 ? 'color: var(--success); font-weight:700;' : 'color: var(--danger); font-weight:700;';
      }

      let noteCellHtml = `<td style="font-style: italic; color: var(--text-muted); font-size:12px;">${o.note || '-'}</td>`;
      if (hasDamage) {
        noteCellHtml = `
          <td>
            <div style="font-style: italic; color: #ef4444; font-weight: 600; background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: 4px; padding: 4px 8px; font-size: 12px; display: inline-flex; align-items: center; gap: 4px;">
              ⚠️ ${o.note}
            </div>
          </td>
        `;
      }

      const tr = document.createElement('tr');
      if (rowClass) tr.className = rowClass;
      
      tr.innerHTML = `
        <td>${o.dateOrdered}</td>
        <td><strong>${o.orderNumber || 'N/A'}</strong></td>
        <td><div style="font-family: monospace; font-weight: bold; color: var(--primary-color);">${o.asin}</div></td>
        <td><div class="desc-text" style="font-size:12px; max-width:200px;" title="${o.description}">${o.description}</div></td>
        <td class="txt-center" style="font-weight: 600;">${o.qtyOrdered}</td>
        <td>
          <div style="display: flex; flex-direction: column; gap: 4px;">
            <a href="${o.trackingUrl || '#'}" target="_blank" title="Bấm để tra cứu hành trình" style="display: inline-flex; align-items: center; gap: 6px; text-decoration: none; color: inherit; width: fit-content;">
              <code style="font-family: monospace; font-size:12px; color: #fff; background: rgba(0,0,0,0.2); padding: 2px 6px; border-radius:4px; transition: background 0.2s; cursor: pointer;">
                ${o.tracking}
              </code>
              ${o.carrierName ? `<span style="font-size: 10px; background: rgba(255,255,255,0.1); color: var(--text-light); padding: 1px 4px; border-radius:3px; font-weight: 500;">${o.carrierName}</span>` : ''}
            </a>
            ${o.transitStatus ? `<div style="font-size:11px; color: var(--warning); display:flex; align-items:center; gap:4px;">
              <span style="display:inline-block; width:6px; height:6px; background: var(--warning); border-radius:50%;"></span>
              ${o.transitStatus} ${o.estDeliveryDate ? `(${o.estDeliveryDate})` : ''}
            </div>` : ''}
          </div>
        </td>
        <td class="txt-center" style="font-weight: 600;">${o.qtyReceived || '-'}</td>
        <td class="txt-center" style="${diffStyle}">${diffText}</td>
        <td>${o.receiveDate || '-'}</td>
        ${noteCellHtml}
        <td>${statusBadge}</td>
        <td class="txt-center">
          <button class="btn-icon btn-delete-order" data-id="${o.id}" title="Xóa" style="color: var(--danger); margin: 0 auto;">
            <i data-lucide="trash-2" style="width:14px; height:14px;"></i>
          </button>
        </td>
      `;
      tbody.appendChild(tr);
    });

    // Bind delete listeners in purchasing table too
    tbody.querySelectorAll('.btn-delete-order').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (confirm("Xác nhận xóa đơn hàng này? Việc này sẽ trừ tồn kho nếu hàng đã nhập.")) {
          try {
            const res = await authFetch(`/api/purchasing/${id}`, { method: 'DELETE' });
            if (res.ok) fetchData();
          } catch (err) { alert(err.message); }
        }
      });
    });

    lucide.createIcons();
  }

  // Format tracking numbers (single or multiple) into clickable badges
  function formatMultiTrackingHtml(trackingInput) {
    if (!trackingInput) return '<span style="color:var(--text-muted); font-size:12px;">-</span>';
    let trackings = [];
    if (Array.isArray(trackingInput)) {
      trackings = trackingInput.map(t => String(t).trim()).filter(Boolean);
    } else if (typeof trackingInput === 'string') {
      trackings = trackingInput.split(/[\r\n,]+/).map(t => t.trim()).filter(Boolean);
    }
    if (trackings.length === 0) return '<span style="color:var(--text-muted); font-size:12px;">-</span>';

    const badgesHtml = trackings.map((num, idx) => {
      const cleanNum = num.replace(/\s+/g, '');
      let url = `https://t.17track.net/en#nums=${cleanNum}`;
      if (/^1Z[A-Z0-9]{16}$/i.test(cleanNum)) {
        url = `https://www.ups.com/track?tracknum=${cleanNum}`;
      } else if (/^[0-9]{12,22}$/.test(cleanNum)) {
        if (/^(92|93|94|95|82|70|14|23|03)/.test(cleanNum)) {
          url = `https://tools.usps.com/go/TrackConfirmAction?tRef=fullpage&tLc=2&text28500=&tLabels=${cleanNum}`;
        } else {
          url = `https://www.fedex.com/fedextrack/?trknbr=${cleanNum}`;
        }
      }
      return `<div style="display:inline-flex; align-items:center; margin:2px 3px 2px 0;">
        <a href="${url}" target="_blank" title="Xem hành trình gói ${idx + 1}"
          style="display:inline-flex; align-items:center; gap:4px; font-family:monospace; font-size:11px; background:rgba(255,255,255,0.06); padding:3px 7px; border-radius:6px; border:1px solid rgba(255,255,255,0.12); color:var(--text-main); text-decoration:none; transition:all 0.15s;">
          <span style="color:var(--text-muted); font-size:9px;">Gói ${idx + 1}:</span>
          <code style="font-weight:600; color:#38bdf8;">${cleanNum}</code>
          <i data-lucide="external-link" style="width:10px;height:10px;color:var(--text-muted);"></i>
        </a>
      </div>`;
    }).join('');

    if (trackings.length > 1) {
      return `<div>
        <div style="margin-bottom:4px;"><span class="badge info" style="font-size:10px; padding:2px 6px;">📦 ${trackings.length} gói hàng (${trackings.length} trackings)</span></div>
        <div style="display:flex; flex-wrap:wrap; gap:2px;">${badgesHtml}</div>
      </div>`;
    }
    return badgesHtml;
  }

  function getFbmStatusBadgeHtml(orderId, currentStatus) {
    const status = currentStatus || 'Chưa gửi';
    let badgeStyle = 'background: rgba(245, 158, 11, 0.15); color: #f59e0b; border: 1px solid rgba(245, 158, 11, 0.3);';
    
    if (status === 'Đang pack') {
      badgeStyle = 'background: rgba(59, 130, 246, 0.15); color: #3b82f6; border: 1px solid rgba(59, 130, 246, 0.3);';
    } else if (status === 'Chờ Pick up') {
      badgeStyle = 'background: rgba(168, 85, 247, 0.15); color: #a855f7; border: 1px solid rgba(168, 85, 247, 0.3);';
    } else if (status === 'Đã Drop' || status === 'Đã gửi hàng') {
      badgeStyle = 'background: rgba(16, 185, 129, 0.15); color: #10b981; border: 1px solid rgba(16, 185, 129, 0.3);';
    }

    return `
      <select class="fbm-status-select" data-id="${orderId}" style="${badgeStyle} padding: 4px 8px; border-radius: 6px; font-weight: 600; font-size: 11px; cursor: pointer; outline: none; font-family: inherit;">
        <option value="Chưa gửi" ${(!status || status === 'Chưa gửi') ? 'selected' : ''} style="background:#1e293b; color:#f59e0b;">⏳ Chưa gửi</option>
        <option value="Đang pack" ${status === 'Đang pack' ? 'selected' : ''} style="background:#1e293b; color:#3b82f6;">📦 Đang pack</option>
        <option value="Chờ Pick up" ${status === 'Chờ Pick up' ? 'selected' : ''} style="background:#1e293b; color:#a855f7;">🚚 Chờ Pick up</option>
        <option value="Đã Drop" ${(status === 'Đã Drop' || status === 'Đã gửi hàng') ? 'selected' : ''} style="background:#1e293b; color:#10b981;">✅ Đã Drop</option>
      </select>
    `;
  }

  // Navigation & Selection State for FBM
  let selectedFbmIds = new Set();
  let filterFbmDate = ''; // 'YYYY-MM-DD' or '' for all dates

  function formatIsoToVN(isoDate) {
    if (!isoDate) return '';
    const parts = isoDate.split('-');
    if (parts.length !== 3) return '';
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }

  function updateFbmSelectionUI(filteredFbmList = []) {
    const cntEl = document.getElementById('cnt-selected-fbm');
    if (cntEl) cntEl.innerText = selectedFbmIds.size;

    const chkAll = document.getElementById('chk-fbm-select-all');
    if (chkAll && filteredFbmList.length > 0) {
      chkAll.checked = filteredFbmList.every(f => selectedFbmIds.has(f.id));
    }
  }

  // Render FBM Table
  function renderFbm() {
    const fbmTbody = document.getElementById('fbm-list-body');
    if (!fbmTbody) return;

    const searchTerm = searchFbm ? searchFbm.value.toLowerCase().trim() : '';
    const filterDateVN = filterFbmDate ? formatIsoToVN(filterFbmDate) : '';

    let filteredFbm = fbm.filter(f => {
      const matchesSearch = f.asin.toLowerCase().includes(searchTerm) ||
        (f.orderNumber && f.orderNumber.toLowerCase().includes(searchTerm)) ||
        (f.tracking && f.tracking.toLowerCase().includes(searchTerm)) ||
        (f.customerName && f.customerName.toLowerCase().includes(searchTerm)) ||
        (f.sku && f.sku.toLowerCase().includes(searchTerm));

      const matchesDate = !filterDateVN || f.date === filterDateVN;
      return matchesSearch && matchesDate;
    });

    // Update Daily Summary Statistics
    const totalOrders = filteredFbm.length;
    const totalUnits = filteredFbm.reduce((sum, f) => sum + (Number(f.qty) || 0), 0);
    const pendingOrders = filteredFbm.filter(f => !f.status || f.status === 'Chưa gửi').length;
    const packingOrders = filteredFbm.filter(f => f.status === 'Đang pack').length;
    const pickupOrders = filteredFbm.filter(f => f.status === 'Chờ Pick up').length;
    const droppedOrders = filteredFbm.filter(f => f.status === 'Đã Drop' || f.status === 'Đã gửi hàng').length;

    const elTotalOrders = document.getElementById('stat-fbm-total-orders');
    const elTotalUnits = document.getElementById('stat-fbm-total-units');
    const elPendingOrders = document.getElementById('stat-fbm-pending-orders');
    const elPackingOrders = document.getElementById('stat-fbm-packing-orders');
    const elPickupOrders = document.getElementById('stat-fbm-pickup-orders');
    const elDroppedOrders = document.getElementById('stat-fbm-dropped-orders');

    if (elTotalOrders) elTotalOrders.innerText = totalOrders;
    if (elTotalUnits) elTotalUnits.innerText = totalUnits;
    if (elPendingOrders) elPendingOrders.innerText = pendingOrders;
    if (elPackingOrders) elPackingOrders.innerText = packingOrders;
    if (elPickupOrders) elPickupOrders.innerText = pickupOrders;
    if (elDroppedOrders) elDroppedOrders.innerText = droppedOrders;

    updateFbmSelectionUI(filteredFbm);

    if (filteredFbm.length === 0) {
      fbmTbody.innerHTML = `
        <tr>
          <td colspan="14" class="txt-center" style="padding: 24px; color: var(--text-dark);">
            Không tìm thấy đơn FBM nào.
          </td>
        </tr>
      `;
      return;
    }

    // Sort newest first (by stt descending)
    filteredFbm.sort((a, b) => b.stt - a.stt);

    fbmTbody.innerHTML = '';
    filteredFbm.forEach(f => {
      const tr = document.createElement('tr');
      const statusBadge = getFbmStatusBadgeHtml(f.id, f.status);

      // Label cell
      let labelCell = '';
      if (f.labelFile) {
        const ext = f.labelFile.split('.').pop().toLowerCase();
        const icon = ext === 'pdf' ? 'file-text' : 'image';
        labelCell = `
          <div style="display:flex;flex-direction:column;align-items:center;gap:4px;">
            <a href="${f.labelFile}" target="_blank" class="btn-icon" title="Tải / Xem label đã có SKU"
              style="color:var(--success);display:inline-flex;align-items:center;gap:4px;font-size:11px;text-decoration:none;padding:4px 8px;border:1px solid var(--success);border-radius:6px;">
              <i data-lucide="${icon}" style="width:13px;height:13px;"></i> Xem Label
            </a>
            <label class="btn-icon btn-upload-label" data-id="${f.id}" title="Upload label mới"
              style="color:var(--text-muted);cursor:pointer;font-size:10px;display:inline-flex;align-items:center;gap:3px;">
              <i data-lucide="refresh-cw" style="width:11px;height:11px;"></i> Đổi file
              <input type="file" class="label-upload-input" data-id="${f.id}" accept=".pdf,.png,.jpg,.jpeg,.webp" style="display:none;">
            </label>
          </div>`;
      } else {
        labelCell = `
          <label class="btn-icon btn-upload-label" data-id="${f.id}" title="Upload label để thêm SKU"
            style="color:var(--primary-color);cursor:pointer;display:inline-flex;align-items:center;gap:4px;font-size:11px;padding:4px 8px;border:1px dashed var(--primary-color);border-radius:6px;">
            <i data-lucide="upload" style="width:13px;height:13px;"></i> Upload
            <input type="file" class="label-upload-input" data-id="${f.id}" accept=".pdf,.png,.jpg,.jpeg,.webp" style="display:none;">
          </label>`;
      }

      const orderNumberHtml = f.orderNumber
        ? `<code style="font-family: monospace; font-size: 11px; color: var(--warning); font-weight: 600;">${f.orderNumber}</code>`
        : '<span style="color:var(--text-muted); font-size:12px;">-</span>';

      const isChecked = selectedFbmIds.has(f.id);

      tr.innerHTML = `
        <td class="txt-center">
          <input type="checkbox" class="chk-fbm-select" data-id="${f.id}" ${isChecked ? 'checked' : ''} style="cursor: pointer; width: 15px; height: 15px;">
        </td>
        <td>${f.stt}</td>
        <td>${f.date}</td>
        <td>${orderNumberHtml}</td>
        <td><strong>${f.customerName || '-'}</strong></td>
        <td style="font-family: monospace; font-weight: bold; color: var(--primary-color);">${f.asin}</td>
        <td><code style="font-size:12px;">${f.sku || '-'}</code></td>
        <td><div class="desc-text" title="${f.description}">${f.description}</div></td>
        <td class="txt-center" style="font-weight: 600;">${f.qty}</td>
        <td>${statusBadge}</td>
        <td>${formatMultiTrackingHtml(f.tracking)}</td>
        <td style="font-style: italic; color: var(--text-muted); font-size:12px;">${f.note || '-'}</td>
        <td class="txt-center">${labelCell}</td>
        <td class="txt-center">
          <div style="display:flex; gap:6px; justify-content:center;">
            <button class="btn-icon btn-edit-fbm" data-id="${f.id}" title="Chỉnh sửa đơn FBM" style="color: var(--primary-color);">
              <i data-lucide="edit-3" style="width:14px; height:14px;"></i>
            </button>
            <button class="btn-icon btn-delete-fbm" data-id="${f.id}" title="Xóa" style="color: var(--danger);">
              <i data-lucide="trash-2" style="width:14px; height:14px;"></i>
            </button>
          </div>
        </td>
      `;
      fbmTbody.appendChild(tr);
    });

    // Checkbox Listeners
    fbmTbody.querySelectorAll('.chk-fbm-select').forEach(chk => {
      chk.addEventListener('change', (e) => {
        const id = e.target.getAttribute('data-id');
        if (e.target.checked) {
          selectedFbmIds.add(id);
        } else {
          selectedFbmIds.delete(id);
        }
        updateFbmSelectionUI(filteredFbm);
      });
    });

    const chkAll = document.getElementById('chk-fbm-select-all');
    if (chkAll) {
      chkAll.replaceWith(chkAll.cloneNode(true));
      const newChkAll = document.getElementById('chk-fbm-select-all');
      newChkAll.checked = filteredFbm.length > 0 && filteredFbm.every(f => selectedFbmIds.has(f.id));
      newChkAll.addEventListener('change', (e) => {
        const isChecked = e.target.checked;
        filteredFbm.forEach(f => {
          if (isChecked) selectedFbmIds.add(f.id);
          else selectedFbmIds.delete(f.id);
        });
        fbmTbody.querySelectorAll('.chk-fbm-select').forEach(c => {
          c.checked = isChecked;
        });
        updateFbmSelectionUI(filteredFbm);
      });
    }

    // Bind delete listeners for FBM
    fbmTbody.querySelectorAll('.btn-delete-fbm').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (confirm('Xác nhận xóa đơn FBM này? Hệ thống sẽ cộng lại số lượng vào tồn kho thực tế.')) {
          try {
            const res = await authFetch(`/api/fbm/${id}`, { method: 'DELETE' });
            if (res.ok) fetchData();
          } catch (err) { alert(err.message); }
        }
      });
    });

    // Bind label upload inputs (for existing rows)
    fbmTbody.querySelectorAll('.label-upload-input').forEach(input => {
      input.addEventListener('change', async () => {
        const id = input.getAttribute('data-id');
        const file = input.files[0];
        if (!file || !id) return;

        const row = input.closest('tr');
        const labelCell = row ? row.querySelector('td:nth-last-child(2)') : null;
        if (labelCell) labelCell.innerHTML = '<span style="font-size:11px;color:var(--text-muted);">⏳ Đang xử lý...</span>';

        try {
          const formData = new FormData();
          formData.append('label', file);
          const res = await authFetch(`/api/fbm/${id}/upload-label`, { method: 'POST', body: formData });
          const result = await res.json();
          if (res.ok) {
            alert('✅ ' + result.message);
            fetchData();
          } else {
            alert('Lỗi: ' + result.error);
            fetchData();
          }
        } catch (err) {
          alert('Lỗi mạng: ' + err.message);
          fetchData();
        }
      });
    });

    lucide.createIcons();
  }

  // Render FBA Table — one row per shipment (new multi-box format + legacy support)
  function renderFba() {
    const fbaTbody = document.getElementById('fba-list-body');
    if (!fbaTbody) return;

    const searchTerm = searchFba.value.toLowerCase().trim();
    let filteredFba = fba.filter(f => {
      const trackingMatch = f.tracking && f.tracking.toLowerCase().includes(searchTerm);
      const summaryMatch = Array.isArray(f.summary) && f.summary.some(s =>
        (s.asin && s.asin.toLowerCase().includes(searchTerm)) ||
        (s.sku && s.sku.toLowerCase().includes(searchTerm))
      );
      const itemsMatch = Array.isArray(f.items) && f.items.some(i =>
        i.asin && i.asin.toLowerCase().includes(searchTerm)
      );
      const asinMatch = f.asin && f.asin.toLowerCase().includes(searchTerm);
      return !searchTerm || trackingMatch || summaryMatch || itemsMatch || asinMatch;
    });

    if (filteredFba.length === 0) {
      fbaTbody.innerHTML = `
        <tr>
          <td colspan="8" class="txt-center" style="padding: 24px; color: var(--text-dark);">
            Chưa có Packing List FBA nào. Bấm <strong>"Tạo Packing List FBA mới"</strong> để bắt đầu.
          </td>
        </tr>
      `;
      return;
    }

    filteredFba.sort((a, b) => b.id.localeCompare(a.id));
    fbaTbody.innerHTML = '';

    filteredFba.forEach(f => {
      const tr = document.createElement('tr');

      // --- Status badge & color ---
      const statusColors = {
        'Chờ tạo Shipment': 'warning',
        'Đã tạo Shipment': 'success',
        'Đang vận chuyển': 'info',
        'Đã gửi': 'success'
      };
      const badgeClass = statusColors[f.status] || 'warning';
      const statusBadge = `<span class="badge ${badgeClass}">${f.status || 'Chờ tạo Shipment'}</span>`;

      // --- Packing detail HTML ---
      let packingHtml = '';
      let totalUnits = 0;

      if (Array.isArray(f.boxes) && f.boxes.length > 0 && f.boxes[0].contents) {
        // New multi-box format
        const summaryByAsin = {};
        f.boxes.forEach(box => {
          (box.contents || []).forEach(c => {
            summaryByAsin[c.asin] = summaryByAsin[c.asin] || { sku: c.sku, description: c.description, qty: 0 };
            summaryByAsin[c.asin].qty += c.qty;
            totalUnits += c.qty;
          });
        });

        // Summary line: ASIN totals
        const summaryLines = Object.entries(summaryByAsin).map(([asin, s]) => `
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:3px;">
            <code style="font-size:11px;color:var(--primary-color);font-weight:700;">${asin}</code>
            <code style="font-size:11px;color:var(--warning);">${s.sku || '-'}</code>
            <span style="font-size:11px;color:var(--text-muted);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${(s.description || '').substring(0, 28)}</span>
            <strong style="color:var(--success);font-size:12px;white-space:nowrap;">${s.qty} units</strong>
          </div>`).join('');

        // Box detail (collapsible via toggle)
        const boxId = 'box-detail-' + f.id;
        const boxLines = f.boxes.map(box => {
          const dimsStr = (box.dims && (box.dims.l || box.dims.w || box.dims.h))
            ? `${box.dims.l}×${box.dims.w}×${box.dims.h}"`
            : '';
          const wStr = box.weight ? ` · ${box.weight}` : '';
          const contentsStr = (box.contents || []).map(c =>
            `<span style="color:var(--primary-color);font-family:monospace;font-size:10px;">${c.asin}</span>×${c.qty}`
          ).join(', ');
          return `<div style="font-size:10px;color:var(--text-muted);padding:2px 0;border-bottom:1px dashed rgba(255,255,255,0.05);">
            <strong style="color:var(--text-main);">Box ${box.boxNo}</strong>
            ${dimsStr ? `<span style="color:var(--text-dark);"> ${dimsStr}${wStr}</span>` : ''}
            — ${contentsStr}
          </div>`;
        }).join('');

        packingHtml = `
          <div>${summaryLines}</div>
          <div>
            <button type="button" onclick="document.getElementById('${boxId}').style.display=document.getElementById('${boxId}').style.display==='none'?'block':'none'"
              style="font-size:10px;color:var(--text-muted);background:none;border:none;cursor:pointer;padding:4px 0;text-decoration:underline;">
              Chi tiết từng thùng (${f.boxes.length} thùng) ▾
            </button>
            <div id="${boxId}" style="display:none;margin-top:4px;padding:6px 8px;background:rgba(0,0,0,0.15);border-radius:6px;">
              ${boxLines}
            </div>
          </div>`;
      } else if (Array.isArray(f.items) && f.items.length > 0) {
        // Legacy items[] format
        packingHtml = f.items.map(i => {
          totalUnits += i.totalQty || 0;
          return `<div style="display:flex;align-items:center;gap:6px;margin-bottom:3px;">
            <code style="font-size:11px;color:var(--primary-color);font-weight:700;">${i.asin}</code>
            <code style="font-size:11px;color:var(--warning);">${i.sku||'-'}</code>
            <strong style="color:var(--success);font-size:11px;margin-left:auto;">${i.qtyPerBox}×${f.boxes||1}=<strong>${i.totalQty}</strong></strong>
          </div>`;
        }).join('');
      } else {
        packingHtml = '<span style="color:var(--text-muted);font-size:11px;">Không có dữ liệu</span>';
      }

      const totalBoxes = f.totalBoxes || f.boxes || 1;

      tr.innerHTML = `
        <td style="color:var(--text-muted);font-size:12px;">${f.date}</td>
        <td><strong style="color:var(--success);font-family:monospace;font-size:13px;">${f.tracking || '-'}</strong><br><span style="font-size:10px;color:var(--text-dark);">${f.id}</span></td>
        <td class="txt-center" style="font-weight:bold;font-size:18px;">${typeof totalBoxes === 'number' ? totalBoxes : (Array.isArray(f.boxes) ? f.boxes.length : 1)}</td>
        <td class="txt-center" style="font-weight:bold;color:var(--primary-color);">${totalUnits || '-'}</td>
        <td style="min-width:300px;">${packingHtml}</td>
        <td>
          ${statusBadge}
          ${(f.status === 'Chờ tạo Shipment') ? `
            <br><button class="btn-mark-shipped" data-id="${f.id}"
              style="margin-top:5px;font-size:10px;padding:3px 7px;background:rgba(16,185,129,0.15);border:1px solid var(--success);color:var(--success);border-radius:4px;cursor:pointer;">
              ✓ Đã tạo Shipment
            </button>` : ''}
        </td>
        <td style="font-style:italic;color:var(--text-muted);font-size:12px;">${f.note || '-'}</td>
        <td class="txt-center">
          <button class="btn-icon btn-delete-fba" data-id="${f.id}" title="Xóa & hoàn tồn kho" style="color:var(--danger);margin:0 auto;">
            <i data-lucide="trash-2" style="width:14px;height:14px;"></i>
          </button>
        </td>
      `;
      fbaTbody.appendChild(tr);
    });

    // Delete listeners
    fbaTbody.querySelectorAll('.btn-delete-fba').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (confirm("Xác nhận xóa Packing List FBA này? Hệ thống sẽ cộng trả lại toàn bộ số lượng vào tồn kho.")) {
          try {
            const res = await authFetch(`/api/fba/${id}`, { method: 'DELETE' });
            if (res.ok) fetchData();
          } catch (err) { alert(err.message); }
        }
      });
    });

    // Mark as shipped listeners
    fbaTbody.querySelectorAll('.btn-mark-shipped').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        try {
          const res = await authFetch(`/api/fba/${id}/status`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'Đã tạo Shipment' })
          });
          if (res.ok) fetchData();
        } catch (err) { alert(err.message); }
      });
    });

    lucide.createIcons();
  }



  // Handle forms submissions
  if (formAddProduct) {
    formAddProduct.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const asin = document.getElementById('product-asin').value;
        const sku = document.getElementById('product-sku').value;
        const description = document.getElementById('product-desc').value;
        const parentAsin = document.getElementById('product-parent-asin').value;
        const multiplier = document.getElementById('product-multiplier').value;
        const isEdit = document.querySelector('#modal-add-product h2').innerText.includes('Chỉnh sửa');

        const method = isEdit ? 'PUT' : 'POST';
        const url = isEdit ? `/api/products/${asin}` : '/api/products';

        const res = await authFetch(url, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ asin, sku, description, parentAsin, multiplier })
        });
        
        if (res.ok) {
          formAddProduct.reset();
          document.getElementById('product-asin').readOnly = false;
          document.querySelector('#modal-add-product h2').innerText = 'Thêm mã ASIN mới vào hệ thống';
          document.querySelector('#form-add-product button[type="submit"]').innerText = 'Lưu sản phẩm';
          closeModal();
          fetchData();
        } else {
          const errData = await res.json();
          alert("Lỗi: " + errData.error);
        }
      } catch (err) {
        alert("Lỗi mạng: " + err.message);
      }
    });
  }

  if (formAddOrder) {
    formAddOrder.addEventListener('submit', async (e) => {
      e.preventDefault();
      const asin = selectOrderAsin.value.toUpperCase().trim();
      const qtyOrdered = document.getElementById('order-qty').value;
      const orderNumber = document.getElementById('order-number').value;
      const tracking = document.getElementById('order-tracking').value;
      const transitStatus = document.getElementById('order-status').value;
      const note = document.getElementById('order-note').value;
      const newDescription = document.getElementById('order-new-desc').value;

      if (!asin) {
        alert("Vui lòng nhập hoặc chọn sản phẩm (ASIN)");
        return;
      }

      try {
        const res = await authFetch('/api/purchasing', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ asin, qtyOrdered, orderNumber, tracking, note, newDescription, transitStatus })
        });

        if (res.ok) {
          formAddOrder.reset();
          const newAsinDescContainer = document.getElementById('new-asin-desc-container');
          const orderNewDescInput = document.getElementById('order-new-desc');
          if (newAsinDescContainer) newAsinDescContainer.style.display = 'none';
          if (orderNewDescInput) orderNewDescInput.removeAttribute('required');
          fetchData();
        } else {
          const errData = await res.json();
          alert("Lỗi: " + errData.error);
        }
      } catch (err) {
        alert("Lỗi mạng: " + err.message);
      }
    });
  }

  if (formAddFbm) {
    // Drop-zone UX
    const dropZone = document.getElementById('fbm-label-drop-zone');
    const labelInput = document.getElementById('fbm-label');
    const labelFilename = document.getElementById('fbm-label-filename');

    if (dropZone && labelInput) {
      ['dragenter', 'dragover'].forEach(ev => dropZone.addEventListener(ev, e => {
        e.preventDefault();
        dropZone.style.borderColor = 'var(--primary-color)';
        dropZone.style.background = 'rgba(99,102,241,0.08)';
      }));
      ['dragleave', 'drop'].forEach(ev => dropZone.addEventListener(ev, () => {
        dropZone.style.borderColor = '';
        dropZone.style.background = '';
      }));
      dropZone.addEventListener('drop', e => {
        e.preventDefault();
        const files = e.dataTransfer.files;
        if (files.length > 0) {
          // Programmatically assign to file input via DataTransfer
          const dt = new DataTransfer();
          dt.items.add(files[0]);
          labelInput.files = dt.files;
          if (labelFilename) {
            labelFilename.textContent = '✓ ' + files[0].name;
            labelFilename.style.display = 'block';
          }
        }
      });
      labelInput.addEventListener('change', () => {
        if (labelInput.files.length > 0 && labelFilename) {
          labelFilename.textContent = '✓ ' + labelInput.files[0].name;
          labelFilename.style.display = 'block';
        }
      });
    }

    formAddFbm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const orderNumber = document.getElementById('fbm-order-number') ? document.getElementById('fbm-order-number').value.trim() : '';
      const asin = document.getElementById('fbm-asin').value.toUpperCase().trim();
      const sku = document.getElementById('fbm-sku').value.trim();
      const customerName = document.getElementById('fbm-customer').value.trim();
      const qty = document.getElementById('fbm-qty').value;
      const tracking = document.getElementById('fbm-tracking').value.trim();
      const note = document.getElementById('fbm-note').value.trim();
      const labelFile = document.getElementById('fbm-label') ? document.getElementById('fbm-label').files[0] : null;

      if (!asin) {
        alert('Vui lòng nhập hoặc chọn mã ASIN');
        return;
      }

      const submitBtn = formAddFbm.querySelector('button[type="submit"]');
      const originalText = submitBtn ? submitBtn.textContent : '';
      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Đang lưu...'; }

      try {
        // Step 1: Create FBM order
        const res = await authFetch('/api/fbm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderNumber, asin, sku, qty, tracking, note, customerName })
        });

        if (!res.ok) {
          const errData = await res.json();
          alert('Lỗi: ' + errData.error);
          return;
        }

        const result = await res.json();
        const newFbmId = result.fbm && result.fbm.id;

        // Step 2: If label file selected, upload + stamp it
        if (labelFile && newFbmId) {
          if (submitBtn) submitBtn.textContent = 'Đang xử lý label...';
          const formData = new FormData();
          formData.append('label', labelFile);

          const labelRes = await authFetch(`/api/fbm/${newFbmId}/upload-label`, {
            method: 'POST',
            body: formData
          });

          const labelResult = await labelRes.json();
          if (!labelRes.ok) {
            alert('Đã tạo đơn FBM thành công nhưng lỗi xử lý label: ' + labelResult.error);
          } else {
            const preview = document.getElementById('fbm-label-preview');
            if (preview) {
              preview.style.display = 'block';
              preview.innerHTML = `✅ ${labelResult.message} — <a href="${labelResult.labelUrl}" target="_blank" style="color:var(--success);font-weight:600;">Xem label đã thêm SKU</a>`;
            }
          }
        }

        formAddFbm.reset();
        if (labelFilename) { labelFilename.textContent = ''; labelFilename.style.display = 'none'; }
        fetchData();
      } catch (err) {
        alert('Lỗi mạng: ' + err.message);
      } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = originalText; }
      }
    });
  }

  // Auto-suggest and select SKU based on ASIN in FBM form
  const fbmAsinInput = document.getElementById('fbm-asin');
  const fbmSkuInput = document.getElementById('fbm-sku');
  const fbmSkuDatalist = document.getElementById('fbm-sku-list-data');
  if (fbmAsinInput && fbmSkuInput && fbmSkuDatalist) {
    fbmAsinInput.addEventListener('input', () => {
      const asinVal = fbmAsinInput.value.toUpperCase().trim();
      const matchingProds = (window.productMappings || productMappings || []).filter(p => p.asin.toUpperCase() === asinVal);
      fbmSkuDatalist.innerHTML = '';
      if (matchingProds.length > 0) {
        matchingProds.forEach(p => {
          if (p.sku) {
            const option = document.createElement('option');
            option.value = p.sku;
            option.innerText = p.sku;
            fbmSkuDatalist.appendChild(option);
          }
        });
        // Autofill first matching SKU
        fbmSkuInput.value = matchingProds[0].sku || '';
      } else {
        fbmSkuInput.value = '';
      }
    });
  }

  // Bulk PDF Label Multi-Page Upload & AI Parser
  const btnImportBulkPdf = document.getElementById('btn-import-bulk-pdf');
  const inputBulkPdf = document.getElementById('input-bulk-pdf');
  if (btnImportBulkPdf && inputBulkPdf) {
    btnImportBulkPdf.addEventListener('click', (e) => {
      if (e.target !== inputBulkPdf) inputBulkPdf.click();
    });

    inputBulkPdf.addEventListener('change', async () => {
      if (inputBulkPdf.files.length === 0) return;
      const file = inputBulkPdf.files[0];
      if (!file.name.toLowerCase().endsWith('.pdf')) {
        alert('Vui lòng chọn file định dạng PDF.');
        return;
      }

      const originalText = btnImportBulkPdf.innerHTML;
      btnImportBulkPdf.disabled = true;
      btnImportBulkPdf.innerHTML = '⏳ Đang bóc tách PDF AI...';

      try {
        const formData = new FormData();
        formData.append('labelFile', file);

        const res = await fetch('/api/fbm/upload-bulk-pdf', {
          method: 'POST',
          headers: getAuthHeader(),
          body: formData
        });

        const data = await res.json();
        if (data.success) {
          alert(`🎉 ${data.message}\nTổng số trang PDF đã bóc tách: ${data.totalPages}`);
          fetchFbm();
          fetchStock();
        } else {
          alert('❌ Lỗi: ' + (data.error || 'Không thể xử lý file PDF'));
        }
      } catch (err) {
        alert('❌ Lỗi kết nối: ' + err.message);
      } finally {
        btnImportBulkPdf.disabled = false;
        btnImportBulkPdf.innerHTML = originalText;
        inputBulkPdf.value = '';
      }
    });
  }

  if (formEditOrder) {
    formEditOrder.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('edit-order-id').value;
      const data = {
        asin: document.getElementById('edit-order-asin').value,
        qtyOrdered: document.getElementById('edit-order-qty').value,
        orderNumber: document.getElementById('edit-order-number').value,
        tracking: document.getElementById('edit-order-tracking').value,
        transitStatus: document.getElementById('edit-order-status').value,
        note: document.getElementById('edit-order-note').value
      };

      try {
        const res = await authFetch(`/api/purchasing/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
        if (res.ok) {
          closeEditOrderModal();
          fetchData();
        } else {
          const err = await res.json();
          alert("Lỗi: " + err.error);
        }
      } catch (err) { alert(err.message); }
    });
  }

  // Search input events
  if (searchStock) searchStock.addEventListener('input', renderStock);
  if (searchPo) searchPo.addEventListener('input', renderPo);
  if (searchPurchasing) searchPurchasing.addEventListener('input', renderPurchasing);
  if (searchFbm) searchFbm.addEventListener('input', renderFbm);

  // FBM Date Filter Events
  const inputFilterFbmDate = document.getElementById('filter-fbm-date');
  if (inputFilterFbmDate) {
    inputFilterFbmDate.addEventListener('change', (e) => {
      filterFbmDate = e.target.value;
      renderFbm();
    });
  }

  const btnFbmFilterToday = document.getElementById('btn-fbm-filter-today');
  if (btnFbmFilterToday) {
    btnFbmFilterToday.addEventListener('click', () => {
      const today = new Date();
      const yyyy = today.getFullYear();
      const mm = String(today.getMonth() + 1).padStart(2, '0');
      const dd = String(today.getDate()).padStart(2, '0');
      filterFbmDate = `${yyyy}-${mm}-${dd}`;
      if (inputFilterFbmDate) inputFilterFbmDate.value = filterFbmDate;
      renderFbm();
    });
  }

  const btnFbmFilterAll = document.getElementById('btn-fbm-filter-all');
  if (btnFbmFilterAll) {
    btnFbmFilterAll.addEventListener('click', () => {
      filterFbmDate = '';
      if (inputFilterFbmDate) inputFilterFbmDate.value = '';
      renderFbm();
    });
  }
  if (searchFba) searchFba.addEventListener('input', renderFba);

  // CSV Export
  if (btnExport) {
    btnExport.addEventListener('click', () => {
      window.location.href = '/api/export-stock';
    });
  }

  // Raw JSON Backup Export
  const btnBackupDownload = document.getElementById('btn-backup-download');
  if (btnBackupDownload) {
    btnBackupDownload.addEventListener('click', () => {
      window.location.href = '/api/backup/download';
    });
  }

  if (btnExportFba) {
    btnExportFba.addEventListener('click', () => {
      window.location.href = '/api/export-fba';
    });
  }

  if (btnExportFbm) {
    btnExportFbm.addEventListener('click', () => {
      window.location.href = '/api/export-fbm';
    });
  }

  // Manual Tracking Sync button
  const btnSyncTracking = document.getElementById('btn-sync-tracking');
  if (btnSyncTracking) {
    btnSyncTracking.addEventListener('click', async () => {
      btnSyncTracking.disabled = true;
      const originalText = btnSyncTracking.innerHTML;
      btnSyncTracking.innerHTML = '<i data-lucide="refresh-cw" class="spin" style="width: 14px; height: 14px; vertical-align: middle;"></i> Đang đồng bộ...';
      if (window.lucide) lucide.createIcons();
      
      try {
        const res = await authFetch('/api/purchasing/sync-tracking', { method: 'POST' });
        if (res.ok) {
          const data = await res.json();
          if (data.updated) {
            alert("Đã cập nhật hành trình vận đơn thành công!");
          } else {
            alert("Không có thay đổi hành trình mới hoặc chưa cấu hình API Key.");
          }
          fetchData();
        } else {
          alert("Lỗi khi đồng bộ vận đơn.");
        }
      } catch (err) {
        alert("Lỗi kết nối: " + err.message);
      } finally {
        btnSyncTracking.disabled = false;
        btnSyncTracking.innerHTML = originalText;
        if (window.lucide) lucide.createIcons();
      }
    });
  }

  // --- CSV Import ---
  if (btnImportCsv) {
    btnImportCsv.addEventListener('click', async () => {
      if (confirm("Bạn có chắc chắn muốn nhập sản phẩm từ file Master CSV? Tất cả các ASIN và mô tả mới sẽ được đồng bộ vào hệ thống.")) {
        btnImportCsv.disabled = true;
        const originalHtml = btnImportCsv.innerHTML;
        btnImportCsv.innerHTML = '<i data-lucide="refresh-cw" class="spin" style="width: 14px; height: 14px; vertical-align: middle;"></i> Đang nhập...';
        if (window.lucide) lucide.createIcons();
        
        try {
          const res = await authFetch('/api/products/import-csv', { method: 'POST' });
          const data = await res.json();
          if (res.ok) {
            alert(data.message || "Import sản phẩm thành công!");
            fetchData();
          } else {
            alert("Lỗi khi import CSV: " + (data.error || "Không rõ nguyên nhân"));
          }
        } catch (err) {
          alert("Lỗi mạng khi import: " + err.message);
        } finally {
          btnImportCsv.disabled = false;
          btnImportCsv.innerHTML = originalHtml;
          if (window.lucide) lucide.createIcons();
        }
      }
    });
  }

  // --- FBA Packing List Modal (Multi-box) ---
  const fbaBoxesContainer = document.getElementById('fba-boxes-container');
  const fbaSummaryPanel = document.getElementById('fba-summary-panel');
  const fbaSummaryContent = document.getElementById('fba-summary-content');

  const closeFbaModal = () => {
    if (modalAddFba) {
      modalAddFba.classList.remove('active');
      if (formAddFba) formAddFba.reset();
      if (fbaBoxesContainer) fbaBoxesContainer.innerHTML = '';
      if (fbaSummaryPanel) fbaSummaryPanel.style.display = 'none';
    }
  };

  if (btnCloseFbaModal) btnCloseFbaModal.addEventListener('click', closeFbaModal);
  if (btnCancelFbaModal) btnCancelFbaModal.addEventListener('click', closeFbaModal);

  function updateFbaSummary() {
    if (!fbaBoxesContainer || !fbaSummaryPanel || !fbaSummaryContent) return;
    const boxCards = fbaBoxesContainer.querySelectorAll('.fba-box-card');
    const asinTotals = {};
    let totalBoxes = 0;

    boxCards.forEach(card => {
      totalBoxes++;
      card.querySelectorAll('.fba-box-item-row').forEach(row => {
        const asin = (row.querySelector('.box-item-asin')?.value || '').toUpperCase().trim();
        const qty = Number(row.querySelector('.box-item-qty')?.value || 0);
        if (asin && qty > 0) {
          asinTotals[asin] = (asinTotals[asin] || 0) + qty;
        }
      });
    });

    const totalUnits = Object.values(asinTotals).reduce((a, b) => a + b, 0);
    if (totalBoxes === 0 || totalUnits === 0) {
      fbaSummaryPanel.style.display = 'none';
      return;
    }

    fbaSummaryPanel.style.display = 'block';
    let html = `<div style="background:rgba(0,0,0,0.2);padding:6px 10px;border-radius:6px;font-weight:700;">📦 ${totalBoxes} thùng &nbsp;·&nbsp; 🔢 ${totalUnits} units tổng</div>`;
    for (const [asin, qty] of Object.entries(asinTotals)) {
      const match = (window.productMappings || productMappings || []).find(p => p.asin.toUpperCase() === asin);
      html += `<div style="display:flex;align-items:center;gap:6px;padding:3px 8px;background:rgba(0,0,0,0.1);border-radius:4px;">
        <code style="color:var(--primary-color);font-size:11px;">${asin}</code>
        ${match ? `<code style="color:var(--warning);font-size:10px;">${match.sku}</code>` : ''}
        <strong style="color:var(--success);margin-left:auto;">${qty} units</strong>
      </div>`;
    }
    fbaSummaryContent.innerHTML = html;
  }

  function addFbaItemToBox(boxItemsList, boxCard) {
    const rowId = 'box-item-' + Date.now() + '-' + Math.floor(Math.random() * 999);
    const row = document.createElement('div');
    row.className = 'fba-box-item-row';
    row.style.cssText = 'display:flex;gap:8px;align-items:flex-end;margin-bottom:6px;';
    row.innerHTML = `
      <div style="flex:2.5;">
        <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:3px;">ASIN</label>
        <input type="text" class="box-item-asin" list="fbm-asin-list-data" placeholder="ASIN..." autocomplete="off"
          style="padding:7px 10px;font-size:12px;background:rgba(0,0,0,0.25);border:1px solid var(--border-color);color:var(--text-main);border-radius:var(--radius-sm);width:100%;">
      </div>
      <div style="flex:2.5;">
        <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:3px;">SKU</label>
        <input type="text" class="box-item-sku" list="box-sku-list-${rowId}" placeholder="SKU (tự điền)..."
          style="padding:7px 10px;font-size:12px;background:rgba(0,0,0,0.25);border:1px solid var(--border-color);color:var(--text-main);border-radius:var(--radius-sm);width:100%;">
        <datalist id="box-sku-list-${rowId}"></datalist>
      </div>
      <div style="flex:1;">
        <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:3px;">Units</label>
        <input type="number" class="box-item-qty" min="1" placeholder="SL" 
          style="padding:7px 8px;font-size:12px;background:rgba(0,0,0,0.25);border:1px solid var(--border-color);color:var(--text-main);border-radius:var(--radius-sm);width:100%;">
      </div>
      <button type="button" class="btn-remove-box-item" title="Xóa dòng"
        style="color:var(--danger);width:28px;height:28px;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.05);border:1px solid var(--border-color);border-radius:6px;cursor:pointer;">
        <i data-lucide="x" style="width:12px;height:12px;"></i>
      </button>
    `;
    boxItemsList.appendChild(row);

    // ASIN autocomplete → fill SKU
    const asinInput = row.querySelector('.box-item-asin');
    const skuInput = row.querySelector('.box-item-sku');
    const skuDl = row.querySelector(`#box-sku-list-${rowId}`);
    const qtyInput = row.querySelector('.box-item-qty');

    asinInput.addEventListener('input', () => {
      const val = asinInput.value.toUpperCase().trim();
      const matches = (window.productMappings || productMappings || []).filter(p => p.asin.toUpperCase() === val);
      if (skuDl) {
        skuDl.innerHTML = '';
        matches.forEach(p => {
          if (p.sku) {
            const opt = document.createElement('option');
            opt.value = p.sku;
            skuDl.appendChild(opt);
          }
        });
        if (matches.length > 0) skuInput.value = matches[0].sku || '';
        else skuInput.value = '';
      }
      updateFbaSummary();
    });
    qtyInput.addEventListener('input', updateFbaSummary);

    row.querySelector('.btn-remove-box-item').addEventListener('click', () => {
      row.remove();
      updateFbaSummary();
      if (window.lucide) lucide.createIcons();
    });

    if (window.lucide) lucide.createIcons();
  }

  let boxCounter = 0;

  function reindexFbaBoxes() {
    if (!fbaBoxesContainer) return;
    const cards = fbaBoxesContainer.querySelectorAll('.fba-box-card');
    cards.forEach((card, idx) => {
      const boxNum = idx + 1;
      const titleDiv = card.querySelector('.box-title-label');
      if (titleDiv) {
        titleDiv.innerHTML = `<i data-lucide="package-2" style="width:14px;height:14px;"></i> Thùng #${boxNum}`;
      }
    });
    boxCounter = cards.length;
    if (window.lucide) lucide.createIcons();
    updateCatalogBoxTargets();
  }

  function renderFbaCatalog(items) {
    const container = document.getElementById('fba-catalog-list');
    if (!container) return;
    container.innerHTML = '';
    
    if (!items || items.length === 0) {
      container.innerHTML = '<div style="color:var(--text-muted);font-size:12px;text-align:center;padding:20px;">Không tìm thấy sản phẩm nào</div>';
      return;
    }

    let boxOptionsHtml = '';
    for (let i = 1; i <= boxCounter; i++) {
      boxOptionsHtml += `<option value="${i}">Thùng #${i}</option>`;
    }
    if (boxOptionsHtml === '') {
      boxOptionsHtml = '<option value="">-- Hết thùng --</option>';
    }

    items.forEach(p => {
      const card = document.createElement('div');
      card.style.cssText = 'background: rgba(0,0,0,0.2); border: 1px solid var(--border-color); border-radius: var(--radius-sm); padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; font-size: 12px;';
      
      const currentStock = p.currentStock !== undefined ? p.currentStock : (p.inboundQty - p.outboundQty);
      let stockBadgeClass = 'success';
      if (currentStock === 0) {
        stockBadgeClass = 'danger';
      } else if (currentStock <= 10) {
        stockBadgeClass = 'warning';
      }

      card.innerHTML = `
        <div style="font-weight: 600; color: var(--text-main); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${p.description}">
          ${p.description}
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 4px;">
          <span style="font-family: monospace; color: var(--primary-color); font-weight: 700;">ASIN: ${p.asin}</span>
          <span style="font-family: monospace; color: var(--warning); font-weight: bold;">SKU: ${p.sku || '-'}</span>
        </div>
        <div style="display: flex; align-items: center; justify-content: space-between; border-top: 1px solid rgba(255,255,255,0.05); padding-top: 8px; margin-top: 4px; flex-wrap: wrap; gap: 8px;">
          <span class="badge ${stockBadgeClass}" style="padding: 2px 6px; font-size: 11px; margin: 0;">Kho: ${currentStock} units</span>
          
          <div style="display: flex; align-items: center; gap: 6px; margin-left: auto;">
            <select class="catalog-box-target" style="padding: 4px 6px; font-size: 11px; background: rgba(0,0,0,0.3); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px; height: 26px;">
              ${boxOptionsHtml}
            </select>
            <input type="number" class="catalog-qty-input" min="1" value="1" 
              style="width: 45px; padding: 4px 6px; font-size: 11px; background: rgba(0,0,0,0.3); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px; text-align: center; height: 26px; box-sizing: border-box;">
            <button type="button" class="btn-catalog-add btn btn-primary" style="padding: 4px 8px; font-size: 11px; border-radius: 4px; display: flex; align-items: center; gap: 3px; height: 26px;">
              <i data-lucide="plus" style="width: 10px; height: 10px;"></i> Thêm
            </button>
          </div>
        </div>
      `;

      card.querySelector('.btn-catalog-add').addEventListener('click', () => {
        const boxTargetVal = Number(card.querySelector('.catalog-box-target').value);
        const qtyVal = Number(card.querySelector('.catalog-qty-input').value);
        if (isNaN(boxTargetVal) || qtyVal <= 0) return;
        
        addProductToBox(boxTargetVal, p.asin, p.sku, qtyVal);
      });

      container.appendChild(card);
    });
    
    if (window.lucide) lucide.createIcons();
  }

  function updateCatalogBoxTargets() {
    const container = document.getElementById('fba-catalog-list');
    if (!container) return;

    let boxOptionsHtml = '';
    for (let i = 1; i <= boxCounter; i++) {
      boxOptionsHtml += `<option value="${i}">Thùng #${i}</option>`;
    }
    if (boxOptionsHtml === '') {
      boxOptionsHtml = '<option value="">-- Hết thùng --</option>';
    }

    container.querySelectorAll('.catalog-box-target').forEach(select => {
      const currentVal = select.value;
      select.innerHTML = boxOptionsHtml;
      if (currentVal && select.querySelector(`option[value="${currentVal}"]`)) {
        select.value = currentVal;
      }
    });
  }

  function addProductToBox(boxIndex, asin, sku, qty) {
    if (!fbaBoxesContainer) return;
    const cards = fbaBoxesContainer.querySelectorAll('.fba-box-card');
    const card = cards[boxIndex - 1];
    if (!card) return;

    const itemsList = card.querySelector('.box-items-list');
    
    let existingRow = null;
    itemsList.querySelectorAll('.fba-box-item-row').forEach(row => {
      const rowAsin = (row.querySelector('.box-item-asin')?.value || '').toUpperCase().trim();
      if (rowAsin === asin.toUpperCase().trim()) {
        existingRow = row;
      }
    });

    if (existingRow) {
      const qtyInput = existingRow.querySelector('.box-item-qty');
      if (qtyInput) {
        qtyInput.value = Number(qtyInput.value || 0) + qty;
      }
    } else {
      const rowId = 'box-item-' + Date.now() + '-' + Math.floor(Math.random() * 999);
      const row = document.createElement('div');
      row.className = 'fba-box-item-row';
      row.style.cssText = 'display:flex;gap:8px;align-items:flex-end;margin-bottom:6px;';
      row.innerHTML = `
        <div style="flex:2.5;">
          <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:3px;">ASIN</label>
          <input type="text" class="box-item-asin" list="fbm-asin-list-data" placeholder="ASIN..." autocomplete="off"
            style="padding:7px 10px;font-size:12px;background:rgba(0,0,0,0.25);border:1px solid var(--border-color);color:var(--text-main);border-radius:var(--radius-sm);width:100%;"
            value="${asin}">
        </div>
        <div style="flex:2.5;">
          <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:3px;">SKU</label>
          <input type="text" class="box-item-sku" list="box-sku-list-${rowId}" placeholder="SKU (tự điền)..."
            style="padding:7px 10px;font-size:12px;background:rgba(0,0,0,0.25);border:1px solid var(--border-color);color:var(--text-main);border-radius:var(--radius-sm);width:100%;"
            value="${sku || ''}">
          <datalist id="box-sku-list-${rowId}"></datalist>
        </div>
        <div style="flex:1;">
          <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:3px;">Units</label>
          <input type="number" class="box-item-qty" min="1" placeholder="SL" 
            style="padding:7px 8px;font-size:12px;background:rgba(0,0,0,0.25);border:1px solid var(--border-color);color:var(--text-main);border-radius:var(--radius-sm);width:100%;"
            value="${qty}">
        </div>
        <button type="button" class="btn-remove-box-item" title="Xóa dòng"
          style="color:var(--danger);width:28px;height:28px;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.05);border:1px solid var(--border-color);border-radius:6px;cursor:pointer;">
          <i data-lucide="x" style="width:12px;height:12px;"></i>
        </button>
      `;
      
      const emptyRow = itemsList.querySelector('.fba-box-item-row');
      if (emptyRow) {
        const emptyAsin = (emptyRow.querySelector('.box-item-asin')?.value || '').trim();
        const emptyQty = (emptyRow.querySelector('.box-item-qty')?.value || '').trim();
        if (!emptyAsin && !emptyQty) {
          emptyRow.remove();
        }
      }

      itemsList.appendChild(row);

      const asinInput = row.querySelector('.box-item-asin');
      const skuInput = row.querySelector('.box-item-sku');
      const skuDl = row.querySelector(`#box-sku-list-${rowId}`);
      const qtyInput = row.querySelector('.box-item-qty');

      asinInput.addEventListener('input', () => {
        const val = asinInput.value.toUpperCase().trim();
        const matches = (window.productMappings || productMappings || []).filter(p => p.asin.toUpperCase() === val);
        if (skuDl) {
          skuDl.innerHTML = '';
          matches.forEach(p => {
            if (p.sku) {
              const opt = document.createElement('option');
              opt.value = p.sku;
              skuDl.appendChild(opt);
            }
          });
          if (matches.length > 0) skuInput.value = matches[0].sku || '';
          else skuInput.value = '';
        }
        updateFbaSummary();
      });
      qtyInput.addEventListener('input', updateFbaSummary);

      row.querySelector('.btn-remove-box-item').addEventListener('click', () => {
        row.remove();
        updateFbaSummary();
        if (window.lucide) lucide.createIcons();
      });
    }

    updateFbaSummary();
    if (window.lucide) lucide.createIcons();
  }

  function addFbaBox() {
    if (!fbaBoxesContainer) return;
    boxCounter++;
    const boxNum = boxCounter;
    const card = document.createElement('div');
    card.className = 'fba-box-card';
    card.style.cssText = `border:1px solid var(--border-color);border-radius:var(--radius-md);padding:14px;background:rgba(0,0,0,0.12);`;

    card.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <div class="box-title-label" style="font-size:12px;font-weight:700;color:var(--warning);display:flex;align-items:center;gap:6px;">
          <i data-lucide="package-2" style="width:14px;height:14px;"></i>
          Thùng #${boxNum}
        </div>
        <button type="button" class="btn-remove-box" title="Xóa thùng này"
          style="color:var(--danger);font-size:11px;padding:3px 8px;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);border-radius:5px;cursor:pointer;">
          Xóa thùng
        </button>
      </div>
      <!-- Box dimensions row -->
      <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
        <div style="flex:1;min-width:60px;">
          <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:3px;">Dài (L) inch</label>
          <input type="number" class="box-dim-l" min="0" step="0.1" placeholder="0"
            style="padding:6px 8px;font-size:12px;background:rgba(0,0,0,0.2);border:1px solid var(--border-color);color:var(--text-main);border-radius:var(--radius-sm);width:100%;">
        </div>
        <div style="flex:1;min-width:60px;">
          <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:3px;">Rộng (W) inch</label>
          <input type="number" class="box-dim-w" min="0" step="0.1" placeholder="0"
            style="padding:6px 8px;font-size:12px;background:rgba(0,0,0,0.2);border:1px solid var(--border-color);color:var(--text-main);border-radius:var(--radius-sm);width:100%;">
        </div>
        <div style="flex:1;min-width:60px;">
          <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:3px;">Cao (H) inch</label>
          <input type="number" class="box-dim-h" min="0" step="0.1" placeholder="0"
            style="padding:6px 8px;font-size:12px;background:rgba(0,0,0,0.2);border:1px solid var(--border-color);color:var(--text-main);border-radius:var(--radius-sm);width:100%;">
        </div>
        <div style="flex:1;min-width:70px;">
          <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:3px;">Cân nặng (lbs)</label>
          <input type="text" class="box-weight" placeholder="0 lbs"
            style="padding:6px 8px;font-size:12px;background:rgba(0,0,0,0.2);border:1px solid var(--border-color);color:var(--text-main);border-radius:var(--radius-sm);width:100%;">
        </div>
      </div>
      <!-- Items list -->
      <div class="box-items-list" style="display:flex;flex-direction:column;min-height:38px;"></div>
      <button type="button" class="btn-add-box-item"
        style="margin-top:6px;font-size:11px;color:var(--primary-color);background:rgba(99,102,241,0.08);border:1px dashed rgba(99,102,241,0.4);border-radius:5px;padding:5px 10px;cursor:pointer;display:flex;align-items:center;gap:4px;width:100%;justify-content:center;">
        <i data-lucide="plus" style="width:11px;height:11px;"></i> Thêm ASIN vào thùng này
      </button>
    `;

    fbaBoxesContainer.appendChild(card);

    const itemsList = card.querySelector('.box-items-list');
    addFbaItemToBox(itemsList, card);

    card.querySelector('.btn-add-box-item').addEventListener('click', () => {
      addFbaItemToBox(itemsList, card);
    });
    card.querySelector('.btn-remove-box').addEventListener('click', () => {
      card.remove();
      reindexFbaBoxes();
      updateFbaSummary();
    });

    if (window.lucide) lucide.createIcons();
    reindexFbaBoxes();
    updateFbaSummary();
  }

  if (btnAddFba) {
    btnAddFba.addEventListener('click', async () => {
      if (modalAddFba) {
        boxCounter = 0;
        modalAddFba.classList.add('active');
        if (fbaBoxesContainer) fbaBoxesContainer.innerHTML = '';
        if (fbaSummaryPanel) fbaSummaryPanel.style.display = 'none';
        addFbaBox();
        
        // Fetch current stock list to render catalog picker
        try {
          const res = await authFetch('/api/products');
          const stockItems = await res.json();
          const sortedItems = stockItems.sort((a, b) => {
            const aHasStock = a.currentStock > 0 ? 1 : 0;
            const bHasStock = b.currentStock > 0 ? 1 : 0;
            if (aHasStock !== bHasStock) return bHasStock - aHasStock;
            return a.description.localeCompare(b.description);
          });
          window.fbaCatalog = sortedItems;
          renderFbaCatalog(sortedItems);
        } catch (err) {
          console.error("Lỗi khi tải danh mục kho hàng:", err);
        }
      }
    });
  }

  const fbaCatalogSearch = document.getElementById('fba-catalog-search');
  if (fbaCatalogSearch) {
    fbaCatalogSearch.addEventListener('input', () => {
      const query = fbaCatalogSearch.value.toLowerCase().trim();
      if (!window.fbaCatalog) return;
      const filtered = window.fbaCatalog.filter(p => {
        return p.asin.toLowerCase().includes(query) || 
               (p.sku || '').toLowerCase().includes(query) || 
               (p.description || '').toLowerCase().includes(query);
      });
      renderFbaCatalog(filtered);
    });
  }

  const btnFbaAddBox = document.getElementById('btn-fba-add-box');
  if (btnFbaAddBox) {
    btnFbaAddBox.addEventListener('click', () => {
      addFbaBox();
    });
  }

  if (formAddFba) {
    formAddFba.addEventListener('submit', async (e) => {
      e.preventDefault();

      const tracking = document.getElementById('fba-tracking')?.value.trim();
      const note = document.getElementById('fba-note')?.value.trim();

      if (!tracking) {
        alert('Vui lòng nhập Shipment Name / ID!');
        return;
      }

      // Collect boxes
      const boxCards = fbaBoxesContainer ? fbaBoxesContainer.querySelectorAll('.fba-box-card') : [];
      const boxes = [];

      for (const card of boxCards) {
        const l = card.querySelector('.box-dim-l')?.value || 0;
        const w = card.querySelector('.box-dim-w')?.value || 0;
        const h = card.querySelector('.box-dim-h')?.value || 0;
        const weight = card.querySelector('.box-weight')?.value || '';
        const contents = [];

        card.querySelectorAll('.fba-box-item-row').forEach(row => {
          const asin = (row.querySelector('.box-item-asin')?.value || '').toUpperCase().trim();
          const sku = (row.querySelector('.box-item-sku')?.value || '').trim();
          const qty = Number(row.querySelector('.box-item-qty')?.value || 0);
          if (asin && qty > 0) contents.push({ asin, sku, qty });
        });

        if (contents.length > 0) {
          boxes.push({ dims: { l: Number(l), w: Number(w), h: Number(h) }, weight, contents });
        }
      }

      if (boxes.length === 0) {
        alert('Vui lòng thêm ít nhất một thùng hàng có sản phẩm hợp lệ!');
        return;
      }

      const submitBtn = formAddFba.querySelector('button[type="submit"]');
      const origText = submitBtn ? submitBtn.innerHTML : '';
      if (submitBtn) { submitBtn.disabled = true; submitBtn.innerHTML = '⏳ Đang lưu...'; }

      try {
        const res = await authFetch('/api/fba', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tracking, note, boxes })
        });
        const data = await res.json();
        if (res.ok) {
          closeFbaModal();
          fetchData();
          alert(`✅ Đã tạo Packing List ${data.fba.id} thành công!\n📦 ${data.fba.totalBoxes} thùng · ${data.fba.summary.reduce((a,s)=>a+s.totalQty,0)} units\nTồn kho đã được trừ tương ứng.`);
        } else {
          alert('Lỗi: ' + (data.error || 'Không rõ nguyên nhân'));
        }
      } catch (err) {
        alert('Lỗi mạng: ' + err.message);
      } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = origText; }
        if (window.lucide) lucide.createIcons();
      }
    });
  }

  // =============================================================
  // RETAIL ARBITRAGE (RA) IN-STORE MODULE
  // =============================================================

  // Form Submission: Add RA purchase
  if (formAddRa) {
    formAddRa.addEventListener('submit', async (e) => {
      e.preventDefault();

      const date = document.getElementById('ra-date').value.trim();
      const buyer = document.getElementById('ra-buyer').value.trim();
      const store = document.getElementById('ra-store').value.trim();
      const storeAddress = document.getElementById('ra-store-address').value.trim();
      const asin = document.getElementById('ra-asin').value.trim();
      const productId = document.getElementById('ra-prod-id').value.trim();
      const pack = document.getElementById('ra-pack').value.trim();
      const qtyNeeded = document.getElementById('ra-qty-needed').value;
      const qtyBought = document.getElementById('ra-qty-bought').value;
      const costUnit = document.getElementById('ra-cost-unit').value;
      const status = document.getElementById('ra-status').value;
      const note = document.getElementById('ra-note').value.trim();

      const receiptFileInput = document.getElementById('ra-receipt');
      const file = receiptFileInput ? receiptFileInput.files[0] : null;

      const submitBtn = formAddRa.querySelector('button[type="submit"]');
      const origText = submitBtn ? submitBtn.innerText : 'Lưu đơn mua RA';
      if (submitBtn) { submitBtn.disabled = true; submitBtn.innerText = '⏳ Đang lưu...'; }

      try {
        const res = await authFetch('/api/ra', {
          method: 'POST',
          body: JSON.stringify(AUTH.whBody({
            date, buyer, store, storeAddress, asin, productId, pack,
            qtyNeeded: qtyNeeded ? Number(qtyNeeded) : null,
            qtyBought: Number(qtyBought),
            costUnit: costUnit ? Number(costUnit) : null,
            status, note
          }))
        });
        const result = await res.json();

        if (res.ok) {
          // If there is a receipt file, upload it
          if (file && result.ra && result.ra.id) {
            const formData = new FormData();
            formData.append('receipt', file);
            await authFetch(`/api/ra/${result.ra.id}/upload-receipt`, {
              method: 'POST',
              body: formData
            });
          }

          formAddRa.reset();
          resetRaReceiptZone();
          fetchData();
          alert('✅ Đã ghi nhận đơn mua hàng RA thành công!');
        } else {
          alert('Lỗi: ' + result.error);
        }
      } catch (err) {
        alert('Lỗi mạng: ' + err.message);
      } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.innerText = origText; }
      }
    });
  }

  // Drag and Drop for RA Receipt
  const raReceiptDropZone = document.getElementById('ra-receipt-drop-zone');
  const raReceiptInput = document.getElementById('ra-receipt');
  const raReceiptFilename = document.getElementById('ra-receipt-filename');
  const raReceiptDropText = document.getElementById('ra-receipt-drop-text');

  if (raReceiptDropZone && raReceiptInput) {
    // Highlight drop zone dragover
    ['dragenter', 'dragover'].forEach(eventName => {
      raReceiptDropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        raReceiptDropZone.style.borderColor = 'var(--primary-color)';
        raReceiptDropZone.style.background = 'rgba(99, 102, 241, 0.1)';
      }, false);
    });

    ['dragleave', 'drop'].forEach(eventName => {
      raReceiptDropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        raReceiptDropZone.style.borderColor = 'var(--border-color)';
        raReceiptDropZone.style.background = 'rgba(0,0,0,0.1)';
      }, false);
    });

    raReceiptDropZone.addEventListener('drop', (e) => {
      const dt = e.dataTransfer;
      const files = dt.files;
      if (files.length > 0) {
        raReceiptInput.files = files;
        updateRaReceiptLabel(files[0].name);
      }
    });

    raReceiptInput.addEventListener('change', () => {
      if (raReceiptInput.files.length > 0) {
        updateRaReceiptLabel(raReceiptInput.files[0].name);
      }
    });
  }

  function updateRaReceiptLabel(filename) {
    if (raReceiptFilename && raReceiptDropText) {
      raReceiptFilename.innerText = `📄 ${filename}`;
      raReceiptFilename.style.display = 'block';
      raReceiptDropText.style.display = 'none';
    }
  }

  function resetRaReceiptZone() {
    if (raReceiptFilename && raReceiptDropText) {
      raReceiptFilename.innerText = '';
      raReceiptFilename.style.display = 'none';
      raReceiptDropText.style.display = 'block';
      if (raReceiptInput) raReceiptInput.value = '';
    }
  }

  // Render RA Purchase History List
  function renderRa() {
    const tbody = document.getElementById('ra-list-body');
    if (!tbody) return;

    const searchTerm = (searchRa ? searchRa.value : '').toLowerCase().trim();
    const filtered = ra.filter(item => 
      item.asin.toLowerCase().includes(searchTerm) ||
      (item.buyer && item.buyer.toLowerCase().includes(searchTerm)) ||
      (item.store && item.store.toLowerCase().includes(searchTerm)) ||
      (item.productName && item.productName.toLowerCase().includes(searchTerm))
    );

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="11" class="txt-center" style="padding: 24px; color: var(--text-dark);">
            Không tìm thấy lịch sử mua hàng RA nào.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = '';
    filtered.forEach(item => {
      const tr = document.createElement('tr');
      
      let statusBadge = '';
      if (item.status === 'Đã về prep' || item.status === 'Đã nhập kho') {
        statusBadge = '<span class="badge success">Đã về kho prep</span>';
      } else if (item.status === 'Đang chuyển về prep') {
        statusBadge = '<span class="badge warning">Đang vận chuyển</span>';
      } else if (item.status === 'Chưa mua') {
        statusBadge = '<span class="badge info">Chưa mua</span>';
      } else {
        statusBadge = `<span class="badge danger">${item.status}</span>`;
      }

      // Receipt link/button
      let receiptHtml = '';
      if (item.receiptUrl) {
        const ext = item.receiptUrl.split('.').pop().toLowerCase();
        const icon = ext === 'pdf' ? 'file-text' : 'image';
        receiptHtml = `
          <a href="${item.receiptUrl}" target="_blank" class="btn btn-secondary btn-xs" style="display:inline-flex; align-items:center; gap:4px; padding:3px 8px;" title="Xem hóa đơn">
            <i data-lucide="${icon}" style="width:12px; height:12px;"></i> Hóa đơn
          </a>
        `;
      } else {
        receiptHtml = `
          <label class="btn-icon btn-upload-receipt" data-id="${item.id}" title="Upload hóa đơn"
            style="color:var(--primary-color); cursor:pointer; display:inline-flex; align-items:center; gap:4px; font-size:11px; padding:3px 6px; border:1px dashed var(--primary-color); border-radius:4px;">
            <i data-lucide="upload" style="width:12px; height:12px;"></i> Upload
            <input type="file" class="ra-upload-receipt-input" data-id="${item.id}" accept=".pdf,.png,.jpg,.jpeg,.webp" style="display:none;">
          </label>
        `;
      }

      const totalCostText = item.totalCost ? `$${Number(item.totalCost).toFixed(2)}` : '-';
      const costUnitText = item.costUnit ? `$${Number(item.costUnit).toFixed(2)}` : '-';

      tr.innerHTML = `
        <td>${item.date || ''}</td>
        <td><strong>${item.buyer || ''}</strong></td>
        <td>
          <div style="font-weight: 600;">${item.store || ''}</div>
          <small class="text-muted">${item.storeAddress || ''}</small>
        </td>
        <td><strong class="code-url" style="color:var(--primary-color);">${item.asin}</strong></td>
        <td>
          <div class="desc-text" style="font-size:12px; max-width:180px;" title="${item.productName || ''}">${item.productName || ''}</div>
          ${item.productId ? `<small class="text-muted" style="font-family: monospace;">UPC: ${item.productId}</small>` : ''}
          ${item.pack ? `<div style="font-size:10px; color:var(--warning); margin-top:2px;">${item.pack}</div>` : ''}
        </td>
        <td class="txt-center">
          <span style="font-weight:600; color:#fff;">${item.qtyBought || 0}</span>
          ${item.qtyNeeded ? `<br><small class="text-muted">Cần: ${item.qtyNeeded}</small>` : ''}
        </td>
        <td>
          <div style="font-size:12px;">${costUnitText}</div>
          <strong style="color:var(--success); font-size:13px;">${totalCostText}</strong>
        </td>
        <td>${statusBadge}</td>
        <td class="txt-center">${receiptHtml}</td>
        <td style="font-style: italic; color: var(--text-muted); font-size:12px; max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${item.note || ''}">${item.note || '-'}</td>
        <td>
          <div style="display:flex; gap:6px; justify-content:center;">
            <button class="btn-icon btn-edit-ra" data-id="${item.id}" title="Sửa" style="color:var(--warning);">
              <i data-lucide="edit-3" style="width:14px; height:14px;"></i>
            </button>
            <button class="btn-icon btn-delete-ra" data-id="${item.id}" title="Xóa" style="color:var(--danger);">
              <i data-lucide="trash-2" style="width:14px; height:14px;"></i>
            </button>
          </div>
        </td>
      `;
      tbody.appendChild(tr);
    });

    // Bind Edit buttons
    tbody.querySelectorAll('.btn-edit-ra').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const order = ra.find(item => item.id === id);
        if (order) {
          document.getElementById('edit-ra-id').value = order.id;
          document.getElementById('edit-ra-date').value = order.date || '';
          document.getElementById('edit-ra-buyer').value = order.buyer || '';
          document.getElementById('edit-ra-store').value = order.store || '';
          document.getElementById('edit-ra-store-address').value = order.storeAddress || '';
          document.getElementById('edit-ra-asin').value = order.asin || '';
          document.getElementById('edit-ra-prod-id').value = order.productId || '';
          document.getElementById('edit-ra-pack').value = order.pack || '';
          document.getElementById('edit-ra-qty-needed').value = order.qtyNeeded || '';
          document.getElementById('edit-ra-qty-bought').value = order.qtyBought || '';
          document.getElementById('edit-ra-cost-unit').value = order.costUnit || '';
          document.getElementById('edit-ra-status').value = order.status || 'Đang chuyển về prep';
          document.getElementById('edit-ra-note').value = order.note || '';
          modalEditRa.classList.add('active');
        }
      });
    });

    // Bind Delete buttons
    tbody.querySelectorAll('.btn-delete-ra').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (confirm('Xác nhận xóa đơn mua RA này? Việc này sẽ trừ số lượng ra khỏi tồn kho nếu trạng thái đã về prep.')) {
          try {
            const res = await authFetch(`/api/ra/${id}`, { method: 'DELETE' });
            if (res.ok) fetchData();
          } catch (err) { alert(err.message); }
        }
      });
    });

    // Bind individual upload receipt file inputs
    tbody.querySelectorAll('.ra-upload-receipt-input').forEach(input => {
      input.addEventListener('change', async () => {
        const id = input.getAttribute('data-id');
        const file = input.files[0];
        if (!file || !id) return;

        const row = input.closest('tr');
        const receiptCell = row ? row.querySelector('td:nth-last-child(3)') : null;
        if (receiptCell) receiptCell.innerHTML = '<span style="font-size:11px;color:var(--text-muted);">⏳ Đang lưu...</span>';

        try {
          const formData = new FormData();
          formData.append('receipt', file);
          const res = await authFetch(`/api/ra/${id}/upload-receipt`, { method: 'POST', body: formData });
          if (res.ok) {
            alert('✅ Tải lên hóa đơn thành công!');
            fetchData();
          } else {
            const result = await res.json();
            alert('Lỗi: ' + result.error);
            fetchData();
          }
        } catch (err) {
          alert('Lỗi mạng: ' + err.message);
          fetchData();
        }
      });
    });

    if (window.lucide) lucide.createIcons();
  }

  // Search filter keyup listener
  if (searchRa) {
    searchRa.addEventListener('keyup', renderRa);
  }

  // Edit RA Modal close actions
  const closeEditRaModal = () => modalEditRa.classList.remove('active');
  if (btnCloseEditRa) btnCloseEditRa.addEventListener('click', closeEditRaModal);
  if (btnCancelEditRa) btnCancelEditRa.addEventListener('click', closeEditRaModal);

  // Form submission: Edit RA
  if (formEditRa) {
    formEditRa.addEventListener('submit', async (e) => {
      e.preventDefault();

      const id = document.getElementById('edit-ra-id').value;
      const date = document.getElementById('edit-ra-date').value.trim();
      const buyer = document.getElementById('edit-ra-buyer').value.trim();
      const store = document.getElementById('edit-ra-store').value.trim();
      const storeAddress = document.getElementById('edit-ra-store-address').value.trim();
      const asin = document.getElementById('edit-ra-asin').value.trim();
      const productId = document.getElementById('edit-ra-prod-id').value.trim();
      const pack = document.getElementById('edit-ra-pack').value.trim();
      const qtyNeeded = document.getElementById('edit-ra-qty-needed').value;
      const qtyBought = document.getElementById('edit-ra-qty-bought').value;
      const costUnit = document.getElementById('edit-ra-cost-unit').value;
      const status = document.getElementById('edit-ra-status').value;
      const note = document.getElementById('edit-ra-note').value.trim();

      const submitBtn = formEditRa.querySelector('button[type="submit"]');
      if (submitBtn) { submitBtn.disabled = true; submitBtn.innerText = '⏳ Đang lưu...'; }

      try {
        const res = await authFetch(`/api/ra/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date, buyer, store, storeAddress, asin, productId, pack,
            qtyNeeded: qtyNeeded ? Number(qtyNeeded) : null,
            qtyBought: Number(qtyBought),
            costUnit: costUnit ? Number(costUnit) : null,
            status, note
          })
        });

        if (res.ok) {
          closeEditRaModal();
          fetchData();
          alert('✅ Cập nhật đơn mua RA thành công!');
        } else {
          const result = await res.json();
          alert('Lỗi: ' + result.error);
        }
      } catch (err) {
        alert('Lỗi mạng: ' + err.message);
      } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.innerText = 'Cập nhật đơn mua RA'; }
      }
    });
  }

  // Export RA button action
  if (btnExportRa) {
    btnExportRa.addEventListener('click', () => {
      window.location.href = '/api/export-ra';
    });
  }

  
  // === USER MANAGEMENT (Admin Only) ===
  const tabUsers = document.querySelector('[data-tab="users"]');
  const viewUsers = document.getElementById('view-users');
  const tableUsersBody = document.getElementById('table-users-body');
  const modalUser = document.getElementById('modal-user');
  const btnAddUser = document.getElementById('btn-add-user');
  const btnCloseUserModal = document.getElementById('btn-close-user-modal');
  const btnCancelUser = document.getElementById('btn-cancel-user');
  const formUser = document.getElementById('form-user');
  const userWarehouseSelect = document.getElementById('user-warehouseId');

  let allUsers = [];

  async function fetchUsers() {
    if (!tableUsersBody) return;
    try {
      const res = await fetch('/api/auth/users', { headers: AUTH.headers() });
      if (!res.ok) throw new Error('Không có quyền truy cập');
      allUsers = await res.json();
      renderUsers(allUsers);
    } catch(e) {
      tableUsersBody.innerHTML = '<tr><td colspan="6">Lỗi tải danh sách người dùng</td></tr>';
    }
  }

  function renderUsers(users) {
    if (!tableUsersBody) return;
    tableUsersBody.innerHTML = '';
    if (users.length === 0) {
      tableUsersBody.innerHTML = '<tr><td colspan="6">Chưa có người dùng nào.</td></tr>';
      return;
    }

    users.forEach(u => {
      const tr = document.createElement('tr');
      const whName = u.warehouseId ? u.warehouseId : (u.role === 'admin' ? 'Tất cả (Admin)' : 'Không xác định');
      
      tr.innerHTML = `
        <td><strong>${u.username}</strong></td>
        <td>${u.displayName}</td>
        <td><span class="badge ${u.role === 'admin' ? 'badge-info' : 'badge-warning'}">${u.role}</span></td>
        <td>${whName}</td>
        <td><span class="badge ${u.active ? 'badge-success' : 'badge-danger'}">${u.active ? 'Hoạt động' : 'Đã khóa'}</span></td>
        <td style="text-align:center; display:flex; gap: 4px; justify-content:center;">
          <button class="btn btn-icon btn-edit-user" data-id="${u.id}" title="Sửa">✎</button>
          <button class="btn btn-icon btn-del-user text-danger" data-id="${u.id}" title="Xóa">🗑</button>
        </td>
      `;
      tableUsersBody.appendChild(tr);
    });

    document.querySelectorAll('.btn-edit-user').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = e.currentTarget.getAttribute('data-id');
        openUserModal(id);
      });
    });

    document.querySelectorAll('.btn-del-user').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const id = e.currentTarget.getAttribute('data-id');
        if (confirm('Bạn có chắc chắn muốn xóa tài khoản này? Toàn bộ quyền truy cập sẽ bị mất vĩnh viễn.')) {
          try {
            const res = await fetch(`/api/auth/users/${id}`, { method: 'DELETE', headers: AUTH.headers() });
            if (res.ok) { alert('Đã xóa thành công!'); fetchUsers(); }
            else alert('Xóa thất bại');
          } catch(e) { alert(e.message); }
        }
      });
    });
  }

  async function populateWarehouseSelect() {
    if (!userWarehouseSelect) return;
    try {
      const res = await fetch('/api/warehouses');
      const whs = await res.json();
      userWarehouseSelect.innerHTML = '<option value="">-- Không chọn --</option>';
      whs.forEach(wh => {
        const opt = document.createElement('option');
        opt.value = wh.id;
        opt.textContent = `${wh.name} (${wh.id})`;
        userWarehouseSelect.appendChild(opt);
      });
    } catch(e) {}
  }

  function openUserModal(id = null) {
    if (!modalUser) return;
    document.getElementById('modal-user-title').textContent = id ? 'Cập nhật Tài khoản' : 'Tạo Tài khoản mới';
    
    if (id) {
      const u = allUsers.find(x => x.id === id);
      if (u) {
        document.getElementById('user-id').value = u.id;
        document.getElementById('user-username').value = u.username;
        document.getElementById('user-username').disabled = true; // prevent changing username
        document.getElementById('user-password').value = '';
        document.getElementById('user-password').placeholder = 'Nhập mật khẩu mới (hoặc để trống nếu không đổi)';
        document.getElementById('user-password').required = false;
        document.getElementById('user-displayname').value = u.displayName;
        document.getElementById('user-role').value = u.role;
        document.getElementById('user-warehouseId').value = u.warehouseId || '';
        document.getElementById('user-active').value = String(u.active);
      }
    } else {
      document.getElementById('form-user').reset();
      document.getElementById('user-id').value = '';
      document.getElementById('user-username').disabled = false;
      document.getElementById('user-password').placeholder = 'Nhập mật khẩu...';
      document.getElementById('user-password').required = true;
    }
    
    populateWarehouseSelect();
    modalUser.classList.add('active');
  }

  function closeUserModal() {
    if (modalUser) modalUser.classList.remove('active');
  }

  if (btnAddUser) btnAddUser.addEventListener('click', () => openUserModal());
  if (btnCloseUserModal) btnCloseUserModal.addEventListener('click', closeUserModal);
  if (btnCancelUser) btnCancelUser.addEventListener('click', closeUserModal);

  if (formUser) {
    formUser.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('user-id').value;
      const payload = {
        username: document.getElementById('user-username').value,
        password: document.getElementById('user-password').value,
        displayName: document.getElementById('user-displayname').value,
        role: document.getElementById('user-role').value,
        warehouseId: document.getElementById('user-warehouseId').value || null,
        active: document.getElementById('user-active').value === 'true'
      };

      if (id && !payload.password) delete payload.password; // Don't update if empty

      const url = id ? `/api/auth/users/${id}` : '/api/auth/users';
      const method = id ? 'PUT' : 'POST';

      try {
        const res = await fetch(url, {
          method,
          headers: { ...AUTH.headers(), 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (res.ok) {
          alert('Lưu thành công!');
          closeUserModal();
          fetchUsers();
        } else {
          const err = await res.json();
          alert('Lỗi: ' + err.error);
        }
      } catch(e) {
        alert('Lỗi mạng');
      }
    });
  }
  
  if (tabUsers) {
    tabUsers.addEventListener('click', () => {
      fetchUsers();
    });
  }

  // Initialize data fetch
  fetchData();

  // Auto-refresh data every 5 seconds (to capture live Discord Bot updates instantly!)
  setInterval(() => {
    fetchData();
  }, 5000);


});

