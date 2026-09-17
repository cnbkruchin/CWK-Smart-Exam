import { api } from '../api.js';
import {
  el, mount, loading, table, badge, empty, thaiDateTime, humanDuration, EXAM_STATUS, int,
} from '../ui.js';
import { setPageTitle, navigate, state } from '../app.js';
import { barChart, donutChart } from '../charts.js';

export async function render(root) {
  setPageTitle('คุมสอบและเฝ้าระวังการทุจริต');
  mount(root, loading());

  const { exams } = await api.get('/proctor/exams');
  const nodes = [];

  nodes.push(el('div', { class: 'card' },
    el('div', { class: 'card-head' }, el('h3', { text: '👁️ การสอบที่คุณมีสิทธิ์เฝ้าระวัง' })),
    el('div', { class: 'card-body tight' },
      table([
        { key: 'title', label: 'ข้อสอบ', render: (e) => el('div', {},
          el('div', { style: { fontWeight: '600' }, text: e.title }),
          el('div', { class: 'text-xs text-muted', text: `${e.subject_code} ${e.subject_name}` })) },
        { key: 'status', label: 'สถานะ', align: 'center',
          render: (e) => badge(EXAM_STATUS[e.status]?.label || e.status, EXAM_STATUS[e.status]?.color) },
        { key: 'time', label: 'เวลาสอบ', render: (e) => el('div', { class: 'text-sm' },
          el('div', { text: thaiDateTime(e.start_time) }),
          el('div', { class: 'text-xs text-muted', text: e.window?.is_open
            ? `เหลือเวลา ${humanDuration(e.window.seconds_to_end)}`
            : e.window?.before_start ? `เริ่มในอีก ${humanDuration(e.window.seconds_to_start)}` : 'ปิดแล้ว' })) },
        { key: 'my_rooms', label: 'ห้องที่คุมสอบ', render: (e) => e.my_rooms || '-' },
        { key: 'active_count', label: 'กำลังสอบ', align: 'center', render: (e) =>
          e.active_count ? badge(String(e.active_count), 'blue') : '-' },
        { key: 'submitted_count', label: 'ส่งแล้ว', align: 'center',
          render: (e) => `${int(e.submitted_count)}/${int(e.candidate_count)}` },
        { key: 'flagged_count', label: 'สงสัยทุจริต', align: 'center', render: (e) =>
          e.flagged_count ? badge(String(e.flagged_count), 'red') : '-' },
        { key: 'action', label: '', align: 'center', render: (e) =>
          el('button', { class: 'btn sm', onClick: () => navigate(`/proctor/${e.id}`) }, 'เปิดกระดานคุมสอบ') },
      ], exams, { emptyMessage: 'ยังไม่มีการสอบที่คุณต้องเฝ้าระวัง' })
    )
  ));

  if (state.user.role === 'admin') {
    const overviewHost = el('div', {}, loading());
    nodes.push(el('div', { class: 'card' },
      el('div', { class: 'card-head' },
        el('h3', { text: '📈 ภาพรวมพฤติกรรมเสี่ยงทุจริตทั้งระบบ (30 วันล่าสุด)' })),
      el('div', { class: 'card-body' }, overviewHost)));

    api.get('/proctor/overview?days=30').then((data) => {
      mount(overviewHost,
        el('div', { class: 'grid cols-2' },
          el('div', {},
            el('h4', { text: 'ประเภทพฤติกรรมที่พบบ่อย' }),
            data.by_type.length
              ? barChart(data.by_type.slice(0, 8).map((t) => ({ label: t.label, value: t.count })),
                  { height: 300, horizontal: true, width: 520 })
              : empty('ยังไม่พบพฤติกรรมเสี่ยง', '✅')),
          el('div', {},
            el('h4', { text: 'ข้อสอบที่พบพฤติกรรมเสี่ยงมากที่สุด' }),
            data.by_exam.length
              ? table([
                  { key: 'title', label: 'ข้อสอบ', render: (e) => el('div', {},
                    el('div', { class: 'text-sm', style: { fontWeight: '600' }, text: e.title }),
                    el('div', { class: 'text-xs text-muted', text: e.subject_name })) },
                  { key: 'violation_count', label: 'ครั้ง', align: 'right' },
                  { key: 'student_count', label: 'นักเรียน', align: 'right' },
                  { key: 'action', label: '', align: 'center', render: (e) =>
                    el('button', { class: 'btn sm secondary',
                      onClick: () => navigate(`/proctor/${e.id}`) }, 'ดู') },
                ], data.by_exam.slice(0, 8))
              : empty('ไม่มีข้อมูล', '✅'))
        ),
        el('div', { style: { marginTop: '1rem' } },
          el('h4', { text: 'นักเรียนที่มีคะแนนความเสี่ยงสะสมสูงสุด' }),
          table([
            { key: 'full_name', label: 'นักเรียน', render: (s) => el('div', {},
              el('div', { style: { fontWeight: '600' }, text: s.full_name }),
              el('div', { class: 'text-xs text-muted',
                text: `${s.student_code || ''} ${s.classroom_name || ''}` })) },
            { key: 'total_risk', label: 'คะแนนเสี่ยงรวม', align: 'right', render: (s) =>
              el('span', { class: 'badge', style: { background: `${s.risk_color}22`, color: s.risk_color },
                text: `${s.total_risk} (${s.risk_label})` }) },
            { key: 'violation_count', label: 'จำนวนพฤติกรรม', align: 'right' },
            { key: 'exam_count', label: 'จำนวนวิชาที่พบ', align: 'right' },
          ], data.top_students.slice(0, 15), { emptyMessage: 'ไม่พบนักเรียนที่มีพฤติกรรมเสี่ยง' }))
      );
    }).catch((err) => mount(overviewHost, el('div', { class: 'alert danger', text: err.message })));
  }

  mount(root, ...nodes);
}
