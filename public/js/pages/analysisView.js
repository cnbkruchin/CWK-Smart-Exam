/**
 * หน้าแสดงผลวิเคราะห์ข้อสอบรายข้อ และค่าสถิติที่จำเป็นต่อการทำวิจัย
 */
import { api, download } from '../api.js';
import {
  el, mount, loading, table, badge, toast, modal, confirmDialog, num, int, empty,
  alertBox, humanDuration,
} from '../ui.js';
import { setPageTitle, navigate } from '../app.js';
import { barChart, histogram, scatterPlot, donutChart } from '../charts.js';

const VERDICT_CLASS = {
  excellent: 'verdict-excellent', good: 'verdict-good', fair: 'verdict-fair',
  revise: 'verdict-revise', reject: 'verdict-reject', insufficient: 'text-muted',
};
const VERDICT_COLOR = {
  excellent: '#15803d', good: '#16a34a', fair: '#ca8a04',
  revise: '#ea580c', reject: '#dc2626', insufficient: '#94a3b8',
};

export async function render(root, { examId }) {
  mount(root, loading('กำลังวิเคราะห์ข้อสอบ...'));
  const id = Number(examId);

  const options = { exclude_flagged: false, classroom_id: '' };
  const tabHost = el('div', {});
  let activeTab = 'items';

  const query = () => {
    const q = new URLSearchParams();
    if (options.exclude_flagged) q.set('exclude_flagged', '1');
    if (options.classroom_id) q.set('classroom_id', options.classroom_id);
    return q.toString() ? `?${q}` : '';
  };

  let analysis = await api.get(`/analysis/exams/${id}/items${query()}`);
  setPageTitle(`วิเคราะห์ข้อสอบ: ${analysis.exam.title}`);

  const tabs = [
    { key: 'items', label: '🔍 วิเคราะห์รายข้อ', render: () => itemsTab(id, analysis, reload) },
    { key: 'stats', label: '📊 สถิติผลการสอบ', render: () => statsTab(id, query()) },
    { key: 'indicator', label: '🎯 รายตัวชี้วัด/พฤติกรรม', render: () => indicatorTab(id, query()) },
    { key: 'export', label: '📤 ส่งออกข้อมูลวิจัย', render: () => exportTab(id, analysis, query()) },
  ];

  const tabBar = el('div', { class: 'tabs' });
  const showTab = async (key) => {
    activeTab = key;
    tabBar.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.key === key));
    mount(tabHost, loading());
    mount(tabHost, await tabs.find((t) => t.key === key).render());
  };
  tabs.forEach((t) => tabBar.append(
    el('button', { class: 'tab', dataset: { key: t.key }, onClick: () => showTab(t.key) }, t.label)));

  async function reload() {
    analysis = await api.get(`/analysis/exams/${id}/items${query()}`);
    await showTab(activeTab);
  }

  const excludeToggle = el('label', { class: 'checkbox' },
    el('input', { type: 'checkbox', onChange: async (e) => {
      options.exclude_flagged = e.target.checked;
      mount(tabHost, loading());
      await reload();
    } }),
    el('span', { text: 'ไม่นับผู้ที่ถูกตั้งข้อสงสัยทุจริต' }));

  mount(root,
    el('div', { class: 'toolbar' },
      el('button', { class: 'btn secondary sm', onClick: () => navigate('/analysis') }, '← กลับ'),
      el('div', {},
        el('h2', { style: { margin: 0 }, text: analysis.exam.title }),
        el('div', { class: 'text-sm text-muted',
          text: `${analysis.exam.subject_code} ${analysis.exam.subject_name} · ` +
                `ผู้เข้าสอบที่นำมาวิเคราะห์ ${analysis.sample_size} คน` })),
      el('div', { class: 'spacer' }),
      excludeToggle,
      el('button', { class: 'btn secondary sm', onClick: () => window.print() }, '🖨️ พิมพ์รายงาน')),
    tabBar, tabHost);

  await showTab('items');
}

/* --------------------------- แท็บวิเคราะห์รายข้อ --------------------------- */

function itemsTab(examId, analysis, reload) {
  if (!analysis.items.length) {
    return empty(analysis.warning || 'ยังไม่มีข้อมูลเพียงพอสำหรับวิเคราะห์', '📊');
  }

  const s = analysis.summary;
  const c = analysis.criteria;

  const points = analysis.items
    .filter((i) => i.p_value !== null)
    .map((i) => ({
      x: i.p_value,
      y: i.corrected_point_biserial ?? i.discrimination ?? 0,
      label: `ข้อ ${i.question_no} — ${i.verdict}`,
      color: VERDICT_COLOR[i.verdict_key],
    }));

  let filterVerdict = '';
  const tableHost = el('div', {});

  const renderTable = () => {
    const rows = filterVerdict
      ? analysis.items.filter((i) => i.verdict_key === filterVerdict)
      : analysis.items;
    mount(tableHost, table([
      { key: 'question_no', label: 'ข้อที่', align: 'center', width: '55px' },
      { key: 'question_text', label: 'โจทย์', render: (i) => el('div', {
        style: { maxWidth: '340px', fontSize: '.84rem' },
        text: (i.question_text || '').slice(0, 110) + ((i.question_text || '').length > 110 ? '...' : '') }) },
      { key: 'sample_size', label: 'n', align: 'right' },
      { key: 'p_value', label: 'ความยาก (p)', align: 'right', render: (i) => el('div', {},
        el('b', { text: num(i.p_value, 3) }),
        el('div', { class: 'text-xs text-muted', text: i.difficulty_label })) },
      { key: 'discrimination', label: 'อำนาจจำแนก (D)', align: 'right', render: (i) => el('div', {},
        el('b', { text: num(i.discrimination, 3) }),
        el('div', { class: 'text-xs text-muted', text: i.discrimination_label })) },
      { key: 'corrected_point_biserial', label: 'r (หักข้อตนเอง)', align: 'right',
        render: (i) => num(i.corrected_point_biserial, 3) },
      { key: 'p_significance', label: 'p-value ของ r', align: 'right', render: (i) =>
        i.p_significance === null ? '-'
          : el('span', { class: i.significant ? 'verdict-good' : 'text-muted',
              text: i.p_significance < 0.001 ? '< .001' : num(i.p_significance, 4) }) },
      { key: 'quality_score', label: 'คะแนนคุณภาพ', align: 'right', render: (i) => num(i.quality_score, 1) },
      { key: 'verdict', label: 'ผลการตัดสิน', render: (i) => el('div', {},
        el('div', { class: VERDICT_CLASS[i.verdict_key], text: i.verdict }),
        i.reasons?.length
          ? el('div', { class: 'text-xs text-muted', text: i.reasons.join(' / ') }) : null,
        i.status === 'retired' ? badge('ตัดทิ้งแล้ว', 'red') : null) },
      { key: 'action', label: '', align: 'center', render: (i) =>
        el('button', { class: 'btn sm secondary', onClick: () => showItemDetail(i) }, 'ดูตัวลวง') },
    ], rows, {
      emptyMessage: 'ไม่มีข้อสอบตามเงื่อนไข',
      rowClass: (i) => (i.verdict_key === 'reject' ? 'row-danger'
        : i.verdict_key === 'revise' ? 'row-warning'
        : i.verdict_key === 'excellent' ? 'row-success' : ''),
    }));
  };

  const filterButtons = el('div', { class: 'btn-group' },
    ...[['', 'ทั้งหมด', s.total_items], ['excellent', 'ดีมาก', s.excellent],
        ['good', 'ดี', s.good], ['fair', 'พอใช้', s.fair],
        ['revise', 'ควรปรับปรุง', s.revise], ['reject', 'ควรตัดทิ้ง', s.reject]]
      .map(([key, label, count]) => el('button', {
        class: `btn sm ${key === '' ? '' : 'secondary'}`,
        onClick: (e) => {
          filterVerdict = key;
          filterButtons.querySelectorAll('.btn').forEach((b) => b.classList.add('secondary'));
          e.target.classList.remove('secondary');
          renderTable();
        },
      }, `${label} (${count})`)));

  renderTable();

  return el('div', {},
    el('div', { class: 'grid cols-4' },
      summaryBox('ข้อสอบทั้งหมด', `${s.total_items} ข้อ`, `ผู้เข้าสอบ ${analysis.sample_size} คน`),
      summaryBox('ค่าความยากเฉลี่ย', num(s.mean_p, 3), `เกณฑ์ที่ใช้ ${c.pMin} – ${c.pMax}`),
      summaryBox('อำนาจจำแนกเฉลี่ย', num(s.mean_r, 3), `เกณฑ์ที่ใช้ ≥ ${c.rMin}`),
      summaryBox('ข้อที่ใช้ได้', `${s.recommended_keep} / ${s.total_items} ข้อ`,
        `คิดเป็นร้อยละ ${num((s.recommended_keep / s.total_items) * 100, 1)}`)),

    el('div', { class: 'grid cols-2' },
      el('div', { class: 'card' },
        el('div', { class: 'card-head' }, el('h3', { text: 'สัดส่วนคุณภาพข้อสอบ' })),
        el('div', { class: 'card-body text-c' },
          donutChart([
            { label: 'ข้อสอบดีมาก', value: s.excellent, color: VERDICT_COLOR.excellent },
            { label: 'ข้อสอบดี', value: s.good, color: VERDICT_COLOR.good },
            { label: 'พอใช้', value: s.fair, color: VERDICT_COLOR.fair },
            { label: 'ควรปรับปรุง', value: s.revise, color: VERDICT_COLOR.revise },
            { label: 'ควรตัดทิ้ง', value: s.reject, color: VERDICT_COLOR.reject },
          ], { centerLabel: String(s.total_items), title: 'ข้อ' }))),
      el('div', { class: 'card' },
        el('div', { class: 'card-head' },
          el('h3', { text: 'แผนภาพความยาก (p) กับอำนาจจำแนก (r)' })),
        el('div', { class: 'card-body' },
          scatterPlot(points, {
            width: 560, height: 380,
            zones: { pMin: c.pMin, pMax: c.pMax, rMin: c.rMin },
          }),
          el('div', { class: 'formula',
            text: 'จุดที่อยู่ในพื้นที่สีเขียวคือข้อสอบที่ผ่านเกณฑ์ทั้งความยากง่ายและอำนาจจำแนก ' +
              'จุดที่อยู่ใต้เส้นแกน 0 คือข้อที่จำแนกกลับทาง (กลุ่มอ่อนตอบถูกมากกว่ากลุ่มเก่ง) ควรตัดทิ้ง' })))
    ),

    s.reject > 0
      ? el('div', { class: 'card' },
          el('div', { class: 'card-head' },
            el('h3', { text: `✂️ ข้อสอบที่ระบบแนะนำให้ตัดทิ้ง (${s.reject} ข้อ)` }),
            el('div', { class: 'spacer' }),
            el('button', { class: 'btn warning sm', onClick: async () => {
              if (!await confirmDialog(
                `ระบบจะตัดข้อสอบ ${s.reject} ข้อออกจากการใช้งาน (ยังเก็บข้อมูลไว้และนำกลับมาใช้ได้ภายหลัง) ยืนยันหรือไม่`,
                { title: 'ตัดข้อสอบที่ควรตัดทิ้ง', danger: true })) return;
              try {
                const res = await api.post(`/analysis/exams/${examId}/items/retire-recommended`);
                toast(res.message, 'success');
                reload();
              } catch (err) { toast(err.message, 'error'); }
            } }, '✂️ ตัดข้อที่ควรตัดทิ้งทั้งหมด')),
          el('div', { class: 'card-body tight' },
            table([
              { key: 'question_no', label: 'ข้อที่', align: 'center' },
              { key: 'p_value', label: 'ความยาก (p)', align: 'right', render: (d) => num(d.p_value, 3) },
              { key: 'r', label: 'อำนาจจำแนก (r)', align: 'right', render: (d) => num(d.r, 3) },
              { key: 'reasons', label: 'เหตุผล', render: (d) => d.reasons.join(' / ') },
            ], s.recommended_drop)))
      : alertBox('ไม่มีข้อสอบที่ระบบแนะนำให้ตัดทิ้ง — ข้อสอบฉบับนี้มีคุณภาพดี', 'success'),

    el('div', { class: 'card' },
      el('div', { class: 'card-head' },
        el('h3', { text: 'ตารางวิเคราะห์ข้อสอบรายข้อ' }),
        el('div', { class: 'spacer' }),
        filterButtons,
        el('button', { class: 'btn sm secondary', onClick: async () => {
          try {
            const res = await api.post(`/analysis/exams/${examId}/items/save`);
            toast(res.message, 'success');
          } catch (err) { toast(err.message, 'error'); }
        } }, '💾 บันทึกผลวิเคราะห์'),
        el('button', { class: 'btn sm secondary', onClick: () =>
          download(`/analysis/exams/${examId}/items/export`, `item-analysis-${examId}.csv`)
            .catch((e) => toast(e.message, 'error')) }, '📤 ส่งออก CSV')),
      el('div', { class: 'card-body tight' }, tableHost)),

    el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h3', { text: '📖 เกณฑ์ที่ใช้ตัดสินคุณภาพข้อสอบ' })),
      el('div', { class: 'card-body' },
        table([
          { key: 'k', label: 'ค่าสถิติ' },
          { key: 'formula', label: 'สูตร/วิธีคำนวณ' },
          { key: 'criteria', label: 'เกณฑ์การแปลผล' },
        ], [
          { k: 'ค่าความยากง่าย (p)', formula: 'p = จำนวนผู้ตอบถูก ÷ จำนวนผู้เข้าสอบทั้งหมด',
            criteria: `ใช้ได้เมื่อ ${c.pMin} ≤ p ≤ ${c.pMax} (เหมาะที่สุดคือ 0.40 – 0.60)` },
          { k: 'อำนาจจำแนก (D)', formula: 'D = (ผู้ตอบถูกกลุ่มสูง − ผู้ตอบถูกกลุ่มต่ำ) ÷ จำนวนคนในกลุ่ม',
            criteria: 'D ≥ 0.40 ดีมาก / 0.30–0.39 ดี / 0.20–0.29 พอใช้ / < 0.20 ควรตัดทิ้ง (เกณฑ์ Ebel)' },
          { k: 'สหสัมพันธ์พอยต์ไบซีเรียล (r)',
            formula: 'r = [(M₁ − M₀) ÷ SD] × √(p × q) และรายงานค่าที่หักคะแนนข้อตนเองออก',
            criteria: `ใช้ได้เมื่อ r ≥ ${c.rMin} หาก r ติดลบแสดงว่าข้อนั้นจำแนกกลับทาง` },
          { k: 'การแบ่งกลุ่มสูง-ต่ำ',
            formula: `ใช้กลุ่มสูงและกลุ่มต่ำร้อยละ ${(analysis.items[0]?.group_fraction ?? 0.27) * 100} ของผู้เข้าสอบ`,
            criteria: 'ใช้ 27% เมื่อผู้เข้าสอบตั้งแต่ 30 คนขึ้นไป และ 50% เมื่อกลุ่มเล็กกว่านั้น' },
          { k: 'การวิเคราะห์ตัวลวง',
            formula: 'สัดส่วนผู้เลือกแต่ละตัวเลือก แยกกลุ่มสูง-ต่ำ',
            criteria: 'ตัวลวงที่ดีต้องมีผู้เลือก ≥ 5% และกลุ่มอ่อนเลือกมากกว่ากลุ่มเก่ง' },
        ])))
  );
}

function summaryBox(label, value, sub) {
  return el('div', { class: 'stat-box' },
    el('div', { class: 'k', text: label }),
    el('div', { class: 'v', text: value }),
    sub ? el('div', { class: 'sub', text: sub }) : null);
}

function showItemDetail(item) {
  modal({
    title: `วิเคราะห์ข้อที่ ${item.question_no}`, size: 'wide',
    body: el('div', {},
      el('div', { style: { fontWeight: '600', marginBottom: '.8rem', whiteSpace: 'pre-wrap' },
        text: item.question_text }),
      el('div', { class: 'grid cols-4', style: { marginBottom: '1rem' } },
        summaryBox('ความยาก (p)', num(item.p_value, 3), item.difficulty_label),
        summaryBox('อำนาจจำแนก (D)', num(item.discrimination, 3), item.discrimination_label),
        summaryBox('r (หักข้อตนเอง)', num(item.corrected_point_biserial, 3),
          item.significant ? 'มีนัยสำคัญที่ .05' : 'ไม่มีนัยสำคัญ'),
        summaryBox('คะแนนคุณภาพ', num(item.quality_score, 1), item.verdict)),
      el('div', { class: `alert ${item.verdict_key === 'reject' ? 'danger'
        : item.verdict_key === 'revise' ? 'warning' : 'success'}` },
        el('span', { class: 'ico', text: item.verdict_key === 'reject' ? '✂️' : '✅' }),
        el('div', {},
          el('b', { text: item.verdict }),
          item.reasons?.length ? el('ul', {}, item.reasons.map((r) => el('li', { text: r }))) : null)),
      el('h4', { text: 'การวิเคราะห์ตัวลวงรายตัวเลือก' }),
      table([
        { key: 'label', label: 'ตัวเลือก', align: 'center', render: (d) => el('b', {},
          d.label, d.is_correct ? badge(' เฉลย', 'green') : null) },
        { key: 'count', label: 'จำนวนผู้เลือก', align: 'right' },
        { key: 'percent', label: 'ร้อยละ', align: 'right', render: (d) => `${num(d.percent, 1)}%` },
        { key: 'upper_count', label: 'กลุ่มสูง', align: 'right' },
        { key: 'lower_count', label: 'กลุ่มต่ำ', align: 'right' },
        { key: 'discrimination', label: 'ค่าจำแนก', align: 'right',
          render: (d) => num(d.discrimination, 3) },
        { key: 'status', label: 'ผลการพิจารณา', render: (d) =>
          el('span', { class: d.status.includes('ไม่') || d.status.includes('ผิดปกติ') || d.status.includes('อ่อน')
            ? 'verdict-revise' : 'verdict-good', text: d.status }) },
      ], item.distractors || []),
      el('div', { class: 'formula' },
        `ผู้ตอบข้อนี้ ${item.sample_size} คน · ตอบถูก ${item.correct_count} คน · ` +
        `ไม่ตอบ ${item.no_answer_count ?? 0} คน · เวลาเฉลี่ยที่ใช้ ${item.avg_time_sec ?? 0} วินาที · ` +
        `เปลี่ยนคำตอบเฉลี่ย ${item.avg_change_count ?? 0} ครั้ง`)),
  });
}

/* --------------------------- แท็บสถิติผลการสอบ --------------------------- */

async function statsTab(examId, query) {
  const stats = await api.get(`/analysis/exams/${examId}/statistics${query}`);
  if (!stats.sample_size) return empty(stats.message || 'ยังไม่มีผลสอบ', '📊');

  const d = stats.descriptive;
  const rel = stats.reliability?.overall || stats.reliability?.per_set?.[0];

  return el('div', {},
    el('div', { class: 'grid cols-4' },
      summaryBox('จำนวนผู้เข้าสอบ (n)', int(stats.sample_size)),
      summaryBox('คะแนนเฉลี่ย (M)', num(d.mean, 2), `จากคะแนนเต็ม ${num(stats.exam.total_score, 0)}`),
      summaryBox('ส่วนเบี่ยงเบนมาตรฐาน (SD)', num(d.sd, 2), `ความแปรปรวน ${num(d.variance, 2)}`),
      summaryBox('ผ่านเกณฑ์', `${num(stats.pass_rate, 1)}%`,
        `ผ่าน ${stats.pass_count} คน / ไม่ผ่าน ${stats.fail_count} คน`)),

    el('div', { class: 'grid cols-2' },
      el('div', { class: 'card' },
        el('div', { class: 'card-head' }, el('h3', { text: '📐 ค่าสถิติบรรยาย (Descriptive Statistics)' })),
        el('div', { class: 'card-body tight' },
          table([
            { key: 'k', label: 'ค่าสถิติ' },
            { key: 'v', label: 'ค่า', align: 'right' },
            { key: 'note', label: 'หมายเหตุ' },
          ], [
            { k: 'จำนวน (n)', v: int(d.n), note: '' },
            { k: 'ค่าเฉลี่ย (Mean)', v: num(d.mean, 4), note: `ความคลาดเคลื่อนมาตรฐาน = ${num(d.se_mean, 4)}` },
            { k: 'ช่วงความเชื่อมั่น 95% ของค่าเฉลี่ย',
              v: `${num(d.ci95_lower, 2)} – ${num(d.ci95_upper, 2)}`, note: '' },
            { k: 'มัธยฐาน (Median)', v: num(d.median, 2), note: '' },
            { k: 'ฐานนิยม (Mode)', v: d.mode?.length ? d.mode.map((m) => num(m, 1)).join(', ') : 'ไม่มี', note: '' },
            { k: 'ส่วนเบี่ยงเบนมาตรฐาน (SD)', v: num(d.sd, 4), note: 'แบบกลุ่มตัวอย่าง (n−1)' },
            { k: 'ความแปรปรวน (Variance)', v: num(d.variance, 4), note: '' },
            { k: 'สัมประสิทธิ์การกระจาย (CV)', v: `${num(d.cv, 2)}%`, note: 'SD ÷ Mean × 100' },
            { k: 'คะแนนต่ำสุด – สูงสุด', v: `${num(d.min, 1)} – ${num(d.max, 1)}`,
              note: `พิสัย = ${num(d.range, 1)}` },
            { k: 'ควอร์ไทล์ (Q1, Q2, Q3)',
              v: `${num(d.q1, 1)}, ${num(d.median, 1)}, ${num(d.q3, 1)}`, note: `IQR = ${num(d.iqr, 2)}` },
            { k: 'ความเบ้ (Skewness)', v: num(d.skewness, 4),
              note: `SE = ${num(d.se_skewness, 4)} · z = ${num(d.z_skewness, 2)} ` +
                `(${Math.abs(d.z_skewness ?? 0) < 1.96 ? 'ไม่เบ้อย่างมีนัยสำคัญ' : 'เบ้อย่างมีนัยสำคัญ'})` },
            { k: 'ความโด่ง (Kurtosis)', v: num(d.kurtosis, 4),
              note: `SE = ${num(d.se_kurtosis, 4)} · z = ${num(d.z_kurtosis, 2)}` },
          ]))),

      el('div', { class: 'card' },
        el('div', { class: 'card-head' }, el('h3', { text: '🎯 ค่าความเชื่อมั่นของแบบทดสอบ (Reliability)' })),
        el('div', { class: 'card-body tight' },
          rel ? table([
            { key: 'k', label: 'ค่าสถิติ' },
            { key: 'v', label: 'ค่า', align: 'right' },
            { key: 'note', label: 'การแปลผล' },
          ], [
            { k: 'KR-20 (Kuder-Richardson 20)', v: num(rel.kr20, 4), note: rel.interpretation },
            { k: 'KR-21', v: num(rel.kr21, 4), note: 'ประมาณค่าอย่างง่าย' },
            { k: 'สัมประสิทธิ์แอลฟาของครอนบาค (α)', v: num(rel.cronbach_alpha, 4),
              note: 'สำหรับข้อสอบให้คะแนน 0/1 จะเท่ากับ KR-20' },
            { k: 'ความเชื่อมั่นแบบแบ่งครึ่งฉบับ', v: num(rel.split_half, 4), note: 'สหสัมพันธ์ข้อคี่-ข้อคู่' },
            { k: 'ปรับด้วยสูตรสเปียร์แมน-บราวน์', v: num(rel.spearman_brown, 4), note: '' },
            { k: 'ความคลาดเคลื่อนมาตรฐานของการวัด (SEM)', v: num(rel.sem, 4),
              note: `SEM = SD × √(1 − r) · คะแนนจริงอยู่ในช่วง ±${num(rel.sem * 1.96, 2)} ที่ 95%` },
            { k: 'จำนวนข้อที่ใช้คำนวณ (k)', v: int(rel.k), note: `ผู้เข้าสอบ ${int(rel.n)} คน` },
          ]) : el('p', { class: 'text-muted', text: 'ข้อมูลไม่เพียงพอสำหรับคำนวณค่าความเชื่อมั่น' }),
          stats.reliability?.note ? el('div', { class: 'formula', text: stats.reliability.note }) : null))
    ),

    el('div', { class: 'grid cols-2' },
      el('div', { class: 'card' },
        el('div', { class: 'card-head' }, el('h3', { text: 'การแจกแจงคะแนน' })),
        el('div', { class: 'card-body' },
          histogram(stats.distribution, { width: 560, height: 280 }))),
      el('div', { class: 'card' },
        el('div', { class: 'card-head' }, el('h3', { text: 'การแจกแจงระดับผลการเรียน' })),
        el('div', { class: 'card-body' },
          barChart(stats.grade_distribution.map((g) => ({
            label: `เกรด ${g.grade}`, value: g.count,
            color: Number(g.grade) >= 3 ? '#16a34a' : Number(g.grade) >= 2 ? '#ca8a04'
              : Number(g.grade) >= 1 ? '#ea580c' : '#dc2626',
          })), { width: 560, height: 280, valueFormat: (v) => Math.round(v) })))
    ),

    stats.classroom_stats?.length > 1 ? el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h3', { text: '🏫 เปรียบเทียบผลระหว่างห้องเรียน' })),
      el('div', { class: 'card-body' },
        table([
          { key: 'classroom', label: 'ห้องเรียน' },
          { key: 'n', label: 'n', align: 'right' },
          { key: 'mean', label: 'ค่าเฉลี่ย', align: 'right', render: (r) => num(r.mean, 2) },
          { key: 'sd', label: 'SD', align: 'right', render: (r) => num(r.sd, 2) },
          { key: 'min', label: 'ต่ำสุด', align: 'right', render: (r) => num(r.min, 1) },
          { key: 'max', label: 'สูงสุด', align: 'right', render: (r) => num(r.max, 1) },
          { key: 'pass_rate', label: 'ผ่านเกณฑ์', align: 'right', render: (r) => `${num(r.pass_rate, 1)}%` },
        ], stats.classroom_stats),
        stats.classroom_anova ? el('div', {},
          el('h4', { style: { marginTop: '1rem' }, text: 'การวิเคราะห์ความแปรปรวนทางเดียว (One-way ANOVA)' }),
          anovaTable(stats.classroom_anova),
          el('div', { class: 'formula', text: `สรุป: F(${stats.classroom_anova.df_between}, ` +
            `${stats.classroom_anova.df_within}) = ${num(stats.classroom_anova.f, 3)}, ` +
            `p ${stats.classroom_anova.p_value < 0.001 ? '< .001' : `= ${num(stats.classroom_anova.p_value, 3)}`}, ` +
            `η² = ${num(stats.classroom_anova.eta_squared, 3)} — ` +
            (stats.classroom_anova.significant
              ? 'ผลสัมฤทธิ์ระหว่างห้องเรียนแตกต่างกันอย่างมีนัยสำคัญทางสถิติที่ระดับ .05'
              : 'ผลสัมฤทธิ์ระหว่างห้องเรียนไม่แตกต่างกันอย่างมีนัยสำคัญทางสถิติ') })) : null)) : null,

    stats.set_stats?.length > 1 ? el('div', { class: 'card' },
      el('div', { class: 'card-head' },
        el('h3', { text: '📑 ตรวจสอบความเท่าเทียมกันของชุดข้อสอบ' })),
      el('div', { class: 'card-body' },
        table([
          { key: 'set_code', label: 'ชุดข้อสอบ', render: (r) => `ชุด ${r.set_code}` },
          { key: 'n', label: 'n', align: 'right' },
          { key: 'mean', label: 'ค่าเฉลี่ย', align: 'right', render: (r) => num(r.mean, 2) },
          { key: 'sd', label: 'SD', align: 'right', render: (r) => num(r.sd, 2) },
          { key: 'min', label: 'ต่ำสุด', align: 'right', render: (r) => num(r.min, 1) },
          { key: 'max', label: 'สูงสุด', align: 'right', render: (r) => num(r.max, 1) },
        ], stats.set_stats),
        stats.set_anova ? el('div', {},
          anovaTable(stats.set_anova),
          el('div', { class: `alert ${stats.set_anova.significant ? 'warning' : 'success'}` },
            el('span', { class: 'ico', text: stats.set_anova.significant ? '⚠️' : '✅' }),
            el('div', { text: stats.set_anova.significant
              ? `คะแนนเฉลี่ยระหว่างชุดข้อสอบแตกต่างกันอย่างมีนัยสำคัญ (p = ${num(stats.set_anova.p_value, 4)}) ` +
                'ควรตรวจสอบว่าชุดข้อสอบมีความยากง่ายไม่เท่ากัน'
              : `คะแนนเฉลี่ยระหว่างชุดข้อสอบไม่แตกต่างกันอย่างมีนัยสำคัญ (p = ${num(stats.set_anova.p_value, 4)}) ` +
                'แสดงว่าชุดข้อสอบมีความเท่าเทียมกัน' }))) : null)) : null,

    el('div', { class: 'card' },
      el('div', { class: 'card-head' },
        el('h3', { text: '👥 คะแนนรายบุคคลพร้อมคะแนนมาตรฐาน' }),
        el('div', { class: 'spacer' }),
        el('button', { class: 'btn sm secondary', onClick: () =>
          download(`/analysis/exams/${examId}/scores-export`, `scores-${examId}.csv`)
            .catch((e) => toast(e.message, 'error')) }, '📤 ส่งออก CSV')),
      el('div', { class: 'card-body tight', style: { maxHeight: '520px', overflowY: 'auto' } },
        table([
          { key: 'rank', label: 'ลำดับ', align: 'center' },
          { key: 'student_code', label: 'เลขประจำตัว' },
          { key: 'full_name', label: 'ชื่อ-สกุล' },
          { key: 'classroom_name', label: 'ห้องเรียน' },
          { key: 'raw_score', label: 'คะแนนดิบ', align: 'right', render: (s) => num(s.raw_score, 1) },
          { key: 'percent', label: 'ร้อยละ', align: 'right', render: (s) => num(s.percent, 1) },
          { key: 'z_score', label: 'คะแนน z', align: 'right', render: (s) => num(s.z_score, 3) },
          { key: 't_score', label: 'คะแนน T', align: 'right', render: (s) => num(s.t_score, 2) },
          { key: 'percentile_rank', label: 'เปอร์เซ็นไทล์', align: 'right',
            render: (s) => num(s.percentile_rank, 1) },
          { key: 'time_spent_sec', label: 'เวลาที่ใช้', align: 'right',
            render: (s) => humanDuration(s.time_spent_sec) },
          { key: 'is_flagged', label: 'ข้อสงสัย', align: 'center',
            render: (s) => s.is_flagged ? badge('สงสัยทุจริต', 'red') : '-' },
        ], stats.students, { rowClass: (s) => (s.is_flagged ? 'row-warning' : '') })))
  );
}

function anovaTable(a) {
  return table([
    { key: 'source', label: 'แหล่งความแปรปรวน' },
    { key: 'ss', label: 'SS', align: 'right' },
    { key: 'df', label: 'df', align: 'right' },
    { key: 'ms', label: 'MS', align: 'right' },
    { key: 'f', label: 'F', align: 'right' },
    { key: 'p', label: 'p', align: 'right' },
  ], [
    { source: 'ระหว่างกลุ่ม (Between)', ss: num(a.ss_between, 3), df: a.df_between,
      ms: num(a.ms_between, 3), f: num(a.f, 4),
      p: a.p_value < 0.001 ? '< .001' : num(a.p_value, 4) },
    { source: 'ภายในกลุ่ม (Within)', ss: num(a.ss_within, 3), df: a.df_within,
      ms: num(a.ms_within, 3), f: '', p: '' },
    { source: 'รวม (Total)', ss: num(a.ss_total, 3), df: a.df_between + a.df_within, ms: '', f: '', p: '' },
  ]);
}

/* --------------------------- แท็บรายตัวชี้วัด --------------------------- */

async function indicatorTab(examId, query) {
  const data = await api.get(`/analysis/exams/${examId}/by-indicator${query}`);

  const section = (title, rows, emptyMsg) => el('div', { class: 'card' },
    el('div', { class: 'card-head' }, el('h3', { text: title })),
    el('div', { class: 'card-body' },
      rows.length ? el('div', {},
        table([
          { key: 'name', label: 'รายการ' },
          { key: 'item_count', label: 'จำนวนข้อ', align: 'right' },
          { key: 'correct_rate', label: 'ร้อยละผู้ตอบถูกเฉลี่ย', align: 'right',
            render: (r) => r.correct_rate !== null ? `${num(r.correct_rate, 1)}%` : '-' },
          { key: 'good_items', label: 'ข้อที่มีคุณภาพดี', align: 'right' },
          { key: 'reject_items', label: 'ข้อที่ควรตัดทิ้ง', align: 'right', render: (r) =>
            r.reject_items ? badge(String(r.reject_items), 'red') : '0' },
          { key: 'status', label: 'ผลการประเมิน', render: (r) => {
            if (r.correct_rate === null) return '-';
            if (r.correct_rate >= 70) return el('span', { class: 'verdict-good', text: 'บรรลุเป้าหมาย' });
            if (r.correct_rate >= 50) return el('span', { class: 'verdict-fair', text: 'ควรทบทวนเพิ่มเติม' });
            return el('span', { class: 'verdict-reject', text: 'ต้องสอนซ่อมเสริม' });
          } },
        ], rows),
        barChart(rows.map((r) => ({
          label: r.name.length > 14 ? `${r.name.slice(0, 14)}…` : r.name,
          value: r.correct_rate ?? 0,
          color: (r.correct_rate ?? 0) >= 70 ? '#16a34a' : (r.correct_rate ?? 0) >= 50 ? '#ca8a04' : '#dc2626',
        })), { width: 700, height: 280, valueFormat: (v) => `${Math.round(v)}%` }))
      : empty(emptyMsg, '🎯')));

  return el('div', {},
    alertBox('วิเคราะห์ผลการเรียนรู้รายตัวชี้วัดและระดับพฤติกรรม เพื่อวางแผนสอนซ่อมเสริมและทำวิจัยในชั้นเรียน', 'info'),
    section('🎯 ผลการเรียนรู้รายตัวชี้วัด', data.by_indicator,
      'ยังไม่ได้ระบุตัวชี้วัดในข้อสอบ — สามารถระบุได้ที่หน้าแก้ไขข้อสอบ'),
    section('🧠 ผลการเรียนรู้ตามระดับพฤติกรรม (Bloom\'s Taxonomy)', data.by_bloom,
      'ยังไม่ได้ระบุระดับพฤติกรรมในข้อสอบ'));
}

/* --------------------------- แท็บส่งออกข้อมูล --------------------------- */

function exportTab(examId, analysis, query) {
  const item = (icon, title, desc, filename, path) => el('div', { class: 'card' },
    el('div', { class: 'card-body' },
      el('div', { class: 'flex', style: { gap: '.9rem' } },
        el('div', { class: 'stat-icon', text: icon }),
        el('div', { style: { flex: 1 } },
          el('h4', { text: title }),
          el('div', { class: 'text-sm text-muted', text: desc })),
        el('button', { class: 'btn', onClick: () =>
          download(path, filename).catch((e) => toast(e.message, 'error')) }, '📥 ดาวน์โหลด'))));

  return el('div', {},
    alertBox('ไฟล์ทั้งหมดเป็น CSV ที่เข้ารหัส UTF-8 พร้อม BOM เปิดด้วย Microsoft Excel ' +
      'และนำเข้า SPSS, R หรือ JASP ได้ทันที', 'info'),
    item('📊', 'ผลวิเคราะห์ข้อสอบรายข้อ',
      'ค่าความยาก (p) อำนาจจำแนก (D) ค่า r แบบพอยต์ไบซีเรียล ค่า t ค่า p-value และผลการตัดสินคุณภาพรายข้อ',
      `item-analysis-exam-${examId}.csv`, `/analysis/exams/${examId}/items/export${query}`),
    item('🔢', 'ข้อมูลดิบรายคน-รายข้อ (0/1 Matrix)',
      'ตารางคำตอบถูก/ผิดของผู้สอบแต่ละคนในทุกข้อ สำหรับนำไปวิเคราะห์ต่อด้วยโปรแกรมสถิติ',
      `raw-data-exam-${examId}.csv`, `/analysis/exams/${examId}/raw-export${query}`),
    item('🎓', 'คะแนนรายบุคคลพร้อมคะแนนมาตรฐาน',
      'คะแนนดิบ ร้อยละ คะแนน z คะแนน T ตำแหน่งเปอร์เซ็นไทล์ และลำดับที่',
      `scores-exam-${examId}.csv`, `/analysis/exams/${examId}/scores-export${query}`),
    item('🛡️', 'รายงานพฤติกรรมเสี่ยงต่อการทุจริต',
      'คะแนนความเสี่ยง จำนวนพฤติกรรมที่ตรวจพบ และข้อสังเกตของระบบรายบุคคล',
      `risk-report-exam-${examId}.csv`, `/proctor/exams/${examId}/risk-report/export`),

    el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h3', { text: '📝 ตัวอย่างการรายงานผลในงานวิจัย' })),
      el('div', { class: 'card-body' },
        el('div', { class: 'formula', style: { lineHeight: '2' } },
          `แบบทดสอบ "${analysis.exam.title}" จำนวน ${analysis.summary.total_items} ข้อ ` +
          `นำไปทดลองใช้กับนักเรียนจำนวน ${analysis.sample_size} คน ` +
          `ผลการวิเคราะห์รายข้อพบว่า มีค่าความยากง่ายเฉลี่ยเท่ากับ ${num(analysis.summary.mean_p, 2)} ` +
          `และค่าอำนาจจำแนกเฉลี่ยเท่ากับ ${num(analysis.summary.mean_r, 2)} ` +
          `มีข้อสอบที่มีคุณภาพผ่านเกณฑ์จำนวน ${analysis.summary.recommended_keep} ข้อ ` +
          `(ร้อยละ ${num((analysis.summary.recommended_keep / analysis.summary.total_items) * 100, 2)}) ` +
          `และข้อที่ควรตัดทิ้งจำนวน ${analysis.summary.reject} ข้อ`)))
  );
}
