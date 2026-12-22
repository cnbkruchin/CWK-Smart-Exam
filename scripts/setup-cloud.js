#!/usr/bin/env node
/**
 * ============================================================================
 *  ตั้งค่าการเชื่อมต่อคลาวด์ (Firebase / Google Cloud / Google Drive)
 * ----------------------------------------------------------------------------
 *    npm run setup:cloud
 *    npm run setup:cloud -- --project=my-project --storage=gcs --bucket=my-bucket
 *    npm run setup:cloud -- --project=my-project --storage=drive --folder=<รหัสโฟลเดอร์>
 *    npm run setup:cloud -- --key=./data/service-account.json
 *    npm run setup:cloud -- --disable        ปิดการเชื่อมต่อคลาวด์
 *
 *  สิ่งที่ทำให้
 *    1. บันทึกค่าตั้งลงไฟล์ .env
 *    2. ทดสอบการเชื่อมต่อจริง
 *    3. ส่งข้อมูลทั้งระบบขึ้น Firestore ครั้งแรก
 * ============================================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = path.join(ROOT, '.env');

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const value = (n, fallback = null) => {
  const hit = args.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.slice(n.length + 3) : fallback;
};

const C = { reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  green: '\x1b[32m', yellow: '\x1b[33m', blue: '\x1b[36m', red: '\x1b[31m' };

/** อ่าน/เขียนค่าในไฟล์ .env โดยรักษาบรรทัดอื่นไว้ */
function updateEnv(changes) {
  let content = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  for (const [key, val] of Object.entries(changes)) {
    if (val === null) continue;
    const line = `${key}=${val}`;
    const active = new RegExp(`^${key}=.*$`, 'm');
    const commented = new RegExp(`^#\\s*${key}=.*$`, 'm');
    if (active.test(content)) content = content.replace(active, line);
    else if (commented.test(content)) content = content.replace(commented, line);
    else content += `${content.endsWith('\n') ? '' : '\n'}${line}\n`;
  }
  fs.writeFileSync(ENV_PATH, content, { mode: 0o600 });
}

function loadEnv() {
  if (!fs.existsSync(ENV_PATH)) return;
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) process.env[m[1]] = m[2].trim();
  }
}

console.log(`
${C.bold}╔══════════════════════════════════════════════════════════╗
║        ตั้งค่าการเชื่อมต่อคลาวด์ — CWK Smart Exam           ║
╚══════════════════════════════════════════════════════════╝${C.reset}`);

/* ------------------------------ ปิดการใช้งาน ------------------------------ */

if (flag('disable')) {
  updateEnv({ CLOUD_SYNC: 'off', STORAGE_DRIVER: 'local' });
  loadEnv();
  const { db } = await import('../server/db/database.js');
  const sync = await import('../server/cloud/sync.js');
  const removed = sync.removeTriggers();
  console.log(`\n${C.green}✓${C.reset} ปิดการเชื่อมต่อคลาวด์แล้ว (ถอนทริกเกอร์ ${removed} รายการ)`);
  console.log(`  ข้อมูลทั้งหมดยังอยู่ครบในเครื่องตามปกติ`);
  db.close();
  process.exit(0);
}

/* ------------------------------ รับค่าตั้ง ------------------------------ */

const interactive = stdin.isTTY && !flag('non-interactive');
const rl = interactive ? readline.createInterface({ input: stdin, output: stdout }) : null;

async function ask(question, fallback = '') {
  if (!rl) return fallback;
  const answer = (await rl.question(`  ${question}${fallback ? ` ${C.dim}[${fallback}]${C.reset}` : ''}: `)).trim();
  return answer || fallback;
}

loadEnv();

console.log(`
${C.bold}ขั้นที่ 1 — ข้อมูลยืนยันตัวตนของ Google${C.reset}
${C.dim}  สร้างบัญชีบริการ (service account) ได้ที่
    https://console.cloud.google.com/iam-admin/serviceaccounts
  ให้สิทธิ์ : Cloud Datastore User (สำหรับ Firestore)
              Storage Object Admin (ถ้าเก็บไฟล์ใน Cloud Storage)
  แล้วดาวน์โหลดกุญแจแบบ JSON มาเก็บไว้ในเครื่อง
  หากรันบน Cloud Run หรือ Compute Engine ไม่ต้องใช้กุญแจ — เว้นว่างได้${C.reset}
`);

let keyPath = value('key', process.env.GOOGLE_APPLICATION_CREDENTIALS || '');
if (!keyPath && interactive) {
  keyPath = await ask('ที่อยู่ไฟล์กุญแจ JSON (เว้นว่างหากรันบน Google Cloud)', '');
}
if (keyPath) {
  const resolved = path.resolve(ROOT, keyPath);
  if (!fs.existsSync(resolved)) {
    console.error(`\n${C.red}✗ ไม่พบไฟล์กุญแจ: ${resolved}${C.reset}`);
    rl?.close();
    process.exit(1);
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    console.log(`  ${C.green}✓${C.reset} อ่านกุญแจได้: ${parsed.client_email || parsed.type}`);
  } catch (err) {
    console.error(`\n${C.red}✗ ไฟล์กุญแจไม่ใช่ JSON ที่ถูกต้อง${C.reset}`);
    rl?.close();
    process.exit(1);
  }
}

let projectId = value('project', process.env.FIREBASE_PROJECT_ID || '');
if (!projectId && keyPath) {
  try {
    projectId = JSON.parse(fs.readFileSync(path.resolve(ROOT, keyPath), 'utf8')).project_id || '';
  } catch { /* ข้าม */ }
}
if (!projectId && interactive) projectId = await ask('รหัสโครงการ Google Cloud / Firebase', '');

console.log(`\n${C.bold}ขั้นที่ 2 — ที่เก็บไฟล์ภาพ${C.reset}`);
console.log(`${C.dim}  local = เก็บในเครื่อง | gcs = Google Cloud Storage / Firebase Storage | drive = Google Drive${C.reset}\n`);

let storageDriver = value('storage', process.env.STORAGE_DRIVER || 'local');
if (interactive && !value('storage')) {
  storageDriver = await ask('เลือกที่เก็บไฟล์ (local/gcs/drive)', storageDriver);
}
if (!['local', 'gcs', 'drive'].includes(storageDriver)) {
  console.error(`\n${C.red}✗ ที่เก็บไฟล์ต้องเป็น local, gcs หรือ drive${C.reset}`);
  rl?.close();
  process.exit(1);
}

let bucket = value('bucket', process.env.GCS_BUCKET || '');
let folderId = value('folder', process.env.GOOGLE_DRIVE_FOLDER_ID || '');

if (storageDriver === 'gcs' && !bucket && interactive) {
  bucket = await ask('ชื่อ bucket (เว้นว่างเพื่อใช้ค่าเริ่มต้นของ Firebase Storage)', '');
}
if (storageDriver === 'drive') {
  if (!folderId && interactive) {
    console.log(`${C.dim}  รหัสโฟลเดอร์ดูได้จากที่อยู่เว็บ เช่น drive.google.com/drive/folders/${C.bold}1AbC...${C.reset}`);
    console.log(`${C.dim}  อย่าลืมแชร์โฟลเดอร์ให้อีเมลของบัญชีบริการด้วยสิทธิ์ "ผู้แก้ไข"${C.reset}\n`);
    folderId = await ask('รหัสโฟลเดอร์ปลายทางใน Google Drive', '');
  }
  if (!folderId) {
    console.error(`\n${C.red}✗ การเก็บไฟล์ใน Google Drive ต้องระบุรหัสโฟลเดอร์${C.reset}`);
    rl?.close();
    process.exit(1);
  }
}

console.log(`\n${C.bold}ขั้นที่ 3 — สำรองข้อมูลขึ้น Firestore${C.reset}`);
let cloudSync = flag('no-sync') ? 'off' : (value('sync', '') || (process.env.CLOUD_SYNC === 'on' ? 'on' : ''));
if (!cloudSync && interactive) {
  const answer = await ask('เปิดการสำรองข้อมูลทั้งระบบขึ้น Firestore หรือไม่ (y/n)', 'y');
  cloudSync = answer.toLowerCase().startsWith('y') ? 'on' : 'off';
}
if (!cloudSync) cloudSync = projectId ? 'on' : 'off';

rl?.close();

/* ------------------------------ บันทึกค่าตั้ง ------------------------------ */

updateEnv({
  STORAGE_DRIVER: storageDriver,
  CLOUD_SYNC: cloudSync,
  FIREBASE_PROJECT_ID: projectId || null,
  GOOGLE_APPLICATION_CREDENTIALS: keyPath ? path.resolve(ROOT, keyPath) : null,
  GCS_BUCKET: bucket || null,
  GOOGLE_DRIVE_FOLDER_ID: folderId || null,
});
console.log(`\n${C.green}✓${C.reset} บันทึกค่าตั้งลงไฟล์ .env แล้ว`);

/* ------------------------------ ทดสอบการเชื่อมต่อ ------------------------------ */

loadEnv();
process.env.STORAGE_DRIVER = storageDriver;
process.env.CLOUD_SYNC = cloudSync;

console.log(`\n${C.bold}ขั้นที่ 4 — ทดสอบการเชื่อมต่อ${C.reset}`);

const { db } = await import('../server/db/database.js');
const storage = await import('../server/storage/index.js');
const sync = await import('../server/cloud/sync.js');

let allOk = true;

// ทดสอบที่เก็บไฟล์
process.stdout.write(`  ที่เก็บไฟล์ (${storageDriver}) ... `);
try {
  const result = await storage.status();
  if (result.ok) {
    console.log(`${C.green}สำเร็จ${C.reset} — ${result.detail}`);
    // ทดลองเขียนและลบไฟล์จริง
    const probeKey = `_healthcheck/${Date.now()}.txt`;
    const saved = await storage.save(probeKey, Buffer.from('ทดสอบการเขียนไฟล์'), { contentType: 'text/plain' });
    await storage.remove(probeKey);
    console.log(`    ${C.green}✓${C.reset} ทดสอบเขียนและลบไฟล์จริงผ่าน (${saved.fallback ? 'เก็บลงเครื่องแทน' : saved.driver})`);
    if (saved.fallback) allOk = false;
  } else {
    console.log(`${C.red}ไม่สำเร็จ${C.reset} — ${result.error}`);
    allOk = false;
  }
} catch (err) {
  console.log(`${C.red}ไม่สำเร็จ${C.reset} — ${err.message}`);
  allOk = false;
}

// ทดสอบ Firestore
if (cloudSync === 'on') {
  process.stdout.write('  การสำรองข้อมูล Firestore ... ');
  const result = await sync.checkConnection();
  if (result.online) {
    console.log(`${C.green}สำเร็จ${C.reset} (ตอบกลับใน ${result.latency_ms} มิลลิวินาที)`);
  } else {
    console.log(`${C.red}ไม่สำเร็จ${C.reset} — ${result.error}`);
    allOk = false;
  }
} else {
  console.log(`  การสำรองข้อมูล Firestore ... ${C.dim}ปิดอยู่${C.reset}`);
}

/* ------------------------------ ส่งข้อมูลขึ้นคลาวด์ครั้งแรก ------------------------------ */

if (cloudSync === 'on' && allOk) {
  console.log(`\n${C.bold}ขั้นที่ 5 — ส่งข้อมูลขึ้นคลาวด์ครั้งแรก${C.reset}`);
  sync.installTriggers();
  try {
    const summary = await sync.snapshotAll({
      onProgress: (table, count) => {
        if (count > 0) console.log(`  ${C.green}✓${C.reset} ${table.padEnd(22)} ${count} รายการ`);
      },
    });
    const total = Object.values(summary).reduce((a, b) => a + b, 0);
    console.log(`\n${C.green}✓${C.reset} ส่งข้อมูลขึ้น Firestore ครบ ${total} รายการ`);
  } catch (err) {
    console.log(`\n${C.red}✗${C.reset} ส่งข้อมูลไม่สำเร็จ: ${err.message}`);
    console.log(`  ${C.dim}ข้อมูลยังอยู่ครบในเครื่อง และจะถูกส่งอัตโนมัติเมื่อเชื่อมต่อได้${C.reset}`);
    allOk = false;
  }
}

/* ------------------------------ สรุป ------------------------------ */

console.log(allOk
  ? `
${C.green}${C.bold}✓ ตั้งค่าคลาวด์เรียบร้อย${C.reset}

  ที่เก็บไฟล์ภาพ     : ${storage.driverLabel()}
  สำรองข้อมูล        : ${cloudSync === 'on' ? `Firestore (โครงการ ${projectId})` : 'ปิดอยู่'}

  ${C.bold}เริ่มใช้งาน${C.reset}  npm start
  ${C.dim}ตรวจสถานะได้จากป้ายสถานะมุมขวาบนของหน้าเว็บ${C.reset}
`
  : `
${C.yellow}${C.bold}! ตั้งค่าเสร็จแล้วแต่ยังเชื่อมต่อคลาวด์ไม่ได้${C.reset}

  ระบบยังใช้งานได้ตามปกติ โดยเก็บข้อมูลไว้ในเครื่องและส่งขึ้นคลาวด์ให้อัตโนมัติ
  เมื่อแก้ไขการตั้งค่าเรียบร้อย ตรวจสอบรายการต่อไปนี้
    • บัญชีบริการมีสิทธิ์ Cloud Datastore User และ Storage Object Admin หรือไม่
    • เปิดใช้งาน Firestore ในโครงการแล้วหรือยัง (โหมด Native)
    • โฟลเดอร์ Google Drive แชร์ให้อีเมลของบัญชีบริการแล้วหรือยัง
`);

db.close();
process.exit(allOk ? 0 : 1);
