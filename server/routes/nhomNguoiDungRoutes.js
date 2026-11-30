const express = require('express');
const router = express.Router();
const nhomNguoiDungService = require('../services/nhomNguoiDungService');

// 1. Lấy danh sách nhóm người dùng
router.get('/roles', async (req, res) => {
  try {
    const { stationId, filter } = req.query;
    const result = await nhomNguoiDungService.getRoles(stationId, filter);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 2. Lấy danh mục nhóm khoa
router.get('/department-groups', async (req, res) => {
  try {
    const { stationId } = req.query;
    const result = await nhomNguoiDungService.getDepartmentGroups(stationId);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 3. Thêm mới nhóm người dùng
router.post('/create', async (req, res) => {
  try {
    const { stationId, ...roleData } = req.body;
    const result = await nhomNguoiDungService.createRole(stationId, roleData);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 4. Cập nhật nhóm người dùng
router.put('/update', async (req, res) => {
  try {
    const { stationId, ...roleData } = req.body;
    const result = await nhomNguoiDungService.updateRole(stationId, roleData);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 5. Xóa nhóm người dùng
router.delete('/delete', async (req, res) => {
  try {
    const { stationId, roleId } = req.query;
    const result = await nhomNguoiDungService.deleteRole(stationId, roleId);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 6. Lấy cây chức năng phân quyền
router.get('/menus', async (req, res) => {
  try {
    const { stationId, roleId } = req.query;
    const result = await nhomNguoiDungService.getRoleMenus(stationId, roleId);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 7. Gán quyền chức năng
router.post('/assign-permissions', async (req, res) => {
  try {
    const { stationId, roleId, permissionIds } = req.body;
    const result = await nhomNguoiDungService.assignRolePermissions(stationId, roleId, permissionIds);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 8. Thu hồi quyền chức năng
router.post('/remove-permissions', async (req, res) => {
  try {
    const { stationId, roleId, permissionIds } = req.body;
    const result = await nhomNguoiDungService.removeRolePermissions(stationId, roleId, permissionIds);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 9. Cài đặt màn hình mặc định
router.put('/default-screen', async (req, res) => {
  try {
    const { stationId, roleId, screenId } = req.body;
    const result = await nhomNguoiDungService.setDefaultScreen(stationId, roleId, screenId);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 10. Phân quyền thao tác
router.get('/action-permissions', async (req, res) => {
  try {
    const { stationId, roleId, moduleId, menuItemTitle } = req.query;
    const result = await nhomNguoiDungService.getActionPermissions(stationId, roleId, moduleId, menuItemTitle);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 11. Màn hình chức năng chung
router.get('/common-screens', async (req, res) => {
  try {
    const { stationId, roleId } = req.query;
    const result = await nhomNguoiDungService.getCommonScreens(stationId, roleId);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 12. Gán màn hình chức năng chung
router.post('/assign-common-screens', async (req, res) => {
  try {
    const { stationId, roleId, permissionIds } = req.body;
    const result = await nhomNguoiDungService.assignCommonScreens(stationId, roleId, permissionIds);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
