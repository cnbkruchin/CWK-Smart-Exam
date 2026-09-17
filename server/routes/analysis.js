import express from 'express';
import { db, audit } from '../db/database.js';
import { authenticate, requireStaff, canManageExam } from '../middleware/auth.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import { clientIp, toInt, toNum, toCSV } from '../utils/helpers.js';
import { getExamOrThrow } from '../services/examService.js';
import {
  runItemAnalysis, saveItemAnalysis, examStatistics, compareExams, pretestPosttest,
  loadExamResponses,
} from '../services/analysisService.js';

const router = express.Router();
router.use(authenticate, requireStaff);

function loadExam(req) {
  const exam = getExamOrThrow(toInt(req.params.examId));
  if (!canManageExam(req.user, exam)) {
    throw new AppError('คุณไม่มีสิทธิ์ดูผลวิเคราะห์ของข้อสอบฉบับนี้', 403);
  }
  return exam;
}

function optionsFromQuery(req) {
  return {
    classroomId: toInt(req.query.classroom_id) || null,
    includeFlagged: req.query.exclude_flagged !== '1',
    criteria: {
      pMin: req.query.p_min !== undefined ? toNum(req.query.p_min) : undefined,
      pMax: req.query.p_max !== undefined ? toNum(req.query.p_max) : undefined,
      rMin: req.query.r_min !== undefined ? toNum(req.query.r_min) : undefined,
    },
  };
}

/** วิเคราะห์ข้อสอบรายข้อ : ข้อไหนดี ข้อไหนควรตัดทิ้ง */
router.get('/exams/:examId/items', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  const result = runItemAnalysis(exam.id, optionsFromQuery(req));
  res.json(result);
}));

/** บันทึกผลวิเคราะห์ไว้อ้างอิง */
router.post('/exams/:examId/items/save', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  const result = runItemAnalysis(exam.id, optionsFromQuery(req));
  if (!result.items.length) throw new AppError('ยังไม่มีข้อมูลเพียงพอสำหรับวิเคราะห์', 400);
  const saved = saveItemAnalysis(exam.id, result.items);
  audit(req.user.id, 'save_item_analysis', 'exam', exam.id, { saved }, clientIp(req));
  res.json({ message: `บันทึกผลวิเคราะห์ข้อสอบ ${saved} ข้อเรียบร้อย`, saved });
}));

/** ตัดข้อสอบที่ระบบแนะนำให้ตัดทิ้งออกจากการใช้งานทั้งหมด */
router.post('/exams/:examId/items/retire-recommended', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  const result = runItemAnalysis(exam.id, optionsFromQuery(req));
  const drop = result.summary?.recommended_drop || [];
  if (!drop.length) return res.json({ message: 'ไม่มีข้อสอบที่ระบบแนะนำให้ตัดทิ้ง', count: 0 });

  const stmt = db.prepare(
    "UPDATE questions SET status='retired', retire_reason=?, updated_at=datetime('now') WHERE id=? AND exam_id=?"
  );
  db.transaction(() => {
    for (const d of drop) {
      stmt.run(`ผลวิเคราะห์: ${d.reasons.join(' / ')}`, d.question_id, exam.id);
    }
  })();

  audit(req.user.id, 'retire_recommended', 'exam', exam.id, { count: drop.length }, clientIp(req));
  res.json({ message: `ตัดข้อสอบที่ควรตัดทิ้งออกแล้ว ${drop.length} ข้อ`, count: drop.length, items: drop });
}));

/** ค่าสถิติผลการสอบทั้งฉบับ (สำหรับงานวิจัย) */
router.get('/exams/:examId/statistics', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  res.json(examStatistics(exam.id, optionsFromQuery(req)));
}));

/** ส่งออกผลวิเคราะห์ข้อสอบเป็น CSV */
router.get('/exams/:examId/items/export', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  const result = runItemAnalysis(exam.id, optionsFromQuery(req));
  const rows = result.items.map((i) => ({
    'ข้อที่': i.question_no,
    'โจทย์': i.question_text,
    'จำนวนผู้ตอบ': i.sample_size,
    'ตอบถูก': i.correct_count,
    'ค่าความยาก (p)': i.p_value,
    'แปลผลความยาก': i.difficulty_label,
    'อำนาจจำแนก (D)': i.discrimination,
    'แปลผลอำนาจจำแนก': i.discrimination_label,
    'r พอยต์ไบซีเรียล': i.point_biserial,
    'r แบบหักข้อตนเอง': i.corrected_point_biserial,
    'ค่า t': i.t_statistic,
    'p-value': i.p_significance,
    'นัยสำคัญ .05': i.significant === null ? '' : (i.significant ? 'มี' : 'ไม่มี'),
    'กลุ่มสูงตอบถูก': i.upper_correct,
    'กลุ่มต่ำตอบถูก': i.lower_correct,
    'คะแนนคุณภาพ': i.quality_score,
    'ผลการตัดสิน': i.verdict,
    'ข้อสังเกต': (i.reasons || []).join(' / '),
    'สถานะ': i.status === 'retired' ? 'ตัดทิ้งแล้ว' : 'ใช้งาน',
  }));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="item-analysis-exam-${exam.id}.csv"`);
  res.send(toCSV(rows));
}));

/** ส่งออกข้อมูลดิบรายคน-รายข้อ (0/1) สำหรับนำเข้า SPSS / R */
router.get('/exams/:examId/raw-export', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  const data = loadExamResponses(exam.id, optionsFromQuery(req));
  const { attempts, questions, setQuestions, responses } = data;
  if (!attempts.length) throw new AppError('ยังไม่มีผลสอบให้ส่งออก', 400);

  const activeQuestions = questions.filter((q) => q.status !== 'draft');
  const rows = attempts.map((a) => {
    const row = {
      'รหัสผู้สอบ': a.student_code || a.student_id,
      'ชื่อ-สกุล': `${a.prefix || ''}${a.first_name} ${a.last_name}`,
      'ห้องเรียน': a.classroom_name || '',
      'ระดับชั้น': a.grade_level || '',
      'ชุดข้อสอบ': db.prepare('SELECT set_code FROM exam_sets WHERE id=?').get(a.exam_set_id)?.set_code || '',
      'คะแนนรวม': a.raw_score,
      'ร้อยละ': a.percent,
      'เวลาที่ใช้(นาที)': a.time_spent_sec ? Math.round(a.time_spent_sec / 60) : 0,
    };
    const given = setQuestions.get(a.exam_set_id) || [];
    for (const q of activeQuestions) {
      const key = `Q${q.question_no}`;
      if (!given.includes(q.id)) { row[key] = ''; continue; }  // ไม่ได้รับข้อนี้
      row[key] = responses.get(a.id)?.get(q.id)?.is_correct ? 1 : 0;
    }
    return row;
  });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="raw-data-exam-${exam.id}.csv"`);
  res.send(toCSV(rows));
}));

/** ส่งออกคะแนนรายบุคคลพร้อมคะแนนมาตรฐาน */
router.get('/exams/:examId/scores-export', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  const stats = examStatistics(exam.id, optionsFromQuery(req));
  if (!stats.students?.length) throw new AppError('ยังไม่มีผลสอบให้ส่งออก', 400);
  const rows = stats.students.map((s) => ({
    'ลำดับที่': s.rank,
    'เลขประจำตัว': s.student_code,
    'ชื่อ-สกุล': s.full_name,
    'ห้องเรียน': s.classroom_name,
    'คะแนนดิบ': s.raw_score,
    'ร้อยละ': s.percent,
    'ตอบถูก(ข้อ)': s.correct_count,
    'คะแนน z': s.z_score,
    'คะแนน T': s.t_score,
    'เปอร์เซ็นไทล์': s.percentile_rank,
    'เวลาที่ใช้(นาที)': s.time_spent_sec ? Math.round(s.time_spent_sec / 60) : 0,
    'สงสัยทุจริต': s.is_flagged ? 'ใช่' : '',
  }));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="scores-exam-${exam.id}.csv"`);
  res.send(toCSV(rows));
}));

/** เปรียบเทียบคุณภาพข้อสอบหลายวิชา */
router.get('/compare', asyncHandler(async (req, res) => {
  const ids = String(req.query.exam_ids || '').split(',').map(toInt).filter(Boolean);
  if (!ids.length) throw new AppError('กรุณาระบุรหัสข้อสอบที่ต้องการเปรียบเทียบ', 400);

  const allowed = ids.filter((id) => {
    try { return canManageExam(req.user, getExamOrThrow(id)); } catch { return false; }
  });
  if (!allowed.length) throw new AppError('ไม่มีข้อสอบที่คุณมีสิทธิ์วิเคราะห์', 403);

  res.json({ comparisons: compareExams(allowed, optionsFromQuery(req)) });
}));

/** ข้อสอบที่มีผลสอบแล้ว (ใช้เลือกมาเปรียบเทียบ) */
router.get('/analyzable-exams', asyncHandler(async (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const rows = db.prepare(`
    SELECT e.id, e.title, e.exam_type, e.total_score, s.code AS subject_code, s.name AS subject_name,
           s.grade_level, s.academic_year, s.semester,
           (SELECT COUNT(*) FROM attempts a WHERE a.exam_id=e.id
             AND a.status IN ('submitted','auto_submitted','terminated')) AS result_count
    FROM exams e JOIN subjects s ON s.id=e.subject_id
    ${isAdmin ? '' : `WHERE (e.created_by=? OR EXISTS (
        SELECT 1 FROM subject_teachers st WHERE st.subject_id=e.subject_id AND st.teacher_id=?))`}
    ORDER BY s.grade_level, s.code, e.created_at DESC
  `).all(...(isAdmin ? [] : [req.user.id, req.user.id]));
  res.json({ exams: rows.filter((r) => r.result_count > 0) });
}));

/** วิเคราะห์ก่อนเรียน - หลังเรียน */
router.get('/pretest-posttest', asyncHandler(async (req, res) => {
  const preId = toInt(req.query.pretest_id);
  const postId = toInt(req.query.posttest_id);
  if (!preId || !postId) throw new AppError('กรุณาเลือกข้อสอบก่อนเรียนและหลังเรียน', 400);
  for (const id of [preId, postId]) {
    if (!canManageExam(req.user, getExamOrThrow(id))) {
      throw new AppError('คุณไม่มีสิทธิ์วิเคราะห์ข้อสอบที่เลือก', 403);
    }
  }
  res.json(pretestPosttest(preId, postId));
}));

/** วิเคราะห์รายตัวชี้วัด / ระดับพฤติกรรมการเรียนรู้ */
router.get('/exams/:examId/by-indicator', asyncHandler(async (req, res) => {
  const exam = loadExam(req);
  const analysis = runItemAnalysis(exam.id, optionsFromQuery(req));

  const group = (field) => {
    const map = new Map();
    for (const item of analysis.items) {
      const key = item[field] || 'ไม่ระบุ';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    }
    return [...map.entries()].map(([key, items]) => {
      const pValues = items.map((i) => i.p_value).filter((v) => v !== null);
      return {
        name: key,
        item_count: items.length,
        mean_p: pValues.length
          ? Number((pValues.reduce((a, b) => a + b, 0) / pValues.length).toFixed(4)) : null,
        correct_rate: pValues.length
          ? Number(((pValues.reduce((a, b) => a + b, 0) / pValues.length) * 100).toFixed(2)) : null,
        good_items: items.filter((i) => ['excellent', 'good'].includes(i.verdict_key)).length,
        reject_items: items.filter((i) => i.verdict_key === 'reject').length,
      };
    }).sort((a, b) => (b.item_count - a.item_count));
  };

  res.json({
    exam: { id: exam.id, title: exam.title },
    by_indicator: group('indicator'),
    by_bloom: group('bloom_level'),
    sample_size: analysis.sample_size,
  });
}));

export default router;
