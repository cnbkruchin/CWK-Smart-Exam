import { api } from '../api.js';
import {
  el, mount, loading, table, badge, empty, thaiDateTime, num, humanDuration, alertBox,
} from '../ui.js';
import { setPageTitle, navigate } from '../app.js';

export async function render(root, params = {}) {
  if (params.attemptId) return renderDetail(root, params.attemptId);

  setPageTitle('ผลการสอบ');
  mount(root, loading());
  const { attempts } = await api.get('/attempts');

  if (!attempts.length) {
    mount(root, empty('ยังไม่มีผลการสอบ', '🎯'));
    return;
  }

  const released = attempts.filter((a) => a.results_visible && a.percent !== null);
  const average = released.length
    ? released.reduce((s, a) => s + a.percent, 0) / released.length : null;

  mount(root,
    el('div', { class: 'grid cols-4' },
      stat('📝', String(attempts.length), 'จำนวนครั้งที่สอบ'),
      stat('📊', average !== null ? `${num(average, 1)}%` : '-', 'คะแนนเฉลี่ย'),
      stat('✅', String(released.filter((a) => a.passed).length), 'ผ่านเกณฑ์'),
      stat('⏳', String(attempts.filter((a) => !a.results_visible).length), 'รอประกาศผล')
    ),
    el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h3', { text: 'ประวัติการสอบทั้งหมด' })),
      el('div', { class: 'card-body tight' },
        table([
          { key: 'title', label: 'ข้อสอบ', render: (a) => el('div', {},
            el('div', { style: { fontWeight: '600' }, text: a.title }),
            el('div', { class: 'text-xs text-muted', text: `${a.subject_code} ${a.subject_name}` })) },
          { key: 'submitted_at', label: 'ส่งเมื่อ', render: (a) => thaiDateTime(a.submitted_at) },
          { key: 'time_spent_sec', label: 'เวลาที่ใช้', render: (a) => humanDuration(a.time_spent_sec) },
          { key: 'score', label: 'คะแนน', align: 'right', render: (a) => a.results_visible
            ? el('b', { text: `${num(a.raw_score, 1)} / ${num(a.total_score, 0)}` })
            : el('span', { class: 'text-xs text-muted', text: 'รอประกาศผล' }) },
          { key: 'percent', label: 'ร้อยละ', align: 'right',
            render: (a) => a.results_visible ? `${num(a.percent, 1)}%` : '-' },
          { key: 'grade', label: 'ผลการเรียน', align: 'center', render: (a) => a.results_visible && a.grade
            ? badge(a.grade, a.passed ? 'green' : 'red') : '-' },
          { key: 'action', label: '', align: 'center', render: (a) =>
            el('button', { class: 'btn sm secondary', onClick: () => navigate(`/results/${a.id}`) }, 'รายละเอียด') },
        ], attempts)
      )
    )
  );
}

function stat(icon, value, label) {
  return el('div', { class: 'stat' },
    el('div', { class: 'stat-icon', text: icon }),
    el('div', {}, el('div', { class: 'value', text: value }), el('div', { class: 'label', text: label })));
}

async function renderDetail(root, attemptId) {
  setPageTitle('รายละเอียดผลการสอบ');
  mount(root, loading());
  const data = await api.get(`/attempts/${attemptId}/result`);

  if (!data.released) {
    mount(root,
      el('button', { class: 'btn secondary sm', onClick: () => navigate('/results') }, '← กลับ'),
      el('div', { class: 'card', style: { marginTop: '1rem' } },
        el('div', { class: 'card-body text-c' },
          el('div', { style: { fontSize: '3rem' }, text: '⏳' }),
          el('h3', { text: 'ยังไม่ประกาศผลสอบ' }),
          el('p', { text: data.message }),
          el('p', { class: 'text-sm text-muted', text: data.result_policy_label }),
          data.publish_at ? el('p', { class: 'text-sm',
            text: `กำหนดประกาศผล: ${thaiDateTime(data.publish_at)}` }) : null)));
    return;
  }

  const { attempt, exam, rank, questions } = data;

  mount(root,
    el('div', { class: 'toolbar' },
      el('button', { class: 'btn secondary sm', onClick: () => navigate('/results') }, '← กลับ'),
      el('h2', { style: { margin: 0 }, text: exam.title }),
      el('div', { class: 'spacer' }),
      el('button', { class: 'btn secondary sm', onClick: () => window.print() }, '🖨️ พิมพ์')),

    el('div', { class: 'card' },
      el('div', { class: 'card-body text-c' },
        el('div', { style: { fontSize: '2.6rem', fontWeight: '700',
          color: attempt.passed ? 'var(--success)' : 'var(--danger)' },
          text: `${num(attempt.raw_score, 1)} / ${num(exam.total_score, 0)}` }),
        el('div', { class: 'text-muted', text: `คิดเป็นร้อยละ ${num(attempt.percent, 1)}` }),
        el('div', { style: { marginTop: '.5rem' } },
          badge(`ระดับผลการเรียน ${attempt.grade}`, attempt.passed ? 'green' : 'red'),
          ' ',
          attempt.passed ? badge('ผ่านเกณฑ์', 'green') : badge('ไม่ผ่านเกณฑ์', 'red'),
          rank ? el('span', {}, ' ', badge(`ลำดับที่ ${rank.position} จาก ${rank.total} คน`, 'purple')) : null)
      )),

    el('div', { class: 'grid cols-4' },
      stat('✅', String(attempt.correct_count ?? '-'), 'ตอบถูก'),
      stat('❌', String(attempt.wrong_count ?? '-'), 'ตอบผิด'),
      stat('⬜', String(attempt.blank_count ?? '-'), 'ไม่ได้ตอบ'),
      stat('⏱', humanDuration(attempt.time_spent_sec), 'เวลาที่ใช้')),

    questions
      ? el('div', { class: 'card' },
          el('div', { class: 'card-head' }, el('h3', { text: '📋 เฉลยและคำตอบของคุณ' })),
          el('div', { class: 'card-body' }, questions.map((q) => questionReview(q))))
      : alertBox('ข้อสอบฉบับนี้ไม่เปิดให้ดูเฉลยคำตอบ', 'info')
  );
}

function questionReview(q) {
  const picked = q.answer?.choice_id;
  const isCorrect = q.answer?.is_correct;
  return el('div', { style: { marginBottom: '1.2rem', paddingBottom: '1rem',
    borderBottom: '1px solid var(--border)' } },
    el('div', { class: 'flex', style: { marginBottom: '.4rem' } },
      el('span', { class: 'question-no', text: `ข้อ ${q.order_no}` }),
      isCorrect === 1 ? badge('ตอบถูก', 'green')
        : picked ? badge('ตอบผิด', 'red') : badge('ไม่ได้ตอบ', '')),
    el('div', { style: { fontWeight: '600', marginBottom: '.5rem', whiteSpace: 'pre-wrap' },
      text: q.question_text }),
    el('div', { style: { display: 'grid', gap: '.25rem' } },
      q.choices.map((c) => el('div', {
        class: `choice ${c.is_correct ? 'correct' : (picked === c.id ? 'incorrect' : '')}`,
        style: { cursor: 'default', padding: '.4rem .7rem' },
      },
        el('span', { class: 'choice-label', text: c.label }),
        el('span', { text: c.choice_text }),
        c.is_correct ? el('span', { style: { marginLeft: 'auto', fontWeight: '600' }, text: '✓ เฉลย' })
          : picked === c.id ? el('span', { style: { marginLeft: 'auto' }, text: '← คำตอบของคุณ' }) : null
      ))),
    q.explanation ? el('div', { class: 'formula', text: `คำอธิบาย: ${q.explanation}` }) : null
  );
}
