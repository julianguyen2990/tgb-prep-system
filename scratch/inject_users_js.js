const fs = require('fs');
const appJsPath = 'public/app.js';
let appJs = fs.readFileSync(appJsPath, 'utf8');

const injectionPoint = '// Initialize data fetch';
if (!appJs.includes('// === USER MANAGEMENT (Admin Only) ===') && appJs.includes(injectionPoint)) {
  const userLogic = `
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
      
      tr.innerHTML = \`
        <td><strong>\${u.username}</strong></td>
        <td>\${u.displayName}</td>
        <td><span class="badge \${u.role === 'admin' ? 'badge-info' : 'badge-warning'}">\${u.role}</span></td>
        <td>\${whName}</td>
        <td><span class="badge \${u.active ? 'badge-success' : 'badge-danger'}">\${u.active ? 'Hoạt động' : 'Đã khóa'}</span></td>
        <td style="text-align:center; display:flex; gap: 4px; justify-content:center;">
          <button class="btn btn-icon btn-edit-user" data-id="\${u.id}" title="Sửa">\u270E</button>
          <button class="btn btn-icon btn-del-user text-danger" data-id="\${u.id}" title="Xóa">\uD83D\uDDD1</button>
        </td>
      \`;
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
            const res = await fetch(\`/api/auth/users/\${id}\`, { method: 'DELETE', headers: AUTH.headers() });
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
        opt.textContent = \`\${wh.name} (\${wh.id})\`;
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

      const url = id ? \`/api/auth/users/\${id}\` : '/api/auth/users';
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

  `;
  appJs = appJs.replace(injectionPoint, userLogic + '\\n  ' + injectionPoint);
  fs.writeFileSync(appJsPath, appJs);
  console.log('Injected user logic into app.js');
} else {
  console.log('Already injected or missing injection point');
}
