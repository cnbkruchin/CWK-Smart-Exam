#!/usr/bin/env node
/**
 * เครื่องมือจัดการคลาวด์จากบรรทัดคำสั่ง
 *   npm run cloud:status     ดูสถานะการเชื่อมต่อและข้อมูลที่ค้างส่ง
 *   npm run cloud:sync       ส่งข้อมูลที่ค้างในคิวขึ้นคลาวด์ทันที
 *   npm run cloud:snapshot   ส่งข้อมูลทั้งระบบขึ้นคลาวด์ใหม่ทั้งชุด
 *   npm run cloud:restore    ดึงข้อมูลจากคลาวด์กลับลงเครื่อง (ต้องยืนยัน)
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const C = { reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  green: '\x1b[32m', yellow: '\x1b[33m', red: '\x1b[31m', blue: '\x1b[36m' };

const command = process.argv[2] || 'status';
const args = process.argv.slice(3);
const flag = (n) => args.includes(`--${n}`);

const { db } = await import('../server/db/database.js');
const { config } = await import('../server/config.js');
const sync = await import('../server/cloud/sync.js');
const storage = await import('../server/storage/index.js');

function requireEnabled() {
  if (!sync.isEnabled()) {
    console.error(`${C.red}✗ ยังไม่ได้เปิดการสำรองข้อมูลขึ้นคลาวด์${C.reset}`);
    console.error(`  ตั้งค่าด้วยคำสั่ง ${C.bold}npm run setup:cloud${C.reset}`);
    process.exit(1);
  }
}

switch (command) {
  /* ------------------------------ สถานะ ------------------------------ */
  case 'status': {
    const s = sync.status();
    const st = await storage.status();
    console.log(`\n${C.bold}สถานะการเชื่อมต่อคลาวด์${C.reset}\n`);
    console.log(`  สำรองข้อมูลขึ้น Firestore : ${s.enabled ? `${C.green}เปิดใช้งาน${C.reset}` : `${C.dim}ปิดอยู่${C.reset}`}`);
    if (s.enabled) {
      console.log(`  โครงการ                  : ${s.project_id || `${C.yellow}ยังไม่ได้ตั้งค่า${C.reset}`}`);
      console.log(`  สถานะล่าสุด               : ${s.online === null ? `${C.dim}ยังไม่ได้ตรวจสอบ${C.reset}` : s.online ? `${C.green}ออนไลน์${C.reset}` : `${C.red}ติดต่อไม่ได้${C.reset}`}`);
      console.log(`  ตารางที่สำรอง              : ${s.mirrored_tables} ตาราง (${s.triggers} ทริกเกอร์)`);
      console.log(`  ข้อมูลรอส่ง                : ${s.pending} รายการ`);
      console.log(`  ส่งขึ้นคลาวด์แล้ว           : ${s.pushed_total} รายการ`);
      console.log(`  สำรองล่าสุด               : ${s.last_sync_at || `${C.dim}ยังไม่เคย${C.reset}`}`);
      if (s.last_error) console.log(`  ข้อผิดพลาดล่าสุด           : ${C.red}${s.last_error}${C.reset}`);
    }
    console.log(`\n  ที่เก็บไฟล์ภาพ             : ${st.label} ${st.ok ? `${C.green}(เชื่อมต่อได้)${C.reset}` : `${C.red}(${st.error})${C.reset}`}`);
    if (st.detail) console.log(`  ปลายทาง                  : ${st.detail}`);
    for (const row of st.objects) {
      console.log(`    - ${row.driver.padEnd(6)} ${String(row.count).padStart(6)} ไฟล์  ${(row.bytes / 1048576).toFixed(2)} MB`);
    }
    console.log('');
    break;
  }

  /* ------------------------------ ส่งคิว ------------------------------ */
  case 'sync': {
    requireEnabled();
    sync.installTriggers();
    const before = sync.pendingCount();
    console.log(`กำลังส่งข้อมูล ${before} รายการขึ้นคลาวด์...`);
    const result = await sync.syncNow({ limit: 5000 });
    if (result.error) {
      console.error(`${C.red}✗ ส่งไม่สำเร็จ: ${result.error}${C.reset}`);
      console.error(`  ${C.dim}ข้อมูลยังอยู่ครบในเครื่องและจะถูกส่งอัตโนมัติเมื่อเชื่อมต่อได้${C.reset}`);
      process.exit(1);
    }
    console.log(`${C.green}✓${C.reset} ส่งแล้ว ${result.pushed} รายการ (คงเหลือ ${result.pending})`);
    break;
  }

  /* ------------------------------ ส่งทั้งระบบ ------------------------------ */
  case 'snapshot': {
    requireEnabled();
    console.log('กำลังส่งข้อมูลทั้งระบบขึ้นคลาวด์...\n');
    const summary = await sync.snapshotAll({
      onProgress: (table, count) => {
        if (count > 0) console.log(`  ${C.green}✓${C.reset} ${table.padEnd(22)} ${String(count).padStart(6)} รายการ`);
      },
    });
    const total = Object.values(summary).reduce((a, b) => a + b, 0);
    console.log(`\n${C.green}✓${C.reset} ส่งข้อมูลขึ้นคลาวด์ครบ ${total} รายการ`);
    break;
  }

  /* ------------------------------ กู้คืน ------------------------------ */
  case 'restore': {
    requireEnabled();
    console.log(`${C.yellow}${C.bold}คำเตือน${C.reset} การกู้คืนจะเขียนทับข้อมูลในเครื่องด้วยข้อมูลจากคลาวด์`);

    if (!flag('yes')) {
      if (!stdin.isTTY) {
        console.error(`${C.red}✗ ต้องยืนยันด้วย --yes เมื่อรันแบบไม่โต้ตอบ${C.reset}`);
        process.exit(1);
      }
      const rl = readline.createInterface({ input: stdin, output: stdout });
      const answer = await rl.question(`\nพิมพ์ ${C.bold}RESTORE${C.reset} เพื่อยืนยัน: `);
      rl.close();
      if (answer.trim() !== 'RESTORE') {
        console.log('ยกเลิกการกู้คืน');
        process.exit(0);
      }
    }

    // สำรองฐานข้อมูลปัจจุบันไว้ก่อนเสมอ
    const dir = path.join(config.dataDir, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const safety = path.join(dir, `before-restore-${Date.now()}.db`);
    await db.backup(safety);
    console.log(`${C.green}✓${C.reset} สำรองฐานข้อมูลเดิมไว้ที่ ${safety}\n`);

    const summary = await sync.restoreFromCloud({
      truncate: flag('truncate'),
      onProgress: (table, count) => {
        if (count > 0) console.log(`  ${C.green}✓${C.reset} ${table.padEnd(22)} ${String(count).padStart(6)} รายการ`);
      },
    });
    const total = Object.values(summary).reduce((a, b) => a + b, 0);
    console.log(`\n${C.green}✓${C.reset} กู้คืนข้อมูลจากคลาวด์แล้ว ${total} รายการ`);
    break;
  }

  /* ------------------------------ ย้ายไฟล์ ------------------------------ */
  case 'migrate-files': {
    console.log('กำลังย้ายไฟล์ที่ค้างในเครื่องขึ้นคลาวด์...');
    const result = await storage.migratePending({ limit: 10000 });
    console.log(`${C.green}✓${C.reset} ย้ายแล้ว ${result.moved} ไฟล์ (ข้าม ${result.skipped})`);
    for (const e of result.errors || []) console.log(`  ${C.red}✗${C.reset} ${e}`);
    break;
  }

  default:
    console.error(`${C.red}ไม่รู้จักคำสั่ง: ${command}${C.reset}`);
    console.error('  คำสั่งที่ใช้ได้: status | sync | snapshot | restore | migrate-files');
    process.exit(1);
}

db.close();
