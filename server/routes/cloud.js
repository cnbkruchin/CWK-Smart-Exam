/**
 * เส้นทางจัดการการเชื่อมต่อคลาวด์ : สถานะ การสำรองข้อมูล และการกู้คืน
 */
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, audit } from '../db/database.js';
import { config } from '../config.js';
import { authenticate, requireAdmin } from '../middleware/auth.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import { clientIp, toInt } from '../utils/helpers.js';
import * as storage from '../storage/index.js';
import * as sync from '../cloud/sync.js';
import { credentialsAvailable, getProjectId } from '../cloud/googleAuth.js';

const router = express.Router();

/**
 * สถานะคลาวด์แบบย่อ — ใช้แสดงไฟสถานะออนไลน์/ออฟไลน์ในหน้าเว็บ
 * ผู้ใช้ทุกบทบาทเรียกได้ เพราะต้องรู้ว่าเซิร์ฟเวอร์ยังติดต่อได้หรือไม่
 */
router.get('/ping', asyncHandler(async (req, res) => {
  res.json({
    server: 'online',
    time: new Date().toISOString(),
    cloud: sync.isEnabled()
      ? { enabled: true, online: sync.status().online, pending: sync.status().pending }
      : { enabled: false },
  });
}));

router.use(authenticate);

/** สถานะโดยละเอียด (เฉพาะผู้ดูแลระบบ) */
router.get('/status', requireAdmin, asyncHandler(async (req, res) => {
  const [storageStatus, hasCredentials, projectId] = await Promise.all([
    storage.status(),
    credentialsAvailable().catch(() => false),
    getProjectId().catch(() => null),
  ]);

  res.json({
    credentials: {
      configured: hasCredentials,
      project_id: projectId,
    },
    database_sync: sync.status(),
    storage: storageStatus,
    available_drivers: storage.availableDrivers(),
  });
}));

/** ทดสอบการเชื่อมต่อคลาวด์ */
router.post('/test', requireAdmin, asyncHandler(async (req, res) => {
  const result = { firestore: null, storage: null };

  if (sync.isEnabled()) {
    result.firestore = await sync.checkConnection();
  } else {
    result.firestore = { enabled: false, message: 'ยังไม่ได้เปิดการสำรองข้อมูลขึ้นคลาวด์' };
  }
  result.storage = await storage.status();

  audit(req.user.id, 'cloud_test', 'system', null, result, clientIp(req));
  res.json(result);
}));

/** สั่งสำรองข้อมูลที่ค้างในคิวขึ้นคลาวด์ทันที */
router.post('/sync', requireAdmin, asyncHandler(async (req, res) => {
  if (!sync.isEnabled()) throw new AppError('ยังไม่ได้เปิดการสำรองข้อมูลขึ้นคลาวด์ (CLOUD_SYNC=on)', 400);
  const result = await sync.syncNow({ limit: toInt(req.body?.limit, 900) });
  if (result.error) throw new AppError(`สำรองข้อมูลไม่สำเร็จ: ${result.error}`, 502);
  audit(req.user.id, 'cloud_sync', 'system', null, result, clientIp(req));
  res.json({ message: `ส่งข้อมูลขึ้นคลาวด์แล้ว ${result.pushed} รายการ (คงเหลือในคิว ${result.pending})`, ...result });
}));

/** ส่งข้อมูลทั้งระบบขึ้นคลาวด์ใหม่ทั้งชุด */
router.post('/snapshot', requireAdmin, asyncHandler(async (req, res) => {
  if (!sync.isEnabled()) throw new AppError('ยังไม่ได้เปิดการสำรองข้อมูลขึ้นคลาวด์ (CLOUD_SYNC=on)', 400);
  const summary = await sync.snapshotAll();
  const total = Object.values(summary).reduce((a, b) => a + b, 0);
  audit(req.user.id, 'cloud_snapshot', 'system', null, { total }, clientIp(req));
  res.json({ message: `ส่งข้อมูลขึ้นคลาวด์ครบทั้งระบบ ${total} รายการ`, summary, total });
}));

/** กู้คืนข้อมูลจากคลาวด์ */
router.post('/restore', requireAdmin, asyncHandler(async (req, res) => {
  if (!sync.isEnabled()) throw new AppError('ยังไม่ได้เปิดการสำรองข้อมูลขึ้นคลาวด์ (CLOUD_SYNC=on)', 400);
  if (req.body?.confirm !== 'RESTORE') {
    throw new AppError('การกู้คืนจะเขียนทับข้อมูลในเครื่อง กรุณายืนยันด้วยคำว่า RESTORE', 400);
  }

  // สำรองฐานข้อมูลปัจจุบันไว้ก่อนเสมอ เผื่อต้องย้อนกลับ
  const dir = path.join(config.dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const safety = path.join(dir, `before-restore-${Date.now()}.db`);
  await db.backup(safety);

  const summary = await sync.restoreFromCloud({ truncate: !!req.body?.truncate });
  const total = Object.values(summary).reduce((a, b) => a + b, 0);
  audit(req.user.id, 'cloud_restore', 'system', null, { total }, clientIp(req));
  res.json({
    message: `กู้คืนข้อมูลจากคลาวด์แล้ว ${total} รายการ`,
    summary, total,
    safety_backup: path.basename(safety),
  });
}));

/** ย้ายไฟล์ที่ยังค้างในเครื่องขึ้นคลาวด์ */
router.post('/storage/migrate', requireAdmin, asyncHandler(async (req, res) => {
  const result = await storage.migratePending({ limit: toInt(req.body?.limit, 200) });
  audit(req.user.id, 'storage_migrate', 'system', null, result, clientIp(req));
  res.json({ message: `ย้ายไฟล์ขึ้นคลาวด์แล้ว ${result.moved} ไฟล์`, ...result });
}));

/** สำรองฐานข้อมูลขึ้นคลาวด์ */
router.post('/backup', requireAdmin, asyncHandler(async (req, res) => {
  const dir = path.join(config.dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const filename = `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
  const local = path.join(dir, filename);
  await db.backup(local);

  const buffer = fs.readFileSync(local);
  const key = path.posix.join('backups', filename);
  const saved = await storage.save(key, buffer, { contentType: 'application/x-sqlite3' });

  audit(req.user.id, 'cloud_backup', 'system', null, { filename, driver: saved.driver }, clientIp(req));
  res.json({
    message: saved.fallback
      ? `สำรองฐานข้อมูลลงเครื่องแล้ว แต่อัปโหลดขึ้นคลาวด์ไม่สำเร็จ (${saved.error})`
      : `สำรองฐานข้อมูลขึ้น ${storage.driverLabel()} เรียบร้อย`,
    filename,
    size_mb: Number((buffer.length / 1048576).toFixed(2)),
    driver: saved.driver,
    uploaded: !saved.fallback,
  });
}));

export default router;
