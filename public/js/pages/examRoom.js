/**
 * หน้าทำข้อสอบของนักเรียน — ทำงานเต็มหน้าจอพร้อมระบบป้องกันการทุจริต
 */
import { api, deviceId } from '../api.js';
import {
  el, mount, loading, toast, modal, confirmDialog, formatDuration, num, alertBox, badge,
} from '../ui.js';
import { state, navigate, socket, connectionBadge } from '../app.js';
import * as offline from '../offline.js';
import { AntiCheat, createWatermark } from '../antiCheat.js';

export async function render(root, { examId }) {
  document.title = 'กำลังเข้าสอบ — CWK Smart Exam';
  mount(root, loading('กำลังเตรียมข้อสอบ...'));

  // กำลังสอบค้างอยู่และอุปกรณ์ออฟไลน์ — กลับเข้าทำต่อจากชุดข้อสอบที่เก็บไว้ในเครื่อง
  const cachedAttemptId = Number(localStorage.getItem(`cwk_attempt_${examId}`)) || null;
  if (!offline.isOnline() && cachedAttemptId) {
    const paper = await offline.loadPaper(cachedAttemptId).catch(() => null);
    if (paper) {
      toast('ทำข้อสอบต่อแบบออฟไลน์ คำตอบจะถูกส่งเมื่อกลับมาเชื่อมต่อได้', 'warning', '📡 โหมดออฟไลน์');
      // คืนค่าคำตอบที่บันทึกไว้กลับเข้าชุดข้อสอบ
      const saved = new Map((paper.answers || []).map((a) => [a.question_id, a]));
      for (const q of paper.questions) {
        const hit = saved.get(q.question_id);
        if (hit) {
          q.answer = {
            choice_id: typeof hit.value === 'number' ? hit.value : null,
            answer_text: typeof hit.value === 'string' ? hit.value : null,
            marked: !!hit.marked,
          };
        }
      }
      return runExam(root, paper);
    }
  }

  let info;
  try {
    info = await api.get(`/exams/${examId}`);
  } catch (err) {
    if (err.status === 0) {
      mount(root, errorScreen(
        'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่ ' +
        '(หากเคยเริ่มทำข้อสอบไว้แล้ว ระบบจะพาเข้าทำต่อให้อัตโนมัติ)'
      ));
      return null;
    }
    mount(root, errorScreen(err.message));
    return null;
  }

  // หน้าชี้แจงก่อนเข้าสอบ
  return briefingScreen(root, info, examId);
}

function errorScreen(message, onBack = () => navigate('/my-exams')) {
  return el('div', { class: 'login-page' },
    el('div', { class: 'login-card' },
      el('div', { class: 'login-logo', style: { background: 'var(--danger)' }, text: '⛔' }),
      el('h2', { class: 'text-c', text: 'เข้าสอบไม่ได้' }),
      el('p', { class: 'text-c', text: message }),
      el('button', { class: 'btn block', onClick: onBack }, 'กลับไปหน้าตารางสอบ')
    ));
}

/* --------------------------- หน้าชี้แจงก่อนสอบ --------------------------- */

function briefingScreen(root, info, examId) {
  const { exam, candidate, window: win } = info;

  const rules = [
    exam.require_fullscreen && 'ข้อสอบจะเปิดในโหมดเต็มหน้าจอ ห้ามออกจากโหมดเต็มหน้าจอระหว่างสอบ',
    'ห้ามสลับไปแท็บหรือหน้าต่างอื่น ระบบจะบันทึกทุกครั้งที่สลับหน้าจอ',
    'ห้ามค้นหาข้อมูล คัดลอก วางข้อความ หรือเปิดโปรแกรมอื่นระหว่างสอบ',
    'ห้ามเปิดข้อสอบพร้อมกันหลายอุปกรณ์หรือหลายหน้าต่าง',
    'ระบบบันทึกคำตอบอัตโนมัติทุกครั้งที่เลือก หากหลุดออกไปสามารถกลับเข้ามาทำต่อได้ แต่เวลาจะเดินต่อเนื่อง',
    'เมื่อหมดเวลา ระบบจะส่งข้อสอบให้อัตโนมัติ',
    'หากพบพฤติกรรมเสี่ยงเกินเกณฑ์ที่กำหนด ข้อสอบอาจถูกล็อกหรือถูกยุติการสอบ',
  ].filter(Boolean);

  const startBtn = el('button', { class: 'btn lg block' }, '🚀 เริ่มทำข้อสอบ');

  const canStart = candidate.eligible && win.is_open;
  if (!canStart) startBtn.disabled = true;

  startBtn.addEventListener('click', async () => {
    startBtn.disabled = true;
    startBtn.textContent = 'กำลังเข้าสู่ห้องสอบ...';
    try {
      // ขอโหมดเต็มหน้าจอก่อน (ต้องเกิดจากการกดปุ่มของผู้ใช้)
      if (exam.require_fullscreen) {
        const target = document.documentElement;
        try {
          if (target.requestFullscreen) await target.requestFullscreen({ navigationUI: 'hide' });
          else if (target.webkitRequestFullscreen) await target.webkitRequestFullscreen();
        } catch { /* บางเบราว์เซอร์อาจไม่อนุญาต */ }
      }
      const session = await api.post('/attempts/start', { exam_id: examId, device_id: deviceId() });
      cleanup = await runExam(root, session);
    } catch (err) {
      mount(root, errorScreen(err.message));
    }
  });

  let cleanup = null;

  mount(root, el('div', { class: 'login-page', style: { alignItems: 'flex-start', paddingTop: '3vh' } },
    el('div', { class: 'login-card', style: { maxWidth: '620px' } },
      el('h2', { class: 'text-c', text: exam.title }),
      el('p', { class: 'sub text-c', text: `${exam.subject_code} ${exam.subject_name}` }),

      el('div', { class: 'grid cols-2', style: { gap: '.6rem', marginBottom: '1rem' } },
        infoBox('จำนวนข้อสอบ', `${exam.questions_per_set} ข้อ`),
        infoBox('เวลาทำข้อสอบ', `${exam.duration_minutes} นาที` +
          (candidate.extra_minutes ? ` (+${candidate.extra_minutes} นาทีพิเศษ)` : '')),
        infoBox('คะแนนเต็ม', `${num(exam.total_score, 0)} คะแนน`),
        infoBox('เกณฑ์ผ่าน', `${num(exam.passing_score, 0)} คะแนน`)
      ),

      exam.description ? alertBox(exam.description, 'info') : null,

      !candidate.eligible
        ? alertBox(`คุณถูกตัดสิทธิ์สอบในรายวิชานี้${candidate.ineligible_reason ? ` (${candidate.ineligible_reason})` : ''}`, 'danger')
        : win.before_start
          ? alertBox(`ยังไม่ถึงเวลาสอบ จะเปิดให้สอบในอีก ${Math.ceil((win.seconds_to_start || 0) / 60)} นาที`, 'warning')
          : win.after_end
            ? alertBox('หมดเวลาสอบแล้ว', 'danger')
            : null,

      el('div', { class: 'card', style: { marginTop: '1rem' } },
        el('div', { class: 'card-head' }, el('h3', { text: '📋 ระเบียบการสอบ' })),
        el('div', { class: 'card-body' },
          el('ul', { style: { paddingLeft: '1.1rem', margin: 0, fontSize: '.88rem', lineHeight: '1.9' } },
            rules.map((r) => el('li', { text: r }))))),

      startBtn,
      el('button', { class: 'btn secondary block', style: { marginTop: '.5rem' },
        onClick: () => navigate('/my-exams') }, 'ย้อนกลับ')
    )
  ));

  return () => { cleanup?.(); };
}

function infoBox(label, value) {
  return el('div', { class: 'stat-box text-c' },
    el('div', { class: 'k', text: label }),
    el('div', { class: 'v', style: { fontSize: '1rem' }, text: value }));
}

/* ------------------------------ ห้องสอบจริง ------------------------------ */

async function runExam(root, session) {
  const { attempt, exam, questions } = session;
  const security = exam.security;

  let current = 0;
  let remaining = attempt.seconds_remaining ?? 0;
  // ข้อสอบที่กู้คืนจากเครื่อง ต้องหักเวลาที่ผ่านไปตั้งแต่บันทึกครั้งล่าสุด
  if (session.saved_at) {
    const elapsed = Math.floor((Date.now() - new Date(session.saved_at).getTime()) / 1000);
    remaining = Math.max(0, remaining - Math.max(0, elapsed));
  }
  let finished = false;
  let locked = attempt.locked;
  const answers = new Map();
  const marked = new Set();
  let riskScore = attempt.risk_score || 0;
  let questionStartAt = Date.now();

  for (const q of questions) {
    if (q.answer) {
      answers.set(q.question_id, q.answer.choice_id ?? q.answer.answer_text ?? null);
      if (q.answer.marked) marked.add(q.question_id);
    }
  }

  /* ----------------------------- ส่วนประกอบ ----------------------------- */

  const timerNode = el('div', { class: 'exam-timer' }, '⏱', el('span', { text: formatDuration(remaining) }));
  const riskNode = el('span', { class: 'badge', title: 'คะแนนพฤติกรรมเสี่ยงสะสม' });
  const questionHost = el('div', { class: 'exam-main' });
  const navHost = el('div', { class: 'q-nav-grid' });
  const progressNode = el('div', { class: 'text-sm text-muted' });

  const shell = el('div', { class: 'exam-shell' },
    el('div', { class: 'exam-header' },
      el('div', {},
        el('div', { class: 'exam-title', text: exam.title }),
        el('div', { class: 'text-xs text-muted',
          text: `${exam.subject_name} · ชุด ${attempt.set_code || '-'} · ${state.user.full_name}` })),
      el('div', { class: 'spacer', style: { flex: 1 } }),
      connectionBadge({ compact: false }),
      riskNode,
      exam.allow_calculator
        ? el('button', { class: 'btn secondary sm', onClick: openCalculator }, '🧮 เครื่องคิดเลข')
        : null,
      timerNode,
      el('button', { class: 'btn success', onClick: () => submitExam(false) }, '✓ ส่งข้อสอบ')
    ),
    el('div', { class: 'exam-body' },
      questionHost,
      el('div', { class: 'exam-side' },
        el('h4', { text: 'รายการข้อสอบ' }),
        progressNode,
        navHost,
        el('div', { class: 'text-xs text-muted', style: { marginTop: '.8rem', lineHeight: '1.8' } },
          el('div', {}, '🟩 = ตอบแล้ว'),
          el('div', {}, '🟡 จุดมุม = ทำเครื่องหมายไว้ทบทวน'),
          el('div', {}, '⬜ = ยังไม่ได้ตอบ')),
        el('button', { class: 'btn success block', style: { marginTop: '.8rem' },
          onClick: () => submitExam(false) }, '✓ ส่งข้อสอบ')
      )
    )
  );

  mount(root, shell);
  if (security.watermark) {
    root.append(createWatermark(`${state.user.full_name} · ${state.user.student_code || state.user.username}`));
  }

  /* --------------------------- ระบบป้องกันทุจริต --------------------------- */

  const guard = new AntiCheat({
    attemptId: attempt.id,
    security,
    report: async (item) => {
      // แนบเวลาที่เกิดเหตุจริง เพื่อให้ไทม์ไลน์ของผู้คุมสอบถูกต้องแม้ส่งย้อนหลัง
      const payload = { ...item, occurred_at: new Date().toISOString() };
      if (!offline.isOnline()) {
        await offline.enqueue({
          method: 'POST',
          path: `/attempts/${attempt.id}/violation`,
          body: payload,
          kind: 'violation',
        });
        return { ignored: false, queued: true, warning: null, action: 'none', risk_score: riskScore };
      }
      try {
        return await api.post(`/attempts/${attempt.id}/violation`, payload);
      } catch (err) {
        if (err.status === 0) {
          await offline.enqueue({
            method: 'POST',
            path: `/attempts/${attempt.id}/violation`,
            body: payload,
            kind: 'violation',
          });
          return { ignored: false, queued: true, warning: null, action: 'none', risk_score: riskScore };
        }
        throw err;
      }
    },
    onViolation: (result) => {
      riskScore = result.risk_score;
      updateRisk();
      if (result.action === 'lock') {
        locked = true;
        showLock(result.warning || 'ข้อสอบถูกล็อก');
      } else if (result.action === 'submit') {
        finished = true;
        guard.stop();
        showFinished('ระบบยุติการสอบและส่งข้อสอบอัตโนมัติ', result.warning);
      }
    },
    onWarn: (message) => showBanner(message),
  });
  guard.onSnapshot = (image) =>
    api.post(`/attempts/${attempt.id}/snapshot`, { image }).catch(() => {});
  guard.start();

  /* ------------------------------ เวลาจริง ------------------------------ */

  const sock = socket();
  const socketHandlers = [];
  if (sock) {
    sock.emit('attempt:join', attempt.id, () => {});
    const onCommand = (payload) => handleProctorCommand(payload);
    const onLocked = (payload) => { locked = true; showLock(payload.reason); };
    sock.on('proctor:command', onCommand);
    sock.on('attempt:locked', onLocked);
    socketHandlers.push(['proctor:command', onCommand], ['attempt:locked', onLocked]);
  }

  const handledCommands = new Set();

  function handleProctorCommand(payload) {
    // คำสั่งเดียวกันอาจมาถึงทั้งทาง socket และทางการตรวจสอบสถานะเป็นระยะ จึงต้องกันซ้ำ
    if (payload.id !== undefined && payload.id !== null) {
      if (handledCommands.has(payload.id)) return;
      handledCommands.add(payload.id);
    }
    switch (payload.action) {
      case 'lock':
        locked = true;
        showLock(payload.message || 'ผู้คุมสอบระงับการทำข้อสอบชั่วคราว');
        break;
      case 'unlock':
        locked = false;
        hideLock();
        toast('ผู้คุมสอบปลดล็อกข้อสอบแล้ว ทำข้อสอบต่อได้', 'success');
        break;
      case 'terminate':
        finished = true;
        guard.stop();
        showFinished('ผู้คุมสอบยุติการสอบของคุณ', payload.message);
        break;
      case 'extend_time':
        remaining += (payload.minutes || 0) * 60;
        toast(`ผู้คุมสอบเพิ่มเวลาให้ ${payload.minutes} นาที`, 'success');
        break;
      default:
        modal({
          title: `📢 ข้อความจากผู้คุมสอบ${payload.from ? ` (${payload.from})` : ''}`,
          body: el('div', { class: `alert ${payload.action === 'warn' ? 'warning' : 'info'}` },
            el('span', { class: 'ico', text: payload.action === 'warn' ? '⚠️' : 'ℹ️' }),
            el('div', { text: payload.message || '' })),
        });
    }
  }

  /* ------------------------------ ตัวจับเวลา ------------------------------ */

  const tick = setInterval(() => {
    if (finished) return;
    remaining = Math.max(0, remaining - 1);
    timerNode.querySelector('span').textContent = formatDuration(remaining);
    timerNode.classList.toggle('warning', remaining <= 300 && remaining > 60);
    timerNode.classList.toggle('danger', remaining <= 60);
    if (remaining === 300) toast('เหลือเวลาอีก 5 นาที', 'warning');
    if (remaining === 60) toast('เหลือเวลาอีก 1 นาที', 'error');
    if (remaining <= 0) submitExam(true);
  }, 1000);

  const heartbeat = setInterval(async () => {
    if (finished) return;
    try {
      const res = await api.post(`/attempts/${attempt.id}/heartbeat`, { device_id: deviceId() });
      if (res.finished) {
        finished = true;
        guard.stop();
        showFinished(res.auto_submitted ? 'หมดเวลาสอบ ระบบส่งข้อสอบอัตโนมัติแล้ว' : 'การสอบสิ้นสุดแล้ว');
        return;
      }
      if (typeof res.seconds_remaining === 'number') {
        // ให้เวลาตรงกับเซิร์ฟเวอร์เสมอ (กันการแก้เวลาที่เครื่องผู้สอบ)
        if (Math.abs(res.seconds_remaining - remaining) > 3) remaining = res.seconds_remaining;
      }
      riskScore = res.risk_score ?? riskScore;
      updateRisk();
      if (res.locked && !locked) { locked = true; showLock(res.lock_reason); }
      if (!res.locked && locked) { locked = false; hideLock(); }
      (res.messages || []).forEach(handleProctorCommand);
    } catch { /* เน็ตหลุดชั่วคราว */ }
  }, 15000);

  /* ------------------------------ การแสดงผล ------------------------------ */

  function updateRisk() {
    const level = riskScore >= 15 ? 'red' : riskScore >= 5 ? 'yellow' : 'green';
    riskNode.className = `badge ${level}`;
    riskNode.textContent = riskScore > 0 ? `พฤติกรรมเสี่ยง ${riskScore}` : 'สถานะปกติ';
  }
  updateRisk();

  function renderNav() {
    mount(navHost, questions.map((q, i) => {
      const answered = answers.get(q.question_id) !== undefined && answers.get(q.question_id) !== null;
      return el('button', {
        class: `q-nav ${answered ? 'answered' : ''} ${marked.has(q.question_id) ? 'marked' : ''} ${i === current ? 'current' : ''}`,
        onClick: () => { if (exam.allow_backward || i > current) goTo(i); },
        title: `ข้อ ${q.order_no}`,
      }, String(q.order_no));
    }));
    const answeredCount = questions.filter((q) => {
      const v = answers.get(q.question_id);
      return v !== undefined && v !== null && v !== '';
    }).length;
    progressNode.textContent = `ตอบแล้ว ${answeredCount} / ${questions.length} ข้อ`;
  }

  function renderQuestion() {
    const q = questions[current];
    questionStartAt = Date.now();
    const selected = answers.get(q.question_id);

    const card = el('div', { class: 'question-card' },
      el('div', { class: 'flex between wrap' },
        el('span', { class: 'question-no', text: `ข้อ ${q.order_no} / ${questions.length}` }),
        el('div', { class: 'flex' },
          el('span', { class: 'text-sm text-muted', text: `${num(q.score, 0)} คะแนน` }),
          el('button', {
            class: `btn sm ${marked.has(q.question_id) ? 'warning' : 'secondary'}`,
            onClick: () => {
              if (marked.has(q.question_id)) marked.delete(q.question_id);
              else marked.add(q.question_id);
              saveAnswer(q, answers.get(q.question_id));
              renderQuestion();
              renderNav();
            },
          }, marked.has(q.question_id) ? '🔖 ยกเลิกทำเครื่องหมาย' : '🔖 ทำเครื่องหมายทบทวน'))),

      el('div', { class: 'question-text', text: q.question_text }),
      q.image_url ? el('img', { class: 'question-image', src: q.image_url, alt: 'ภาพประกอบข้อสอบ' }) : null,

      q.question_type === 'short_answer'
        ? (() => {
            const input = el('input', { type: 'text', placeholder: 'พิมพ์คำตอบของคุณ' });
            input.value = typeof selected === 'string' ? selected : '';
            let timer;
            input.addEventListener('input', () => {
              clearTimeout(timer);
              timer = setTimeout(() => {
                answers.set(q.question_id, input.value);
                saveAnswer(q, input.value);
                renderNav();
              }, 600);
            });
            return input;
          })()
        : el('div', { class: 'choice-list' }, q.choices.map((c) => el('label', {
            class: `choice ${selected === c.id ? 'selected' : ''}`,
            onClick: () => {
              answers.set(q.question_id, c.id);
              saveAnswer(q, c.id);
              renderQuestion();
              renderNav();
            },
          },
            el('span', { class: 'choice-label', text: c.label }),
            el('span', { text: c.choice_text })
          ))),

      el('div', { class: 'flex between', style: { marginTop: '1.2rem' } },
        el('button', {
          class: 'btn secondary', disabled: current === 0 || !exam.allow_backward,
          onClick: () => goTo(current - 1),
        }, '← ข้อก่อนหน้า'),
        el('div', { class: 'flex' },
          selected !== undefined && selected !== null
            ? el('button', { class: 'btn secondary sm', onClick: () => {
                answers.delete(q.question_id);
                saveAnswer(q, null);
                renderQuestion();
                renderNav();
              } }, 'ล้างคำตอบ')
            : null,
          current < questions.length - 1
            ? el('button', { class: 'btn', onClick: () => goTo(current + 1) }, 'ข้อถัดไป →')
            : el('button', { class: 'btn success', onClick: () => submitExam(false) }, '✓ ส่งข้อสอบ'))
      )
    );

    mount(questionHost, card);
    questionHost.scrollTop = 0;
  }

  function goTo(index) {
    if (index < 0 || index >= questions.length) return;
    if (locked) { toast('ข้อสอบถูกล็อกอยู่ กรุณาแจ้งผู้คุมสอบ', 'warning'); return; }
    current = index;
    renderQuestion();
    renderNav();
  }

  /** เก็บคำตอบไว้ในเครื่องเพื่อส่งเมื่อกลับมาออนไลน์ */
  async function queueAnswer(body, questionId) {
    const stored = await offline.enqueue({
      method: 'POST',
      path: `/attempts/${attempt.id}/answer`,
      body,
      dedupe: `answer:${attempt.id}:${questionId}`,
      kind: 'answer',
    });
    if (!stored) toast('อุปกรณ์นี้เก็บข้อมูลออฟไลน์ไม่ได้ กรุณาอย่าปิดหน้าข้อสอบ', 'error');
    // เก็บสำเนาข้อสอบและคำตอบล่าสุดไว้ เผื่อหน้าเว็บถูกรีเฟรชขณะออฟไลน์
    persistPaper();
  }

  async function saveAnswer(q, value) {
    if (finished) return;
    const timeSpent = Math.round((Date.now() - questionStartAt) / 1000);
    const body = {
      question_id: q.question_id,
      choice_id: typeof value === 'number' ? value : null,
      answer_text: typeof value === 'string' ? value : null,
      marked: marked.has(q.question_id),
      time_spent_sec: Math.min(timeSpent, 3600),
    };

    // ออฟไลน์อยู่แล้ว — เก็บไว้ในเครื่องทันที ไม่ต้องรอให้คำขอหมดเวลา
    if (!offline.isOnline()) {
      await queueAnswer(body, q.question_id);
      return;
    }

    try {
      await api.post(`/attempts/${attempt.id}/answer`, body);
      persistPaper();
    } catch (err) {
      if (err.status === 0) {
        // เน็ตหลุดระหว่างส่ง — เก็บไว้ในเครื่องแทน
        await queueAnswer(body, q.question_id);
      } else if (err.status === 410) {
        finished = true;
        guard.stop();
        showFinished('หมดเวลาสอบ ระบบส่งข้อสอบอัตโนมัติแล้ว');
      } else if (err.status === 423) {
        locked = true;
        showLock('ข้อสอบถูกล็อก กรุณาแจ้งผู้คุมสอบ');
      } else {
        toast('บันทึกคำตอบไม่สำเร็จ ระบบจะลองใหม่อัตโนมัติ', 'warning');
      }
    }
  }

  /** เก็บชุดข้อสอบและคำตอบปัจจุบันไว้ในเครื่อง */
  function persistPaper() {
    const answersSnapshot = [...answers.entries()].map(([questionId, value]) => ({
      question_id: questionId, value, marked: marked.has(questionId),
    }));
    offline.savePaper(attempt.id, {
      attempt: { ...attempt, seconds_remaining: remaining },
      exam,
      questions,
      answers: answersSnapshot,
      saved_at: new Date().toISOString(),
    }).catch(() => {});
  }

  /* ------------------------------ ส่งข้อสอบ ------------------------------ */

  async function submitExam(auto) {
    if (finished) return;
    const unanswered = questions.filter((q) => {
      const v = answers.get(q.question_id);
      return v === undefined || v === null || v === '';
    });

    if (!auto) {
      const message = unanswered.length
        ? `คุณยังไม่ได้ตอบ ${unanswered.length} ข้อ (ข้อ ${unanswered.slice(0, 12).map((q) => q.order_no).join(', ')}${unanswered.length > 12 ? '...' : ''})\n\nยืนยันส่งข้อสอบหรือไม่ เมื่อส่งแล้วจะแก้ไขไม่ได้`
        : 'คุณตอบครบทุกข้อแล้ว ยืนยันส่งข้อสอบหรือไม่ เมื่อส่งแล้วจะแก้ไขไม่ได้';
      if (!await confirmDialog(message, { title: 'ยืนยันการส่งข้อสอบ', confirmText: 'ส่งข้อสอบ' })) return;
    }

    finished = true;
    guard.stop();

    // ออฟไลน์อยู่ — เก็บคำสั่งส่งข้อสอบไว้ แล้วระบบจะส่งให้เองเมื่อกลับมาออนไลน์
    if (!offline.isOnline()) {
      await offline.enqueue({
        method: 'POST',
        path: `/attempts/${attempt.id}/submit`,
        body: { force: true },
        dedupe: `submit:${attempt.id}`,
        kind: 'other',
      });
      showFinished(
        'บันทึกการส่งข้อสอบไว้แล้ว',
        'ขณะนี้อุปกรณ์ออฟไลน์อยู่ ระบบจะส่งข้อสอบให้อัตโนมัติทันทีที่กลับมาเชื่อมต่อได้ ' +
        'กรุณาอย่าปิดแอปและแจ้งผู้คุมสอบเพื่อรับทราบ'
      );
      return;
    }

    try {
      const res = await api.post(`/attempts/${attempt.id}/submit`, { force: true });
      await offline.clearPaper(attempt.id);
      localStorage.removeItem(`cwk_attempt_${exam.id}`);
      showFinished(auto ? 'หมดเวลาสอบ ระบบส่งข้อสอบให้อัตโนมัติ' : 'ส่งข้อสอบเรียบร้อยแล้ว', null, res);
    } catch (err) {
      if (err.status === 0) {
        await offline.enqueue({
          method: 'POST', path: `/attempts/${attempt.id}/submit`,
          body: { force: true }, dedupe: `submit:${attempt.id}`, kind: 'other',
        });
        showFinished('บันทึกการส่งข้อสอบไว้แล้ว',
          'เน็ตหลุดระหว่างส่ง ระบบจะส่งให้อัตโนมัติเมื่อกลับมาออนไลน์');
        return;
      }
      showFinished('ส่งข้อสอบแล้ว', err.message);
    }
  }

  /* ------------------------------ หน้าจอซ้อน ------------------------------ */

  let lockNode = null;
  function showLock(reason) {
    if (lockNode) return;
    lockNode = el('div', { class: 'exam-lock' },
      el('div', {},
        el('div', { class: 'ico', text: '🔒' }),
        el('h2', { text: 'ข้อสอบถูกล็อกชั่วคราว' }),
        el('p', { text: reason || 'กรุณายกมือแจ้งผู้คุมสอบเพื่อปลดล็อก' }),
        el('p', { class: 'text-sm', text: 'เวลาสอบยังคงเดินต่อ ระบบจะปลดล็อกอัตโนมัติเมื่อผู้คุมสอบอนุมัติ' })
      ));
    document.body.append(lockNode);
  }
  function hideLock() { lockNode?.remove(); lockNode = null; }

  let bannerTimer = null;
  function showBanner(message) {
    document.querySelector('.violation-banner')?.remove();
    const banner = el('div', { class: 'violation-banner', text: `⚠️ ${message}` });
    document.body.append(banner);
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => banner.remove(), 6000);
  }

  function showFinished(title, detail, result) {
    clearInterval(tick);
    clearInterval(heartbeat);
    hideLock();
    document.querySelector('.watermark')?.remove();

    const scoreBox = result && result.results_visible && result.raw_score !== undefined
      ? el('div', {},
          el('div', { class: 'stat-box text-c', style: { marginBottom: '.8rem' } },
            el('div', { class: 'k', text: 'คะแนนที่ได้' }),
            el('div', { class: 'v', style: { fontSize: '2rem' },
              text: `${num(result.raw_score, 1)} / ${num(result.max_score, 0)}` }),
            el('div', { class: 'sub', text: `${num(result.percent, 1)}% · ระดับผลการเรียน ${result.grade || '-'}` })),
          el('div', { class: 'grid cols-3', style: { gap: '.5rem' } },
            el('div', { class: 'stat-box text-c' }, el('div', { class: 'k', text: 'ตอบถูก' }),
              el('div', { class: 'v', style: { color: 'var(--success)' }, text: String(result.correct ?? '-') })),
            el('div', { class: 'stat-box text-c' }, el('div', { class: 'k', text: 'ตอบผิด' }),
              el('div', { class: 'v', style: { color: 'var(--danger)' }, text: String(result.wrong ?? '-') })),
            el('div', { class: 'stat-box text-c' }, el('div', { class: 'k', text: 'ไม่ได้ตอบ' }),
              el('div', { class: 'v', text: String(result.blank ?? '-') }))))
      : alertBox(result?.result_policy_label || 'ผลสอบจะประกาศตามที่ครูผู้สอนกำหนด', 'info');

    mount(root, el('div', { class: 'login-page' },
      el('div', { class: 'login-card', style: { maxWidth: '520px' } },
        el('div', { class: 'login-logo', style: { background: 'var(--success)' }, text: '✓' }),
        el('h2', { class: 'text-c', text: title }),
        detail ? el('p', { class: 'text-c text-muted', text: detail }) : null,
        scoreBox,
        el('button', { class: 'btn block', style: { marginTop: '1rem' },
          onClick: () => { navigate('/results'); location.reload(); } }, 'ดูผลการสอบ'),
        el('button', { class: 'btn secondary block', style: { marginTop: '.5rem' },
          onClick: () => { navigate('/my-exams'); location.reload(); } }, 'กลับหน้าตารางสอบ')
      )));
  }

  function openCalculator() {
    const display = el('input', { type: 'text', readonly: true, style: { textAlign: 'right',
      fontSize: '1.3rem', fontFamily: 'monospace' } });
    display.value = '0';
    let expression = '';
    const press = (key) => {
      if (key === 'C') { expression = ''; display.value = '0'; return; }
      if (key === '←') { expression = expression.slice(0, -1); display.value = expression || '0'; return; }
      if (key === '=') {
        try {
          if (!/^[0-9+\-*/.() ]+$/.test(expression)) throw new Error('invalid');
          // eslint-disable-next-line no-new-func
          const value = Function(`"use strict";return (${expression})`)();
          display.value = String(Number(value.toFixed(8)));
          expression = String(value);
        } catch { display.value = 'ผิดพลาด'; expression = ''; }
        return;
      }
      expression += key;
      display.value = expression;
    };
    const keys = ['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-',
                  '0', '.', '(', ')', 'C', '←', '+', '='];
    modal({
      title: '🧮 เครื่องคิดเลข',
      body: el('div', {}, display,
        el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: '.35rem',
          marginTop: '.6rem' } },
          keys.map((k) => el('button', { class: `btn ${'=C←'.includes(k) ? '' : 'secondary'}`,
            type: 'button', onClick: () => press(k) }, k)))),
    });
  }

  /* ------------------------------ เริ่มทำงาน ------------------------------ */

  renderQuestion();
  renderNav();
  persistPaper();
  localStorage.setItem(`cwk_attempt_${exam.id}`, String(attempt.id));

  // แจ้งเตือนชัดเจนเมื่อขาดการเชื่อมต่อระหว่างสอบ
  let offlineBanner = null;
  const unsubscribeConnection = offline.subscribe((conn) => {
    if (finished) return;
    if (!conn.online && !offlineBanner) {
      offlineBanner = el('div', { class: 'offline-banner' },
        '📡 ขณะนี้ออฟไลน์ — คำตอบของคุณถูกบันทึกไว้ในเครื่องแล้ว และจะส่งให้อัตโนมัติเมื่อกลับมาเชื่อมต่อได้ ทำข้อสอบต่อได้ตามปกติ');
      shell.insertBefore(offlineBanner, shell.firstChild);
      // เลื่อนแถบเตือนพฤติกรรมเสี่ยงลงมา เพื่อไม่ให้บังแถบแจ้งสถานะออฟไลน์
      document.body.classList.add('has-offline-banner');
    } else if (conn.online && offlineBanner) {
      offlineBanner.remove();
      offlineBanner = null;
      document.body.classList.remove('has-offline-banner');
    }
  });

  if (locked) showLock(attempt.lock_reason);
  toast('เริ่มทำข้อสอบได้ ระบบบันทึกคำตอบอัตโนมัติ', 'success');

  // คืนค่าฟังก์ชันล้างการทำงานเมื่อออกจากหน้า
  return () => {
    clearInterval(tick);
    clearInterval(heartbeat);
    unsubscribeConnection?.();
    offlineBanner?.remove();
    document.body.classList.remove('has-offline-banner');
    guard.stop();
    hideLock();
    document.querySelector('.watermark')?.remove();
    document.querySelector('.violation-banner')?.remove();
    for (const [event, handler] of socketHandlers) sock?.off(event, handler);
  };
}
