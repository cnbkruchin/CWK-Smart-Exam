import express from 'express';
import { db } from '../db/database.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/error.js';
import { toInt } from '../utils/helpers.js';

const router = express.Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  const limit = Math.min(toInt(req.query.limit, 50), 200);
  const rows = db.prepare(`
    SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT ?
  `).all(req.user.id, limit);
  const unread = db.prepare(
    'SELECT COUNT(*) AS c FROM notifications WHERE user_id=? AND is_read=0'
  ).get(req.user.id).c;
  res.json({ notifications: rows, unread });
}));

router.post('/:id/read', asyncHandler(async (req, res) => {
  db.prepare('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?')
    .run(toInt(req.params.id), req.user.id);
  res.json({ message: 'ทำเครื่องหมายว่าอ่านแล้ว' });
}));

router.post('/read-all', asyncHandler(async (req, res) => {
  const info = db.prepare('UPDATE notifications SET is_read=1 WHERE user_id=? AND is_read=0')
    .run(req.user.id);
  res.json({ message: `ทำเครื่องหมายว่าอ่านแล้ว ${info.changes} รายการ` });
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  db.prepare('DELETE FROM notifications WHERE id=? AND user_id=?')
    .run(toInt(req.params.id), req.user.id);
  res.json({ message: 'ลบการแจ้งเตือนเรียบร้อย' });
}));

export default router;
