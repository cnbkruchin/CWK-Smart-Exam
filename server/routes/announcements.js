import express from 'express';
import { db, audit } from '../db/database.js';
import { authenticate, requireStaff } from '../middleware/auth.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import { clientIp, toInt, bool, toSqlDate } from '../utils/helpers.js';
import { emitAnnouncement } from '../realtime/index.js';
import { fullName } from '../utils/thai.js';

const router = express.Router();
router.use(authenticate);

/** บอร์ดประกาศที่ผู้ใช้คนนี้มีสิทธิ์เห็น */
router.get('/', asyncHandler(async (req, res) => {
  const { role, classroom_id: classroomId, id: userId } = req.user;
  const audienceFilter = {
    admin: "a.audience IN ('all','admins','teachers','students','exam','classroom')",
    teacher: "a.audience IN ('all','teachers','exam')",
    student: "a.audience IN ('all','students','exam','classroom')",
  }[role];

  const rows = db.prepare(`
    SELECT a.*, (u.prefix || u.first_name || ' ' || u.last_name) AS author_name,
           e.title AS exam_title, c.name AS classroom_name
    FROM announcements a
    LEFT JOIN users u ON u.id = a.created_by
    LEFT JOIN exams e ON e.id = a.exam_id
    LEFT JOIN classrooms c ON c.id = a.classroom_id
    WHERE ${audienceFilter}
      AND a.publish_at <= datetime('now')
      AND (a.expire_at IS NULL OR a.expire_at >= datetime('now'))
      AND (a.classroom_id IS NULL OR a.classroom_id = ?)
      AND (a.exam_id IS NULL OR ? = 'staff' OR EXISTS (
            SELECT 1 FROM exam_candidates ec WHERE ec.exam_id = a.exam_id AND ec.student_id = ?))
    ORDER BY a.pinned DESC, a.publish_at DESC
    LIMIT 100
  `).all(classroomId ?? -1, role === 'student' ? 'student' : 'staff', userId);

  res.json({ announcements: rows });
}));

/** ประกาศทั้งหมด (สำหรับผู้จัดการ) */
router.get('/manage', requireStaff, asyncHandler(async (req, res) => {
  const rows = db.prepare(`
    SELECT a.*, (u.prefix || u.first_name || ' ' || u.last_name) AS author_name,
           e.title AS exam_title, c.name AS classroom_name
    FROM announcements a
    LEFT JOIN users u ON u.id=a.created_by
    LEFT JOIN exams e ON e.id=a.exam_id
    LEFT JOIN classrooms c ON c.id=a.classroom_id
    ${req.user.role === 'admin' ? '' : 'WHERE a.created_by = ?'}
    ORDER BY a.created_at DESC LIMIT 200
  `).all(...(req.user.role === 'admin' ? [] : [req.user.id]));
  res.json({ announcements: rows });
}));

router.post('/', requireStaff, asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!String(b.title || '').trim()) throw new AppError('กรุณากรอกหัวข้อประกาศ', 400);
  if (!String(b.content || '').trim()) throw new AppError('กรุณากรอกเนื้อหาประกาศ', 400);

  const audience = b.audience || 'all';
  const valid = ['all', 'students', 'teachers', 'admins', 'exam', 'classroom'];
  if (!valid.includes(audience)) throw new AppError('กลุ่มผู้รับไม่ถูกต้อง', 400);
  if (audience === 'exam' && !b.exam_id) throw new AppError('กรุณาเลือกข้อสอบที่เกี่ยวข้อง', 400);
  if (audience === 'classroom' && !b.classroom_id) throw new AppError('กรุณาเลือกห้องเรียน', 400);

  const info = db.prepare(`
    INSERT INTO announcements (title, content, type, audience, exam_id, classroom_id,
                               pinned, publish_at, expire_at, created_by)
    VALUES (?,?,?,?,?,?,?,COALESCE(?,datetime('now')),?,?)
  `).run(
    String(b.title).trim(), String(b.content).trim(), b.type || 'info', audience,
    toInt(b.exam_id) || null, toInt(b.classroom_id) || null, bool(b.pinned, 0),
    toSqlDate(b.publish_at), toSqlDate(b.expire_at), req.user.id
  );

  const created = db.prepare('SELECT * FROM announcements WHERE id=?').get(info.lastInsertRowid);
  emitAnnouncement({ ...created, author_name: fullName(req.user) });
  audit(req.user.id, 'create_announcement', 'announcement', created.id, { title: b.title }, clientIp(req));
  res.status(201).json({ announcement: created, message: 'เผยแพร่ประกาศเรียบร้อย' });
}));

router.put('/:id', requireStaff, asyncHandler(async (req, res) => {
  const id = toInt(req.params.id);
  const existing = db.prepare('SELECT * FROM announcements WHERE id=?').get(id);
  if (!existing) throw new AppError('ไม่พบประกาศ', 404);
  if (req.user.role !== 'admin' && existing.created_by !== req.user.id) {
    throw new AppError('แก้ไขได้เฉพาะประกาศของตนเอง', 403);
  }
  const b = req.body || {};
  db.prepare(`
    UPDATE announcements SET title=?, content=?, type=?, audience=?, exam_id=?, classroom_id=?,
                             pinned=?, publish_at=?, expire_at=? WHERE id=?
  `).run(
    b.title ?? existing.title, b.content ?? existing.content, b.type ?? existing.type,
    b.audience ?? existing.audience,
    b.exam_id !== undefined ? toInt(b.exam_id) || null : existing.exam_id,
    b.classroom_id !== undefined ? toInt(b.classroom_id) || null : existing.classroom_id,
    bool(b.pinned, existing.pinned),
    b.publish_at !== undefined ? toSqlDate(b.publish_at) : existing.publish_at,
    b.expire_at !== undefined ? toSqlDate(b.expire_at) : existing.expire_at,
    id
  );
  audit(req.user.id, 'update_announcement', 'announcement', id, null, clientIp(req));
  res.json({ announcement: db.prepare('SELECT * FROM announcements WHERE id=?').get(id),
             message: 'บันทึกประกาศเรียบร้อย' });
}));

router.delete('/:id', requireStaff, asyncHandler(async (req, res) => {
  const id = toInt(req.params.id);
  const existing = db.prepare('SELECT * FROM announcements WHERE id=?').get(id);
  if (!existing) throw new AppError('ไม่พบประกาศ', 404);
  if (req.user.role !== 'admin' && existing.created_by !== req.user.id) {
    throw new AppError('ลบได้เฉพาะประกาศของตนเอง', 403);
  }
  db.prepare('DELETE FROM announcements WHERE id=?').run(id);
  audit(req.user.id, 'delete_announcement', 'announcement', id, null, clientIp(req));
  res.json({ message: 'ลบประกาศเรียบร้อย' });
}));

export default router;
