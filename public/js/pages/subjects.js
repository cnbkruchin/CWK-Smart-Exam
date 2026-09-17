import { api } from '../api.js';
import {
  el, mount, loading, table, badge, toast, modal, field, formValues, confirmDialog, num,
} from '../ui.js';
import { setPageTitle, state, navigate } from '../app.js';

let cache = { teachers: [], classrooms: [] };

export async function render(root) {
  setPageTitle(state.user.role === 'teacher' ? 'รายวิชาของฉัน' : 'จัดการรายวิชา');
  mount(root, loading());

  const [{ users: teachers }, { classrooms }] = await Promise.all([
    api.get('/users?role=teacher&limit=300').catch(() => ({ users: [] })),
    api.get('/classrooms').catch(() => ({ classrooms: [] })),
  ]);
  cache = { teachers, classrooms };

  const body = el('div', {}, loading());
  const filters = { grade_level: '', learning_area: '', mine: state.user.role === 'teacher' ? '1' : '' };

  mount(root,
    el('div', { class: 'toolbar' },
      el('button', { class: 'btn', onClick: () => openEditor(null, load) }, '➕ ลงทะเบียนรายวิชา'),
      el('div', { class: 'spacer' }),
      state.user.role === 'teacher'
        ? el('label', { class: 'checkbox' },
            el('input', { type: 'checkbox', checked: true,
              onChange: (e) => { filters.mine = e.target.checked ? '1' : ''; load(); } }),
            el('span', { text: 'เฉพาะวิชาที่ฉันสอน' }))
        : null,
      el('select', { onChange: (e) => { filters.grade_level = e.target.value; load(); } },
        el('option', { value: '' }, 'ทุกระดับชั้น'),
        ...(state.constants.grade_levels || []).map((g) => el('option', { value: g }, g))),
      el('select', { onChange: (e) => { filters.learning_area = e.target.value; load(); } },
        el('option', { value: '' }, 'ทุกกลุ่มสาระ'),
        ...(state.constants.learning_areas || []).map((a) => el('option', { value: a }, a)))
    ),
    el('div', { class: 'card' }, el('div', { class: 'card-body tight' }, body))
  );

  async function load() {
    mount(body, loading());
    const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
    const { subjects } = await api.get(`/subjects?${query}`);
    mount(body, table([
      { key: 'code', label: 'รหัสวิชา', render: (s) => el('b', { text: s.code }) },
      { key: 'name', label: 'ชื่อวิชา', render: (s) => el('div', {},
        el('div', { style: { fontWeight: '600' }, text: s.name }),
        el('div', { class: 'text-xs text-muted', text: s.learning_area || '-' })) },
      { key: 'grade_level', label: 'ระดับชั้น', align: 'center', render: (s) => badge(s.grade_level, 'blue') },
      { key: 'credit', label: 'หน่วยกิต', align: 'right', render: (s) => num(s.credit, 1) },
      { key: 'default_question_count', label: 'จำนวนข้อสอบมาตรฐาน', align: 'right',
        render: (s) => `${s.default_question_count} ข้อ / ${s.default_duration} นาที` },
      { key: 'teacher_names', label: 'ครูผู้สอน', render: (s) => s.teacher_names || '-' },
      { key: 'classroom_names', label: 'ห้องเรียนที่เรียน', render: (s) => s.classroom_names || '-' },
      { key: 'exam_count', label: 'ข้อสอบ', align: 'center', render: (s) =>
        badge(`${s.exam_count} ฉบับ`, s.exam_count ? 'green' : '') },
      { key: 'action', label: 'จัดการ', align: 'center', render: (s) => el('div', { class: 'btn-group' },
        el('button', { class: 'btn sm', onClick: () => navigate(`/exams?subject=${s.id}`) }, 'ข้อสอบ'),
        el('button', { class: 'btn sm secondary', onClick: () => openEditor(s, load) }, 'แก้ไข'),
        state.user.role === 'admin'
          ? el('button', { class: 'btn sm danger', onClick: async () => {
              if (!await confirmDialog(`ต้องการลบรายวิชา ${s.code} ${s.name} ใช่หรือไม่`, { danger: true })) return;
              try {
                await api.del(`/subjects/${s.id}`);
                toast('ลบรายวิชาเรียบร้อย', 'success');
                load();
              } catch (err) { toast(err.message, 'error'); }
            } }, '🗑')
          : null) },
    ], subjects, { emptyMessage: 'ยังไม่มีรายวิชา' }));
  }

  await load();
}

async function openEditor(subject, reload) {
  const isNew = !subject;
  let selectedTeachers = [];
  let selectedClassrooms = [];

  if (subject) {
    const detail = await api.get(`/subjects/${subject.id}`);
    selectedTeachers = detail.teachers.map((t) => t.id);
    selectedClassrooms = detail.classrooms.map((c) => c.id);
  }

  const teacherBox = el('div', { class: 'card-body tight',
    style: { maxHeight: '180px', overflowY: 'auto', border: '1px solid var(--border)',
             borderRadius: 'var(--radius-sm)' } },
    cache.teachers.map((t) => el('label', { class: 'checkbox' },
      el('input', { type: 'checkbox', value: t.id, checked: selectedTeachers.includes(t.id) }),
      el('span', { text: `${t.full_name}${t.department ? ` (${t.department})` : ''}` })))
  );

  const classroomBox = el('div', { class: 'card-body tight',
    style: { maxHeight: '180px', overflowY: 'auto', border: '1px solid var(--border)',
             borderRadius: 'var(--radius-sm)' } },
    cache.classrooms.map((c) => el('label', { class: 'checkbox' },
      el('input', { type: 'checkbox', value: c.id, checked: selectedClassrooms.includes(c.id) }),
      el('span', { text: `${c.name} (${c.grade_level}) — ${c.student_count} คน` })))
  );

  const form = el('form', {},
    el('div', { class: 'form-row' },
      field({ name: 'code', label: 'รหัสวิชา', required: true, value: subject?.code || '',
        placeholder: 'เช่น ค31101' }),
      field({ name: 'name', label: 'ชื่อวิชา', required: true, value: subject?.name || '' })
    ),
    el('div', { class: 'form-row' },
      field({ name: 'learning_area', label: 'กลุ่มสาระการเรียนรู้', type: 'select',
        value: subject?.learning_area || '',
        options: [{ value: '', label: '— ไม่ระบุ —' },
          ...(state.constants.learning_areas || []).map((a) => ({ value: a, label: a }))] }),
      field({ name: 'grade_level', label: 'ระดับชั้น', type: 'select', required: true,
        value: subject?.grade_level || 'ม.4',
        options: (state.constants.grade_levels || []).map((g) => ({ value: g, label: g })) }),
      field({ name: 'credit', label: 'หน่วยกิต', type: 'number', step: '0.5', min: 0,
        value: subject?.credit ?? 1 })
    ),
    el('div', { class: 'form-row' },
      field({ name: 'academic_year', label: 'ปีการศึกษา (พ.ศ.)', required: true,
        value: subject?.academic_year || state.constants.current_academic_year || '' }),
      field({ name: 'semester', label: 'ภาคเรียน', type: 'select', value: subject?.semester || 1,
        options: [{ value: 1, label: 'ภาคเรียนที่ 1' }, { value: 2, label: 'ภาคเรียนที่ 2' }] }),
      field({ name: 'hours_per_week', label: 'คาบ/สัปดาห์', type: 'number', min: 1,
        value: subject?.hours_per_week ?? 2 })
    ),
    el('fieldset', {}, el('legend', { text: 'ค่ามาตรฐานของข้อสอบในรายวิชานี้' }),
      el('div', { class: 'form-row' },
        field({ name: 'default_question_count', label: 'จำนวนข้อสอบ (ข้อ)', type: 'number', min: 1, max: 500,
          value: subject?.default_question_count ?? 40,
          hint: 'ใช้เป็นค่าตั้งต้นเมื่อสร้างข้อสอบของวิชานี้' }),
        field({ name: 'default_duration', label: 'เวลาสอบ (นาที)', type: 'number', min: 1,
          value: subject?.default_duration ?? 60 })
      )
    ),
    el('div', { class: 'form-row' },
      el('div', { class: 'field' }, el('label', { text: 'ครูผู้สอน' }), teacherBox),
      el('div', { class: 'field' }, el('label', { text: 'ห้องเรียนที่เรียนวิชานี้' }), classroomBox)
    ),
    field({ name: 'description', label: 'คำอธิบายรายวิชา', type: 'textarea', rows: 2,
      value: subject?.description || '' })
  );

  const m = modal({
    title: isNew ? 'ลงทะเบียนรายวิชาใหม่' : `แก้ไขรายวิชา ${subject.code}`,
    size: 'wide', body: form,
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
      el('button', { class: 'btn', onClick: async (e) => {
        e.target.disabled = true;
        try {
          const values = formValues(form);
          values.teacher_ids = [...teacherBox.querySelectorAll('input:checked')].map((i) => Number(i.value));
          values.classroom_ids = [...classroomBox.querySelectorAll('input:checked')].map((i) => Number(i.value));
          if (isNew) await api.post('/subjects', values);
          else await api.put(`/subjects/${subject.id}`, values);
          toast(isNew ? 'ลงทะเบียนรายวิชาเรียบร้อย' : 'บันทึกรายวิชาเรียบร้อย', 'success');
          m.close();
          reload();
        } catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
      } }, 'บันทึก'),
    ],
  });
}
