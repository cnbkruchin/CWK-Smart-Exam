/**
 * ชุดทดสอบชั้นคลาวด์ : การแปลงค่า Firestore คิวสำรองข้อมูล และที่เก็บไฟล์
 *   รันด้วย : npm test
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// ใช้ฐานข้อมูลชั่วคราวแยกจากของจริง
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cwk-test-'));
process.env.DATA_DIR = TMP;
process.env.DB_FILE = path.join(TMP, 'test.db');
process.env.UPLOAD_DIR = path.join(TMP, 'uploads');
process.env.JWT_SECRET = 'test-secret-for-automated-tests-only-0123456789';
process.env.STORAGE_DRIVER = 'local';

const firestore = await import('../server/cloud/firestore.js');
const { initSchema, db } = await import('../server/db/database.js');
const sync = await import('../server/cloud/sync.js');
const storage = await import('../server/storage/index.js');

before(() => { initSchema(); });
after(() => {
  try { db.close(); } catch { /* ignore */ }
  fs.rmSync(TMP, { recursive: true, force: true });
});

/* ========================================================================== */

describe('การแปลงค่าสำหรับ Firestore', () => {
  test('แปลงค่าไปกลับได้ครบทุกชนิดที่ระบบใช้', () => {
    const original = {
      id: 42,
      title: 'ข้อสอบกลางภาค',
      score: 12.5,
      passed: true,
      note: null,
      tags: ['ก', 'ข', 'ค'],
      meta: { grade: 'ม.4', count: 3, ratio: 0.75 },
    };
    const decoded = firestore.fromFirestoreFields(firestore.toFirestoreFields(original));
    assert.deepEqual(decoded, original);
  });

  test('จำนวนเต็มเก็บเป็น integerValue และทศนิยมเป็น doubleValue', () => {
    assert.deepEqual(firestore.toFirestoreValue(7), { integerValue: '7' });
    assert.deepEqual(firestore.toFirestoreValue(7.5), { doubleValue: 7.5 });
  });

  test('ค่าว่างและค่าที่ไม่ได้กำหนดกลายเป็น nullValue', () => {
    assert.deepEqual(firestore.toFirestoreValue(null), { nullValue: null });
    assert.deepEqual(firestore.toFirestoreValue(undefined), { nullValue: null });
    assert.equal(firestore.fromFirestoreValue({ nullValue: null }), null);
  });

  test('ข้อความภาษาไทยไม่ผิดเพี้ยน', () => {
    const thai = 'ระบบทดสอบออนไลน์ ชั้น ม.4/1 — ชุด ก';
    assert.equal(firestore.fromFirestoreValue(firestore.toFirestoreValue(thai)), thai);
  });

  test('ข้ามชื่อฟิลด์ว่างที่ Firestore ไม่ยอมรับ', () => {
    const fields = firestore.toFirestoreFields({ '': 'ทิ้ง', ok: 'เก็บ' });
    assert.deepEqual(Object.keys(fields), ['ok']);
  });
});

/* ========================================================================== */

describe('คิวสำรองข้อมูลขึ้นคลาวด์', () => {
  before(() => {
    sync.installTriggers();
    db.prepare('DELETE FROM cloud_outbox').run();
  });

  test('ติดตั้งทริกเกอร์ครบทุกตารางที่กำหนด', () => {
    // แต่ละตารางมี 3 ทริกเกอร์ : เพิ่ม แก้ไข ลบ
    assert.equal(sync.triggerCount(), Object.keys(sync.MIRRORED_TABLES).length * 3);
  });

  test('การเพิ่มข้อมูลเข้าคิวอัตโนมัติ', () => {
    db.prepare('DELETE FROM cloud_outbox').run();
    db.prepare(`
      INSERT INTO classrooms (name, grade_level, room_no, academic_year)
      VALUES ('ม.6/9', 'ม.6', 9, '2569')
    `).run();
    const queued = db.prepare("SELECT * FROM cloud_outbox WHERE collection='classrooms'").all();
    assert.equal(queued.length, 1);
    assert.equal(queued[0].operation, 'upsert');
    assert.equal(JSON.parse(queued[0].payload).name, 'ม.6/9');
  });

  test('แก้ไขซ้ำหลายครั้งรวมเป็นรายการเดียว และเก็บค่าล่าสุด', () => {
    const id = db.prepare('SELECT id FROM classrooms WHERE name=?').get('ม.6/9').id;
    db.prepare('DELETE FROM cloud_outbox').run();
    for (let i = 1; i <= 6; i++) {
      db.prepare('UPDATE classrooms SET capacity=? WHERE id=?').run(30 + i, id);
    }
    const queued = db.prepare("SELECT * FROM cloud_outbox WHERE collection='classrooms'").all();
    assert.equal(queued.length, 1, 'ต้องเหลือรายการเดียว');
    assert.equal(JSON.parse(queued[0].payload).capacity, 36, 'ต้องเก็บค่าล่าสุด');
  });

  test('การลบข้อมูลเปลี่ยนรายการในคิวเป็นคำสั่งลบ', () => {
    const id = db.prepare('SELECT id FROM classrooms WHERE name=?').get('ม.6/9').id;
    db.prepare('DELETE FROM classrooms WHERE id=?').run(id);
    const queued = db.prepare("SELECT * FROM cloud_outbox WHERE collection='classrooms'").get();
    assert.equal(queued.operation, 'delete');
    assert.equal(queued.payload, null);
  });

  test('ตารางคีย์ผสมสร้างรหัสเอกสารจากทุกคีย์', () => {
    db.prepare('DELETE FROM cloud_outbox').run();
    db.prepare(`
      INSERT INTO subjects (code, name, grade_level, academic_year)
      VALUES ('ว31101', 'วิทยาศาสตร์', 'ม.4', '2569')
    `).run();
    const subjectId = db.prepare('SELECT id FROM subjects WHERE code=?').get('ว31101').id;
    const userId = db.prepare('SELECT id FROM users LIMIT 1').get().id;
    db.prepare('INSERT INTO subject_teachers (subject_id, teacher_id) VALUES (?,?)')
      .run(subjectId, userId);

    const queued = db.prepare("SELECT doc_id FROM cloud_outbox WHERE collection='subject_teachers'").get();
    assert.equal(queued.doc_id, `${subjectId}:${userId}`);
  });

  test('ถอนทริกเกอร์ได้หมดเมื่อปิดการสำรองข้อมูล', () => {
    const removed = sync.removeTriggers();
    assert.ok(removed > 0);
    assert.equal(sync.triggerCount(), 0);
    // ติดตั้งกลับเพื่อให้ชุดทดสอบถัดไปใช้ได้
    sync.installTriggers();
  });

  test('ส่งขึ้นคลาวด์ไม่ได้ต้องไม่ทำให้ข้อมูลหาย', async () => {
    db.prepare('DELETE FROM cloud_outbox').run();
    db.prepare(`
      INSERT INTO announcements (title, content, type, audience)
      VALUES ('ประกาศทดสอบ', 'เนื้อหา', 'info', 'all')
    `).run();
    const before = sync.pendingCount();
    assert.ok(before > 0, 'ต้องมีรายการในคิว');

    // ยังไม่ได้เปิดการสำรองข้อมูล จึงต้องข้ามไปโดยไม่ลบข้อมูล
    const result = await sync.syncNow();
    assert.equal(result.skipped, true);
    assert.equal(sync.pendingCount(), before, 'ข้อมูลในคิวต้องยังอยู่ครบ');
    assert.equal(
      db.prepare("SELECT COUNT(*) AS c FROM announcements WHERE title='ประกาศทดสอบ'").get().c, 1,
      'ข้อมูลจริงต้องยังอยู่ในเครื่อง'
    );
  });

  test('รายงานสถานะได้โดยไม่ล้มแม้ยังไม่ได้ตั้งค่า', () => {
    const status = sync.status();
    assert.equal(typeof status.enabled, 'boolean');
    assert.equal(status.mirrored_tables, Object.keys(sync.MIRRORED_TABLES).length);
    assert.ok(Number.isInteger(status.pending));
  });
});

/* ========================================================================== */

describe('ชั้นจัดเก็บไฟล์', () => {
  test('ไดรเวอร์เริ่มต้นคือเก็บในเครื่อง', () => {
    assert.equal(storage.driverName(), 'local');
    assert.equal(storage.availableDrivers().length, 3);
  });

  test('บันทึก อ่าน และลบไฟล์ได้ถูกต้อง', async () => {
    const key = 'tests/ภาพข้อสอบ.txt';
    const content = Buffer.from('เนื้อหาภาษาไทย');

    const saved = await storage.save(key, content, { contentType: 'text/plain' });
    assert.equal(saved.driver, 'local');
    assert.equal(saved.fallback, false);

    assert.equal((await storage.read(key)).toString(), 'เนื้อหาภาษาไทย');
    assert.equal(await storage.exists(key), true);

    // ต้องบันทึกทะเบียนไฟล์ไว้ด้วย
    const record = storage.lookup(key);
    assert.equal(record.driver, 'local');
    assert.equal(record.content_type, 'text/plain');

    assert.equal(await storage.remove(key), true);
    assert.equal(await storage.exists(key), false);
    assert.equal(storage.lookup(key), null, 'ต้องลบทะเบียนไฟล์ด้วย');
  });

  test('กันการเขียนไฟล์ออกนอกโฟลเดอร์ที่กำหนด', async () => {
    for (const evil of ['../../หลุดออกไป.txt', '/etc/passwd', 'a/../../b.txt', '..', '']) {
      await assert.rejects(
        () => storage.save(evil, Buffer.from('x')),
        /เส้นทางไฟล์ไม่ถูกต้อง/,
        `ต้องปฏิเสธเส้นทาง "${evil}"`
      );
    }
  });

  test('ยังเขียนไฟล์ในโฟลเดอร์ย่อยได้ตามปกติ', async () => {
    const key = 'snapshots/5/attempt-1.jpg';
    await storage.save(key, Buffer.from('ok'));
    assert.equal((await storage.read(key)).toString(), 'ok');
    await storage.remove(key);
  });

  test('เดาชนิดไฟล์จากนามสกุลได้', () => {
    assert.equal(storage.contentTypeOf('a/b.jpg'), 'image/jpeg');
    assert.equal(storage.contentTypeOf('a/b.png'), 'image/png');
    assert.equal(storage.contentTypeOf('a/b.db'), 'application/x-sqlite3');
    assert.equal(storage.contentTypeOf('a/b.unknown'), 'application/octet-stream');
  });

  test('รายงานสถานะที่เก็บไฟล์ได้', async () => {
    const status = await storage.status();
    assert.equal(status.ok, true);
    assert.equal(status.driver, 'local');
  });

  test('ไม่ต้องย้ายไฟล์เมื่อใช้ที่เก็บในเครื่องอยู่แล้ว', async () => {
    const result = await storage.migratePending();
    assert.equal(result.moved, 0);
    assert.match(result.message, /ในเครื่อง/);
  });
});
