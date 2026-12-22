#!/usr/bin/env node
/**
 * ============================================================================
 *  ติดตั้งระบบอัตโนมัติด้วยคำสั่งเดียว
 * ----------------------------------------------------------------------------
 *    npm run setup                 ติดตั้งพร้อมข้อมูลตัวอย่างสำหรับทดลองใช้งาน
 *    npm run setup -- --production ติดตั้งสำหรับใช้งานจริง (ไม่ใส่ข้อมูลตัวอย่าง)
 *    npm run setup -- --school="โรงเรียนของเรา" --port=8080
 *
 *  ขั้นตอนที่ทำให้อัตโนมัติ
 *    1. ตรวจรุ่นของ Node.js
 *    2. สร้างไฟล์ตั้งค่า .env พร้อมกุญแจเข้ารหัสที่สุ่มขึ้นใหม่
 *    3. สร้างโฟลเดอร์ข้อมูลและไฟล์อัปโหลด
 *    4. สร้างไอคอนของแอป (PWA)
 *    5. สร้างฐานข้อมูลและบัญชีผู้ดูแลระบบ
 *    6. ใส่ข้อมูลตัวอย่าง (ถ้าเลือก)
 * ============================================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback = null) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const PRODUCTION = flag('production');
const WITH_DEMO = flag('demo') || (!PRODUCTION && !flag('no-demo'));
const QUIET = flag('quiet');
const FORCE = flag('force');

const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  green: '\x1b[32m', yellow: '\x1b[33m', blue: '\x1b[36m', red: '\x1b[31m',
};
const say = (msg = '') => { if (!QUIET) console.log(msg); };
const step = (n, total, msg) => say(`${C.blue}[${n}/${total}]${C.reset} ${msg}`);
const ok = (msg) => say(`      ${C.green}✓${C.reset} ${msg}`);
const warn = (msg) => say(`      ${C.yellow}!${C.reset} ${msg}`);

const TOTAL_STEPS = 6;

say(`
${C.bold}╔══════════════════════════════════════════════════════════╗
║            CWK Smart Exam — ติดตั้งระบบอัตโนมัติ            ║
║        ระบบทดสอบออนไลน์สำหรับโรงเรียนมัธยมศึกษา             ║
╚══════════════════════════════════════════════════════════╝${C.reset}
`);

/* ------------------------------ 1. ตรวจ Node.js ------------------------------ */

step(1, TOTAL_STEPS, 'ตรวจสอบรุ่นของ Node.js');
const major = Number(process.versions.node.split('.')[0]);
if (major < 18) {
  console.error(`${C.red}✗ ต้องใช้ Node.js รุ่น 18 ขึ้นไป (พบรุ่น ${process.versions.node})${C.reset}`);
  console.error('  ดาวน์โหลดได้ที่ https://nodejs.org');
  process.exit(1);
}
ok(`Node.js ${process.versions.node}`);

/* ------------------------------ 2. ไฟล์ตั้งค่า ------------------------------ */

step(2, TOTAL_STEPS, 'สร้างไฟล์ตั้งค่า .env');
const envPath = path.join(ROOT, '.env');
const existingEnv = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';

function readEnvValue(content, key) {
  const match = content.match(new RegExp(`^${key}=(.*)$`, 'm'));
  return match ? match[1].trim() : null;
}

if (existingEnv && !FORCE) {
  ok('มีไฟล์ .env อยู่แล้ว จึงไม่เขียนทับ (ใช้ --force หากต้องการสร้างใหม่)');
} else {
  const jwtSecret = crypto.randomBytes(48).toString('hex');
  const adminPassword = `Admin@${crypto.randomInt(1000, 9999)}`;
  const schoolName = value('school', 'โรงเรียนของเรา');
  const port = value('port', '3000');

  const env = `# ตั้งค่าระบบ CWK Smart Exam
# สร้างโดยคำสั่ง npm run setup เมื่อ ${new Date().toISOString()}

NODE_ENV=${PRODUCTION ? 'production' : 'development'}
PORT=${port}
HOST=0.0.0.0

# กุญแจเข้ารหัสเซสชัน — ห้ามเปิดเผยและห้ามนำไปใช้ซ้ำกับระบบอื่น
JWT_SECRET=${jwtSecret}
JWT_EXPIRES=12h

# ที่เก็บข้อมูล
DATA_DIR=./data
UPLOAD_DIR=./uploads

# บัญชีผู้ดูแลระบบเริ่มต้น (ต้องเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งแรก)
ADMIN_USERNAME=admin
ADMIN_PASSWORD=${adminPassword}

# ความปลอดภัยการเข้าสู่ระบบ
MAX_FAILED_LOGINS=5
LOCK_MINUTES=15
BCRYPT_ROUNDS=10

# ข้อมูลสถานศึกษา
SCHOOL_NAME=${schoolName}
TZ_NAME=Asia/Bangkok

# ---------------------------------------------------------------------------
# การเก็บข้อมูลบนคลาวด์ (ไม่บังคับ — ตั้งค่าได้ด้วยคำสั่ง npm run setup:cloud)
# ---------------------------------------------------------------------------
# เก็บไฟล์ภาพ : local | gcs | drive
STORAGE_DRIVER=local

# สำรองข้อมูลขึ้น Firestore : on | off
CLOUD_SYNC=off

# FIREBASE_PROJECT_ID=
# GOOGLE_APPLICATION_CREDENTIALS=./data/service-account.json
# GCS_BUCKET=
# GOOGLE_DRIVE_FOLDER_ID=
`;
  fs.writeFileSync(envPath, env, { mode: 0o600 });
  ok(`สร้าง .env แล้ว (กุญแจเข้ารหัสสุ่มใหม่ ความยาว ${jwtSecret.length} ตัวอักษร)`);
  ok(`รหัสผ่านผู้ดูแลระบบเริ่มต้น: ${C.bold}${adminPassword}${C.reset}`);
}

/* ------------------------------ 3. โฟลเดอร์ ------------------------------ */

step(3, TOTAL_STEPS, 'สร้างโฟลเดอร์ที่จำเป็น');
for (const dir of ['data', 'data/backups', 'uploads', 'uploads/snapshots', 'uploads/questions']) {
  fs.mkdirSync(path.join(ROOT, dir), { recursive: true });
}
ok('สร้างโฟลเดอร์ data และ uploads เรียบร้อย');

/* ------------------------------ 4. ไอคอนแอป ------------------------------ */

step(4, TOTAL_STEPS, 'สร้างไอคอนของแอป (PWA)');
try {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'generate-icons.js')], { stdio: 'pipe' });
  ok('สร้างไอคอนครบทุกขนาดแล้ว');
} catch (err) {
  warn(`สร้างไอคอนไม่สำเร็จ: ${err.message.split('\n')[0]}`);
}

/* ------------------------------ 5. ฐานข้อมูล ------------------------------ */

step(5, TOTAL_STEPS, 'เตรียมฐานข้อมูล');
process.env.DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');

// โหลดค่าจาก .env ที่เพิ่งสร้าง ก่อนเปิดฐานข้อมูล
const envNow = fs.readFileSync(envPath, 'utf8');
for (const line of envNow.split('\n')) {
  const match = line.match(/^([A-Z_]+)=(.*)$/);
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2].trim();
}

const { initSchema, db } = await import('../server/db/database.js');
initSchema();
const tables = db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table'").get().c;
ok(`สร้างฐานข้อมูลเรียบร้อย (${tables} ตาราง)`);

/* ------------------------------ 6. ข้อมูลตัวอย่าง ------------------------------ */

step(6, TOTAL_STEPS, WITH_DEMO ? 'ใส่ข้อมูลตัวอย่าง' : 'ข้ามการใส่ข้อมูลตัวอย่าง');

let demoLoaded = false;
if (WITH_DEMO) {
  const alreadySeeded = db.prepare('SELECT COUNT(*) AS c FROM subjects').get().c > 0;
  if (alreadySeeded && !FORCE) {
    ok('มีข้อมูลอยู่แล้ว จึงไม่ใส่ข้อมูลตัวอย่างซ้ำ');
  } else {
    db.close();
    try {
      execFileSync(process.execPath, [path.join(ROOT, 'server', 'db', 'seed.js'), '--reset'],
        { stdio: QUIET ? 'pipe' : 'inherit', cwd: ROOT });
      demoLoaded = true;
      ok('ใส่ข้อมูลตัวอย่างเรียบร้อย');
    } catch (err) {
      warn(`ใส่ข้อมูลตัวอย่างไม่สำเร็จ: ${err.message.split('\n')[0]}`);
    }
  }
} else {
  ok('ติดตั้งแบบใช้งานจริง — ไม่มีข้อมูลตัวอย่าง');
}

// ชื่อสถานศึกษาที่ผู้ใช้ระบุต้องมีผลเสมอ แม้หลังใส่ข้อมูลตัวอย่างแล้ว
// (ต้องเปิดการเชื่อมต่อใหม่ เพราะการใส่ข้อมูลตัวอย่างทำงานเป็นคนละกระบวนการ)
const schoolName = value('school', null);
if (schoolName) {
  try {
    const { default: Database } = await import('better-sqlite3');
    const dbFile = process.env.DB_FILE || path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'cwk-smart-exam.db');
    const fresh = new Database(dbFile);
    fresh.prepare(`
      INSERT INTO settings (key, value, updated_at) VALUES ('school_name', ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(schoolName);
    fresh.close();
    ok(`ตั้งชื่อสถานศึกษาเป็น "${schoolName}"`);
  } catch (err) {
    warn(`ตั้งชื่อสถานศึกษาไม่สำเร็จ: ${err.message}`);
  }
}

/* ------------------------------ สรุปผล ------------------------------ */

const port = readEnvValue(fs.readFileSync(envPath, 'utf8'), 'PORT') || '3000';
const adminPassword = readEnvValue(fs.readFileSync(envPath, 'utf8'), 'ADMIN_PASSWORD') || '(ดูในไฟล์ .env)';

say(`
${C.green}${C.bold}✓ ติดตั้งระบบเรียบร้อยแล้ว${C.reset}

  ${C.bold}เริ่มใช้งาน${C.reset}
    npm start                 แล้วเปิดเบราว์เซอร์ที่ ${C.blue}http://localhost:${port}${C.reset}

  ${C.bold}บัญชีผู้ดูแลระบบ${C.reset}
    ชื่อผู้ใช้  : admin
    รหัสผ่าน   : ${adminPassword}
    ${C.dim}(ระบบจะบังคับให้เปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งแรก)${C.reset}
${demoLoaded ? `
  ${C.bold}บัญชีสำหรับทดลองใช้งาน${C.reset}
    ครู        : teacher01 ถึง teacher05 / Exam@1234
    นักเรียน   : 6901001, 6903001 และเลขประจำตัวอื่น / Exam@1234
` : ''}
  ${C.bold}ขั้นตอนถัดไป (ไม่บังคับ)${C.reset}
    npm run setup:cloud       เชื่อมต่อ Firebase / Google Cloud เพื่อสำรองข้อมูลและเก็บไฟล์ภาพ
    npm test                  ตรวจความถูกต้องของสูตรสถิติ
    npm run backup            สำรองฐานข้อมูล
${PRODUCTION ? `
  ${C.yellow}${C.bold}ก่อนเปิดใช้งานจริง${C.reset}
    • ให้บริการผ่าน HTTPS (โหมดเต็มหน้าจอและกล้องต้องใช้การเชื่อมต่อที่ปลอดภัย)
    • เปลี่ยนรหัสผ่านผู้ดูแลระบบทันที
    • ตั้งเวลาสำรองข้อมูลอัตโนมัติรายวัน
` : ''}`);
