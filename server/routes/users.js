import express from 'express';
import bcrypt from 'bcryptjs';
import { db, audit, getSetting } from '../db/database.js';
import { config } from '../config.js';
import { authenticate, requireAdmin, requireStaff } from '../middleware/auth.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import { clientIp, toCSV, parseCSV, toInt, bool } from '../utils/helpers.js';
import { fullName, isValidCitizenId } from '../utils/thai.js';
import { publicUser } from './auth.js';

const router = express.Router();
router.use(authenticate);

const SELECT_FIELDS = `
  u.id, u.username, u.role, u.prefix, u.first_name, u.last_name, u.citizen_id,
  u.student_code, u.teacher_code, u.email, u.phone, u.classroom_id, u.department,
  u.is_super_admin, u.status, u.must_change_pw, u.last_login_at, u.created_at,
  c.name AS classroom_name, c.grade_level
`;

/** รายชื่อผู้ใช้ (ค้นหา/กรอง/แบ่งหน้า) */
router.get('/', requireStaff, asyncHandler(async (req, res) => {
  const { role, classroom_id: classroomId, status, q, grade_level: gradeLevel } = req.query;
  const limit = Math.min(toInt(req.query.limit, 100), 1000);
  const offset = toInt(req.query.offset, 0);

  const where = [];
  const params = [];
  if (role) { where.push('u.role = ?'); params.push(role); }
  if (classroomId) { where.push('u.classroom_id = ?'); params.push(classroomId); }
  if (gradeLevel) { where.push('c.grade_level = ?'); params.push(gradeLevel); }
  if (status) { where.push('u.status = ?'); params.push(status); }
  if (q) {
    where.push(`(u.first_name LIKE ? OR u.last_name LIKE ? OR u.username LIKE ?
                 OR u.student_code LIKE ? OR u.teacher_code LIKE ?)`);
    const like = `%${q}%`;
    params.push(like, like, like, like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const rows = db.prepare(`
    SELECT ${SELECT_FIELDS}
    FROM users u LEFT JOIN classrooms c ON c.id = u.classroom_id
    ${whereSql}
    ORDER BY u.role, c.grade_level, c.name, u.student_code, u.first_name
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  const total = db.prepare(`
    SELECT COUNT(*) AS c FROM users u LEFT JOIN classrooms c ON c.id = u.classroom_id ${whereSql}
  `).get(...params).c;

  res.json({
    users: rows.map((r) => ({ ...r, full_name: fullName(r) })),
    total,
    limit,
    offset,
  });
}));

/** สรุปจำนวนผู้ใช้แยกตามบทบาท */
router.get('/summary', requireStaff, asyncHandler(async (req, res) => {
  const byRole = db.prepare(
    "SELECT role, COUNT(*) AS count FROM users WHERE status='active' GROUP BY role"
  ).all();
  const byClassroom = db.prepare(`
    SELECT c.id, c.name, c.grade_level, COUNT(u.id) AS student_count
    FROM classrooms c LEFT JOIN users u ON u.classroom_id = c.id AND u.role='student' AND u.status='active'
    GROUP BY c.id ORDER BY c.grade_level, c.name
  `).all();
  res.json({ by_role: byRole, by_classroom: byClassroom });
}));

router.get('/:id', requireStaff, asyncHandler(async (req, res) => {
  const row = db.prepare(`
    SELECT ${SELECT_FIELDS} FROM users u LEFT JOIN classrooms c ON c.id = u.classroom_id
    WHERE u.id = ?
  `).get(req.params.id);
  if (!row) throw new AppError('ไม่พบผู้ใช้', 404);
  res.json({ user: { ...row, full_name: fullName(row) } });
}));

function validateUserPayload(body, { isNew = true } = {}) {
  const errors = [];
  if (isNew && !String(body.username || '').trim()) errors.push('กรุณากรอกชื่อผู้ใช้');
  if (!String(body.first_name || '').trim()) errors.push('กรุณากรอกชื่อ');
  if (!String(body.last_name || '').trim()) errors.push('กรุณากรอกนามสกุล');
  if (isNew && !['admin', 'teacher', 'student'].includes(body.role)) {
    errors.push('บทบาทไม่ถูกต้อง');
  }
  if (body.citizen_id && !isValidCitizenId(body.citizen_id)) {
    errors.push('เลขประจำตัวประชาชนไม่ถูกต้อง');
  }
  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
    errors.push('รูปแบบอีเมลไม่ถูกต้อง');
  }
  if (isNew) {
    const minLen = Number(getSetting('min_password_length', '8'));
    if (!body.password || String(body.password).length < minLen) {
      errors.push(`รหัสผ่านต้องมีอย่างน้อย ${minLen} ตัวอักษร`);
    }
  }
  if (errors.length) throw new AppError(errors.join(' / '), 400);
}

/** เพิ่มผู้ใช้ (ลงทะเบียนนักเรียน/ครู/ผู้ดูแลระบบ) */
router.post('/', requireAdmin, asyncHandler(async (req, res) => {
  const b = req.body || {};
  validateUserPayload(b, { isNew: true });

  const hash = await bcrypt.hash(String(b.password), config.bcryptRounds);
  const info = db.prepare(`
    INSERT INTO users (username, password_hash, role, prefix, first_name, last_name,
                       citizen_id, student_code, teacher_code, email, phone,
                       classroom_id, department, status, must_change_pw)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    String(b.username).trim(), hash, b.role, b.prefix || null,
    String(b.first_name).trim(), String(b.last_name).trim(),
    b.citizen_id || null,
    b.role === 'student' ? (b.student_code || null) : null,
    b.role === 'teacher' ? (b.teacher_code || null) : null,
    b.email || null, b.phone || null,
    b.role === 'student' ? (toInt(b.classroom_id) || null) : null,
    b.role === 'teacher' ? (b.department || null) : null,
    b.status || 'active',
    bool(b.must_change_pw, 1)
  );

  audit(req.user.id, 'create_user', 'user', info.lastInsertRowid,
    { username: b.username, role: b.role }, clientIp(req));

  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ user: publicUser(created), message: 'เพิ่มผู้ใช้เรียบร้อยแล้ว' });
}));

/** แก้ไขผู้ใช้ */
router.put('/:id', requireAdmin, asyncHandler(async (req, res) => {
  const id = toInt(req.params.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) throw new AppError('ไม่พบผู้ใช้', 404);
  const b = req.body || {};
  validateUserPayload({ ...user, ...b }, { isNew: false });

  // กันไม่ให้ลดสิทธิ์/ระงับผู้ดูแลระบบสูงสุด
  if (user.is_super_admin && (b.role && b.role !== 'admin' || b.status && b.status !== 'active')) {
    throw new AppError('ไม่สามารถเปลี่ยนบทบาทหรือระงับผู้ดูแลระบบสูงสุดได้', 400);
  }

  const role = b.role || user.role;
  db.prepare(`
    UPDATE users SET prefix=?, first_name=?, last_name=?, citizen_id=?, email=?, phone=?,
                     role=?, student_code=?, teacher_code=?, classroom_id=?, department=?,
                     status=?, updated_at=datetime('now')
    WHERE id=?
  `).run(
    b.prefix ?? user.prefix,
    b.first_name ?? user.first_name,
    b.last_name ?? user.last_name,
    b.citizen_id ?? user.citizen_id,
    b.email ?? user.email,
    b.phone ?? user.phone,
    role,
    role === 'student' ? (b.student_code ?? user.student_code) : null,
    role === 'teacher' ? (b.teacher_code ?? user.teacher_code) : null,
    role === 'student' ? (b.classroom_id !== undefined ? toInt(b.classroom_id) : user.classroom_id) : null,
    role === 'teacher' ? (b.department ?? user.department) : null,
    b.status ?? user.status,
    id
  );

  audit(req.user.id, 'update_user', 'user', id, b, clientIp(req));
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  res.json({ user: publicUser(updated), message: 'บันทึกข้อมูลเรียบร้อยแล้ว' });
}));

/** ตั้งรหัสผ่านใหม่ให้ผู้ใช้ (โดยผู้ดูแลระบบ) */
router.post('/:id/reset-password', requireAdmin, asyncHandler(async (req, res) => {
  const id = toInt(req.params.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) throw new AppError('ไม่พบผู้ใช้', 404);

  const minLen = Number(getSetting('min_password_length', '8'));
  const newPassword = req.body?.password || `Pass@${Math.floor(1000 + Math.random() * 9000)}`;
  if (String(newPassword).length < minLen) {
    throw new AppError(`รหัสผ่านต้องมีอย่างน้อย ${minLen} ตัวอักษร`, 400);
  }

  const hash = await bcrypt.hash(String(newPassword), config.bcryptRounds);
  db.prepare(`
    UPDATE users SET password_hash=?, must_change_pw=1, failed_logins=0, locked_until=NULL,
                     updated_at=datetime('now') WHERE id=?
  `).run(hash, id);
  db.prepare('UPDATE active_sessions SET revoked = 1 WHERE user_id = ?').run(id);

  audit(req.user.id, 'reset_password', 'user', id, null, clientIp(req));
  res.json({ message: 'ตั้งรหัสผ่านใหม่เรียบร้อย', password: newPassword });
}));

/** กำหนด/ถอนสิทธิ์ผู้ดูแลระบบ */
router.post('/:id/role', requireAdmin, asyncHandler(async (req, res) => {
  const id = toInt(req.params.id);
  const role = req.body?.role;
  if (!['admin', 'teacher', 'student'].includes(role)) throw new AppError('บทบาทไม่ถูกต้อง', 400);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) throw new AppError('ไม่พบผู้ใช้', 404);
  if (user.is_super_admin && role !== 'admin') {
    throw new AppError('ไม่สามารถถอนสิทธิ์ผู้ดูแลระบบสูงสุดได้', 400);
  }
  if (user.id === req.user.id && role !== 'admin') {
    throw new AppError('ไม่สามารถถอนสิทธิ์ผู้ดูแลระบบของตนเองได้', 400);
  }
  db.prepare("UPDATE users SET role=?, updated_at=datetime('now') WHERE id=?").run(role, id);
  audit(req.user.id, 'change_role', 'user', id, { role }, clientIp(req));
  res.json({ message: `เปลี่ยนบทบาทเป็น ${role} เรียบร้อย` });
}));

/** ระงับ/คืนสิทธิ์การใช้งาน */
router.post('/:id/status', requireAdmin, asyncHandler(async (req, res) => {
  const id = toInt(req.params.id);
  const status = req.body?.status;
  if (!['active', 'suspended', 'inactive'].includes(status)) throw new AppError('สถานะไม่ถูกต้อง', 400);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) throw new AppError('ไม่พบผู้ใช้', 404);
  if (user.is_super_admin && status !== 'active') {
    throw new AppError('ไม่สามารถระงับผู้ดูแลระบบสูงสุดได้', 400);
  }
  db.prepare("UPDATE users SET status=?, updated_at=datetime('now') WHERE id=?").run(status, id);
  if (status !== 'active') {
    db.prepare('UPDATE active_sessions SET revoked = 1 WHERE user_id = ?').run(id);
  }
  audit(req.user.id, 'change_status', 'user', id, { status }, clientIp(req));
  res.json({ message: 'ปรับสถานะเรียบร้อย' });
}));

/** ลบผู้ใช้ */
router.delete('/:id', requireAdmin, asyncHandler(async (req, res) => {
  const id = toInt(req.params.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) throw new AppError('ไม่พบผู้ใช้', 404);
  if (user.is_super_admin) throw new AppError('ไม่สามารถลบผู้ดูแลระบบสูงสุดได้', 400);
  if (user.id === req.user.id) throw new AppError('ไม่สามารถลบบัญชีของตนเองได้', 400);

  const attempts = db.prepare('SELECT COUNT(*) AS c FROM attempts WHERE student_id = ?').get(id).c;
  if (attempts > 0) {
    throw new AppError(
      `ผู้ใช้นี้มีประวัติการสอบ ${attempts} ครั้ง ไม่สามารถลบได้ แนะนำให้เปลี่ยนสถานะเป็น "ไม่ใช้งาน" แทน`, 400
    );
  }

  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  audit(req.user.id, 'delete_user', 'user', id, { username: user.username }, clientIp(req));
  res.json({ message: 'ลบผู้ใช้เรียบร้อย' });
}));

/** นำเข้าผู้ใช้จำนวนมากจาก CSV */
router.post('/import', requireAdmin, asyncHandler(async (req, res) => {
  const { csv, role = 'student', default_password: defaultPassword } = req.body || {};
  if (!csv) throw new AppError('กรุณาแนบข้อมูล CSV', 400);
  const rows = parseCSV(String(csv));
  if (!rows.length) throw new AppError('ไม่พบข้อมูลในไฟล์ CSV', 400);

  const classrooms = db.prepare('SELECT id, name FROM classrooms').all();
  const classroomByName = new Map(classrooms.map((c) => [c.name.trim(), c.id]));

  const insert = db.prepare(`
    INSERT INTO users (username, password_hash, role, prefix, first_name, last_name,
                       citizen_id, student_code, teacher_code, email, phone,
                       classroom_id, department, status, must_change_pw)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'active', 1)
  `);

  const results = { created: 0, skipped: 0, errors: [] };
  const hashCache = new Map();

  for (const [i, row] of rows.entries()) {
    const lineNo = i + 2;
    try {
      const username = String(row.username || row['ชื่อผู้ใช้'] || row.student_code ||
                              row['เลขประจำตัว'] || '').trim();
      const firstName = String(row.first_name || row['ชื่อ'] || '').trim();
      const lastName = String(row.last_name || row['นามสกุล'] || '').trim();
      if (!username || !firstName || !lastName) {
        results.errors.push(`บรรทัดที่ ${lineNo}: ข้อมูลไม่ครบ (ต้องมีชื่อผู้ใช้ ชื่อ นามสกุล)`);
        results.skipped++;
        continue;
      }
      if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
        results.errors.push(`บรรทัดที่ ${lineNo}: ชื่อผู้ใช้ "${username}" มีอยู่แล้ว`);
        results.skipped++;
        continue;
      }

      const rawPw = String(row.password || row['รหัสผ่าน'] || defaultPassword || username);
      if (!hashCache.has(rawPw)) {
        hashCache.set(rawPw, await bcrypt.hash(rawPw, config.bcryptRounds));
      }

      const classroomName = String(row.classroom || row['ห้องเรียน'] || '').trim();
      const classroomId = classroomName ? classroomByName.get(classroomName) ?? null : null;
      if (classroomName && !classroomId) {
        results.errors.push(`บรรทัดที่ ${lineNo}: ไม่พบห้องเรียน "${classroomName}" (บันทึกโดยไม่ระบุห้อง)`);
      }

      insert.run(
        username, hashCache.get(rawPw), role,
        String(row.prefix || row['คำนำหน้า'] || '').trim() || null,
        firstName, lastName,
        String(row.citizen_id || row['เลขบัตรประชาชน'] || '').trim() || null,
        role === 'student' ? (String(row.student_code || row['เลขประจำตัว'] || username).trim() || null) : null,
        role === 'teacher' ? (String(row.teacher_code || row['รหัสครู'] || username).trim() || null) : null,
        String(row.email || row['อีเมล'] || '').trim() || null,
        String(row.phone || row['เบอร์โทร'] || '').trim() || null,
        role === 'student' ? classroomId : null,
        role === 'teacher' ? (String(row.department || row['กลุ่มสาระ'] || '').trim() || null) : null
      );
      results.created++;
    } catch (err) {
      results.skipped++;
      results.errors.push(`บรรทัดที่ ${lineNo}: ${err.message}`);
    }
  }

  audit(req.user.id, 'import_users', 'user', null, results, clientIp(req));
  res.json({ ...results, message: `นำเข้าสำเร็จ ${results.created} รายการ` });
}));

/** ส่งออกรายชื่อผู้ใช้เป็น CSV */
router.get('/export/csv', requireAdmin, asyncHandler(async (req, res) => {
  const role = req.query.role;
  const rows = db.prepare(`
    SELECT u.username AS "ชื่อผู้ใช้", u.role AS "บทบาท", u.prefix AS "คำนำหน้า",
           u.first_name AS "ชื่อ", u.last_name AS "นามสกุล", u.student_code AS "เลขประจำตัว",
           u.teacher_code AS "รหัสครู", c.name AS "ห้องเรียน", u.department AS "กลุ่มสาระ",
           u.email AS "อีเมล", u.phone AS "เบอร์โทร", u.status AS "สถานะ"
    FROM users u LEFT JOIN classrooms c ON c.id = u.classroom_id
    ${role ? 'WHERE u.role = ?' : ''}
    ORDER BY u.role, c.name, u.student_code
  `).all(...(role ? [role] : []));

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="users-${role || 'all'}.csv"`);
  res.send(toCSV(rows));
}));

export default router;
