#!/usr/bin/env node
/**
 * สำรองฐานข้อมูลจากบรรทัดคำสั่ง
 *   node scripts/backup.js [ที่อยู่ไฟล์ปลายทาง]
 * แนะนำให้ตั้งเป็นงานอัตโนมัติ (cron) เช่น ทุกวันเวลา 02:00 น.
 *   0 2 * * * cd /path/to/CWK-Smart-Exam && node scripts/backup.js
 */
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../server/db/database.js';
import { config } from '../server/config.js';

const dir = path.join(config.dataDir, 'backups');
fs.mkdirSync(dir, { recursive: true });

const target = process.argv[2] ||
  path.join(dir, `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);

await db.backup(target);
const size = fs.statSync(target).size;
console.log(`สำรองฐานข้อมูลเรียบร้อย: ${target} (${(size / 1048576).toFixed(2)} MB)`);

// เก็บไฟล์สำรองย้อนหลังไม่เกิน 30 ไฟล์
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort();
if (files.length > 30) {
  for (const f of files.slice(0, files.length - 30)) {
    fs.unlinkSync(path.join(dir, f));
    console.log(`ลบไฟล์สำรองเก่า: ${f}`);
  }
}
db.close();
