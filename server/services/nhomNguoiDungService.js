const fs = require('fs');
const path = require('path');
const axios = require('axios');
const db = require('./db');
const hisService = require('./hisService');
const cauhinhService = require('./cauhinhService');
const logService = require('./logService');

const CACHE_FILE = path.join(__dirname, '../../data/nhom_nguoidung_cache.json');

const DEFAULT_SAMPLE_ROLES = [
  {
    roleId: 43,
    roleCode: 'INTEGRATE_ACCOUNT',
    roleName: 'Tài khoản tích hợp',
    description: 'Tài khoản tích hợp liên thông',
    tenantId: 1308,
    departmentGroupId: 1,
    roleDeptGroups: [{ departmentGroupId: 1, id: { roleId: 43, departmentGroupId: 1 } }],
    userRoles: [{ userId: 1040 }, { userId: 1041 }]
  },
  {
    roleId: 23,
    roleCode: 'KCB',
    roleName: 'Khám chữa bệnh',
    description: 'Bác sĩ / Y sĩ khám chữa bệnh trạm y tế',
    tenantId: 1308,
    departmentGroupId: 1,
    roleDeptGroups: [{ departmentGroupId: 1, id: { roleId: 23, departmentGroupId: 1 } }],
    userRoles: [{ userId: 1042 }]
  },
  {
    roleId: 2,
    roleCode: 'QTHT',
    roleName: 'Quản trị hệ thống',
    description: 'Quản trị hệ thống trạm y tế',
    tenantId: 1308,
    departmentGroupId: 1,
    roleDeptGroups: [{ departmentGroupId: 1, id: { roleId: 2, departmentGroupId: 1 } }],
    userRoles: [{ userId: 1043 }]
  },
  {
    roleId: 1,
    roleCode: 'ADMIN_REGION_1',
    roleName: 'Quản trị tỉnh mức 1',
    description: 'Quản trị tỉnh mức 1',
    tenantId: 1308,
    departmentGroupId: 1,
    roleDeptGroups: [{ departmentGroupId: 1, id: { roleId: 1, departmentGroupId: 1 } }],
    userRoles: []
  }
];

const DEFAULT_DEPT_GROUPS = [
  { id: 1, code: 'TYT', name: 'Trạm y tế', description: null, moduleId: null }
];

function getCachedData() {
  if (fs.existsSync(CACHE_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    } catch (e) {
      return { roles: DEFAULT_SAMPLE_ROLES, deptGroups: DEFAULT_DEPT_GROUPS };
    }
  }
  return { roles: DEFAULT_SAMPLE_ROLES, deptGroups: DEFAULT_DEPT_GROUPS };
}

function saveCacheData(data) {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {
    console.error('Lỗi ghi cache nhóm người dùng:', e.message);
  }
}

/**
 * Lấy station từ ID hoặc trạm đầu tiên có tài khoản HMIS
 */
function resolveStation(stationId) {
  let station = null;
  if (stationId) {
    station = db.getStationById(stationId, true);
  }
  if (!station) {
    const stations = db.getStations(true);
    station = stations.find(s => s.username && s.password && s.url && s.url.includes('hmis.vn')) || stations[0];
  }
  return station;
}

/**
 * Tạo headers xác thực HMIS
 */
async function getAuthContext(station) {
  if (!station || !station.username || !station.password) {
    throw new Error('Chưa cấu hình tài khoản trạm y tế hợp lệ để kết nối HMIS');
  }
  const auth = await cauhinhService.loginToHmis(station);
  return {
    auth,
    headers: {
      'Authorization': `Bearer ${auth.token}`,
      'region-code': auth.region,
      'Origin': auth.targetUrl.replace(/\/$/, ''),
      'Referer': auth.targetUrl,
      'Content-Type': 'application/json'
    }
  };
}

/**
 * 1. Lấy danh sách nhóm người dùng
 */
async function getRoles(stationId = null, filter = '') {
  const station = resolveStation(stationId);
  const cache = getCachedData();

  if (!station || !station.username || !station.password) {
    return {
      success: true,
      fromCache: true,
      data: cache.roles || DEFAULT_SAMPLE_ROLES,
      total: (cache.roles || DEFAULT_SAMPLE_ROLES).length,
      station: station ? { id: station.id, name: station.name } : null
    };
  }

  try {
    const { auth, headers } = await getAuthContext(station);
    let searchUrl = `${auth.gateway}common/role/search?page=0&size=500&sort=roleId,desc`;
    if (filter) {
      searchUrl += `&filter=${encodeURIComponent(filter)}`;
    } else {
      searchUrl += `&filter=roleId!=0`;
    }

    const res = await axios.get(searchUrl, { headers, timeout: 15000, validateStatus: () => true });

    if (res.status === 200 && res.data?.data) {
      const content = res.data.data.content || [];
      const total = res.data.data.totalElements ?? content.length;

      // Cập nhật cache
      cache.roles = content;
      saveCacheData(cache);

      return {
        success: true,
        fromCache: false,
        data: content,
        total,
        station: { id: station.id, name: station.name, code: station.code }
      };
    } else {
      throw new Error(res.data?.message || `Lỗi cổng HMIS HTTP ${res.status}`);
    }
  } catch (err) {
    console.warn(`[NhomNguoiDung] Không kết nối được cổng HMIS (${err.message}), trả về dữ liệu cache cục bộ`);
    return {
      success: true,
      fromCache: true,
      errorMsg: err.message,
      data: cache.roles || DEFAULT_SAMPLE_ROLES,
      total: (cache.roles || DEFAULT_SAMPLE_ROLES).length,
      station: station ? { id: station.id, name: station.name, code: station.code } : null
    };
  }
}

/**
 * 2. Lấy danh mục nhóm khoa (department-group)
 */
async function getDepartmentGroups(stationId = null) {
  const station = resolveStation(stationId);
  const cache = getCachedData();

  if (!station || !station.username || !station.password) {
    return {
      success: true,
      fromCache: true,
      data: cache.deptGroups || DEFAULT_DEPT_GROUPS
    };
  }

  try {
    const { auth, headers } = await getAuthContext(station);
    const res = await axios.get(`${auth.gateway}common/department-group/search?filter=id!=0&page=0&size=1000&sort=id,desc`, {
      headers,
      timeout: 10000,
      validateStatus: () => true
    });

    if (res.status === 200 && res.data?.data) {
      const rawContent = res.data.data.content || res.data.data || [];
      const content = (Array.isArray(rawContent) && rawContent.length > 0)
        ? rawContent
        : (cache.deptGroups?.length ? cache.deptGroups : DEFAULT_DEPT_GROUPS);
      cache.deptGroups = content;
      saveCacheData(cache);
      return { success: true, fromCache: false, data: content };
    } else {
      return { success: true, fromCache: true, data: cache.deptGroups || DEFAULT_DEPT_GROUPS };
    }
  } catch (err) {
    return { success: true, fromCache: true, data: cache.deptGroups || DEFAULT_DEPT_GROUPS };
  }
}

/**
 * 3. Thêm mới nhóm người dùng (POST common/role/custom)
 */
async function createRole(stationId, roleData) {
  const station = resolveStation(stationId);
  if (!station) throw new Error('Không tìm thấy thông tin trạm y tế');

  const { roleCode, roleName, departmentGroupId, description } = roleData;
  if (!roleCode || !roleName || !departmentGroupId) {
    throw new Error('Vui lòng điền đầy đủ Mã nhóm ND, Tên nhóm ND và Nhóm khoa');
  }

  const { auth, headers } = await getAuthContext(station);
  const payload = {
    roleCode: String(roleCode).trim(),
    roleName: String(roleName).trim(),
    departmentGroupId: Number(departmentGroupId),
    description: description ? String(description).trim() : ''
  };

  const res = await axios.post(`${auth.gateway}common/role/custom`, payload, {
    headers,
    timeout: 15000,
    validateStatus: () => true
  });

  if (res.status === 200 && (res.data?.code === 0 || res.data?.code === 200 || res.data?.data)) {
    try {
      logService.logAction({
        actionType: 'them_nhom_nguoidung',
        actionTitle: `Thêm nhóm người dùng ${payload.roleCode} (${station.name})`,
        summary: `Tạo mới nhóm người dùng: ${payload.roleName} (Mã: ${payload.roleCode})`,
        sourceType: 'user_action',
        totalStations: 1,
        successCount: 1,
        failedCount: 0
      });
    } catch (e) {}

    return {
      success: true,
      message: 'Thêm mới nhóm người dùng thành công',
      data: res.data.data
    };
  } else {
    throw new Error(res.data?.message || 'Lỗi tạo mới nhóm người dùng trên HMIS');
  }
}

/**
 * 4. Cập nhật nhóm người dùng (PUT common/role/custom/update)
 */
async function updateRole(stationId, roleData) {
  const station = resolveStation(stationId);
  if (!station) throw new Error('Không tìm thấy thông tin trạm y tế');

  const { roleId, roleCode, roleName, departmentGroupId, description } = roleData;
  if (!roleId || !roleCode || !roleName || !departmentGroupId) {
    throw new Error('Thiếu thông tin ID, Mã nhóm, Tên nhóm hoặc Nhóm khoa');
  }

  const { auth, headers } = await getAuthContext(station);
  const payload = {
    roleId: Number(roleId),
    roleCode: String(roleCode).trim(),
    roleName: String(roleName).trim(),
    departmentGroupId: Number(departmentGroupId),
    description: description ? String(description).trim() : ''
  };

  const res = await axios.put(`${auth.gateway}common/role/custom/update`, payload, {
    headers,
    timeout: 15000,
    validateStatus: () => true
  });

  if (res.status === 200 && (res.data?.code === 0 || res.data?.code === 200 || res.data?.data)) {
    try {
      logService.logAction({
        actionType: 'sua_nhom_nguoidung',
        actionTitle: `Cập nhật nhóm người dùng ${payload.roleCode} (${station.name})`,
        summary: `Đã cập nhật thông tin nhóm người dùng: ${payload.roleName}`,
        sourceType: 'user_action',
        totalStations: 1,
        successCount: 1,
        failedCount: 0
      });
    } catch (e) {}

    return {
      success: true,
      message: 'Cập nhật nhóm người dùng thành công',
      data: res.data.data
    };
  } else {
    throw new Error(res.data?.message || 'Lỗi cập nhật nhóm người dùng trên HMIS');
  }
}

/**
 * 5. Xóa nhóm người dùng (DELETE common/role?id=${roleId})
 */
async function deleteRole(stationId, roleId) {
  const station = resolveStation(stationId);
  if (!station) throw new Error('Không tìm thấy thông tin trạm y tế');
  if (!roleId) throw new Error('Chưa cung cấp roleId cần xóa');

  const { auth, headers } = await getAuthContext(station);
  const res = await axios.delete(`${auth.gateway}common/role?id=${roleId}`, {
    headers,
    timeout: 15000,
    validateStatus: () => true
  });

  if (res.status === 200 && (res.data?.code === 0 || res.data?.code === 200 || res.data?.data)) {
    try {
      logService.logAction({
        actionType: 'xoa_nhom_nguoidung',
        actionTitle: `Xóa nhóm người dùng #${roleId} (${station.name})`,
        summary: `Đã xóa nhóm người dùng ID ${roleId} trên cổng HMIS`,
        sourceType: 'user_action',
        totalStations: 1,
        successCount: 1,
        failedCount: 0
      });
    } catch (e) {}

    return { success: true, message: 'Đã xóa nhóm người dùng thành công' };
  } else {
    throw new Error(res.data?.message || 'Lỗi xóa nhóm người dùng trên HMIS');
  }
}

/**
 * Helper đệ quy map cây menu
 */
function mapMenus(list) {
  if (!list || list.length === 0) return [];
  return list.map(item => {
    const isGroup = item.children && item.children.length > 0 && item.type === 'GROUP';
    const permissionIds = item.permissions ? item.permissions.map(p => p.permissionId) : [];
    const node = {
      title: item.title,
      key: permissionIds.length > 0 ? permissionIds : item.id,
      id: item.id,
      screenId: item.screenId ?? null,
      isLeaf: !isGroup,
      permissions: item.permissions || []
    };
    if (item.children && item.children.length > 0) {
      node.children = mapMenus(item.children);
    }
    return node;
  });
}

/**
 * 6. Lấy danh sách cây chức năng phân quyền (POST common/menus/search)
 */
async function getRoleMenus(stationId, roleId) {
  const station = resolveStation(stationId);
  if (!station) throw new Error('Không tìm thấy thông tin trạm y tế');
  if (!roleId) throw new Error('Chưa cung cấp roleId');

  const { auth, headers } = await getAuthContext(station);

  // Tải đồng thời: chức năng ĐÃ CẤP (excludeRole = false) và CHƯA CẤP (excludeRole = true)
  const [assignedRes, unassignedRes] = await Promise.all([
    axios.post(`${auth.gateway}common/menus/search`, {
      keyword: { roleId: Number(roleId), excludeRole: false },
      page: 0,
      size: 100
    }, { headers, timeout: 15000, validateStatus: () => true }),

    axios.post(`${auth.gateway}common/menus/search`, {
      keyword: { roleId: Number(roleId), excludeRole: true },
      page: 0,
      size: 100
    }, { headers, timeout: 15000, validateStatus: () => true })
  ]);

  const assignedContent = assignedRes.data?.data?.content || [];
  const unassignedContent = unassignedRes.data?.data?.content || [];

  const treeLeft = assignedContent.map(mod => ({
    title: mod.moduleName,
    key: `mod_${mod.moduleId}`,
    moduleId: mod.moduleId,
    children: mapMenus(mod.menuTree)
  }));

  const treeRight = unassignedContent.map(mod => ({
    title: mod.moduleName,
    key: `mod_${mod.moduleId}`,
    moduleId: mod.moduleId,
    children: mapMenus(mod.menuTree)
  }));

  return {
    success: true,
    roleId: Number(roleId),
    treeLeft,
    treeRight
  };
}

/**
 * 7. Gán quyền chức năng cho nhóm (POST common/role/assign-role)
 */
async function assignRolePermissions(stationId, roleId, permissionIds) {
  const station = resolveStation(stationId);
  if (!station) throw new Error('Không tìm thấy thông tin trạm y tế');
  if (!roleId) throw new Error('Chưa cung cấp roleId');

  const { auth, headers } = await getAuthContext(station);
  const payload = {
    roleId: Number(roleId),
    permissionIds: Array.isArray(permissionIds) ? permissionIds.map(Number).filter(Boolean) : []
  };

  const res = await axios.post(`${auth.gateway}common/role/assign-role`, payload, {
    headers,
    timeout: 20000,
    validateStatus: () => true
  });

  if (res.status === 200 && (res.data?.code === 0 || res.data?.code === 200 || res.data?.data)) {
    try {
      logService.logAction({
        actionType: 'phanquyen_chucnang',
        actionTitle: `Cập nhật phân quyền chức năng nhóm #${roleId} (${station.name})`,
        summary: `Đã phân quyền ${payload.permissionIds.length} chức năng cho nhóm #${roleId}`,
        sourceType: 'user_action',
        totalStations: 1,
        successCount: 1,
        failedCount: 0
      });
    } catch (e) {}

    return { success: true, message: 'Phân quyền chức năng thành công' };
  } else {
    throw new Error(res.data?.message || 'Lỗi gán phân quyền chức năng trên HMIS');
  }
}

/**
 * 8. Thu hồi quyền chức năng khỏi nhóm (POST common/role/remove-permission)
 */
async function removeRolePermissions(stationId, roleId, permissionIds) {
  const station = resolveStation(stationId);
  if (!station) throw new Error('Không tìm thấy thông tin trạm y tế');

  const { auth, headers } = await getAuthContext(station);
  const payload = {
    roleId: Number(roleId),
    permissionIds: Array.isArray(permissionIds) ? permissionIds.map(Number).filter(Boolean) : []
  };

  const res = await axios.post(`${auth.gateway}common/role/remove-permission`, payload, {
    headers,
    timeout: 20000,
    validateStatus: () => true
  });

  if (res.status === 200 && (res.data?.code === 0 || res.data?.code === 200 || res.data?.data)) {
    return { success: true, message: 'Thu hồi quyền chức năng thành công' };
  } else {
    throw new Error(res.data?.message || 'Lỗi thu hồi quyền chức năng trên HMIS');
  }
}

/**
 * 9. Đặt màn hình mặc định cho nhóm (PUT common/role/default-screen)
 */
async function setDefaultScreen(stationId, roleId, screenId) {
  const station = resolveStation(stationId);
  if (!station) throw new Error('Không tìm thấy thông tin trạm y tế');

  const { auth, headers } = await getAuthContext(station);
  const payload = {
    roleId: Number(roleId),
    screenId: screenId ? Number(screenId) : null
  };

  const res = await axios.put(`${auth.gateway}common/role/default-screen`, payload, {
    headers,
    timeout: 10000,
    validateStatus: () => true
  });

  if (res.status === 200 && (res.data?.code === 0 || res.data?.code === 200 || res.data?.data)) {
    return { success: true, message: 'Đã cập nhật màn hình mặc định' };
  } else {
    throw new Error(res.data?.message || 'Lỗi đặt màn hình mặc định trên HMIS');
  }
}

/**
 * 10. Lấy danh sách ma trận thao tác chi tiết (POST common/menus/search)
 */
async function getActionPermissions(stationId, roleId, moduleId = null, menuItemTitle = '') {
  const station = resolveStation(stationId);
  if (!station) throw new Error('Không tìm thấy thông tin trạm y tế');

  const { auth, headers } = await getAuthContext(station);
  const payload = {
    keyword: {
      roleId: Number(roleId),
      moduleId: moduleId ? Number(moduleId) : null,
      menuItemTitle: menuItemTitle || ''
    },
    page: 0,
    size: 200
  };

  const res = await axios.post(`${auth.gateway}common/menus/search`, payload, {
    headers,
    timeout: 20000,
    validateStatus: () => true
  });

  if (res.status === 200 && res.data?.data) {
    const content = res.data.data.content || [];
    return {
      success: true,
      data: content,
      total: res.data.data.totalElements ?? content.length
    };
  } else {
    throw new Error(res.data?.message || 'Lỗi lấy danh sách phân quyền thao tác');
  }
}

/**
 * 11. Lấy danh sách màn hình chức năng chung (GET common/screens/chucnangchung)
 */
async function getCommonScreens(stationId, roleId) {
  const station = resolveStation(stationId);
  if (!station) throw new Error('Không tìm thấy thông tin trạm y tế');

  const { auth, headers } = await getAuthContext(station);
  const [assignedRes, unassignedRes] = await Promise.all([
    axios.get(`${auth.gateway}common/screens/chucnangchung?roleId=${roleId}&assigned=1`, { headers, timeout: 10000, validateStatus: () => true }),
    axios.get(`${auth.gateway}common/screens/chucnangchung?roleId=${roleId}&assigned=0`, { headers, timeout: 10000, validateStatus: () => true })
  ]);

  return {
    success: true,
    assigned: assignedRes.data?.data || assignedRes.data || [],
    unassigned: unassignedRes.data?.data || unassignedRes.data || []
  };
}

/**
 * 12. Gán quyền chức năng chung (POST common/role/assignchucnangchung)
 */
async function assignCommonScreens(stationId, roleId, permissionIds) {
  const station = resolveStation(stationId);
  if (!station) throw new Error('Không tìm thấy thông tin trạm y tế');

  const { auth, headers } = await getAuthContext(station);
  const payload = {
    roleId: Number(roleId),
    permissionIds: Array.isArray(permissionIds) ? permissionIds.map(Number).filter(Boolean) : []
  };

  const res = await axios.post(`${auth.gateway}common/role/assignchucnangchung`, payload, {
    headers,
    timeout: 15000,
    validateStatus: () => true
  });

  if (res.status === 200 && (res.data?.code === 0 || res.data?.code === 200 || res.data?.data)) {
    return { success: true, message: 'Đã phân quyền chức năng chung thành công' };
  } else {
    throw new Error(res.data?.message || 'Lỗi phân quyền chức năng chung trên HMIS');
  }
}

module.exports = {
  getRoles,
  getDepartmentGroups,
  createRole,
  updateRole,
  deleteRole,
  getRoleMenus,
  assignRolePermissions,
  removeRolePermissions,
  setDefaultScreen,
  getActionPermissions,
  getCommonScreens,
  assignCommonScreens
};
