/**
 * ชั้นสื่อสารเวลาจริง (Socket.IO)
 * - ห้อง `exam:<id>`     : ผู้คุมสอบ/ผู้ดูแลระบบ เฝ้าดูสถานะการสอบ
 * - ห้อง `attempt:<id>`  : นักเรียนที่กำลังสอบ รับคำสั่งจากผู้คุมสอบ
 * - ห้อง `user:<id>`     : แจ้งเตือนรายบุคคล
 * - ห้อง `board`         : บอร์ดประกาศของระบบ
 */
import { Server } from 'socket.io';
import { verifyToken } from '../middleware/auth.js';
import { db } from '../db/database.js';
import { canProctorExam } from '../middleware/auth.js';

let io = null;

export function initRealtime(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: true, credentials: true },
    pingInterval: 20000,
    pingTimeout: 25000,
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    const payload = token ? verifyToken(String(token)) : null;
    if (!payload) return next(new Error('unauthorized'));

    const session = db.prepare('SELECT * FROM active_sessions WHERE token_id=?').get(payload.jti);
    if (!session || session.revoked) return next(new Error('session_revoked'));

    const user = db.prepare(
      'SELECT id, username, role, prefix, first_name, last_name, classroom_id FROM users WHERE id=?'
    ).get(payload.sub);
    if (!user) return next(new Error('unauthorized'));

    socket.user = user;
    socket.tokenId = payload.jti;
    next();
  });

  io.on('connection', (socket) => {
    const { user } = socket;
    socket.join(`user:${user.id}`);
    socket.join('board');
    if (user.role === 'admin') socket.join('admins');

    /** ผู้คุมสอบเข้าเฝ้าดูการสอบ */
    socket.on('proctor:watch', (examId, ack) => {
      const exam = db.prepare('SELECT * FROM exams WHERE id=?').get(examId);
      if (!exam) return ack?.({ ok: false, error: 'ไม่พบข้อสอบ' });
      if (!canProctorExam(user, exam)) return ack?.({ ok: false, error: 'ไม่มีสิทธิ์เฝ้าดูการสอบนี้' });
      socket.join(`exam:${examId}`);
      ack?.({ ok: true });
    });

    socket.on('proctor:unwatch', (examId) => socket.leave(`exam:${examId}`));

    /** นักเรียนเข้าห้องรับคำสั่งระหว่างสอบ */
    socket.on('attempt:join', (attemptId, ack) => {
      const attempt = db.prepare('SELECT * FROM attempts WHERE id=?').get(attemptId);
      if (!attempt) return ack?.({ ok: false, error: 'ไม่พบข้อมูลการสอบ' });
      if (attempt.student_id !== user.id) return ack?.({ ok: false, error: 'ไม่มีสิทธิ์เข้าถึง' });
      socket.join(`attempt:${attemptId}`);
      ack?.({ ok: true });
    });

    socket.on('disconnect', () => { /* ไม่ต้องทำอะไรเป็นพิเศษ */ });
  });

  return io;
}

export function getIO() {
  return io;
}

function emit(room, event, payload) {
  if (io) io.to(room).emit(event, payload);
}

/** แจ้งความเคลื่อนไหวของผู้เข้าสอบไปยังกระดานผู้คุมสอบ */
export function emitExamEvent(examId, event, payload) {
  emit(`exam:${examId}`, event, payload);
}

/** ส่งคำสั่งถึงนักเรียนที่กำลังสอบ */
export function emitToAttempt(attemptId, event, payload) {
  emit(`attempt:${attemptId}`, event, payload);
}

/** แจ้งเตือนรายบุคคล */
export function emitToUser(userId, event, payload) {
  emit(`user:${userId}`, event, payload);
}

/** ประกาศบนบอร์ดแจ้งเตือนของระบบ */
export function emitAnnouncement(announcement) {
  emit('board', 'announcement:new', announcement);
}

/** แจ้งผู้ดูแลระบบทุกคน */
export function emitToAdmins(event, payload) {
  emit('admins', event, payload);
}
