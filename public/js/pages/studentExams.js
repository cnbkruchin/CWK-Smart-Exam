import { api } from '../api.js';
import {
  el, mount, loading, badge, empty, thaiDateTime, humanDuration, num, alertBox,
} from '../ui.js';
import { setPageTitle, navigate } from '../app.js';

export async function render(root) {
  setPageTitle('ตารางสอบของฉัน');
  mount(root, loading());
  const { exams } = await api.get('/attempts/available');

  if (!exams.length) {
    mount(root, empty('ยังไม่มีข้อสอบที่คุณมีสิทธิ์เข้าสอบ', '📭'));
    return;
  }

  const upcoming = exams.filter((e) => !e.attempt_id || e.attempt_status === 'in_progress');
  const done = exams.filter((e) => e.attempt_id && e.attempt_status !== 'in_progress');

  mount(root,
    upcoming.length ? el('div', {},
      el('h3', { text: '📝 ข้อสอบที่ต้องเข้าสอบ' }),
      el('div', { class: 'grid cols-2' }, upcoming.map((e) => examCard(e)))
    ) : null,
    done.length ? el('div', { style: { marginTop: '1.4rem' } },
      el('h3', { text: '✅ ข้อสอบที่สอบแล้ว' }),
      el('div', { class: 'grid cols-2' }, done.map((e) => examCard(e)))
    ) : null
  );
}

function examCard(e) {
  const win = e.window || {};
  const canEnter = e.eligible && win.is_open &&
    (!e.attempt_status || e.attempt_status === 'in_progress') && !e.late_closed;

  let statusNode;
  if (!e.eligible) {
    statusNode = alertBox(`คุณไม่มีสิทธิ์สอบวิชานี้${e.ineligible_reason ? ` — ${e.ineligible_reason}` : ''}`, 'danger');
  } else if (e.attempt_status && e.attempt_status !== 'in_progress') {
    statusNode = e.results_visible
      ? alertBox(`สอบเสร็จแล้ว ได้ ${num(e.raw_score, 1)}/${num(e.total_score, 0)} คะแนน` +
          `${e.grade ? ` (ระดับผลการเรียน ${e.grade})` : ''}`, e.passed ? 'success' : 'warning')
      : alertBox(`ส่งข้อสอบแล้ว · ${e.result_policy_label}`, 'info');
  } else if (win.before_start) {
    statusNode = alertBox(`ยังไม่ถึงเวลาสอบ — เปิดสอบในอีก ${humanDuration(win.seconds_to_start)}`, 'warning');
  } else if (win.after_end) {
    statusNode = alertBox('หมดเวลาสอบแล้ว', 'danger');
  } else if (e.late_closed && !e.attempt_id) {
    statusNode = alertBox(`เลยเวลาเข้าสอบที่อนุญาต (${e.late_join_minutes} นาทีหลังเริ่มสอบ)`, 'danger');
  } else if (e.attempt_status === 'in_progress') {
    statusNode = alertBox('คุณกำลังทำข้อสอบนี้อยู่ กดปุ่มด้านล่างเพื่อทำต่อ', 'warning');
  } else {
    statusNode = alertBox(`เปิดให้สอบแล้ว เหลือเวลาอีก ${humanDuration(win.seconds_to_end)}`, 'success');
  }

  return el('div', { class: 'card' },
    el('div', { class: 'card-head' },
      el('div', {},
        el('h3', { text: e.title }),
        el('div', { class: 'text-xs text-muted', text: `${e.subject_code} ${e.subject_name}` })),
      el('div', { class: 'spacer' }),
      e.eligible ? badge('มีสิทธิ์สอบ', 'green') : badge('ตัดสิทธิ์', 'red')),
    el('div', { class: 'card-body' },
      el('div', { class: 'grid cols-2', style: { gap: '.5rem', marginBottom: '.8rem' } },
        info('จำนวนข้อ', `${e.questions_per_set} ข้อ`),
        info('เวลาสอบ', `${e.duration_minutes} นาที` + (e.extra_minutes ? ` (+${e.extra_minutes})` : '')),
        info('เริ่มสอบ', e.start_time ? thaiDateTime(e.start_time) : '-'),
        info('สิ้นสุด', e.end_time ? thaiDateTime(e.end_time) : '-'),
        e.room_name ? info('ห้องสอบ', `${e.room_name}${e.seat_no ? ` ที่นั่ง ${e.seat_no}` : ''}`) : null,
        info('คะแนนเต็ม', `${num(e.total_score, 0)} คะแนน`)
      ),
      statusNode,
      canEnter
        ? el('button', { class: 'btn block lg', onClick: () => navigate(`/exam/${e.id}`) },
            e.attempt_status === 'in_progress' ? '▶ ทำข้อสอบต่อ' : '🚀 เข้าห้องสอบ')
        : (e.attempt_id && e.attempt_status !== 'in_progress'
            ? el('button', { class: 'btn secondary block',
                onClick: () => navigate(`/results/${e.attempt_id}`) }, 'ดูผลการสอบ')
            : null)
    )
  );
}

function info(label, value) {
  return el('div', {},
    el('div', { class: 'text-xs text-muted', text: label }),
    el('div', { style: { fontWeight: '600' }, text: value }));
}
