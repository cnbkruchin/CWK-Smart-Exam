import { db } from '../db/database.js';
import { AppError } from '../middleware/error.js';
import { shuffleSeeded, fromSqlDate, toSqlDate } from '../utils/helpers.js';
import { setLetter } from '../utils/thai.js';
import { toThaiGrade } from '../utils/thai.js';

/** ดึงข้อมูลข้อสอบ หรือโยนข้อผิดพลาดถ้าไม่พบ */
export function getExamOrThrow(examId) {
  const exam = db.prepare(`
    SELECT e.*, s.code AS subject_code, s.name AS subject_name, s.grade_level,
           s.learning_area, s.academic_year, s.semester
    FROM exams e JOIN subjects s ON s.id = e.subject_id
    WHERE e.id = ?
  `).get(examId);
  if (!exam) throw new AppError('ไม่พบข้อสอบ', 404);
  return exam;
}

/**
 * สร้างชุดข้อสอบตามจำนวนที่กำหนด พร้อมสลับลำดับข้อและตัวเลือก
 * แต่ละชุดใช้เมล็ดสุ่มคงที่ จึงสร้างซ้ำได้ผลเหมือนเดิมเสมอ
 */
export function generateExamSets(examId, { regenerate = false } = {}) {
  const exam = getExamOrThrow(examId);

  const questions = db.prepare(`
    SELECT id, question_no FROM questions
    WHERE exam_id = ? AND status = 'active'
    ORDER BY question_no, id
  `).all(examId);

  if (!questions.length) {
    throw new AppError('ยังไม่มีข้อสอบในคลัง กรุณาเพิ่มข้อสอบก่อนสร้างชุด', 400);
  }

  const perSet = Math.min(exam.questions_per_set, questions.length);
  if (exam.questions_per_set > questions.length) {
    throw new AppError(
      `กำหนดให้มี ${exam.questions_per_set} ข้อต่อชุด แต่คลังข้อสอบมีเพียง ${questions.length} ข้อ ` +
      'กรุณาเพิ่มข้อสอบหรือลดจำนวนข้อต่อชุด', 400
    );
  }

  const choicesByQuestion = new Map();
  for (const q of questions) {
    choicesByQuestion.set(
      q.id,
      db.prepare('SELECT id FROM choices WHERE question_id = ? ORDER BY order_no, id').all(q.id)
        .map((c) => c.id)
    );
  }

  const run = db.transaction(() => {
    if (regenerate) {
      // ไม่ลบชุดที่มีผู้เข้าสอบไปแล้ว เพื่อรักษาความถูกต้องของผลสอบ
      const used = db.prepare(`
        SELECT DISTINCT exam_set_id AS id FROM attempts
        WHERE exam_id = ? AND exam_set_id IS NOT NULL
      `).all(examId).map((r) => r.id);
      if (used.length) {
        throw new AppError(
          'มีนักเรียนเข้าสอบด้วยชุดข้อสอบเดิมแล้ว ไม่สามารถสร้างชุดใหม่ทับได้ ' +
          '(หากต้องการแก้ไข กรุณาลบผลสอบก่อน)', 400
        );
      }
      db.prepare('DELETE FROM exam_sets WHERE exam_id = ?').run(examId);
    }

    const insertSet = db.prepare(
      'INSERT INTO exam_sets (exam_id, set_code, set_name, seed) VALUES (?,?,?,?)'
    );
    const insertSetQuestion = db.prepare(`
      INSERT INTO exam_set_questions (exam_set_id, question_id, order_no, choice_order)
      VALUES (?,?,?,?)
    `);

    const created = [];
    for (let i = 0; i < exam.total_sets; i++) {
      const code = setLetter(i);
      const existing = db.prepare('SELECT id FROM exam_sets WHERE exam_id=? AND set_code=?')
        .get(examId, code);
      if (existing) { created.push(existing.id); continue; }

      const seed = (examId * 100003 + i * 7919 + 13) >>> 0;
      const setId = insertSet.run(examId, code, `ชุดที่ ${i + 1} (${code})`, seed).lastInsertRowid;

      // เลือกข้อสอบเข้าชุด (สุ่มเลือกถ้าคลังมีมากกว่าจำนวนที่ต้องการ)
      const pool = exam.shuffle_questions || questions.length > perSet
        ? shuffleSeeded(questions, seed)
        : questions;
      const picked = pool.slice(0, perSet);
      const ordered = exam.shuffle_questions ? picked : [...picked].sort((a, b) => a.question_no - b.question_no);

      ordered.forEach((q, idx) => {
        const choiceIds = choicesByQuestion.get(q.id) || [];
        const order = exam.shuffle_choices && choiceIds.length > 1
          ? shuffleSeeded(choiceIds, seed + q.id)
          : choiceIds;
        insertSetQuestion.run(setId, q.id, idx + 1, JSON.stringify(order));
      });
      created.push(setId);
    }
    return created;
  });

  const ids = run();
  return db.prepare(`
    SELECT es.*, (SELECT COUNT(*) FROM exam_set_questions q WHERE q.exam_set_id = es.id) AS question_count
    FROM exam_sets es WHERE es.exam_id = ? ORDER BY es.id
  `).all(examId);
}

/**
 * ปรับรายชื่อผู้มีสิทธิ์สอบให้ตรงกับห้องเรียนที่กำหนด
 * - เพิ่มนักเรียนใหม่ที่อยู่ในห้องเรียนที่มีสิทธิ์
 * - ไม่ลบผู้ที่ถูกตั้งค่าไว้แล้ว (รักษาการตัดสิทธิ์รายบุคคล)
 */
export function syncExamCandidates(examId) {
  const exam = getExamOrThrow(examId);
  const students = db.prepare(`
    SELECT u.id FROM users u
    JOIN exam_classrooms ec ON ec.classroom_id = u.classroom_id
    WHERE ec.exam_id = ? AND u.role='student' AND u.status='active'
  `).all(examId);

  const sets = db.prepare('SELECT id FROM exam_sets WHERE exam_id = ? ORDER BY id').all(examId);
  const rooms = db.prepare('SELECT id, capacity FROM exam_rooms WHERE exam_id = ? ORDER BY id').all(examId);

  const insert = db.prepare(`
    INSERT INTO exam_candidates (exam_id, student_id, exam_set_id, exam_room_id, seat_no, eligible)
    VALUES (?,?,?,?,?,1)
    ON CONFLICT(exam_id, student_id) DO NOTHING
  `);

  const run = db.transaction(() => {
    // จำนวนที่นั่งที่ใช้ไปแล้วในแต่ละห้องสอบ
    const roomUsage = new Map(rooms.map((r) => [r.id, db.prepare(
      'SELECT COUNT(*) AS c FROM exam_candidates WHERE exam_room_id = ?'
    ).get(r.id).c]));

    let setIndex = db.prepare('SELECT COUNT(*) AS c FROM exam_candidates WHERE exam_id = ?')
      .get(examId).c;

    let added = 0;
    for (const s of students) {
      const exists = db.prepare('SELECT 1 FROM exam_candidates WHERE exam_id=? AND student_id=?')
        .get(examId, s.id);
      if (exists) continue;

      const setId = sets.length ? sets[setIndex % sets.length].id : null;

      // จัดห้องสอบตามความจุที่เหลือ
      let roomId = null;
      let seatNo = null;
      for (const r of rooms) {
        const used = roomUsage.get(r.id) || 0;
        if (used < r.capacity) {
          roomId = r.id;
          seatNo = used + 1;
          roomUsage.set(r.id, used + 1);
          break;
        }
      }

      insert.run(examId, s.id, setId, roomId, seatNo);
      setIndex++;
      added++;
    }
    return added;
  });

  const added = run();
  return { added, total: db.prepare('SELECT COUNT(*) AS c FROM exam_candidates WHERE exam_id=?').get(examId).c };
}

/** กระจายชุดข้อสอบให้ผู้เข้าสอบใหม่ (ใช้เมื่อสร้างชุดหลังจากมีรายชื่อแล้ว) */
export function redistributeSets(examId) {
  const sets = db.prepare('SELECT id FROM exam_sets WHERE exam_id = ? ORDER BY id').all(examId);
  if (!sets.length) throw new AppError('ยังไม่มีชุดข้อสอบ กรุณาสร้างชุดข้อสอบก่อน', 400);

  // ผู้ที่เริ่มสอบไปแล้วจะไม่ถูกเปลี่ยนชุด
  const candidates = db.prepare(`
    SELECT c.id FROM exam_candidates c
    WHERE c.exam_id = ?
      AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.exam_id = c.exam_id AND a.student_id = c.student_id)
    ORDER BY c.exam_room_id, c.seat_no, c.id
  `).all(examId);

  const stmt = db.prepare('UPDATE exam_candidates SET exam_set_id = ? WHERE id = ?');
  const tx = db.transaction(() => {
    candidates.forEach((c, i) => stmt.run(sets[i % sets.length].id, c.id));
  });
  tx();
  return { updated: candidates.length, sets: sets.length };
}

/** สถานะการเปิด-ปิดสอบ ณ เวลาปัจจุบัน */
export function examWindow(exam, now = new Date()) {
  const start = fromSqlDate(exam.start_time);
  const end = fromSqlDate(exam.end_time);
  const beforeStart = start ? now < start : false;
  const afterEnd = end ? now > end : false;
  return {
    start,
    end,
    // ข้อสอบเปลี่ยนสถานะเป็น running เมื่อมีผู้เริ่มสอบคนแรก จึงต้องถือว่ายังเปิดสอบอยู่
    is_open: ['published', 'running'].includes(exam.status) && !beforeStart && !afterEnd,
    before_start: beforeStart,
    after_end: afterEnd,
    seconds_to_start: start ? Math.max(0, Math.floor((start - now) / 1000)) : null,
    seconds_to_end: end ? Math.max(0, Math.floor((end - now) / 1000)) : null,
  };
}

/** ตรวจว่าเลยเวลาเข้าสอบสายที่อนุญาตหรือยัง */
export function lateJoinClosed(exam, now = new Date()) {
  const start = fromSqlDate(exam.start_time);
  if (!start || !exam.late_join_minutes) return false;
  return now > new Date(start.getTime() + exam.late_join_minutes * 60000);
}

/** ผลสอบเปิดเผยให้นักเรียนเห็นได้หรือยัง ตามนโยบายการประกาศผล */
export function resultsVisible(exam, now = new Date()) {
  if (exam.result_policy === 'never') return false;
  if (exam.result_policy === 'immediate') return true;
  if (exam.result_policy === 'manual') return !!exam.results_published;
  if (exam.result_policy === 'scheduled') {
    if (exam.results_published) return true;
    const at = fromSqlDate(exam.result_publish_at);
    return at ? now >= at : false;
  }
  return false;
}

/** ข้อความอธิบายนโยบายการประกาศผล */
export function resultPolicyLabel(exam) {
  switch (exam.result_policy) {
    case 'immediate': return 'ประกาศผลทันทีหลังส่งข้อสอบ';
    case 'scheduled': return exam.result_publish_at
      ? `ประกาศผลตามกำหนดเวลา (${exam.result_publish_at} UTC)`
      : 'ประกาศผลตามกำหนดเวลา (ยังไม่ระบุเวลา)';
    case 'manual': return exam.results_published ? 'ประกาศผลแล้ว (โดยครู)' : 'รอครูกดประกาศผล';
    case 'never': return 'ไม่ประกาศผลให้นักเรียน';
    default: return '-';
  }
}

/** คำนวณคะแนนของการเข้าสอบหนึ่งครั้ง และบันทึกผล */
export function gradeAttempt(attemptId, { gradedBy = null } = {}) {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id = ?').get(attemptId);
  if (!attempt) throw new AppError('ไม่พบข้อมูลการสอบ', 404);
  const exam = getExamOrThrow(attempt.exam_id);

  const rows = db.prepare(`
    SELECT a.id, a.question_id, a.choice_id, a.answer_text, a.manual_score,
           q.question_type, q.score, q.answer_key
    FROM exam_set_questions esq
    JOIN questions q ON q.id = esq.question_id
    LEFT JOIN answers a ON a.question_id = q.id AND a.attempt_id = ?
    WHERE esq.exam_set_id = ?
    ORDER BY esq.order_no
  `).all(attemptId, attempt.exam_set_id);

  let raw = 0, maxScore = 0, correct = 0, wrong = 0, blank = 0;
  const updateAnswer = db.prepare(
    'UPDATE answers SET is_correct = ?, score_earned = ? WHERE id = ?'
  );

  const run = db.transaction(() => {
    for (const r of rows) {
      maxScore += r.score;
      const objective = ['multiple_choice', 'true_false'].includes(r.question_type);

      if (objective) {
        if (!r.id || r.choice_id === null) { blank++; continue; }
        const choice = db.prepare('SELECT is_correct FROM choices WHERE id = ?').get(r.choice_id);
        const isCorrect = choice?.is_correct ? 1 : 0;
        const earned = isCorrect ? r.score : 0;
        raw += earned;
        isCorrect ? correct++ : wrong++;
        updateAnswer.run(isCorrect, earned, r.id);
      } else if (r.question_type === 'short_answer') {
        // ตรวจอัตโนมัติแบบเทียบข้อความ (ตัดช่องว่าง/ตัวพิมพ์)
        if (!r.id || !String(r.answer_text || '').trim()) { blank++; continue; }
        if (r.manual_score !== null) {
          raw += r.manual_score;
          r.manual_score > 0 ? correct++ : wrong++;
          updateAnswer.run(r.manual_score > 0 ? 1 : 0, r.manual_score, r.id);
          continue;
        }
        const keys = String(r.answer_key || '').split('|').map((k) => k.trim().toLowerCase()).filter(Boolean);
        const given = String(r.answer_text).trim().toLowerCase();
        const isCorrect = keys.length ? keys.includes(given) : null;
        if (isCorrect === null) { blank++; continue; }  // ไม่มีเฉลย รอครูตรวจ
        const earned = isCorrect ? r.score : 0;
        raw += earned;
        isCorrect ? correct++ : wrong++;
        updateAnswer.run(isCorrect ? 1 : 0, earned, r.id);
      } else {
        // อัตนัย/จับคู่ : ใช้คะแนนที่ครูให้
        if (!r.id) { blank++; continue; }
        if (r.manual_score !== null) {
          raw += r.manual_score;
          updateAnswer.run(null, r.manual_score, r.id);
        } else {
          blank++;
        }
      }
    }

    // ปรับเป็นคะแนนเต็มที่ประกาศไว้ของข้อสอบ
    const scaled = maxScore > 0 ? (raw / maxScore) * exam.total_score : 0;
    const percent = maxScore > 0 ? (raw / maxScore) * 100 : 0;
    const grade = toThaiGrade(percent);
    const passed = scaled >= exam.passing_score ? 1 : 0;

    db.prepare(`
      UPDATE attempts SET raw_score=?, max_score=?, percent=?, grade=?, passed=?,
                          correct_count=?, wrong_count=?, blank_count=?,
                          graded_at=datetime('now'), graded_by=?
      WHERE id=?
    `).run(
      Number(scaled.toFixed(2)), exam.total_score, Number(percent.toFixed(2)),
      grade, passed, correct, wrong, blank, gradedBy, attemptId
    );

    return { raw_score: Number(scaled.toFixed(2)), percent: Number(percent.toFixed(2)),
             grade, passed: !!passed, correct, wrong, blank, max_score: exam.total_score };
  });

  return run();
}

/** ตรวจให้คะแนนใหม่ทั้งฉบับ (ใช้เมื่อแก้เฉลย) */
export function regradeExam(examId, gradedBy = null) {
  const attempts = db.prepare(
    "SELECT id FROM attempts WHERE exam_id = ? AND status IN ('submitted','auto_submitted','terminated')"
  ).all(examId);
  for (const a of attempts) gradeAttempt(a.id, { gradedBy });
  return { regraded: attempts.length };
}

/** ปล่อยผลสอบให้นักเรียนเห็น */
export function releaseResults(examId) {
  const info = db.prepare(`
    UPDATE attempts SET released = 1
    WHERE exam_id = ? AND status IN ('submitted','auto_submitted','terminated')
  `).run(examId);
  db.prepare("UPDATE exams SET results_published = 1, updated_at = datetime('now') WHERE id = ?")
    .run(examId);
  return { released: info.changes };
}

/** ตรวจสอบและประกาศผลอัตโนมัติสำหรับข้อสอบที่ถึงกำหนดเวลาแล้ว */
export function publishScheduledResults(now = new Date()) {
  const due = db.prepare(`
    SELECT id FROM exams
    WHERE result_policy = 'scheduled' AND results_published = 0
      AND result_publish_at IS NOT NULL AND result_publish_at <= ?
  `).all(toSqlDate(now));
  for (const e of due) releaseResults(e.id);
  return due.length;
}
