import { api, setToken, deviceId } from '../api.js';
import { el, toast, field } from '../ui.js';
import { loadSession, navigate, connectionBadge } from '../app.js';
import * as offline from '../offline.js';

export function render(root) {
  const messageBox = el('div', {});
  const submitBtn = el('button', { class: 'btn lg block', type: 'submit' }, 'เข้าสู่ระบบ');

  const form = el('form', { class: 'login-form' },
    field({ name: 'username', label: 'ชื่อผู้ใช้ / เลขประจำตัวนักเรียน', required: true,
            placeholder: 'กรอกชื่อผู้ใช้' }),
    field({ name: 'password', label: 'รหัสผ่าน', type: 'password', required: true,
            placeholder: 'กรอกรหัสผ่าน' }),
    messageBox,
    submitBtn
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = form.querySelector('[name=username]').value.trim();
    const password = form.querySelector('[name=password]').value;
    if (!username || !password) {
      toast('กรุณากรอกชื่อผู้ใช้และรหัสผ่าน', 'warning');
      return;
    }
    submitBtn.disabled = true;
    submitBtn.textContent = 'กำลังเข้าสู่ระบบ...';
    messageBox.textContent = '';
    try {
      const data = await api.post('/auth/login', { username, password, device_id: deviceId() });
      setToken(data.token);
      await loadSession();
      if (data.user.must_change_pw) {
        toast('กรุณาเปลี่ยนรหัสผ่านก่อนใช้งานระบบ', 'warning', 'ความปลอดภัย');
        navigate('/profile');
      } else {
        navigate('/dashboard');
      }
      location.reload();
    } catch (err) {
      const offlineNow = err.status === 0 || !offline.isOnline();
      messageBox.replaceChildren(el('div', { class: `alert ${offlineNow ? 'warning' : 'danger'}` },
        el('span', { class: 'ico', text: offlineNow ? '📡' : '⛔' }),
        el('div', {},
          el('div', { text: offlineNow
            ? 'ไม่ได้เชื่อมต่ออินเทอร์เน็ต จึงเข้าสู่ระบบไม่ได้'
            : err.message }),
          offlineNow
            ? el('div', { class: 'text-sm', style: { marginTop: '.3rem' },
                text: 'หากกำลังทำข้อสอบค้างอยู่ คำตอบยังถูกเก็บไว้ในเครื่องและจะส่งให้เมื่อกลับมาออนไลน์' })
            : null)));
      submitBtn.disabled = false;
      submitBtn.textContent = 'เข้าสู่ระบบ';
    }
  });

  const card = el('div', { class: 'login-card' },
    el('div', { style: { display: 'flex', justifyContent: 'center', marginBottom: '.6rem' } },
      connectionBadge()),
    el('div', { class: 'login-logo', text: '📝' }),
    el('h2', { text: 'CWK Smart Exam' }),
    el('p', { class: 'sub', id: 'school-name', text: 'ระบบทดสอบออนไลน์' }),
    form,
    el('div', { class: 'login-help' },
      el('div', { text: '• นักเรียนเข้าสู่ระบบด้วยเลขประจำตัวนักเรียน' }),
      el('div', { text: '• หากลืมรหัสผ่าน กรุณาติดต่อครูประจำชั้นหรือผู้ดูแลระบบ' }),
      el('div', { style: { marginTop: '.5rem' },
        text: '• ระหว่างสอบ ระบบจะตรวจจับการสลับหน้าจอและพฤติกรรมเสี่ยงทุจริต' })
    )
  );

  root.append(el('div', { class: 'login-page' }, card));

  api.get('/settings/public').then((s) => {
    const node = document.getElementById('school-name');
    if (node && s.school_name) {
      node.textContent = `${s.school_name} · ปีการศึกษา ${s.academic_year}`;
    }
  }).catch(() => {});

  setTimeout(() => form.querySelector('[name=username]')?.focus(), 80);
}
