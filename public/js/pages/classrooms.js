import { api } from '../api.js';
import {
  el, mount, loading, table, badge, toast, modal, field, formValues, confirmDialog, int,
} from '../ui.js';
import { setPageTitle, state } from '../app.js';

export async function render(root) {
  setPageTitle('จัดการห้องเรียน');
  mount(root, loading());
  const isAdmin = state.user.role === 'admin';
  const body = el('div', {}, loading());

  mount(root,
    el('div', { class: 'toolbar' },
      isAdmin ? el('button', { class: 'btn', onClick: () => openEditor(null, load) }, '➕ เพิ่มห้องเรียน') : null,
      el('div', { class: 'spacer' })
    ),
    el('div', { class: 'card' }, el('div', { class: 'card-body tight' }, body))
  );

  async function load() {
    mount(body, loading());
    const [{ classrooms }, { users: teachers }] = await Promise.all([
      api.get('/classrooms'),
      api.get('/users?role=teacher&limit=300').catch(() => ({ users: [] })),
    ]);
    window.__teachers = teachers;

    mount(body, table([
      { key: 'name', label: 'ห้องเรียน', render: (c) => el('div', {},
        el('div', { style: { fontWeight: '700' }, text: c.name }),
        el('div', { class: 'text-xs text-muted', text: `ปีการศึกษา ${c.academic_year} ภาคเรียนที่ ${c.semester}` })) },
      { key: 'grade_level', label: 'ระดับชั้น', align: 'center', render: (c) => badge(c.grade_level, 'blue') },
      { key: 'homeroom_teacher_name', label: 'ครูที่ปรึกษา', render: (c) => c.homeroom_teacher_name || '-' },
      { key: 'student_count', label: 'จำนวนนักเรียน', align: 'right',
        render: (c) => `${int(c.student_count)} / ${int(c.capacity)}` },
      { key: 'action', label: 'จัดการ', align: 'center', render: (c) => el('div', { class: 'btn-group' },
        el('button', { class: 'btn sm secondary', onClick: () => viewStudents(c) }, 'ดูรายชื่อ'),
        isAdmin ? el('button', { class: 'btn sm secondary', onClick: () => openEditor(c, load) }, 'แก้ไข') : null,
        isAdmin ? el('button', { class: 'btn sm danger', onClick: async () => {
          if (!await confirmDialog(`ต้องการลบห้องเรียน ${c.name} ใช่หรือไม่`, { danger: true })) return;
          try {
            await api.del(`/classrooms/${c.id}`);
            toast('ลบห้องเรียนเรียบร้อย', 'success');
            load();
          } catch (err) { toast(err.message, 'error'); }
        } }, '🗑') : null) },
    ], classrooms, { emptyMessage: 'ยังไม่มีห้องเรียน' }));
  }

  await load();
}

async function viewStudents(classroom) {
  const m = modal({ title: `รายชื่อนักเรียน ${classroom.name}`, size: 'wide', body: loading() });
  const { students } = await api.get(`/classrooms/${classroom.id}`);
  mount(m.box.querySelector('.modal-body'), table([
    { key: 'no', label: 'ที่', align: 'center', render: (s, i) => i + 1, width: '48px' },
    { key: 'student_code', label: 'เลขประจำตัว' },
    { key: 'name', label: 'ชื่อ-สกุล',
      render: (s) => `${s.prefix || ''}${s.first_name} ${s.last_name}` },
    { key: 'status', label: 'สถานะ', align: 'center', render: (s) =>
      badge(s.status === 'active' ? 'ใช้งาน' : 'ระงับ', s.status === 'active' ? 'green' : 'red') },
  ], students, { emptyMessage: 'ยังไม่มีนักเรียนในห้องนี้' }));
}

function openEditor(classroom, reload) {
  const isNew = !classroom;
  const teachers = window.__teachers || [];

  const form = el('form', {},
    el('div', { class: 'form-row' },
      field({ name: 'name', label: 'ชื่อห้องเรียน', required: true, value: classroom?.name || '',
        placeholder: 'เช่น ม.4/1' }),
      field({ name: 'grade_level', label: 'ระดับชั้น', type: 'select', required: true,
        value: classroom?.grade_level || 'ม.1',
        options: (state.constants.grade_levels || ['ม.1','ม.2','ม.3','ม.4','ม.5','ม.6'])
          .map((g) => ({ value: g, label: g })) }),
      field({ name: 'room_no', label: 'ห้องที่', type: 'number', min: 1, value: classroom?.room_no || 1 })
    ),
    el('div', { class: 'form-row' },
      field({ name: 'academic_year', label: 'ปีการศึกษา (พ.ศ.)', required: true,
        value: classroom?.academic_year || state.constants.current_academic_year || '' }),
      field({ name: 'semester', label: 'ภาคเรียน', type: 'select', value: classroom?.semester || 1,
        options: [{ value: 1, label: 'ภาคเรียนที่ 1' }, { value: 2, label: 'ภาคเรียนที่ 2' }] }),
      field({ name: 'capacity', label: 'ความจุ (คน)', type: 'number', min: 1,
        value: classroom?.capacity || 40 })
    ),
    field({ name: 'homeroom_teacher_id', label: 'ครูที่ปรึกษา', type: 'select',
      value: classroom?.homeroom_teacher_id || '',
      options: [{ value: '', label: '— ไม่ระบุ —' },
        ...teachers.map((t) => ({ value: t.id, label: t.full_name }))] }),
    field({ name: 'note', label: 'หมายเหตุ', type: 'textarea', rows: 2, value: classroom?.note || '' })
  );

  const m = modal({
    title: isNew ? 'เพิ่มห้องเรียน' : `แก้ไขห้องเรียน ${classroom.name}`,
    size: 'wide', body: form,
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
      el('button', { class: 'btn', onClick: async (e) => {
        e.target.disabled = true;
        try {
          const values = formValues(form);
          if (isNew) await api.post('/classrooms', values);
          else await api.put(`/classrooms/${classroom.id}`, values);
          toast('บันทึกห้องเรียนเรียบร้อย', 'success');
          m.close();
          reload();
        } catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
      } }, 'บันทึก'),
    ],
  });
}
