/** ที่เก็บไฟล์บนเครื่องเซิร์ฟเวอร์ (ค่าเริ่มต้น ใช้ได้ทันทีโดยไม่ต้องตั้งค่าใด ๆ) */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

export const name = 'local';
export const label = 'เก็บไฟล์บนเครื่องเซิร์ฟเวอร์';

function resolve(key) {
  // กันการหลุดออกนอกโฟลเดอร์ที่กำหนด — ปฏิเสธไปเลยแทนการแก้เส้นทางให้เงียบ ๆ
  // เพราะชื่อไฟล์ที่ถูกต้องของระบบนี้ไม่มีทางมี ".." หรือขึ้นต้นด้วยเครื่องหมาย /
  if (typeof key !== 'string' || !key.trim()) {
    throw new Error('เส้นทางไฟล์ไม่ถูกต้อง');
  }
  const normalized = path.posix.normalize(key);
  if (normalized.startsWith('/') || normalized.startsWith('..') ||
      normalized.split('/').includes('..')) {
    throw new Error('เส้นทางไฟล์ไม่ถูกต้อง');
  }

  const base = path.resolve(config.uploadDir);
  const full = path.resolve(base, normalized);
  // ตรวจซ้ำอีกชั้น เผื่อกรณีที่ยังหลุดออกนอกโฟลเดอร์ได้
  if (full !== base && !full.startsWith(base + path.sep)) {
    throw new Error('เส้นทางไฟล์ไม่ถูกต้อง');
  }
  return full;
}

export async function save(key, buffer) {
  const full = resolve(key);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, buffer);
  return { key, remote_id: key, size: buffer.length };
}

export async function read(key) {
  return fsp.readFile(resolve(key));
}

export async function remove(key) {
  try {
    await fsp.unlink(resolve(key));
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

export async function exists(key) {
  return fs.existsSync(resolve(key));
}

export async function check() {
  await fsp.mkdir(config.uploadDir, { recursive: true });
  return { ok: true, detail: config.uploadDir };
}
