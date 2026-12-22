-- ============================================================================
-- CWK Smart Exam : โครงสร้างฐานข้อมูล (SQLite)
-- ระบบทดสอบออนไลน์สำหรับโรงเรียนมัธยมศึกษา
-- ============================================================================

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- ตั้งค่าระบบ (key/value)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settings (
  key         TEXT PRIMARY KEY,
  value       TEXT,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by  INTEGER
);

-- ---------------------------------------------------------------------------
-- ผู้ใช้งาน : ผู้ดูแลระบบ / ครู / นักเรียน
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  username        TEXT NOT NULL UNIQUE,
  password_hash   TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('admin','teacher','student')),
  prefix          TEXT,                       -- คำนำหน้า (นาย/นางสาว/เด็กชาย...)
  first_name      TEXT NOT NULL,
  last_name       TEXT NOT NULL,
  citizen_id      TEXT,                       -- เลขประจำตัวประชาชน (13 หลัก)
  student_code    TEXT UNIQUE,                -- เลขประจำตัวนักเรียน
  teacher_code    TEXT UNIQUE,                -- รหัสครู
  email           TEXT,
  phone           TEXT,
  classroom_id    INTEGER REFERENCES classrooms(id) ON DELETE SET NULL,
  department      TEXT,                       -- กลุ่มสาระการเรียนรู้ (ครู)
  is_super_admin  INTEGER NOT NULL DEFAULT 0, -- ผู้ดูแลระบบสูงสุด ลบไม่ได้
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','inactive')),
  must_change_pw  INTEGER NOT NULL DEFAULT 0,
  last_login_at   TEXT,
  last_login_ip   TEXT,
  failed_logins   INTEGER NOT NULL DEFAULT 0,
  locked_until    TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_classroom ON users(classroom_id);

-- ---------------------------------------------------------------------------
-- ห้องเรียน (ม.1/1 , ม.4/2 ...)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS classrooms (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  name               TEXT NOT NULL,            -- เช่น ม.4/1
  grade_level        TEXT NOT NULL,            -- ม.1 - ม.6
  room_no            INTEGER NOT NULL DEFAULT 1,
  academic_year      TEXT NOT NULL,            -- ปีการศึกษา (พ.ศ.) เช่น 2568
  semester           INTEGER NOT NULL DEFAULT 1,
  homeroom_teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  capacity           INTEGER NOT NULL DEFAULT 40,
  note               TEXT,
  status             TEXT NOT NULL DEFAULT 'active',
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (name, academic_year, semester)
);

-- ---------------------------------------------------------------------------
-- รายวิชา
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS subjects (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  code            TEXT NOT NULL,              -- รหัสวิชา เช่น ท31101
  name            TEXT NOT NULL,              -- ชื่อวิชา
  learning_area   TEXT,                       -- กลุ่มสาระการเรียนรู้
  grade_level     TEXT NOT NULL,              -- ระดับชั้นที่เรียน
  credit          REAL NOT NULL DEFAULT 1.0,  -- หน่วยกิต
  hours_per_week  INTEGER DEFAULT 2,
  academic_year   TEXT NOT NULL,
  semester        INTEGER NOT NULL DEFAULT 1,
  default_question_count INTEGER NOT NULL DEFAULT 40,  -- จำนวนข้อสอบมาตรฐานของรายวิชา
  default_duration       INTEGER NOT NULL DEFAULT 60,  -- เวลาสอบมาตรฐาน (นาที)
  description     TEXT,
  status          TEXT NOT NULL DEFAULT 'active',
  created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (code, academic_year, semester)
);

-- ครูผู้สอนประจำรายวิชา (หลายคนได้)
CREATE TABLE IF NOT EXISTS subject_teachers (
  subject_id  INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  teacher_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_primary  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (subject_id, teacher_id)
);

-- ห้องเรียนที่เรียนรายวิชานี้
CREATE TABLE IF NOT EXISTS subject_classrooms (
  subject_id   INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  classroom_id INTEGER NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
  PRIMARY KEY (subject_id, classroom_id)
);

-- ---------------------------------------------------------------------------
-- การสอบ (ข้อสอบหนึ่งฉบับ = 1 exam ซึ่งมีได้หลายชุด)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS exams (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  subject_id        INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  title             TEXT NOT NULL,
  description       TEXT,
  exam_type         TEXT NOT NULL DEFAULT 'midterm'
                    CHECK (exam_type IN ('pretest','quiz','midterm','final','posttest','standardized')),
  total_sets        INTEGER NOT NULL DEFAULT 1,     -- จำนวนชุดข้อสอบ
  questions_per_set INTEGER NOT NULL DEFAULT 40,    -- จำนวนข้อต่อชุด
  total_score       REAL NOT NULL DEFAULT 100,
  passing_score     REAL NOT NULL DEFAULT 50,
  duration_minutes  INTEGER NOT NULL DEFAULT 60,
  start_time        TEXT,                            -- เวลาเปิดสอบ (ISO)
  end_time          TEXT,                            -- เวลาปิดสอบ (ISO)
  late_join_minutes INTEGER NOT NULL DEFAULT 15,     -- เข้าสอบสายได้ไม่เกิน (นาที)
  max_attempts      INTEGER NOT NULL DEFAULT 1,

  -- การประกาศผล
  result_policy     TEXT NOT NULL DEFAULT 'immediate'
                    CHECK (result_policy IN ('immediate','scheduled','manual','never')),
  result_publish_at TEXT,                            -- เวลาประกาศผล (กรณี scheduled)
  results_published INTEGER NOT NULL DEFAULT 0,      -- ประกาศแล้วหรือยัง (กรณี manual)
  show_score        INTEGER NOT NULL DEFAULT 1,
  show_answer_key   INTEGER NOT NULL DEFAULT 0,      -- เฉลยคำตอบหลังประกาศผล
  show_rank         INTEGER NOT NULL DEFAULT 0,

  -- การสุ่ม
  shuffle_questions INTEGER NOT NULL DEFAULT 1,
  shuffle_choices   INTEGER NOT NULL DEFAULT 1,

  -- ระบบป้องกันการทุจริต
  require_fullscreen   INTEGER NOT NULL DEFAULT 1,
  block_copy_paste     INTEGER NOT NULL DEFAULT 1,
  block_right_click    INTEGER NOT NULL DEFAULT 1,
  block_devtools       INTEGER NOT NULL DEFAULT 1,
  detect_tab_switch    INTEGER NOT NULL DEFAULT 1,
  tab_switch_limit     INTEGER NOT NULL DEFAULT 3,   -- สลับจอเกินกี่ครั้งจึงลงโทษ
  violation_limit      INTEGER NOT NULL DEFAULT 10,  -- คะแนนเสี่ยงสะสมสูงสุด
  on_limit_action      TEXT NOT NULL DEFAULT 'lock'
                       CHECK (on_limit_action IN ('warn','lock','submit')),
  single_session       INTEGER NOT NULL DEFAULT 1,   -- ห้ามเปิดหลายอุปกรณ์/หลายแท็บ
  watermark            INTEGER NOT NULL DEFAULT 1,   -- ลายน้ำชื่อผู้สอบกันแคปหน้าจอ
  webcam_monitor       INTEGER NOT NULL DEFAULT 0,   -- ถ่ายภาพจากกล้องเป็นระยะ
  webcam_interval      INTEGER NOT NULL DEFAULT 60,  -- วินาที
  allow_calculator     INTEGER NOT NULL DEFAULT 0,
  allow_backward       INTEGER NOT NULL DEFAULT 1,   -- ย้อนกลับไปข้อก่อนหน้าได้
  ip_allowlist         TEXT,                          -- เช่น 10.1., 192.168.
  auto_submit          INTEGER NOT NULL DEFAULT 1,

  status            TEXT NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','published','running','closed','archived')),
  created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_exams_subject ON exams(subject_id);
CREATE INDEX IF NOT EXISTS idx_exams_status ON exams(status);

-- ชุดข้อสอบ (ชุด ก ข ค ง)
CREATE TABLE IF NOT EXISTS exam_sets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id    INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  set_code   TEXT NOT NULL,                 -- ก, ข, ค, ง / A, B, C
  set_name   TEXT,
  seed       INTEGER NOT NULL DEFAULT 0,    -- ค่าสุ่มประจำชุด (ทำซ้ำได้)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (exam_id, set_code)
);

-- คลังข้อสอบของการสอบนี้
CREATE TABLE IF NOT EXISTS questions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id        INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  question_no    INTEGER NOT NULL DEFAULT 0,   -- ลำดับในคลัง (ฉบับต้นแบบ)
  question_type  TEXT NOT NULL DEFAULT 'multiple_choice'
                 CHECK (question_type IN ('multiple_choice','true_false','short_answer','essay','matching')),
  question_text  TEXT NOT NULL,
  image_url      TEXT,
  score          REAL NOT NULL DEFAULT 1,
  indicator      TEXT,                         -- ตัวชี้วัด/ผลการเรียนรู้
  bloom_level    TEXT,                         -- ระดับพฤติกรรม (จำ เข้าใจ ประยุกต์ วิเคราะห์ ประเมิน สร้างสรรค์)
  difficulty_tag TEXT,                         -- ระดับความยากที่ครูกำหนด (ง่าย/ปานกลาง/ยาก)
  explanation    TEXT,                         -- คำอธิบายเฉลย
  answer_key     TEXT,                         -- เฉลยสำหรับข้อเขียน/เติมคำ
  status         TEXT NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active','retired','draft')),   -- retired = ตัดทิ้งจากผลวิเคราะห์
  retire_reason  TEXT,
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_questions_exam ON questions(exam_id);

CREATE TABLE IF NOT EXISTS choices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  label       TEXT NOT NULL,             -- ก ข ค ง
  choice_text TEXT NOT NULL,
  image_url   TEXT,
  is_correct  INTEGER NOT NULL DEFAULT 0,
  order_no    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_choices_question ON choices(question_id);

-- ข้อสอบในแต่ละชุด พร้อมลำดับข้อและลำดับตัวเลือก
CREATE TABLE IF NOT EXISTS exam_set_questions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_set_id   INTEGER NOT NULL REFERENCES exam_sets(id) ON DELETE CASCADE,
  question_id   INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  order_no      INTEGER NOT NULL,        -- ข้อที่เท่าไรในชุดนี้
  choice_order  TEXT,                    -- JSON array ของ choice id ตามลำดับที่สลับแล้ว
  UNIQUE (exam_set_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_esq_set ON exam_set_questions(exam_set_id);

-- ---------------------------------------------------------------------------
-- ห้องเรียนที่มีสิทธิ์สอบวิชานี้
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS exam_classrooms (
  exam_id      INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  classroom_id INTEGER NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
  PRIMARY KEY (exam_id, classroom_id)
);

-- ห้องสอบจริง + จำนวนผู้คุมสอบที่ต้องการ
CREATE TABLE IF NOT EXISTS exam_rooms (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id           INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,                -- เช่น ห้องสอบ 1 (อาคาร 3 ห้อง 331)
  building          TEXT,
  capacity          INTEGER NOT NULL DEFAULT 30,
  required_proctors INTEGER NOT NULL DEFAULT 1,   -- ต้องมีผู้คุมสอบกี่คน
  note              TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (exam_id, name)
);

-- ครูผู้คุมสอบประจำห้องสอบ
CREATE TABLE IF NOT EXISTS exam_room_proctors (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_room_id INTEGER NOT NULL REFERENCES exam_rooms(id) ON DELETE CASCADE,
  teacher_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         TEXT NOT NULL DEFAULT 'proctor' CHECK (role IN ('chief','proctor')),
  assigned_at  TEXT NOT NULL DEFAULT (datetime('now')),
  assigned_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (exam_room_id, teacher_id)
);

-- ---------------------------------------------------------------------------
-- ผู้เข้าสอบรายบุคคล : สิทธิ์สอบ / ชุดข้อสอบ / ห้องสอบ
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS exam_candidates (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id       INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exam_set_id   INTEGER REFERENCES exam_sets(id) ON DELETE SET NULL,
  exam_room_id  INTEGER REFERENCES exam_rooms(id) ON DELETE SET NULL,
  seat_no       INTEGER,
  eligible      INTEGER NOT NULL DEFAULT 1,     -- 0 = ไม่มีสิทธิ์สอบ
  ineligible_reason TEXT,                        -- เช่น เวลาเรียนไม่ถึง 80%
  extra_minutes INTEGER NOT NULL DEFAULT 0,      -- เวลาเพิ่มพิเศษ (นักเรียนความต้องการพิเศษ)
  updated_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (exam_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_candidates_exam ON exam_candidates(exam_id);
CREATE INDEX IF NOT EXISTS idx_candidates_student ON exam_candidates(student_id);

-- ---------------------------------------------------------------------------
-- การเข้าสอบ
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attempts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id        INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exam_set_id    INTEGER REFERENCES exam_sets(id) ON DELETE SET NULL,
  attempt_no     INTEGER NOT NULL DEFAULT 1,
  status         TEXT NOT NULL DEFAULT 'in_progress'
                 CHECK (status IN ('in_progress','submitted','auto_submitted','terminated','locked','absent')),
  started_at     TEXT NOT NULL DEFAULT (datetime('now')),
  deadline_at    TEXT,                       -- เวลาหมดอายุของการสอบครั้งนี้
  submitted_at   TEXT,
  last_seen_at   TEXT,
  time_spent_sec INTEGER NOT NULL DEFAULT 0,
  raw_score      REAL,                       -- คะแนนดิบ (จำนวนข้อถูก x score)
  max_score      REAL,
  percent        REAL,
  grade          TEXT,
  passed         INTEGER,
  correct_count  INTEGER,
  wrong_count    INTEGER,
  blank_count    INTEGER,
  risk_score     INTEGER NOT NULL DEFAULT 0, -- คะแนนความเสี่ยงทุจริตสะสม
  violation_count INTEGER NOT NULL DEFAULT 0,
  tab_switch_count INTEGER NOT NULL DEFAULT 0,
  is_flagged     INTEGER NOT NULL DEFAULT 0, -- ถูกตั้งค่าสถานะว่าสงสัยทุจริต
  flag_note      TEXT,
  locked         INTEGER NOT NULL DEFAULT 0, -- ถูกล็อก รอผู้คุมสอบปลดล็อก
  lock_reason    TEXT,
  ip_address     TEXT,
  user_agent     TEXT,
  device_id      TEXT,                       -- ลายนิ้วมืออุปกรณ์/แท็บ
  graded_at      TEXT,
  graded_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  released       INTEGER NOT NULL DEFAULT 0, -- ปล่อยผลให้นักเรียนเห็นแล้ว
  UNIQUE (exam_id, student_id, attempt_no)
);
CREATE INDEX IF NOT EXISTS idx_attempts_exam ON attempts(exam_id);
CREATE INDEX IF NOT EXISTS idx_attempts_student ON attempts(student_id);
CREATE INDEX IF NOT EXISTS idx_attempts_status ON attempts(status);

CREATE TABLE IF NOT EXISTS answers (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id     INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  question_id    INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  choice_id      INTEGER REFERENCES choices(id) ON DELETE SET NULL,
  answer_text    TEXT,
  is_correct     INTEGER,
  score_earned   REAL NOT NULL DEFAULT 0,
  manual_score   REAL,                        -- คะแนนที่ครูให้ (อัตนัย)
  teacher_comment TEXT,
  time_spent_sec INTEGER NOT NULL DEFAULT 0,
  change_count   INTEGER NOT NULL DEFAULT 0,  -- เปลี่ยนคำตอบกี่ครั้ง
  marked         INTEGER NOT NULL DEFAULT 0,  -- ทำเครื่องหมายไว้ทบทวน
  answered_at    TEXT,
  UNIQUE (attempt_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_answers_attempt ON answers(attempt_id);
CREATE INDEX IF NOT EXISTS idx_answers_question ON answers(question_id);

-- ---------------------------------------------------------------------------
-- บันทึกพฤติกรรมเสี่ยงทุจริต
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS violations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id  INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  exam_id     INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,      -- tab_switch, blur, fullscreen_exit, copy, paste, devtools ...
  severity    TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('low','medium','high','critical')),
  risk_points INTEGER NOT NULL DEFAULT 0,
  detail      TEXT,
  meta        TEXT,               -- JSON เพิ่มเติม
  occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_violations_attempt ON violations(attempt_id);
CREATE INDEX IF NOT EXISTS idx_violations_exam ON violations(exam_id);
CREATE INDEX IF NOT EXISTS idx_violations_type ON violations(type);

-- ภาพจากกล้อง (เมื่อเปิดใช้งาน)
CREATE TABLE IF NOT EXISTS proctor_snapshots (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  file_path  TEXT NOT NULL,
  taken_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_snapshots_attempt ON proctor_snapshots(attempt_id);

-- การสั่งการของผู้คุมสอบ (เตือน / ล็อก / ปลดล็อก / ยุติการสอบ / เพิ่มเวลา)
CREATE TABLE IF NOT EXISTS proctor_actions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id   INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  exam_id      INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action       TEXT NOT NULL CHECK (action IN ('warn','lock','unlock','terminate','extend_time','message','clear_flag')),
  message      TEXT,
  minutes      INTEGER,
  acknowledged_at TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pactions_attempt ON proctor_actions(attempt_id);

-- ---------------------------------------------------------------------------
-- บอร์ดประกาศ / แจ้งเตือน
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS announcements (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  content     TEXT NOT NULL,
  type        TEXT NOT NULL DEFAULT 'info' CHECK (type IN ('info','warning','urgent','success')),
  audience    TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all','students','teachers','admins','exam','classroom')),
  exam_id     INTEGER REFERENCES exams(id) ON DELETE CASCADE,
  classroom_id INTEGER REFERENCES classrooms(id) ON DELETE CASCADE,
  pinned      INTEGER NOT NULL DEFAULT 0,
  publish_at  TEXT NOT NULL DEFAULT (datetime('now')),
  expire_at   TEXT,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ann_audience ON announcements(audience);

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  message    TEXT,
  type       TEXT NOT NULL DEFAULT 'info',
  link       TEXT,
  is_read    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read);

-- ---------------------------------------------------------------------------
-- ผลวิเคราะห์ข้อสอบรายข้อ (บันทึกไว้เพื่อการวิจัย/ย้อนดู)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS item_analysis (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id        INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  question_id    INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  sample_size    INTEGER NOT NULL,
  p_value        REAL,      -- ค่าความยากง่าย (p)
  discrimination REAL,      -- ค่าอำนาจจำแนก (D) แบบกลุ่มสูง-กลุ่มต่ำ 27%
  point_biserial REAL,      -- สหสัมพันธ์แบบพอยต์ไบซีเรียล (r_pbis)
  correct_count  INTEGER,
  upper_correct  INTEGER,
  lower_correct  INTEGER,
  distractor_stats TEXT,    -- JSON
  verdict        TEXT,      -- ใช้ได้ดีมาก / ใช้ได้ / ควรปรับปรุง / ควรตัดทิ้ง
  quality_score  REAL,
  analyzed_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (exam_id, question_id)
);

-- ---------------------------------------------------------------------------
-- บันทึกการใช้งานระบบ
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  INTEGER,
  detail     TEXT,
  ip_address TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

-- เซสชันที่ใช้งานอยู่ (ตรวจจับการเข้าใช้หลายอุปกรณ์)
CREATE TABLE IF NOT EXISTS active_sessions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_id   TEXT NOT NULL UNIQUE,
  device_id  TEXT,
  ip_address TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen  TEXT NOT NULL DEFAULT (datetime('now')),
  revoked    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON active_sessions(user_id);

-- ---------------------------------------------------------------------------
-- ทะเบียนไฟล์ที่เก็บไว้ (รองรับทั้งในเครื่อง Google Cloud Storage และ Google Drive)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS storage_objects (
  key          TEXT PRIMARY KEY,          -- เส้นทางเชิงตรรกะ เช่น snapshots/5/attempt-12.jpg
  driver       TEXT NOT NULL,             -- local | gcs | drive
  remote_id    TEXT,                      -- รหัสไฟล์ฝั่งผู้ให้บริการ (Drive ต้องใช้)
  content_type TEXT,
  size         INTEGER,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_storage_driver ON storage_objects(driver);

-- ---------------------------------------------------------------------------
-- คิวสำรองข้อมูลขึ้นคลาวด์ (Firestore) — บันทึกทุกการเปลี่ยนแปลงเพื่อส่งขึ้นภายหลัง
-- ทำให้ระบบทำงานต่อได้แม้อินเทอร์เน็ตขัดข้อง แล้วค่อยส่งเมื่อกลับมาออนไลน์
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cloud_outbox (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  collection  TEXT NOT NULL,              -- ชื่อตารางต้นทาง
  doc_id      TEXT NOT NULL,              -- รหัสเอกสาร
  operation   TEXT NOT NULL DEFAULT 'upsert' CHECK (operation IN ('upsert','delete')),
  payload     TEXT,                       -- JSON ของข้อมูล (ว่างได้กรณีลบ)
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  queued_at   TEXT NOT NULL DEFAULT (datetime('now')),
  -- แก้ไขเอกสารเดิมซ้ำหลายครั้งจะรวมเป็นรายการเดียว ส่งขึ้นคลาวด์ครั้งเดียวพอ
  UNIQUE (collection, doc_id)
);
CREATE INDEX IF NOT EXISTS idx_outbox_queue ON cloud_outbox(id);

-- สถานะการเชื่อมต่อคลาวด์ (ใช้แสดงสถานะออนไลน์/ออฟไลน์)
CREATE TABLE IF NOT EXISTS cloud_status (
  key         TEXT PRIMARY KEY,
  value       TEXT,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
