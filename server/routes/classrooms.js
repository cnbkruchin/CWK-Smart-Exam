import express from 'express';
import { db, audit } from '../db/database.js';
import { authenticate, requireAdmin, requireStaff } from '../middleware/auth.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import { clientIp, toInt } from '../utils/helpers.js';
import { GRADE_LEVELS, currentAcademicYear } from '../utils/thai.js';

const router = express.Router();
router.use(authenticate);

/** รายการห้องเรียนทั้งหมด */
router.get('/', asyncHandler(async (req, res) => {
  const { academic_year: year, grade_level: grade, semester } = req.query;
  const where = [];
  const params = [];
  if (year) { where.push('c.academic_year = ?'); params.push(year); }
  if (grade) { where.push('c.grade_level = ?'); params.push(grade); }
  if (semester) { where.push('c.semester = ?'); params.push(semester); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const rows = db.prepare(`
    SELECT c.*,
           (u.prefix || u.first_name || ' ' || u.last_name) AS homeroom_teacher_name,
           (SELECT COUNT(*) FROM users s WHERE s.classroom_id = c.id AND s.role='student'
             AND s.status='active') AS student_count
    FROM classrooms c
    LEFT JOIN users u ON u.id = c.homeroom_teacher_id
    ${whereSql}
    ORDER BY c.grade_level, c.room_no, c.name
  `).all(...params);

  res.json({ classrooms: rows, grade_levels: GRADE_LEVELS });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const classroom = db.prepare('SELECT * FROM classrooms WHERE id = ?').get(req.params.id);
  if (!classroom) throw new AppError('ไม่พบห้องเรียน', 404);
  const students = db.prepare(`
    SELECT id, username, prefix, first_name, last_name, student_code, status
    FROM users WHERE classroom_id = ? AND role='student'
    ORDER BY student_code, first_name
  `).all(req.params.id);
  res.json({ classroom, students });
}));

router.post('/', requireAdmin, asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!String(b.name || '').trim()) throw new AppError('กรุณากรอกชื่อห้องเรียน', 400);
  if (!b.grade_level) throw new AppError('กรุณาเลือกระดับชั้น', 400);

  const info = db.prepare(`
    INSERT INTO classrooms (name, grade_level, room_no, academic_year, semester,
                            homeroom_teacher_id, capacity, note)
    VALUES (?,?,?,?,?,?,?,?)
  `).run(
    String(b.name).trim(), b.grade_level, toInt(b.room_no, 1),
    b.academic_year || currentAcademicYear(), toInt(b.semester, 1),
    toInt(b.homeroom_teacher_id) || null, toInt(b.capacity, 40), b.note || null
  );
  audit(req.user.id, 'create_classroom', 'classroom', info.lastInsertRowid, b, clientIp(req));
  res.status(201).json({
    classroom: db.prepare('SELECT * FROM classrooms WHERE id = ?').get(info.lastInsertRowid),
    message: 'เพิ่มห้องเรียนเรียบร้อย',
  });
}));

router.put('/:id', requireAdmin, asyncHandler(async (req, res) => {
  const id = toInt(req.params.id);
  const existing = db.prepare('SELECT * FROM classrooms WHERE id = ?').get(id);
  if (!existing) throw new AppError('ไม่พบห้องเรียน', 404);
  const b = req.body || {};
  db.prepare(`
    UPDATE classrooms SET name=?, grade_level=?, room_no=?, academic_year=?, semester=?,
                          homeroom_teacher_id=?, capacity=?, note=?, status=?
    WHERE id=?
  `).run(
    b.name ?? existing.name, b.grade_level ?? existing.grade_level,
    toInt(b.room_no, existing.room_no), b.academic_year ?? existing.academic_year,
    toInt(b.semester, existing.semester),
    b.homeroom_teacher_id !== undefined ? toInt(b.homeroom_teacher_id) || null : existing.homeroom_teacher_id,
    toInt(b.capacity, existing.capacity), b.note ?? existing.note,
    b.status ?? existing.status, id
  );
  audit(req.user.id, 'update_classroom', 'classroom', id, b, clientIp(req));
  res.json({ classroom: db.prepare('SELECT * FROM classrooms WHERE id = ?').get(id),
             message: 'บันทึกเรียบร้อย' });
}));

router.delete('/:id', requireAdmin, asyncHandler(async (req, res) => {
  const id = toInt(req.params.id);
  const count = db.prepare("SELECT COUNT(*) AS c FROM users WHERE classroom_id = ?").get(id).c;
  if (count > 0) {
    throw new AppError(`ห้องเรียนนี้มีนักเรียน ${count} คน กรุณาย้ายนักเรียนออกก่อนลบ`, 400);
  }
  db.prepare('DELETE FROM classrooms WHERE id = ?').run(id);
  audit(req.user.id, 'delete_classroom', 'classroom', id, null, clientIp(req));
  res.json({ message: 'ลบห้องเรียนเรียบร้อย' });
}));

/** ย้ายนักเรียนเข้าห้องเรียนเป็นกลุ่ม */
router.post('/:id/students', requireStaff, asyncHandler(async (req, res) => {
  const id = toInt(req.params.id);
  const ids = Array.isArray(req.body?.student_ids) ? req.body.student_ids.map(toInt).filter(Boolean) : [];
  if (!ids.length) throw new AppError('กรุณาเลือกนักเรียน', 400);
  const stmt = db.prepare("UPDATE users SET classroom_id=? WHERE id=? AND role='student'");
  const tx = db.transaction((list) => { for (const sid of list) stmt.run(id, sid); });
  tx(ids);
  audit(req.user.id, 'assign_classroom', 'classroom', id, { count: ids.length }, clientIp(req));
  res.json({ message: `ย้ายนักเรียน ${ids.length} คน เข้าห้องเรียนเรียบร้อย` });
}));

export default router;
