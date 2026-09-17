/**
 * ============================================================================
 *  โมดูลสถิติเพื่อการวัดและประเมินผล / การวิเคราะห์ข้อสอบ
 *  ใช้สูตรมาตรฐานทางการวัดผลการศึกษา เพื่อนำค่าไปใช้ในงานวิจัยได้จริง
 * ============================================================================
 */

/* -------------------------------------------------------------------------- */
/* ฟังก์ชันคณิตศาสตร์พื้นฐาน (สำหรับคำนวณค่า p-value)                          */
/* -------------------------------------------------------------------------- */

/** ลอการิทึมของฟังก์ชันแกมมา (Lanczos approximation) */
export function logGamma(x) {
  const cof = [
    76.18009172947146, -86.50532032941677, 24.01409824083091,
    -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) ser += cof[j] / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

/** เศษส่วนต่อเนื่องสำหรับ incomplete beta */
function betacf(a, b, x) {
  const MAXIT = 200, EPS = 3e-12, FPMIN = 1e-300;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** ฟังก์ชัน incomplete beta แบบ regularized : I_x(a,b) */
export function incompleteBeta(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)
  );
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/** ค่าความน่าจะเป็นสองทางของการแจกแจงที (two-tailed p-value) */
export function tDistPValue(t, df) {
  if (!isFinite(t) || df <= 0) return null;
  const x = df / (df + t * t);
  return incompleteBeta(df / 2, 0.5, x); // = 2 * P(T > |t|)
}

/** ค่าความน่าจะเป็นของการแจกแจงเอฟ (upper tail) */
export function fDistPValue(f, df1, df2) {
  if (!isFinite(f) || f <= 0 || df1 <= 0 || df2 <= 0) return null;
  return incompleteBeta(df2 / 2, df1 / 2, df2 / (df2 + df1 * f));
}

/** ฟังก์ชันการแจกแจงสะสมปกติมาตรฐาน */
export function normalCDF(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 +
    t * (-1.821255978 + t * 1.330274429))));
  return z > 0 ? 1 - p : p;
}

/* -------------------------------------------------------------------------- */
/* สถิติบรรยาย (Descriptive Statistics)                                        */
/* -------------------------------------------------------------------------- */

const round = (v, d = 4) =>
  v === null || v === undefined || !isFinite(v) ? null : Number(v.toFixed(d));

export function mean(arr) {
  if (!arr.length) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

export function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** ฐานนิยม (คืนค่าเป็น array เพราะอาจมีหลายค่า) */
export function mode(arr) {
  if (!arr.length) return [];
  const freq = new Map();
  for (const v of arr) freq.set(v, (freq.get(v) || 0) + 1);
  const max = Math.max(...freq.values());
  if (max === 1) return [];
  return [...freq.entries()].filter(([, c]) => c === max).map(([v]) => v).sort((a, b) => a - b);
}

/** ความแปรปรวนของกลุ่มตัวอย่าง (n-1) */
export function variance(arr) {
  const n = arr.length;
  if (n < 2) return null;
  const m = mean(arr);
  return arr.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1);
}

/** ความแปรปรวนของประชากร (n) — ใช้ในสูตร KR-20 */
export function populationVariance(arr) {
  const n = arr.length;
  if (!n) return null;
  const m = mean(arr);
  return arr.reduce((s, v) => s + (v - m) ** 2, 0) / n;
}

export function stdDev(arr) {
  const v = variance(arr);
  return v === null ? null : Math.sqrt(v);
}

export function populationStdDev(arr) {
  const v = populationVariance(arr);
  return v === null ? null : Math.sqrt(v);
}

/** ควอร์ไทล์แบบ linear interpolation (เทียบเท่า Excel PERCENTILE.INC) */
export function percentile(arr, p) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  if (s.length === 1) return s[0];
  const idx = (s.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return s[lo];
  return s[lo] + (s[hi] - s[lo]) * (idx - lo);
}

/** ความเบ้ (Fisher-Pearson adjusted, เทียบเท่า SPSS/Excel SKEW) */
export function skewness(arr) {
  const n = arr.length;
  if (n < 3) return null;
  const m = mean(arr);
  const s = stdDev(arr);
  if (!s) return null;
  const sum = arr.reduce((acc, v) => acc + ((v - m) / s) ** 3, 0);
  return (n / ((n - 1) * (n - 2))) * sum;
}

/** ความโด่งส่วนเกิน (excess kurtosis, เทียบเท่า SPSS/Excel KURT) */
export function kurtosis(arr) {
  const n = arr.length;
  if (n < 4) return null;
  const m = mean(arr);
  const s = stdDev(arr);
  if (!s) return null;
  const sum = arr.reduce((acc, v) => acc + ((v - m) / s) ** 4, 0);
  return (
    ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * sum -
    (3 * (n - 1) ** 2) / ((n - 2) * (n - 3))
  );
}

export function seSkewness(n) {
  if (n < 3) return null;
  return Math.sqrt((6 * n * (n - 1)) / ((n - 2) * (n + 1) * (n + 3)));
}

export function seKurtosis(n) {
  if (n < 4) return null;
  const ses = seSkewness(n);
  return 2 * ses * Math.sqrt((n * n - 1) / ((n - 3) * (n + 5)));
}

/** สรุปสถิติบรรยายครบชุดสำหรับงานวิจัย */
export function describe(values) {
  const arr = values.filter((v) => typeof v === 'number' && isFinite(v));
  const n = arr.length;
  if (!n) {
    return { n: 0, mean: null, median: null, mode: [], sd: null, variance: null,
             min: null, max: null, range: null, q1: null, q3: null, iqr: null,
             skewness: null, kurtosis: null, se_mean: null, cv: null };
  }
  const m = mean(arr);
  const sd = stdDev(arr);
  const q1 = percentile(arr, 0.25);
  const q3 = percentile(arr, 0.75);
  const sk = skewness(arr);
  const ku = kurtosis(arr);
  const seSk = seSkewness(n);
  const seKu = seKurtosis(n);
  return {
    n,
    mean: round(m),
    median: round(median(arr)),
    mode: mode(arr),
    sd: round(sd),
    variance: round(variance(arr)),
    population_sd: round(populationStdDev(arr)),
    min: Math.min(...arr),
    max: Math.max(...arr),
    range: Math.max(...arr) - Math.min(...arr),
    q1: round(q1),
    q3: round(q3),
    iqr: round(q3 - q1),
    p10: round(percentile(arr, 0.1)),
    p90: round(percentile(arr, 0.9)),
    skewness: round(sk),
    se_skewness: round(seSk),
    z_skewness: sk !== null && seSk ? round(sk / seSk) : null,
    kurtosis: round(ku),
    se_kurtosis: round(seKu),
    z_kurtosis: ku !== null && seKu ? round(ku / seKu) : null,
    se_mean: sd !== null ? round(sd / Math.sqrt(n)) : null,
    ci95_lower: sd !== null ? round(m - 1.96 * (sd / Math.sqrt(n))) : null,
    ci95_upper: sd !== null ? round(m + 1.96 * (sd / Math.sqrt(n))) : null,
    cv: sd !== null && m ? round((sd / m) * 100, 2) : null,
  };
}

/** แจกแจงความถี่เป็นช่วงคะแนน (สำหรับฮิสโทแกรม) */
export function frequencyDistribution(values, binCount = 10, minVal = null, maxVal = null) {
  const arr = values.filter((v) => isFinite(v));
  if (!arr.length) return [];
  const lo = minVal !== null ? minVal : Math.min(...arr);
  const hi = maxVal !== null ? maxVal : Math.max(...arr);
  const width = (hi - lo) / binCount || 1;
  const bins = Array.from({ length: binCount }, (_, i) => ({
    from: round(lo + i * width, 2),
    to: round(lo + (i + 1) * width, 2),
    count: 0,
    percent: 0,
  }));
  for (const v of arr) {
    let idx = Math.floor((v - lo) / width);
    if (idx >= binCount) idx = binCount - 1;
    if (idx < 0) idx = 0;
    bins[idx].count++;
  }
  for (const b of bins) b.percent = round((b.count / arr.length) * 100, 2);
  return bins;
}

/** สหสัมพันธ์แบบเพียร์สัน */
export function pearson(x, y) {
  const n = Math.min(x.length, y.length);
  if (n < 2) return null;
  const mx = mean(x.slice(0, n));
  const my = mean(y.slice(0, n));
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}

/* -------------------------------------------------------------------------- */
/* คะแนนมาตรฐาน                                                                */
/* -------------------------------------------------------------------------- */

/** คะแนนมาตรฐาน z */
export function zScore(value, m, sd) {
  if (!sd) return null;
  return (value - m) / sd;
}

/** คะแนนมาตรฐานที (T = 50 + 10z) นิยมใช้ในการวัดผลการศึกษาไทย */
export function tScore(value, m, sd) {
  const z = zScore(value, m, sd);
  return z === null ? null : 50 + 10 * z;
}

/** ตำแหน่งเปอร์เซ็นไทล์ของคะแนน */
export function percentileRank(value, values) {
  const n = values.length;
  if (!n) return null;
  const below = values.filter((v) => v < value).length;
  const equal = values.filter((v) => v === value).length;
  return ((below + 0.5 * equal) / n) * 100;
}

/* -------------------------------------------------------------------------- */
/* ค่าความเชื่อมั่นของแบบทดสอบ (Reliability)                                    */
/* -------------------------------------------------------------------------- */

/**
 * KR-20 : สำหรับข้อสอบที่ตรวจให้คะแนนแบบ 0/1
 * @param {number[][]} matrix แถว = ผู้สอบ, คอลัมน์ = ข้อ (ค่า 0 หรือ 1)
 */
export function kr20(matrix) {
  const n = matrix.length;
  if (n < 2) return null;
  const k = matrix[0]?.length || 0;
  if (k < 2) return null;
  const totals = matrix.map((row) => row.reduce((a, b) => a + b, 0));
  const varTotal = populationVariance(totals);
  if (!varTotal) return null;
  let sumPQ = 0;
  for (let j = 0; j < k; j++) {
    const p = matrix.reduce((s, row) => s + row[j], 0) / n;
    sumPQ += p * (1 - p);
  }
  return (k / (k - 1)) * (1 - sumPQ / varTotal);
}

/** KR-21 : ประมาณค่าความเชื่อมั่นอย่างง่าย (สมมติทุกข้อยากเท่ากัน) */
export function kr21(totals, k) {
  const n = totals.length;
  if (n < 2 || k < 2) return null;
  const m = mean(totals);
  const varTotal = populationVariance(totals);
  if (!varTotal) return null;
  return (k / (k - 1)) * (1 - (m * (k - m)) / (k * varTotal));
}

/**
 * สัมประสิทธิ์แอลฟาของครอนบาค : ใช้ได้ทั้งข้อสอบให้คะแนนเต็มหลายระดับ
 * @param {number[][]} matrix แถว = ผู้สอบ, คอลัมน์ = ข้อ (คะแนนเท่าไรก็ได้)
 */
export function cronbachAlpha(matrix) {
  const n = matrix.length;
  if (n < 2) return null;
  const k = matrix[0]?.length || 0;
  if (k < 2) return null;
  const totals = matrix.map((row) => row.reduce((a, b) => a + b, 0));
  const varTotal = populationVariance(totals);
  if (!varTotal) return null;
  let sumVarItems = 0;
  for (let j = 0; j < k; j++) {
    sumVarItems += populationVariance(matrix.map((row) => row[j]));
  }
  return (k / (k - 1)) * (1 - sumVarItems / varTotal);
}

/** ความเชื่อมั่นแบบแบ่งครึ่งฉบับ + ปรับด้วยสูตรสเปียร์แมน-บราวน์ */
export function splitHalfReliability(matrix) {
  const k = matrix[0]?.length || 0;
  if (k < 4 || matrix.length < 2) return null;
  const oddTotals = [];
  const evenTotals = [];
  for (const row of matrix) {
    let odd = 0, even = 0;
    for (let j = 0; j < k; j++) (j % 2 === 0 ? (odd += row[j]) : (even += row[j]));
    oddTotals.push(odd);
    evenTotals.push(even);
  }
  const r = pearson(oddTotals, evenTotals);
  if (r === null) return null;
  return { half_correlation: r, spearman_brown: (2 * r) / (1 + r) };
}

/** ความคลาดเคลื่อนมาตรฐานของการวัด SEM = SD * sqrt(1 - r) */
export function standardErrorOfMeasurement(sd, reliability) {
  if (sd === null || reliability === null || reliability > 1) return null;
  return sd * Math.sqrt(Math.max(0, 1 - reliability));
}

/** แปลความหมายค่าความเชื่อมั่น */
export function interpretReliability(r) {
  if (r === null) return { label: 'ข้อมูลไม่เพียงพอ', key: 'na' };
  if (r >= 0.9) return { label: 'ดีเยี่ยม (≥ .90)', key: 'excellent' };
  if (r >= 0.8) return { label: 'ดี (.80-.89)', key: 'good' };
  if (r >= 0.7) return { label: 'ยอมรับได้ (.70-.79)', key: 'acceptable' };
  if (r >= 0.6) return { label: 'ค่อนข้างต่ำ (.60-.69)', key: 'questionable' };
  if (r >= 0.5) return { label: 'ต่ำ (.50-.59)', key: 'poor' };
  return { label: 'ต่ำมาก ไม่ควรนำไปใช้ (< .50)', key: 'unacceptable' };
}

/* -------------------------------------------------------------------------- */
/* การวิเคราะห์ข้อสอบรายข้อ (Item Analysis)                                     */
/* -------------------------------------------------------------------------- */

/** แปลความหมายค่าความยากง่าย p */
export function interpretDifficulty(p) {
  if (p === null) return 'ไม่มีข้อมูล';
  if (p < 0.2) return 'ยากมาก';
  if (p < 0.4) return 'ค่อนข้างยาก';
  if (p <= 0.6) return 'ยากง่ายพอเหมาะ';
  if (p <= 0.8) return 'ค่อนข้างง่าย';
  return 'ง่ายมาก';
}

/** แปลความหมายค่าอำนาจจำแนก ตามเกณฑ์ของ Ebel */
export function interpretDiscrimination(d) {
  if (d === null) return 'ไม่มีข้อมูล';
  if (d >= 0.4) return 'จำแนกได้ดีมาก';
  if (d >= 0.3) return 'จำแนกได้ดี';
  if (d >= 0.2) return 'จำแนกได้พอใช้';
  if (d >= 0) return 'จำแนกได้ต่ำ';
  return 'จำแนกกลับทาง (ผิดปกติ)';
}

/**
 * วิเคราะห์ข้อสอบทั้งฉบับ
 * @param {object} input
 * @param {number[]} input.studentTotals คะแนนรวมของผู้สอบแต่ละคน (เรียงตาม index เดียวกับ matrix)
 * @param {number[][]} input.matrix เมทริกซ์ 0/1 แถว=ผู้สอบ คอลัมน์=ข้อ
 * @param {Array} input.questions ข้อมูลข้อสอบ [{id, question_no, choices:[{id,label,is_correct}]}]
 * @param {Array<Map|Object>} input.responses การเลือกตัวเลือกของผู้สอบ [{questionId: choiceId}]
 * @param {object} input.criteria เกณฑ์ตัดสิน {pMin,pMax,rMin}
 */
export function analyzeItems({ studentTotals, matrix, questions, responses = [], criteria = {} }) {
  const pMin = criteria.pMin ?? 0.2;
  const pMax = criteria.pMax ?? 0.8;
  const rMin = criteria.rMin ?? 0.2;

  const n = matrix.length;
  const k = questions.length;
  if (!n || !k) return [];

  // จัดกลุ่มสูง-ต่ำ : ใช้ 27% เมื่อกลุ่มตัวอย่างมาก, ใช้ 50% เมื่อกลุ่มเล็ก
  const fraction = n >= 30 ? 0.27 : 0.5;
  const groupSize = Math.max(1, Math.round(n * fraction));
  const order = studentTotals
    .map((total, idx) => ({ total, idx }))
    .sort((a, b) => b.total - a.total);
  const upperIdx = order.slice(0, groupSize).map((o) => o.idx);
  const lowerIdx = order.slice(-groupSize).map((o) => o.idx);

  const sdTotalPop = populationStdDev(studentTotals);

  return questions.map((q, j) => {
    const col = matrix.map((row) => row[j] ?? 0);
    const correctCount = col.reduce((a, b) => a + b, 0);
    const p = correctCount / n;

    const upperCorrect = upperIdx.reduce((s, i) => s + (matrix[i][j] ?? 0), 0);
    const lowerCorrect = lowerIdx.reduce((s, i) => s + (matrix[i][j] ?? 0), 0);
    const D = (upperCorrect - lowerCorrect) / groupSize;

    // สหสัมพันธ์พอยต์ไบซีเรียล (ข้อกับคะแนนรวม)
    let rpb = null;
    if (sdTotalPop && p > 0 && p < 1) {
      const m1 = mean(studentTotals.filter((_, i) => col[i] === 1));
      const m0 = mean(studentTotals.filter((_, i) => col[i] === 0));
      rpb = ((m1 - m0) / sdTotalPop) * Math.sqrt(p * (1 - p));
    }

    // สหสัมพันธ์แบบหักคะแนนข้อตนเองออก (corrected item-total correlation)
    const restTotals = studentTotals.map((t, i) => t - (col[i] ?? 0));
    const rCorrected = pearson(col, restTotals);

    // นัยสำคัญทางสถิติของ r
    let tStat = null, pValue = null;
    if (rCorrected !== null && n > 2 && Math.abs(rCorrected) < 1) {
      tStat = (rCorrected * Math.sqrt(n - 2)) / Math.sqrt(1 - rCorrected ** 2);
      pValue = tDistPValue(Math.abs(tStat), n - 2);
    }

    // วิเคราะห์ตัวลวง
    const distractors = (q.choices || []).map((c) => {
      let count = 0, upper = 0, lower = 0;
      responses.forEach((resp, i) => {
        const picked = resp?.[q.id];
        if (picked === c.id) {
          count++;
          if (upperIdx.includes(i)) upper++;
          if (lowerIdx.includes(i)) lower++;
        }
      });
      const pct = n ? (count / n) * 100 : 0;
      const discrim = groupSize ? (upper - lower) / groupSize : 0;
      let status = 'ใช้ได้';
      if (c.is_correct) {
        status = discrim >= 0.2 ? 'เฉลยจำแนกได้ดี' : 'เฉลยจำแนกได้ต่ำ';
      } else if (count === 0) {
        status = 'ไม่มีผู้เลือก (ตัวลวงไม่ทำงาน)';
      } else if (pct < 5) {
        status = 'มีผู้เลือกน้อยมาก (ตัวลวงอ่อน)';
      } else if (discrim > 0) {
        status = 'ผิดปกติ: กลุ่มเก่งเลือกมากกว่ากลุ่มอ่อน';
      } else {
        status = 'ตัวลวงทำงานดี';
      }
      return {
        choice_id: c.id,
        label: c.label,
        is_correct: !!c.is_correct,
        count,
        percent: round(pct, 2),
        upper_count: upper,
        lower_count: lower,
        discrimination: round(discrim),
        status,
      };
    });

    // ค่าที่ใช้ตัดสินคุณภาพ : ใช้ค่า r ที่หักข้อตนเองออก ถ้าไม่มีให้ใช้ D
    const rUse = rCorrected !== null ? rCorrected : D;

    // ตัดสินคุณภาพข้อสอบ
    let verdict, verdictKey, reasons = [];
    if (p < 0.05) reasons.push('ยากเกินไป (แทบไม่มีผู้ตอบถูก)');
    else if (p > 0.95) reasons.push('ง่ายเกินไป (เกือบทุกคนตอบถูก)');
    else if (p < pMin) reasons.push(`ค่าความยากต่ำกว่าเกณฑ์ (p = ${round(p, 2)} < ${pMin})`);
    else if (p > pMax) reasons.push(`ค่าความยากสูงกว่าเกณฑ์ (p = ${round(p, 2)} > ${pMax})`);

    if (rUse < 0) reasons.push('อำนาจจำแนกติดลบ กลุ่มอ่อนตอบถูกมากกว่ากลุ่มเก่ง');
    else if (rUse < rMin) reasons.push(`อำนาจจำแนกต่ำกว่าเกณฑ์ (r = ${round(rUse, 2)} < ${rMin})`);

    const deadDistractors = distractors.filter((d2) => !d2.is_correct && d2.count === 0);
    if (deadDistractors.length) {
      reasons.push(`มีตัวลวงที่ไม่มีผู้เลือก ${deadDistractors.length} ตัว (${deadDistractors.map((d2) => d2.label).join(', ')})`);
    }

    const inDifficulty = p >= pMin && p <= pMax;
    if (rUse < 0.1 || p < 0.05 || p > 0.95) {
      verdict = 'ควรตัดทิ้ง';
      verdictKey = 'reject';
    } else if (rUse >= 0.4 && p >= 0.4 && p <= 0.6) {
      verdict = 'ข้อสอบดีมาก';
      verdictKey = 'excellent';
    } else if (rUse >= 0.3 && inDifficulty) {
      verdict = 'ข้อสอบดี ใช้ได้';
      verdictKey = 'good';
    } else if (rUse >= rMin && inDifficulty) {
      verdict = 'ใช้ได้ (ควรปรับปรุงเล็กน้อย)';
      verdictKey = 'fair';
    } else {
      verdict = 'ควรปรับปรุงก่อนนำไปใช้';
      verdictKey = 'revise';
    }

    // คะแนนคุณภาพรวม 0-100 (ความยากเหมาะสม 40% + อำนาจจำแนก 45% + ตัวลวง 15%)
    const difficultyScore = Math.max(0, 1 - Math.abs(p - 0.5) / 0.5) * 40;
    const discScore = Math.min(1, Math.max(0, rUse) / 0.5) * 45;
    const workingDistractors = distractors.filter((d2) => !d2.is_correct && d2.percent >= 5).length;
    const totalDistractors = Math.max(1, distractors.filter((d2) => !d2.is_correct).length);
    const distractorScore = (workingDistractors / totalDistractors) * 15;
    const qualityScore = difficultyScore + discScore + distractorScore;

    return {
      question_id: q.id,
      question_no: q.question_no ?? j + 1,
      question_text: q.question_text,
      sample_size: n,
      correct_count: correctCount,
      p_value: round(p),
      difficulty_label: interpretDifficulty(p),
      discrimination: round(D),
      discrimination_label: interpretDiscrimination(D),
      point_biserial: round(rpb),
      corrected_point_biserial: round(rCorrected),
      t_statistic: round(tStat),
      p_significance: round(pValue, 5),
      significant: pValue !== null ? pValue < 0.05 : null,
      group_size: groupSize,
      group_fraction: fraction,
      upper_correct: upperCorrect,
      lower_correct: lowerCorrect,
      upper_p: round(upperCorrect / groupSize),
      lower_p: round(lowerCorrect / groupSize),
      distractors,
      verdict,
      verdict_key: verdictKey,
      reasons,
      quality_score: round(qualityScore, 2),
    };
  });
}

/* -------------------------------------------------------------------------- */
/* สถิติเชิงอนุมาน สำหรับงานวิจัย                                               */
/* -------------------------------------------------------------------------- */

/** การทดสอบทีแบบสองกลุ่มอิสระ (Independent samples t-test) */
export function independentTTest(group1, group2, { welch = true } = {}) {
  const n1 = group1.length, n2 = group2.length;
  if (n1 < 2 || n2 < 2) return null;
  const m1 = mean(group1), m2 = mean(group2);
  const v1 = variance(group1), v2 = variance(group2);
  let t, df;
  if (welch) {
    const se = Math.sqrt(v1 / n1 + v2 / n2);
    if (!se) return null;
    t = (m1 - m2) / se;
    df = (v1 / n1 + v2 / n2) ** 2 /
         ((v1 / n1) ** 2 / (n1 - 1) + (v2 / n2) ** 2 / (n2 - 1));
  } else {
    const sp2 = ((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2);
    const se = Math.sqrt(sp2 * (1 / n1 + 1 / n2));
    if (!se) return null;
    t = (m1 - m2) / se;
    df = n1 + n2 - 2;
  }
  const pooledSd = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2));
  return {
    method: welch ? "Welch's t-test" : "Student's t-test",
    n1, n2,
    mean1: round(m1), mean2: round(m2),
    sd1: round(Math.sqrt(v1)), sd2: round(Math.sqrt(v2)),
    mean_diff: round(m1 - m2),
    t: round(t),
    df: round(df, 2),
    p_value: round(tDistPValue(Math.abs(t), df), 5),
    cohens_d: pooledSd ? round((m1 - m2) / pooledSd) : null,
    significant: tDistPValue(Math.abs(t), df) < 0.05,
  };
}

/** การทดสอบทีแบบกลุ่มสัมพันธ์ (Paired t-test) เช่น ก่อนเรียน-หลังเรียน */
export function pairedTTest(before, after) {
  const n = Math.min(before.length, after.length);
  if (n < 2) return null;
  const diffs = [];
  for (let i = 0; i < n; i++) diffs.push(after[i] - before[i]);
  const md = mean(diffs);
  const sdD = stdDev(diffs);
  if (!sdD) return null;
  const t = md / (sdD / Math.sqrt(n));
  const df = n - 1;
  const p = tDistPValue(Math.abs(t), df);
  const mBefore = mean(before.slice(0, n));
  const mAfter = mean(after.slice(0, n));
  return {
    method: 'Paired samples t-test',
    n,
    mean_before: round(mBefore),
    mean_after: round(mAfter),
    mean_diff: round(md),
    sd_diff: round(sdD),
    t: round(t),
    df,
    p_value: round(p, 5),
    cohens_d: round(md / sdD),
    significant: p < 0.05,
  };
}

/** การวิเคราะห์ความแปรปรวนทางเดียว (One-way ANOVA) เปรียบเทียบหลายห้องเรียน */
export function oneWayAnova(groups) {
  const valid = groups.filter((g) => g.values.length >= 2);
  if (valid.length < 2) return null;
  const all = valid.flatMap((g) => g.values);
  const grandMean = mean(all);
  const N = all.length;
  const k = valid.length;

  let ssBetween = 0;
  for (const g of valid) ssBetween += g.values.length * (mean(g.values) - grandMean) ** 2;
  let ssWithin = 0;
  for (const g of valid) {
    const m = mean(g.values);
    ssWithin += g.values.reduce((s, v) => s + (v - m) ** 2, 0);
  }
  const dfB = k - 1;
  const dfW = N - k;
  if (dfW <= 0) return null;
  const msB = ssBetween / dfB;
  const msW = ssWithin / dfW;
  if (!msW) return null;
  const F = msB / msW;
  const p = fDistPValue(F, dfB, dfW);
  const ssTotal = ssBetween + ssWithin;
  return {
    method: 'One-way ANOVA',
    groups: valid.map((g) => ({
      name: g.name,
      n: g.values.length,
      mean: round(mean(g.values)),
      sd: round(stdDev(g.values)),
    })),
    ss_between: round(ssBetween, 3),
    ss_within: round(ssWithin, 3),
    ss_total: round(ssTotal, 3),
    df_between: dfB,
    df_within: dfW,
    ms_between: round(msB, 3),
    ms_within: round(msW, 3),
    f: round(F),
    p_value: round(p, 5),
    eta_squared: ssTotal ? round(ssBetween / ssTotal) : null,
    significant: p !== null && p < 0.05,
  };
}

/** ดัชนีประสิทธิผล E.I. และคะแนนพัฒนาการสัมพัทธ์ (normalized gain) */
export function effectivenessIndex(before, after, fullScore) {
  const n = Math.min(before.length, after.length);
  if (!n || !fullScore) return null;
  const sumBefore = before.slice(0, n).reduce((a, b) => a + b, 0);
  const sumAfter = after.slice(0, n).reduce((a, b) => a + b, 0);
  const denom = n * fullScore - sumBefore;
  if (denom <= 0) return null;
  const ei = (sumAfter - sumBefore) / denom;
  return {
    n,
    sum_before: sumBefore,
    sum_after: sumAfter,
    full_score: fullScore,
    effectiveness_index: round(ei),
    normalized_gain: round(ei),
    percent_growth: round(ei * 100, 2),
    interpretation:
      ei >= 0.7 ? 'พัฒนาการสูง' : ei >= 0.3 ? 'พัฒนาการปานกลาง' : 'พัฒนาการต่ำ',
  };
}

export { round };
