import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { db } from '../db/database.js';

/** สร้าง token พร้อมบันทึกเซสชันเพื่อตรวจจับการใช้งานหลายอุปกรณ์ */
export function issueToken(user, { deviceId, ip, userAgent } = {}) {
  const tokenId = crypto.randomUUID();
  const token = jwt.sign(
    { sub: user.id, role: user.role, username: user.username, jti: tokenId },
    config.jwtSecret,
    { expiresIn: config.jwtExpires }
  );
  db.prepare(`
    INSERT INTO active_sessions (user_id, token_id, device_id, ip_address, user_agent)
    VALUES (?, ?, ?, ?, ?)
  `).run(user.id, tokenId, deviceId ?? null, ip ?? null, userAgent ?? null);
  return { token, tokenId };
}

export function revokeToken(tokenId) {
  db.prepare('UPDATE active_sessions SET revoked = 1 WHERE token_id = ?').run(tokenId);
}

export function verifyToken(token) {
  try {
    return jwt.verify(token, config.jwtSecret);
  } catch {
    return null;
  }
}

function extractToken(req) {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  if (req.cookies?.token) return req.cookies.token;
  if (req.query?.token) return String(req.query.token);
  return null;
}

/** ตรวจสอบสิทธิ์การเข้าใช้งาน */
export function authenticate(req, res, next) {
  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
  }
  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' });
  }

  const session = db.prepare('SELECT * FROM active_sessions WHERE token_id = ?').get(payload.jti);
  if (!session || session.revoked) {
    return res.status(401).json({ error: 'เซสชันถูกยกเลิก กรุณาเข้าสู่ระบบใหม่' });
  }

  const user = db.prepare(`
    SELECT id, username, role, prefix, first_name, last_name, email, phone,
           classroom_id, student_code, teacher_code, department, status,
           is_super_admin, must_change_pw
    FROM users WHERE id = ?
  `).get(payload.sub);

  if (!user) return res.status(401).json({ error: 'ไม่พบบัญชีผู้ใช้' });
  if (user.status !== 'active') {
    return res.status(403).json({ error: 'บัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ' });
  }

  db.prepare("UPDATE active_sessions SET last_seen = datetime('now') WHERE token_id = ?")
    .run(payload.jti);

  req.user = user;
  req.tokenId = payload.jti;
  req.session = session;
  next();
}

/** จำกัดสิทธิ์ตามบทบาท */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'คุณไม่มีสิทธิ์ใช้งานส่วนนี้' });
    }
    next();
  };
}

export const requireAdmin = requireRole('admin');
export const requireStaff = requireRole('admin', 'teacher');

/** บังคับเปลี่ยนรหัสผ่านก่อนใช้งานส่วนอื่น */
export function blockIfMustChangePassword(req, res, next) {
  if (req.user?.must_change_pw) {
    return res.status(428).json({
      error: 'กรุณาเปลี่ยนรหัสผ่านก่อนใช้งานระบบ',
      code: 'MUST_CHANGE_PASSWORD',
    });
  }
  next();
}

/* --------------------------- ตรวจสอบสิทธิ์รายวิชา/ข้อสอบ --------------------------- */

/** ครูที่รับผิดชอบรายวิชานี้หรือไม่ */
export function isSubjectTeacher(userId, subjectId) {
  const row = db.prepare(
    'SELECT 1 AS ok FROM subject_teachers WHERE subject_id = ? AND teacher_id = ?'
  ).get(subjectId, userId);
  return !!row;
}

/** ผู้ใช้จัดการข้อสอบฉบับนี้ได้หรือไม่ (ผู้ดูแลระบบ / ผู้สร้าง / ครูประจำวิชา) */
export function canManageExam(user, exam) {
  if (!user || !exam) return false;
  if (user.role === 'admin') return true;
  if (user.role !== 'teacher') return false;
  if (exam.created_by === user.id) return true;
  return isSubjectTeacher(user.id, exam.subject_id);
}

/** ครูคนนี้เป็นผู้คุมสอบของการสอบนี้หรือไม่ */
export function isProctorOf(userId, examId) {
  const row = db.prepare(`
    SELECT 1 AS ok
    FROM exam_room_proctors p
    JOIN exam_rooms r ON r.id = p.exam_room_id
    WHERE r.exam_id = ? AND p.teacher_id = ?
  `).get(examId, userId);
  return !!row;
}

/** สิทธิ์เฝ้าระวังการสอบ (ผู้ดูแลระบบ / เจ้าของข้อสอบ / ผู้คุมสอบ) */
export function canProctorExam(user, exam) {
  if (canManageExam(user, exam)) return true;
  return user.role === 'teacher' && isProctorOf(user.id, exam.id);
}
