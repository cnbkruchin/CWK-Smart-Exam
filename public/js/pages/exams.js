import { api } from '../api.js';
import {
  el, mount, loading, table, badge, toast, modal, field, formValues, confirmDialog,
  thaiDateTime, humanDuration, toLocalInput, fromLocalInput, EXAM_STATUS, int,
} from '../ui.js';
import { setPageTitle, state, navigate } from '../app.js';

export async function render(root) {
  setPageTitle('จัดการข้อสอบ');
  mount(root, loading());

  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const filters = { subject_id: params.get('subject') || '', status: '', q: '' };

  const { subjects } = await api.get('/subjects?mine=1').catch(() => ({ subjects: [] }));
  const body = el('div', {}, loading());

  const search = el('input', { type: 'search', placeholder: 'ค้นหาข้อสอบ...' });
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { filters.q = search.value.trim(); load(); }, 300);
  });

  mount(root,
    el('div', { class: 'toolbar' },
      el('button', { class: 'btn', onClick: () => openEditor(null, subjects, load) }, '➕ สร้างข้อสอบใหม่'),
      el('div', { class: 'spacer' }),
      search,
      el('select', { onChange: (e) => { filters.subject_id = e.target.value; load(); } },
        el('option', { value: '' }, 'ทุกรายวิชา'),
        ...subjects.map((s) => el('option', { value: s.id, selected: String(s.id) === filters.subject_id },
          `${s.code} ${s.name}`))),
      el('select', { onChange: (e) => { filters.status = e.target.value; load(); } },
        el('option', { value: '' }, 'ทุกสถานะ'),
        ...Object.entries(EXAM_STATUS).map(([v, o]) => el('option', { value: v }, o.label)))
    ),
    el('div', { class: 'card' }, el('div', { class: 'card-body tight' }, body))
  );

  async function load() {
    mount(body, loading());
    const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
    const { exams } = await api.get(`/exams?${query}`);

    mount(body, table([
      { key: 'title', label: 'ข้อสอบ', render: (e) => el('div', {},
        el('div', { style: { fontWeight: '600' }, text: e.title }),
        el('div', { class: 'text-xs text-muted', text: `${e.subject_code} ${e.subject_name} · ${e.grade_level}` })) },
      { key: 'status', label: 'สถานะ', align: 'center', render: (e) => el('div', {},
        badge(EXAM_STATUS[e.status]?.label || e.status, EXAM_STATUS[e.status]?.color),
        e.window?.is_open ? el('div', { class: 'text-xs', style: { color: 'var(--success)' },
          text: 'เปิดสอบอยู่' }) : null) },
      { key: 'structure', label: 'โครงสร้าง', align: 'center', render: (e) => el('div', { class: 'text-sm' },
        el('div', { text: `${e.total_sets} ชุด × ${e.questions_per_set} ข้อ` }),
        el('div', { class: 'text-xs text-muted',
          text: `คลัง ${e.question_count} ข้อ · ${e.duration_minutes} นาที` })) },
      { key: 'time', label: 'เวลาสอบ', render: (e) => el('div', { class: 'text-sm' },
        el('div', { text: e.start_time ? thaiDateTime(e.start_time) : 'ยังไม่กำหนด' }),
        el('div', { class: 'text-xs text-muted', text: e.end_time ? `ถึง ${thaiDateTime(e.end_time)}` : '' })) },
      { key: 'candidate_count', label: 'ผู้เข้าสอบ', align: 'center', render: (e) => el('div', { class: 'text-sm' },
        el('div', { text: `${int(e.submitted_count)}/${int(e.candidate_count)} คน` }),
        e.active_count ? el('div', { class: 'text-xs', style: { color: 'var(--danger)' },
          text: `กำลังสอบ ${e.active_count}` }) : null) },
      { key: 'result_policy', label: 'การประกาศผล', render: (e) =>
        el('span', { class: 'text-xs', text: e.result_policy_label }) },
      { key: 'action', label: 'จัดการ', align: 'center', render: (e) => el('div', { class: 'btn-group' },
        el('button', { class: 'btn sm', onClick: () => navigate(`/exams/${e.id}`) }, 'จัดการ'),
        ['published', 'running', 'closed'].includes(e.status)
          ? el('button', { class: 'btn sm secondary', onClick: () => navigate(`/proctor/${e.id}`) }, '👁️')
          : null,
        e.submitted_count > 0
          ? el('button', { class: 'btn sm secondary', title: 'วิเคราะห์ข้อสอบ',
              onClick: () => navigate(`/analysis/${e.id}`) }, '📊')
          : null) },
    ], exams, { emptyMessage: 'ยังไม่มีข้อสอบ — เริ่มจากการสร้างข้อสอบใหม่' }));
  }

  await load();
}

/** ฟอร์มสร้าง/แก้ไขข้อสอบ พร้อมการตั้งค่าระบบป้องกันการทุจริต */
export function openEditor(exam, subjects, onDone) {
  const isNew = !exam;
  const c = state.constants;

  const generalTab = el('div', {},
    field({ name: 'title', label: 'ชื่อข้อสอบ', required: true, value: exam?.title || '',
      placeholder: 'เช่น สอบกลางภาค คณิตศาสตร์พื้นฐาน ภาคเรียนที่ 1' }),
    el('div', { class: 'form-row' },
      field({ name: 'subject_id', label: 'รายวิชา', type: 'select', required: true,
        value: exam?.subject_id || '', disabled: !isNew,
        options: [{ value: '', label: '— เลือกรายวิชา —' },
          ...subjects.map((s) => ({ value: s.id, label: `${s.code} ${s.name} (${s.grade_level})` }))] }),
      field({ name: 'exam_type', label: 'ประเภทการสอบ', type: 'select', value: exam?.exam_type || 'midterm',
        options: (c.exam_types || []).map((t) => ({ value: t.value, label: t.label })) })
    ),
    field({ name: 'description', label: 'คำชี้แจง / รายละเอียด', type: 'textarea', rows: 2,
      value: exam?.description || '' }),
    el('fieldset', {}, el('legend', { text: 'โครงสร้างข้อสอบ' }),
      el('div', { class: 'form-row' },
        field({ name: 'total_sets', label: 'จำนวนชุดข้อสอบ', type: 'number', min: 1, max: 26,
          value: exam?.total_sets ?? 1,
          hint: 'สร้างได้สูงสุด 26 ชุด (ชุด ก ข ค ...) แต่ละชุดสลับลำดับข้อและตัวเลือก' }),
        field({ name: 'questions_per_set', label: 'จำนวนข้อสอบต่อชุด', type: 'number', min: 1, max: 500,
          value: exam?.questions_per_set ?? 40,
          hint: 'หากคลังข้อสอบมีมากกว่านี้ ระบบจะสุ่มเลือกให้แต่ละชุด' })
      ),
      el('div', { class: 'form-row' },
        field({ name: 'total_score', label: 'คะแนนเต็ม', type: 'number', min: 1, step: '0.5',
          value: exam?.total_score ?? 100 }),
        field({ name: 'passing_score', label: 'เกณฑ์ผ่าน (คะแนน)', type: 'number', min: 0, step: '0.5',
          value: exam?.passing_score ?? 50 }),
        field({ name: 'duration_minutes', label: 'เวลาสอบ (นาที)', type: 'number', min: 1,
          value: exam?.duration_minutes ?? 60 })
      ),
      el('div', { class: 'form-row' },
        field({ name: 'shuffle_questions', label: 'สลับลำดับข้อสอบ', type: 'checkbox',
          value: exam ? !!exam.shuffle_questions : true }),
        field({ name: 'shuffle_choices', label: 'สลับลำดับตัวเลือก', type: 'checkbox',
          value: exam ? !!exam.shuffle_choices : true }),
        field({ name: 'allow_backward', label: 'ย้อนกลับไปแก้ข้อก่อนหน้าได้', type: 'checkbox',
          value: exam ? !!exam.allow_backward : true })
      )
    ),
    el('fieldset', {}, el('legend', { text: 'กำหนดเวลาสอบ' }),
      el('div', { class: 'form-row' },
        field({ name: 'start_time', label: 'เปิดสอบเมื่อ', type: 'datetime-local',
          value: toLocalInput(exam?.start_time) }),
        field({ name: 'end_time', label: 'ปิดสอบเมื่อ', type: 'datetime-local',
          value: toLocalInput(exam?.end_time) })
      ),
      el('div', { class: 'form-row' },
        field({ name: 'late_join_minutes', label: 'เข้าสอบสายได้ไม่เกิน (นาที)', type: 'number', min: 0,
          value: exam?.late_join_minutes ?? 15,
          hint: 'นับจากเวลาเปิดสอบ ใส่ 0 หากต้องการให้เข้าสอบได้ตลอดช่วงเวลาสอบ' }),
        field({ name: 'max_attempts', label: 'จำนวนครั้งที่สอบได้', type: 'number', min: 1,
          value: exam?.max_attempts ?? 1 })
      )
    )
  );

  const publishAtField = field({ name: 'result_publish_at', label: 'ประกาศผลเมื่อ',
    type: 'datetime-local', value: toLocalInput(exam?.result_publish_at) });

  const resultTab = el('div', {},
    el('div', { class: 'alert info' }, el('span', { class: 'ico', text: 'ℹ️' }),
      el('div', { text: 'กำหนดได้ว่าจะให้นักเรียนเห็นผลสอบทันทีหลังส่งข้อสอบ หรือประกาศตามเวลาที่กำหนด' })),
    field({ name: 'result_policy', label: 'นโยบายการประกาศผล', type: 'select',
      value: exam?.result_policy || 'immediate',
      options: (c.result_policies || []).map((p) => ({ value: p.value, label: p.label })) }),
    publishAtField,
    el('div', { class: 'form-row' },
      field({ name: 'show_score', label: 'แสดงคะแนนที่ได้', type: 'checkbox',
        value: exam ? !!exam.show_score : true }),
      field({ name: 'show_answer_key', label: 'แสดงเฉลยคำตอบหลังประกาศผล', type: 'checkbox',
        value: exam ? !!exam.show_answer_key : false }),
      field({ name: 'show_rank', label: 'แสดงลำดับที่ในกลุ่มผู้สอบ', type: 'checkbox',
        value: exam ? !!exam.show_rank : false })
    )
  );

  const syncPolicy = () => {
    const value = resultTab.querySelector('[name=result_policy]').value;
    publishAtField.classList.toggle('hidden', value !== 'scheduled');
  };
  resultTab.querySelector('[name=result_policy]').addEventListener('change', syncPolicy);
  syncPolicy();

  const securityTab = el('div', {},
    el('div', { class: 'alert warning' }, el('span', { class: 'ico', text: '🛡️' }),
      el('div', {},
        el('b', { text: 'ระบบป้องกันการทุจริตระหว่างสอบ' }),
        el('div', { class: 'text-sm',
          text: 'ระบบจะบันทึกพฤติกรรมเสี่ยงทุกรายการ พร้อมแจ้งเตือนผู้คุมสอบแบบเรียลไทม์' }))),
    el('fieldset', {}, el('legend', { text: 'การควบคุมหน้าจอและการค้นหาข้อมูล' }),
      field({ name: 'require_fullscreen', label: 'บังคับทำข้อสอบในโหมดเต็มหน้าจอ', type: 'checkbox',
        value: exam ? !!exam.require_fullscreen : true,
        hint: 'ออกจากโหมดเต็มหน้าจอจะถูกบันทึกเป็นพฤติกรรมเสี่ยงทันที' }),
      field({ name: 'detect_tab_switch', label: 'ตรวจจับการสลับแท็บ/สลับหน้าจอ', type: 'checkbox',
        value: exam ? !!exam.detect_tab_switch : true }),
      field({ name: 'block_copy_paste', label: 'ห้ามคัดลอก/วางข้อความ', type: 'checkbox',
        value: exam ? !!exam.block_copy_paste : true }),
      field({ name: 'block_right_click', label: 'ปิดการคลิกขวา', type: 'checkbox',
        value: exam ? !!exam.block_right_click : true }),
      field({ name: 'block_devtools', label: 'ปิดกั้นเครื่องมือนักพัฒนาและปุ่มลัดค้นหา', type: 'checkbox',
        value: exam ? !!exam.block_devtools : true,
        hint: 'ครอบคลุม F12, Ctrl+Shift+I/J/C, Ctrl+U, Ctrl+F, Ctrl+P, Ctrl+S, การเปิดแท็บใหม่' }),
      field({ name: 'single_session', label: 'อนุญาตให้เข้าสอบได้ครั้งละ 1 อุปกรณ์', type: 'checkbox',
        value: exam ? !!exam.single_session : true }),
      field({ name: 'watermark', label: 'แสดงลายน้ำชื่อผู้สอบ (ป้องกันการแคปหน้าจอส่งต่อ)',
        type: 'checkbox', value: exam ? !!exam.watermark : true })
    ),
    el('fieldset', {}, el('legend', { text: 'เกณฑ์ลงโทษเมื่อพบพฤติกรรมเสี่ยง' }),
      el('div', { class: 'form-row' },
        field({ name: 'tab_switch_limit', label: 'สลับหน้าจอได้ไม่เกิน (ครั้ง)', type: 'number', min: 0,
          value: exam?.tab_switch_limit ?? 3, hint: 'ใส่ 0 เพื่อไม่จำกัด' }),
        field({ name: 'violation_limit', label: 'คะแนนความเสี่ยงสะสมสูงสุด', type: 'number', min: 0,
          value: exam?.violation_limit ?? 10,
          hint: 'สลับแท็บ 5 / ออกเต็มจอ 5 / เปิด DevTools 8 / วางข้อความ 5 คะแนน' }),
        field({ name: 'on_limit_action', label: 'เมื่อถึงเกณฑ์ให้', type: 'select',
          value: exam?.on_limit_action || 'lock',
          options: [
            { value: 'warn', label: 'เตือนและตั้งข้อสงสัย' },
            { value: 'lock', label: 'ล็อกข้อสอบ รอผู้คุมสอบปลดล็อก' },
            { value: 'submit', label: 'ยุติการสอบและส่งข้อสอบทันที' },
          ] })
      )
    ),
    el('fieldset', {}, el('legend', { text: 'การเฝ้าระวังเพิ่มเติม' }),
      el('div', { class: 'form-row' },
        field({ name: 'webcam_monitor', label: 'ถ่ายภาพจากกล้องเป็นระยะ', type: 'checkbox',
          value: exam ? !!exam.webcam_monitor : false,
          hint: 'ต้องแจ้งนักเรียนล่วงหน้าและขออนุญาตใช้กล้อง' }),
        field({ name: 'webcam_interval', label: 'ถ่ายภาพทุก (วินาที)', type: 'number', min: 15,
          value: exam?.webcam_interval ?? 60 })
      ),
      field({ name: 'ip_allowlist', label: 'จำกัดเครือข่ายที่เข้าสอบได้ (IP ขึ้นต้นด้วย)',
        value: exam?.ip_allowlist || '', placeholder: 'เช่น 10.1., 192.168.',
        hint: 'คั่นหลายค่าด้วยเครื่องหมายจุลภาค เว้นว่างหากไม่จำกัด' }),
      field({ name: 'allow_calculator', label: 'อนุญาตให้ใช้เครื่องคิดเลขในระบบ', type: 'checkbox',
        value: exam ? !!exam.allow_calculator : false }),
      field({ name: 'auto_submit', label: 'ส่งข้อสอบอัตโนมัติเมื่อหมดเวลา', type: 'checkbox',
        value: exam ? !!exam.auto_submit : true })
    )
  );

  const tabs = [
    { label: 'ข้อมูลทั่วไป', node: generalTab },
    { label: 'การประกาศผล', node: resultTab },
    { label: '🛡️ ป้องกันการทุจริต', node: securityTab },
  ];
  const tabBar = el('div', { class: 'tabs' });
  const tabHost = el('div', {});
  tabs.forEach((t, i) => {
    const btn = el('button', { class: `tab ${i === 0 ? 'active' : ''}`, type: 'button',
      onClick: () => {
        tabBar.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
        btn.classList.add('active');
        mount(tabHost, t.node);
      } }, t.label);
    tabBar.append(btn);
  });
  mount(tabHost, tabs[0].node);

  const form = el('form', {}, tabBar, tabHost);

  const m = modal({
    title: isNew ? 'สร้างข้อสอบใหม่' : `แก้ไขข้อสอบ: ${exam.title}`,
    size: 'wide', body: form,
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
      el('button', { class: 'btn', onClick: async (e) => {
        // รวมค่าจากทุกแท็บ (บางแท็บอาจไม่ได้อยู่ใน DOM ขณะนี้)
        const values = {};
        for (const node of [generalTab, resultTab, securityTab]) Object.assign(values, formValues(node));
        if (!values.title?.trim()) { toast('กรุณากรอกชื่อข้อสอบ', 'warning'); return; }
        if (isNew && !values.subject_id) { toast('กรุณาเลือกรายวิชา', 'warning'); return; }
        values.start_time = fromLocalInput(values.start_time);
        values.end_time = fromLocalInput(values.end_time);
        values.result_publish_at = fromLocalInput(values.result_publish_at);

        e.target.disabled = true;
        try {
          const res = isNew
            ? await api.post('/exams', values)
            : await api.put(`/exams/${exam.id}`, values);
          toast(isNew ? 'สร้างข้อสอบเรียบร้อย ขั้นถัดไปคือเพิ่มข้อสอบเข้าคลัง' : 'บันทึกข้อสอบเรียบร้อย',
            'success');
          m.close();
          if (isNew) navigate(`/exams/${res.exam.id}`);
          else onDone?.();
        } catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
      } }, isNew ? 'สร้างข้อสอบ' : 'บันทึก'),
    ],
  });
}
