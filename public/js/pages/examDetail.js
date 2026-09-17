import { api, download } from '../api.js';
import {
  el, mount, loading, table, badge, toast, modal, field, formValues, confirmDialog,
  promptDialog, thaiDateTime, empty, int, num, EXAM_STATUS, alertBox,
} from '../ui.js';
import { setPageTitle, state, navigate } from '../app.js';
import { openEditor as openExamEditor } from './exams.js';

const LABELS = ['ก', 'ข', 'ค', 'ง', 'จ'];

export async function render(root, { examId }) {
  mount(root, loading());
  let data = await api.get(`/exams/${examId}`);
  setPageTitle(data.exam.title);

  const tabHost = el('div', {});
  const tabs = [
    { key: 'overview', label: '📋 ภาพรวม', render: () => overviewTab(data, reload) },
    { key: 'questions', label: '📝 คลังข้อสอบ', render: () => questionsTab(data, reload) },
    { key: 'sets', label: '📑 ชุดข้อสอบ', render: () => setsTab(data, reload) },
    { key: 'rooms', label: '🏫 ห้องสอบ/ผู้คุมสอบ', render: () => roomsTab(data, reload) },
    { key: 'candidates', label: '👥 ผู้เข้าสอบ/สิทธิ์สอบ', render: () => candidatesTab(data, reload) },
  ];

  let activeTab = sessionStorage.getItem(`examTab_${examId}`) || 'overview';
  const tabBar = el('div', { class: 'tabs' });

  const showTab = async (key) => {
    activeTab = key;
    sessionStorage.setItem(`examTab_${examId}`, key);
    tabBar.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.key === key));
    mount(tabHost, loading());
    const node = await tabs.find((t) => t.key === key).render();
    mount(tabHost, node);
  };

  tabs.forEach((t) => tabBar.append(
    el('button', { class: 'tab', dataset: { key: t.key }, onClick: () => showTab(t.key) }, t.label)
  ));

  async function reload(keepTab = true) {
    data = await api.get(`/exams/${examId}`);
    await showTab(keepTab ? activeTab : 'overview');
  }

  mount(root,
    el('div', { class: 'toolbar' },
      el('button', { class: 'btn secondary sm', onClick: () => navigate('/exams') }, '← กลับ'),
      el('div', {},
        el('h2', { style: { margin: 0 }, text: data.exam.title }),
        el('div', { class: 'text-sm text-muted',
          text: `${data.exam.subject_code} ${data.exam.subject_name} · ${data.exam.grade_level}` })),
      badge(EXAM_STATUS[data.exam.status]?.label, EXAM_STATUS[data.exam.status]?.color),
      el('div', { class: 'spacer' }),
      data.can_manage ? el('button', { class: 'btn secondary', onClick: async () => {
        const { subjects } = await api.get('/subjects?mine=1');
        openExamEditor(data.exam, subjects, () => reload());
      } }, '⚙️ แก้ไขข้อสอบ') : null
    ),
    tabBar, tabHost
  );

  await showTab(activeTab);
}

/* ------------------------------- ภาพรวม ------------------------------- */

function statBox(label, value, sub = null) {
  return el('div', { class: 'stat-box' },
    el('div', { class: 'k', text: label }),
    el('div', { class: 'v', text: value }),
    sub ? el('div', { class: 'sub', text: sub }) : null);
}

async function overviewTab(data, reload) {
  const { exam, stats, sets, classrooms, rooms } = data;
  const checks = [];
  if (stats.question_count < exam.questions_per_set) {
    checks.push(`คลังข้อสอบมี ${stats.question_count} ข้อ แต่กำหนดใช้ ${exam.questions_per_set} ข้อต่อชุด`);
  }
  if (!sets.length) checks.push('ยังไม่ได้สร้างชุดข้อสอบ');
  if (!classrooms.length) checks.push('ยังไม่ได้กำหนดห้องเรียนที่มีสิทธิ์สอบ');
  if (!exam.start_time || !exam.end_time) checks.push('ยังไม่ได้กำหนดเวลาเปิด-ปิดสอบ');
  const shortage = rooms.filter((r) => r.proctor_shortage > 0);
  if (shortage.length) {
    checks.push(`ผู้คุมสอบไม่ครบ: ${shortage.map((r) => `${r.name} (${r.proctor_count}/${r.required_proctors})`).join(', ')}`);
  }

  const actions = el('div', { class: 'btn-group' });
  if (data.can_manage) {
    if (exam.status === 'draft') {
      actions.append(el('button', { class: 'btn success', onClick: async () => {
        try {
          const res = await api.post(`/exams/${exam.id}/publish`);
          toast(res.message, 'success');
          if (res.warnings?.length) res.warnings.forEach((w) => toast(w, 'warning', 'ข้อควรระวัง'));
          reload();
        } catch (err) {
          const force = await confirmDialog(`${err.message}\n\nต้องการเผยแพร่โดยข้ามการตรวจสอบหรือไม่`,
            { title: 'เผยแพร่ไม่สำเร็จ', confirmText: 'เผยแพร่ต่อไป', danger: true });
          if (force) {
            await api.post(`/exams/${exam.id}/publish`, { force: true });
            toast('เผยแพร่ข้อสอบแล้ว', 'success');
            reload();
          }
        }
      } }, '🚀 เผยแพร่ข้อสอบ'));
    }
    if (['published', 'running'].includes(exam.status)) {
      actions.append(el('button', { class: 'btn warning', onClick: async () => {
        if (!await confirmDialog('ต้องการปิดการสอบใช่หรือไม่ นักเรียนจะเข้าสอบใหม่ไม่ได้')) return;
        await api.post(`/exams/${exam.id}/close`);
        toast('ปิดการสอบแล้ว', 'success');
        reload();
      } }, '🔒 ปิดการสอบ'));
    }
    if (exam.result_policy === 'manual' && !exam.results_published) {
      actions.append(el('button', { class: 'btn', onClick: async () => {
        if (!await confirmDialog('ต้องการประกาศผลสอบให้นักเรียนเห็นทันทีใช่หรือไม่')) return;
        const res = await api.post(`/exams/${exam.id}/release-results`);
        toast(res.message, 'success');
        reload();
      } }, '📢 ประกาศผลสอบ'));
    }
    if (stats.submitted > 0) {
      actions.append(el('button', { class: 'btn secondary', onClick: () => navigate(`/analysis/${exam.id}`) },
        '📊 วิเคราะห์ข้อสอบ'));
      actions.append(el('button', { class: 'btn secondary', onClick: async () => {
        if (!await confirmDialog('ตรวจให้คะแนนใหม่ทั้งฉบับ (ใช้เมื่อมีการแก้เฉลย) ใช่หรือไม่')) return;
        const res = await api.post(`/exams/${exam.id}/regrade`);
        toast(res.message, 'success');
        reload();
      } }, '🔄 ตรวจใหม่ทั้งฉบับ'));
    }
    actions.append(el('button', { class: 'btn secondary', onClick: async () => {
      if (!await confirmDialog('ทำสำเนาข้อสอบฉบับนี้พร้อมคลังข้อสอบใช่หรือไม่')) return;
      const res = await api.post(`/exams/${exam.id}/duplicate`);
      toast(res.message, 'success');
      navigate(`/exams/${res.exam.id}`);
    } }, '📄 ทำสำเนา'));
  }

  return el('div', {},
    checks.length
      ? alertBox('ข้อสอบยังไม่พร้อมเผยแพร่ กรุณาดำเนินการต่อไปนี้ให้ครบถ้วน', 'warning', checks)
      : alertBox('ข้อสอบพร้อมใช้งานครบถ้วนแล้ว', 'success'),
    actions,
    el('div', { class: 'grid cols-4', style: { marginTop: '1rem' } },
      statBox('ข้อสอบในคลัง', `${int(stats.question_count)} ข้อ`,
        stats.retired_count ? `ตัดทิ้งแล้ว ${stats.retired_count} ข้อ` : null),
      statBox('ชุดข้อสอบ', `${sets.length} ชุด`, `ชุดละ ${exam.questions_per_set} ข้อ`),
      statBox('ผู้มีสิทธิ์สอบ', `${int(stats.candidate_total - stats.ineligible_count)} คน`,
        stats.ineligible_count ? `ตัดสิทธิ์ ${stats.ineligible_count} คน` : null),
      statBox('ส่งข้อสอบแล้ว', `${int(stats.submitted)} คน`,
        stats.in_progress ? `กำลังสอบ ${stats.in_progress} คน` : null)
    ),
    el('div', { class: 'grid cols-2' },
      el('div', { class: 'card' },
        el('div', { class: 'card-head' }, el('h3', { text: 'รายละเอียดการสอบ' })),
        el('div', { class: 'card-body' },
          detailRow('ประเภทการสอบ', (state.constants.exam_types || [])
            .find((t) => t.value === exam.exam_type)?.label || exam.exam_type),
          detailRow('เวลาเปิดสอบ', exam.start_time ? thaiDateTime(exam.start_time) : 'ยังไม่กำหนด'),
          detailRow('เวลาปิดสอบ', exam.end_time ? thaiDateTime(exam.end_time) : 'ยังไม่กำหนด'),
          detailRow('ระยะเวลาทำข้อสอบ', `${exam.duration_minutes} นาที`),
          detailRow('เข้าสอบสายได้ไม่เกิน', `${exam.late_join_minutes} นาที`),
          detailRow('คะแนนเต็ม / เกณฑ์ผ่าน', `${num(exam.total_score, 0)} / ${num(exam.passing_score, 0)} คะแนน`),
          detailRow('การประกาศผล', data.result_policy_label),
          detailRow('ห้องเรียนที่มีสิทธิ์สอบ',
            classrooms.length ? classrooms.map((c) => c.name).join(', ') : 'ยังไม่ได้กำหนด')
        )
      ),
      el('div', { class: 'card' },
        el('div', { class: 'card-head' }, el('h3', { text: '🛡️ ระบบป้องกันการทุจริต' })),
        el('div', { class: 'card-body' },
          securityRow('บังคับเต็มหน้าจอ', exam.require_fullscreen),
          securityRow('ตรวจจับการสลับหน้าจอ', exam.detect_tab_switch,
            exam.detect_tab_switch ? `จำกัด ${exam.tab_switch_limit} ครั้ง` : null),
          securityRow('ห้ามคัดลอก/วางข้อความ', exam.block_copy_paste),
          securityRow('ปิดกั้นเครื่องมือนักพัฒนา/ค้นหา', exam.block_devtools),
          securityRow('ปิดการคลิกขวา', exam.block_right_click),
          securityRow('จำกัด 1 อุปกรณ์ต่อผู้สอบ', exam.single_session),
          securityRow('ลายน้ำชื่อผู้สอบ', exam.watermark),
          securityRow('เฝ้าระวังด้วยกล้อง', exam.webcam_monitor,
            exam.webcam_monitor ? `ทุก ${exam.webcam_interval} วินาที` : null),
          el('div', { class: 'formula', style: { marginTop: '.8rem' },
            text: `เมื่อคะแนนความเสี่ยงสะสมถึง ${exam.violation_limit} คะแนน ระบบจะ` +
              (exam.on_limit_action === 'submit' ? 'ยุติการสอบและส่งข้อสอบทันที'
                : exam.on_limit_action === 'lock' ? 'ล็อกข้อสอบเพื่อรอผู้คุมสอบปลดล็อก'
                : 'แจ้งเตือนและตั้งข้อสงสัย') }),
          exam.ip_allowlist ? el('div', { class: 'formula',
            text: `จำกัดเครือข่ายที่เข้าสอบได้: ${exam.ip_allowlist}` }) : null
        )
      )
    )
  );
}

function detailRow(label, value) {
  return el('div', { class: 'flex between', style: { padding: '.35rem 0', borderBottom: '1px solid var(--border)' } },
    el('span', { class: 'text-sm text-muted', text: label }),
    el('span', { style: { fontWeight: '600', textAlign: 'right' }, text: String(value) }));
}

function securityRow(label, enabled, extra = null) {
  return el('div', { class: 'flex between', style: { padding: '.3rem 0' } },
    el('span', { class: 'text-sm', text: label }),
    el('span', {}, enabled ? badge(extra || 'เปิดใช้งาน', 'green') : badge('ปิด', '')));
}

/* ------------------------------ คลังข้อสอบ ------------------------------ */

async function questionsTab(data, reload) {
  const examId = data.exam.id;
  const { questions, summary } = await api.get(`/exams/${examId}/questions`);
  const canEdit = data.can_manage;
  const started = data.stats.submitted > 0 || data.stats.in_progress > 0;

  const list = el('div', {});
  const renderList = (items) => mount(list, items.length ? el('div', {}, items.map((q) => questionCard(q, examId, canEdit, started, reload)))
    : empty('ยังไม่มีข้อสอบในคลัง กดปุ่ม "เพิ่มข้อสอบ" เพื่อเริ่มต้น', '📝'));
  renderList(questions);

  const search = el('input', { type: 'search', placeholder: 'ค้นหาในโจทย์...' });
  search.addEventListener('input', () => {
    const term = search.value.trim().toLowerCase();
    renderList(term ? questions.filter((q) => q.question_text.toLowerCase().includes(term)) : questions);
  });

  return el('div', {},
    started ? alertBox('มีนักเรียนเข้าสอบแล้ว จึงแก้ไขเนื้อหาข้อสอบไม่ได้ (แก้ได้เฉพาะคำอธิบายเฉลยและการตัดข้อทิ้ง)', 'warning') : null,
    el('div', { class: 'toolbar' },
      canEdit && !started
        ? el('button', { class: 'btn', onClick: () => openQuestionEditor(null, examId, reload) }, '➕ เพิ่มข้อสอบ')
        : null,
      canEdit && !started
        ? el('button', { class: 'btn secondary', onClick: () => openImport(examId, reload) }, '📥 นำเข้าจาก CSV')
        : null,
      canEdit && !started
        ? el('button', { class: 'btn secondary', onClick: () => openCopyFrom(examId, reload) }, '📋 คัดลอกจากข้อสอบอื่น')
        : null,
      el('button', { class: 'btn secondary', onClick: () =>
        download(`/exams/${examId}/questions/export`, `questions-exam-${examId}.csv`)
          .catch((e) => toast(e.message, 'error')) }, '📤 ส่งออก CSV'),
      el('div', { class: 'spacer' }),
      el('span', { class: 'text-sm text-muted',
        text: `ใช้งาน ${summary.active} ข้อ · ตัดทิ้ง ${summary.retired} ข้อ · รวมคะแนน ${num(summary.total_score, 0)}` }),
      search
    ),
    list
  );
}

function questionCard(q, examId, canEdit, started, reload) {
  const retired = q.status === 'retired';
  return el('div', { class: 'card', style: retired ? { opacity: '.62' } : {} },
    el('div', { class: 'card-body' },
      el('div', { class: 'flex between wrap', style: { marginBottom: '.5rem' } },
        el('div', { class: 'pill-row' },
          badge(`ข้อ ${q.question_no}`, 'blue'),
          badge(`${num(q.score, 0)} คะแนน`),
          q.bloom_level ? badge(q.bloom_level, 'purple') : null,
          q.indicator ? badge(q.indicator) : null,
          retired ? badge('ตัดทิ้งแล้ว', 'red') : null
        ),
        canEdit ? el('div', { class: 'btn-group' },
          !started ? el('button', { class: 'btn sm secondary',
            onClick: () => openQuestionEditor(q, examId, reload) }, 'แก้ไข') : null,
          el('button', { class: `btn sm ${retired ? 'success' : 'warning'}`, onClick: async () => {
            if (retired) {
              await api.post(`/exams/${examId}/questions/${q.id}/retire`, { retire: false });
              toast('นำข้อสอบกลับมาใช้งานแล้ว', 'success');
            } else {
              const reason = await promptDialog('เหตุผลที่ตัดข้อสอบข้อนี้ทิ้ง', {
                title: 'ตัดข้อสอบออกจากการใช้งาน',
                value: 'ผลการวิเคราะห์พบว่าเป็นข้อที่ควรตัดทิ้ง', required: false });
              if (reason === null) return;
              await api.post(`/exams/${examId}/questions/${q.id}/retire`, { retire: true, reason });
              toast('ตัดข้อสอบออกจากการใช้งานแล้ว', 'success');
            }
            reload();
          } }, retired ? '♻️ นำกลับมาใช้' : '✂️ ตัดทิ้ง'),
          !started ? el('button', { class: 'btn sm danger', onClick: async () => {
            if (!await confirmDialog(`ลบข้อสอบข้อที่ ${q.question_no} ใช่หรือไม่`, { danger: true })) return;
            await api.del(`/exams/${examId}/questions/${q.id}`);
            toast('ลบข้อสอบเรียบร้อย', 'success');
            reload();
          } }, '🗑') : null
        ) : null
      ),
      el('div', { style: { fontWeight: '600', marginBottom: '.6rem', whiteSpace: 'pre-wrap' },
        text: q.question_text }),
      q.image_url ? el('img', { src: q.image_url, class: 'question-image' }) : null,
      el('div', { style: { display: 'grid', gap: '.3rem' } },
        (q.choices || []).map((c) => el('div', {
          class: 'flex', style: {
            padding: '.3rem .55rem', borderRadius: '6px',
            background: c.is_correct ? 'var(--success-bg)' : 'transparent',
            fontWeight: c.is_correct ? '600' : '400',
          } },
          el('span', { style: { minWidth: '22px' }, text: `${c.label}.` }),
          el('span', { text: c.choice_text }),
          c.is_correct ? el('span', { style: { marginLeft: 'auto', color: 'var(--success)' }, text: '✓ เฉลย' }) : null
        ))
      ),
      q.explanation ? el('div', { class: 'formula', text: `คำอธิบาย: ${q.explanation}` }) : null,
      retired && q.retire_reason ? el('div', { class: 'text-xs',
        style: { color: 'var(--danger)', marginTop: '.4rem' }, text: `เหตุผลที่ตัดทิ้ง: ${q.retire_reason}` }) : null
    )
  );
}

function openQuestionEditor(question, examId, reload) {
  const isNew = !question;
  const existingChoices = question?.choices?.length ? question.choices
    : [{ choice_text: '', is_correct: true }, { choice_text: '', is_correct: false },
       { choice_text: '', is_correct: false }, { choice_text: '', is_correct: false }];

  const choiceHost = el('div', {});
  const renderChoices = (choices) => {
    mount(choiceHost, choices.map((c, i) => {
      const input = el('input', { type: 'text', value: c.choice_text || '',
        placeholder: `ตัวเลือก ${LABELS[i]}` });
      input.value = c.choice_text || '';
      const radio = el('input', { type: 'radio', name: 'correct_choice', value: String(i),
        checked: !!c.is_correct });
      return el('div', { class: 'flex', style: { marginBottom: '.4rem' } },
        el('span', { style: { minWidth: '20px', fontWeight: '700' }, text: `${LABELS[i]}.` }),
        input,
        el('label', { class: 'checkbox', style: { whiteSpace: 'nowrap' }, title: 'กำหนดเป็นคำตอบที่ถูก' },
          radio, el('span', { text: 'เฉลย' })),
        el('button', { class: 'btn sm danger', type: 'button', title: 'ลบตัวเลือกนี้',
          onClick: () => {
            if (choiceHost.children.length <= 2) { toast('ต้องมีอย่างน้อย 2 ตัวเลือก', 'warning'); return; }
            const values = readChoices();
            values.splice(i, 1);
            renderChoices(values);
          } }, '✕')
      );
    }));
  };
  const readChoices = () => [...choiceHost.children].map((row) => ({
    choice_text: row.querySelector('input[type=text]').value,
    is_correct: row.querySelector('input[type=radio]').checked,
  }));
  renderChoices(existingChoices);

  const form = el('form', {},
    field({ name: 'question_text', label: 'โจทย์', type: 'textarea', rows: 3, required: true,
      value: question?.question_text || '' }),
    el('div', { class: 'field' },
      el('label', { text: 'ตัวเลือก (เลือกวงกลมหน้าข้อที่เป็นคำตอบที่ถูกต้อง)' }),
      choiceHost,
      el('button', { class: 'btn sm secondary', type: 'button', onClick: () => {
        const values = readChoices();
        if (values.length >= 5) { toast('เพิ่มได้สูงสุด 5 ตัวเลือก', 'warning'); return; }
        values.push({ choice_text: '', is_correct: false });
        renderChoices(values);
      } }, '➕ เพิ่มตัวเลือก')
    ),
    el('div', { class: 'form-row' },
      field({ name: 'score', label: 'คะแนน', type: 'number', min: 0, step: '0.5',
        value: question?.score ?? 1 }),
      field({ name: 'bloom_level', label: 'ระดับพฤติกรรมการเรียนรู้', type: 'select',
        value: question?.bloom_level || '',
        options: [{ value: '', label: '— ไม่ระบุ —' },
          ...(state.constants.bloom_levels || []).map((b) => ({ value: b, label: b }))] }),
      field({ name: 'indicator', label: 'ตัวชี้วัด/ผลการเรียนรู้', value: question?.indicator || '',
        placeholder: 'เช่น ค 1.1 ม.4/1' })
    ),
    field({ name: 'explanation', label: 'คำอธิบายเฉลย (แสดงเมื่อเปิดให้ดูเฉลย)', type: 'textarea',
      rows: 2, value: question?.explanation || '' })
  );

  const m = modal({
    title: isNew ? 'เพิ่มข้อสอบ' : `แก้ไขข้อที่ ${question.question_no}`,
    size: 'wide', body: form,
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
      el('button', { class: 'btn', onClick: async (e) => {
        const values = formValues(form);
        values.choices = readChoices().filter((c) => c.choice_text.trim());
        if (!values.question_text?.trim()) { toast('กรุณากรอกโจทย์', 'warning'); return; }
        if (values.choices.length < 2) { toast('ต้องมีตัวเลือกอย่างน้อย 2 ตัวเลือก', 'warning'); return; }
        if (!values.choices.some((c) => c.is_correct)) { toast('กรุณาเลือกคำตอบที่ถูกต้อง', 'warning'); return; }
        e.target.disabled = true;
        try {
          if (isNew) await api.post(`/exams/${examId}/questions`, values);
          else await api.put(`/exams/${examId}/questions/${question.id}`, values);
          toast(isNew ? 'เพิ่มข้อสอบเรียบร้อย' : 'บันทึกข้อสอบเรียบร้อย', 'success');
          m.close();
          reload();
        } catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
      } }, 'บันทึก'),
    ],
  });
}

function openImport(examId, reload) {
  const sample = 'โจทย์,ตัวเลือก1,ตัวเลือก2,ตัวเลือก3,ตัวเลือก4,เฉลย,คะแนน,ตัวชี้วัด,ระดับพฤติกรรม\n' +
    '"2 + 3 มีค่าเท่าใด",4,5,6,7,ข,1,ค 1.1 ม.4/1,จำ';
  const textarea = el('textarea', { rows: 10, placeholder: sample, style: { fontFamily: 'monospace' } });
  const fileInput = el('input', { type: 'file', accept: '.csv,text/csv' });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    if (f) textarea.value = await f.text();
  });

  const m = modal({
    title: 'นำเข้าข้อสอบจากไฟล์ CSV', size: 'wide',
    body: el('div', {},
      alertBox('คอลัมน์ที่รองรับ: โจทย์, ตัวเลือก1-5, เฉลย (ก/ข/ค/ง หรือ 1-4), คะแนน, ตัวชี้วัด, ระดับพฤติกรรม, คำอธิบาย', 'info'),
      el('div', { class: 'field' }, el('label', { text: 'เลือกไฟล์ CSV' }), fileInput),
      el('div', { class: 'field' }, el('label', { text: 'หรือวางข้อมูล CSV' }), textarea)
    ),
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
      el('button', { class: 'btn', onClick: async (e) => {
        if (!textarea.value.trim()) { toast('กรุณาใส่ข้อมูล CSV', 'warning'); return; }
        e.target.disabled = true;
        try {
          const res = await api.post(`/exams/${examId}/questions/import`, { csv: textarea.value });
          m.close();
          toast(res.message, 'success');
          if (res.errors?.length) {
            modal({ title: 'รายการที่นำเข้าไม่ได้',
              body: el('ul', { class: 'text-sm' }, res.errors.slice(0, 40).map((x) => el('li', { text: x }))) });
          }
          reload();
        } catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
      } }, 'นำเข้า'),
    ],
  });
}

async function openCopyFrom(examId, reload) {
  const { exams } = await api.get('/exams');
  const others = exams.filter((e) => e.id !== examId && e.question_count > 0);
  if (!others.length) { toast('ไม่มีข้อสอบฉบับอื่นที่มีข้อสอบในคลัง', 'warning'); return; }

  const select = el('select', {}, others.map((e) =>
    el('option', { value: e.id }, `${e.subject_code} ${e.title} (${e.question_count} ข้อ)`)));

  const m = modal({
    title: 'คัดลอกข้อสอบจากฉบับอื่น',
    body: el('div', {},
      alertBox('ระบบจะคัดลอกข้อสอบที่ใช้งานอยู่ทั้งหมดของฉบับต้นทางมาเพิ่มในคลังของฉบับนี้', 'info'),
      el('div', { class: 'field' }, el('label', { text: 'เลือกข้อสอบต้นทาง' }), select)),
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
      el('button', { class: 'btn', onClick: async (e) => {
        e.target.disabled = true;
        try {
          const res = await api.post(`/exams/${examId}/questions/copy-from`,
            { source_exam_id: Number(select.value) });
          toast(res.message, 'success');
          m.close();
          reload();
        } catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
      } }, 'คัดลอก'),
    ],
  });
}

/* ------------------------------ ชุดข้อสอบ ------------------------------ */

async function setsTab(data, reload) {
  const examId = data.exam.id;
  const { sets } = await api.get(`/exams/${examId}/sets`);

  return el('div', {},
    alertBox(
      `ข้อสอบฉบับนี้กำหนดไว้ ${data.exam.total_sets} ชุด ชุดละ ${data.exam.questions_per_set} ข้อ ` +
      'แต่ละชุดจะสลับลำดับข้อและตัวเลือกต่างกัน ระบบจะแจกชุดให้ผู้เข้าสอบแบบวนรอบโดยอัตโนมัติ', 'info'),
    el('div', { class: 'toolbar' },
      data.can_manage ? el('button', { class: 'btn', onClick: async () => {
        try {
          const res = await api.post(`/exams/${examId}/sets/generate`);
          toast(res.message, 'success');
          reload();
        } catch (err) { toast(err.message, 'error'); }
      } }, '🎲 สร้าง/เติมชุดข้อสอบ') : null,
      data.can_manage && sets.length ? el('button', { class: 'btn secondary', onClick: async () => {
        if (!await confirmDialog('สร้างชุดข้อสอบใหม่ทั้งหมด (ลบชุดเดิม) ใช่หรือไม่', { danger: true })) return;
        try {
          const res = await api.post(`/exams/${examId}/sets/generate`, { regenerate: true });
          toast(res.message, 'success');
          reload();
        } catch (err) { toast(err.message, 'error'); }
      } }, '🔄 สร้างใหม่ทั้งหมด') : null,
      data.can_manage && sets.length ? el('button', { class: 'btn secondary', onClick: async () => {
        try {
          const res = await api.post(`/exams/${examId}/candidates/redistribute`);
          toast(res.message, 'success');
        } catch (err) { toast(err.message, 'error'); }
      } }, '♻️ กระจายชุดให้ผู้เข้าสอบใหม่') : null
    ),
    sets.length ? el('div', { class: 'grid cols-3' }, sets.map((s) => el('div', { class: 'card' },
      el('div', { class: 'card-head' },
        el('h3', { text: `ชุด ${s.set_code}` }),
        el('div', { class: 'spacer' }),
        badge(`${s.question_count} ข้อ`, 'blue')),
      el('div', { class: 'card-body' },
        el('div', { class: 'text-sm text-muted', text: `ผู้เข้าสอบที่ได้รับชุดนี้: ${s.candidate_count} คน` }),
        el('button', { class: 'btn sm secondary', style: { marginTop: '.6rem' },
          onClick: () => previewSet(examId, s) }, '👁️ ดูข้อสอบ/พิมพ์')
      )
    ))) : empty('ยังไม่ได้สร้างชุดข้อสอบ', '📑')
  );
}

async function previewSet(examId, set) {
  const m = modal({ title: `ข้อสอบชุด ${set.set_code}`, size: 'xwide', body: loading() });
  const { exam, questions } = await api.get(`/exams/${examId}/sets/${set.id}/preview`);

  const content = el('div', { id: 'print-area' },
    el('div', { class: 'text-c', style: { marginBottom: '1.2rem' } },
      el('h2', { text: exam.title }),
      el('div', { text: `${exam.subject_code} ${exam.subject_name} · ชุด ${set.set_code}` }),
      el('div', { class: 'text-sm text-muted',
        text: `จำนวน ${questions.length} ข้อ · เวลา ${exam.duration_minutes} นาที · คะแนนเต็ม ${exam.total_score} คะแนน` })),
    questions.map((q) => el('div', { style: { marginBottom: '1rem', pageBreakInside: 'avoid' } },
      el('div', { style: { fontWeight: '600', whiteSpace: 'pre-wrap' },
        text: `${q.order_no}. ${q.question_text}` }),
      el('div', { style: { paddingLeft: '1.2rem' } }, q.choices.map((c) => el('div', {
        style: { color: c.is_correct ? 'var(--success)' : 'inherit',
                 fontWeight: c.is_correct ? '600' : '400' },
        text: `${c.label}. ${c.choice_text}${c.is_correct ? '  ✓' : ''}` })))
    ))
  );

  mount(m.box.querySelector('.modal-body'), content);
  m.box.querySelector('.modal-head').append(
    el('button', { class: 'btn sm secondary', onClick: () => printNode(content) }, '🖨️ พิมพ์')
  );
}

function printNode(node) {
  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) { toast('เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กรุณาอนุญาต popup', 'warning'); return; }
  w.document.write(`<html><head><title>พิมพ์ข้อสอบ</title>
    <style>body{font-family:'Sarabun','Tahoma',sans-serif;padding:24px;line-height:1.8}
    h2{text-align:center}</style></head><body>${node.innerHTML}</body></html>`);
  w.document.close();
  setTimeout(() => { w.print(); }, 350);
}

/* --------------------------- ห้องสอบ/ผู้คุมสอบ --------------------------- */

async function roomsTab(data, reload) {
  const examId = data.exam.id;
  const [{ rooms, summary }, { teachers }] = await Promise.all([
    api.get(`/exams/${examId}/rooms`),
    api.get(`/exams/${examId}/rooms/available-teachers`),
  ]);

  const shortage = summary.shortage > 0;

  return el('div', {},
    shortage
      ? alertBox(`ยังจัดผู้คุมสอบไม่ครบ ต้องการอีก ${summary.shortage} คน ` +
          `(กำหนดไว้ ${summary.required_proctors} คน จัดแล้ว ${summary.assigned_proctors} คน)`, 'warning')
      : alertBox(`จัดผู้คุมสอบครบแล้ว ${summary.assigned_proctors}/${summary.required_proctors} คน ใน ${summary.room_count} ห้องสอบ`, 'success'),
    el('div', { class: 'toolbar' },
      data.can_manage ? el('button', { class: 'btn', onClick: () => openRoomEditor(null, examId, reload) },
        '➕ เพิ่มห้องสอบ') : null,
      data.can_manage ? el('button', { class: 'btn secondary', onClick: () => autoArrange(examId, reload) },
        '🪄 จัดห้องสอบอัตโนมัติ') : null,
      el('div', { class: 'spacer' }),
      el('span', { class: 'text-sm text-muted',
        text: `ความจุรวม ${summary.total_capacity} ที่นั่ง` })
    ),
    rooms.length ? el('div', { class: 'grid cols-2' }, rooms.map((r) => el('div', { class: 'card' },
      el('div', { class: 'card-head' },
        el('h3', { text: r.name }),
        r.building ? el('span', { class: 'text-sm text-muted', text: r.building }) : null,
        el('div', { class: 'spacer' }),
        badge(`${r.assigned_count}/${r.capacity} ที่นั่ง`, 'blue'),
        r.proctor_shortage > 0
          ? badge(`ผู้คุมสอบ ${r.proctors.length}/${r.required_proctors}`, 'red')
          : badge(`ผู้คุมสอบครบ ${r.proctors.length}/${r.required_proctors}`, 'green')),
      el('div', { class: 'card-body' },
        el('div', { style: { marginBottom: '.6rem' } },
          r.proctors.length
            ? r.proctors.map((p) => el('div', { class: 'flex between',
                style: { padding: '.3rem 0', borderBottom: '1px solid var(--border)' } },
                el('span', {},
                  el('b', { text: `${p.prefix || ''}${p.first_name} ${p.last_name}` }),
                  ' ',
                  badge(p.role === 'chief' ? 'หัวหน้าห้องสอบ' : 'ผู้คุมสอบ',
                    p.role === 'chief' ? 'purple' : '')),
                data.can_manage ? el('button', { class: 'btn sm danger', onClick: async () => {
                  await api.del(`/exams/${examId}/rooms/${r.id}/proctors/${p.teacher_id}`);
                  toast('ถอนผู้คุมสอบเรียบร้อย', 'success');
                  reload();
                } }, '✕') : null
              ))
            : el('div', { class: 'text-sm text-muted', text: 'ยังไม่มีผู้คุมสอบ' })
        ),
        data.can_manage ? el('div', { class: 'btn-group' },
          el('button', { class: 'btn sm', onClick: () => assignProctor(r, teachers, examId, reload) },
            '👤 จัดผู้คุมสอบ'),
          el('button', { class: 'btn sm secondary', onClick: () => openRoomEditor(r, examId, reload) }, 'แก้ไข'),
          el('button', { class: 'btn sm danger', onClick: async () => {
            if (!await confirmDialog(`ลบห้องสอบ ${r.name} ใช่หรือไม่`, { danger: true })) return;
            await api.del(`/exams/${examId}/rooms/${r.id}`);
            toast('ลบห้องสอบเรียบร้อย', 'success');
            reload();
          } }, '🗑')
        ) : null
      )
    ))) : empty('ยังไม่มีห้องสอบ — กด "จัดห้องสอบอัตโนมัติ" เพื่อให้ระบบจัดให้', '🏫')
  );
}

function openRoomEditor(room, examId, reload) {
  const form = el('form', {},
    el('div', { class: 'form-row' },
      field({ name: 'name', label: 'ชื่อห้องสอบ', required: true, value: room?.name || '',
        placeholder: 'เช่น ห้องสอบ 1' }),
      field({ name: 'building', label: 'อาคาร/สถานที่', value: room?.building || '' })
    ),
    el('div', { class: 'form-row' },
      field({ name: 'capacity', label: 'ความจุ (ที่นั่ง)', type: 'number', min: 1,
        value: room?.capacity ?? 30 }),
      field({ name: 'required_proctors', label: 'จำนวนผู้คุมสอบที่ต้องมี', type: 'number', min: 0, max: 10,
        value: room?.required_proctors ?? 1,
        hint: 'ระบบจะเตือนหากจัดผู้คุมสอบไม่ครบตามจำนวนนี้' })
    ),
    field({ name: 'note', label: 'หมายเหตุ', type: 'textarea', rows: 2, value: room?.note || '' })
  );

  const m = modal({
    title: room ? `แก้ไขห้องสอบ ${room.name}` : 'เพิ่มห้องสอบ',
    body: form,
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
      el('button', { class: 'btn', onClick: async (e) => {
        e.target.disabled = true;
        try {
          const values = formValues(form);
          if (room) await api.put(`/exams/${examId}/rooms/${room.id}`, values);
          else await api.post(`/exams/${examId}/rooms`, values);
          toast('บันทึกห้องสอบเรียบร้อย', 'success');
          m.close();
          reload();
        } catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
      } }, 'บันทึก'),
    ],
  });
}

function assignProctor(room, teachers, examId, reload) {
  const need = room.required_proctors - room.proctors.length;
  const list = el('div', { style: { maxHeight: '340px', overflowY: 'auto' } },
    teachers.map((t) => {
      const assigned = room.proctors.some((p) => p.teacher_id === t.id);
      return el('label', { class: 'checkbox',
        style: { opacity: t.conflict ? '.6' : '1', padding: '.4rem', borderBottom: '1px solid var(--border)' } },
        el('input', { type: 'checkbox', value: t.id, disabled: assigned }),
        el('span', {},
          el('div', {}, `${t.prefix || ''}${t.first_name} ${t.last_name}`,
            assigned ? badge(' อยู่ในห้องนี้แล้ว', 'green') : null,
            t.already_assigned && !assigned ? badge(' คุมห้องอื่นของการสอบนี้', 'yellow') : null),
          el('div', { class: 'text-xs text-muted', text: t.department || '' }),
          t.conflict ? el('div', { class: 'text-xs', style: { color: 'var(--danger)' },
            text: `⚠️ ติดคุมสอบ "${t.conflict.title}" ในเวลาเดียวกัน` }) : null)
      );
    }));

  const roleSelect = el('select', {},
    el('option', { value: 'proctor' }, 'ผู้คุมสอบ'),
    el('option', { value: 'chief' }, 'หัวหน้าห้องสอบ'));

  const m = modal({
    title: `จัดผู้คุมสอบ — ${room.name}`, size: 'wide',
    body: el('div', {},
      alertBox(need > 0
        ? `ห้องนี้ต้องการผู้คุมสอบอีก ${need} คน (กำหนด ${room.required_proctors} คน)`
        : `ห้องนี้มีผู้คุมสอบครบแล้ว ${room.proctors.length}/${room.required_proctors} คน`,
        need > 0 ? 'warning' : 'success'),
      el('div', { class: 'field' }, el('label', { text: 'หน้าที่' }), roleSelect),
      el('div', { class: 'field' }, el('label', { text: 'เลือกครู' }), list)),
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
      el('button', { class: 'btn', onClick: async (e) => {
        const ids = [...list.querySelectorAll('input:checked')].map((i) => Number(i.value));
        if (!ids.length) { toast('กรุณาเลือกครูผู้คุมสอบ', 'warning'); return; }
        e.target.disabled = true;
        try {
          await api.post(`/exams/${examId}/rooms/${room.id}/proctors`,
            { teacher_ids: ids, role: roleSelect.value });
          toast('จัดผู้คุมสอบเรียบร้อย ระบบได้แจ้งเตือนครูแล้ว', 'success');
          m.close();
          reload();
        } catch (err) {
          if (err.message.includes('allow_extra')) {
            if (await confirmDialog('จำนวนผู้คุมสอบจะเกินที่กำหนดไว้ ต้องการดำเนินการต่อหรือไม่')) {
              await api.post(`/exams/${examId}/rooms/${room.id}/proctors`,
                { teacher_ids: ids, role: roleSelect.value, allow_extra: true });
              toast('จัดผู้คุมสอบเรียบร้อย', 'success');
              m.close();
              reload();
              return;
            }
          }
          toast(err.message, 'error');
          e.target.disabled = false;
        }
      } }, 'บันทึก'),
    ],
  });
}

function autoArrange(examId, reload) {
  const form = el('form', {},
    alertBox('ระบบจะสร้างห้องสอบตามจำนวนผู้มีสิทธิ์สอบ และจัดที่นั่งให้อัตโนมัติ', 'info'),
    el('div', { class: 'form-row' },
      field({ name: 'capacity', label: 'ความจุต่อห้อง (ที่นั่ง)', type: 'number', min: 1, value: 30 }),
      field({ name: 'required_proctors', label: 'ผู้คุมสอบต่อห้อง (คน)', type: 'number', min: 0, max: 10,
        value: 2 }),
      field({ name: 'name_prefix', label: 'คำนำหน้าชื่อห้อง', value: 'ห้องสอบ' })
    )
  );

  const m = modal({
    title: 'จัดห้องสอบอัตโนมัติ', body: form,
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
      el('button', { class: 'btn', onClick: async (e) => {
        e.target.disabled = true;
        try {
          const res = await api.post(`/exams/${examId}/rooms/auto-arrange`, formValues(form));
          toast(res.message, 'success');
          m.close();
          reload();
        } catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
      } }, 'จัดห้องสอบ'),
    ],
  });
}

/* --------------------------- ผู้เข้าสอบ/สิทธิ์สอบ --------------------------- */

async function candidatesTab(data, reload) {
  const examId = data.exam.id;
  const [{ candidates }, { classrooms }] = await Promise.all([
    api.get(`/exams/${examId}/candidates`),
    api.get('/classrooms'),
  ]);

  const selected = new Set();
  const body = el('div', {});

  const renderTable = (rows) => {
    mount(body, table([
      { key: 'select', label: '', align: 'center', width: '40px', render: (r) => {
        const cb = el('input', { type: 'checkbox', checked: selected.has(r.student_id) });
        cb.addEventListener('change', () => {
          if (cb.checked) selected.add(r.student_id); else selected.delete(r.student_id);
          countLabel.textContent = `เลือกแล้ว ${selected.size} คน`;
        });
        return cb;
      } },
      { key: 'student_code', label: 'เลขประจำตัว' },
      { key: 'name', label: 'ชื่อ-สกุล',
        render: (r) => `${r.prefix || ''}${r.first_name} ${r.last_name}` },
      { key: 'classroom_name', label: 'ห้องเรียน' },
      { key: 'set_code', label: 'ชุดข้อสอบ', align: 'center',
        render: (r) => r.set_code ? badge(`ชุด ${r.set_code}`, 'blue') : '-' },
      { key: 'room_name', label: 'ห้องสอบ/ที่นั่ง',
        render: (r) => r.room_name ? `${r.room_name}${r.seat_no ? ` (${r.seat_no})` : ''}` : '-' },
      { key: 'eligible', label: 'สิทธิ์สอบ', align: 'center', render: (r) => r.eligible
        ? badge('มีสิทธิ์สอบ', 'green')
        : el('div', {}, badge('ตัดสิทธิ์', 'red'),
            el('div', { class: 'text-xs text-muted', text: r.ineligible_reason || '' })) },
      { key: 'attempt_status', label: 'สถานะการสอบ', align: 'center', render: (r) => {
        if (!r.attempt_id) return el('span', { class: 'text-xs text-muted', text: 'ยังไม่เข้าสอบ' });
        const map = { in_progress: ['กำลังสอบ', 'blue'], submitted: ['ส่งแล้ว', 'green'],
          auto_submitted: ['ระบบส่งอัตโนมัติ', 'yellow'], terminated: ['ถูกยุติการสอบ', 'red'] };
        const [label, color] = map[r.attempt_status] || [r.attempt_status, ''];
        return el('div', {}, badge(label, color),
          r.raw_score !== null ? el('div', { class: 'text-xs', text: `${num(r.raw_score, 1)} คะแนน` }) : null,
          r.risk_score > 0 ? el('div', { class: 'text-xs', style: { color: 'var(--danger)' },
            text: `เสี่ยง ${r.risk_score}` }) : null);
      } },
      { key: 'extra_minutes', label: 'เวลาพิเศษ', align: 'center',
        render: (r) => r.extra_minutes ? `+${r.extra_minutes} นาที` : '-' },
      { key: 'action', label: '', align: 'center', render: (r) => data.can_manage
        ? el('button', { class: 'btn sm secondary', onClick: () => editCandidate(r, data, reload) }, 'ตั้งค่า')
        : null },
    ], rows, { emptyMessage: 'ยังไม่มีผู้เข้าสอบ',
      rowClass: (r) => (!r.eligible ? 'row-danger' : r.is_flagged ? 'row-warning' : '') }));
  };

  const countLabel = el('span', { class: 'text-sm text-muted', text: 'เลือกแล้ว 0 คน' });

  const filterRoom = el('select', {}, el('option', { value: '' }, 'ทุกห้องเรียน'),
    ...[...new Set(candidates.map((c) => c.classroom_name).filter(Boolean))]
      .map((n) => el('option', { value: n }, n)));
  const filterStatus = el('select', {},
    el('option', { value: '' }, 'ทุกสถานะสิทธิ์'),
    el('option', { value: '1' }, 'มีสิทธิ์สอบ'),
    el('option', { value: '0' }, 'ถูกตัดสิทธิ์'));

  const applyFilter = () => {
    let rows = candidates;
    if (filterRoom.value) rows = rows.filter((c) => c.classroom_name === filterRoom.value);
    if (filterStatus.value !== '') rows = rows.filter((c) => String(c.eligible) === filterStatus.value);
    renderTable(rows);
  };
  filterRoom.addEventListener('change', applyFilter);
  filterStatus.addEventListener('change', applyFilter);

  const setEligibility = async (eligible) => {
    if (!selected.size) { toast('กรุณาเลือกนักเรียนก่อน', 'warning'); return; }
    let reason = null;
    if (!eligible) {
      reason = await promptDialog('เหตุผลที่ตัดสิทธิ์สอบ', {
        title: `ตัดสิทธิ์สอบ ${selected.size} คน`,
        value: 'เวลาเรียนไม่ถึงร้อยละ 80 (ติด มส.)' });
      if (!reason) return;
    } else if (!await confirmDialog(`คืนสิทธิ์สอบให้นักเรียน ${selected.size} คน ใช่หรือไม่`)) return;

    try {
      const res = await api.post(`/exams/${examId}/candidates/eligibility`, {
        student_ids: [...selected], eligible, reason,
      });
      toast(res.message, 'success');
      selected.clear();
      reload();
    } catch (err) { toast(err.message, 'error'); }
  };

  return el('div', {},
    alertBox(
      'กำหนดห้องเรียนที่มีสิทธิ์สอบได้ที่แท็บนี้ และเลือกนักเรียนรายบุคคลเพื่อตัดสิทธิ์/คืนสิทธิ์สอบ', 'info'),
    el('div', { class: 'toolbar' },
      data.can_manage ? el('button', { class: 'btn', onClick: () => selectClassrooms(examId, classrooms, data, reload) },
        '🏫 กำหนดห้องเรียนที่มีสิทธิ์สอบ') : null,
      data.can_manage ? el('button', { class: 'btn secondary', onClick: async () => {
        const res = await api.post(`/exams/${examId}/candidates/sync`);
        toast(res.message, 'success');
        reload();
      } }, '🔄 ปรับรายชื่อให้เป็นปัจจุบัน') : null,
      el('button', { class: 'btn secondary', onClick: () =>
        download(`/exams/${examId}/candidates/export`, `candidates-exam-${examId}.csv`)
          .catch((e) => toast(e.message, 'error')) }, '📤 ส่งออกใบเซ็นชื่อ'),
      el('div', { class: 'spacer' }),
      filterRoom, filterStatus
    ),
    data.can_manage ? el('div', { class: 'toolbar' },
      countLabel,
      el('button', { class: 'btn sm danger', onClick: () => setEligibility(false) }, '🚫 ตัดสิทธิ์สอบ'),
      el('button', { class: 'btn sm success', onClick: () => setEligibility(true) }, '✅ คืนสิทธิ์สอบ'),
      el('button', { class: 'btn sm secondary', onClick: () => {
        body.querySelectorAll('input[type=checkbox]').forEach((cb) => {
          if (!cb.checked) cb.click();
        });
      } }, 'เลือกทั้งหมด'),
      el('button', { class: 'btn sm secondary', onClick: () => {
        selected.clear();
        body.querySelectorAll('input[type=checkbox]:checked').forEach((cb) => { cb.checked = false; });
        countLabel.textContent = 'เลือกแล้ว 0 คน';
      } }, 'ล้างการเลือก')
    ) : null,
    el('div', { class: 'card' }, el('div', { class: 'card-body tight' }, body))
  );

  function editCandidate(row, data, reload) {
    const form = el('form', {},
      el('div', { class: 'form-row' },
        field({ name: 'exam_set_id', label: 'ชุดข้อสอบ', type: 'select', value: row.exam_set_id || '',
          options: [{ value: '', label: '— ไม่ระบุ —' },
            ...data.sets.map((s) => ({ value: s.id, label: `ชุด ${s.set_code}` }))] }),
        field({ name: 'exam_room_id', label: 'ห้องสอบ', type: 'select', value: row.exam_room_id || '',
          options: [{ value: '', label: '— ไม่ระบุ —' },
            ...data.rooms.map((r) => ({ value: r.id, label: r.name }))] })
      ),
      el('div', { class: 'form-row' },
        field({ name: 'seat_no', label: 'เลขที่นั่ง', type: 'number', min: 1, value: row.seat_no || '' }),
        field({ name: 'extra_minutes', label: 'เวลาพิเศษ (นาที)', type: 'number', min: 0,
          value: row.extra_minutes || 0,
          hint: 'สำหรับนักเรียนที่ต้องการความช่วยเหลือพิเศษ' })
      )
    );
    const m = modal({
      title: `ตั้งค่าผู้เข้าสอบ: ${row.prefix || ''}${row.first_name} ${row.last_name}`,
      body: form,
      footer: [
        el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
        el('button', { class: 'btn', onClick: async (e) => {
          e.target.disabled = true;
          try {
            await api.put(`/exams/${examId}/candidates/${row.student_id}`, formValues(form));
            toast('บันทึกเรียบร้อย', 'success');
            m.close();
            reload();
          } catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
        } }, 'บันทึก'),
      ],
    });
  }
}

function selectClassrooms(examId, classrooms, data, reload) {
  const current = new Set(data.classrooms.map((c) => c.id));
  const list = el('div', { style: { maxHeight: '320px', overflowY: 'auto' } },
    classrooms.map((c) => el('label', { class: 'checkbox' },
      el('input', { type: 'checkbox', value: c.id, checked: current.has(c.id) }),
      el('span', { text: `${c.name} (${c.grade_level}) — ${c.student_count} คน` }))));

  const m = modal({
    title: 'กำหนดห้องเรียนที่มีสิทธิ์สอบวิชานี้', size: 'wide',
    body: el('div', {},
      alertBox('นักเรียนในห้องเรียนที่เลือกจะถูกเพิ่มเข้ารายชื่อผู้มีสิทธิ์สอบโดยอัตโนมัติ', 'info'),
      list),
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
      el('button', { class: 'btn', onClick: async (e) => {
        e.target.disabled = true;
        try {
          const ids = [...list.querySelectorAll('input:checked')].map((i) => Number(i.value));
          const res = await api.put(`/exams/${examId}/classrooms`, { classroom_ids: ids });
          toast(res.message, 'success');
          m.close();
          reload();
        } catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
      } }, 'บันทึก'),
    ],
  });
}
