const fs = require('fs');

const indexHtmlPath = 'public/index.html';
let html = fs.readFileSync(indexHtmlPath, 'utf8');

// Add the view-users section if it doesn't exist
if (!html.includes('id="view-users"')) {
  const userView = `
        <!-- Tab: Users Management (Admin Only) -->
        <section id="view-users" class="tab-view admin-only">
          <div class="section-header">
            <h2>Quản lý Tài khoản (Phân quyền)</h2>
            <div class="header-actions">
              <button id="btn-add-user" class="btn btn-primary">
                <i data-lucide="user-plus"></i> Tạo tài khoản mới
              </button>
            </div>
          </div>
          
          <div class="card table-card mt-4">
            <div class="table-responsive">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Tài khoản</th>
                    <th>Tên hiển thị</th>
                    <th>Vai trò</th>
                    <th>Kho phụ trách</th>
                    <th>Trạng thái</th>
                    <th style="width: 120px; text-align: center;">Thao tác</th>
                  </tr>
                </thead>
                <tbody id="table-users-body">
                  <tr><td colspan="6" style="text-align:center;">Đang tải dữ liệu...</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
`;
  // insert right before </main> which is inside </div> 
  const insertionPoint = html.lastIndexOf('      </div>\\n    </main>');
  if (insertionPoint !== -1) {
    html = html.substring(0, insertionPoint) + userView + html.substring(insertionPoint);
  } else {
      console.log('Failed to find insertion point for view-users');
  }
}

// Add modal-user if it doesn't exist
if (!html.includes('id="modal-user"')) {
  const userModal = `
  <!-- MODAL: ADD/EDIT USER -->
  <div class="modal" id="modal-user">
    <div class="modal-content">
      <div class="modal-header">
        <h2 id="modal-user-title">Tạo Tài khoản mới</h2>
        <button class="close-modal" id="btn-close-user-modal">&times;</button>
      </div>
      <form id="form-user">
        <input type="hidden" id="user-id">
        <div class="form-group">
          <label>Tên đăng nhập (Username) *</label>
          <input type="text" id="user-username" class="form-control" required placeholder="Ví dụ: tx_manager">
        </div>
        <div class="form-group">
          <label>Mật khẩu (Password) *</label>
          <input type="text" id="user-password" class="form-control" required placeholder="Nhập mật khẩu (hiển thị để dễ lưu)">
          <small class="text-muted" style="display:block;margin-top:4px;">Lưu ý: Mật khẩu hiện tại đang lưu dưới dạng văn bản thường (plain text) để Boss dễ quản lý/chỉnh sửa cho các kho.</small>
        </div>
        <div class="form-group">
          <label>Tên hiển thị (Tên NV) *</label>
          <input type="text" id="user-displayname" class="form-control" required placeholder="Ví dụ: Team Texas">
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Vai trò *</label>
            <select id="user-role" class="form-control" required style="width: 100%">
              <option value="warehouse">Quản lý Kho (Warehouse)</option>
              <option value="admin">Admin / Boss (Full Quyền)</option>
            </select>
          </div>
          <div class="form-group">
            <label>Kho Phụ trách</label>
            <select id="user-warehouseId" class="form-control" style="width: 100%">
              <!-- JS will populate -->
            </select>
            <small class="text-muted" style="display:block;margin-top:4px;">Chỉ có tác dụng với Vai trò Quản lý kho.</small>
          </div>
        </div>
        <div class="form-group">
          <label>Trạng thái Tài khoản</label>
          <select id="user-active" class="form-control" style="width: 100%">
            <option value="true">Đang hoạt động (Active)</option>
            <option value="false">Đã khóa (Disabled)</option>
          </select>
        </div>
        <div class="modal-footer" style="margin-top: 24px;">
          <button type="button" class="btn btn-secondary" id="btn-cancel-user">Hủy bỏ</button>
          <button type="submit" class="btn btn-primary" id="btn-save-user">Lưu Tài khoản</button>
        </div>
      </form>
    </div>
  </div>
`;
  const insertionPoint2 = html.indexOf('  <!-- Modal: Add Product -->');
  if (insertionPoint2 !== -1) {
    html = html.substring(0, insertionPoint2) + userModal + html.substring(insertionPoint2);
  } else {
      console.log('Failed to find insertion point for modal');
  }
}

fs.writeFileSync(indexHtmlPath, html);
console.log('injected users ui into index.html');
