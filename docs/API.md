# รายการ API

ทุกเส้นทางขึ้นต้นด้วย `/api` และต้องแนบ token ที่ได้จากการเข้าสู่ระบบ
ยกเว้นเส้นทางที่ระบุว่าไม่ต้องยืนยันตัวตน

```
Authorization: Bearer <token>
```

**บทบาท:** `A` = ผู้ดูแลระบบ · `T` = ครูผู้สอน · `S` = นักเรียน

---

## การยืนยันตัวตน

| Method | เส้นทาง | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| POST | `/auth/login` | — | เข้าสู่ระบบ (จำกัด 30 ครั้ง/10 นาที) |
| POST | `/auth/logout` | ทุกบทบาท | ออกจากระบบ |
| POST | `/auth/logout-all` | ทุกบทบาท | ออกจากระบบทุกอุปกรณ์ |
| GET | `/auth/me` | ทุกบทบาท | ข้อมูลผู้ใช้ปัจจุบัน |
| POST | `/auth/change-password` | ทุกบทบาท | เปลี่ยนรหัสผ่านตนเอง |
| GET | `/auth/sessions` | ทุกบทบาท | อุปกรณ์ที่เข้าสู่ระบบอยู่ |

## ผู้ใช้งาน

| Method | เส้นทาง | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/users` | A T | รายชื่อผู้ใช้ (กรอง `role`, `classroom_id`, `status`, `q`) |
| GET | `/users/summary` | A T | สรุปจำนวนผู้ใช้แยกตามบทบาทและห้องเรียน |
| GET | `/users/:id` | A T | ข้อมูลผู้ใช้รายคน |
| POST | `/users` | A | เพิ่มผู้ใช้ |
| PUT | `/users/:id` | A | แก้ไขผู้ใช้ |
| DELETE | `/users/:id` | A | ลบผู้ใช้ (ลบไม่ได้หากมีประวัติการสอบ) |
| POST | `/users/:id/reset-password` | A | ตั้งรหัสผ่านใหม่ |
| POST | `/users/:id/role` | A | เปลี่ยนบทบาท (กำหนดผู้ดูแลระบบ) |
| POST | `/users/:id/status` | A | ระงับ/คืนสิทธิ์การใช้งาน |
| POST | `/users/import` | A | นำเข้าผู้ใช้จาก CSV |
| GET | `/users/export/csv` | A | ส่งออกรายชื่อเป็น CSV |

## ห้องเรียนและรายวิชา

| Method | เส้นทาง | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/classrooms` | ทุกบทบาท | รายการห้องเรียน |
| GET | `/classrooms/:id` | ทุกบทบาท | รายละเอียดพร้อมรายชื่อนักเรียน |
| POST · PUT · DELETE | `/classrooms[/:id]` | A | จัดการห้องเรียน |
| POST | `/classrooms/:id/students` | A T | ย้ายนักเรียนเข้าห้องเรียนเป็นกลุ่ม |
| GET | `/subjects` | ทุกบทบาท | รายการรายวิชา (นักเรียนเห็นเฉพาะวิชาที่ห้องตนเรียน) |
| GET | `/subjects/:id` | ทุกบทบาท | รายละเอียดพร้อมครูผู้สอนและห้องเรียน |
| POST · PUT | `/subjects[/:id]` | A T | ลงทะเบียน/แก้ไขรายวิชา |
| DELETE | `/subjects/:id` | A | ลบรายวิชา |

## ข้อสอบ

| Method | เส้นทาง | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/exams` | ทุกบทบาท | รายการข้อสอบตามสิทธิ์ของผู้ใช้ |
| GET | `/exams/:id` | ทุกบทบาท | รายละเอียด (นักเรียนได้ข้อมูลจำกัด) |
| POST · PUT | `/exams[/:id]` | A T | สร้าง/แก้ไขข้อสอบและการตั้งค่าป้องกันทุจริต |
| DELETE | `/exams/:id` | A T | ลบข้อสอบ |
| POST | `/exams/:id/duplicate` | A T | ทำสำเนาพร้อมคลังข้อสอบ |
| POST | `/exams/:id/sets/generate` | A T | สร้างชุดข้อสอบ (`regenerate: true` เพื่อสร้างใหม่ทั้งหมด) |
| GET | `/exams/:id/sets` | A T | รายการชุดข้อสอบ |
| GET | `/exams/:id/sets/:setId/preview` | A T | ดู/พิมพ์ข้อสอบรายชุดพร้อมเฉลย |
| PUT | `/exams/:id/classrooms` | A T | กำหนดห้องเรียนที่มีสิทธิ์สอบ |
| POST | `/exams/:id/publish` | A T | เผยแพร่ข้อสอบ (ตรวจความพร้อมก่อน) |
| POST | `/exams/:id/close` | A T | ปิดการสอบ |
| POST | `/exams/:id/release-results` | A T | ประกาศผลสอบทันที |
| POST | `/exams/:id/regrade` | A T | ตรวจให้คะแนนใหม่ทั้งฉบับ |

## คลังข้อสอบ

| Method | เส้นทาง | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/exams/:examId/questions` | A T | รายการข้อสอบในคลัง |
| POST · PUT · DELETE | `/exams/:examId/questions[/:qid]` | A T | จัดการข้อสอบ (แก้เนื้อหาไม่ได้หลังมีผู้เข้าสอบ) |
| POST | `/exams/:examId/questions/:qid/retire` | A T | ตัดข้อสอบออก/นำกลับมาใช้ |
| POST | `/exams/:examId/questions/reorder` | A T | จัดเรียงลำดับข้อใหม่ |
| POST | `/exams/:examId/questions/import` | A T | นำเข้าจาก CSV |
| GET | `/exams/:examId/questions/export` | A T | ส่งออกเป็น CSV |
| POST | `/exams/:examId/questions/copy-from` | A T | คัดลอกจากข้อสอบฉบับอื่น |

## ห้องสอบและผู้คุมสอบ

| Method | เส้นทาง | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/exams/:examId/rooms` | A T | ห้องสอบพร้อมผู้คุมสอบและสรุปจำนวน |
| POST · PUT · DELETE | `/exams/:examId/rooms[/:roomId]` | A T | จัดการห้องสอบและจำนวนผู้คุมสอบที่ต้องมี |
| GET | `/exams/:examId/rooms/available-teachers` | A T | ครูที่ว่าง พร้อมเตือนการชนตารางคุมสอบ |
| POST | `/exams/:examId/rooms/:roomId/proctors` | A T | จัดครูผู้คุมสอบเข้าห้อง |
| DELETE | `/exams/:examId/rooms/:roomId/proctors/:teacherId` | A T | ถอนผู้คุมสอบ |
| POST | `/exams/:examId/rooms/auto-arrange` | A T | จัดห้องสอบและที่นั่งอัตโนมัติ |

## ผู้เข้าสอบและสิทธิ์สอบ

| Method | เส้นทาง | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/exams/:id/candidates` | A T | รายชื่อผู้เข้าสอบพร้อมสถานะ |
| POST | `/exams/:id/candidates/eligibility` | A T | ตัดสิทธิ์/คืนสิทธิ์สอบรายบุคคล |
| PUT | `/exams/:id/candidates/:studentId` | A T | ปรับชุดข้อสอบ ห้องสอบ ที่นั่ง เวลาพิเศษ |
| POST | `/exams/:id/candidates/sync` | A T | ปรับรายชื่อให้ตรงกับห้องเรียนที่กำหนด |
| POST | `/exams/:id/candidates/redistribute` | A T | กระจายชุดข้อสอบใหม่ |
| GET | `/exams/:id/candidates/export` | A T | ส่งออกใบเซ็นชื่อเข้าสอบ |

## การเข้าสอบ (นักเรียน)

| Method | เส้นทาง | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/attempts/available` | S | ข้อสอบที่เข้าสอบได้ |
| POST | `/attempts/start` | S | เริ่มทำข้อสอบ (ตรวจสิทธิ์ เวลา IP และอุปกรณ์) |
| GET | `/attempts/:id` | S | โหลดข้อสอบที่กำลังทำอยู่ |
| POST | `/attempts/:id/answer` | S | บันทึกคำตอบ |
| POST | `/attempts/:id/heartbeat` | S | ยืนยันสถานะและรับคำสั่งจากผู้คุมสอบ |
| POST | `/attempts/:id/violation` | S | รายงานพฤติกรรมเสี่ยงจากเบราว์เซอร์ |
| POST | `/attempts/:id/snapshot` | S | อัปโหลดภาพจากกล้อง |
| POST | `/attempts/:id/submit` | S | ส่งข้อสอบ |
| GET | `/attempts/:id/result` | S | ผลสอบ (ตามนโยบายการประกาศผล) |
| GET | `/attempts` | S | ประวัติการสอบทั้งหมด |

## การคุมสอบและเฝ้าระวัง

| Method | เส้นทาง | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/proctor/exams` | A T | ข้อสอบที่มีสิทธิ์เฝ้าระวัง |
| GET | `/proctor/exams/:examId/live` | A T | กระดานเฝ้าระวังแบบสด |
| GET | `/proctor/exams/:examId/violations` | A T | บันทึกพฤติกรรมเสี่ยงทั้งหมด |
| GET | `/proctor/attempts/:attemptId` | A T | รายละเอียดรายบุคคลพร้อมไทม์ไลน์ |
| POST | `/proctor/attempts/:attemptId/command` | A T | สั่งการ: `warn` `message` `lock` `unlock` `terminate` `extend_time` `clear_flag` |
| POST | `/proctor/exams/:examId/bulk-command` | A T | สั่งการหลายคนพร้อมกัน |
| POST | `/proctor/exams/:examId/broadcast` | A T | ประกาศถึงผู้เข้าสอบทุกคน |
| POST | `/proctor/exams/:examId/force-submit` | A T | เก็บข้อสอบทั้งห้อง |
| GET | `/proctor/exams/:examId/risk-report` | A T | รายงานพฤติกรรมเสี่ยงพร้อมข้อสังเกต |
| GET | `/proctor/exams/:examId/risk-report/export` | A T | ส่งออกรายงานเป็น CSV |
| GET | `/proctor/overview` | A | ภาพรวมพฤติกรรมเสี่ยงทั้งระบบ |

## การวิเคราะห์ข้อสอบ

| Method | เส้นทาง | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/analysis/analyzable-exams` | A T | ข้อสอบที่มีผลสอบให้วิเคราะห์ |
| GET | `/analysis/exams/:examId/items` | A T | วิเคราะห์รายข้อ (p, D, r, ตัวลวง, ผลการตัดสิน) |
| POST | `/analysis/exams/:examId/items/save` | A T | บันทึกผลวิเคราะห์ไว้อ้างอิง |
| POST | `/analysis/exams/:examId/items/retire-recommended` | A T | ตัดข้อที่ควรตัดทิ้งทั้งหมด |
| GET | `/analysis/exams/:examId/statistics` | A T | สถิติบรรยาย ความเชื่อมั่น ANOVA คะแนนมาตรฐาน |
| GET | `/analysis/exams/:examId/by-indicator` | A T | วิเคราะห์รายตัวชี้วัดและระดับพฤติกรรม |
| GET | `/analysis/compare` | A T | เปรียบเทียบข้อสอบหลายฉบับ (`?exam_ids=1,2,3`) |
| GET | `/analysis/pretest-posttest` | A T | วิเคราะห์ก่อนเรียน-หลังเรียน |
| GET | `/analysis/exams/:examId/items/export` | A T | ส่งออกผลวิเคราะห์รายข้อ |
| GET | `/analysis/exams/:examId/raw-export` | A T | ส่งออกข้อมูลดิบ 0/1 matrix |
| GET | `/analysis/exams/:examId/scores-export` | A T | ส่งออกคะแนนพร้อมคะแนนมาตรฐาน |

**พารามิเตอร์เสริมของกลุ่มวิเคราะห์:** `classroom_id` (เฉพาะห้องเรียน),
`exclude_flagged=1` (ไม่นับผู้ที่ถูกตั้งข้อสงสัย), `p_min` `p_max` `r_min` (ปรับเกณฑ์เฉพาะครั้ง)

## ประกาศ แจ้งเตือน และตั้งค่า

| Method | เส้นทาง | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/announcements` | ทุกบทบาท | บอร์ดประกาศที่ผู้ใช้มีสิทธิ์เห็น |
| GET | `/announcements/manage` | A T | ประกาศที่จัดการได้ |
| POST · PUT · DELETE | `/announcements[/:id]` | A T | จัดการประกาศ |
| GET | `/notifications` | ทุกบทบาท | การแจ้งเตือนรายบุคคล |
| POST | `/notifications/:id/read` · `/notifications/read-all` | ทุกบทบาท | ทำเครื่องหมายว่าอ่านแล้ว |
| GET | `/settings/public` | — | ข้อมูลระบบสำหรับหน้าเข้าสู่ระบบ |
| GET | `/settings/constants` | ทุกบทบาท | ค่าคงที่ที่ส่วนหน้าใช้ |
| GET · PUT | `/settings` | A | อ่าน/บันทึกการตั้งค่าระบบ |
| GET | `/settings/audit-logs` | A | บันทึกการใช้งานระบบ |
| POST | `/settings/backup` · GET `/settings/backups` | A | สำรองฐานข้อมูล |
| GET | `/settings/health` | A | สถานะระบบและเซิร์ฟเวอร์ |
| GET | `/dashboard` | ทุกบทบาท | ข้อมูลหน้าหลักตามบทบาท |

## คลาวด์และสถานะการเชื่อมต่อ

| Method | เส้นทาง | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/cloud/ping` | — | ตรวจว่าเซิร์ฟเวอร์ติดต่อได้ (ใช้แสดงสถานะออนไลน์/ออฟไลน์) |
| GET | `/cloud/status` | A | สถานะโดยละเอียด: ข้อมูลยืนยันตัวตน การสำรองข้อมูล และที่เก็บไฟล์ |
| POST | `/cloud/test` | A | ทดสอบการเชื่อมต่อ Firestore และที่เก็บไฟล์จริง |
| POST | `/cloud/sync` | A | ส่งข้อมูลที่ค้างในคิวขึ้นคลาวด์ทันที |
| POST | `/cloud/snapshot` | A | ส่งข้อมูลทั้งระบบขึ้นคลาวด์ใหม่ทั้งชุด |
| POST | `/cloud/restore` | A | กู้คืนข้อมูลจากคลาวด์ (ต้องส่ง `confirm: "RESTORE"`) |
| POST | `/cloud/backup` | A | สำรองฐานข้อมูลแล้วอัปโหลดขึ้นที่เก็บไฟล์ที่ตั้งค่าไว้ |
| POST | `/cloud/storage/migrate` | A | ย้ายไฟล์ที่ค้างในเครื่องขึ้นคลาวด์ |

**ตัวอย่างผลลัพธ์ของ `/cloud/ping`** (เส้นทางเดียวที่ไม่ต้องยืนยันตัวตน)

```json
{
  "server": "online",
  "time": "2569-01-15T03:20:11.000Z",
  "cloud": { "enabled": true, "online": true, "pending": 0 }
}
```

### การทำงานขณะออฟไลน์

เส้นทางที่ฝั่งนักเรียนเก็บไว้ส่งภายหลังเมื่อขาดการเชื่อมต่อ

| เส้นทาง | การรวมรายการซ้ำ |
| --- | --- |
| `POST /attempts/:id/answer` | รวมตามข้อสอบ — ตอบข้อเดิมซ้ำจะทับรายการเดิม |
| `POST /attempts/:id/violation` | เก็บทุกเหตุการณ์ พร้อมฟิลด์ `occurred_at` ของเวลาที่เกิดจริง |
| `POST /attempts/:id/submit` | รวมเป็นรายการเดียวต่อการสอบหนึ่งครั้ง |

ฟิลด์ `occurred_at` ที่ฝั่งนักเรียนส่งมาจะถูกตรวจสอบให้อยู่ในช่วงเวลาสอบจริงเสมอ
(ไม่ก่อนเวลาเริ่มสอบ และไม่เกินเวลาปัจจุบัน) เพื่อป้องกันการปลอมแปลงเวลา

---

---

## การสื่อสารเวลาจริง (Socket.IO)

เชื่อมต่อพร้อมแนบ token

```js
const socket = io({ auth: { token } });
```

### คำสั่งที่ส่งไปยังเซิร์ฟเวอร์

| เหตุการณ์ | ผู้ใช้ | คำอธิบาย |
| --- | --- | --- |
| `proctor:watch` | A T | เข้าเฝ้าระวังการสอบ (ส่ง `examId`) |
| `proctor:unwatch` | A T | ออกจากการเฝ้าระวัง |
| `attempt:join` | S | เข้าห้องรับคำสั่งระหว่างสอบ (ส่ง `attemptId`) |

### เหตุการณ์ที่เซิร์ฟเวอร์ส่งมา

| เหตุการณ์ | ผู้รับ | คำอธิบาย |
| --- | --- | --- |
| `violation:new` | ผู้คุมสอบ | พบพฤติกรรมเสี่ยง พร้อมข้อมูลผู้สอบและคะแนนความเสี่ยง |
| `attempt:started` / `attempt:finished` | ผู้คุมสอบ | มีผู้เริ่มสอบ / ส่งข้อสอบ |
| `attempt:progress` / `attempt:heartbeat` | ผู้คุมสอบ | ความคืบหน้าและสถานะการเชื่อมต่อ |
| `snapshot:new` | ผู้คุมสอบ | มีภาพจากกล้องใหม่ |
| `proctor:command` | นักเรียน | คำสั่งจากผู้คุมสอบ (มี `id` สำหรับกันข้อความซ้ำ) |
| `attempt:locked` | นักเรียน | ข้อสอบถูกล็อก |
| `notification:new` | รายบุคคล | การแจ้งเตือนใหม่ |
| `announcement:new` | ทุกคน | ประกาศใหม่บนบอร์ด |

---

## รูปแบบข้อผิดพลาด

```json
{ "error": "ข้อความอธิบายเป็นภาษาไทย", "code": "OPTIONAL_CODE" }
```

| รหัส | ความหมาย |
| --- | --- |
| 400 | ข้อมูลที่ส่งมาไม่ถูกต้อง |
| 401 | ยังไม่เข้าสู่ระบบ หรือเซสชันหมดอายุ |
| 403 | ไม่มีสิทธิ์ใช้งานส่วนนี้ |
| 404 | ไม่พบข้อมูล |
| 409 | ขัดแย้ง เช่น เข้าสอบจากอุปกรณ์อื่นอยู่แล้ว |
| 410 | หมดเวลาสอบ ระบบส่งข้อสอบอัตโนมัติแล้ว |
| 423 | ข้อสอบถูกล็อก หรือบัญชีถูกล็อกชั่วคราว |
| 428 | ต้องเปลี่ยนรหัสผ่านก่อนใช้งาน |
| 429 | เรียกใช้งานถี่เกินไป |
