const fs = require('fs');

const indexHtmlPath = 'public/index.html';
let html = fs.readFileSync(indexHtmlPath, 'utf8');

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
  html = html.replace(/<\/section>\s*<\/div>\s*<\/main>/, '</section>' + userView + '      </div>\\n    </main>');
  fs.writeFileSync(indexHtmlPath, html);
  console.log('injected users ui view into index.html');
}
