import express from 'express';
import { db } from '../db/database.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/error.js';
import { examWindow, resultsVisible } from '../services/examService.js';
import { riskLevel } from '../config.js';
import { fullName } from '../utils/thai.js';

const router = express.Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  const { role, id: userId, classroom_id: classroomId } = req.user;

  if (role === 'student') {
    const upcoming = db.prepare(`
      SELECT e.id, e.title, e.start_time, e.end_time, e.duration_minutes, e.status,
             s.name AS subject_name, c.eligible, c.ineligible_reason,
             r.name AS room_name, c.seat_no,
             a.id AS attempt_id, a.status AS attempt_status
      FROM exam_candidates c
      JOIN exams e ON e.id=c.exam_id
      JOIN subjects s ON s.id=e.subject_id
      LEFT JOIN exam_rooms r ON r.id=c.exam_room_id
      LEFT JOIN attempts a ON a.exam_id=e.id AND a.student_id=c.student_id
      WHERE c.student_id=? AND e.status IN ('published','running')
      ORDER BY e.start_time LIMIT 10
    `).all(userId).map((e) => ({ ...e, window: examWindow(e) }));

    const history = db.prepare(`
      SELECT a.id, a.percent, a.raw_score, a.grade, a.passed, a.submitted_at, a.released,
             e.title, e.total_score, e.result_policy, e.result_publish_at, e.results_published,
             s.name AS subject_name
      FROM attempts a JOIN exams e ON e.id=a.exam_id JOIN subjects s ON s.id=e.subject_id
      WHERE a.student_id=? AND a.status IN ('submitted','auto_submitted','terminated')
      ORDER BY a.submitted_at DESC LIMIT 10
    `).all(userId).map((r) => {
      const visible = resultsVisible(r) && r.released;
      return { ...r, results_visible: visible,
               percent: visible ? r.percent : null, raw_score: visible ? r.raw_score : null,
               grade: visible ? r.grade : null };
    });

    const released = history.filter((h) => h.results_visible && h.percent !== null);
    return res.json({
      role,
      summary: {
        upcoming_count: upcoming.filter((e) => !e.attempt_id).length,
        completed_count: db.prepare(`
          SELECT COUNT(*) AS c FROM attempts WHERE student_id=?
            AND status IN ('submitted','auto_submitted','terminated')
        `).get(userId).c,
        average_percent: released.length
          ? Number((released.reduce((s, h) => s + h.percent, 0) / released.length).toFixed(2)) : null,
        pass_count: released.filter((h) => h.passed).length,
      },
      upcoming_exams: upcoming,
      recent_results: history,
    });
  }

  // ครู / ผู้ดูแลระบบ
  const isAdmin = role === 'admin';
  const scope = isAdmin ? '' : `AND (e.created_by=${userId} OR EXISTS (
      SELECT 1 FROM subject_teachers st WHERE st.subject_id=e.subject_id AND st.teacher_id=${userId}))`;

  const summary = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM users WHERE role='student' AND status='active') AS students,
      (SELECT COUNT(*) FROM users WHERE role='teacher' AND status='active') AS teachers,
      (SELECT COUNT(*) FROM classrooms WHERE status='active') AS classrooms,
      (SELECT COUNT(*) FROM subjects WHERE status='active') AS subjects,
      (SELECT COUNT(*) FROM exams e WHERE 1=1 ${scope}) AS exams,
      (SELECT COUNT(*) FROM exams e WHERE e.status='running' ${scope}) AS running_exams,
      (SELECT COUNT(*) FROM attempts a JOIN exams e ON e.id=a.exam_id
        WHERE a.status='in_progress' ${scope}) AS active_attempts,
      (SELECT COUNT(*) FROM attempts a JOIN exams e ON e.id=a.exam_id
        WHERE a.is_flagged=1 ${scope}) AS flagged_attempts
  `).get();

  const activeExams = db.prepare(`
    SELECT e.id, e.title, e.status, e.start_time, e.end_time, e.duration_minutes,
           s.name AS subject_name, s.code AS subject_code,
           (SELECT COUNT(*) FROM attempts a WHERE a.exam_id=e.id AND a.status='in_progress') AS active_count,
           (SELECT COUNT(*) FROM exam_candidates c WHERE c.exam_id=e.id AND c.eligible=1) AS candidate_count,
           (SELECT COUNT(*) FROM attempts a WHERE a.exam_id=e.id AND a.is_flagged=1) AS flagged_count
    FROM exams e JOIN subjects s ON s.id=e.subject_id
    WHERE e.status IN ('published','running') ${scope}
    ORDER BY COALESCE(e.start_time, e.created_at) LIMIT 10
  `).all().map((e) => ({ ...e, window: examWindow(e) }));

  const riskStudents = db.prepare(`
    SELECT a.id AS attempt_id, a.risk_score, a.violation_count, a.is_flagged, a.exam_id,
           u.prefix, u.first_name, u.last_name, u.student_code, c.name AS classroom_name,
           e.title AS exam_title
    FROM attempts a
    JOIN users u ON u.id=a.student_id
    JOIN exams e ON e.id=a.exam_id
    LEFT JOIN classrooms c ON c.id=u.classroom_id
    WHERE a.risk_score > 0 ${scope}
    ORDER BY a.risk_score DESC LIMIT 15
  `).all().map((r) => {
    const level = riskLevel(r.risk_score);
    return { ...r, full_name: fullName(r), risk_level: level.key,
             risk_label: level.label, risk_color: level.color };
  });

  const recentResults = db.prepare(`
    SELECT e.id, e.title, s.name AS subject_name,
           COUNT(a.id) AS attempt_count, ROUND(AVG(a.percent),2) AS avg_percent,
           SUM(CASE WHEN a.passed=1 THEN 1 ELSE 0 END) AS pass_count,
           MAX(a.submitted_at) AS last_submitted
    FROM attempts a JOIN exams e ON e.id=a.exam_id JOIN subjects s ON s.id=e.subject_id
    WHERE a.status IN ('submitted','auto_submitted') ${scope}
    GROUP BY e.id ORDER BY last_submitted DESC LIMIT 8
  `).all();

  const proctorDuties = db.prepare(`
    SELECT e.id AS exam_id, e.title, e.start_time, e.end_time, r.name AS room_name,
           s.name AS subject_name, p.role
    FROM exam_room_proctors p
    JOIN exam_rooms r ON r.id=p.exam_room_id
    JOIN exams e ON e.id=r.exam_id
    JOIN subjects s ON s.id=e.subject_id
    WHERE p.teacher_id=? AND e.status IN ('published','running')
    ORDER BY e.start_time
  `).all(userId).map((d) => ({ ...d, window: examWindow(d) }));

  res.json({
    role, summary, active_exams: activeExams, risk_students: riskStudents,
    recent_results: recentResults, proctor_duties: proctorDuties,
  });
}));

export default router;
