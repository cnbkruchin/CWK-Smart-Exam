import { api } from '../api.js';
import {
  el, mount, table, badge, empty, loading, thaiDateTime, num, int, progressBar,
  humanDuration, EXAM_STATUS,
} from '../ui.js';
import { state, setPageTitle, navigate } from '../app.js';
import { donutChart, barChart } from '../charts.js';

function statCard(icon, value, label, cls = '') {
  return el('div', { class: `stat ${cls}` },
    el('div', { class: 'stat-icon', text: icon }),
    el('div', {}, el('div', { class: 'value', text: value }), el('div', { class: 'label', text: label }))
  );
}

function countdown(win) {
  if (!win) return '-';
  if (win.before_start) return `เปิดสอบในอีก ${humanDuration(win.seconds_to_start)}`;
  if (win.after_end) return 'ปิดสอบแล้ว';
  return `เหลือเวลาอีก ${humanDuration(win.seconds_to_end)}`;
}

export async function render(root) {
  setPageTitle('หน้าหลัก');
  mount(root, loading());
  const data = await api.get('/dashboard');

  if (data.role === 'student') return renderStudent(root, data);
  return renderStaff(root, data);
}

/* ------------------------------ นักเรียน ------------------------------ */

function renderStudent(root, data) {
  const s = data.summary;
  const nodes = [];

  nodes.push(el('div', { class: 'grid cols-4' },
    statCard('📝', int(s.upcoming_count), 'ข้อสอบที่รอสอบ'),
    statCard('✅', int(s.completed_count), 'สอบไปแล้ว', 'success'),
    statCard('📊', s.average_percent !== null ? `${num(s.average_percent, 1)}%` : '-', 'คะแนนเฉลี่ย', 'purple'),
    statCard('🎯', int(s.pass_count), 'ผ่านเกณฑ์', 'warning')
  ));

  const upcoming = data.upcoming_exams || [];
  nodes.push(el('div', { class: 'card' },
    el('div', { class: 'card-head' }, el('h3', { text: '📝 ข้อสอบที่ต้องเข้าสอบ' }),
      el('div', { class: 'spacer' }),
      el('a', { class: 'btn sm secondary', href: '#/my-exams' }, 'ดูทั้งหมด')),
    el('div', { class: 'card-body tight' },
      upcoming.length ? table([
        { key: 'title', label: 'ข้อสอบ', render: (r) => el('div', {},
          el('div', { style: { fontWeight: '600' }, text: r.title }),
          el('div', { class: 'text-xs text-muted', text: r.subject_name })) },
        { key: 'start_time', label: 'เวลาสอบ', render: (r) => el('div', {},
          el('div', { text: thaiDateTime(r.start_time) }),
          el('div', { class: 'text-xs text-muted', text: countdown(r.window) })) },
        { key: 'room_name', label: 'ห้องสอบ', render: (r) => r.room_name
          ? `${r.room_name}${r.seat_no ? ` ที่นั่ง ${r.seat_no}` : ''}` : '-' },
        { key: 'eligible', label: 'สิทธิ์สอบ', align: 'center', render: (r) => !r.eligible
          ? badge('ไม่มีสิทธิ์สอบ', 'red')
          : r.attempt_id ? badge('สอบแล้ว', 'green') : badge('มีสิทธิ์สอบ', 'blue') },
        { key: 'action', label: '', align: 'center', render: (r) => {
          if (!r.eligible) return el('span', { class: 'text-xs text-muted', text: r.ineligible_reason || '-' });
          if (r.attempt_status && r.attempt_status !== 'in_progress') return '-';
          if (!r.window?.is_open) return el('span', { class: 'text-xs text-muted', text: 'ยังไม่ถึงเวลา' });
          return el('button', { class: 'btn sm', onClick: () => navigate(`/exam/${r.id}`) },
            r.attempt_status === 'in_progress' ? 'ทำต่อ' : 'เข้าสอบ');
        } },
      ], upcoming, { emptyMessage: 'ยังไม่มีข้อสอบที่ต้องเข้าสอบ' })
      : empty('ยังไม่มีข้อสอบที่ต้องเข้าสอบ', '🎉')
    )
  ));

  nodes.push(el('div', { class: 'card' },
    el('div', { class: 'card-head' }, el('h3', { text: '🎯 ผลสอบล่าสุด' }),
      el('div', { class: 'spacer' }),
      el('a', { class: 'btn sm secondary', href: '#/results' }, 'ดูทั้งหมด')),
    el('div', { class: 'card-body tight' },
      table([
        { key: 'title', label: 'ข้อสอบ', render: (r) => el('div', {},
          el('div', { style: { fontWeight: '600' }, text: r.title }),
          el('div', { class: 'text-xs text-muted', text: r.subject_name })) },
        { key: 'submitted_at', label: 'ส่งเมื่อ', render: (r) => thaiDateTime(r.submitted_at) },
        { key: 'score', label: 'คะแนน', align: 'right', render: (r) => r.results_visible
          ? el('b', { text: `${num(r.raw_score, 1)}/${num(r.total_score, 0)}` })
          : el('span', { class: 'text-xs text-muted', text: 'รอประกาศผล' }) },
        { key: 'grade', label: 'ผลการเรียน', align: 'center', render: (r) => r.results_visible && r.grade
          ? badge(r.grade, r.passed ? 'green' : 'red') : '-' },
      ], data.recent_results || [], { emptyMessage: 'ยังไม่มีผลสอบ' })
    )
  ));

  mount(root, ...nodes);
}

/* --------------------------- ครู / ผู้ดูแลระบบ --------------------------- */

function renderStaff(root, data) {
  const s = data.summary;
  const nodes = [];

  nodes.push(el('div', { class: 'grid cols-4' },
    statCard('👨‍🎓', int(s.students), 'นักเรียน'),
    statCard('👩‍🏫', int(s.teachers), 'ครูผู้สอน'),
    statCard('📚', int(s.subjects), 'รายวิชา', 'purple'),
    statCard('📝', int(s.exams), 'ข้อสอบ', 'success')
  ));

  nodes.push(el('div', { class: 'grid cols-3' },
    statCard('🔴', int(s.running_exams), 'การสอบที่กำลังดำเนินอยู่', 'danger'),
    statCard('👁️', int(s.active_attempts), 'นักเรียนกำลังทำข้อสอบ', 'warning'),
    statCard('⚠️', int(s.flagged_attempts), 'รายการที่สงสัยทุจริต', 'danger')
  ));

  // หน้าที่คุมสอบ
  if (data.proctor_duties?.length) {
    nodes.push(el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h3', { text: '👁️ หน้าที่คุมสอบของฉัน' })),
      el('div', { class: 'card-body tight' },
        table([
          { key: 'title', label: 'ข้อสอบ', render: (r) => el('div', {},
            el('div', { style: { fontWeight: '600' }, text: r.title }),
            el('div', { class: 'text-xs text-muted', text: r.subject_name })) },
          { key: 'room_name', label: 'ห้องสอบ' },
          { key: 'role', label: 'หน้าที่', align: 'center',
            render: (r) => badge(r.role === 'chief' ? 'หัวหน้าห้องสอบ' : 'ผู้คุมสอบ',
              r.role === 'chief' ? 'purple' : 'blue') },
          { key: 'start_time', label: 'เวลาสอบ', render: (r) => el('div', {},
            el('div', { text: thaiDateTime(r.start_time) }),
            el('div', { class: 'text-xs text-muted', text: countdown(r.window) })) },
          { key: 'action', label: '', align: 'center', render: (r) =>
            el('button', { class: 'btn sm', onClick: () => navigate(`/proctor/${r.exam_id}`) }, 'เข้ากระดานคุมสอบ') },
        ], data.proctor_duties)
      )
    ));
  }

  // การสอบที่กำลังดำเนินอยู่
  nodes.push(el('div', { class: 'card' },
    el('div', { class: 'card-head' }, el('h3', { text: '📋 การสอบที่เปิดอยู่' }),
      el('div', { class: 'spacer' }),
      el('a', { class: 'btn sm secondary', href: '#/exams' }, 'จัดการข้อสอบ')),
    el('div', { class: 'card-body tight' },
      table([
        { key: 'title', label: 'ข้อสอบ', render: (r) => el('div', {},
          el('div', { style: { fontWeight: '600' }, text: r.title }),
          el('div', { class: 'text-xs text-muted', text: `${r.subject_code} ${r.subject_name}` })) },
        { key: 'status', label: 'สถานะ', align: 'center',
          render: (r) => badge(EXAM_STATUS[r.status]?.label || r.status, EXAM_STATUS[r.status]?.color) },
        { key: 'progress', label: 'ความคืบหน้า', render: (r) => el('div', { style: { minWidth: '130px' } },
          el('div', { class: 'text-xs', text: `กำลังสอบ ${r.active_count} / ผู้มีสิทธิ์ ${r.candidate_count} คน` }),
          progressBar(r.candidate_count ? (r.active_count / r.candidate_count) * 100 : 0)) },
        { key: 'flagged_count', label: 'เสี่ยงทุจริต', align: 'center',
          render: (r) => r.flagged_count ? badge(String(r.flagged_count), 'red') : '-' },
        { key: 'action', label: '', align: 'center', render: (r) => el('div', { class: 'btn-group' },
          el('button', { class: 'btn sm', onClick: () => navigate(`/proctor/${r.id}`) }, 'เฝ้าระวัง'),
          el('button', { class: 'btn sm secondary', onClick: () => navigate(`/exams/${r.id}`) }, 'จัดการ')) },
      ], data.active_exams || [], { emptyMessage: 'ยังไม่มีการสอบที่เปิดอยู่' })
    )
  ));

  const half = el('div', { class: 'grid cols-2' });

  // นักเรียนที่มีพฤติกรรมเสี่ยง
  half.append(el('div', { class: 'card' },
    el('div', { class: 'card-head' }, el('h3', { text: '⚠️ นักเรียนที่มีพฤติกรรมเสี่ยงทุจริต' })),
    el('div', { class: 'card-body tight' },
      (data.risk_students?.length)
        ? table([
            { key: 'full_name', label: 'นักเรียน', render: (r) => el('div', {},
              el('div', { style: { fontWeight: '600' }, text: r.full_name }),
              el('div', { class: 'text-xs text-muted', text: `${r.classroom_name || '-'} · ${r.exam_title}` })) },
            { key: 'risk_score', label: 'คะแนนเสี่ยง', align: 'center', render: (r) =>
              el('span', { class: 'badge', style: { background: `${r.risk_color}22`, color: r.risk_color },
                text: `${r.risk_score} (${r.risk_label})` }) },
            { key: 'action', label: '', align: 'center', render: (r) =>
              el('button', { class: 'btn sm secondary', onClick: () => navigate(`/proctor/${r.exam_id}`) }, 'ตรวจสอบ') },
          ], data.risk_students)
        : empty('ยังไม่พบพฤติกรรมเสี่ยง', '✅')
    )
  ));

  // ผลสอบล่าสุด
  half.append(el('div', { class: 'card' },
    el('div', { class: 'card-head' }, el('h3', { text: '📊 สรุปผลสอบล่าสุด' }),
      el('div', { class: 'spacer' }),
      el('a', { class: 'btn sm secondary', href: '#/analysis' }, 'วิเคราะห์ข้อสอบ')),
    el('div', { class: 'card-body tight' },
      table([
        { key: 'title', label: 'ข้อสอบ', render: (r) => el('div', {},
          el('div', { style: { fontWeight: '600' }, text: r.title }),
          el('div', { class: 'text-xs text-muted', text: r.subject_name })) },
        { key: 'attempt_count', label: 'ผู้สอบ', align: 'right' },
        { key: 'avg_percent', label: 'เฉลี่ย', align: 'right', render: (r) => `${num(r.avg_percent, 1)}%` },
        { key: 'pass_count', label: 'ผ่าน', align: 'right', render: (r) =>
          `${r.pass_count}/${r.attempt_count}` },
        { key: 'action', label: '', align: 'center', render: (r) =>
          el('button', { class: 'btn sm secondary', onClick: () => navigate(`/analysis/${r.id}`) }, 'วิเคราะห์') },
      ], data.recent_results || [], { emptyMessage: 'ยังไม่มีผลสอบ' })
    )
  ));

  nodes.push(half);
  mount(root, ...nodes);
}
