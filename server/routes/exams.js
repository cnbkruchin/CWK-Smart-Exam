import express from 'express';
import { db, audit, getSetting, notifyMany } from '../db/database.js';
import {
  authenticate, requireStaff, canManageExam, canProctorExam, isSubjectTeacher,
} from '../middleware/auth.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import { clientIp, toInt, toNum, bool, toSqlDate, toCSV } from '../utils/helpers.js';
import {
  getExamOrThrow, generateExamSets, syncExamCandidates, redistributeSets,
  examWindow, resultsVisible, resultPolicyLabel, releaseResults, regradeExam,
} from '../services/examService.js';

const router = express.Router();
router.use(authenticate);

/** ตรวจสอบสิทธิ์จัดการข้อสอบ */
function assertManage(req, exam) {
  if (!canManageExam(req.user, exam)) {
    throw new AppError('คุณไม่มีสิทธิ์จัดการข้อสอบฉบับนี้', 403);
  }
}

/* --------------------------------- รายการข้อสอบ -------------------------------- */

router.get('/', asyncHandler(async (req, res) => {
  const { subject_id: subjectId, status, exam_type: examType, q } = req.query;
  const where = [];
  const params = [];
  if (subjectId) { where.push('e.subject_id = ?'); params.push(subjectId); }
  if (status) { where.push('e.status = ?'); params.push(status); }
  if (examType) { where.push('e.exam_type = ?'); params.push(examType); }
  if (q) { where.push('(e.title LIKE ? OR s.name LIKE ? OR s.code LIKE ?)');
           params.push(`%${q}%`, `%${q}%`, `%${q}%`); }

  if (req.user.role === 'teacher') {
    where.push(`(e.created_by = ?
      OR EXISTS (SELECT 1 FROM subject_teachers st WHERE st.subject_id=e.subject_id AND st.teacher_id=?)
      OR EXISTS (SELECT 1 FROM exam_rooms r JOIN exam_room_proctors p ON p.exam_room_id=r.id
                  WHERE r.exam_id=e.id AND p.teacher_id=?))`);
    params.push(req.user.id, req.user.id, req.user.id);
  } else if (req.user.role === 'student') {
    where.push(`e.status IN ('published','closed')
      AND EXISTS (SELECT 1 FROM exam_candidates c WHERE c.exam_id=e.id AND c.student_id=?)`);
    params.push(req.user.id);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = db.prepare(`
    SELECT e.*, s.code AS subject_code, s.name AS subject_name, s.grade_level,
      (SELECT COUNT(*) FROM questions q2 WHERE q2.exam_id=e.id AND q2.status='active') AS question_count,
      (SELECT COUNT(*) FROM exam_sets es WHERE es.exam_id=e.id) AS set_count,
      (SELECT COUNT(*) FROM exam_candidates c WHERE c.exam_id=e.id AND c.eligible=1) AS candidate_count,
      (SELECT COUNT(*) FROM attempts a WHERE a.exam_id=e.id AND a.status='in_progress') AS active_count,
      (SELECT COUNT(*) FROM attempts a WHERE a.exam_id=e.id
        AND a.status IN ('submitted','auto_submitted','terminated')) AS submitted_count
    FROM exams e JOIN subjects s ON s.id = e.subject_id
    ${whereSql}
    ORDER BY COALESCE(e.start_time, e.created_at) DESC, e.id DESC
  `).all(...params);

  res.json({
    exams: rows.map((e) => ({
      ...e,
      window: examWindow(e),
      result_policy_label: resultPolicyLabel(e),
    })),
  });
}));

/** รายละเอียดข้อสอบ */
router.get('/:id', asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  const isStudent = req.user.role === 'student';

  if (isStudent) {
    const cand = db.prepare('SELECT * FROM exam_candidates WHERE exam_id=? AND student_id=?')
      .get(exam.id, req.user.id);
    if (!cand) throw new AppError('คุณไม่อยู่ในรายชื่อผู้เข้าสอบของข้อสอบฉบับนี้', 403);
    return res.json({
      exam: {
        id: exam.id, title: exam.title, description: exam.description,
        subject_code: exam.subject_code, subject_name: exam.subject_name,
        exam_type: exam.exam_type, duration_minutes: exam.duration_minutes,
        questions_per_set: exam.questions_per_set, total_score: exam.total_score,
        passing_score: exam.passing_score, start_time: exam.start_time, end_time: exam.end_time,
        late_join_minutes: exam.late_join_minutes, status: exam.status,
        allow_backward: exam.allow_backward, allow_calculator: exam.allow_calculator,
        require_fullscreen: exam.require_fullscreen, watermark: exam.watermark,
      },
      candidate: cand,
      window: examWindow(exam),
      results_visible: resultsVisible(exam),
      result_policy_label: resultPolicyLabel(exam),
    });
  }

  if (!canProctorExam(req.user, exam)) {
    throw new AppError('คุณไม่มีสิทธิ์เข้าถึงข้อสอบฉบับนี้', 403);
  }

  const sets = db.prepare(`
    SELECT es.*, (SELECT COUNT(*) FROM exam_set_questions q WHERE q.exam_set_id=es.id) AS question_count,
           (SELECT COUNT(*) FROM exam_candidates c WHERE c.exam_set_id=es.id) AS candidate_count
    FROM exam_sets es WHERE es.exam_id=? ORDER BY es.id
  `).all(exam.id);

  const classrooms = db.prepare(`
    SELECT c.id, c.name, c.grade_level,
      (SELECT COUNT(*) FROM users u WHERE u.classroom_id=c.id AND u.role='student' AND u.status='active') AS student_count
    FROM exam_classrooms ec JOIN classrooms c ON c.id=ec.classroom_id
    WHERE ec.exam_id=? ORDER BY c.grade_level, c.name
  `).all(exam.id);

  const rooms = db.prepare(`
    SELECT r.*,
      (SELECT COUNT(*) FROM exam_room_proctors p WHERE p.exam_room_id=r.id) AS proctor_count,
      (SELECT COUNT(*) FROM exam_candidates c WHERE c.exam_room_id=r.id) AS assigned_count
    FROM exam_rooms r WHERE r.exam_id=? ORDER BY r.id
  `).all(exam.id);

  for (const room of rooms) {
    room.proctors = db.prepare(`
      SELECT p.id, p.role, u.id AS teacher_id, u.prefix, u.first_name, u.last_name, u.teacher_code
      FROM exam_room_proctors p JOIN users u ON u.id=p.teacher_id
      WHERE p.exam_room_id=? ORDER BY p.role DESC, u.first_name
    `).all(room.id);
    room.proctor_shortage = Math.max(0, room.required_proctors - room.proctor_count);
  }

  const stats = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM questions WHERE exam_id=? AND status='active') AS question_count,
      (SELECT COUNT(*) FROM questions WHERE exam_id=? AND status='retired') AS retired_count,
      (SELECT COALESCE(SUM(score),0) FROM questions WHERE exam_id=? AND status='active') AS bank_score,
      (SELECT COUNT(*) FROM exam_candidates WHERE exam_id=?) AS candidate_total,
      (SELECT COUNT(*) FROM exam_candidates WHERE exam_id=? AND eligible=0) AS ineligible_count,
      (SELECT COUNT(*) FROM attempts WHERE exam_id=? AND status='in_progress') AS in_progress,
      (SELECT COUNT(*) FROM attempts WHERE exam_id=? AND status IN ('submitted','auto_submitted')) AS submitted,
      (SELECT COUNT(*) FROM attempts WHERE exam_id=? AND is_flagged=1) AS flagged
  `).get(exam.id, exam.id, exam.id, exam.id, exam.id, exam.id, exam.id, exam.id);

  res.json({
    exam, sets, classrooms, rooms, stats,
    window: examWindow(exam),
    results_visible: resultsVisible(exam),
    result_policy_label: resultPolicyLabel(exam),
    can_manage: canManageExam(req.user, exam),
  });
}));

/* --------------------------------- สร้าง/แก้ไข -------------------------------- */

const ANTI_CHEAT_FIELDS = [
  'require_fullscreen', 'block_copy_paste', 'block_right_click', 'block_devtools',
  'detect_tab_switch', 'single_session', 'watermark', 'webcam_monitor',
  'allow_calculator', 'allow_backward', 'auto_submit',
];

router.post('/', requireStaff, asyncHandler(async (req, res) => {
  const b = req.body || {};
  const subjectId = toInt(b.subject_id);
  const subject = db.prepare('SELECT * FROM subjects WHERE id = ?').get(subjectId);
  if (!subject) throw new AppError('ไม่พบรายวิชาที่เลือก', 400);
  if (req.user.role === 'teacher' && !isSubjectTeacher(req.user.id, subjectId)) {
    throw new AppError('คุณไม่ได้เป็นครูผู้สอนรายวิชานี้', 403);
  }
  if (!String(b.title || '').trim()) throw new AppError('กรุณากรอกชื่อข้อสอบ', 400);

  const totalSets = toInt(b.total_sets, 1);
  const perSet = toInt(b.questions_per_set, subject.default_question_count);
  if (totalSets < 1 || totalSets > 26) throw new AppError('จำนวนชุดข้อสอบต้องอยู่ระหว่าง 1 - 26 ชุด', 400);
  if (perSet < 1 || perSet > 500) throw new AppError('จำนวนข้อต่อชุดต้องอยู่ระหว่าง 1 - 500 ข้อ', 400);

  const startTime = toSqlDate(b.start_time);
  const endTime = toSqlDate(b.end_time);
  if (startTime && endTime && endTime <= startTime) {
    throw new AppError('เวลาปิดสอบต้องอยู่หลังเวลาเปิดสอบ', 400);
  }
  if (b.result_policy === 'scheduled' && !b.result_publish_at) {
    throw new AppError('กรุณาระบุเวลาประกาศผลสอบ', 400);
  }

  const info = db.prepare(`
    INSERT INTO exams (
      subject_id, title, description, exam_type, total_sets, questions_per_set,
      total_score, passing_score, duration_minutes, start_time, end_time,
      late_join_minutes, max_attempts, result_policy, result_publish_at,
      show_score, show_answer_key, show_rank, shuffle_questions, shuffle_choices,
      require_fullscreen, block_copy_paste, block_right_click, block_devtools,
      detect_tab_switch, tab_switch_limit, violation_limit, on_limit_action,
      single_session, watermark, webcam_monitor, webcam_interval,
      allow_calculator, allow_backward, ip_allowlist, auto_submit, status, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    subjectId, String(b.title).trim(), b.description || null, b.exam_type || 'midterm',
    totalSets, perSet, toNum(b.total_score, 100), toNum(b.passing_score, 50),
    toInt(b.duration_minutes, subject.default_duration), startTime, endTime,
    toInt(b.late_join_minutes, 15), toInt(b.max_attempts, 1),
    b.result_policy || 'immediate', toSqlDate(b.result_publish_at),
    bool(b.show_score, 1), bool(b.show_answer_key, 0), bool(b.show_rank, 0),
    bool(b.shuffle_questions, 1), bool(b.shuffle_choices, 1),
    bool(b.require_fullscreen, Number(getSetting('default_require_fullscreen', '1'))),
    bool(b.block_copy_paste, 1), bool(b.block_right_click, 1), bool(b.block_devtools, 1),
    bool(b.detect_tab_switch, Number(getSetting('default_detect_tab_switch', '1'))),
    toInt(b.tab_switch_limit, Number(getSetting('default_tab_switch_limit', '3'))),
    toInt(b.violation_limit, Number(getSetting('default_violation_limit', '10'))),
    b.on_limit_action || getSetting('default_on_limit_action', 'lock'),
    bool(b.single_session, 1), bool(b.watermark, 1), bool(b.webcam_monitor, 0),
    toInt(b.webcam_interval, 60), bool(b.allow_calculator, 0), bool(b.allow_backward, 1),
    b.ip_allowlist || null, bool(b.auto_submit, 1), 'draft', req.user.id
  );

  const examId = info.lastInsertRowid;

  // ห้องเรียนที่มีสิทธิ์สอบ (ถ้าไม่ระบุ ใช้ห้องเรียนที่ลงทะเบียนรายวิชานี้)
  let classroomIds = Array.isArray(b.classroom_ids) ? b.classroom_ids.map(toInt).filter(Boolean) : [];
  if (!classroomIds.length) {
    classroomIds = db.prepare('SELECT classroom_id FROM subject_classrooms WHERE subject_id=?')
      .all(subjectId).map((r) => r.classroom_id);
  }
  const stmt = db.prepare('INSERT OR IGNORE INTO exam_classrooms (exam_id, classroom_id) VALUES (?,?)');
  db.transaction(() => classroomIds.forEach((cid) => stmt.run(examId, cid)))();

  audit(req.user.id, 'create_exam', 'exam', examId, { title: b.title }, clientIp(req));
  res.status(201).json({ exam: getExamOrThrow(examId), message: 'สร้างข้อสอบเรียบร้อย' });
}));

router.put('/:id', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);
  const b = req.body || {};

  const hasAttempts = db.prepare('SELECT COUNT(*) AS c FROM attempts WHERE exam_id=?').get(exam.id).c;
  if (hasAttempts && (b.total_sets !== undefined && toInt(b.total_sets) !== exam.total_sets ||
                      b.questions_per_set !== undefined && toInt(b.questions_per_set) !== exam.questions_per_set)) {
    throw new AppError('มีผู้เข้าสอบแล้ว ไม่สามารถเปลี่ยนจำนวนชุดหรือจำนวนข้อได้', 400);
  }

  const startTime = b.start_time !== undefined ? toSqlDate(b.start_time) : exam.start_time;
  const endTime = b.end_time !== undefined ? toSqlDate(b.end_time) : exam.end_time;
  if (startTime && endTime && endTime <= startTime) {
    throw new AppError('เวลาปิดสอบต้องอยู่หลังเวลาเปิดสอบ', 400);
  }

  const pick = (key, fallback) => (b[key] !== undefined ? b[key] : fallback);
  const antiCheat = {};
  for (const f of ANTI_CHEAT_FIELDS) antiCheat[f] = bool(pick(f, exam[f]), exam[f]);

  db.prepare(`
    UPDATE exams SET title=?, description=?, exam_type=?, total_sets=?, questions_per_set=?,
      total_score=?, passing_score=?, duration_minutes=?, start_time=?, end_time=?,
      late_join_minutes=?, max_attempts=?, result_policy=?, result_publish_at=?,
      show_score=?, show_answer_key=?, show_rank=?, shuffle_questions=?, shuffle_choices=?,
      require_fullscreen=?, block_copy_paste=?, block_right_click=?, block_devtools=?,
      detect_tab_switch=?, tab_switch_limit=?, violation_limit=?, on_limit_action=?,
      single_session=?, watermark=?, webcam_monitor=?, webcam_interval=?,
      allow_calculator=?, allow_backward=?, ip_allowlist=?, auto_submit=?,
      updated_at=datetime('now')
    WHERE id=?
  `).run(
    pick('title', exam.title), pick('description', exam.description),
    pick('exam_type', exam.exam_type), toInt(pick('total_sets', exam.total_sets)),
    toInt(pick('questions_per_set', exam.questions_per_set)),
    toNum(pick('total_score', exam.total_score)), toNum(pick('passing_score', exam.passing_score)),
    toInt(pick('duration_minutes', exam.duration_minutes)), startTime, endTime,
    toInt(pick('late_join_minutes', exam.late_join_minutes)),
    toInt(pick('max_attempts', exam.max_attempts)),
    pick('result_policy', exam.result_policy),
    b.result_publish_at !== undefined ? toSqlDate(b.result_publish_at) : exam.result_publish_at,
    bool(pick('show_score', exam.show_score), exam.show_score),
    bool(pick('show_answer_key', exam.show_answer_key), exam.show_answer_key),
    bool(pick('show_rank', exam.show_rank), exam.show_rank),
    bool(pick('shuffle_questions', exam.shuffle_questions), exam.shuffle_questions),
    bool(pick('shuffle_choices', exam.shuffle_choices), exam.shuffle_choices),
    antiCheat.require_fullscreen, antiCheat.block_copy_paste, antiCheat.block_right_click,
    antiCheat.block_devtools, antiCheat.detect_tab_switch,
    toInt(pick('tab_switch_limit', exam.tab_switch_limit)),
    toInt(pick('violation_limit', exam.violation_limit)),
    pick('on_limit_action', exam.on_limit_action),
    antiCheat.single_session, antiCheat.watermark, antiCheat.webcam_monitor,
    toInt(pick('webcam_interval', exam.webcam_interval)),
    antiCheat.allow_calculator, antiCheat.allow_backward,
    pick('ip_allowlist', exam.ip_allowlist), antiCheat.auto_submit,
    exam.id
  );

  if (Array.isArray(b.classroom_ids)) {
    db.prepare('DELETE FROM exam_classrooms WHERE exam_id=?').run(exam.id);
    const stmt = db.prepare('INSERT OR IGNORE INTO exam_classrooms (exam_id, classroom_id) VALUES (?,?)');
    db.transaction(() => b.classroom_ids.map(toInt).filter(Boolean).forEach((cid) => stmt.run(exam.id, cid)))();
  }

  audit(req.user.id, 'update_exam', 'exam', exam.id, b, clientIp(req));
  res.json({ exam: getExamOrThrow(exam.id), message: 'บันทึกข้อสอบเรียบร้อย' });
}));

router.delete('/:id', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);
  const attempts = db.prepare('SELECT COUNT(*) AS c FROM attempts WHERE exam_id=?').get(exam.id).c;
  if (attempts > 0 && req.user.role !== 'admin') {
    throw new AppError(`ข้อสอบนี้มีผลสอบ ${attempts} รายการ เฉพาะผู้ดูแลระบบเท่านั้นที่ลบได้`, 403);
  }
  db.prepare('DELETE FROM exams WHERE id=?').run(exam.id);
  audit(req.user.id, 'delete_exam', 'exam', exam.id, { title: exam.title }, clientIp(req));
  res.json({ message: 'ลบข้อสอบเรียบร้อย' });
}));

/** ทำสำเนาข้อสอบพร้อมคลังข้อสอบ */
router.post('/:id/duplicate', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);

  const newId = db.transaction(() => {
    const cols = db.prepare('PRAGMA table_info(exams)').all().map((c) => c.name)
      .filter((c) => !['id', 'created_at', 'updated_at', 'status', 'results_published'].includes(c));
    const values = cols.map((c) => (c === 'title' ? `${exam.title} (สำเนา)` :
                                    c === 'created_by' ? req.user.id : exam[c]));
    const info = db.prepare(
      `INSERT INTO exams (${cols.join(',')}, status) VALUES (${cols.map(() => '?').join(',')}, 'draft')`
    ).run(...values);
    const id = info.lastInsertRowid;

    // คัดลอกห้องเรียนที่มีสิทธิ์สอบ
    db.prepare('INSERT INTO exam_classrooms (exam_id, classroom_id) SELECT ?, classroom_id FROM exam_classrooms WHERE exam_id=?')
      .run(id, exam.id);

    // คัดลอกคลังข้อสอบ
    const questions = db.prepare('SELECT * FROM questions WHERE exam_id=?').all(exam.id);
    const insertQ = db.prepare(`
      INSERT INTO questions (exam_id, question_no, question_type, question_text, image_url, score,
                             indicator, bloom_level, difficulty_tag, explanation, answer_key,
                             status, created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    const insertC = db.prepare(
      'INSERT INTO choices (question_id, label, choice_text, image_url, is_correct, order_no) VALUES (?,?,?,?,?,?)'
    );
    for (const q of questions) {
      const qid = insertQ.run(id, q.question_no, q.question_type, q.question_text, q.image_url,
        q.score, q.indicator, q.bloom_level, q.difficulty_tag, q.explanation, q.answer_key,
        q.status, req.user.id).lastInsertRowid;
      const choices = db.prepare('SELECT * FROM choices WHERE question_id=? ORDER BY order_no').all(q.id);
      for (const c of choices) insertC.run(qid, c.label, c.choice_text, c.image_url, c.is_correct, c.order_no);
    }
    return id;
  })();

  audit(req.user.id, 'duplicate_exam', 'exam', newId, { from: exam.id }, clientIp(req));
  res.status(201).json({ exam: getExamOrThrow(newId), message: 'ทำสำเนาข้อสอบเรียบร้อย' });
}));

/* ------------------------------ ชุดข้อสอบ (sets) ------------------------------ */

router.post('/:id/sets/generate', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);
  const sets = generateExamSets(exam.id, { regenerate: bool(req.body?.regenerate, 0) === 1 });
  audit(req.user.id, 'generate_sets', 'exam', exam.id, { sets: sets.length }, clientIp(req));
  res.json({ sets, message: `สร้างชุดข้อสอบสำเร็จ ${sets.length} ชุด` });
}));

router.get('/:id/sets', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  if (!canProctorExam(req.user, exam)) throw new AppError('ไม่มีสิทธิ์เข้าถึง', 403);
  const sets = db.prepare(`
    SELECT es.*, (SELECT COUNT(*) FROM exam_set_questions q WHERE q.exam_set_id=es.id) AS question_count,
           (SELECT COUNT(*) FROM exam_candidates c WHERE c.exam_set_id=es.id) AS candidate_count
    FROM exam_sets es WHERE es.exam_id=? ORDER BY es.id
  `).all(exam.id);
  res.json({ sets });
}));

/** ดูข้อสอบในชุด (สำหรับพิมพ์/ตรวจทาน) */
router.get('/:id/sets/:setId/preview', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);
  const set = db.prepare('SELECT * FROM exam_sets WHERE id=? AND exam_id=?')
    .get(toInt(req.params.setId), exam.id);
  if (!set) throw new AppError('ไม่พบชุดข้อสอบ', 404);

  const rows = db.prepare(`
    SELECT esq.order_no, esq.choice_order, q.*
    FROM exam_set_questions esq JOIN questions q ON q.id=esq.question_id
    WHERE esq.exam_set_id=? ORDER BY esq.order_no
  `).all(set.id);

  const questions = rows.map((r) => {
    const order = r.choice_order ? JSON.parse(r.choice_order) : [];
    const choices = db.prepare('SELECT * FROM choices WHERE question_id=?').all(r.id);
    const byId = new Map(choices.map((c) => [c.id, c]));
    const sorted = order.length ? order.map((id) => byId.get(id)).filter(Boolean) : choices;
    return {
      order_no: r.order_no, id: r.id, question_text: r.question_text,
      question_type: r.question_type, score: r.score, image_url: r.image_url,
      indicator: r.indicator, bloom_level: r.bloom_level, explanation: r.explanation,
      answer_key: r.answer_key,
      choices: sorted.map((c, i) => ({
        id: c.id, label: ['ก', 'ข', 'ค', 'ง', 'จ'][i] || String(i + 1),
        original_label: c.label, choice_text: c.choice_text, is_correct: !!c.is_correct,
      })),
    };
  });

  res.json({ exam, set, questions });
}));

/* ------------------------- ห้องเรียนที่มีสิทธิ์สอบ ------------------------- */

router.put('/:id/classrooms', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);
  const ids = Array.isArray(req.body?.classroom_ids) ? req.body.classroom_ids.map(toInt).filter(Boolean) : [];

  db.transaction(() => {
    db.prepare('DELETE FROM exam_classrooms WHERE exam_id=?').run(exam.id);
    const stmt = db.prepare('INSERT OR IGNORE INTO exam_classrooms (exam_id, classroom_id) VALUES (?,?)');
    ids.forEach((cid) => stmt.run(exam.id, cid));
  })();

  const sync = syncExamCandidates(exam.id);
  audit(req.user.id, 'set_exam_classrooms', 'exam', exam.id, { classrooms: ids }, clientIp(req));
  res.json({ message: `กำหนดห้องเรียนที่มีสิทธิ์สอบ ${ids.length} ห้อง`, ...sync });
}));

/* --------------------------- การเผยแพร่และประกาศผล --------------------------- */

router.post('/:id/publish', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);

  const problems = [];
  const questionCount = db.prepare(
    "SELECT COUNT(*) AS c FROM questions WHERE exam_id=? AND status='active'"
  ).get(exam.id).c;
  if (questionCount < exam.questions_per_set) {
    problems.push(`คลังข้อสอบมี ${questionCount} ข้อ แต่กำหนดให้ใช้ ${exam.questions_per_set} ข้อต่อชุด`);
  }
  const setCount = db.prepare('SELECT COUNT(*) AS c FROM exam_sets WHERE exam_id=?').get(exam.id).c;
  if (setCount === 0) problems.push('ยังไม่ได้สร้างชุดข้อสอบ');
  const classroomCount = db.prepare('SELECT COUNT(*) AS c FROM exam_classrooms WHERE exam_id=?').get(exam.id).c;
  if (classroomCount === 0) problems.push('ยังไม่ได้กำหนดห้องเรียนที่มีสิทธิ์สอบ');
  if (!exam.start_time || !exam.end_time) problems.push('ยังไม่ได้กำหนดเวลาเปิด-ปิดสอบ');

  // ตรวจข้อสอบที่ไม่มีเฉลย
  const noKey = db.prepare(`
    SELECT COUNT(*) AS c FROM questions q
    WHERE q.exam_id=? AND q.status='active'
      AND q.question_type IN ('multiple_choice','true_false')
      AND NOT EXISTS (SELECT 1 FROM choices c WHERE c.question_id=q.id AND c.is_correct=1)
  `).get(exam.id).c;
  if (noKey > 0) problems.push(`มีข้อสอบ ${noKey} ข้อที่ยังไม่ได้ระบุคำตอบที่ถูกต้อง`);

  // ตรวจผู้คุมสอบไม่ครบ
  const shortage = db.prepare(`
    SELECT r.name, r.required_proctors,
           (SELECT COUNT(*) FROM exam_room_proctors p WHERE p.exam_room_id=r.id) AS assigned
    FROM exam_rooms r WHERE r.exam_id=?
  `).all(exam.id).filter((r) => r.assigned < r.required_proctors);

  const warnings = shortage.map((r) =>
    `ห้อง ${r.name} มีผู้คุมสอบ ${r.assigned}/${r.required_proctors} คน`);

  if (problems.length && !bool(req.body?.force, 0)) {
    throw new AppError(`ยังเผยแพร่ไม่ได้: ${problems.join(' / ')}`, 400);
  }

  const sync = syncExamCandidates(exam.id);
  db.prepare("UPDATE exams SET status='published', updated_at=datetime('now') WHERE id=?").run(exam.id);

  // แจ้งเตือนนักเรียนที่มีสิทธิ์สอบ
  const students = db.prepare(
    'SELECT student_id FROM exam_candidates WHERE exam_id=? AND eligible=1'
  ).all(exam.id).map((r) => r.student_id);
  if (students.length) {
    notifyMany(students, `เปิดให้สอบ: ${exam.title}`,
      `วิชา ${exam.subject_name} เวลาสอบ ${exam.duration_minutes} นาที`, 'info', `/exam/${exam.id}`);
  }

  audit(req.user.id, 'publish_exam', 'exam', exam.id, null, clientIp(req));
  res.json({ message: 'เผยแพร่ข้อสอบเรียบร้อย', warnings, candidates: sync.total, notified: students.length });
}));

router.post('/:id/close', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);
  db.prepare("UPDATE exams SET status='closed', updated_at=datetime('now') WHERE id=?").run(exam.id);
  audit(req.user.id, 'close_exam', 'exam', exam.id, null, clientIp(req));
  res.json({ message: 'ปิดการสอบเรียบร้อย' });
}));

/** ประกาศผลสอบทันที (กรณีตั้งค่าเป็นประกาศเอง) */
router.post('/:id/release-results', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);
  const result = releaseResults(exam.id);

  const students = db.prepare(`
    SELECT DISTINCT student_id FROM attempts WHERE exam_id=? AND released=1
  `).all(exam.id).map((r) => r.student_id);
  if (students.length) {
    notifyMany(students, `ประกาศผลสอบ: ${exam.title}`,
      `วิชา ${exam.subject_name} ประกาศผลแล้ว`, 'success', `/result/${exam.id}`);
  }

  audit(req.user.id, 'release_results', 'exam', exam.id, result, clientIp(req));
  res.json({ message: `ประกาศผลสอบเรียบร้อย ${result.released} รายการ`, ...result });
}));

/** ตรวจให้คะแนนใหม่ทั้งฉบับ */
router.post('/:id/regrade', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);
  const result = regradeExam(exam.id, req.user.id);
  audit(req.user.id, 'regrade_exam', 'exam', exam.id, result, clientIp(req));
  res.json({ message: `ตรวจให้คะแนนใหม่เรียบร้อย ${result.regraded} รายการ`, ...result });
}));

/* -------------------------- รายชื่อผู้เข้าสอบ/สิทธิ์สอบ ------------------------- */

router.get('/:id/candidates', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  if (!canProctorExam(req.user, exam)) throw new AppError('ไม่มีสิทธิ์เข้าถึง', 403);

  const rows = db.prepare(`
    SELECT c.*, u.prefix, u.first_name, u.last_name, u.student_code, u.username,
           cl.name AS classroom_name, cl.grade_level,
           es.set_code, r.name AS room_name,
           a.id AS attempt_id, a.status AS attempt_status, a.raw_score, a.percent, a.grade,
           a.risk_score, a.is_flagged, a.submitted_at, a.locked
    FROM exam_candidates c
    JOIN users u ON u.id = c.student_id
    LEFT JOIN classrooms cl ON cl.id = u.classroom_id
    LEFT JOIN exam_sets es ON es.id = c.exam_set_id
    LEFT JOIN exam_rooms r ON r.id = c.exam_room_id
    LEFT JOIN attempts a ON a.exam_id = c.exam_id AND a.student_id = c.student_id
    WHERE c.exam_id = ?
    ORDER BY cl.grade_level, cl.name, u.student_code, u.first_name
  `).all(exam.id);

  res.json({ candidates: rows, total: rows.length });
}));

/** ปรับสิทธิ์สอบรายบุคคล (ตัดสิทธิ์/คืนสิทธิ์) */
router.post('/:id/candidates/eligibility', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);
  const ids = Array.isArray(req.body?.student_ids) ? req.body.student_ids.map(toInt).filter(Boolean) : [];
  if (!ids.length) throw new AppError('กรุณาเลือกนักเรียน', 400);
  const eligible = bool(req.body?.eligible, 1);
  const reason = req.body?.reason || null;
  if (!eligible && !reason) throw new AppError('กรุณาระบุเหตุผลที่ตัดสิทธิ์สอบ', 400);

  const stmt = db.prepare(`
    UPDATE exam_candidates SET eligible=?, ineligible_reason=?, updated_by=?, updated_at=datetime('now')
    WHERE exam_id=? AND student_id=?
  `);
  db.transaction(() => ids.forEach((sid) => stmt.run(eligible, eligible ? null : reason, req.user.id, exam.id, sid)))();

  notifyMany(ids,
    eligible ? `คืนสิทธิ์สอบ: ${exam.title}` : `แจ้งการตัดสิทธิ์สอบ: ${exam.title}`,
    eligible ? 'คุณได้รับสิทธิ์เข้าสอบแล้ว' : `เหตุผล: ${reason}`,
    eligible ? 'success' : 'warning', `/exam/${exam.id}`);

  audit(req.user.id, eligible ? 'grant_eligibility' : 'revoke_eligibility', 'exam', exam.id,
    { students: ids, reason }, clientIp(req));
  res.json({ message: eligible ? `คืนสิทธิ์สอบ ${ids.length} คน` : `ตัดสิทธิ์สอบ ${ids.length} คน` });
}));

/** ปรับชุดข้อสอบ/ห้องสอบ/เวลาพิเศษ รายบุคคล */
router.put('/:id/candidates/:studentId', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);
  const studentId = toInt(req.params.studentId);
  const cand = db.prepare('SELECT * FROM exam_candidates WHERE exam_id=? AND student_id=?')
    .get(exam.id, studentId);
  if (!cand) throw new AppError('ไม่พบผู้เข้าสอบรายนี้', 404);
  const b = req.body || {};

  const started = db.prepare('SELECT 1 FROM attempts WHERE exam_id=? AND student_id=?')
    .get(exam.id, studentId);
  if (started && b.exam_set_id !== undefined && toInt(b.exam_set_id) !== cand.exam_set_id) {
    throw new AppError('นักเรียนเริ่มสอบแล้ว ไม่สามารถเปลี่ยนชุดข้อสอบได้', 400);
  }

  db.prepare(`
    UPDATE exam_candidates SET exam_set_id=?, exam_room_id=?, seat_no=?, extra_minutes=?,
                               updated_by=?, updated_at=datetime('now')
    WHERE id=?
  `).run(
    b.exam_set_id !== undefined ? toInt(b.exam_set_id) || null : cand.exam_set_id,
    b.exam_room_id !== undefined ? toInt(b.exam_room_id) || null : cand.exam_room_id,
    b.seat_no !== undefined ? toInt(b.seat_no) : cand.seat_no,
    toInt(b.extra_minutes, cand.extra_minutes),
    req.user.id, cand.id
  );
  audit(req.user.id, 'update_candidate', 'exam', exam.id, { studentId, ...b }, clientIp(req));
  res.json({ message: 'บันทึกเรียบร้อย' });
}));

/** ปรับรายชื่อผู้เข้าสอบให้ตรงกับห้องเรียนที่กำหนด */
router.post('/:id/candidates/sync', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);
  const result = syncExamCandidates(exam.id);
  res.json({ message: `ปรับรายชื่อผู้เข้าสอบเรียบร้อย (เพิ่มใหม่ ${result.added} คน)`, ...result });
}));

/** กระจายชุดข้อสอบใหม่ให้ผู้เข้าสอบ */
router.post('/:id/candidates/redistribute', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  assertManage(req, exam);
  const result = redistributeSets(exam.id);
  audit(req.user.id, 'redistribute_sets', 'exam', exam.id, result, clientIp(req));
  res.json({ message: `กระจายชุดข้อสอบให้ ${result.updated} คน จาก ${result.sets} ชุด`, ...result });
}));

/** ส่งออกรายชื่อผู้เข้าสอบ (ใบเซ็นชื่อ) */
router.get('/:id/candidates/export', requireStaff, asyncHandler(async (req, res) => {
  const exam = getExamOrThrow(toInt(req.params.id));
  if (!canProctorExam(req.user, exam)) throw new AppError('ไม่มีสิทธิ์เข้าถึง', 403);
  const rows = db.prepare(`
    SELECT cl.name AS "ห้องเรียน", u.student_code AS "เลขประจำตัว",
           (COALESCE(u.prefix,'') || u.first_name || ' ' || u.last_name) AS "ชื่อ-สกุล",
           r.name AS "ห้องสอบ", c.seat_no AS "ที่นั่ง", es.set_code AS "ชุดข้อสอบ",
           CASE c.eligible WHEN 1 THEN 'มีสิทธิ์' ELSE 'ตัดสิทธิ์' END AS "สิทธิ์สอบ",
           c.ineligible_reason AS "เหตุผล"
    FROM exam_candidates c
    JOIN users u ON u.id=c.student_id
    LEFT JOIN classrooms cl ON cl.id=u.classroom_id
    LEFT JOIN exam_rooms r ON r.id=c.exam_room_id
    LEFT JOIN exam_sets es ON es.id=c.exam_set_id
    WHERE c.exam_id=? ORDER BY r.name, c.seat_no, cl.name, u.student_code
  `).all(exam.id);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="candidates-exam-${exam.id}.csv"`);
  res.send(toCSV(rows));
}));

export default router;
