import express from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { db, audit, getSetting } from '../db/database.js';
import { config } from '../config.js';
import { issueToken, revokeToken, authenticate } from '../middleware/auth.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import { clientIp, deviceFingerprint, fromSqlDate, nowSql } from '../utils/helpers.js';
import { fullName } from '../utils/thai.js';

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'พยายามเข้าสู่ระบบบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่' },
});

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    prefix: user.prefix,
    first_name: user.first_name,
    last_name: user.last_name,
    full_name: fullName(user),
    email: user.email,
    phone: user.phone,
    student_code: user.student_code,
    teacher_code: user.teacher_code,
    classroom_id: user.classroom_id,
    department: user.department,
    is_super_admin: !!user.is_super_admin,
    must_change_pw: !!user.must_change_pw,
  };
}

/** เข้าสู่ระบบ */
router.post('/login', loginLimiter, asyncHandler(async (req, res) => {
  const { username, password, device_id: deviceId } = req.body || {};
  if (!username || !password) throw new AppError('กรุณากรอกชื่อผู้ใช้และรหัสผ่าน', 400);

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username).trim());
  const ip = clientIp(req);

  if (!user) {
    audit(null, 'login_failed', 'user', null, { username }, ip);
    throw new AppError('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง', 401);
  }

  // บัญชีถูกล็อกชั่วคราวจากการกรอกรหัสผิดหลายครั้ง
  if (user.locked_until) {
    const until = fromSqlDate(user.locked_until);
    if (until && until > new Date()) {
      const mins = Math.ceil((until - new Date()) / 60000);
      throw new AppError(`บัญชีถูกล็อกชั่วคราว กรุณารออีก ${mins} นาที`, 423);
    }
  }

  if (user.status !== 'active') {
    throw new AppError('บัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ', 403);
  }

  const ok = await bcrypt.compare(String(password), user.password_hash);
  if (!ok) {
    const failed = user.failed_logins + 1;
    const shouldLock = failed >= config.maxFailedLogins;
    db.prepare(`
      UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?
    `).run(
      shouldLock ? 0 : failed,
      shouldLock ? new Date(Date.now() + config.lockMinutes * 60000).toISOString().slice(0, 19).replace('T', ' ') : null,
      user.id
    );
    audit(user.id, 'login_failed', 'user', user.id, { attempt: failed }, ip);
    if (shouldLock) {
      throw new AppError(
        `กรอกรหัสผ่านผิดเกิน ${config.maxFailedLogins} ครั้ง บัญชีถูกล็อก ${config.lockMinutes} นาที`, 423
      );
    }
    throw new AppError('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง', 401);
  }

  db.prepare(`
    UPDATE users SET failed_logins = 0, locked_until = NULL,
                     last_login_at = datetime('now'), last_login_ip = ?
    WHERE id = ?
  `).run(ip, user.id);

  const { token, tokenId } = issueToken(user, {
    deviceId: deviceId || deviceFingerprint(req),
    ip,
    userAgent: req.headers['user-agent'],
  });

  audit(user.id, 'login', 'user', user.id, null, ip);

  res.json({
    token,
    token_id: tokenId,
    user: publicUser(user),
    system: {
      school_name: getSetting('school_name'),
      system_name: getSetting('system_name'),
      academic_year: getSetting('academic_year'),
      semester: getSetting('semester'),
    },
  });
}));

/** ออกจากระบบ */
router.post('/logout', authenticate, asyncHandler(async (req, res) => {
  revokeToken(req.tokenId);
  audit(req.user.id, 'logout', 'user', req.user.id, null, clientIp(req));
  res.json({ message: 'ออกจากระบบเรียบร้อย' });
}));

/** ข้อมูลผู้ใช้ปัจจุบัน */
router.get('/me', authenticate, asyncHandler(async (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  let classroom = null;
  if (user.classroom_id) {
    classroom = db.prepare('SELECT id, name, grade_level, academic_year FROM classrooms WHERE id = ?')
      .get(user.classroom_id);
  }
  const unread = db.prepare(
    'SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0'
  ).get(user.id).c;

  res.json({
    user: { ...publicUser(user), classroom },
    unread_notifications: unread,
    system: {
      school_name: getSetting('school_name'),
      system_name: getSetting('system_name'),
      academic_year: getSetting('academic_year'),
      semester: getSetting('semester'),
    },
  });
}));

/** เปลี่ยนรหัสผ่านตนเอง */
router.post('/change-password', authenticate, asyncHandler(async (req, res) => {
  const { current_password: current, new_password: next } = req.body || {};
  const minLen = Number(getSetting('min_password_length', '8'));
  if (!next || String(next).length < minLen) {
    throw new AppError(`รหัสผ่านใหม่ต้องมีอย่างน้อย ${minLen} ตัวอักษร`, 400);
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const ok = await bcrypt.compare(String(current || ''), user.password_hash);
  if (!ok) throw new AppError('รหัสผ่านเดิมไม่ถูกต้อง', 400);
  if (await bcrypt.compare(String(next), user.password_hash)) {
    throw new AppError('รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม', 400);
  }

  const hash = await bcrypt.hash(String(next), config.bcryptRounds);
  db.prepare(`
    UPDATE users SET password_hash = ?, must_change_pw = 0, updated_at = datetime('now')
    WHERE id = ?
  `).run(hash, user.id);

  // ยกเลิกเซสชันอื่นทั้งหมดเพื่อความปลอดภัย
  db.prepare('UPDATE active_sessions SET revoked = 1 WHERE user_id = ? AND token_id != ?')
    .run(user.id, req.tokenId);

  audit(user.id, 'change_password', 'user', user.id, null, clientIp(req));
  res.json({ message: 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว' });
}));

/** เซสชันที่ยังใช้งานอยู่ของตนเอง */
router.get('/sessions', authenticate, asyncHandler(async (req, res) => {
  const rows = db.prepare(`
    SELECT id, device_id, ip_address, user_agent, created_at, last_seen, revoked
    FROM active_sessions WHERE user_id = ? ORDER BY last_seen DESC LIMIT 50
  `).all(req.user.id);
  res.json({ sessions: rows, current_token_id: req.tokenId });
}));

/** ออกจากระบบทุกอุปกรณ์ */
router.post('/logout-all', authenticate, asyncHandler(async (req, res) => {
  db.prepare('UPDATE active_sessions SET revoked = 1 WHERE user_id = ?').run(req.user.id);
  audit(req.user.id, 'logout_all', 'user', req.user.id, null, clientIp(req));
  res.json({ message: 'ออกจากระบบทุกอุปกรณ์เรียบร้อย' });
}));

export { publicUser };
export default router;
