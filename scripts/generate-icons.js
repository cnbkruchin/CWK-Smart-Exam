#!/usr/bin/env node
/**
 * สร้างไอคอนของแอป (PWA) เป็นไฟล์ PNG โดยไม่ต้องใช้ไลบรารีประมวลผลภาพใด ๆ
 *   node scripts/generate-icons.js
 * ไอคอนเป็นรูปกระดาษคำตอบพร้อมเครื่องหมายถูก บนพื้นไล่สีประจำระบบ
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const OUT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');

/* ------------------------------ ตัวเขียนไฟล์ PNG ------------------------------ */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, crc]);
}

/** สร้างไฟล์ PNG จากข้อมูลสี RGBA */
function encodePng(width, height, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;    // ความลึกสี 8 บิต
  header[9] = 6;    // RGBA
  header[10] = 0; header[11] = 0; header[12] = 0;

  // ใส่ไบต์ filter (0) หน้าทุกแถว
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ------------------------------ เครื่องมือวาดภาพ ------------------------------ */

function createCanvas(size) {
  return { size, data: Buffer.alloc(size * size * 4) };
}

/** คืนค่าสี ณ จุดหนึ่ง รองรับทั้งสีคงที่และฟังก์ชันไล่สี */
const resolveColor = (color, x, y) => (typeof color === 'function' ? color(x, y) : color);

/** ผสมสีลงบนจุดภาพ (รองรับความโปร่งใสเพื่อให้ขอบเรียบ) */
function blend(canvas, x, y, color, alpha) {
  if (alpha <= 0 || x < 0 || y < 0 || x >= canvas.size || y >= canvas.size) return;
  const [r, g, b] = resolveColor(color, x, y);
  const i = (y * canvas.size + x) * 4;
  const a = Math.min(1, alpha);
  const existing = canvas.data[i + 3] / 255;
  const outA = a + existing * (1 - a);
  if (outA === 0) return;
  for (let c = 0; c < 3; c++) {
    const src = [r, g, b][c];
    const dst = canvas.data[i + c];
    canvas.data[i + c] = Math.round((src * a + dst * existing * (1 - a)) / outA);
  }
  canvas.data[i + 3] = Math.round(outA * 255);
}

/** ระยะจากจุดถึงสี่เหลี่ยมมุมมน (ค่าติดลบ = อยู่ด้านใน) */
function roundedRectDistance(x, y, left, top, right, bottom, radius) {
  const cx = Math.max(left + radius, Math.min(x, right - radius));
  const cy = Math.max(top + radius, Math.min(y, bottom - radius));
  const dx = x - cx;
  const dy = y - cy;
  return Math.hypot(dx, dy) - radius;
}

function fillRoundedRect(canvas, left, top, right, bottom, radius, colorAt) {
  for (let y = Math.floor(top) - 2; y <= Math.ceil(bottom) + 2; y++) {
    for (let x = Math.floor(left) - 2; x <= Math.ceil(right) + 2; x++) {
      const d = roundedRectDistance(x + 0.5, y + 0.5, left, top, right, bottom, radius);
      // ไล่ความโปร่งใสที่ขอบ 1 จุดภาพ เพื่อให้เส้นขอบดูเรียบ
      const alpha = d <= -0.5 ? 1 : d >= 0.5 ? 0 : 0.5 - d;
      if (alpha > 0) blend(canvas, x, y, colorAt, alpha);
    }
  }
}

/** วาดเส้นหนาระหว่างสองจุด */
function drawLine(canvas, x1, y1, x2, y2, width, color) {
  const minX = Math.floor(Math.min(x1, x2) - width);
  const maxX = Math.ceil(Math.max(x1, x2) + width);
  const minY = Math.floor(Math.min(y1, y2) - width);
  const maxY = Math.ceil(Math.max(y1, y2) + width);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      let t = lengthSq ? ((px - x1) * dx + (py - y1) * dy) / lengthSq : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)) - width / 2;
      const alpha = d <= -0.5 ? 1 : d >= 0.5 ? 0 : 0.5 - d;
      if (alpha > 0) blend(canvas, x, y, color, alpha);
    }
  }
}

function drawCircle(canvas, cx, cy, radius, color) {
  for (let y = Math.floor(cy - radius) - 2; y <= Math.ceil(cy + radius) + 2; y++) {
    for (let x = Math.floor(cx - radius) - 2; x <= Math.ceil(cx + radius) + 2; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - radius;
      const alpha = d <= -0.5 ? 1 : d >= 0.5 ? 0 : 0.5 - d;
      if (alpha > 0) blend(canvas, x, y, color, alpha);
    }
  }
}

/* ------------------------------ รูปแบบไอคอน ------------------------------ */

const BRAND_TOP = [29, 78, 216];      // #1d4ed8
const BRAND_BOTTOM = [8, 145, 178];   // #0891b2
const WHITE = [255, 255, 255];
const INK = [148, 163, 184];
const GREEN = [22, 163, 74];

/**
 * @param {number} size ขนาดภาพ
 * @param {boolean} maskable เว้นขอบให้ระบบปฏิบัติการครอบรูปได้ (safe zone)
 */
function renderIcon(size, { maskable = false } = {}) {
  const canvas = createCanvas(size);
  const gradient = (x, y) => {
    const t = y / size;
    return [
      Math.round(BRAND_TOP[0] + (BRAND_BOTTOM[0] - BRAND_TOP[0]) * t),
      Math.round(BRAND_TOP[1] + (BRAND_BOTTOM[1] - BRAND_TOP[1]) * t),
      Math.round(BRAND_TOP[2] + (BRAND_BOTTOM[2] - BRAND_TOP[2]) * t),
    ];
  };

  // พื้นหลัง : ไอคอนแบบ maskable ต้องเต็มกรอบ ส่วนแบบปกติเป็นสี่เหลี่ยมมุมมน
  if (maskable) {
    fillRoundedRect(canvas, 0, 0, size, size, 0, gradient);
  } else {
    fillRoundedRect(canvas, 0, 0, size, size, size * 0.22, gradient);
  }

  // สัดส่วนของกระดาษคำตอบ (ย่อลงสำหรับ maskable เพื่อให้อยู่ในพื้นที่ปลอดภัย)
  const scale = maskable ? 0.62 : 0.78;
  const paperW = size * 0.46 * (scale / 0.78);
  const paperH = size * 0.56 * (scale / 0.78);
  const left = (size - paperW) / 2;
  const top = (size - paperH) / 2 - size * 0.03;

  fillRoundedRect(canvas, left, top, left + paperW, top + paperH, size * 0.045, () => WHITE);

  // บรรทัดข้อความบนกระดาษ
  const lineWidth = Math.max(2, size * 0.028);
  const startY = top + paperH * 0.24;
  const gap = paperH * 0.17;
  for (let i = 0; i < 3; i++) {
    const y = startY + gap * i;
    const lineRight = left + paperW * (i === 2 ? 0.52 : 0.76);
    drawLine(canvas, left + paperW * 0.18, y, lineRight, y, lineWidth, INK);
  }

  // เครื่องหมายถูกในวงกลมสีเขียว มุมขวาล่าง
  const badgeR = size * (maskable ? 0.115 : 0.145);
  const bx = left + paperW * 0.98;
  const by = top + paperH * 0.95;
  drawCircle(canvas, bx, by, badgeR + size * 0.022, () => WHITE);
  drawCircle(canvas, bx, by, badgeR, GREEN);

  const checkWidth = Math.max(2, badgeR * 0.26);
  drawLine(canvas, bx - badgeR * 0.42, by + badgeR * 0.03,
    bx - badgeR * 0.1, by + badgeR * 0.36, checkWidth, WHITE);
  drawLine(canvas, bx - badgeR * 0.1, by + badgeR * 0.36,
    bx + badgeR * 0.45, by - badgeR * 0.36, checkWidth, WHITE);

  return encodePng(size, size, canvas.data);
}

/* ------------------------------ สร้างไฟล์ทั้งหมด ------------------------------ */

fs.mkdirSync(OUT_DIR, { recursive: true });

const targets = [
  { file: 'icon-192.png', size: 192 },
  { file: 'icon-256.png', size: 256 },
  { file: 'icon-384.png', size: 384 },
  { file: 'icon-512.png', size: 512 },
  { file: 'icon-maskable-192.png', size: 192, maskable: true },
  { file: 'icon-maskable-512.png', size: 512, maskable: true },
  { file: 'apple-touch-icon.png', size: 180 },
  { file: 'favicon-32.png', size: 32 },
];

for (const target of targets) {
  const png = renderIcon(target.size, { maskable: target.maskable });
  fs.writeFileSync(path.join(OUT_DIR, target.file), png);
  console.log(`สร้าง ${target.file} (${target.size}×${target.size}, ${(png.length / 1024).toFixed(1)} KB)`);
}
console.log(`\nสร้างไอคอนครบ ${targets.length} ไฟล์ ที่ ${OUT_DIR}`);
