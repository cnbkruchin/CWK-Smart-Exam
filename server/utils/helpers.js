import crypto from 'node:crypto';

/** สุ่มแบบกำหนดเมล็ด (mulberry32) เพื่อให้สลับข้อสอบชุดเดิมได้ผลเหมือนเดิมเสมอ */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** สลับลำดับอาร์เรย์แบบ Fisher-Yates ด้วยตัวสุ่มที่กำหนดเมล็ด */
export function shuffleSeeded(array, seed) {
  const rand = seededRandom(seed);
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function randomInt(max) {
  return crypto.randomInt(0, max);
}

/** แปลงเวลาเป็นรูปแบบ ISO ที่เก็บใน SQLite (UTC, 'YYYY-MM-DD HH:MM:SS') */
export function toSqlDate(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/** อ่านค่าเวลาจาก SQLite (ซึ่งเป็น UTC) ให้เป็น Date object ที่ถูกต้อง */
export function fromSqlDate(value) {
  if (!value) return null;
  const normalized = String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function nowSql() {
  return toSqlDate(new Date());
}

/** แปลงค่าเป็น 0/1 สำหรับเก็บใน SQLite */
export function bool(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return value ? 1 : 0;
  const s = String(value).toLowerCase();
  return ['1', 'true', 'yes', 'on', 'y'].includes(s) ? 1 : 0;
}

export function toInt(value, fallback = null) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

export function toNum(value, fallback = null) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** สร้าง CSV ที่เปิดใน Excel ภาษาไทยได้ถูกต้อง (ใส่ BOM) */
export function toCSV(rows, headers = null) {
  if (!rows.length && !headers) return '﻿';
  const cols = headers || Object.keys(rows[0]);
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.map(esc).join(',')];
  for (const row of rows) lines.push(cols.map((c) => esc(row[c])).join(','));
  return `﻿${lines.join('\r\n')}`;
}

/** อ่านไฟล์ CSV อย่างง่าย (รองรับเครื่องหมายคำพูด) */
export function parseCSV(text) {
  const clean = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (inQuotes) {
      if (c === '"') {
        if (clean[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const nonEmpty = rows.filter((r) => r.some((f) => String(f).trim() !== ''));
  if (!nonEmpty.length) return [];
  const headers = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = (r[i] ?? '').trim(); });
    return obj;
  });
}

/** ลายนิ้วมืออุปกรณ์อย่างง่ายจาก header */
export function deviceFingerprint(req) {
  const raw = `${req.headers['user-agent'] || ''}|${req.headers['accept-language'] || ''}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32);
}

export function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || null;
}

/** ตรวจว่า IP อยู่ในรายการที่อนุญาตหรือไม่ (เทียบแบบขึ้นต้นด้วย) */
export function ipAllowed(ip, allowlist) {
  if (!allowlist || !String(allowlist).trim()) return true;
  if (!ip) return false;
  const normalized = String(ip).replace('::ffff:', '');
  return String(allowlist)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .some((prefix) => normalized.startsWith(prefix));
}
