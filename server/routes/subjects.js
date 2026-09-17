import express from 'express';
import { db, audit } from '../db/database.js';
import { authenticate, requireAdmin, requireStaff } from '../middleware/auth.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import { clientIp, toInt, toNum } from '../utils/helpers.js';
import { LEARNING_AREAS, GRADE_LEVELS, currentAcademicYear } from '../utils/thai.js';

const router = express.Router();
router.use(authenticate);

function loadRelations(subjectId) {
  const teachers = db.prepare(`
    SELECT u.id, u.prefix, u.first_name, u.last_name, u.teacher_code, u.department, st.is_primary
    FROM subject_teachers st JOIN users u ON u.id = st.teacher_id
    WHERE st.subject_id = ? ORDER BY st.is_primary DESC, u.first_name
  `).all(subjectId);
  const classrooms = db.prepare(`
    SELECT c.id, c.name, c.grade_level,
           (SELECT COUNT(*) FROM users s WHERE s.classroom_id=c.id AND s.role='student'
             AND s.status='active') AS student_count
    FROM subject_classrooms sc JOIN classrooms c ON c.id = sc.classroom_id
    WHERE sc.subject_id = ? ORDER BY c.grade_level, c.name
  `).all(subjectId);
  return { teachers, classrooms };
}

/** รายการรายวิชา */
router.get('/', asyncHandler(async (req, res) => {
  const { academic_year: year, semester, grade_level: grade, learning_area: area, mine } = req.query;
  const where = [];
  const params = [];
  if (year) { where.push('s.academic_year = ?'); params.push(year); }
  if (semester) { where.push('s.semester = ?'); params.push(semester); }
  if (grade) { where.push('s.grade_level = ?'); params.push(grade); }
  if (area) { where.push('s.learning_area = ?'); params.push(area); }

  // ครูดูเฉพาะวิชาของตน / นักเรียนดูเฉพาะวิชาที่ห้องตนเรียน
  if (mine === '1' && req.user.role === 'teacher') {
    where.push('EXISTS (SELECT 1 FROM subject_teachers st WHERE st.subject_id=s.id AND st.teacher_id=?)');
    params.push(req.user.id);
  }
  if (req.user.role === 'student') {
    where.push('EXISTS (SELECT 1 FROM subject_classrooms sc WHERE sc.subject_id=s.id AND sc.classroom_id=?)');
    params.push(req.user.classroom_id || -1);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const rows = db.prepare(`
    SELECT s.*,
      (SELECT COUNT(*) FROM exams e WHERE e.subject_id = s.id) AS exam_count,
      (SELECT GROUP_CONCAT(u.first_name || ' ' || u.last_name, ', ')
         FROM subject_teachers st JOIN users u ON u.id=st.teacher_id
        WHERE st.subject_id = s.id) AS teacher_names,
      (SELECT GROUP_CONCAT(c.name, ', ')
         FROM subject_classrooms sc JOIN classrooms c ON c.id=sc.classroom_id
        WHERE sc.subject_id = s.id) AS classroom_names
    FROM subjects s ${whereSql}
    ORDER BY s.grade_level, s.code
  `).all(...params);

  res.json({ subjects: rows, learning_areas: LEARNING_AREAS, grade_levels: GRADE_LEVELS });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const subject = db.prepare('SELECT * FROM subjects WHERE id = ?').get(req.params.id);
  if (!subject) throw new AppError('ไม่พบรายวิชา', 404);
  const { teachers, classrooms } = loadRelations(subject.id);
  const exams = db.prepare(`
    SELECT id, title, exam_type, status, total_sets, questions_per_set,
           duration_minutes, start_time, end_time
    FROM exams WHERE subject_id = ? ORDER BY created_at DESC
  `).all(subject.id);
  res.json({ subject, teachers, classrooms, exams });
}));

/** ลงทะเบียนรายวิชาใหม่ */
router.post('/', requireStaff, asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!String(b.code || '').trim()) throw new AppError('กรุณากรอกรหัสวิชา', 400);
  if (!String(b.name || '').trim()) throw new AppError('กรุณากรอกชื่อวิชา', 400);
  if (!b.grade_level) throw new AppError('กรุณาเลือกระดับชั้น', 400);

  const questionCount = toInt(b.default_question_count, 40);
  if (questionCount < 1 || questionCount > 500) {
    throw new AppError('จำนวนข้อสอบต้องอยู่ระหว่าง 1 - 500 ข้อ', 400);
  }

  const run = db.transaction(() => {
    const info = db.prepare(`
      INSERT INTO subjects (code, name, learning_area, grade_level, credit, hours_per_week,
                            academic_year, semester, default_question_count, default_duration,
                            description, created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      String(b.code).trim(), String(b.name).trim(), b.learning_area || null, b.grade_level,
      toNum(b.credit, 1), toInt(b.hours_per_week, 2),
      b.academic_year || currentAcademicYear(), toInt(b.semester, 1),
      questionCount, toInt(b.default_duration, 60),
      b.description || null, req.user.id
    );
    const subjectId = info.lastInsertRowid;

    // ครูผู้สอน (ถ้าเป็นครูสร้างเอง ให้เป็นครูประจำวิชาโดยอัตโนมัติ)
    const teacherIds = Array.isArray(b.teacher_ids) ? b.teacher_ids.map(toInt).filter(Boolean) : [];
    if (req.user.role === 'teacher' && !teacherIds.includes(req.user.id)) teacherIds.push(req.user.id);
    const tStmt = db.prepare(
      'INSERT OR IGNORE INTO subject_teachers (subject_id, teacher_id, is_primary) VALUES (?,?,?)'
    );
    teacherIds.forEach((tid, i) => tStmt.run(subjectId, tid, i === 0 ? 1 : 0));

    const classroomIds = Array.isArray(b.classroom_ids) ? b.classroom_ids.map(toInt).filter(Boolean) : [];
    const cStmt = db.prepare(
      'INSERT OR IGNORE INTO subject_classrooms (subject_id, classroom_id) VALUES (?,?)'
    );
    classroomIds.forEach((cid) => cStmt.run(subjectId, cid));

    return subjectId;
  });

  const subjectId = run();
  audit(req.user.id, 'create_subject', 'subject', subjectId, b, clientIp(req));
  res.status(201).json({
    subject: db.prepare('SELECT * FROM subjects WHERE id = ?').get(subjectId),
    ...loadRelations(subjectId),
    message: 'ลงทะเบียนรายวิชาเรียบร้อย',
  });
}));

router.put('/:id', requireStaff, asyncHandler(async (req, res) => {
  const id = toInt(req.params.id);
  const subject = db.prepare('SELECT * FROM subjects WHERE id = ?').get(id);
  if (!subject) throw new AppError('ไม่พบรายวิชา', 404);
  const b = req.body || {};

  const run = db.transaction(() => {
    db.prepare(`
      UPDATE subjects SET code=?, name=?, learning_area=?, grade_level=?, credit=?,
                          hours_per_week=?, academic_year=?, semester=?,
                          default_question_count=?, default_duration=?, description=?, status=?
      WHERE id=?
    `).run(
      b.code ?? subject.code, b.name ?? subject.name, b.learning_area ?? subject.learning_area,
      b.grade_level ?? subject.grade_level, toNum(b.credit, subject.credit),
      toInt(b.hours_per_week, subject.hours_per_week),
      b.academic_year ?? subject.academic_year, toInt(b.semester, subject.semester),
      toInt(b.default_question_count, subject.default_question_count),
      toInt(b.default_duration, subject.default_duration),
      b.description ?? subject.description, b.status ?? subject.status, id
    );

    if (Array.isArray(b.teacher_ids)) {
      db.prepare('DELETE FROM subject_teachers WHERE subject_id = ?').run(id);
      const stmt = db.prepare(
        'INSERT OR IGNORE INTO subject_teachers (subject_id, teacher_id, is_primary) VALUES (?,?,?)'
      );
      b.teacher_ids.map(toInt).filter(Boolean).forEach((tid, i) => stmt.run(id, tid, i === 0 ? 1 : 0));
    }
    if (Array.isArray(b.classroom_ids)) {
      db.prepare('DELETE FROM subject_classrooms WHERE subject_id = ?').run(id);
      const stmt = db.prepare(
        'INSERT OR IGNORE INTO subject_classrooms (subject_id, classroom_id) VALUES (?,?)'
      );
      b.classroom_ids.map(toInt).filter(Boolean).forEach((cid) => stmt.run(id, cid));
    }
  });
  run();

  audit(req.user.id, 'update_subject', 'subject', id, b, clientIp(req));
  res.json({
    subject: db.prepare('SELECT * FROM subjects WHERE id = ?').get(id),
    ...loadRelations(id),
    message: 'บันทึกรายวิชาเรียบร้อย',
  });
}));

router.delete('/:id', requireAdmin, asyncHandler(async (req, res) => {
  const id = toInt(req.params.id);
  const examCount = db.prepare('SELECT COUNT(*) AS c FROM exams WHERE subject_id = ?').get(id).c;
  if (examCount > 0) {
    throw new AppError(`รายวิชานี้มีข้อสอบ ${examCount} ฉบับ กรุณาลบข้อสอบก่อน`, 400);
  }
  db.prepare('DELETE FROM subjects WHERE id = ?').run(id);
  audit(req.user.id, 'delete_subject', 'subject', id, null, clientIp(req));
  res.json({ message: 'ลบรายวิชาเรียบร้อย' });
}));

export default router;
