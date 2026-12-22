import { db, notify } from '../db/database.js';
import { AppError } from '../middleware/error.js';
import { VIOLATION_RULES, riskLevel } from '../config.js';
import { fromSqlDate, toSqlDate } from '../utils/helpers.js';
import { getExamOrThrow, gradeAttempt, resultsVisible } from './examService.js';
import { emitExamEvent, emitToAttempt, emitToUser } from '../realtime/index.js';
import { fullName } from '../utils/thai.js';

/** เวลาสิ้นสุดของการสอบครั้งนี้ = min(เวลาเริ่ม + เวลาสอบ + เวลาพิเศษ, เวลาปิดสอบ) */
export function computeDeadline(exam, startedAt, extraMinutes = 0) {
  const start = fromSqlDate(startedAt) || new Date();
  const byDuration = new Date(start.getTime() + (exam.duration_minutes + extraMinutes) * 60000);
  const examEnd = fromSqlDate(exam.end_time);
  return examEnd && examEnd < byDuration ? examEnd : byDuration;
}

export function secondsRemaining(attempt) {
  const deadline = fromSqlDate(attempt.deadline_at);
  if (!deadline) return null;
  return Math.max(0, Math.floor((deadline - new Date()) / 1000));
}

/** ข้อสอบของชุดที่ได้รับ (ไม่ส่งเฉลยให้นักเรียน) */
export function buildPaper(attempt, { includeAnswers = false } = {}) {
  const rows = db.prepare(`
    SELECT esq.order_no, esq.choice_order, q.id, q.question_text, q.question_type,
           q.image_url, q.score, q.indicator, q.bloom_level, q.explanation
    FROM exam_set_questions esq JOIN questions q ON q.id = esq.question_id
    WHERE esq.exam_set_id = ? ORDER BY esq.order_no
  `).all(attempt.exam_set_id);

  const answers = new Map(
    db.prepare('SELECT question_id, choice_id, answer_text, marked, is_correct, score_earned FROM answers WHERE attempt_id=?')
      .all(attempt.id).map((a) => [a.question_id, a])
  );

  const choiceStmt = db.prepare('SELECT id, label, choice_text, image_url, is_correct FROM choices WHERE question_id=?');

  return rows.map((r) => {
    const all = choiceStmt.all(r.id);
    const order = r.choice_order ? JSON.parse(r.choice_order) : [];
    const byId = new Map(all.map((c) => [c.id, c]));
    const sorted = order.length ? order.map((id) => byId.get(id)).filter(Boolean) : all;
    const saved = answers.get(r.id);

    return {
      order_no: r.order_no,
      question_id: r.id,
      question_text: r.question_text,
      question_type: r.question_type,
      image_url: r.image_url,
      score: r.score,
      indicator: includeAnswers ? r.indicator : undefined,
      bloom_level: includeAnswers ? r.bloom_level : undefined,
      explanation: includeAnswers ? r.explanation : undefined,
      choices: sorted.map((c, i) => ({
        id: c.id,
        label: ['ก', 'ข', 'ค', 'ง', 'จ', 'ฉ'][i] || String(i + 1),
        choice_text: c.choice_text,
        image_url: c.image_url,
        ...(includeAnswers ? { is_correct: !!c.is_correct } : {}),
      })),
      answer: saved ? {
        choice_id: saved.choice_id,
        answer_text: saved.answer_text,
        marked: !!saved.marked,
        ...(includeAnswers ? { is_correct: saved.is_correct, score_earned: saved.score_earned } : {}),
      } : null,
    };
  });
}

/** สรุปสถานะการสอบสำหรับกระดานผู้คุมสอบ */
export function attemptSnapshot(attemptId) {
  const row = db.prepare(`
    SELECT a.*, u.prefix, u.first_name, u.last_name, u.student_code,
           c.name AS classroom_name, es.set_code, r.name AS room_name, r.id AS room_id,
           (SELECT COUNT(*) FROM answers an WHERE an.attempt_id=a.id
             AND (an.choice_id IS NOT NULL OR (an.answer_text IS NOT NULL AND an.answer_text != ''))) AS answered_count,
           (SELECT COUNT(*) FROM exam_set_questions esq WHERE esq.exam_set_id=a.exam_set_id) AS total_questions
    FROM attempts a
    JOIN users u ON u.id=a.student_id
    LEFT JOIN classrooms c ON c.id=u.classroom_id
    LEFT JOIN exam_sets es ON es.id=a.exam_set_id
    LEFT JOIN exam_candidates ec ON ec.exam_id=a.exam_id AND ec.student_id=a.student_id
    LEFT JOIN exam_rooms r ON r.id=ec.exam_room_id
    WHERE a.id=?
  `).get(attemptId);
  if (!row) return null;

  const level = riskLevel(row.risk_score);
  return {
    ...row,
    full_name: fullName(row),
    risk_level: level.key,
    risk_label: level.label,
    risk_color: level.color,
    seconds_remaining: secondsRemaining(row),
    progress: row.total_questions ? Math.round((row.answered_count / row.total_questions) * 100) : 0,
  };
}

/**
 * บันทึกพฤติกรรมเสี่ยงทุจริต และดำเนินการตามเกณฑ์ที่ตั้งไว้
 */
/**
 * หาเวลาที่เกิดเหตุที่เชื่อถือได้
 * ฝั่งนักเรียนส่งเวลามาได้ (เช่น เหตุการณ์ที่เกิดตอนออฟไลน์แล้วส่งย้อนหลัง)
 * แต่ต้องอยู่ในช่วงเวลาสอบจริงเท่านั้น เพื่อกันการปลอมแปลงเวลา
 */
function resolveOccurredAt(attempt, reportedAt) {
  const now = new Date();
  if (!reportedAt) return toSqlDate(now);
  const reported = new Date(reportedAt);
  if (Number.isNaN(reported.getTime())) return toSqlDate(now);

  const started = fromSqlDate(attempt.started_at) || now;
  if (reported < started) return toSqlDate(started);   // ก่อนเริ่มสอบ เป็นไปไม่ได้
  if (reported > now) return toSqlDate(now);           // อนาคต เป็นไปไม่ได้
  return toSqlDate(reported);
}

export function recordViolation(attempt, exam, { type, detail = null, meta = null, occurredAt = null }) {
  const rule = VIOLATION_RULES[type];
  if (!rule) throw new AppError(`ไม่รู้จักประเภทพฤติกรรม: ${type}`, 400);

  // ไม่นับพฤติกรรมของการสอบที่จบไปแล้ว
  if (attempt.status !== 'in_progress') return { ignored: true };

  const when = resolveOccurredAt(attempt, occurredAt);

  const result = db.transaction(() => {
    db.prepare(`
      INSERT INTO violations (attempt_id, exam_id, student_id, type, severity, risk_points, detail, meta, occurred_at)
      VALUES (?,?,?,?,?,?,?,?,?)
    `).run(attempt.id, exam.id, attempt.student_id, type, rule.severity, rule.points,
           detail || rule.label, meta ? JSON.stringify(meta) : null, when);

    const isTabSwitch = ['tab_switch', 'window_blur', 'fullscreen_exit'].includes(type);
    db.prepare(`
      UPDATE attempts
      SET risk_score = risk_score + ?, violation_count = violation_count + 1,
          tab_switch_count = tab_switch_count + ?, last_seen_at = datetime('now')
      WHERE id = ?
    `).run(rule.points, isTabSwitch ? 1 : 0, attempt.id);

    return db.prepare('SELECT * FROM attempts WHERE id=?').get(attempt.id);
  })();

  const level = riskLevel(result.risk_score);
  const response = {
    type,
    label: rule.label,
    severity: rule.severity,
    risk_points: rule.points,
    risk_score: result.risk_score,
    risk_level: level.key,
    risk_label: level.label,
    violation_count: result.violation_count,
    tab_switch_count: result.tab_switch_count,
    action: 'none',
    warning: null,
  };

  // เกินจำนวนครั้งที่ยอมให้สลับหน้าจอ
  const overTabLimit = exam.detect_tab_switch && exam.tab_switch_limit > 0 &&
                       result.tab_switch_count > exam.tab_switch_limit;
  const overRiskLimit = exam.violation_limit > 0 && result.risk_score >= exam.violation_limit;

  if (overTabLimit || overRiskLimit) {
    const reason = overTabLimit
      ? `สลับหน้าจอเกินกำหนด (${result.tab_switch_count}/${exam.tab_switch_limit} ครั้ง)`
      : `คะแนนพฤติกรรมเสี่ยงถึงเกณฑ์ (${result.risk_score}/${exam.violation_limit})`;

    if (exam.on_limit_action === 'submit') {
      finalizeAttempt(attempt.id, { status: 'auto_submitted', reason: `ระบบยุติการสอบอัตโนมัติ: ${reason}` });
      response.action = 'submit';
      response.warning = `ระบบยุติการสอบและส่งข้อสอบอัตโนมัติ เนื่องจาก${reason}`;
    } else if (exam.on_limit_action === 'lock') {
      db.prepare("UPDATE attempts SET locked=1, lock_reason=?, is_flagged=1 WHERE id=?")
        .run(reason, attempt.id);
      response.action = 'lock';
      response.warning = `ข้อสอบถูกล็อก เนื่องจาก${reason} กรุณาแจ้งผู้คุมสอบเพื่อปลดล็อก`;
      emitToAttempt(attempt.id, 'attempt:locked', { reason });
    } else {
      db.prepare('UPDATE attempts SET is_flagged=1 WHERE id=?').run(attempt.id);
      response.action = 'warn';
      response.warning = `คำเตือน: ${reason} หากยังพบพฤติกรรมนี้อีก อาจถูกยุติการสอบ`;
    }
  } else if (rule.severity === 'critical' || level.key === 'high' || level.key === 'critical') {
    response.action = 'warn';
    response.warning = `ระบบตรวจพบพฤติกรรม "${rule.label}" และบันทึกไว้แล้ว กรุณาปฏิบัติตามระเบียบการสอบ`;
  }

  // แจ้งกระดานผู้คุมสอบแบบเรียลไทม์
  emitExamEvent(exam.id, 'violation:new', {
    attempt_id: attempt.id,
    student_id: attempt.student_id,
    exam_id: exam.id,
    ...response,
    snapshot: attemptSnapshot(attempt.id),
    occurred_at: new Date().toISOString(),
  });

  return response;
}

/** ปิดการสอบ (ส่งข้อสอบ / ยุติ) พร้อมตรวจให้คะแนน */
export function finalizeAttempt(attemptId, { status = 'submitted', reason = null, gradedBy = null } = {}) {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id=?').get(attemptId);
  if (!attempt) throw new AppError('ไม่พบข้อมูลการสอบ', 404);
  if (attempt.status !== 'in_progress') {
    return { already_finished: true, status: attempt.status };
  }
  const exam = getExamOrThrow(attempt.exam_id);

  const started = fromSqlDate(attempt.started_at) || new Date();
  const timeSpent = Math.max(0, Math.floor((Date.now() - started.getTime()) / 1000));

  db.prepare(`
    UPDATE attempts SET status=?, submitted_at=datetime('now'), time_spent_sec=?,
                        flag_note=COALESCE(?, flag_note), locked=0
    WHERE id=?
  `).run(status, timeSpent, reason, attemptId);

  const score = gradeAttempt(attemptId, { gradedBy });

  // ปล่อยผลทันทีตามนโยบาย
  const visible = resultsVisible(exam);
  if (visible) db.prepare('UPDATE attempts SET released=1 WHERE id=?').run(attemptId);

  emitToAttempt(attemptId, 'attempt:finished', { status, reason, results_visible: visible });
  emitExamEvent(exam.id, 'attempt:finished', {
    attempt_id: attemptId,
    snapshot: attemptSnapshot(attemptId),
  });

  return { status, time_spent_sec: timeSpent, results_visible: visible, ...(visible ? score : {}) };
}

/** ปิดการสอบที่หมดเวลาแล้วโดยอัตโนมัติ (เรียกเป็นระยะจากตัวจับเวลาของเซิร์ฟเวอร์) */
export function autoSubmitExpired() {
  const expired = db.prepare(`
    SELECT a.id, a.exam_id FROM attempts a
    WHERE a.status='in_progress' AND a.deadline_at IS NOT NULL AND a.deadline_at <= ?
  `).all(toSqlDate(new Date()));

  for (const a of expired) {
    try {
      finalizeAttempt(a.id, { status: 'auto_submitted', reason: 'หมดเวลาสอบ ระบบส่งข้อสอบอัตโนมัติ' });
    } catch (err) {
      console.error('[autoSubmit] ไม่สำเร็จ attempt', a.id, err.message);
    }
  }
  return expired.length;
}

/** ตรวจหาผู้เข้าสอบที่ขาดการเชื่อมต่อนานผิดปกติ */
export function detectDisconnected(thresholdSec = 90) {
  const rows = db.prepare(`
    SELECT a.*, e.violation_limit, e.tab_switch_limit, e.detect_tab_switch, e.on_limit_action
    FROM attempts a JOIN exams e ON e.id=a.exam_id
    WHERE a.status='in_progress' AND a.last_seen_at IS NOT NULL
      AND (julianday('now') - julianday(a.last_seen_at)) * 86400 > ?
  `).all(thresholdSec);

  for (const attempt of rows) {
    // บันทึกครั้งเดียวต่อช่วงที่ขาดการเชื่อมต่อ
    const recent = db.prepare(`
      SELECT 1 FROM violations WHERE attempt_id=? AND type='heartbeat_lost'
        AND (julianday('now') - julianday(occurred_at)) * 86400 < ?
    `).get(attempt.id, thresholdSec * 2);
    if (recent) continue;

    const exam = getExamOrThrow(attempt.exam_id);
    try {
      recordViolation(attempt, exam, {
        type: 'heartbeat_lost',
        detail: `ขาดการเชื่อมต่อนานเกิน ${thresholdSec} วินาที`,
      });
    } catch { /* ไม่ให้ตัวจับเวลาล้ม */ }
  }
  return rows.length;
}

/** ส่งคำสั่งจากผู้คุมสอบถึงผู้เข้าสอบ */
export function proctorCommand(attempt, exam, sender, { action, message = null, minutes = null }) {
  const student = db.prepare('SELECT * FROM users WHERE id=?').get(attempt.student_id);

  const apply = db.transaction(() => {
    const info = db.prepare(`
      INSERT INTO proctor_actions (attempt_id, exam_id, student_id, sender_id, action, message, minutes)
      VALUES (?,?,?,?,?,?,?)
    `).run(attempt.id, exam.id, attempt.student_id, sender.id, action, message, minutes);
    const actionId = info.lastInsertRowid;

    switch (action) {
      case 'lock':
        db.prepare('UPDATE attempts SET locked=1, lock_reason=?, is_flagged=1 WHERE id=?')
          .run(message || 'ผู้คุมสอบระงับการทำข้อสอบ', attempt.id);
        break;
      case 'unlock':
        db.prepare('UPDATE attempts SET locked=0, lock_reason=NULL WHERE id=?').run(attempt.id);
        break;
      case 'terminate':
        break; // จัดการด้านล่างด้วย finalizeAttempt
      case 'extend_time': {
        const current = db.prepare('SELECT * FROM attempts WHERE id=?').get(attempt.id);
        const deadline = fromSqlDate(current.deadline_at) || new Date();
        const extended = new Date(deadline.getTime() + (minutes || 0) * 60000);
        db.prepare('UPDATE attempts SET deadline_at=? WHERE id=?').run(toSqlDate(extended), attempt.id);
        db.prepare(`
          UPDATE exam_candidates SET extra_minutes = extra_minutes + ?
          WHERE exam_id=? AND student_id=?
        `).run(minutes || 0, exam.id, attempt.student_id);
        break;
      }
      case 'clear_flag':
        db.prepare('UPDATE attempts SET is_flagged=0, flag_note=? WHERE id=?')
          .run(message || 'ผู้คุมสอบยืนยันว่าไม่พบการทุจริต', attempt.id);
        break;
      default:
        break; // warn / message : แจ้งเตือนอย่างเดียว
    }
    return actionId;
  });
  const actionId = apply();

  if (action === 'terminate') {
    finalizeAttempt(attempt.id, {
      status: 'terminated',
      reason: message || `ผู้คุมสอบยุติการสอบ (${fullName(sender)})`,
      gradedBy: sender.id,
    });
  }

  // แนบรหัสคำสั่งไปด้วย เพื่อให้ฝั่งนักเรียนกันการแสดงข้อความซ้ำ
  // (คำสั่งเดียวกันอาจมาถึงทั้งทาง socket และทางการตรวจสอบสถานะเป็นระยะ)
  const payload = {
    id: actionId,
    action,
    message,
    minutes,
    from: fullName(sender),
    at: new Date().toISOString(),
  };
  emitToAttempt(attempt.id, 'proctor:command', payload);
  emitToUser(attempt.student_id, 'notification:new', {
    title: `แจ้งจากผู้คุมสอบ (${exam.title})`,
    message: message || action,
    type: action === 'warn' ? 'warning' : 'info',
  });
  notify(attempt.student_id, `แจ้งจากผู้คุมสอบ: ${exam.title}`,
    message || action, action === 'warn' ? 'warning' : 'info');

  emitExamEvent(exam.id, 'attempt:updated', { snapshot: attemptSnapshot(attempt.id) });

  return { ...payload, snapshot: attemptSnapshot(attempt.id), student: fullName(student) };
}
