/**
 * ชุดทดสอบความถูกต้องของสูตรสถิติ
 * เทียบกับค่าที่คำนวณด้วยมือ / Excel / SPSS
 *   รันด้วย : npm test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../server/utils/stats.js';

const close = (actual, expected, tolerance = 1e-4, message = '') => {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message} ได้ ${actual} แต่ควรเป็น ${expected} (คลาดเคลื่อนเกิน ${tolerance})`
  );
};

describe('สถิติบรรยาย', () => {
  const x = [2, 4, 4, 4, 5, 5, 7, 9];

  test('ค่าเฉลี่ย มัธยฐาน ฐานนิยม', () => {
    assert.equal(S.mean(x), 5);
    assert.equal(S.median(x), 4.5);
    assert.deepEqual(S.mode(x), [4]);
  });

  test('ส่วนเบี่ยงเบนมาตรฐานแบบกลุ่มตัวอย่างและประชากร', () => {
    close(S.stdDev(x), 2.13809, 1e-4, 'SD กลุ่มตัวอย่าง');
    close(S.populationStdDev(x), 2, 1e-9, 'SD ประชากร');
    close(S.variance(x), 4.5714, 1e-4, 'ความแปรปรวน');
  });

  test('ความเบ้และความโด่ง (ตรงกับสูตร SKEW/KURT ของ Excel)', () => {
    close(S.skewness(x), 0.8184876, 1e-6, 'ความเบ้');
    close(S.kurtosis(x), 0.940625, 1e-6, 'ความโด่ง');   // ค่าที่คำนวณด้วยเศษส่วนได้พอดี
  });

  test('ควอร์ไทล์แบบ PERCENTILE.INC', () => {
    assert.equal(S.percentile(x, 0.25), 4);
    assert.equal(S.percentile(x, 0.5), 4.5);
    assert.equal(S.percentile(x, 0.75), 5.5);
  });

  test('describe คืนค่าครบและไม่ล้มเมื่อไม่มีข้อมูล', () => {
    const d = S.describe(x);
    assert.equal(d.n, 8);
    assert.equal(d.min, 2);
    assert.equal(d.max, 9);
    assert.equal(d.range, 7);
    const emptyResult = S.describe([]);
    assert.equal(emptyResult.n, 0);
    assert.equal(emptyResult.mean, null);
  });

  test('สหสัมพันธ์แบบเพียร์สัน', () => {
    close(S.pearson([1, 2, 3, 4, 5], [2, 4, 6, 8, 10]), 1, 1e-9, 'สัมพันธ์ทางบวกสมบูรณ์');
    close(S.pearson([1, 2, 3, 4, 5], [10, 8, 6, 4, 2]), -1, 1e-9, 'สัมพันธ์ทางลบสมบูรณ์');
    assert.equal(S.pearson([1, 1, 1], [1, 2, 3]), null, 'ไม่มีการกระจายต้องคืน null');
  });
});

describe('การแจกแจงและค่าความน่าจะเป็น', () => {
  test('ค่า p ของการแจกแจงที (เทียบตารางสถิติ)', () => {
    close(S.tDistPValue(2.101, 18), 0.0500, 1e-3, 't=2.101 df=18');
    close(S.tDistPValue(2.000, 60), 0.0500, 1e-3, 't=2.000 df=60');
    close(S.tDistPValue(0, 10), 1, 1e-6, 't=0 ต้องได้ p=1');
  });

  test('ค่า p ของการแจกแจงเอฟ', () => {
    close(S.fDistPValue(4.26, 1, 10), 0.0659, 1e-3, 'F=4.26 df(1,10)');
  });

  test('ฟังก์ชันการแจกแจงสะสมปกติ', () => {
    close(S.normalCDF(0), 0.5, 1e-6);
    close(S.normalCDF(1.96), 0.975, 1e-3);
    close(S.normalCDF(-1.96), 0.025, 1e-3);
  });
});

describe('ค่าความเชื่อมั่นของแบบทดสอบ', () => {
  // ตัวอย่างที่คำนวณด้วยมือได้: ผู้สอบ 5 คน ข้อสอบ 4 ข้อ
  const matrix = [
    [1, 1, 1, 1],
    [1, 1, 1, 0],
    [1, 1, 0, 0],
    [1, 0, 0, 0],
    [0, 0, 0, 0],
  ];

  test('KR-20 ตรงกับการคำนวณด้วยมือ', () => {
    // Σpq = .16+.24+.24+.16 = 0.8 , ความแปรปรวนประชากรของคะแนนรวม = 2
    // KR20 = (4/3)(1 - 0.8/2) = 0.8
    close(S.kr20(matrix), 0.8, 1e-9);
  });

  test('แอลฟาของครอนบาคเท่ากับ KR-20 เมื่อให้คะแนน 0/1', () => {
    close(S.cronbachAlpha(matrix), S.kr20(matrix), 1e-9);
  });

  test('ความคลาดเคลื่อนมาตรฐานของการวัด', () => {
    close(S.standardErrorOfMeasurement(10, 0.75), 5, 1e-9, 'SEM = 10 × √(1−0.75)');
    assert.equal(S.standardErrorOfMeasurement(10, null), null);
  });

  test('แปลความหมายค่าความเชื่อมั่น', () => {
    assert.equal(S.interpretReliability(0.92).key, 'excellent');
    assert.equal(S.interpretReliability(0.75).key, 'acceptable');
    assert.equal(S.interpretReliability(0.4).key, 'unacceptable');
  });

  test('ข้อมูลน้อยเกินไปต้องคืน null ไม่ใช่ค่าที่ผิด', () => {
    assert.equal(S.kr20([[1, 0, 1]]), null);
    assert.equal(S.cronbachAlpha([]), null);
  });
});

describe('การวิเคราะห์ข้อสอบรายข้อ', () => {
  /** สร้างข้อมูลผู้สอบ 20 คน : กลุ่มเก่ง 10 คน กลุ่มอ่อน 10 คน */
  function buildFixture() {
    const questions = [
      { id: 1, question_no: 1, question_text: 'ข้อที่จำแนกได้ดี',
        choices: [{ id: 11, label: 'ก', is_correct: 1 }, { id: 12, label: 'ข', is_correct: 0 }] },
      { id: 2, question_no: 2, question_text: 'ข้อที่ง่ายเกินไป',
        choices: [{ id: 21, label: 'ก', is_correct: 1 }, { id: 22, label: 'ข', is_correct: 0 }] },
      { id: 3, question_no: 3, question_text: 'ข้อที่จำแนกกลับทาง',
        choices: [{ id: 31, label: 'ก', is_correct: 1 }, { id: 32, label: 'ข', is_correct: 0 }] },
    ];

    const matrix = [];
    const responses = [];
    const studentTotals = [];
    for (let i = 0; i < 20; i++) {
      const strong = i < 10;
      // ข้อ 1 : กลุ่มเก่งตอบถูกหมด กลุ่มอ่อนตอบผิดหมด  → จำแนกได้ดีมาก
      const q1 = strong ? 1 : 0;
      // ข้อ 2 : ทุกคนตอบถูก → ง่ายเกินไป ไม่จำแนก
      const q2 = 1;
      // ข้อ 3 : กลุ่มอ่อนตอบถูก กลุ่มเก่งตอบผิด → จำแนกกลับทาง
      const q3 = strong ? 0 : 1;
      matrix.push([q1, q2, q3]);
      responses.push({ 1: q1 ? 11 : 12, 2: q2 ? 21 : 22, 3: q3 ? 31 : 32 });
      studentTotals.push(strong ? 8 : 3);
    }
    return { questions, matrix, responses, studentTotals };
  }

  const { questions, matrix, responses, studentTotals } = buildFixture();
  const items = S.analyzeItems({ studentTotals, matrix, questions, responses });

  test('ค่าความยากง่าย (p) คำนวณถูกต้อง', () => {
    close(items[0].p_value, 0.5, 1e-9, 'ข้อ 1');
    close(items[1].p_value, 1.0, 1e-9, 'ข้อ 2 ทุกคนตอบถูก');
    close(items[2].p_value, 0.5, 1e-9, 'ข้อ 3');
  });

  test('อำนาจจำแนกแยกข้อดี ข้อไม่จำแนก และข้อกลับทางได้', () => {
    close(items[0].discrimination, 1.0, 1e-9, 'ข้อจำแนกได้ดีที่สุด D=1');
    close(items[1].discrimination, 0, 1e-9, 'ข้อที่ทุกคนตอบถูก D=0');
    close(items[2].discrimination, -1.0, 1e-9, 'ข้อจำแนกกลับทาง D=-1');
  });

  test('ตัดสินคุณภาพข้อสอบได้ตรงตามเกณฑ์', () => {
    assert.equal(items[0].verdict_key, 'excellent', 'ข้อ 1 ต้องเป็นข้อสอบดีมาก');
    assert.equal(items[1].verdict_key, 'reject', 'ข้อ 2 ง่ายเกินไป ต้องแนะนำให้ตัดทิ้ง');
    assert.equal(items[2].verdict_key, 'reject', 'ข้อ 3 จำแนกกลับทาง ต้องแนะนำให้ตัดทิ้ง');
  });

  test('ให้เหตุผลประกอบการตัดสินเป็นภาษาไทย', () => {
    assert.ok(items[1].reasons.length > 0, 'ข้อที่ควรตัดทิ้งต้องมีเหตุผลกำกับ');
    assert.ok(items[2].reasons.some((r) => r.includes('ติดลบ')), 'ต้องระบุว่าอำนาจจำแนกติดลบ');
  });

  test('วิเคราะห์ตัวลวงได้ถูกต้อง', () => {
    const wrongChoice = items[1].distractors.find((d) => !d.is_correct);
    assert.equal(wrongChoice.count, 0);
    assert.ok(wrongChoice.status.includes('ไม่มีผู้เลือก'));
  });

  test('แปลความหมายค่าความยากและอำนาจจำแนก', () => {
    assert.equal(S.interpretDifficulty(0.5), 'ยากง่ายพอเหมาะ');
    assert.equal(S.interpretDifficulty(0.1), 'ยากมาก');
    assert.equal(S.interpretDiscrimination(0.45), 'จำแนกได้ดีมาก');
    assert.equal(S.interpretDiscrimination(-0.2), 'จำแนกกลับทาง (ผิดปกติ)');
  });
});

describe('สถิติเชิงอนุมานสำหรับงานวิจัย', () => {
  test('การทดสอบทีแบบสองกลุ่มอิสระ', () => {
    const g1 = [23, 25, 27, 29, 31, 33, 35];
    const g2 = [18, 20, 22, 24, 26, 28, 30];
    const r = S.independentTTest(g1, g2);
    assert.equal(r.n1, 7);
    assert.equal(r.mean_diff, 5);
    assert.ok(r.t > 0, 'กลุ่มแรกมีค่าเฉลี่ยสูงกว่า ค่า t ต้องเป็นบวก');
    assert.ok(r.p_value > 0 && r.p_value < 1);
  });

  test('การทดสอบทีแบบกลุ่มสัมพันธ์ (ก่อนเรียน-หลังเรียน)', () => {
    const before = [10, 12, 14, 11, 13, 15, 12, 14];
    const after = [15, 18, 19, 16, 18, 20, 17, 19];
    const r = S.pairedTTest(before, after);
    assert.equal(r.n, 8);
    assert.ok(r.mean_diff > 0, 'คะแนนหลังเรียนต้องสูงกว่า');
    assert.ok(r.significant, 'ความแตกต่างชัดเจนต้องมีนัยสำคัญ');
    assert.ok(r.cohens_d > 0.8, 'ขนาดอิทธิพลต้องสูง');
  });

  test('การวิเคราะห์ความแปรปรวนทางเดียว', () => {
    const r = S.oneWayAnova([
      { name: 'ม.4/1', values: [10, 12, 11, 13, 12] },
      { name: 'ม.4/2', values: [20, 22, 21, 23, 22] },
      { name: 'ม.4/3', values: [30, 32, 31, 33, 32] },
    ]);
    assert.equal(r.df_between, 2);
    assert.equal(r.df_within, 12);
    assert.ok(r.significant, 'กลุ่มที่ต่างกันชัดเจนต้องมีนัยสำคัญ');
    assert.ok(r.eta_squared > 0.9, 'สัดส่วนความแปรปรวนที่อธิบายได้ต้องสูง');
  });

  test('ANOVA ต้องคืน null เมื่อกลุ่มไม่พอ', () => {
    assert.equal(S.oneWayAnova([{ name: 'a', values: [1, 2] }]), null);
  });

  test('ดัชนีประสิทธิผล', () => {
    const r = S.effectivenessIndex([10, 10, 10], [18, 18, 18], 20);
    // (54 - 30) / (60 - 30) = 0.8
    close(r.effectiveness_index, 0.8, 1e-9);
    assert.equal(r.interpretation, 'พัฒนาการสูง');
  });
});

describe('คะแนนมาตรฐาน', () => {
  test('คะแนน z และคะแนน T', () => {
    close(S.zScore(60, 50, 10), 1, 1e-9);
    close(S.tScore(60, 50, 10), 60, 1e-9);
    close(S.tScore(50, 50, 10), 50, 1e-9);
    assert.equal(S.zScore(60, 50, 0), null, 'SD เป็นศูนย์ต้องคืน null');
  });

  test('ตำแหน่งเปอร์เซ็นไทล์', () => {
    const values = [10, 20, 30, 40, 50];
    close(S.percentileRank(30, values), 50, 1e-9);
    close(S.percentileRank(10, values), 10, 1e-9);
  });

  test('การแจกแจงความถี่เป็นช่วง', () => {
    const bins = S.frequencyDistribution([0, 10, 20, 30, 40, 50], 5, 0, 50);
    assert.equal(bins.length, 5);
    assert.equal(bins.reduce((s, b) => s + b.count, 0), 6, 'ผลรวมความถี่ต้องเท่าจำนวนข้อมูล');
  });
});
