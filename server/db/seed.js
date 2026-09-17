/**
 * สร้างข้อมูลตัวอย่างสำหรับทดลองใช้งานระบบ
 *   node server/db/seed.js            # เพิ่มข้อมูลตัวอย่าง
 *   node server/db/seed.js --reset    # ล้างฐานข้อมูลแล้วสร้างใหม่
 *   node server/db/seed.js --results  # สร้างผลสอบจำลองเพื่อทดลองหน้าวิเคราะห์ข้อสอบ
 */
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import { db, initSchema, setSetting } from './database.js';
import { config } from '../config.js';
import { generateExamSets, syncExamCandidates, gradeAttempt } from '../services/examService.js';
import { toSqlDate, shuffleSeeded } from '../utils/helpers.js';
import { currentAcademicYear } from '../utils/thai.js';

const args = process.argv.slice(2);
const RESET = args.includes('--reset');
const WITH_RESULTS = args.includes('--results') || args.includes('--reset');

if (RESET) {
  console.log('[seed] ล้างข้อมูลเดิมทั้งหมด...');
  db.pragma('foreign_keys = OFF');
  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
  ).all();
  for (const t of tables) db.exec(`DROP TABLE IF EXISTS ${t.name}`);
  db.pragma('foreign_keys = ON');
}

initSchema();

const YEAR = currentAcademicYear();
const PASSWORD = 'Exam@1234';
const hash = bcrypt.hashSync(PASSWORD, config.bcryptRounds);

const exists = db.prepare("SELECT COUNT(*) AS c FROM subjects").get().c;
if (exists > 0 && !RESET) {
  console.log('[seed] มีข้อมูลอยู่แล้ว หากต้องการสร้างใหม่ให้ใช้ --reset');
  process.exit(0);
}

console.log('[seed] กำลังสร้างข้อมูลตัวอย่าง...');

setSetting('school_name', 'โรงเรียนมัธยมสาธิตสมาร์ทเอ็กแซม');
setSetting('academic_year', YEAR);

/* --------------------------------- ผู้ใช้งาน --------------------------------- */

const insertUser = db.prepare(`
  INSERT INTO users (username, password_hash, role, prefix, first_name, last_name,
                     student_code, teacher_code, email, classroom_id, department,
                     is_super_admin, status, must_change_pw)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'active', 0)
`);

// ผู้ดูแลระบบเพิ่มเติม
const adminId = insertUser.run('admin2', hash, 'admin', 'นางสาว', 'ศศิธร', 'ผู้ดูแลระบบ',
  null, 'ADM002', 'admin2@school.ac.th', null, 'งานวัดผล', 0).lastInsertRowid;

// ครู
const teacherData = [
  ['teacher01', 'นาย', 'สมชาย', 'ใจดี', 'T001', 'คณิตศาสตร์'],
  ['teacher02', 'นาง', 'สุนิสา', 'วิทยาการ', 'T002', 'วิทยาศาสตร์และเทคโนโลยี'],
  ['teacher03', 'นางสาว', 'ปวีณา', 'ภาษาสวย', 'T003', 'ภาษาไทย'],
  ['teacher04', 'นาย', 'ธนกฤต', 'สังคมดี', 'T004', 'สังคมศึกษา ศาสนาและวัฒนธรรม'],
  ['teacher05', 'นาง', 'อรวรรณ', 'อังกฤษเก่ง', 'T005', 'ภาษาต่างประเทศ'],
];
const teacherIds = teacherData.map(([u, p, f, l, code, dept]) =>
  insertUser.run(u, hash, 'teacher', p, f, l, null, code, `${u}@school.ac.th`, null, dept, 0).lastInsertRowid);

/* -------------------------------- ห้องเรียน -------------------------------- */

const insertClassroom = db.prepare(`
  INSERT INTO classrooms (name, grade_level, room_no, academic_year, semester,
                          homeroom_teacher_id, capacity)
  VALUES (?,?,?,?,1,?,40)
`);
const classroomDefs = [
  ['ม.4/1', 'ม.4', 1, teacherIds[0]],
  ['ม.4/2', 'ม.4', 2, teacherIds[1]],
  ['ม.5/1', 'ม.5', 1, teacherIds[2]],
];
const classroomIds = classroomDefs.map(([name, grade, no, teacher]) =>
  insertClassroom.run(name, grade, no, YEAR, teacher).lastInsertRowid);

/* -------------------------------- นักเรียน -------------------------------- */

const MALE_NAMES = ['ณัฐวุฒิ', 'อนุชา', 'ธีรภัทร', 'สหรัฐ', 'ชยพล', 'ภูริช', 'กิตติพงศ์',
  'ปกรณ์', 'วีรภัทร', 'ธนดล', 'พีรพัฒน์', 'รัชชานนท์', 'อติคุณ', 'กันตพงศ์', 'จักรพรรดิ'];
const FEMALE_NAMES = ['ปิยะดา', 'ศิริพร', 'กมลชนก', 'วราภรณ์', 'พิมพ์ชนก', 'นภัสสร', 'จิรัชญา',
  'อารียา', 'สุชานันท์', 'เบญญาภา', 'ณิชากร', 'ชนิกานต์', 'ศุภิสรา', 'ธัญชนก', 'ปาณิสรา'];
const LAST_NAMES = ['สุขใจ', 'พงษ์ไพบูลย์', 'รุ่งเรือง', 'ทองดี', 'ศรีสุข', 'วงศ์สว่าง',
  'แสงทอง', 'บุญมี', 'จันทร์เพ็ญ', 'ดวงแก้ว', 'ไพศาล', 'มั่งมี', 'เจริญพร', 'อินทร์ทอง',
  'ปัญญาดี'];

const studentIds = [];
let studentCounter = 0;
classroomIds.forEach((classroomId, ci) => {
  for (let i = 0; i < 28; i++) {
    studentCounter++;
    const code = `${YEAR.slice(-2)}${String(ci + 1).padStart(2, '0')}${String(i + 1).padStart(3, '0')}`;
    const isMale = i % 2 === 0;
    const pool = isMale ? MALE_NAMES : FEMALE_NAMES;
    const first = pool[(ci * 14 + Math.floor(i / 2)) % pool.length];
    const last = LAST_NAMES[(ci * 13 + i) % LAST_NAMES.length];
    const prefix = isMale ? 'นาย' : 'นางสาว';
    studentIds.push(
      insertUser.run(code, hash, 'student', prefix, first, last, code, null,
        null, classroomId, null, 0).lastInsertRowid
    );
  }
});

/* --------------------------------- รายวิชา --------------------------------- */

const insertSubject = db.prepare(`
  INSERT INTO subjects (code, name, learning_area, grade_level, credit, hours_per_week,
                        academic_year, semester, default_question_count, default_duration,
                        description, created_by)
  VALUES (?,?,?,?,?,?,?,1,?,?,?,?)
`);
const subjectDefs = [
  ['ค31101', 'คณิตศาสตร์พื้นฐาน', 'คณิตศาสตร์', 'ม.4', 1.5, 3, 40, 60, teacherIds[0], [0, 1]],
  ['ว31101', 'วิทยาศาสตร์ชีวภาพ', 'วิทยาศาสตร์และเทคโนโลยี', 'ม.4', 1.5, 3, 30, 50, teacherIds[1], [0, 1]],
  ['ท31101', 'ภาษาไทยพื้นฐาน', 'ภาษาไทย', 'ม.4', 1.0, 2, 30, 45, teacherIds[2], [0, 1]],
  ['ส32101', 'สังคมศึกษา', 'สังคมศึกษา ศาสนาและวัฒนธรรม', 'ม.5', 1.0, 2, 30, 45, teacherIds[3], [2]],
];

const subjectIds = subjectDefs.map(([code, name, area, grade, credit, hours, qCount, dur, teacher, classes]) => {
  const id = insertSubject.run(code, name, area, grade, credit, hours, YEAR, qCount, dur,
    `รายวิชา${name} ระดับชั้น${grade}`, adminId).lastInsertRowid;
  db.prepare('INSERT INTO subject_teachers (subject_id, teacher_id, is_primary) VALUES (?,?,1)')
    .run(id, teacher);
  for (const ci of classes) {
    db.prepare('INSERT INTO subject_classrooms (subject_id, classroom_id) VALUES (?,?)')
      .run(id, classroomIds[ci]);
  }
  return id;
});

/* -------------------------------- ข้อสอบ -------------------------------- */

/** สร้างข้อสอบปรนัย 4 ตัวเลือกแบบมีเนื้อหาจริง */
function buildQuestionBank(subjectIndex, count) {
  const banks = [
    // คณิตศาสตร์
    (i) => {
      const a = 2 + (i % 9);
      const b = 3 + ((i * 3) % 11);
      const answer = a * b;
      return {
        text: `ข้อ ${i + 1}: ผลคูณของ ${a} กับ ${b} มีค่าเท่ากับข้อใด`,
        choices: [answer, answer + a, answer - b, answer + b + 1].map(String),
        indicator: `ค 1.1 ม.4/${(i % 4) + 1}`,
        bloom: ['จำ', 'เข้าใจ', 'ประยุกต์ใช้', 'วิเคราะห์'][i % 4],
      };
    },
    // วิทยาศาสตร์
    (i) => {
      const topics = [
        ['ออร์แกเนลล์ใดทำหน้าที่สร้างพลังงานให้เซลล์', ['ไมโทคอนเดรีย', 'ไรโบโซม', 'ไลโซโซม', 'กอลจิบอดี']],
        ['กระบวนการสังเคราะห์ด้วยแสงเกิดขึ้นที่ส่วนใดของเซลล์พืช', ['คลอโรพลาสต์', 'นิวเคลียส', 'แวคิวโอล', 'ผนังเซลล์']],
        ['สารพันธุกรรมของสิ่งมีชีวิตส่วนใหญ่คือข้อใด', ['DNA', 'RNA', 'โปรตีน', 'ไขมัน']],
        ['ระบบใดทำหน้าที่ลำเลียงแก๊สออกซิเจนไปยังเซลล์', ['ระบบหมุนเวียนเลือด', 'ระบบขับถ่าย', 'ระบบย่อยอาหาร', 'ระบบโครงกระดูก']],
      ];
      const [q, ch] = topics[i % topics.length];
      return {
        text: `ข้อ ${i + 1}: ${q}`,
        choices: ch,
        indicator: `ว 1.${(i % 3) + 1} ม.4/${(i % 5) + 1}`,
        bloom: ['จำ', 'เข้าใจ', 'ประยุกต์ใช้', 'วิเคราะห์'][i % 4],
      };
    },
    // ภาษาไทย
    (i) => {
      const topics = [
        ['คำใดสะกดถูกต้อง', ['อนุญาต', 'อนุญาติ', 'อณุญาต', 'อนุญาตย์']],
        ['ข้อใดเป็นคำสมาส', ['วิทยาศาสตร์', 'โรงเรียน', 'พ่อแม่', 'กินข้าว']],
        ['"น้ำขึ้นให้รีบตัก" มีความหมายตรงกับข้อใด', ['ทำสิ่งใดให้ถูกจังหวะโอกาส', 'ทำงานอย่างรีบร้อน', 'เก็บออมเงินทอง', 'ช่วยเหลือผู้อื่น']],
        ['ข้อใดใช้คำราชาศัพท์ถูกต้อง', ['เสด็จพระราชดำเนิน', 'เสด็จไปเดิน', 'เดินพระราชดำเนิน', 'ไปเสด็จ']],
      ];
      const [q, ch] = topics[i % topics.length];
      return {
        text: `ข้อ ${i + 1}: ${q}`,
        choices: ch,
        indicator: `ท ${(i % 4) + 1}.1 ม.4/${(i % 3) + 1}`,
        bloom: ['จำ', 'เข้าใจ', 'วิเคราะห์', 'ประเมินค่า'][i % 4],
      };
    },
    // สังคมศึกษา
    (i) => {
      const topics = [
        ['ระบอบการปกครองของประเทศไทยในปัจจุบันคือข้อใด', ['ประชาธิปไตยอันมีพระมหากษัตริย์ทรงเป็นประมุข', 'สมบูรณาญาสิทธิราชย์', 'สาธารณรัฐ', 'คอมมิวนิสต์']],
        ['อาเซียนก่อตั้งขึ้นในปี พ.ศ. ใด', ['2510', '2500', '2520', '2530']],
        ['ข้อใดคือหลักธรรมสำคัญของพระพุทธศาสนา', ['อริยสัจ 4', 'ศีล 227 ข้อ', 'พรหมวิหาร 3', 'มรรค 5']],
        ['เศรษฐกิจพอเพียงเน้นหลักการใดเป็นสำคัญ', ['ความพอประมาณ มีเหตุผล มีภูมิคุ้มกัน', 'การแข่งขันเสรี', 'การค้ากำไรสูงสุด', 'การกู้ยืมเพื่อลงทุน']],
      ];
      const [q, ch] = topics[i % topics.length];
      return {
        text: `ข้อ ${i + 1}: ${q}`,
        choices: ch,
        indicator: `ส ${(i % 5) + 1}.1 ม.5/${(i % 3) + 1}`,
        bloom: ['จำ', 'เข้าใจ', 'วิเคราะห์', 'ประเมินค่า'][i % 4],
      };
    },
  ];
  return Array.from({ length: count }, (_, i) => banks[subjectIndex](i));
}

const insertExam = db.prepare(`
  INSERT INTO exams (subject_id, title, description, exam_type, total_sets, questions_per_set,
                     total_score, passing_score, duration_minutes, start_time, end_time,
                     late_join_minutes, result_policy, result_publish_at, show_answer_key, show_rank,
                     shuffle_questions, shuffle_choices, tab_switch_limit, violation_limit,
                     on_limit_action, webcam_monitor, status, created_by)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,1,?,?,?,0,?,?)
`);
const insertQuestion = db.prepare(`
  INSERT INTO questions (exam_id, question_no, question_type, question_text, score,
                         indicator, bloom_level, explanation, status, created_by)
  VALUES (?,?, 'multiple_choice', ?, 1, ?, ?, ?, 'active', ?)
`);
const insertChoice = db.prepare(
  'INSERT INTO choices (question_id, label, choice_text, is_correct, order_no) VALUES (?,?,?,?,?)'
);

const now = new Date();
const LABELS = ['ก', 'ข', 'ค', 'ง'];

const examDefs = [
  { si: 0, title: 'สอบกลางภาค คณิตศาสตร์พื้นฐาน ภาคเรียนที่ 1', type: 'midterm',
    sets: 4, count: 40, duration: 60, policy: 'immediate',
    start: new Date(now.getTime() - 3 * 86400000), end: new Date(now.getTime() - 3 * 86400000 + 7200000),
    status: 'closed' },
  { si: 1, title: 'ทดสอบก่อนเรียน วิทยาศาสตร์ชีวภาพ', type: 'pretest',
    sets: 2, count: 30, duration: 45, policy: 'immediate',
    start: new Date(now.getTime() - 10 * 86400000), end: new Date(now.getTime() - 10 * 86400000 + 5400000),
    status: 'closed' },
  { si: 1, title: 'ทดสอบหลังเรียน วิทยาศาสตร์ชีวภาพ', type: 'posttest',
    sets: 2, count: 30, duration: 45, policy: 'immediate',
    start: new Date(now.getTime() - 2 * 86400000), end: new Date(now.getTime() - 2 * 86400000 + 5400000),
    status: 'closed' },
  { si: 2, title: 'สอบปลายภาค ภาษาไทยพื้นฐาน', type: 'final',
    sets: 2, count: 30, duration: 45, policy: 'scheduled',
    start: new Date(now.getTime() + 2 * 3600000), end: new Date(now.getTime() + 5 * 3600000),
    publish: new Date(now.getTime() + 26 * 3600000), status: 'published' },
  // แบบทดสอบย่อยที่เปิดให้ทำได้ตลอดสัปดาห์ จึงไม่จำกัดเวลาเข้าสอบสาย (lateJoin = 0)
  { si: 3, title: 'ทดสอบย่อย สังคมศึกษา ครั้งที่ 1', type: 'quiz',
    sets: 1, count: 20, duration: 30, policy: 'manual', lateJoin: 0,
    start: new Date(now.getTime() - 3600000), end: new Date(now.getTime() + 7 * 86400000),
    status: 'published' },
];

const examIds = [];
for (const def of examDefs) {
  const examId = insertExam.run(
    subjectIds[def.si], def.title, `${def.title} ปีการศึกษา ${YEAR}`, def.type,
    def.sets, def.count, 100, 50, def.duration,
    toSqlDate(def.start), toSqlDate(def.end), def.lateJoin ?? 15,
    def.policy, def.publish ? toSqlDate(def.publish) : null,
    def.policy === 'immediate' ? 1 : 0, 1, 3, 10, 'lock',
    def.status, subjectDefs[def.si][8]
  ).lastInsertRowid;

  const bank = buildQuestionBank(def.si, def.count);
  bank.forEach((q, i) => {
    const qid = insertQuestion.run(examId, i + 1, q.text, q.indicator, q.bloom,
      `เฉลย: ${q.choices[0]}`, subjectDefs[def.si][8]).lastInsertRowid;
    // ตัวเลือกแรกเป็นคำตอบที่ถูก แล้วสลับตำแหน่งตามเมล็ดสุ่ม
    const order = shuffleSeeded([0, 1, 2, 3], qid * 31 + 7);
    order.forEach((orig, pos) => {
      insertChoice.run(qid, LABELS[pos], q.choices[orig], orig === 0 ? 1 : 0, pos + 1);
    });
  });

  // ห้องเรียนที่มีสิทธิ์สอบ
  for (const ci of subjectDefs[def.si][9]) {
    db.prepare('INSERT OR IGNORE INTO exam_classrooms (exam_id, classroom_id) VALUES (?,?)')
      .run(examId, classroomIds[ci]);
  }

  generateExamSets(examId);

  // ห้องสอบและผู้คุมสอบ
  const roomCount = subjectDefs[def.si][9].length;
  for (let r = 0; r < roomCount; r++) {
    const roomId = db.prepare(`
      INSERT INTO exam_rooms (exam_id, name, building, capacity, required_proctors)
      VALUES (?,?,?,30,2)
    `).run(examId, `ห้องสอบ ${r + 1}`, `อาคาร ${r + 3}`).lastInsertRowid;
    db.prepare(`
      INSERT INTO exam_room_proctors (exam_room_id, teacher_id, role, assigned_by) VALUES (?,?,?,?)
    `).run(roomId, teacherIds[r % teacherIds.length], 'chief', adminId);
    db.prepare(`
      INSERT INTO exam_room_proctors (exam_room_id, teacher_id, role, assigned_by) VALUES (?,?,?,?)
    `).run(roomId, teacherIds[(r + 3) % teacherIds.length], 'proctor', adminId);
  }

  syncExamCandidates(examId);
  examIds.push(examId);
}

// ตัวอย่างการตัดสิทธิ์สอบ (เวลาเรียนไม่ถึงเกณฑ์)
db.prepare(`
  UPDATE exam_candidates SET eligible=0, ineligible_reason='เวลาเรียนไม่ถึงร้อยละ 80 (ติด มส.)'
  WHERE exam_id=? AND student_id IN (?,?)
`).run(examIds[3], studentIds[5], studentIds[12]);

/* ----------------------------- ผลสอบจำลอง ----------------------------- */

if (WITH_RESULTS) {
  console.log('[seed] กำลังสร้างผลสอบจำลอง...');

  /**
   * จำลองการตอบข้อสอบตามความสามารถของผู้สอบและความยากของข้อ
   * เพื่อให้ผลการวิเคราะห์ข้อสอบมีลักษณะสมจริง (มีทั้งข้อดีและข้อที่ควรตัดทิ้ง)
   */
  function simulateExam(examId, seedBase) {
    const exam = db.prepare('SELECT * FROM exams WHERE id=?').get(examId);
    const candidates = db.prepare(
      'SELECT * FROM exam_candidates WHERE exam_id=? AND eligible=1'
    ).all(examId);

    const questions = db.prepare("SELECT id FROM questions WHERE exam_id=? ORDER BY question_no").all(examId);
    // กำหนดค่าความยากและอำนาจจำแนกแฝงของแต่ละข้อ
    const itemParams = new Map();
    questions.forEach((q, i) => {
      const r = ((i * 2654435761) % 1000) / 1000;
      let difficulty = 0.35 + r * 0.45;      // สัดส่วนตอบถูกฐาน
      let discrimination = 0.5 + ((i * 97) % 100) / 200;
      if (i % 11 === 0) { difficulty = 0.95; discrimination = 0.02; }  // ข้อง่ายเกินไป
      if (i % 13 === 0) { difficulty = 0.12; discrimination = 0.05; }  // ข้อยากเกินไป
      if (i % 17 === 0) { discrimination = -0.35; }                     // ข้อจำแนกกลับทาง
      itemParams.set(q.id, { difficulty, discrimination });
    });

    const insertAttempt = db.prepare(`
      INSERT INTO attempts (exam_id, student_id, exam_set_id, attempt_no, status, started_at,
                            deadline_at, submitted_at, time_spent_sec, ip_address, device_id, released)
      VALUES (?,?,?,1,'submitted',?,?,?,?, '10.1.1.10', 'seed-device', ?)
    `);
    const insertAnswer = db.prepare(`
      INSERT INTO answers (attempt_id, question_id, choice_id, time_spent_sec, change_count, answered_at)
      VALUES (?,?,?,?,?,?)
    `);
    const insertViolation = db.prepare(`
      INSERT INTO violations (attempt_id, exam_id, student_id, type, severity, risk_points, detail, occurred_at)
      VALUES (?,?,?,?,?,?,?,?)
    `);

    const started = new Date(exam.start_time.replace(' ', 'T') + 'Z');

    candidates.forEach((cand, idx) => {
      // ความสามารถของผู้สอบ (0.25 - 0.95) สุ่มจากรหัสนักเรียน เพื่อไม่ให้สัมพันธ์กับชุดข้อสอบ
      const h = Math.abs(Math.sin(cand.student_id * 12.9898 + seedBase * 0.7133) * 43758.5453) % 1;
      const ability = 0.25 + h * 0.7;
      const timeSpent = Math.round(exam.duration_minutes * 60 * (0.45 + (idx % 10) / 20));
      const submittedAt = new Date(started.getTime() + timeSpent * 1000);

      const attemptId = insertAttempt.run(
        examId, cand.student_id, cand.exam_set_id,
        toSqlDate(started), toSqlDate(new Date(started.getTime() + exam.duration_minutes * 60000)),
        toSqlDate(submittedAt), timeSpent, exam.result_policy === 'immediate' ? 1 : 0
      ).lastInsertRowid;

      const setQuestions = db.prepare(`
        SELECT esq.question_id, esq.choice_order FROM exam_set_questions esq
        WHERE esq.exam_set_id=? ORDER BY esq.order_no
      `).all(cand.exam_set_id);

      setQuestions.forEach((sq, qi) => {
        const params = itemParams.get(sq.question_id);
        const choices = db.prepare('SELECT id, is_correct FROM choices WHERE question_id=?')
          .all(sq.question_id);
        const correct = choices.find((c) => c.is_correct);
        const wrong = choices.filter((c) => !c.is_correct);

        // ความน่าจะเป็นในการตอบถูก = ฐาน + อำนาจจำแนก x (ความสามารถ - 0.6)
        const p = Math.min(0.98, Math.max(0.02,
          params.difficulty + params.discrimination * (ability - 0.6)));
        const rand = Math.abs(
          Math.sin(cand.student_id * 3.7 + qi * 91.7 + seedBase * 0.31) * 26011.17
        ) % 1;

        // ผู้สอบบางคนไม่ตอบบางข้อ
        if (rand > 0.985) return;

        const pickedCorrect = rand < p;
        const choiceId = pickedCorrect
          ? correct.id
          : wrong[Math.floor(rand * 1000) % wrong.length].id;

        insertAnswer.run(attemptId, sq.question_id, choiceId,
          Math.round(timeSpent / setQuestions.length), rand > 0.9 ? 1 : 0, toSqlDate(submittedAt));
      });

      // พฤติกรรมเสี่ยงทุจริตจำลองในบางราย
      if (cand.student_id % 9 === 0) {
        const types = [
          ['tab_switch', 'high', 5, 'สลับแท็บระหว่างสอบ'],
          ['window_blur', 'high', 4, 'ออกจากหน้าต่างข้อสอบ'],
          ['copy', 'medium', 4, 'พยายามคัดลอกโจทย์'],
        ];
        let risk = 0, count = 0, tabs = 0;
        types.forEach(([type, sev, pts, detail], ti) => {
          if ((cand.student_id + ti) % 2 === 0) {
            insertViolation.run(attemptId, examId, cand.student_id, type, sev, pts, detail,
              toSqlDate(new Date(started.getTime() + (ti + 1) * 300000)));
            risk += pts; count++;
            if (type === 'tab_switch' || type === 'window_blur') tabs++;
          }
        });
        if (count) {
          db.prepare(`
            UPDATE attempts SET risk_score=?, violation_count=?, tab_switch_count=?, is_flagged=?
            WHERE id=?
          `).run(risk, count, tabs, risk >= 10 ? 1 : 0, attemptId);
        }
      }

      gradeAttempt(attemptId);
    });

    return candidates.length;
  }

  // สร้างผลสอบสำหรับข้อสอบที่ปิดแล้ว
  const closedExams = [examIds[0], examIds[1], examIds[2]];
  closedExams.forEach((id, i) => {
    const n = simulateExam(id, (i + 1) * 12345);
    console.log(`[seed]   - ข้อสอบ #${id}: สร้างผลสอบ ${n} รายการ`);
  });

  // ทดสอบหลังเรียนควรได้คะแนนสูงกว่าก่อนเรียน (สำหรับหน้าวิเคราะห์ก่อน-หลังเรียน)
  db.prepare(`
    UPDATE attempts SET raw_score = MIN(100, raw_score * 1.35),
                        percent = MIN(100, percent * 1.35)
    WHERE exam_id = ?
  `).run(examIds[2]);
}

/* --------------------------------- ประกาศ --------------------------------- */

db.prepare(`
  INSERT INTO announcements (title, content, type, audience, pinned, created_by)
  VALUES (?,?,?,?,?,?)
`).run(
  'ประกาศตารางสอบปลายภาค ภาคเรียนที่ 1',
  'ขอให้นักเรียนทุกคนตรวจสอบตารางสอบและห้องสอบของตนเองในระบบ ' +
  'และเข้าห้องสอบก่อนเวลาสอบอย่างน้อย 15 นาที พร้อมบัตรประจำตัวนักเรียน',
  'warning', 'all', 1, adminId
);
db.prepare(`
  INSERT INTO announcements (title, content, type, audience, created_by)
  VALUES (?,?,?,?,?)
`).run(
  'ระเบียบการสอบออนไลน์',
  'ระหว่างสอบห้ามสลับหน้าจอ ห้ามเปิดโปรแกรมอื่น ห้ามค้นหาข้อมูล ' +
  'ระบบจะบันทึกพฤติกรรมทั้งหมดและแจ้งผู้คุมสอบทันที หากฝ่าฝืนอาจถูกล็อกข้อสอบหรือปรับตกในรายวิชานั้น',
  'urgent', 'students', adminId
);

const summary = db.prepare(`
  SELECT (SELECT COUNT(*) FROM users WHERE role='student') AS students,
         (SELECT COUNT(*) FROM users WHERE role='teacher') AS teachers,
         (SELECT COUNT(*) FROM users WHERE role='admin') AS admins,
         (SELECT COUNT(*) FROM classrooms) AS classrooms,
         (SELECT COUNT(*) FROM subjects) AS subjects,
         (SELECT COUNT(*) FROM exams) AS exams,
         (SELECT COUNT(*) FROM questions) AS questions,
         (SELECT COUNT(*) FROM exam_sets) AS sets,
         (SELECT COUNT(*) FROM attempts) AS attempts
`).get();

console.log('');
console.log('[seed] สร้างข้อมูลตัวอย่างเรียบร้อย');
console.table(summary);
console.log('');
console.log('  บัญชีสำหรับทดลองใช้งาน');
console.log('  ───────────────────────────────────────────────');
console.log(`  ผู้ดูแลระบบ : ${config.defaultAdminUser} / ${config.defaultAdminPass}`);
console.log(`  ผู้ดูแลระบบ : admin2 / ${PASSWORD}`);
console.log(`  ครู         : teacher01 - teacher05 / ${PASSWORD}`);
console.log(`  นักเรียน    : ${db.prepare("SELECT student_code FROM users WHERE role='student' LIMIT 1").get().student_code} (และเลขประจำตัวอื่น) / ${PASSWORD}`);
console.log('');
