/** ตัวช่วยเกี่ยวกับรูปแบบข้อมูลไทย : พ.ศ. / ระดับชั้น / เกรด */

export const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

export const GRADE_LEVELS = ['ม.1', 'ม.2', 'ม.3', 'ม.4', 'ม.5', 'ม.6'];

export const LEARNING_AREAS = [
  'ภาษาไทย', 'คณิตศาสตร์', 'วิทยาศาสตร์และเทคโนโลยี', 'สังคมศึกษา ศาสนาและวัฒนธรรม',
  'สุขศึกษาและพลศึกษา', 'ศิลปะ', 'การงานอาชีพ', 'ภาษาต่างประเทศ',
];

export const BLOOM_LEVELS = ['จำ', 'เข้าใจ', 'ประยุกต์ใช้', 'วิเคราะห์', 'ประเมินค่า', 'สร้างสรรค์'];

/** ปีการศึกษาปัจจุบัน (พ.ศ.) โดยถือว่าปีการศึกษาเริ่มเดือนพฤษภาคม */
export function currentAcademicYear(date = new Date()) {
  const year = date.getFullYear() + 543;
  return String(date.getMonth() + 1 >= 5 ? year : year - 1);
}

/** แปลงคะแนนร้อยละเป็นระดับผลการเรียน 8 ระดับ ตามเกณฑ์ สพฐ. */
export function toThaiGrade(percent) {
  if (percent === null || percent === undefined || !isFinite(percent)) return null;
  if (percent >= 80) return '4';
  if (percent >= 75) return '3.5';
  if (percent >= 70) return '3';
  if (percent >= 65) return '2.5';
  if (percent >= 60) return '2';
  if (percent >= 55) return '1.5';
  if (percent >= 50) return '1';
  return '0';
}

/** คำอธิบายระดับผลการเรียน */
export function gradeLabel(grade) {
  const map = {
    '4': 'ดีเยี่ยม', '3.5': 'ดีมาก', '3': 'ดี', '2.5': 'ค่อนข้างดี',
    '2': 'ปานกลาง', '1.5': 'พอใช้', '1': 'ผ่านเกณฑ์ขั้นต่ำ', '0': 'ต่ำกว่าเกณฑ์',
  };
  return map[grade] || '-';
}

/** ตรวจสอบเลขประจำตัวประชาชนไทย 13 หลัก */
export function isValidCitizenId(id) {
  if (!id) return true; // ไม่บังคับกรอก
  const digits = String(id).replace(/\D/g, '');
  if (digits.length !== 13) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(digits[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(digits[12]);
}

/** ชื่อเต็มพร้อมคำนำหน้า */
export function fullName(user) {
  if (!user) return '';
  return [user.prefix, user.first_name, user.last_name].filter(Boolean).join(' ').trim();
}

/** ตัวอักษรไทยสำหรับชุดข้อสอบ/ตัวเลือก */
export const THAI_SET_LETTERS = ['ก', 'ข', 'ค', 'ง', 'จ', 'ฉ', 'ช', 'ซ', 'ฌ', 'ญ',
  'ฎ', 'ฏ', 'ฐ', 'ฑ', 'ฒ', 'ณ', 'ด', 'ต', 'ถ', 'ท', 'ธ', 'น', 'บ', 'ป', 'ผ', 'ฝ'];

export function setLetter(index) {
  return THAI_SET_LETTERS[index] || `ชุดที่ ${index + 1}`;
}
