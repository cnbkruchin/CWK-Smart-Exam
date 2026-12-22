import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, audit } from '../db/database.js';
import { config } from '../config.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import {
  clientIp, deviceFingerprint, toInt, toSqlDate, fromSqlDate, ipAllowed, bool,
} from '../utils/helpers.js';
import {
  getExamOrThrow, examWindow, lateJoinClosed, resultsVisible, resultPolicyLabel,
} from '../services/examService.js';
import {
  computeDeadline, secondsRemaining, buildPaper, recordViolation, finalizeAttempt,
  attemptSnapshot,
} from '../services/attemptService.js';
import { emitExamEvent } from '../realtime/index.js';
import { VIOLATION_RULES } from '../config.js';
import * as storage from '../storage/index.js';

const router = express.Router();
router.use(authenticate);

/** โหลดการสอบของตนเอง */
function loadOwnAttempt(req, attemptId) {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id=?').get(toInt(attemptId));
  if (!attempt) throw new AppError('ไม่พบข้อมูลการสอบ', 404);
  if (attempt.student_id !== req.user.id) throw new AppError('คุณไม่มีสิทธิ์เข้าถึงการสอบนี้', 403);
  return attempt;
}

/* ------------------------------ ข้อสอบของนักเรียน ----------------------------- */

/** รายการข้อสอบที่นักเรียนเข้าสอบได้ */
router.get('/available', requireRole('student'), asyncHandler(async (req, res) => {
  const rows = db.prepare(`
    SELECT e.id, e.title, e.description, e.exam_type, e.duration_minutes, e.questions_per_set,
           e.total_score, e.passing_score, e.start_time, e.end_time, e.status, e.max_attempts,
           e.late_join_minutes, e.result_policy, e.result_publish_at, e.results_published,
           s.code AS subject_code, s.name AS subject_name,
           c.eligible, c.ineligible_reason, c.exam_set_id, c.extra_minutes,
           r.name AS room_name, c.seat_no,
           a.id AS attempt_id, a.status AS attempt_status, a.submitted_at,
           a.raw_score, a.percent, a.grade, a.passed, a.released, a.locked
    FROM exam_candidates c
    JOIN exams e ON e.id = c.exam_id
    JOIN subjects s ON s.id = e.subject_id
    LEFT JOIN exam_rooms r ON r.id = c.exam_room_id
    LEFT JOIN attempts a ON a.exam_id = e.id AND a.student_id = c.student_id
    WHERE c.student_id = ? AND e.status IN ('published','running','closed')
    ORDER BY COALESCE(e.start_time, e.created_at) DESC
  `).all(req.user.id);

  res.json({
    exams: rows.map((e) => {
      const visible = resultsVisible(e);
      return {
        ...e,
        window: examWindow(e),
        late_closed: lateJoinClosed(e),
        results_visible: visible,
        result_policy_label: resultPolicyLabel(e),
        // ซ่อนคะแนนจนกว่าจะถึงเวลาประกาศผล
        raw_score: visible && e.show_score !== 0 ? e.raw_score : null,
        percent: visible ? e.percent : null,
        grade: visible ? e.grade : null,
        passed: visible ? e.passed : null,
      };
    }),
  });
}));

/** เริ่มทำข้อสอบ */
router.post('/start', requireRole('student'), asyncHandler(async (req, res) => {
  const examId = toInt(req.body?.exam_id);
  const exam = getExamOrThrow(examId);
  const ip = clientIp(req);
  const deviceId = req.body?.device_id || deviceFingerprint(req);

  const cand = db.prepare('SELECT * FROM exam_candidates WHERE exam_id=? AND student_id=?')
    .get(examId, req.user.id);
  if (!cand) throw new AppError('คุณไม่อยู่ในรายชื่อผู้เข้าสอบของข้อสอบฉบับนี้', 403);
  if (!cand.eligible) {
    throw new AppError(`คุณถูกตัดสิทธิ์สอบ${cand.ineligible_reason ? ` (${cand.ineligible_reason})` : ''}`, 403);
  }

  const win = examWindow(exam);
  if (exam.status !== 'published' && exam.status !== 'running') {
    throw new AppError('ข้อสอบยังไม่เปิดให้สอบ', 400);
  }
  if (win.before_start) {
    throw new AppError(`ยังไม่ถึงเวลาสอบ (เริ่ม ${exam.start_time} UTC)`, 400);
  }
  if (win.after_end) throw new AppError('หมดเวลาสอบแล้ว', 400);
  if (!ipAllowed(ip, exam.ip_allowlist)) {
    throw new AppError('ไม่อนุญาตให้เข้าสอบจากเครือข่ายนี้ กรุณาใช้เครือข่ายของโรงเรียน', 403);
  }

  const existing = db.prepare(
    'SELECT * FROM attempts WHERE exam_id=? AND student_id=? ORDER BY attempt_no DESC'
  ).all(examId, req.user.id);
  const inProgress = existing.find((a) => a.status === 'in_progress');

  // กลับเข้าสอบต่อ
  if (inProgress) {
    if (exam.single_session && inProgress.device_id && inProgress.device_id !== deviceId) {
      recordViolation(inProgress, exam, {
        type: 'multi_session',
        detail: 'ตรวจพบการเข้าสอบจากอุปกรณ์/เบราว์เซอร์อื่น',
        meta: { previous: inProgress.device_id, current: deviceId },
      });
      throw new AppError(
        'ตรวจพบการเข้าสอบจากอุปกรณ์อื่นอยู่แล้ว กรุณากลับไปทำข้อสอบที่อุปกรณ์เดิม ' +
        'หรือแจ้งผู้คุมสอบเพื่อปลดล็อก', 409
      );
    }
    if (inProgress.ip_address && ip && inProgress.ip_address !== ip) {
      recordViolation(inProgress, exam, {
        type: 'ip_changed',
        detail: `เปลี่ยนเครือข่ายจาก ${inProgress.ip_address} เป็น ${ip}`,
      });
    }
    db.prepare("UPDATE attempts SET last_seen_at=datetime('now'), device_id=? WHERE id=?")
      .run(deviceId, inProgress.id);
    return res.json(buildAttemptResponse(inProgress, exam, { resumed: true }));
  }

  // เข้าสอบใหม่
  const finished = existing.filter((a) => a.status !== 'in_progress');
  if (finished.length >= exam.max_attempts) {
    throw new AppError(`คุณใช้สิทธิ์สอบครบ ${exam.max_attempts} ครั้งแล้ว`, 400);
  }
  if (lateJoinClosed(exam)) {
    throw new AppError(`เลยเวลาเข้าสอบที่อนุญาต (${exam.late_join_minutes} นาทีหลังเริ่มสอบ)`, 400);
  }

  let setId = cand.exam_set_id;
  if (!setId) {
    const sets = db.prepare('SELECT id FROM exam_sets WHERE exam_id=? ORDER BY id').all(examId);
    if (!sets.length) throw new AppError('ยังไม่ได้สร้างชุดข้อสอบ กรุณาแจ้งครูผู้สอน', 400);
    setId = sets[req.user.id % sets.length].id;
    db.prepare('UPDATE exam_candidates SET exam_set_id=? WHERE id=?').run(setId, cand.id);
  }

  const startedAt = toSqlDate(new Date());
  const deadline = computeDeadline(exam, startedAt, cand.extra_minutes);

  const attemptId = db.prepare(`
    INSERT INTO attempts (exam_id, student_id, exam_set_id, attempt_no, status, started_at,
                          deadline_at, last_seen_at, ip_address, user_agent, device_id)
    VALUES (?,?,?,?,'in_progress',?,?,datetime('now'),?,?,?)
  `).run(examId, req.user.id, setId, finished.length + 1, startedAt, toSqlDate(deadline),
         ip, req.headers['user-agent'] || null, deviceId).lastInsertRowid;

  if (exam.status === 'published') {
    db.prepare("UPDATE exams SET status='running' WHERE id=? AND status='published'").run(examId);
  }

  const attempt = db.prepare('SELECT * FROM attempts WHERE id=?').get(attemptId);
  audit(req.user.id, 'start_attempt', 'attempt', attemptId, { exam_id: examId }, ip);
  emitExamEvent(examId, 'attempt:started', { snapshot: attemptSnapshot(attemptId) });

  res.status(201).json(buildAttemptResponse(attempt, exam, { resumed: false }));
}));

function buildAttemptResponse(attempt, exam, { resumed = false } = {}) {
  const set = db.prepare('SELECT set_code, set_name FROM exam_sets WHERE id=?').get(attempt.exam_set_id);
  return {
    resumed,
    attempt: {
      id: attempt.id,
      exam_id: attempt.exam_id,
      set_code: set?.set_code,
      status: attempt.status,
      started_at: attempt.started_at,
      deadline_at: attempt.deadline_at,
      seconds_remaining: secondsRemaining(attempt),
      locked: !!attempt.locked,
      lock_reason: attempt.lock_reason,
      risk_score: attempt.risk_score,
      tab_switch_count: attempt.tab_switch_count,
    },
    exam: {
      id: exam.id,
      title: exam.title,
      subject_name: exam.subject_name,
      subject_code: exam.subject_code,
      duration_minutes: exam.duration_minutes,
      total_score: exam.total_score,
      allow_backward: !!exam.allow_backward,
      allow_calculator: !!exam.allow_calculator,
      // การตั้งค่าระบบป้องกันการทุจริตที่ฝั่งเบราว์เซอร์ต้องบังคับใช้
      security: {
        require_fullscreen: !!exam.require_fullscreen,
        block_copy_paste: !!exam.block_copy_paste,
        block_right_click: !!exam.block_right_click,
        block_devtools: !!exam.block_devtools,
        detect_tab_switch: !!exam.detect_tab_switch,
        tab_switch_limit: exam.tab_switch_limit,
        violation_limit: exam.violation_limit,
        on_limit_action: exam.on_limit_action,
        single_session: !!exam.single_session,
        watermark: !!exam.watermark,
        webcam_monitor: !!exam.webcam_monitor,
        webcam_interval: exam.webcam_interval,
      },
    },
    questions: buildPaper(attempt),
  };
}

/** โหลดข้อสอบที่กำลังทำอยู่ (เช่น รีเฟรชหน้า) */
router.get('/:id', requireRole('student'), asyncHandler(async (req, res) => {
  const attempt = loadOwnAttempt(req, req.params.id);
  const exam = getExamOrThrow(attempt.exam_id);
  if (attempt.status !== 'in_progress') {
    throw new AppError('การสอบครั้งนี้สิ้นสุดแล้ว', 400);
  }
  db.prepare("UPDATE attempts SET last_seen_at=datetime('now') WHERE id=?").run(attempt.id);
  res.json(buildAttemptResponse(attempt, exam, { resumed: true }));
}));

/** บันทึกคำตอบ (บันทึกอัตโนมัติทุกครั้งที่เลือก) */
router.post('/:id/answer', requireRole('student'), asyncHandler(async (req, res) => {
  const attempt = loadOwnAttempt(req, req.params.id);
  if (attempt.status !== 'in_progress') throw new AppError('การสอบสิ้นสุดแล้ว ไม่สามารถบันทึกคำตอบได้', 400);
  if (attempt.locked) throw new AppError('ข้อสอบถูกล็อก กรุณาแจ้งผู้คุมสอบ', 423);

  const remaining = secondsRemaining(attempt);
  if (remaining !== null && remaining <= 0) {
    const result = finalizeAttempt(attempt.id, {
      status: 'auto_submitted', reason: 'หมดเวลาสอบ ระบบส่งข้อสอบอัตโนมัติ',
    });
    return res.status(410).json({ error: 'หมดเวลาสอบ ระบบส่งข้อสอบอัตโนมัติแล้ว', ...result });
  }

  const questionId = toInt(req.body?.question_id);
  const inSet = db.prepare('SELECT 1 FROM exam_set_questions WHERE exam_set_id=? AND question_id=?')
    .get(attempt.exam_set_id, questionId);
  if (!inSet) throw new AppError('ข้อสอบข้อนี้ไม่อยู่ในชุดข้อสอบของคุณ', 400);

  const choiceId = req.body?.choice_id !== undefined && req.body?.choice_id !== null
    ? toInt(req.body.choice_id) : null;
  if (choiceId) {
    const valid = db.prepare('SELECT 1 FROM choices WHERE id=? AND question_id=?')
      .get(choiceId, questionId);
    if (!valid) throw new AppError('ตัวเลือกไม่ถูกต้อง', 400);
  }

  const answerText = req.body?.answer_text !== undefined ? String(req.body.answer_text).slice(0, 5000) : null;
  const marked = bool(req.body?.marked, 0);
  const timeSpent = toInt(req.body?.time_spent_sec, 0);

  const existing = db.prepare('SELECT * FROM answers WHERE attempt_id=? AND question_id=?')
    .get(attempt.id, questionId);

  if (existing) {
    const changed = existing.choice_id !== choiceId || existing.answer_text !== answerText;
    db.prepare(`
      UPDATE answers SET choice_id=?, answer_text=?, marked=?, change_count=change_count+?,
                         time_spent_sec=time_spent_sec+?, answered_at=datetime('now')
      WHERE id=?
    `).run(choiceId, answerText, marked, changed ? 1 : 0, Math.max(0, timeSpent), existing.id);

    // เปลี่ยนคำตอบถี่ผิดปกติ (อาจเป็นการลองสุ่มคำตอบ)
    if (changed && existing.change_count + 1 >= 8) {
      const exam = getExamOrThrow(attempt.exam_id);
      recordViolation(attempt, exam, {
        type: 'answer_flip_flop',
        detail: `เปลี่ยนคำตอบข้อที่กำหนดถึง ${existing.change_count + 1} ครั้ง`,
        meta: { question_id: questionId },
      });
    }
  } else {
    db.prepare(`
      INSERT INTO answers (attempt_id, question_id, choice_id, answer_text, marked,
                           time_spent_sec, answered_at)
      VALUES (?,?,?,?,?,?,datetime('now'))
    `).run(attempt.id, questionId, choiceId, answerText, marked, Math.max(0, timeSpent));
  }

  db.prepare("UPDATE attempts SET last_seen_at=datetime('now') WHERE id=?").run(attempt.id);

  const answered = db.prepare(`
    SELECT COUNT(*) AS c FROM answers WHERE attempt_id=?
      AND (choice_id IS NOT NULL OR (answer_text IS NOT NULL AND answer_text != ''))
  `).get(attempt.id).c;

  emitExamEvent(attempt.exam_id, 'attempt:progress', {
    attempt_id: attempt.id, answered_count: answered,
  });

  res.json({ saved: true, answered_count: answered, seconds_remaining: remaining });
}));

/** สัญญาณยืนยันว่ายังทำข้อสอบอยู่ + รับสถานะจากผู้คุมสอบ */
router.post('/:id/heartbeat', requireRole('student'), asyncHandler(async (req, res) => {
  const attempt = loadOwnAttempt(req, req.params.id);
  if (attempt.status !== 'in_progress') {
    return res.json({ status: attempt.status, finished: true });
  }

  const remaining = secondsRemaining(attempt);
  if (remaining !== null && remaining <= 0) {
    const result = finalizeAttempt(attempt.id, {
      status: 'auto_submitted', reason: 'หมดเวลาสอบ ระบบส่งข้อสอบอัตโนมัติ',
    });
    return res.json({ status: 'auto_submitted', finished: true, auto_submitted: true, ...result });
  }

  const deviceId = req.body?.device_id || deviceFingerprint(req);
  const exam = getExamOrThrow(attempt.exam_id);
  if (exam.single_session && attempt.device_id && deviceId !== attempt.device_id) {
    recordViolation(attempt, exam, {
      type: 'multi_session',
      detail: 'พบการเปิดข้อสอบจากอุปกรณ์/แท็บอื่นพร้อมกัน',
    });
  }

  db.prepare("UPDATE attempts SET last_seen_at=datetime('now') WHERE id=?").run(attempt.id);

  const fresh = db.prepare('SELECT * FROM attempts WHERE id=?').get(attempt.id);
  const pending = db.prepare(`
    SELECT id, action, message, minutes, created_at FROM proctor_actions
    WHERE attempt_id=? AND acknowledged_at IS NULL ORDER BY id
  `).all(attempt.id);
  if (pending.length) {
    db.prepare(`
      UPDATE proctor_actions SET acknowledged_at=datetime('now')
      WHERE attempt_id=? AND acknowledged_at IS NULL
    `).run(attempt.id);
  }

  emitExamEvent(attempt.exam_id, 'attempt:heartbeat', {
    attempt_id: attempt.id, seconds_remaining: remaining,
  });

  res.json({
    status: fresh.status,
    finished: false,
    seconds_remaining: secondsRemaining(fresh),
    locked: !!fresh.locked,
    lock_reason: fresh.lock_reason,
    risk_score: fresh.risk_score,
    tab_switch_count: fresh.tab_switch_count,
    messages: pending,
  });
}));

/** รายงานพฤติกรรมเสี่ยงทุจริตจากฝั่งเบราว์เซอร์ */
router.post('/:id/violation', requireRole('student'), asyncHandler(async (req, res) => {
  const attempt = loadOwnAttempt(req, req.params.id);
  if (attempt.status !== 'in_progress') return res.json({ ignored: true });

  const type = String(req.body?.type || '');
  if (!VIOLATION_RULES[type]) throw new AppError('ประเภทพฤติกรรมไม่ถูกต้อง', 400);

  const exam = getExamOrThrow(attempt.exam_id);
  const result = recordViolation(attempt, exam, {
    type,
    detail: req.body?.detail ? String(req.body.detail).slice(0, 500) : null,
    meta: req.body?.meta ?? null,
    // เหตุการณ์ที่เกิดขณะนักเรียนออฟไลน์จะถูกส่งย้อนหลังพร้อมเวลาจริง
    occurredAt: req.body?.occurred_at || null,
  });

  res.json(result);
}));

/** อัปโหลดภาพจากกล้อง (เมื่อเปิดใช้งานการเฝ้าระวังด้วยกล้อง) */
router.post('/:id/snapshot', requireRole('student'), asyncHandler(async (req, res) => {
  const attempt = loadOwnAttempt(req, req.params.id);
  if (attempt.status !== 'in_progress') return res.json({ ignored: true });
  const exam = getExamOrThrow(attempt.exam_id);
  if (!exam.webcam_monitor) return res.json({ ignored: true });

  const image = String(req.body?.image || '');
  const match = image.match(/^data:image\/(jpeg|png|webp);base64,(.+)$/);
  if (!match) throw new AppError('รูปแบบภาพไม่ถูกต้อง', 400);
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 2 * 1024 * 1024) throw new AppError('ไฟล์ภาพใหญ่เกิน 2 MB', 413);

  const extension = match[1] === 'jpeg' ? 'jpg' : match[1];
  const key = path.posix.join('snapshots', String(attempt.exam_id),
    `attempt-${attempt.id}-${Date.now()}.${extension}`);

  // บันทึกผ่านชั้นจัดเก็บไฟล์ จึงไปอยู่ในเครื่อง Google Cloud Storage หรือ Google Drive
  // ตามที่โรงเรียนตั้งค่าไว้ และถ้าคลาวด์ขัดข้องจะเก็บลงเครื่องไว้ก่อนโดยอัตโนมัติ
  const saved = await storage.save(key, buffer, { contentType: `image/${match[1]}` });
  const relative = key;

  db.prepare('INSERT INTO proctor_snapshots (attempt_id, file_path) VALUES (?,?)')
    .run(attempt.id, relative);

  emitExamEvent(attempt.exam_id, 'snapshot:new', {
    attempt_id: attempt.id, file_path: relative, taken_at: new Date().toISOString(),
  });
  res.json({ saved: true, file_path: relative, storage: saved.driver, queued_locally: !!saved.fallback });
}));

/** ส่งข้อสอบ */
router.post('/:id/submit', requireRole('student'), asyncHandler(async (req, res) => {
  const attempt = loadOwnAttempt(req, req.params.id);
  if (attempt.status !== 'in_progress') {
    return res.json({ already_finished: true, status: attempt.status });
  }
  if (attempt.locked && !bool(req.body?.force, 0)) {
    throw new AppError('ข้อสอบถูกล็อกอยู่ กรุณาแจ้งผู้คุมสอบก่อนส่งข้อสอบ', 423);
  }

  const result = finalizeAttempt(attempt.id, { status: 'submitted' });
  audit(req.user.id, 'submit_attempt', 'attempt', attempt.id, null, clientIp(req));

  const exam = getExamOrThrow(attempt.exam_id);
  res.json({
    message: 'ส่งข้อสอบเรียบร้อยแล้ว',
    ...result,
    result_policy_label: resultPolicyLabel(exam),
  });
}));

/** ผลสอบของตนเอง */
router.get('/:id/result', requireRole('student'), asyncHandler(async (req, res) => {
  const attempt = loadOwnAttempt(req, req.params.id);
  const exam = getExamOrThrow(attempt.exam_id);
  if (attempt.status === 'in_progress') throw new AppError('ยังทำข้อสอบไม่เสร็จ', 400);

  const visible = resultsVisible(exam) && attempt.released;
  if (!visible) {
    return res.json({
      released: false,
      status: attempt.status,
      submitted_at: attempt.submitted_at,
      result_policy_label: resultPolicyLabel(exam),
      message: exam.result_policy === 'never'
        ? 'ข้อสอบฉบับนี้ไม่ประกาศผลให้นักเรียน'
        : 'ผลสอบจะประกาศตามกำหนดเวลาที่ครูผู้สอนกำหนด',
      publish_at: exam.result_publish_at,
    });
  }

  let rank = null;
  if (exam.show_rank) {
    const row = db.prepare(`
      SELECT COUNT(*) + 1 AS rank FROM attempts
      WHERE exam_id=? AND status IN ('submitted','auto_submitted') AND raw_score > ?
    `).get(exam.id, attempt.raw_score ?? 0);
    const total = db.prepare(`
      SELECT COUNT(*) AS c FROM attempts WHERE exam_id=? AND status IN ('submitted','auto_submitted')
    `).get(exam.id).c;
    rank = { position: row.rank, total };
  }

  res.json({
    released: true,
    attempt: {
      id: attempt.id, status: attempt.status, started_at: attempt.started_at,
      submitted_at: attempt.submitted_at, time_spent_sec: attempt.time_spent_sec,
      raw_score: exam.show_score ? attempt.raw_score : null,
      max_score: attempt.max_score, percent: exam.show_score ? attempt.percent : null,
      grade: exam.show_score ? attempt.grade : null, passed: attempt.passed,
      correct_count: attempt.correct_count, wrong_count: attempt.wrong_count,
      blank_count: attempt.blank_count,
    },
    exam: {
      id: exam.id, title: exam.title, subject_name: exam.subject_name,
      total_score: exam.total_score, passing_score: exam.passing_score,
      show_answer_key: !!exam.show_answer_key,
    },
    rank,
    questions: exam.show_answer_key ? buildPaper(attempt, { includeAnswers: true }) : undefined,
  });
}));

/** ประวัติการสอบทั้งหมดของตนเอง */
router.get('/', requireRole('student'), asyncHandler(async (req, res) => {
  const rows = db.prepare(`
    SELECT a.id, a.exam_id, a.status, a.started_at, a.submitted_at, a.time_spent_sec,
           a.raw_score, a.max_score, a.percent, a.grade, a.passed, a.released,
           e.title, e.total_score, e.passing_score, e.result_policy, e.result_publish_at,
           e.results_published, e.show_score, s.name AS subject_name, s.code AS subject_code
    FROM attempts a
    JOIN exams e ON e.id=a.exam_id
    JOIN subjects s ON s.id=e.subject_id
    WHERE a.student_id=? ORDER BY a.started_at DESC
  `).all(req.user.id);

  res.json({
    attempts: rows.map((r) => {
      const visible = resultsVisible(r) && r.released;
      return {
        ...r,
        results_visible: visible,
        result_policy_label: resultPolicyLabel(r),
        raw_score: visible && r.show_score ? r.raw_score : null,
        percent: visible && r.show_score ? r.percent : null,
        grade: visible && r.show_score ? r.grade : null,
        passed: visible ? r.passed : null,
      };
    }),
  });
}));

export default router;
