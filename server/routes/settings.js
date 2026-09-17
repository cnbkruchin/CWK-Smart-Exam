import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, audit, getSettings, setSetting } from '../db/database.js';
import { config, VIOLATION_RULES, RISK_LEVELS } from '../config.js';
import { authenticate, requireAdmin } from '../middleware/auth.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import { clientIp, toInt } from '../utils/helpers.js';
import { GRADE_LEVELS, LEARNING_AREAS, BLOOM_LEVELS, currentAcademicYear } from '../utils/thai.js';

const router = express.Router();

/** ข้อมูลระบบสำหรับหน้าเข้าสู่ระบบ (ไม่ต้องยืนยันตัวตน) */
router.get('/public', asyncHandler(async (req, res) => {
  const s = getSettings();
  res.json({
    school_name: s.school_name,
    system_name: s.system_name,
    academic_year: s.academic_year,
    semester: s.semester,
    logo_url: s.logo_url,
  });
}));

router.use(authenticate);

/** ค่าคงที่ที่ส่วนหน้าใช้ */
router.get('/constants', asyncHandler(async (req, res) => {
  res.json({
    grade_levels: GRADE_LEVELS,
    learning_areas: LEARNING_AREAS,
    bloom_levels: BLOOM_LEVELS,
    current_academic_year: currentAcademicYear(),
    violation_rules: VIOLATION_RULES,
    risk_levels: RISK_LEVELS.map((l) => ({ ...l, max: l.max === Infinity ? null : l.max })),
    exam_types: [
      { value: 'pretest', label: 'ทดสอบก่อนเรียน' },
      { value: 'quiz', label: 'ทดสอบย่อย' },
      { value: 'midterm', label: 'สอบกลางภาค' },
      { value: 'final', label: 'สอบปลายภาค' },
      { value: 'posttest', label: 'ทดสอบหลังเรียน' },
      { value: 'standardized', label: 'ข้อสอบมาตรฐาน' },
    ],
    result_policies: [
      { value: 'immediate', label: 'ประกาศผลทันทีหลังส่งข้อสอบ' },
      { value: 'scheduled', label: 'ประกาศผลตามเวลาที่กำหนด' },
      { value: 'manual', label: 'ครูกดประกาศผลเอง' },
      { value: 'never', label: 'ไม่ประกาศผลให้นักเรียน' },
    ],
  });
}));

router.get('/', requireAdmin, asyncHandler(async (req, res) => {
  res.json({ settings: getSettings() });
}));

router.put('/', requireAdmin, asyncHandler(async (req, res) => {
  const updates = req.body || {};
  const allowed = new Set(Object.keys(getSettings()));
  const applied = [];
  for (const [key, value] of Object.entries(updates)) {
    if (!allowed.has(key)) continue;
    setSetting(key, value, req.user.id);
    applied.push(key);
  }
  audit(req.user.id, 'update_settings', 'settings', null, applied, clientIp(req));
  res.json({ settings: getSettings(), message: `บันทึกการตั้งค่า ${applied.length} รายการ` });
}));

/** บันทึกการใช้งานระบบ */
router.get('/audit-logs', requireAdmin, asyncHandler(async (req, res) => {
  const limit = Math.min(toInt(req.query.limit, 100), 1000);
  const action = req.query.action;
  const userId = toInt(req.query.user_id);
  const where = [];
  const params = [];
  if (action) { where.push('a.action = ?'); params.push(action); }
  if (userId) { where.push('a.user_id = ?'); params.push(userId); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const rows = db.prepare(`
    SELECT a.*, u.username, (u.prefix || u.first_name || ' ' || u.last_name) AS user_name, u.role
    FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id
    ${whereSql} ORDER BY a.created_at DESC LIMIT ?
  `).all(...params, limit);
  res.json({ logs: rows });
}));

/** สำรองฐานข้อมูล */
router.post('/backup', requireAdmin, asyncHandler(async (req, res) => {
  const dir = path.join(config.dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const filename = `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
  const target = path.join(dir, filename);
  await db.backup(target);
  audit(req.user.id, 'backup_db', 'system', null, { filename }, clientIp(req));
  res.json({ message: 'สำรองฐานข้อมูลเรียบร้อย', filename, path: target });
}));

router.get('/backups', requireAdmin, asyncHandler(async (req, res) => {
  const dir = path.join(config.dataDir, 'backups');
  if (!fs.existsSync(dir)) return res.json({ backups: [] });
  const files = fs.readdirSync(dir)
    .filter((f) => f.endsWith('.db'))
    .map((f) => {
      const stat = fs.statSync(path.join(dir, f));
      return { filename: f, size: stat.size, created_at: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  res.json({ backups: files });
}));

/** สถานะระบบ */
router.get('/health', requireAdmin, asyncHandler(async (req, res) => {
  const counts = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM classrooms) AS classrooms,
      (SELECT COUNT(*) FROM subjects) AS subjects,
      (SELECT COUNT(*) FROM exams) AS exams,
      (SELECT COUNT(*) FROM questions) AS questions,
      (SELECT COUNT(*) FROM attempts) AS attempts,
      (SELECT COUNT(*) FROM violations) AS violations,
      (SELECT COUNT(*) FROM active_sessions WHERE revoked=0) AS active_sessions
  `).get();
  const dbSize = fs.existsSync(config.dbFile) ? fs.statSync(config.dbFile).size : 0;
  res.json({
    counts,
    database: { file: path.basename(config.dbFile), size_bytes: dbSize },
    server: {
      node_version: process.version,
      uptime_sec: Math.floor(process.uptime()),
      memory_mb: Math.round(process.memoryUsage().rss / 1048576),
      timezone: config.timezone,
    },
  });
}));

export default router;
