import { api } from '../api.js';
import {
  el, mount, loading, table, badge, empty, toast, modal, num, alertBox, field, formValues,
} from '../ui.js';
import { setPageTitle, navigate } from '../app.js';
import { barChart, scatterPlot } from '../charts.js';

export async function render(root) {
  setPageTitle('วิเคราะห์ข้อสอบและสถิติเพื่อการวิจัย');
  mount(root, loading());

  const { exams } = await api.get('/analysis/analyzable-exams');
  if (!exams.length) {
    mount(root, empty('ยังไม่มีข้อสอบที่มีผลสอบให้วิเคราะห์ — ต้องมีนักเรียนส่งข้อสอบก่อน', '📊'));
    return;
  }

  const selected = new Set();
  const compareHost = el('div', {});

  mount(root,
    alertBox('เลือกข้อสอบเพื่อดูผลวิเคราะห์รายข้อ ค่าความยากง่าย อำนาจจำแนก ค่าความเชื่อมั่น ' +
      'และค่าสถิติที่จำเป็นต่อการทำวิจัย หรือเลือกหลายฉบับเพื่อเปรียบเทียบคุณภาพข้อสอบข้ามรายวิชา', 'info'),

    el('div', { class: 'toolbar' },
      el('button', { class: 'btn', onClick: async () => {
        if (selected.size < 2) { toast('กรุณาเลือกข้อสอบอย่างน้อย 2 ฉบับเพื่อเปรียบเทียบ', 'warning'); return; }
        mount(compareHost, loading());
        try {
          const { comparisons } = await api.get(`/analysis/compare?exam_ids=${[...selected].join(',')}`);
          renderComparison(compareHost, comparisons);
        } catch (err) { mount(compareHost, alertBox(err.message, 'danger')); }
      } }, '⚖️ เปรียบเทียบข้อสอบที่เลือก'),
      el('button', { class: 'btn secondary', onClick: () => openPrePost(exams) },
        '📈 วิเคราะห์ก่อนเรียน-หลังเรียน'),
      el('div', { class: 'spacer' })
    ),

    el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h3', { text: 'ข้อสอบที่วิเคราะห์ได้' })),
      el('div', { class: 'card-body tight' },
        table([
          { key: 'select', label: '', align: 'center', width: '40px', render: (e) => {
            const cb = el('input', { type: 'checkbox' });
            cb.addEventListener('change', () => {
              if (cb.checked) selected.add(e.id); else selected.delete(e.id);
            });
            return cb;
          } },
          { key: 'subject_code', label: 'รหัสวิชา' },
          { key: 'title', label: 'ข้อสอบ', render: (e) => el('div', {},
            el('div', { style: { fontWeight: '600' }, text: e.title }),
            el('div', { class: 'text-xs text-muted',
              text: `${e.subject_name} · ${e.grade_level} · ปีการศึกษา ${e.academic_year}/${e.semester}` })) },
          { key: 'result_count', label: 'จำนวนผู้สอบ', align: 'right', render: (e) =>
            badge(`${e.result_count} คน`, e.result_count >= 30 ? 'green' : 'yellow') },
          { key: 'action', label: '', align: 'center', render: (e) =>
            el('button', { class: 'btn sm', onClick: () => navigate(`/analysis/${e.id}`) },
              '📊 วิเคราะห์ข้อสอบ') },
        ], exams)
      )),

    compareHost
  );
}

function renderComparison(host, comparisons) {
  if (!comparisons.length) {
    mount(host, alertBox('ไม่มีข้อมูลเพียงพอสำหรับเปรียบเทียบ', 'warning'));
    return;
  }

  mount(host,
    el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h3', { text: '⚖️ เปรียบเทียบคุณภาพข้อสอบระหว่างวิชา' })),
      el('div', { class: 'card-body' },
        table([
          { key: 'subject_code', label: 'รหัสวิชา' },
          { key: 'title', label: 'ข้อสอบ', render: (c) => el('div', {},
            el('div', { class: 'text-sm', style: { fontWeight: '600' }, text: c.title }),
            el('div', { class: 'text-xs text-muted', text: c.subject_name })) },
          { key: 'sample_size', label: 'n', align: 'right' },
          { key: 'item_count', label: 'จำนวนข้อ', align: 'right' },
          { key: 'mean_p', label: 'ความยากเฉลี่ย (p̄)', align: 'right', render: (c) => num(c.mean_p, 3) },
          { key: 'mean_r', label: 'อำนาจจำแนกเฉลี่ย (r̄)', align: 'right', render: (c) => num(c.mean_r, 3) },
          { key: 'reliability', label: 'ความเชื่อมั่น (KR-20)', align: 'right', render: (c) =>
            c.reliability !== null
              ? el('span', { class: `badge ${c.reliability >= 0.7 ? 'green' : c.reliability >= 0.6 ? 'yellow' : 'red'}`,
                  text: num(c.reliability, 3) })
              : '-' },
          { key: 'mean_score', label: 'คะแนนเฉลี่ย', align: 'right', render: (c) => num(c.mean_score, 2) },
          { key: 'sd_score', label: 'ส่วนเบี่ยงเบนฯ', align: 'right', render: (c) => num(c.sd_score, 2) },
          { key: 'pass_rate', label: 'ผ่านเกณฑ์', align: 'right', render: (c) => `${num(c.pass_rate, 1)}%` },
          { key: 'quality', label: 'คุณภาพข้อสอบ', render: (c) => el('div', { class: 'pill-row' },
            badge(`ดีมาก ${c.excellent}`, 'green'),
            badge(`ดี ${c.good}`, 'blue'),
            badge(`ปรับปรุง ${c.revise}`, 'yellow'),
            badge(`ตัดทิ้ง ${c.reject}`, 'red')) },
          { key: 'keep_rate', label: 'สัดส่วนข้อที่ใช้ได้', align: 'right', render: (c) =>
            `${num(c.keep_rate, 1)}%` },
        ], comparisons),

        el('div', { class: 'grid cols-2', style: { marginTop: '1rem' } },
          el('div', {},
            el('h4', { text: 'ค่าความเชื่อมั่นของแต่ละฉบับ (เกณฑ์ยอมรับ ≥ 0.70)' }),
            barChart(comparisons.map((c) => ({
              label: c.subject_code, value: c.reliability ?? 0,
              color: (c.reliability ?? 0) >= 0.7 ? '#16a34a' : (c.reliability ?? 0) >= 0.6 ? '#ca8a04' : '#dc2626',
            })), { height: 250, width: 520, valueFormat: (v) => v.toFixed(2) })),
          el('div', {},
            el('h4', { text: 'สัดส่วนข้อสอบที่ใช้ได้ (%)' }),
            barChart(comparisons.map((c) => ({ label: c.subject_code, value: c.keep_rate ?? 0 })),
              { height: 250, width: 520, valueFormat: (v) => `${Math.round(v)}%` })))
        )
      )
  );
}

async function openPrePost(exams) {
  const preSelect = el('select', {}, exams.map((e) =>
    el('option', { value: e.id, selected: e.exam_type === 'pretest' },
      `${e.subject_code} ${e.title}`)));
  const postSelect = el('select', {}, exams.map((e) =>
    el('option', { value: e.id, selected: e.exam_type === 'posttest' }, `${e.subject_code} ${e.title}`)));

  const resultHost = el('div', {});

  const m = modal({
    title: '📈 วิเคราะห์ผลก่อนเรียน - หลังเรียน', size: 'xwide',
    body: el('div', {},
      alertBox('เลือกข้อสอบก่อนเรียนและหลังเรียนของนักเรียนกลุ่มเดียวกัน ระบบจะคำนวณ ' +
        'การทดสอบทีแบบกลุ่มสัมพันธ์ (Paired t-test) ขนาดอิทธิพล (Cohen\'s d) และดัชนีประสิทธิผล (E.I.)', 'info'),
      el('div', { class: 'form-row' },
        el('div', { class: 'field' }, el('label', { text: 'ข้อสอบก่อนเรียน (Pretest)' }), preSelect),
        el('div', { class: 'field' }, el('label', { text: 'ข้อสอบหลังเรียน (Posttest)' }), postSelect)),
      el('button', { class: 'btn', onClick: async () => {
        mount(resultHost, loading());
        try {
          const data = await api.get(
            `/analysis/pretest-posttest?pretest_id=${preSelect.value}&posttest_id=${postSelect.value}`);
          if (data.error) { mount(resultHost, alertBox(data.error, 'warning')); return; }
          renderPrePost(resultHost, data);
        } catch (err) { mount(resultHost, alertBox(err.message, 'danger')); }
      } }, 'วิเคราะห์'),
      resultHost),
  });
}

function renderPrePost(host, data) {
  const t = data.paired_t_test;
  const ei = data.effectiveness;

  mount(host,
    el('div', { class: 'grid cols-4', style: { marginTop: '1rem' } },
      statBox('จำนวนผู้สอบทั้งสองครั้ง (n)', String(data.n)),
      statBox('คะแนนเฉลี่ยก่อนเรียน', num(data.pretest_stats.mean, 2),
        `SD = ${num(data.pretest_stats.sd, 2)}`),
      statBox('คะแนนเฉลี่ยหลังเรียน', num(data.posttest_stats.mean, 2),
        `SD = ${num(data.posttest_stats.sd, 2)}`),
      statBox('ผลต่างเฉลี่ย', num(t.mean_diff, 2), `SD ของผลต่าง = ${num(t.sd_diff, 2)}`)),

    el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h3', { text: 'ผลการทดสอบทีแบบกลุ่มสัมพันธ์ (Paired samples t-test)' })),
      el('div', { class: 'card-body' },
        table([
          { key: 'k', label: 'ค่าสถิติ' },
          { key: 'v', label: 'ค่า', align: 'right' },
          { key: 'note', label: 'การแปลผล' },
        ], [
          { k: 'ค่า t', v: num(t.t, 4), note: '' },
          { k: 'องศาอิสระ (df)', v: String(t.df), note: '' },
          { k: 'ค่า p (2-tailed)', v: t.p_value < 0.001 ? '< .001' : num(t.p_value, 4),
            note: t.significant ? 'แตกต่างอย่างมีนัยสำคัญทางสถิติที่ระดับ .05'
              : 'ไม่แตกต่างอย่างมีนัยสำคัญทางสถิติ' },
          { k: "ขนาดอิทธิพล (Cohen's d)", v: num(t.cohens_d, 4),
            note: Math.abs(t.cohens_d) >= 0.8 ? 'ขนาดอิทธิพลสูง'
              : Math.abs(t.cohens_d) >= 0.5 ? 'ขนาดอิทธิพลปานกลาง'
              : Math.abs(t.cohens_d) >= 0.2 ? 'ขนาดอิทธิพลเล็ก' : 'ขนาดอิทธิพลน้อยมาก' },
          ...(ei ? [{ k: 'ดัชนีประสิทธิผล (E.I.)', v: num(ei.effectiveness_index, 4),
            note: `${ei.interpretation} (ความก้าวหน้าร้อยละ ${num(ei.percent_growth, 2)})` }] : []),
        ]),
        el('div', { class: 'formula' },
          `สรุปผลสำหรับรายงานวิจัย: นักเรียนจำนวน ${data.n} คน มีคะแนนเฉลี่ยหลังเรียน ` +
          `(M = ${num(data.posttest_stats.mean, 2)}, SD = ${num(data.posttest_stats.sd, 2)}) ` +
          `${t.mean_diff > 0 ? 'สูงกว่า' : 'ต่ำกว่า'}คะแนนเฉลี่ยก่อนเรียน ` +
          `(M = ${num(data.pretest_stats.mean, 2)}, SD = ${num(data.pretest_stats.sd, 2)}) ` +
          `t(${t.df}) = ${num(t.t, 3)}, p ${t.p_value < 0.001 ? '< .001' : `= ${num(t.p_value, 3)}`}, ` +
          `d = ${num(t.cohens_d, 2)}`)
      ))
  );
}

function statBox(label, value, sub = null) {
  return el('div', { class: 'stat-box' },
    el('div', { class: 'k', text: label }),
    el('div', { class: 'v', text: value }),
    sub ? el('div', { class: 'sub', text: sub }) : null);
}
