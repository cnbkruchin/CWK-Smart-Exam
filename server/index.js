import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import helmet from 'helmet';
import compression from 'compression';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';

import { config } from './config.js';
import { initSchema, db } from './db/database.js';
import { notFound, errorHandler } from './middleware/error.js';
import { initRealtime } from './realtime/index.js';
import { autoSubmitExpired, detectDisconnected } from './services/attemptService.js';
import { publishScheduledResults } from './services/examService.js';

import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import classroomRoutes from './routes/classrooms.js';
import subjectRoutes from './routes/subjects.js';
import examRoutes from './routes/exams.js';
import questionRoutes from './routes/questions.js';
import roomRoutes from './routes/rooms.js';
import attemptRoutes from './routes/attempts.js';
import proctorRoutes from './routes/proctor.js';
import analysisRoutes from './routes/analysis.js';
import announcementRoutes from './routes/announcements.js';
import notificationRoutes from './routes/notifications.js';
import settingsRoutes from './routes/settings.js';
import dashboardRoutes from './routes/dashboard.js';

initSchema();

const app = express();
app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'", 'ws:', 'wss:'],
      mediaSrc: ["'self'", 'blob:'],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));
app.use(compression());
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

// จำกัดอัตราการเรียก API เพื่อป้องกันการยิงถล่ม
app.use('/api', rateLimit({
  windowMs: 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'มีการเรียกใช้งานถี่เกินไป กรุณารอสักครู่' },
}));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', name: 'CWK Smart Exam', time: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/classrooms', classroomRoutes);
app.use('/api/subjects', subjectRoutes);
app.use('/api/exams/:examId/questions', questionRoutes);
app.use('/api/exams/:examId/rooms', roomRoutes);
app.use('/api/exams', examRoutes);
app.use('/api/attempts', attemptRoutes);
app.use('/api/proctor', proctorRoutes);
app.use('/api/analysis', analysisRoutes);
app.use('/api/announcements', announcementRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/dashboard', dashboardRoutes);

// ไฟล์ที่อัปโหลด (ภาพประกอบข้อสอบ / ภาพจากกล้อง) — เข้าถึงได้เฉพาะผู้มีสิทธิ์
app.use('/uploads', (req, res, next) => {
  const token = req.query.token || req.cookies?.token ||
    (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null);
  if (!token) return res.status(401).send('unauthorized');
  next();
}, express.static(config.uploadDir, { maxAge: '1h' }));

app.use(express.static(config.publicDir, { extensions: ['html'], maxAge: '1h' }));

// เส้นทางฝั่งหน้าเว็บ (SPA) — ส่ง index.html ให้ทุกเส้นทางที่ไม่ใช่ API
app.get(/^(?!\/api|\/uploads).*/, (req, res, next) => {
  const indexFile = path.join(config.publicDir, 'index.html');
  if (!fs.existsSync(indexFile)) return next();
  res.sendFile(indexFile);
});

app.use('/api', notFound);
app.use(errorHandler);

const server = http.createServer(app);
initRealtime(server);

/** งานเบื้องหลัง : ส่งข้อสอบอัตโนมัติเมื่อหมดเวลา / ตรวจการขาดการเชื่อมต่อ / ประกาศผลตามกำหนด */
const BACKGROUND_INTERVAL_MS = 20000;
const backgroundTimer = setInterval(() => {
  try {
    autoSubmitExpired();
    detectDisconnected(90);
    publishScheduledResults();
  } catch (err) {
    console.error('[background] ทำงานผิดพลาด:', err.message);
  }
}, BACKGROUND_INTERVAL_MS);
backgroundTimer.unref?.();

server.listen(config.port, config.host, () => {
  console.log('');
  console.log('  ╔══════════════════════════════════════════════════════╗');
  console.log('  ║              CWK Smart Exam                          ║');
  console.log('  ║   ระบบทดสอบออนไลน์สำหรับโรงเรียนมัธยมศึกษา            ║');
  console.log('  ╚══════════════════════════════════════════════════════╝');
  console.log(`  เปิดใช้งานที่ : http://localhost:${config.port}`);
  console.log(`  ฐานข้อมูล     : ${config.dbFile}`);
  console.log(`  โหมด          : ${config.env}`);
  console.log('');
});

function shutdown(signal) {
  console.log(`\n[server] ได้รับสัญญาณ ${signal} กำลังปิดระบบ...`);
  clearInterval(backgroundTimer);
  server.close(() => {
    try { db.close(); } catch { /* ignore */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 8000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

export { app, server };
