import express from 'express';
import { db, audit, notifyMany } from '../db/database.js';
import { authenticate, requireStaff, canProctorExam, canManageExam } from '../middleware/auth.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import { clientIp, toInt, toCSV } from '../utils/helpers.js';
import { getExamOrThrow, examWindow } from '../services/examService.js';
import { attemptSnapshot, proctorCommand, finalizeAttempt } from '../services/attemptService.js';
import { VIOLATION_RULES, riskLevel, RISK_LEVELS } from '../config.js';
import { emitExamEvent, emitToAttempt } from '../realtime/index.js';
import { fullName } from '../utils/thai.js';

const router = express.Router();
router.use(authenticate, requireStaff);

function loadExamForProctor(req, examId) {
  const exam = getExamOrThrow(toInt(examId));
  if (!canProctorExam(req.user, exam)) {
    throw new AppError('คุณไม่ได้เป็นผู้คุมสอบหรือผู้รับผิดชอบข้อสอบฉบับนี้', 403);
  }
  return exam;
}

/** ข้อสอบที่ฉันมีหน้าที่คุมสอบ/ดูแล */
router.get('/exams', asyncHandler(async (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const rows = db.prepare(`
    SELECT e.*, s.name AS subject_name, s.code AS subject_code,
      (SELECT COUNT(*) FROM attempts a WHERE a.exam_id=e.id AND a.status='in_progress') AS active_count,
      (SELECT COUNT(*) FROM attempts a WHERE a.exam_id=e.id AND a.is_flagged=1) AS flagged_count,
      (SELECT COUNT(*) FROM exam_candidates c WHERE c.exam_id=e.id AND c.eligible=1) AS candidate_count,
      (SELECT COUNT(*) FROM attempts a WHERE a.exam_id=e.id
        AND a.status IN ('submitted','auto_submitted','terminated')) AS submitted_count,
      (SELECT GROUP_CONCAT(r.name, ', ') FROM exam_rooms r
        JOIN exam_room_proctors p ON p.exam_room_id=r.id
        WHERE r.exam_id=e.id AND p.teacher_id=?) AS my_rooms
    FROM exams e JOIN subjects s ON s.id=e.subject_id
    WHERE e.status IN ('published','running','closed')
      ${isAdmin ? '' : `AND (e.created_by=?
        OR EXISTS (SELECT 1 FROM subject_teachers st WHERE st.subject_id=e.subject_id AND st.teacher_id=?)
        OR EXISTS (SELECT 1 FROM exam_rooms r JOIN exam_room_proctors p ON p.exam_room_id=r.id
                    WHERE r.exam_id=e.id AND p.teacher_id=?))`}
    ORDER BY COALESCE(e.start_time, e.created_at) DESC
  `).all(...(isAdmin ? [req.user.id] : [req.user.id, req.user.id, req.user.id, req.user.id]));

  res.json({ exams: rows.map((e) => ({ ...e, window: examWindow(e) })) });
}));

/** กระดานเฝ้าระวังการสอบแบบสด */
router.get('/exams/:examId/live', asyncHandler(async (req, res) => {
  const exam = loadExamForProctor(req, req.params.examId);
  const roomFilter = toInt(req.query.room_id);

  const attempts = db.prepare(`
    SELECT a.id FROM attempts a
    LEFT JOIN exam_candidates ec ON ec.exam_id=a.exam_id AND ec.student_id=a.student_id
    WHERE a.exam_id=? ${roomFilter ? 'AND ec.exam_room_id=?' : ''}
    ORDER BY a.is_flagged DESC, a.risk_score DESC, a.started_at
  `).all(...(roomFilter ? [exam.id, roomFilter] : [exam.id]))
    .map((r) => attemptSnapshot(r.id));

  // นักเรียนที่มีสิทธิ์สอบแต่ยังไม่เข้าสอบ
  const notStarted = db.prepare(`
    SELECT u.id AS student_id, u.prefix, u.first_name, u.last_name, u.student_code,
           c.name AS classroom_name, r.name AS room_name, ec.seat_no, ec.eligible,
           ec.ineligible_reason, es.set_code
    FROM exam_candidates ec
    JOIN users u ON u.id=ec.student_id
    LEFT JOIN classrooms c ON c.id=u.classroom_id
    LEFT JOIN exam_rooms r ON r.id=ec.exam_room_id
    LEFT JOIN exam_sets es ON es.id=ec.exam_set_id
    WHERE ec.exam_id=? ${roomFilter ? 'AND ec.exam_room_id=?' : ''}
      AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.exam_id=ec.exam_id AND a.student_id=ec.student_id)
    ORDER BY c.name, u.student_code
  `).all(...(roomFilter ? [exam.id, roomFilter] : [exam.id]))
    .map((r) => ({ ...r, full_name: fullName(r) }));

  const summary = {
    total_candidates: db.prepare('SELECT COUNT(*) AS c FROM exam_candidates WHERE exam_id=? AND eligible=1')
      .get(exam.id).c,
    ineligible: db.prepare('SELECT COUNT(*) AS c FROM exam_candidates WHERE exam_id=? AND eligible=0')
      .get(exam.id).c,
    in_progress: attempts.filter((a) => a.status === 'in_progress').length,
    submitted: attempts.filter((a) => ['submitted', 'auto_submitted'].includes(a.status)).length,
    terminated: attempts.filter((a) => a.status === 'terminated').length,
    locked: attempts.filter((a) => a.locked).length,
    flagged: attempts.filter((a) => a.is_flagged).length,
    not_started: notStarted.length,
    risk_breakdown: RISK_LEVELS.map((l) => ({
      key: l.key, label: l.label, color: l.color,
      count: attempts.filter((a) => a.risk_level === l.key).length,
    })),
  };

  res.json({
    exam: {
      id: exam.id, title: exam.title, subject_name: exam.subject_name,
      status: exam.status, duration_minutes: exam.duration_minutes,
      start_time: exam.start_time, end_time: exam.end_time,
      tab_switch_limit: exam.tab_switch_limit, violation_limit: exam.violation_limit,
      on_limit_action: exam.on_limit_action, webcam_monitor: !!exam.webcam_monitor,
    },
    window: examWindow(exam),
    attempts, not_started: notStarted, summary,
    rooms: db.prepare('SELECT id, name, capacity, required_proctors FROM exam_rooms WHERE exam_id=?')
      .all(exam.id),
    can_manage: canManageExam(req.user, exam),
  });
}));

/** บันทึกพฤติกรรมเสี่ยงทั้งหมดของการสอบ */
router.get('/exams/:examId/violations', asyncHandler(async (req, res) => {
  const exam = loadExamForProctor(req, req.params.examId);
  const limit = Math.min(toInt(req.query.limit, 200), 2000);
  const type = req.query.type;

  const rows = db.prepare(`
    SELECT v.*, u.prefix, u.first_name, u.last_name, u.student_code, c.name AS classroom_name
    FROM violations v
    JOIN users u ON u.id=v.student_id
    LEFT JOIN classrooms c ON c.id=u.classroom_id
    WHERE v.exam_id=? ${type ? 'AND v.type=?' : ''}
    ORDER BY v.occurred_at DESC LIMIT ?
  `).all(...(type ? [exam.id, type, limit] : [exam.id, limit]));

  const byType = db.prepare(`
    SELECT type, COUNT(*) AS count, SUM(risk_points) AS points
    FROM violations WHERE exam_id=? GROUP BY type ORDER BY count DESC
  `).all(exam.id).map((r) => ({
    ...r,
    label: VIOLATION_RULES[r.type]?.label || r.type,
    severity: VIOLATION_RULES[r.type]?.severity || 'medium',
  }));

  res.json({
    violations: rows.map((v) => ({
      ...v,
      full_name: fullName(v),
      label: VIOLATION_RULES[v.type]?.label || v.type,
    })),
    by_type: byType,
    total: db.prepare('SELECT COUNT(*) AS c FROM violations WHERE exam_id=?').get(exam.id).c,
  });
}));

/** รายละเอียดผู้เข้าสอบรายบุคคล (ไทม์ไลน์พฤติกรรม) */
router.get('/attempts/:attemptId', asyncHandler(async (req, res) => {
  const attemptId = toInt(req.params.attemptId);
  const attempt = db.prepare('SELECT * FROM attempts WHERE id=?').get(attemptId);
  if (!attempt) throw new AppError('ไม่พบข้อมูลการสอบ', 404);
  const exam = loadExamForProctor(req, attempt.exam_id);

  const violations = db.prepare(`
    SELECT * FROM violations WHERE attempt_id=? ORDER BY occurred_at DESC
  `).all(attemptId).map((v) => ({
    ...v, label: VIOLATION_RULES[v.type]?.label || v.type,
  }));

  const actions = db.prepare(`
    SELECT pa.*, (u.prefix || u.first_name || ' ' || u.last_name) AS sender_name
    FROM proctor_actions pa LEFT JOIN users u ON u.id=pa.sender_id
    WHERE pa.attempt_id=? ORDER BY pa.created_at DESC
  `).all(attemptId);

  const snapshots = db.prepare(
    'SELECT id, file_path, taken_at FROM proctor_snapshots WHERE attempt_id=? ORDER BY taken_at DESC LIMIT 30'
  ).all(attemptId);

  // รูปแบบการตอบ (ใช้ดูความผิดปกติ เช่น ตอบเร็วผิดปกติ)
  const answers = db.prepare(`
    SELECT an.question_id, esq.order_no, an.choice_id, an.time_spent_sec, an.change_count,
           an.answered_at
    FROM answers an JOIN exam_set_questions esq ON esq.question_id=an.question_id
      AND esq.exam_set_id=?
    WHERE an.attempt_id=? ORDER BY esq.order_no
  `).all(attempt.exam_set_id, attemptId);

  res.json({
    snapshot: attemptSnapshot(attemptId),
    exam: { id: exam.id, title: exam.title, subject_name: exam.subject_name },
    violations, actions, snapshots, answers,
    risk_rules: VIOLATION_RULES,
  });
}));

/** สั่งการถึงผู้เข้าสอบ : เตือน / ล็อก / ปลดล็อก / ยุติการสอบ / เพิ่มเวลา */
router.post('/attempts/:attemptId/command', asyncHandler(async (req, res) => {
  const attemptId = toInt(req.params.attemptId);
  const attempt = db.prepare('SELECT * FROM attempts WHERE id=?').get(attemptId);
  if (!attempt) throw new AppError('ไม่พบข้อมูลการสอบ', 404);
  const exam = loadExamForProctor(req, attempt.exam_id);

  const action = String(req.body?.action || '');
  const allowed = ['warn', 'lock', 'unlock', 'terminate', 'extend_time', 'message', 'clear_flag'];
  if (!allowed.includes(action)) throw new AppError('คำสั่งไม่ถูกต้อง', 400);

  if (['warn', 'message', 'lock'].includes(action) && !String(req.body?.message || '').trim()) {
    throw new AppError('กรุณาระบุข้อความที่ต้องการแจ้งนักเรียน', 400);
  }
  const minutes = toInt(req.body?.minutes, 0);
  if (action === 'extend_time' && (minutes <= 0 || minutes > 180)) {
    throw new AppError('เวลาที่เพิ่มต้องอยู่ระหว่าง 1 - 180 นาที', 400);
  }
  if (['terminate', 'clear_flag'].includes(action) && attempt.status !== 'in_progress' && action === 'terminate') {
    throw new AppError('การสอบครั้งนี้สิ้นสุดแล้ว', 400);
  }

  const result = proctorCommand(attempt, exam, req.user, {
    action,
    message: req.body?.message ? String(req.body.message).slice(0, 500) : null,
    minutes: action === 'extend_time' ? minutes : null,
  });

  audit(req.user.id, `proctor_${action}`, 'attempt', attemptId,
    { message: req.body?.message, minutes }, clientIp(req));
  res.json({ message: 'ส่งคำสั่งเรียบร้อย', ...result });
}));

/** สั่งการหลายคนพร้อมกัน */
router.post('/exams/:examId/bulk-command', asyncHandler(async (req, res) => {
  const exam = loadExamForProctor(req, req.params.examId);
  const ids = Array.isArray(req.body?.attempt_ids) ? req.body.attempt_ids.map(toInt).filter(Boolean) : [];
  const action = String(req.body?.action || '');
  if (!ids.length) throw new AppError('กรุณาเลือกผู้เข้าสอบ', 400);
  if (!['warn', 'lock', 'unlock', 'message'].includes(action)) {
    throw new AppError('คำสั่งกลุ่มรองรับเฉพาะ เตือน / ล็อก / ปลดล็อก / ส่งข้อความ', 400);
  }

  let done = 0;
  for (const id of ids) {
    const attempt = db.prepare('SELECT * FROM attempts WHERE id=? AND exam_id=?').get(id, exam.id);
    if (!attempt) continue;
    proctorCommand(attempt, exam, req.user, {
      action, message: req.body?.message ? String(req.body.message).slice(0, 500) : null,
    });
    done++;
  }
  audit(req.user.id, `proctor_bulk_${action}`, 'exam', exam.id, { count: done }, clientIp(req));
  res.json({ message: `ส่งคำสั่งถึงผู้เข้าสอบ ${done} คน`, count: done });
}));

/** ประกาศข้อความถึงผู้เข้าสอบทุกคนในห้องสอบ */
router.post('/exams/:examId/broadcast', asyncHandler(async (req, res) => {
  const exam = loadExamForProctor(req, req.params.examId);
  const message = String(req.body?.message || '').trim();
  if (!message) throw new AppError('กรุณากรอกข้อความ', 400);

  const attempts = db.prepare(
    "SELECT id, student_id FROM attempts WHERE exam_id=? AND status='in_progress'"
  ).all(exam.id);

  for (const a of attempts) {
    emitToAttempt(a.id, 'proctor:command', {
      action: 'message', message, from: fullName(req.user), at: new Date().toISOString(),
    });
    db.prepare(`
      INSERT INTO proctor_actions (attempt_id, exam_id, student_id, sender_id, action, message)
      VALUES (?,?,?,?, 'message', ?)
    `).run(a.id, exam.id, a.student_id, req.user.id, message);
  }
  if (attempts.length) {
    notifyMany(attempts.map((a) => a.student_id), `ประกาศระหว่างสอบ: ${exam.title}`, message, 'warning');
  }

  audit(req.user.id, 'proctor_broadcast', 'exam', exam.id, { message }, clientIp(req));
  res.json({ message: `ส่งประกาศถึงผู้เข้าสอบ ${attempts.length} คน`, count: attempts.length });
}));

/** ยุติการสอบทั้งห้อง (กรณีฉุกเฉิน) */
router.post('/exams/:examId/force-submit', asyncHandler(async (req, res) => {
  const exam = loadExamForProctor(req, req.params.examId);
  if (!canManageExam(req.user, exam)) {
    throw new AppError('เฉพาะครูผู้รับผิดชอบข้อสอบหรือผู้ดูแลระบบเท่านั้น', 403);
  }
  const reason = String(req.body?.reason || 'ผู้คุมสอบสั่งเก็บข้อสอบ');
  const attempts = db.prepare("SELECT id FROM attempts WHERE exam_id=? AND status='in_progress'")
    .all(exam.id);
  for (const a of attempts) {
    finalizeAttempt(a.id, { status: 'auto_submitted', reason, gradedBy: req.user.id });
  }
  audit(req.user.id, 'force_submit_all', 'exam', exam.id, { count: attempts.length, reason }, clientIp(req));
  res.json({ message: `เก็บข้อสอบและส่งให้ผู้เข้าสอบ ${attempts.length} คน`, count: attempts.length });
}));

/** รายงานพฤติกรรมเสี่ยงต่อการทุจริต (สำหรับผู้ดูแลระบบ/ครู) */
router.get('/exams/:examId/risk-report', asyncHandler(async (req, res) => {
  const exam = loadExamForProctor(req, req.params.examId);

  const students = db.prepare(`
    SELECT a.id AS attempt_id, a.student_id, a.risk_score, a.violation_count, a.tab_switch_count,
           a.is_flagged, a.flag_note, a.status, a.raw_score, a.percent, a.time_spent_sec,
           u.prefix, u.first_name, u.last_name, u.student_code, c.name AS classroom_name,
           r.name AS room_name
    FROM attempts a
    JOIN users u ON u.id=a.student_id
    LEFT JOIN classrooms c ON c.id=u.classroom_id
    LEFT JOIN exam_candidates ec ON ec.exam_id=a.exam_id AND ec.student_id=a.student_id
    LEFT JOIN exam_rooms r ON r.id=ec.exam_room_id
    WHERE a.exam_id=? ORDER BY a.risk_score DESC, a.violation_count DESC
  `).all(exam.id);

  const typeStmt = db.prepare(`
    SELECT type, COUNT(*) AS count FROM violations WHERE attempt_id=? GROUP BY type ORDER BY count DESC
  `);

  const report = students.map((s) => {
    const level = riskLevel(s.risk_score);
    const types = typeStmt.all(s.attempt_id);
    // ตรวจความผิดปกติเพิ่มเติม : ทำข้อสอบเร็วผิดปกติแต่ได้คะแนนสูง
    const flags = [];
    if (s.time_spent_sec && s.percent !== null) {
      const expected = exam.duration_minutes * 60 * 0.25;
      if (s.time_spent_sec < expected && s.percent >= 80) {
        flags.push('ทำข้อสอบเร็วผิดปกติแต่ได้คะแนนสูง');
      }
    }
    if (s.tab_switch_count > exam.tab_switch_limit) flags.push('สลับหน้าจอเกินกำหนด');
    if (types.some((t) => t.type === 'devtools_open')) flags.push('เปิดเครื่องมือนักพัฒนา');
    if (types.some((t) => t.type === 'multi_session')) flags.push('เข้าสอบหลายอุปกรณ์');
    if (types.some((t) => ['paste', 'search_shortcut', 'new_tab_attempt'].includes(t.type))) {
      flags.push('พยายามค้นหา/คัดลอกข้อมูล');
    }

    return {
      ...s,
      full_name: fullName(s),
      risk_level: level.key, risk_label: level.label, risk_color: level.color,
      violation_types: types.map((t) => ({
        ...t, label: VIOLATION_RULES[t.type]?.label || t.type,
      })),
      suspicion_flags: flags,
    };
  });

  res.json({
    exam: { id: exam.id, title: exam.title, subject_name: exam.subject_name },
    report,
    summary: {
      total: report.length,
      by_level: RISK_LEVELS.map((l) => ({
        key: l.key, label: l.label, color: l.color,
        count: report.filter((r) => r.risk_level === l.key).length,
      })),
      flagged: report.filter((r) => r.is_flagged).length,
      with_suspicion: report.filter((r) => r.suspicion_flags.length > 0).length,
    },
  });
}));

/** ส่งออกรายงานพฤติกรรมเสี่ยง */
router.get('/exams/:examId/risk-report/export', asyncHandler(async (req, res) => {
  const exam = loadExamForProctor(req, req.params.examId);
  const rows = db.prepare(`
    SELECT c.name AS "ห้องเรียน", u.student_code AS "เลขประจำตัว",
           (COALESCE(u.prefix,'') || u.first_name || ' ' || u.last_name) AS "ชื่อ-สกุล",
           a.risk_score AS "คะแนนเสี่ยง", a.violation_count AS "จำนวนพฤติกรรม",
           a.tab_switch_count AS "สลับหน้าจอ",
           CASE a.is_flagged WHEN 1 THEN 'ใช่' ELSE 'ไม่' END AS "ถูกตั้งข้อสงสัย",
           a.flag_note AS "หมายเหตุ", a.status AS "สถานะ", a.raw_score AS "คะแนนสอบ"
    FROM attempts a JOIN users u ON u.id=a.student_id
    LEFT JOIN classrooms c ON c.id=u.classroom_id
    WHERE a.exam_id=? ORDER BY a.risk_score DESC
  `).all(exam.id);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="risk-report-exam-${exam.id}.csv"`);
  res.send(toCSV(rows));
}));

/** ภาพรวมพฤติกรรมเสี่ยงทั้งระบบ (สำหรับผู้ดูแลระบบ) */
router.get('/overview', asyncHandler(async (req, res) => {
  if (req.user.role !== 'admin') throw new AppError('เฉพาะผู้ดูแลระบบเท่านั้น', 403);
  const days = Math.min(toInt(req.query.days, 30), 365);

  const topStudents = db.prepare(`
    SELECT u.id, u.prefix, u.first_name, u.last_name, u.student_code, c.name AS classroom_name,
           COUNT(v.id) AS violation_count, SUM(v.risk_points) AS total_risk,
           COUNT(DISTINCT v.exam_id) AS exam_count
    FROM violations v
    JOIN users u ON u.id=v.student_id
    LEFT JOIN classrooms c ON c.id=u.classroom_id
    WHERE v.occurred_at >= datetime('now', ?)
    GROUP BY u.id ORDER BY total_risk DESC LIMIT 30
  `).all(`-${days} days`).map((r) => {
    const level = riskLevel(r.total_risk);
    return { ...r, full_name: fullName(r), risk_level: level.key, risk_label: level.label, risk_color: level.color };
  });

  const byType = db.prepare(`
    SELECT type, COUNT(*) AS count FROM violations
    WHERE occurred_at >= datetime('now', ?) GROUP BY type ORDER BY count DESC
  `).all(`-${days} days`).map((r) => ({
    ...r, label: VIOLATION_RULES[r.type]?.label || r.type,
    severity: VIOLATION_RULES[r.type]?.severity,
  }));

  const byExam = db.prepare(`
    SELECT e.id, e.title, s.name AS subject_name, COUNT(v.id) AS violation_count,
           COUNT(DISTINCT v.student_id) AS student_count
    FROM violations v JOIN exams e ON e.id=v.exam_id JOIN subjects s ON s.id=e.subject_id
    WHERE v.occurred_at >= datetime('now', ?)
    GROUP BY e.id ORDER BY violation_count DESC LIMIT 20
  `).all(`-${days} days`);

  const daily = db.prepare(`
    SELECT date(occurred_at) AS day, COUNT(*) AS count FROM violations
    WHERE occurred_at >= datetime('now', ?) GROUP BY day ORDER BY day
  `).all(`-${days} days`);

  res.json({ days, top_students: topStudents, by_type: byType, by_exam: byExam, daily });
}));

export default router;
