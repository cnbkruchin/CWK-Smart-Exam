/**
 * บริการวิเคราะห์ข้อสอบและสรุปค่าสถิติเพื่อการวิจัย
 */
import { db, getSetting } from '../db/database.js';
import { getExamOrThrow } from './examService.js';
import * as S from '../utils/stats.js';
import { fullName } from '../utils/thai.js';

const FINISHED = "('submitted','auto_submitted','terminated')";

/** เกณฑ์ตัดสินคุณภาพข้อสอบจากการตั้งค่าระบบ */
export function analysisCriteria(override = {}) {
  return {
    pMin: override.pMin ?? Number(getSetting('item_p_min', '0.20')),
    pMax: override.pMax ?? Number(getSetting('item_p_max', '0.80')),
    rMin: override.rMin ?? Number(getSetting('item_r_min', '0.20')),
  };
}

/** โหลดข้อมูลดิบของการสอบ : ผู้เข้าสอบ คำตอบ และข้อสอบที่ได้รับ */
export function loadExamResponses(examId, { classroomId = null, includeFlagged = true } = {}) {
  const params = [examId];
  let extra = '';
  if (classroomId) { extra += ' AND u.classroom_id = ?'; params.push(classroomId); }
  if (!includeFlagged) extra += ' AND a.is_flagged = 0';

  const attempts = db.prepare(`
    SELECT a.id, a.student_id, a.exam_set_id, a.raw_score, a.percent, a.correct_count,
           a.time_spent_sec, a.is_flagged, a.status,
           u.prefix, u.first_name, u.last_name, u.student_code,
           c.id AS classroom_id, c.name AS classroom_name, c.grade_level
    FROM attempts a
    JOIN users u ON u.id = a.student_id
    LEFT JOIN classrooms c ON c.id = u.classroom_id
    WHERE a.exam_id = ? AND a.status IN ${FINISHED} ${extra}
    ORDER BY a.id
  `).all(...params);

  if (!attempts.length) return { attempts: [], questions: [], setQuestions: new Map(), responses: new Map() };

  const questions = db.prepare(`
    SELECT q.id, q.question_no, q.question_text, q.question_type, q.score, q.status,
           q.indicator, q.bloom_level, q.difficulty_tag
    FROM questions q WHERE q.exam_id = ? ORDER BY q.question_no, q.id
  `).all(examId);

  const choiceStmt = db.prepare('SELECT id, label, choice_text, is_correct FROM choices WHERE question_id=? ORDER BY order_no, id');
  for (const q of questions) q.choices = choiceStmt.all(q.id);

  // ข้อสอบในแต่ละชุด
  const setQuestions = new Map();
  for (const row of db.prepare(`
    SELECT esq.exam_set_id, esq.question_id, esq.order_no
    FROM exam_set_questions esq
    JOIN exam_sets es ON es.id = esq.exam_set_id
    WHERE es.exam_id = ? ORDER BY esq.exam_set_id, esq.order_no
  `).all(examId)) {
    if (!setQuestions.has(row.exam_set_id)) setQuestions.set(row.exam_set_id, []);
    setQuestions.get(row.exam_set_id).push(row.question_id);
  }

  // คำตอบของผู้เข้าสอบแต่ละคน
  const responses = new Map();
  for (const row of db.prepare(`
    SELECT an.attempt_id, an.question_id, an.choice_id, an.is_correct, an.score_earned,
           an.time_spent_sec, an.change_count
    FROM answers an
    JOIN attempts a ON a.id = an.attempt_id
    WHERE a.exam_id = ? AND a.status IN ${FINISHED}
  `).all(examId)) {
    if (!responses.has(row.attempt_id)) responses.set(row.attempt_id, new Map());
    responses.get(row.attempt_id).set(row.question_id, row);
  }

  return { attempts, questions, setQuestions, responses };
}

/**
 * วิเคราะห์ข้อสอบรายข้อ
 * รองรับกรณีมีหลายชุดข้อสอบที่สุ่มข้อไม่เหมือนกัน โดยวิเคราะห์แต่ละข้อ
 * เฉพาะกลุ่มผู้สอบที่ได้รับข้อนั้นจริง
 */
export function runItemAnalysis(examId, options = {}) {
  const exam = getExamOrThrow(examId);
  const criteria = analysisCriteria(options.criteria);
  const data = loadExamResponses(examId, options);
  const { attempts, questions, setQuestions, responses } = data;

  if (attempts.length < 2) {
    return {
      exam, criteria, items: [], sample_size: attempts.length,
      warning: 'จำนวนผู้เข้าสอบน้อยเกินไป (ต้องมีอย่างน้อย 2 คน) จึงยังวิเคราะห์ไม่ได้',
    };
  }

  const items = [];
  for (const q of questions) {
    // กลุ่มผู้สอบที่ได้รับข้อนี้
    const cohort = attempts.filter((a) => (setQuestions.get(a.exam_set_id) || []).includes(q.id));
    if (cohort.length < 2) {
      items.push({
        question_id: q.id, question_no: q.question_no, question_text: q.question_text,
        sample_size: cohort.length, verdict: 'ข้อมูลไม่เพียงพอ', verdict_key: 'insufficient',
        reasons: ['จำนวนผู้ตอบข้อนี้น้อยเกินไป'], status: q.status,
        p_value: null, discrimination: null, corrected_point_biserial: null, distractors: [],
      });
      continue;
    }

    // คะแนนรวมของผู้สอบในกลุ่มนี้ (ใช้ร้อยละเพื่อเทียบข้ามชุดข้อสอบได้)
    const totals = cohort.map((a) => a.percent ?? 0);
    const col = cohort.map((a) => (responses.get(a.id)?.get(q.id)?.is_correct ? 1 : 0));
    const resp = cohort.map((a) => {
      const r = responses.get(a.id)?.get(q.id);
      return r ? { [q.id]: r.choice_id } : {};
    });

    const [analysis] = S.analyzeItems({
      studentTotals: totals,
      matrix: col.map((v) => [v]),
      questions: [q],
      responses: resp,
      criteria,
    });

    items.push({
      ...analysis,
      status: q.status,
      indicator: q.indicator,
      bloom_level: q.bloom_level,
      difficulty_tag: q.difficulty_tag,
      score: q.score,
      avg_time_sec: S.round(S.mean(cohort
        .map((a) => responses.get(a.id)?.get(q.id)?.time_spent_sec)
        .filter((v) => typeof v === 'number')) ?? 0, 1),
      avg_change_count: S.round(S.mean(cohort
        .map((a) => responses.get(a.id)?.get(q.id)?.change_count)
        .filter((v) => typeof v === 'number')) ?? 0, 2),
      no_answer_count: cohort.filter((a) => !responses.get(a.id)?.get(q.id)?.choice_id).length,
    });
  }

  const counts = items.reduce((acc, it) => {
    acc[it.verdict_key] = (acc[it.verdict_key] || 0) + 1;
    return acc;
  }, {});

  return {
    exam,
    criteria,
    sample_size: attempts.length,
    items,
    summary: {
      total_items: items.length,
      excellent: counts.excellent || 0,
      good: counts.good || 0,
      fair: counts.fair || 0,
      revise: counts.revise || 0,
      reject: counts.reject || 0,
      insufficient: counts.insufficient || 0,
      mean_p: S.round(S.mean(items.map((i) => i.p_value).filter((v) => v !== null))),
      mean_discrimination: S.round(S.mean(items.map((i) => i.discrimination).filter((v) => v !== null))),
      mean_r: S.round(S.mean(items.map((i) => i.corrected_point_biserial).filter((v) => v !== null))),
      recommended_keep: items.filter((i) => ['excellent', 'good', 'fair'].includes(i.verdict_key)).length,
      recommended_drop: items.filter((i) => i.verdict_key === 'reject').map((i) => ({
        question_id: i.question_id, question_no: i.question_no,
        p_value: i.p_value, r: i.corrected_point_biserial, reasons: i.reasons,
      })),
    },
  };
}

/** บันทึกผลวิเคราะห์ลงฐานข้อมูล เพื่อใช้อ้างอิงในงานวิจัย */
export function saveItemAnalysis(examId, items) {
  const stmt = db.prepare(`
    INSERT INTO item_analysis (exam_id, question_id, sample_size, p_value, discrimination,
                               point_biserial, correct_count, upper_correct, lower_correct,
                               distractor_stats, verdict, quality_score, analyzed_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?, datetime('now'))
    ON CONFLICT(exam_id, question_id) DO UPDATE SET
      sample_size=excluded.sample_size, p_value=excluded.p_value,
      discrimination=excluded.discrimination, point_biserial=excluded.point_biserial,
      correct_count=excluded.correct_count, upper_correct=excluded.upper_correct,
      lower_correct=excluded.lower_correct, distractor_stats=excluded.distractor_stats,
      verdict=excluded.verdict, quality_score=excluded.quality_score,
      analyzed_at=excluded.analyzed_at
  `);
  const tx = db.transaction((list) => {
    for (const it of list) {
      if (it.verdict_key === 'insufficient') continue;
      stmt.run(examId, it.question_id, it.sample_size, it.p_value, it.discrimination,
        it.corrected_point_biserial ?? it.point_biserial, it.correct_count,
        it.upper_correct, it.lower_correct, JSON.stringify(it.distractors || []),
        it.verdict, it.quality_score);
    }
  });
  tx(items);
  return items.filter((i) => i.verdict_key !== 'insufficient').length;
}

/** เมทริกซ์คำตอบแยกตามชุดข้อสอบ (ใช้คำนวณค่าความเชื่อมั่น) */
function buildSetMatrices(data) {
  const { attempts, setQuestions, responses } = data;
  const bySet = new Map();
  for (const a of attempts) {
    if (!a.exam_set_id) continue;
    if (!bySet.has(a.exam_set_id)) bySet.set(a.exam_set_id, []);
    bySet.get(a.exam_set_id).push(a);
  }
  const result = [];
  for (const [setId, list] of bySet) {
    const qIds = setQuestions.get(setId) || [];
    if (!qIds.length || list.length < 2) continue;
    const matrix = list.map((a) => qIds.map((qid) => (responses.get(a.id)?.get(qid)?.is_correct ? 1 : 0)));
    result.push({ set_id: setId, question_ids: qIds, attempts: list, matrix });
  }
  return result;
}

/** ค่าความเชื่อมั่นของแบบทดสอบ */
export function computeReliability(data) {
  const matrices = buildSetMatrices(data);
  if (!matrices.length) return null;

  const perSet = matrices.map((m) => {
    const totals = m.matrix.map((row) => row.reduce((a, b) => a + b, 0));
    const split = S.splitHalfReliability(m.matrix);
    const setRow = db.prepare('SELECT set_code FROM exam_sets WHERE id=?').get(m.set_id);
    const sd = S.stdDev(totals);
    const kr = S.kr20(m.matrix);
    return {
      set_id: m.set_id,
      set_code: setRow?.set_code,
      n: m.matrix.length,
      k: m.question_ids.length,
      mean: S.round(S.mean(totals)),
      sd: S.round(sd),
      kr20: S.round(kr),
      kr21: S.round(S.kr21(totals, m.question_ids.length)),
      cronbach_alpha: S.round(S.cronbachAlpha(m.matrix)),
      split_half: split ? S.round(split.half_correlation) : null,
      spearman_brown: split ? S.round(split.spearman_brown) : null,
      sem: S.round(S.standardErrorOfMeasurement(sd, kr)),
      interpretation: S.interpretReliability(kr).label,
    };
  });

  // ถ้าทุกชุดใช้ข้อสอบชุดเดียวกัน สามารถรวมคำนวณเป็นฉบับเดียวได้
  const signature = matrices.map((m) => [...m.question_ids].sort((a, b) => a - b).join(','));
  const identical = signature.every((s) => s === signature[0]);

  let overall = null;
  if (identical && matrices.length >= 1) {
    const qIds = [...matrices[0].question_ids].sort((a, b) => a - b);
    const pooled = [];
    for (const m of matrices) {
      const idx = qIds.map((qid) => m.question_ids.indexOf(qid));
      for (const row of m.matrix) pooled.push(idx.map((i) => row[i] ?? 0));
    }
    if (pooled.length >= 2) {
      const totals = pooled.map((r) => r.reduce((a, b) => a + b, 0));
      const sd = S.stdDev(totals);
      const kr = S.kr20(pooled);
      const split = S.splitHalfReliability(pooled);
      overall = {
        n: pooled.length,
        k: qIds.length,
        mean: S.round(S.mean(totals)),
        sd: S.round(sd),
        kr20: S.round(kr),
        kr21: S.round(S.kr21(totals, qIds.length)),
        cronbach_alpha: S.round(S.cronbachAlpha(pooled)),
        split_half: split ? S.round(split.half_correlation) : null,
        spearman_brown: split ? S.round(split.spearman_brown) : null,
        sem: S.round(S.standardErrorOfMeasurement(sd, kr)),
        interpretation: S.interpretReliability(kr).label,
      };
    }
  }

  return {
    per_set: perSet,
    overall,
    note: identical
      ? 'ทุกชุดข้อสอบใช้ข้อสอบชุดเดียวกัน (ต่างกันที่ลำดับ) จึงรวมคำนวณค่าความเชื่อมั่นทั้งฉบับได้'
      : 'แต่ละชุดข้อสอบสุ่มข้อไม่เหมือนกัน จึงรายงานค่าความเชื่อมั่นแยกรายชุด',
  };
}

/** สถิติผลการสอบทั้งฉบับ สำหรับนำไปใช้ในงานวิจัย */
export function examStatistics(examId, options = {}) {
  const exam = getExamOrThrow(examId);
  const data = loadExamResponses(examId, options);
  const { attempts } = data;

  if (!attempts.length) {
    return { exam, sample_size: 0, message: 'ยังไม่มีผลสอบสำหรับวิเคราะห์' };
  }

  const scores = attempts.map((a) => a.raw_score ?? 0);
  const percents = attempts.map((a) => a.percent ?? 0);
  const descriptive = S.describe(scores);
  const reliability = computeReliability(data);

  const sd = descriptive.sd;
  const mean = descriptive.mean;

  // คะแนนรายบุคคลพร้อมคะแนนมาตรฐาน
  const students = attempts.map((a) => ({
    attempt_id: a.id,
    student_id: a.student_id,
    student_code: a.student_code,
    full_name: fullName(a),
    classroom_name: a.classroom_name,
    grade_level: a.grade_level,
    raw_score: a.raw_score,
    percent: a.percent,
    correct_count: a.correct_count,
    time_spent_sec: a.time_spent_sec,
    is_flagged: !!a.is_flagged,
    z_score: S.round(S.zScore(a.raw_score ?? 0, mean, sd)),
    t_score: S.round(S.tScore(a.raw_score ?? 0, mean, sd), 2),
    percentile_rank: S.round(S.percentileRank(a.raw_score ?? 0, scores), 2),
  })).sort((a, b) => (b.raw_score ?? 0) - (a.raw_score ?? 0));
  students.forEach((s, i) => { s.rank = i + 1; });

  // เปรียบเทียบระหว่างห้องเรียน
  const byClassroom = new Map();
  for (const a of attempts) {
    const key = a.classroom_name || 'ไม่ระบุห้อง';
    if (!byClassroom.has(key)) byClassroom.set(key, []);
    byClassroom.get(key).push(a.raw_score ?? 0);
  }
  const classroomStats = [...byClassroom.entries()].map(([name, values]) => ({
    classroom: name,
    ...S.describe(values),
    pass_rate: S.round(
      (values.filter((v) => v >= exam.passing_score).length / values.length) * 100, 2
    ),
  })).sort((a, b) => (b.mean ?? 0) - (a.mean ?? 0));

  const anova = byClassroom.size >= 2
    ? S.oneWayAnova([...byClassroom.entries()].map(([name, values]) => ({ name, values })))
    : null;

  // เปรียบเทียบระหว่างชุดข้อสอบ (ตรวจว่าชุดข้อสอบยากง่ายต่างกันหรือไม่)
  const bySet = new Map();
  for (const a of attempts) {
    if (!a.exam_set_id) continue;
    if (!bySet.has(a.exam_set_id)) bySet.set(a.exam_set_id, []);
    bySet.get(a.exam_set_id).push(a.raw_score ?? 0);
  }
  const setStats = [...bySet.entries()].map(([setId, values]) => {
    const row = db.prepare('SELECT set_code FROM exam_sets WHERE id=?').get(setId);
    return { set_id: setId, set_code: row?.set_code, ...S.describe(values) };
  }).sort((a, b) => String(a.set_code).localeCompare(String(b.set_code), 'th'));

  const setAnova = bySet.size >= 2
    ? S.oneWayAnova([...bySet.entries()].map(([setId, values]) => ({
        name: db.prepare('SELECT set_code FROM exam_sets WHERE id=?').get(setId)?.set_code || String(setId),
        values,
      })))
    : null;

  // การแจกแจงระดับผลการเรียน
  const gradeDistribution = db.prepare(`
    SELECT COALESCE(grade,'-') AS grade, COUNT(*) AS count FROM attempts
    WHERE exam_id=? AND status IN ${FINISHED} GROUP BY grade ORDER BY grade DESC
  `).all(examId);

  const passCount = attempts.filter((a) => (a.raw_score ?? 0) >= exam.passing_score).length;

  return {
    exam: {
      id: exam.id, title: exam.title, subject_name: exam.subject_name,
      subject_code: exam.subject_code, total_score: exam.total_score,
      passing_score: exam.passing_score, questions_per_set: exam.questions_per_set,
      grade_level: exam.grade_level, academic_year: exam.academic_year, semester: exam.semester,
    },
    sample_size: attempts.length,
    descriptive,
    percent_descriptive: S.describe(percents),
    reliability,
    pass_rate: S.round((passCount / attempts.length) * 100, 2),
    pass_count: passCount,
    fail_count: attempts.length - passCount,
    distribution: S.frequencyDistribution(scores, 10, 0, exam.total_score),
    grade_distribution: gradeDistribution,
    students,
    classroom_stats: classroomStats,
    classroom_anova: anova,
    set_stats: setStats,
    set_anova: setAnova,
    time_stats: S.describe(attempts.map((a) => (a.time_spent_sec ?? 0) / 60)),
    flagged_count: attempts.filter((a) => a.is_flagged).length,
  };
}

/** เปรียบเทียบคุณภาพข้อสอบหลายวิชา/หลายฉบับ */
export function compareExams(examIds, options = {}) {
  const results = [];
  for (const id of examIds) {
    try {
      const analysis = runItemAnalysis(id, options);
      const stats = examStatistics(id, options);
      if (!analysis.items.length) continue;
      results.push({
        exam_id: id,
        title: analysis.exam.title,
        subject_code: analysis.exam.subject_code,
        subject_name: analysis.exam.subject_name,
        grade_level: analysis.exam.grade_level,
        sample_size: analysis.sample_size,
        item_count: analysis.summary.total_items,
        mean_p: analysis.summary.mean_p,
        mean_r: analysis.summary.mean_r,
        excellent: analysis.summary.excellent,
        good: analysis.summary.good,
        fair: analysis.summary.fair,
        revise: analysis.summary.revise,
        reject: analysis.summary.reject,
        keep_rate: analysis.summary.total_items
          ? S.round((analysis.summary.recommended_keep / analysis.summary.total_items) * 100, 2)
          : null,
        mean_score: stats.descriptive?.mean ?? null,
        sd_score: stats.descriptive?.sd ?? null,
        pass_rate: stats.pass_rate ?? null,
        reliability: stats.reliability?.overall?.kr20
          ?? stats.reliability?.per_set?.[0]?.kr20 ?? null,
      });
    } catch {
      // ข้ามข้อสอบที่วิเคราะห์ไม่ได้
    }
  }
  return results;
}

/** วิเคราะห์ก่อนเรียน-หลังเรียน (Pretest - Posttest) */
export function pretestPosttest(pretestExamId, posttestExamId) {
  const pre = getExamOrThrow(pretestExamId);
  const post = getExamOrThrow(posttestExamId);

  const rows = db.prepare(`
    SELECT a1.student_id, a1.percent AS pre_percent, a2.percent AS post_percent,
           a1.raw_score AS pre_score, a2.raw_score AS post_score,
           u.prefix, u.first_name, u.last_name, u.student_code, c.name AS classroom_name
    FROM attempts a1
    JOIN attempts a2 ON a2.student_id = a1.student_id AND a2.exam_id = ?
    JOIN users u ON u.id = a1.student_id
    LEFT JOIN classrooms c ON c.id = u.classroom_id
    WHERE a1.exam_id = ? AND a1.status IN ${FINISHED} AND a2.status IN ${FINISHED}
  `).all(posttestExamId, pretestExamId);

  if (rows.length < 2) {
    return { error: 'ไม่พบผู้ที่สอบทั้งก่อนเรียนและหลังเรียนมากพอ (ต้องมีอย่างน้อย 2 คน)' };
  }

  const before = rows.map((r) => r.pre_score ?? 0);
  const after = rows.map((r) => r.post_score ?? 0);
  const fullScore = Math.max(pre.total_score, post.total_score);

  return {
    pretest: { id: pre.id, title: pre.title, total_score: pre.total_score },
    posttest: { id: post.id, title: post.title, total_score: post.total_score },
    n: rows.length,
    pretest_stats: S.describe(before),
    posttest_stats: S.describe(after),
    paired_t_test: S.pairedTTest(before, after),
    effectiveness: S.effectivenessIndex(before, after, fullScore),
    students: rows.map((r) => ({
      student_code: r.student_code,
      full_name: fullName(r),
      classroom_name: r.classroom_name,
      pre_score: r.pre_score,
      post_score: r.post_score,
      gain: S.round((r.post_score ?? 0) - (r.pre_score ?? 0), 2),
    })),
  };
}
