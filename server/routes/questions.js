import express from 'express';
import { db, audit } from '../db/database.js';
import { authenticate, requireStaff, canManageExam } from '../middleware/auth.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import { clientIp, toInt, toNum, parseCSV, toCSV } from '../utils/helpers.js';
import { getExamOrThrow } from '../services/examService.js';
import { BLOOM_LEVELS } from '../utils/thai.js';

const router = express.Router({ mergeParams: true });
router.use(authenticate, requireStaff);

const DEFAULT_LABELS = ['ก', 'ข', 'ค', 'ง', 'จ', 'ฉ'];

function loadExamForManage(req) {
  const exam = getExamOrThrow(toInt(req.params.examId));
  if (!canManageExam(req.user, exam)) {
    throw new AppError('คุณไม่มีสิทธิ์จัดการคลังข้อสอบฉบับนี้', 403);
  }
  return exam;
}

/** ห้ามแก้ไขคลังข้อสอบหลังมีผู้เข้าสอบแล้ว */
function assertNotStarted(examId, action = 'แก้ไขข้อสอบ') {
  const count = db.prepare('SELECT COUNT(*) AS c FROM attempts WHERE exam_id=?').get(examId).c;
  if (count > 0) {
    throw new AppError(`มีนักเรียนเข้าสอบแล้ว ${count} คน จึงไม่สามารถ${action}ได้`, 400);
  }
}

function attachChoices(questions) {
  const stmt = db.prepare('SELECT * FROM choices WHERE question_id=? ORDER BY order_no, id');
  return questions.map((q) => ({ ...q, choices: stmt.all(q.id) }));
}

/** รายการข้อสอบในคลัง */
router.get('/', asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.examId));
  if (!canManageExam(req.user, exam)) throw new AppError('ไม่มีสิทธิ์เข้าถึงคลังข้อสอบ', 403);
  const status = req.query.status;
  const rows = db.prepare(`
    SELECT * FROM questions WHERE exam_id=? ${status ? 'AND status=?' : ''}
    ORDER BY question_no, id
  `).all(...(status ? [exam.id, status] : [exam.id]));

  const summary = db.prepare(`
    SELECT COUNT(*) AS total,
           SUM(CASE WHEN status='active' THEN 1 ELSE 0 END) AS active,
           SUM(CASE WHEN status='retired' THEN 1 ELSE 0 END) AS retired,
           COALESCE(SUM(CASE WHEN status='active' THEN score ELSE 0 END),0) AS total_score
    FROM questions WHERE exam_id=?
  `).get(exam.id);

  res.json({
    exam: { id: exam.id, title: exam.title, questions_per_set: exam.questions_per_set },
    questions: attachChoices(rows),
    summary,
    bloom_levels: BLOOM_LEVELS,
  });
}));

function validateQuestion(b) {
  const errors = [];
  if (!String(b.question_text || '').trim()) errors.push('กรุณากรอกโจทย์');
  const type = b.question_type || 'multiple_choice';
  if (['multiple_choice', 'true_false'].includes(type)) {
    const choices = Array.isArray(b.choices) ? b.choices : [];
    const filled = choices.filter((c) => String(c.choice_text || '').trim());
    if (filled.length < 2) errors.push('ต้องมีตัวเลือกอย่างน้อย 2 ตัวเลือก');
    if (!filled.some((c) => c.is_correct)) errors.push('กรุณาระบุคำตอบที่ถูกต้อง');
    if (filled.filter((c) => c.is_correct).length > 1) errors.push('เลือกคำตอบที่ถูกต้องได้เพียงข้อเดียว');
  }
  if (type === 'short_answer' && !String(b.answer_key || '').trim()) {
    errors.push('กรุณาระบุเฉลย (คั่นหลายคำตอบด้วยเครื่องหมาย |)');
  }
  if (errors.length) throw new AppError(errors.join(' / '), 400);
}

function saveChoices(questionId, choices, type) {
  db.prepare('DELETE FROM choices WHERE question_id=?').run(questionId);
  if (!['multiple_choice', 'true_false'].includes(type)) return;
  const stmt = db.prepare(
    'INSERT INTO choices (question_id, label, choice_text, image_url, is_correct, order_no) VALUES (?,?,?,?,?,?)'
  );
  (choices || [])
    .filter((c) => String(c.choice_text || '').trim())
    .forEach((c, i) => stmt.run(
      questionId, c.label || DEFAULT_LABELS[i] || String(i + 1),
      String(c.choice_text).trim(), c.image_url || null, c.is_correct ? 1 : 0, i + 1
    ));
}

/** เพิ่มข้อสอบ */
router.post('/', asyncHandler(async (req, res) => {
  const exam = loadExamForManage(req);
  assertNotStarted(exam.id, 'เพิ่มข้อสอบ');
  const b = req.body || {};
  validateQuestion(b);

  const type = b.question_type || 'multiple_choice';
  const nextNo = db.prepare('SELECT COALESCE(MAX(question_no),0)+1 AS n FROM questions WHERE exam_id=?')
    .get(exam.id).n;

  const id = db.transaction(() => {
    const info = db.prepare(`
      INSERT INTO questions (exam_id, question_no, question_type, question_text, image_url, score,
                             indicator, bloom_level, difficulty_tag, explanation, answer_key,
                             status, created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      exam.id, toInt(b.question_no, nextNo), type, String(b.question_text).trim(),
      b.image_url || null, toNum(b.score, 1), b.indicator || null, b.bloom_level || null,
      b.difficulty_tag || null, b.explanation || null, b.answer_key || null,
      b.status || 'active', req.user.id
    );
    const qid = info.lastInsertRowid;
    saveChoices(qid, b.choices, type);
    return qid;
  })();

  audit(req.user.id, 'create_question', 'question', id, { exam_id: exam.id }, clientIp(req));
  const q = db.prepare('SELECT * FROM questions WHERE id=?').get(id);
  res.status(201).json({ question: attachChoices([q])[0], message: 'เพิ่มข้อสอบเรียบร้อย' });
}));

/** แก้ไขข้อสอบ */
router.put('/:qid', asyncHandler(async (req, res) => {
  const exam = loadExamForManage(req);
  const qid = toInt(req.params.qid);
  const existing = db.prepare('SELECT * FROM questions WHERE id=? AND exam_id=?').get(qid, exam.id);
  if (!existing) throw new AppError('ไม่พบข้อสอบ', 404);
  const b = { ...existing, ...req.body };

  // แก้เนื้อหาได้ก็ต่อเมื่อยังไม่มีผู้สอบ ยกเว้นการเปลี่ยนสถานะ/คำอธิบายเฉลย
  const started = db.prepare('SELECT COUNT(*) AS c FROM attempts WHERE exam_id=?').get(exam.id).c > 0;
  const contentChanged = req.body.question_text !== undefined || req.body.choices !== undefined ||
                         req.body.score !== undefined || req.body.question_type !== undefined;
  if (started && contentChanged) {
    throw new AppError('มีนักเรียนเข้าสอบแล้ว แก้ไขได้เฉพาะคำอธิบายเฉลยและสถานะข้อสอบ', 400);
  }
  if (contentChanged) validateQuestion(b);

  const type = b.question_type || existing.question_type;
  db.transaction(() => {
    db.prepare(`
      UPDATE questions SET question_no=?, question_type=?, question_text=?, image_url=?, score=?,
                           indicator=?, bloom_level=?, difficulty_tag=?, explanation=?, answer_key=?,
                           status=?, retire_reason=?, updated_at=datetime('now')
      WHERE id=?
    `).run(
      toInt(b.question_no, existing.question_no), type, String(b.question_text).trim(),
      b.image_url || null, toNum(b.score, existing.score), b.indicator || null,
      b.bloom_level || null, b.difficulty_tag || null, b.explanation || null,
      b.answer_key || null, b.status || existing.status, b.retire_reason || null, qid
    );
    if (req.body.choices !== undefined) saveChoices(qid, b.choices, type);
  })();

  audit(req.user.id, 'update_question', 'question', qid, null, clientIp(req));
  const q = db.prepare('SELECT * FROM questions WHERE id=?').get(qid);
  res.json({ question: attachChoices([q])[0], message: 'บันทึกข้อสอบเรียบร้อย' });
}));

/** ตัดข้อสอบออกจากการใช้งาน (retire) — ใช้หลังวิเคราะห์พบว่าเป็นข้อที่ควรตัดทิ้ง */
router.post('/:qid/retire', asyncHandler(async (req, res) => {
  const exam = loadExamForManage(req);
  const qid = toInt(req.params.qid);
  const q = db.prepare('SELECT * FROM questions WHERE id=? AND exam_id=?').get(qid, exam.id);
  if (!q) throw new AppError('ไม่พบข้อสอบ', 404);
  const retire = req.body?.retire !== false;
  db.prepare("UPDATE questions SET status=?, retire_reason=?, updated_at=datetime('now') WHERE id=?")
    .run(retire ? 'retired' : 'active', retire ? (req.body?.reason || 'คัดออกจากผลการวิเคราะห์ข้อสอบ') : null, qid);
  audit(req.user.id, retire ? 'retire_question' : 'restore_question', 'question', qid,
    { reason: req.body?.reason }, clientIp(req));
  res.json({ message: retire ? 'ตัดข้อสอบออกจากการใช้งานแล้ว' : 'นำข้อสอบกลับมาใช้งานแล้ว' });
}));

router.delete('/:qid', asyncHandler(async (req, res) => {
  const exam = loadExamForManage(req);
  assertNotStarted(exam.id, 'ลบข้อสอบ');
  const qid = toInt(req.params.qid);
  db.prepare('DELETE FROM questions WHERE id=? AND exam_id=?').run(qid, exam.id);
  audit(req.user.id, 'delete_question', 'question', qid, null, clientIp(req));
  res.json({ message: 'ลบข้อสอบเรียบร้อย' });
}));

/** จัดเรียงลำดับข้อใหม่ */
router.post('/reorder', asyncHandler(async (req, res) => {
  const exam = loadExamForManage(req);
  const ids = Array.isArray(req.body?.question_ids) ? req.body.question_ids.map(toInt) : [];
  const stmt = db.prepare('UPDATE questions SET question_no=? WHERE id=? AND exam_id=?');
  db.transaction(() => ids.forEach((qid, i) => stmt.run(i + 1, qid, exam.id)))();
  res.json({ message: 'จัดเรียงลำดับข้อสอบเรียบร้อย' });
}));

/**
 * นำเข้าข้อสอบจาก CSV
 * คอลัมน์: โจทย์, ตัวเลือก1..5 (หรือ ก-จ), เฉลย, คะแนน, ตัวชี้วัด, ระดับพฤติกรรม, คำอธิบาย
 */
router.post('/import', asyncHandler(async (req, res) => {
  const exam = loadExamForManage(req);
  assertNotStarted(exam.id, 'นำเข้าข้อสอบ');
  const csv = req.body?.csv;
  if (!csv) throw new AppError('กรุณาแนบข้อมูล CSV', 400);
  const rows = parseCSV(String(csv));
  if (!rows.length) throw new AppError('ไม่พบข้อมูลในไฟล์', 400);

  const pick = (row, ...keys) => {
    for (const k of keys) {
      if (row[k] !== undefined && String(row[k]).trim() !== '') return String(row[k]).trim();
    }
    return '';
  };

  const insertQ = db.prepare(`
    INSERT INTO questions (exam_id, question_no, question_type, question_text, score,
                           indicator, bloom_level, difficulty_tag, explanation, answer_key,
                           status, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?, 'active', ?)
  `);
  const insertC = db.prepare(
    'INSERT INTO choices (question_id, label, choice_text, is_correct, order_no) VALUES (?,?,?,?,?)'
  );

  let nextNo = db.prepare('SELECT COALESCE(MAX(question_no),0) AS n FROM questions WHERE exam_id=?')
    .get(exam.id).n;
  const result = { created: 0, skipped: 0, errors: [] };

  const run = db.transaction(() => {
    for (const [i, row] of rows.entries()) {
      const lineNo = i + 2;
      const text = pick(row, 'question', 'question_text', 'โจทย์', 'คำถาม');
      if (!text) { result.skipped++; result.errors.push(`บรรทัดที่ ${lineNo}: ไม่มีโจทย์`); continue; }

      const choiceTexts = [];
      for (let c = 0; c < 5; c++) {
        const val = pick(row, `choice${c + 1}`, `ตัวเลือก${c + 1}`, DEFAULT_LABELS[c], `option${c + 1}`);
        if (val) choiceTexts.push(val);
      }
      const answerRaw = pick(row, 'answer', 'เฉลย', 'คำตอบ', 'answer_key');
      const type = pick(row, 'type', 'ประเภท') ||
                   (choiceTexts.length >= 2 ? 'multiple_choice' : 'short_answer');

      if (type === 'multiple_choice' && choiceTexts.length < 2) {
        result.skipped++;
        result.errors.push(`บรรทัดที่ ${lineNo}: ตัวเลือกไม่ครบ`);
        continue;
      }

      // เฉลยรับได้ทั้งตัวอักษร ก-จ, 1-5 หรือข้อความตรงกับตัวเลือก
      let correctIndex = -1;
      if (type === 'multiple_choice') {
        const letterIdx = DEFAULT_LABELS.indexOf(answerRaw);
        const numIdx = Number.parseInt(answerRaw, 10) - 1;
        if (letterIdx >= 0) correctIndex = letterIdx;
        else if (Number.isFinite(numIdx) && numIdx >= 0) correctIndex = numIdx;
        else correctIndex = choiceTexts.findIndex((t) => t === answerRaw);
        if (correctIndex < 0 || correctIndex >= choiceTexts.length) {
          result.skipped++;
          result.errors.push(`บรรทัดที่ ${lineNo}: ระบุเฉลย "${answerRaw}" ไม่ถูกต้อง`);
          continue;
        }
      }

      nextNo++;
      const qid = insertQ.run(
        exam.id, nextNo, type, text, Number(pick(row, 'score', 'คะแนน') || 1),
        pick(row, 'indicator', 'ตัวชี้วัด') || null,
        pick(row, 'bloom', 'bloom_level', 'ระดับพฤติกรรม') || null,
        pick(row, 'difficulty', 'ระดับความยาก') || null,
        pick(row, 'explanation', 'คำอธิบาย') || null,
        type !== 'multiple_choice' ? answerRaw || null : null,
        req.user.id
      ).lastInsertRowid;

      choiceTexts.forEach((t, idx) =>
        insertC.run(qid, DEFAULT_LABELS[idx], t, idx === correctIndex ? 1 : 0, idx + 1));
      result.created++;
    }
  });
  run();

  audit(req.user.id, 'import_questions', 'exam', exam.id, result, clientIp(req));
  res.json({ ...result, message: `นำเข้าข้อสอบสำเร็จ ${result.created} ข้อ` });
}));

/** ส่งออกคลังข้อสอบเป็น CSV */
router.get('/export', asyncHandler(async (req, res) => {
  const exam = loadExamForManage(req);
  const questions = attachChoices(
    db.prepare('SELECT * FROM questions WHERE exam_id=? ORDER BY question_no').all(exam.id)
  );
  const rows = questions.map((q) => {
    const row = {
      'ข้อที่': q.question_no,
      'ประเภท': q.question_type,
      'โจทย์': q.question_text,
    };
    DEFAULT_LABELS.slice(0, 5).forEach((label, i) => {
      row[`ตัวเลือก${i + 1}`] = q.choices[i]?.choice_text || '';
    });
    const correct = q.choices.findIndex((c) => c.is_correct);
    row['เฉลย'] = q.question_type === 'multiple_choice'
      ? (correct >= 0 ? DEFAULT_LABELS[correct] : '') : (q.answer_key || '');
    row['คะแนน'] = q.score;
    row['ตัวชี้วัด'] = q.indicator || '';
    row['ระดับพฤติกรรม'] = q.bloom_level || '';
    row['คำอธิบาย'] = q.explanation || '';
    row['สถานะ'] = q.status === 'retired' ? 'ตัดทิ้ง' : 'ใช้งาน';
    return row;
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="questions-exam-${exam.id}.csv"`);
  res.send(toCSV(rows));
}));

/** คัดลอกข้อสอบจากฉบับอื่น (ใช้คลังข้อสอบร่วมกัน) */
router.post('/copy-from', asyncHandler(async (req, res) => {
  const exam = loadExamForManage(req);
  assertNotStarted(exam.id, 'คัดลอกข้อสอบ');
  const sourceExamId = toInt(req.body?.source_exam_id);
  const sourceExam = getExamOrThrow(sourceExamId);
  if (!canManageExam(req.user, sourceExam)) {
    throw new AppError('คุณไม่มีสิทธิ์เข้าถึงคลังข้อสอบต้นทาง', 403);
  }
  const ids = Array.isArray(req.body?.question_ids) ? req.body.question_ids.map(toInt) : null;

  const questions = ids?.length
    ? db.prepare(`SELECT * FROM questions WHERE exam_id=? AND id IN (${ids.map(() => '?').join(',')})`)
        .all(sourceExamId, ...ids)
    : db.prepare("SELECT * FROM questions WHERE exam_id=? AND status='active'").all(sourceExamId);

  let nextNo = db.prepare('SELECT COALESCE(MAX(question_no),0) AS n FROM questions WHERE exam_id=?')
    .get(exam.id).n;

  const insertQ = db.prepare(`
    INSERT INTO questions (exam_id, question_no, question_type, question_text, image_url, score,
                           indicator, bloom_level, difficulty_tag, explanation, answer_key, status, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?, 'active', ?)
  `);
  const insertC = db.prepare(
    'INSERT INTO choices (question_id, label, choice_text, image_url, is_correct, order_no) VALUES (?,?,?,?,?,?)'
  );

  const count = db.transaction(() => {
    let n = 0;
    for (const q of questions) {
      nextNo++;
      const qid = insertQ.run(exam.id, nextNo, q.question_type, q.question_text, q.image_url,
        q.score, q.indicator, q.bloom_level, q.difficulty_tag, q.explanation, q.answer_key,
        req.user.id).lastInsertRowid;
      for (const c of db.prepare('SELECT * FROM choices WHERE question_id=? ORDER BY order_no').all(q.id)) {
        insertC.run(qid, c.label, c.choice_text, c.image_url, c.is_correct, c.order_no);
      }
      n++;
    }
    return n;
  })();

  audit(req.user.id, 'copy_questions', 'exam', exam.id, { from: sourceExamId, count }, clientIp(req));
  res.json({ message: `คัดลอกข้อสอบ ${count} ข้อเรียบร้อย`, count });
}));

export default router;
