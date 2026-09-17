import { api, download } from '../api.js';
import {
  el, mount, loading, table, badge, toast, modal, field, formValues, confirmDialog,
  promptDialog, thaiDate, empty,
} from '../ui.js';
import { setPageTitle, state } from '../app.js';

const ROLE_LABEL = { admin: 'ผู้ดูแลระบบ', teacher: 'ครูผู้สอน', student: 'นักเรียน' };
const ROLE_COLOR = { admin: 'purple', teacher: 'blue', student: '' };
const STATUS_LABEL = { active: 'ใช้งาน', suspended: 'ถูกระงับ', inactive: 'ไม่ใช้งาน' };

let classrooms = [];

export async function render(root) {
  setPageTitle('จัดการผู้ใช้งาน');
  mount(root, loading());
  classrooms = (await api.get('/classrooms').catch(() => ({ classrooms: [] }))).classrooms;

  const filters = { role: '', classroom_id: '', status: '', q: '' };
  const body = el('div', { id: 'user-table' }, loading());

  const search = el('input', { type: 'search', placeholder: 'ค้นหาชื่อ / เลขประจำตัว...' });
  let searchTimer;
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { filters.q = search.value.trim(); load(); }, 320);
  });

  const roleSelect = el('select', { onChange: (e) => { filters.role = e.target.value; load(); } },
    el('option', { value: '' }, 'ทุกบทบาท'),
    ...Object.entries(ROLE_LABEL).map(([v, l]) => el('option', { value: v }, l)));

  const classSelect = el('select', { onChange: (e) => { filters.classroom_id = e.target.value; load(); } },
    el('option', { value: '' }, 'ทุกห้องเรียน'),
    ...classrooms.map((c) => el('option', { value: c.id }, c.name)));

  const statusSelect = el('select', { onChange: (e) => { filters.status = e.target.value; load(); } },
    el('option', { value: '' }, 'ทุกสถานะ'),
    ...Object.entries(STATUS_LABEL).map(([v, l]) => el('option', { value: v }, l)));

  mount(root,
    el('div', { class: 'toolbar' },
      el('button', { class: 'btn', onClick: () => openEditor(null, load) }, '➕ เพิ่มผู้ใช้'),
      el('button', { class: 'btn secondary', onClick: () => openImport(load) }, '📥 นำเข้าจาก CSV'),
      el('button', { class: 'btn secondary', onClick: () =>
        download(`/users/export/csv${filters.role ? `?role=${filters.role}` : ''}`, 'users.csv')
          .catch((e) => toast(e.message, 'error')) }, '📤 ส่งออก CSV'),
      el('div', { class: 'spacer' }),
      search, roleSelect, classSelect, statusSelect
    ),
    el('div', { class: 'card' }, el('div', { class: 'card-body tight' }, body))
  );

  async function load() {
    mount(body, loading());
    const query = new URLSearchParams(
      Object.entries(filters).filter(([, v]) => v).concat([['limit', '500']])
    ).toString();
    const { users, total } = await api.get(`/users?${query}`);

    mount(body,
      el('div', { class: 'text-sm text-muted', style: { padding: '.5rem .7rem' },
        text: `พบ ${total} รายการ` }),
      table([
        { key: 'name', label: 'ชื่อ-สกุล', render: (u) => el('div', {},
          el('div', { style: { fontWeight: '600' } }, u.full_name,
            u.is_super_admin ? badge(' ผู้ดูแลสูงสุด', 'purple') : null),
          el('div', { class: 'text-xs text-muted', text: `@${u.username}` })) },
        { key: 'role', label: 'บทบาท', align: 'center',
          render: (u) => badge(ROLE_LABEL[u.role], ROLE_COLOR[u.role]) },
        { key: 'code', label: 'รหัส', render: (u) => u.student_code || u.teacher_code || '-' },
        { key: 'classroom_name', label: 'ห้องเรียน/กลุ่มสาระ',
          render: (u) => u.classroom_name || u.department || '-' },
        { key: 'status', label: 'สถานะ', align: 'center', render: (u) => badge(
          STATUS_LABEL[u.status], u.status === 'active' ? 'green' : u.status === 'suspended' ? 'red' : '') },
        { key: 'last_login_at', label: 'เข้าใช้ล่าสุด', render: (u) => thaiDate(u.last_login_at) },
        { key: 'action', label: 'จัดการ', align: 'center', render: (u) => el('div', { class: 'btn-group' },
          el('button', { class: 'btn sm secondary', onClick: () => openEditor(u, load) }, 'แก้ไข'),
          el('button', { class: 'btn sm secondary', title: 'ตั้งรหัสผ่านใหม่',
            onClick: () => resetPassword(u) }, '🔑'),
          u.status === 'active'
            ? el('button', { class: 'btn sm warning', title: 'ระงับการใช้งาน',
                onClick: () => setStatus(u, 'suspended', load) }, '⏸')
            : el('button', { class: 'btn sm success', title: 'คืนสิทธิ์การใช้งาน',
                onClick: () => setStatus(u, 'active', load) }, '▶'),
          el('button', { class: 'btn sm danger', title: 'ลบผู้ใช้',
            onClick: () => remove(u, load) }, '🗑')) },
      ], users, { emptyMessage: 'ไม่พบผู้ใช้ตามเงื่อนไข' })
    );
  }

  await load();
}

async function setStatus(user, status, reload) {
  const label = status === 'active' ? 'คืนสิทธิ์การใช้งาน' : 'ระงับการใช้งาน';
  if (!await confirmDialog(`ต้องการ${label}ของ ${user.full_name} ใช่หรือไม่`,
    { danger: status !== 'active' })) return;
  try {
    await api.post(`/users/${user.id}/status`, { status });
    toast(`${label}เรียบร้อย`, 'success');
    reload();
  } catch (err) { toast(err.message, 'error'); }
}

async function remove(user, reload) {
  if (!await confirmDialog(
    `ต้องการลบผู้ใช้ ${user.full_name} อย่างถาวรใช่หรือไม่ (หากมีประวัติการสอบจะลบไม่ได้)`,
    { danger: true, confirmText: 'ลบถาวร' })) return;
  try {
    await api.del(`/users/${user.id}`);
    toast('ลบผู้ใช้เรียบร้อย', 'success');
    reload();
  } catch (err) { toast(err.message, 'error'); }
}

async function resetPassword(user) {
  const pw = await promptDialog(`รหัสผ่านใหม่ของ ${user.full_name}`, {
    title: 'ตั้งรหัสผ่านใหม่', placeholder: 'เว้นว่างเพื่อให้ระบบสุ่มให้', required: false,
  });
  if (pw === null) return;
  try {
    const res = await api.post(`/users/${user.id}/reset-password`, pw ? { password: pw } : {});
    modal({
      title: 'ตั้งรหัสผ่านใหม่เรียบร้อย',
      body: el('div', {},
        el('p', { text: `รหัสผ่านใหม่ของ ${user.full_name} คือ` }),
        el('div', { class: 'stat-box text-c' },
          el('div', { class: 'v mono', text: res.password })),
        el('p', { class: 'text-sm text-muted', style: { marginTop: '.7rem' },
          text: 'ผู้ใช้จะต้องเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งถัดไป และระบบได้ออกจากระบบทุกอุปกรณ์แล้ว' })),
    });
  } catch (err) { toast(err.message, 'error'); }
}

async function openEditor(user, reload) {
  const isNew = !user;
  const roleField = field({
    name: 'role', label: 'บทบาท', type: 'select', required: true, value: user?.role || 'student',
    disabled: !!user?.is_super_admin,
    options: Object.entries(ROLE_LABEL).map(([value, label]) => ({ value, label })),
  });

  const studentBox = el('div', {},
    field({ name: 'student_code', label: 'เลขประจำตัวนักเรียน', value: user?.student_code || '' }),
    field({ name: 'classroom_id', label: 'ห้องเรียน', type: 'select', value: user?.classroom_id || '',
      options: [{ value: '', label: '— ไม่ระบุ —' },
        ...classrooms.map((c) => ({ value: c.id, label: `${c.name} (${c.grade_level})` }))] })
  );
  const teacherBox = el('div', {},
    field({ name: 'teacher_code', label: 'รหัสครู', value: user?.teacher_code || '' }),
    field({ name: 'department', label: 'กลุ่มสาระการเรียนรู้', type: 'select',
      value: user?.department || '',
      options: [{ value: '', label: '— ไม่ระบุ —' },
        ...(state.constants.learning_areas || []).map((a) => ({ value: a, label: a }))] })
  );

  const form = el('form', {},
    el('div', { class: 'form-row' },
      field({ name: 'username', label: 'ชื่อผู้ใช้', required: true, value: user?.username || '',
        disabled: !isNew, hint: isNew ? 'นักเรียนแนะนำให้ใช้เลขประจำตัว' : 'แก้ไขชื่อผู้ใช้ไม่ได้' }),
      roleField
    ),
    el('div', { class: 'form-row' },
      field({ name: 'prefix', label: 'คำนำหน้า', type: 'select', value: user?.prefix || '',
        options: ['', 'เด็กชาย', 'เด็กหญิง', 'นาย', 'นางสาว', 'นาง'].map((v) => ({ value: v, label: v || '— ไม่ระบุ —' })) }),
      field({ name: 'first_name', label: 'ชื่อ', required: true, value: user?.first_name || '' }),
      field({ name: 'last_name', label: 'นามสกุล', required: true, value: user?.last_name || '' })
    ),
    isNew ? field({ name: 'password', label: 'รหัสผ่านเริ่มต้น', type: 'password', required: true,
      hint: 'อย่างน้อย 8 ตัวอักษร ผู้ใช้จะถูกบังคับให้เปลี่ยนเมื่อเข้าสู่ระบบครั้งแรก' }) : null,
    el('div', { class: 'form-row' },
      field({ name: 'citizen_id', label: 'เลขประจำตัวประชาชน', value: user?.citizen_id || '',
        maxlength: 13, hint: 'ไม่บังคับ แต่ถ้ากรอกต้องถูกต้อง 13 หลัก' }),
      field({ name: 'email', label: 'อีเมล', type: 'email', value: user?.email || '' }),
      field({ name: 'phone', label: 'เบอร์โทรศัพท์', value: user?.phone || '' })
    ),
    studentBox, teacherBox,
    !isNew ? field({ name: 'status', label: 'สถานะการใช้งาน', type: 'select', value: user?.status,
      options: Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })) }) : null
  );

  const syncRole = () => {
    const role = form.querySelector('[name=role]').value;
    studentBox.classList.toggle('hidden', role !== 'student');
    teacherBox.classList.toggle('hidden', role !== 'teacher');
  };
  form.querySelector('[name=role]').addEventListener('change', syncRole);
  syncRole();

  const m = modal({
    title: isNew ? 'เพิ่มผู้ใช้งาน' : `แก้ไข: ${user.full_name}`,
    size: 'wide', body: form,
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
      el('button', { class: 'btn', onClick: async (e) => {
        const values = formValues(form);
        e.target.disabled = true;
        try {
          if (isNew) await api.post('/users', values);
          else await api.put(`/users/${user.id}`, values);
          toast(isNew ? 'เพิ่มผู้ใช้เรียบร้อย' : 'บันทึกข้อมูลเรียบร้อย', 'success');
          m.close();
          reload();
        } catch (err) {
          toast(err.message, 'error');
          e.target.disabled = false;
        }
      } }, isNew ? 'เพิ่มผู้ใช้' : 'บันทึก'),
    ],
  });
}

function openImport(reload) {
  const sample = 'username,prefix,first_name,last_name,classroom,email\n' +
                 '69010001,นาย,สมชาย,ใจดี,ม.4/1,somchai@school.ac.th\n' +
                 '69010002,นางสาว,สมหญิง,รักเรียน,ม.4/1,';

  const textarea = el('textarea', { rows: 10, placeholder: sample, style: { fontFamily: 'monospace' } });
  const fileInput = el('input', { type: 'file', accept: '.csv,text/csv' });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (file) textarea.value = await file.text();
  });

  const form = el('div', {},
    el('div', { class: 'alert info' }, el('span', { class: 'ico', text: 'ℹ️' }),
      el('div', {},
        el('b', { text: 'รูปแบบไฟล์ CSV' }),
        el('div', { class: 'text-sm', text: 'คอลัมน์ที่รองรับ: username, prefix, first_name, last_name, classroom, email, phone, citizen_id, password' }),
        el('div', { class: 'text-sm', text: 'หรือใช้หัวคอลัมน์ภาษาไทย: ชื่อผู้ใช้, คำนำหน้า, ชื่อ, นามสกุล, ห้องเรียน, อีเมล' })
      )),
    el('div', { class: 'form-row' },
      field({ name: 'role', label: 'บทบาทของผู้ใช้ที่นำเข้า', type: 'select', value: 'student',
        options: [{ value: 'student', label: 'นักเรียน' }, { value: 'teacher', label: 'ครูผู้สอน' }] }),
      field({ name: 'default_password', label: 'รหัสผ่านเริ่มต้น', value: 'Exam@1234',
        hint: 'ใช้เมื่อไฟล์ไม่ได้ระบุรหัสผ่าน' })
    ),
    el('div', { class: 'field' }, el('label', { text: 'เลือกไฟล์ CSV' }), fileInput),
    el('div', { class: 'field' }, el('label', { text: 'หรือวางข้อมูล CSV ที่นี่' }), textarea)
  );

  const m = modal({
    title: 'นำเข้าผู้ใช้จากไฟล์ CSV', size: 'wide', body: form,
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
      el('button', { class: 'btn', onClick: async (e) => {
        const csv = textarea.value.trim();
        if (!csv) { toast('กรุณาใส่ข้อมูล CSV', 'warning'); return; }
        e.target.disabled = true;
        try {
          const values = formValues(form);
          const res = await api.post('/users/import', {
            csv, role: values.role, default_password: values.default_password,
          });
          m.close();
          modal({
            title: 'ผลการนำเข้า',
            body: el('div', {},
              el('div', { class: 'alert success' }, el('span', { class: 'ico', text: '✅' }),
                el('div', { text: `นำเข้าสำเร็จ ${res.created} รายการ / ข้าม ${res.skipped} รายการ` })),
              res.errors?.length
                ? el('div', {}, el('b', { text: 'รายการที่มีปัญหา' }),
                    el('ul', { class: 'text-sm' }, res.errors.slice(0, 40).map((x) => el('li', { text: x }))))
                : null),
          });
          reload();
        } catch (err) {
          toast(err.message, 'error');
          e.target.disabled = false;
        }
      } }, 'นำเข้าข้อมูล'),
    ],
  });
}
