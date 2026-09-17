import { api } from '../api.js';
import { el, mount, field, formValues, toast, loading, table, badge, thaiDateTime, timeAgo } from '../ui.js';
import { state, setPageTitle, logout } from '../app.js';

const ROLE_LABEL = { admin: 'ผู้ดูแลระบบ', teacher: 'ครูผู้สอน', student: 'นักเรียน' };

export async function render(root) {
  setPageTitle('ข้อมูลส่วนตัว');
  mount(root, loading());
  const { user } = await api.get('/auth/me');

  const pwForm = el('form', {},
    field({ name: 'current_password', label: 'รหัสผ่านเดิม', type: 'password', required: true }),
    field({ name: 'new_password', label: 'รหัสผ่านใหม่', type: 'password', required: true,
            hint: 'อย่างน้อย 8 ตัวอักษร ควรผสมตัวอักษรและตัวเลข' }),
    field({ name: 'confirm_password', label: 'ยืนยันรหัสผ่านใหม่', type: 'password', required: true })
  );

  const changeBtn = el('button', { class: 'btn', onClick: async () => {
    const v = formValues(pwForm);
    if (!v.current_password || !v.new_password) { toast('กรุณากรอกข้อมูลให้ครบ', 'warning'); return; }
    if (v.new_password !== v.confirm_password) { toast('รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน', 'error'); return; }
    changeBtn.disabled = true;
    try {
      await api.post('/auth/change-password', {
        current_password: v.current_password, new_password: v.new_password,
      });
      toast('เปลี่ยนรหัสผ่านเรียบร้อย ระบบได้ออกจากระบบอุปกรณ์อื่นทั้งหมดแล้ว', 'success');
      pwForm.reset();
    } catch (err) {
      toast(err.message, 'error');
    } finally { changeBtn.disabled = false; }
  } }, 'เปลี่ยนรหัสผ่าน');

  const info = (label, value) => el('div', { class: 'field' },
    el('label', { text: label }), el('div', { style: { fontWeight: '600' }, text: value || '-' }));

  const sessionsCard = el('div', { class: 'card' },
    el('div', { class: 'card-head' }, el('h3', { text: '🔐 อุปกรณ์ที่เข้าสู่ระบบ' }),
      el('div', { class: 'spacer' }),
      el('button', { class: 'btn sm danger', onClick: async () => {
        await api.post('/auth/logout-all');
        toast('ออกจากระบบทุกอุปกรณ์แล้ว', 'success');
        setTimeout(logout, 900);
      } }, 'ออกจากระบบทุกอุปกรณ์')),
    el('div', { class: 'card-body tight', id: 'sessions-body' }, loading())
  );

  mount(root,
    user.must_change_pw ? el('div', { class: 'alert warning' },
      el('span', { class: 'ico', text: '⚠️' }),
      el('div', { text: 'ระบบกำหนดให้คุณเปลี่ยนรหัสผ่านก่อนใช้งาน กรุณาตั้งรหัสผ่านใหม่ด้านล่าง' })) : null,
    el('div', { class: 'grid cols-2' },
      el('div', { class: 'card' },
        el('div', { class: 'card-head' }, el('h3', { text: '👤 ข้อมูลผู้ใช้' })),
        el('div', { class: 'card-body' },
          info('ชื่อ-สกุล', user.full_name),
          info('ชื่อผู้ใช้', user.username),
          info('บทบาท', ROLE_LABEL[user.role]),
          user.student_code ? info('เลขประจำตัวนักเรียน', user.student_code) : null,
          user.teacher_code ? info('รหัสครู', user.teacher_code) : null,
          user.classroom ? info('ห้องเรียน', `${user.classroom.name} (${user.classroom.grade_level})`) : null,
          user.department ? info('กลุ่มสาระการเรียนรู้', user.department) : null,
          info('อีเมล', user.email),
          info('เบอร์โทรศัพท์', user.phone)
        )
      ),
      el('div', { class: 'card' },
        el('div', { class: 'card-head' }, el('h3', { text: '🔑 เปลี่ยนรหัสผ่าน' })),
        el('div', { class: 'card-body' }, pwForm, changeBtn)
      )
    ),
    sessionsCard
  );

  api.get('/auth/sessions').then(({ sessions, current_token_id: current }) => {
    mount(document.getElementById('sessions-body'), table([
      { key: 'device_id', label: 'อุปกรณ์', render: (r) => el('div', {},
        el('div', { class: 'text-sm mono', text: (r.device_id || '-').slice(0, 20) }),
        el('div', { class: 'text-xs text-muted', text: (r.user_agent || '').slice(0, 60) })) },
      { key: 'ip_address', label: 'ที่อยู่ IP' },
      { key: 'last_seen', label: 'ใช้งานล่าสุด', render: (r) => timeAgo(r.last_seen) },
      { key: 'status', label: 'สถานะ', align: 'center', render: (r) => r.revoked
        ? badge('ยกเลิกแล้ว', 'red') : badge('ใช้งานอยู่', 'green') },
    ], sessions.slice(0, 10), { emptyMessage: 'ไม่มีข้อมูล' }));
  }).catch(() => {});
}
