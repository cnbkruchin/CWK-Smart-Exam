import express from 'express';
import { db, audit, notify } from '../db/database.js';
import { authenticate, requireStaff, canManageExam, canProctorExam } from '../middleware/auth.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import { clientIp, toInt } from '../utils/helpers.js';
import { getExamOrThrow, syncExamCandidates } from '../services/examService.js';

const router = express.Router({ mergeParams: true });
router.use(authenticate, requireStaff);

function loadExam(req, { manage = true } = {}) {
  const exam = getExamOrThrow(toInt(req.params.examId));
  const ok = manage ? canManageExam(req.user, exam) : canProctorExam(req.user, exam);
  if (!ok) throw new AppError('คุณไม่มีสิทธิ์จัดการห้องสอบของข้อสอบฉบับนี้', 403);
  return exam;
}

function roomWithDetails(roomId) {
  const room = db.prepare('SELECT * FROM exam_rooms WHERE id=?').get(roomId);
  if (!room) return null;
  room.proctors = db.prepare(`
    SELECT p.id, p.role, p.assigned_at, u.id AS teacher_id, u.prefix, u.first_name,
           u.last_name, u.teacher_code, u.department
    FROM exam_room_proctors p JOIN users u ON u.id=p.teacher_id
    WHERE p.exam_room_id=? ORDER BY p.role DESC, u.first_name
  `).all(roomId);
  room.assigned_count = db.prepare('SELECT COUNT(*) AS c FROM exam_candidates WHERE exam_room_id=?')
    .get(roomId).c;
  room.proctor_shortage = Math.max(0, room.required_proctors - room.proctors.length);
  return room;
}

/** รายการห้องสอบพร้อมผู้คุมสอบ */
router.get('/', asyncHandler(async (req, res) => {
  const exam = loadExam(req, { manage: false });
  const rooms = db.prepare('SELECT id FROM exam_rooms WHERE exam_id=? ORDER BY id').all(exam.id)
    .map((r) => roomWithDetails(r.id));
  const totalRequired = rooms.reduce((s, r) => s + r.required_proctors, 0);
  const totalAssigned = rooms.reduce((s, r) => s + r.proctors.length, 0);
  res.json({
    rooms,
    summary: {
      room_count: rooms.length,
      total_capacity: rooms.reduce((s, r) => s + r.capacity, 0),
      required_proctors: totalRequired,
      assigned_proctors: totalAssigned,
      shortage: Math.max(0, totalRequired - totalAssigned),
    },
  });
}));

/** เพิ่มห้องสอบ พร้อมกำหนดจำนวนผู้คุมสอบที่ต้องการ */
router.post('/', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  const b = req.body || {};
  if (!String(b.name || '').trim()) throw new AppError('กรุณากรอกชื่อห้องสอบ', 400);
  const required = toInt(b.required_proctors, 1);
  if (required < 0 || required > 10) throw new AppError('จำนวนผู้คุมสอบต้องอยู่ระหว่าง 0 - 10 คน', 400);

  const info = db.prepare(`
    INSERT INTO exam_rooms (exam_id, name, building, capacity, required_proctors, note)
    VALUES (?,?,?,?,?,?)
  `).run(exam.id, String(b.name).trim(), b.building || null,
         toInt(b.capacity, 30), required, b.note || null);

  audit(req.user.id, 'create_exam_room', 'exam_room', info.lastInsertRowid,
    { exam_id: exam.id, name: b.name }, clientIp(req));
  res.status(201).json({ room: roomWithDetails(info.lastInsertRowid), message: 'เพิ่มห้องสอบเรียบร้อย' });
}));

router.put('/:roomId', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  const roomId = toInt(req.params.roomId);
  const room = db.prepare('SELECT * FROM exam_rooms WHERE id=? AND exam_id=?').get(roomId, exam.id);
  if (!room) throw new AppError('ไม่พบห้องสอบ', 404);
  const b = req.body || {};
  db.prepare(`
    UPDATE exam_rooms SET name=?, building=?, capacity=?, required_proctors=?, note=? WHERE id=?
  `).run(
    b.name ?? room.name, b.building ?? room.building, toInt(b.capacity, room.capacity),
    toInt(b.required_proctors, room.required_proctors), b.note ?? room.note, roomId
  );
  audit(req.user.id, 'update_exam_room', 'exam_room', roomId, b, clientIp(req));
  res.json({ room: roomWithDetails(roomId), message: 'บันทึกห้องสอบเรียบร้อย' });
}));

router.delete('/:roomId', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  const roomId = toInt(req.params.roomId);
  const assigned = db.prepare('SELECT COUNT(*) AS c FROM exam_candidates WHERE exam_room_id=?')
    .get(roomId).c;
  if (assigned > 0) {
    db.prepare('UPDATE exam_candidates SET exam_room_id=NULL, seat_no=NULL WHERE exam_room_id=?')
      .run(roomId);
  }
  db.prepare('DELETE FROM exam_rooms WHERE id=? AND exam_id=?').run(roomId, exam.id);
  audit(req.user.id, 'delete_exam_room', 'exam_room', roomId, null, clientIp(req));
  res.json({ message: 'ลบห้องสอบเรียบร้อย' });
}));

/** ครูที่ว่างคุมสอบในช่วงเวลาเดียวกัน (ตรวจการชนตาราง) */
router.get('/available-teachers', asyncHandler(async (req, res) => {
  const exam = loadExam(req, { manage: false });
  const teachers = db.prepare(`
    SELECT id, prefix, first_name, last_name, teacher_code, department
    FROM users WHERE role='teacher' AND status='active' ORDER BY first_name
  `).all();

  // ครูที่ถูกจัดคุมสอบวิชาอื่นในช่วงเวลาทับซ้อนกัน
  const conflicts = exam.start_time && exam.end_time
    ? db.prepare(`
        SELECT DISTINCT p.teacher_id, e.title, e.start_time, e.end_time
        FROM exam_room_proctors p
        JOIN exam_rooms r ON r.id = p.exam_room_id
        JOIN exams e ON e.id = r.exam_id
        WHERE e.id != ? AND e.status IN ('published','running')
          AND e.start_time IS NOT NULL AND e.end_time IS NOT NULL
          AND e.start_time < ? AND e.end_time > ?
      `).all(exam.id, exam.end_time, exam.start_time)
    : [];
  const conflictMap = new Map(conflicts.map((c) => [c.teacher_id, c]));

  const assigned = new Set(db.prepare(`
    SELECT p.teacher_id FROM exam_room_proctors p
    JOIN exam_rooms r ON r.id=p.exam_room_id WHERE r.exam_id=?
  `).all(exam.id).map((r) => r.teacher_id));

  res.json({
    teachers: teachers.map((t) => ({
      ...t,
      already_assigned: assigned.has(t.id),
      conflict: conflictMap.get(t.id) || null,
    })),
  });
}));

/** จัดครูผู้คุมสอบเข้าห้องสอบ */
router.post('/:roomId/proctors', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  const roomId = toInt(req.params.roomId);
  const room = db.prepare('SELECT * FROM exam_rooms WHERE id=? AND exam_id=?').get(roomId, exam.id);
  if (!room) throw new AppError('ไม่พบห้องสอบ', 404);

  const teacherIds = Array.isArray(req.body?.teacher_ids)
    ? req.body.teacher_ids.map(toInt).filter(Boolean)
    : [toInt(req.body?.teacher_id)].filter(Boolean);
  if (!teacherIds.length) throw new AppError('กรุณาเลือกครูผู้คุมสอบ', 400);

  const role = req.body?.role === 'chief' ? 'chief' : 'proctor';
  const current = db.prepare('SELECT COUNT(*) AS c FROM exam_room_proctors WHERE exam_room_id=?')
    .get(roomId).c;
  if (current + teacherIds.length > room.required_proctors && !req.body?.allow_extra) {
    throw new AppError(
      `ห้องนี้กำหนดผู้คุมสอบไว้ ${room.required_proctors} คน ` +
      `(ปัจจุบัน ${current} คน) หากต้องการเพิ่มเกินกำหนดให้ระบุ allow_extra`, 400
    );
  }

  const stmt = db.prepare(`
    INSERT OR IGNORE INTO exam_room_proctors (exam_room_id, teacher_id, role, assigned_by)
    VALUES (?,?,?,?)
  `);
  db.transaction(() => teacherIds.forEach((tid) => stmt.run(roomId, tid, role, req.user.id)))();

  for (const tid of teacherIds) {
    notify(tid, `ได้รับมอบหมายคุมสอบ: ${exam.title}`,
      `วิชา ${exam.subject_name} ห้องสอบ ${room.name}` +
      (exam.start_time ? ` เวลา ${exam.start_time} UTC` : ''),
      'info', `/proctor/${exam.id}`);
  }

  audit(req.user.id, 'assign_proctor', 'exam_room', roomId, { teacherIds, role }, clientIp(req));
  res.json({ room: roomWithDetails(roomId), message: `จัดผู้คุมสอบ ${teacherIds.length} คนเรียบร้อย` });
}));

router.delete('/:roomId/proctors/:teacherId', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  const roomId = toInt(req.params.roomId);
  db.prepare('DELETE FROM exam_room_proctors WHERE exam_room_id=? AND teacher_id=?')
    .run(roomId, toInt(req.params.teacherId));
  audit(req.user.id, 'remove_proctor', 'exam_room', roomId,
    { teacher_id: req.params.teacherId }, clientIp(req));
  res.json({ room: roomWithDetails(roomId), message: 'ถอนผู้คุมสอบเรียบร้อย' });
}));

/**
 * จัดห้องสอบอัตโนมัติ : สร้างห้องตามจำนวนผู้เข้าสอบ แล้วจัดที่นั่ง
 */
router.post('/auto-arrange', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  const capacity = toInt(req.body?.capacity, 30);
  const requiredProctors = toInt(req.body?.required_proctors, 1);
  if (capacity < 1) throw new AppError('ความจุห้องสอบต้องมากกว่า 0', 400);

  syncExamCandidates(exam.id);
  const candidates = db.prepare(`
    SELECT c.id, u.classroom_id FROM exam_candidates c
    JOIN users u ON u.id=c.student_id
    WHERE c.exam_id=? AND c.eligible=1
    ORDER BY u.classroom_id, u.student_code, u.first_name
  `).all(exam.id);

  if (!candidates.length) throw new AppError('ยังไม่มีผู้มีสิทธิ์สอบ กรุณากำหนดห้องเรียนที่มีสิทธิ์สอบก่อน', 400);

  const roomCount = Math.ceil(candidates.length / capacity);
  const prefix = String(req.body?.name_prefix || 'ห้องสอบ');

  const result = db.transaction(() => {
    const existing = db.prepare('SELECT id FROM exam_rooms WHERE exam_id=? ORDER BY id').all(exam.id);
    const roomIds = existing.map((r) => r.id);

    for (let i = roomIds.length; i < roomCount; i++) {
      const info = db.prepare(`
        INSERT INTO exam_rooms (exam_id, name, capacity, required_proctors) VALUES (?,?,?,?)
      `).run(exam.id, `${prefix} ${i + 1}`, capacity, requiredProctors);
      roomIds.push(info.lastInsertRowid);
    }

    const update = db.prepare('UPDATE exam_candidates SET exam_room_id=?, seat_no=? WHERE id=?');
    candidates.forEach((c, i) => {
      const roomIdx = Math.floor(i / capacity);
      update.run(roomIds[Math.min(roomIdx, roomIds.length - 1)], (i % capacity) + 1, c.id);
    });

    return { rooms: roomIds.length, seated: candidates.length };
  })();

  audit(req.user.id, 'auto_arrange_rooms', 'exam', exam.id, result, clientIp(req));
  res.json({
    ...result,
    message: `จัดห้องสอบ ${result.rooms} ห้อง จัดที่นั่งให้ผู้เข้าสอบ ${result.seated} คน`,
    rooms: db.prepare('SELECT id FROM exam_rooms WHERE exam_id=? ORDER BY id').all(exam.id)
      .map((r) => roomWithDetails(r.id)),
  });
}));

export default router;
