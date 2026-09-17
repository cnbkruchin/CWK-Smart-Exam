/**
 * แกนหลักของส่วนหน้าเว็บ : สถานะผู้ใช้ เส้นทาง เมนู และการเชื่อมต่อเวลาจริง
 */
import { api, getToken, setToken, setUnauthorizedHandler, deviceId } from './api.js';
import { el, mount, clear, toast, loading, initials, modal, field, formValues } from './ui.js';

export const state = {
  user: null,
  system: {},
  constants: {},
  socket: null,
  unread: 0,
  route: { name: '', params: {} },
  // หน้าทำข้อสอบใช้พื้นที่เต็มจอ ห้ามวาดโครงหน้าหลักทับ มิฉะนั้นข้อสอบจะหายไป
  fullscreenRoute: false,
};

/* ------------------------------- เส้นทาง ------------------------------- */

const ROUTES = [
  { path: /^\/login$/,                name: 'login',        page: './pages/login.js',        guest: true },
  { path: /^\/$|^\/dashboard$/,       name: 'dashboard',    page: './pages/dashboard.js' },
  { path: /^\/announcements$/,        name: 'announcements',page: './pages/announcements.js' },
  { path: /^\/users$/,                name: 'users',        page: './pages/users.js',        roles: ['admin'] },
  { path: /^\/classrooms$/,           name: 'classrooms',   page: './pages/classrooms.js',   roles: ['admin', 'teacher'] },
  { path: /^\/subjects$/,             name: 'subjects',     page: './pages/subjects.js',     roles: ['admin', 'teacher'] },
  { path: /^\/exams$/,                name: 'exams',        page: './pages/exams.js',        roles: ['admin', 'teacher'] },
  { path: /^\/exams\/(\d+)$/,         name: 'examDetail',   page: './pages/examDetail.js',   roles: ['admin', 'teacher'], keys: ['examId'] },
  { path: /^\/proctor$/,              name: 'proctorList',  page: './pages/proctor.js',      roles: ['admin', 'teacher'] },
  { path: /^\/proctor\/(\d+)$/,       name: 'proctorBoard', page: './pages/proctorBoard.js', roles: ['admin', 'teacher'], keys: ['examId'] },
  { path: /^\/analysis$/,             name: 'analysisList', page: './pages/analysis.js',     roles: ['admin', 'teacher'] },
  { path: /^\/analysis\/(\d+)$/,      name: 'analysisView', page: './pages/analysisView.js', roles: ['admin', 'teacher'], keys: ['examId'] },
  { path: /^\/settings$/,             name: 'settings',     page: './pages/settings.js',     roles: ['admin'] },
  { path: /^\/my-exams$/,             name: 'myExams',      page: './pages/studentExams.js', roles: ['student'] },
  { path: /^\/exam\/(\d+)$/,          name: 'examRoom',     page: './pages/examRoom.js',     roles: ['student'], keys: ['examId'], fullscreen: true },
  { path: /^\/results$/,              name: 'results',      page: './pages/studentResults.js', roles: ['student'] },
  { path: /^\/results\/(\d+)$/,       name: 'resultDetail', page: './pages/studentResults.js', roles: ['student'], keys: ['attemptId'] },
  { path: /^\/profile$/,              name: 'profile',      page: './pages/profile.js' },
];

export function navigate(path, replace = false) {
  if (replace) location.replace(`#${path}`);
  else location.hash = path;
}

function currentPath() {
  return location.hash.replace(/^#/, '') || '/dashboard';
}

function matchRoute(path) {
  for (const route of ROUTES) {
    const m = path.match(route.path);
    if (m) {
      const params = {};
      (route.keys || []).forEach((key, i) => { params[key] = m[i + 1]; });
      return { route, params };
    }
  }
  return null;
}

/* ------------------------------- เมนู ------------------------------- */

const MENU = {
  admin: [
    { section: 'ภาพรวม' },
    { path: '/dashboard', label: 'หน้าหลัก', icon: '🏠' },
    { path: '/announcements', label: 'บอร์ดประกาศ', icon: '📢' },
    { section: 'จัดการข้อมูล' },
    { path: '/users', label: 'ผู้ใช้งาน', icon: '👥' },
    { path: '/classrooms', label: 'ห้องเรียน', icon: '🏫' },
    { path: '/subjects', label: 'รายวิชา', icon: '📚' },
    { section: 'การสอบ' },
    { path: '/exams', label: 'ข้อสอบ', icon: '📝' },
    { path: '/proctor', label: 'คุมสอบ/เฝ้าระวัง', icon: '👁️' },
    { path: '/analysis', label: 'วิเคราะห์ข้อสอบ', icon: '📊' },
    { section: 'ระบบ' },
    { path: '/settings', label: 'ตั้งค่าระบบ', icon: '⚙️' },
  ],
  teacher: [
    { section: 'ภาพรวม' },
    { path: '/dashboard', label: 'หน้าหลัก', icon: '🏠' },
    { path: '/announcements', label: 'บอร์ดประกาศ', icon: '📢' },
    { section: 'การสอน' },
    { path: '/subjects', label: 'รายวิชาของฉัน', icon: '📚' },
    { path: '/classrooms', label: 'ห้องเรียน', icon: '🏫' },
    { section: 'การสอบ' },
    { path: '/exams', label: 'ข้อสอบ', icon: '📝' },
    { path: '/proctor', label: 'คุมสอบ/เฝ้าระวัง', icon: '👁️' },
    { path: '/analysis', label: 'วิเคราะห์ข้อสอบ', icon: '📊' },
  ],
  student: [
    { section: 'เมนู' },
    { path: '/dashboard', label: 'หน้าหลัก', icon: '🏠' },
    { path: '/my-exams', label: 'ตารางสอบของฉัน', icon: '📝' },
    { path: '/results', label: 'ผลการสอบ', icon: '🎯' },
    { path: '/announcements', label: 'บอร์ดประกาศ', icon: '📢' },
  ],
};

const ROLE_LABEL = { admin: 'ผู้ดูแลระบบ', teacher: 'ครูผู้สอน', student: 'นักเรียน' };

function buildSidebar() {
  const items = MENU[state.user.role] || [];
  const path = currentPath();
  return el('aside', { class: 'sidebar', id: 'sidebar' },
    el('div', { class: 'sidebar-brand' },
      el('div', { class: 'logo', text: '📝' }),
      el('div', {},
        el('b', { text: state.system.system_name || 'CWK Smart Exam' }),
        el('small', { text: state.system.school_name || '' })
      )
    ),
    el('nav', {}, items.map((item) => item.section
      ? el('div', { class: 'nav-section', text: item.section })
      : el('a', {
          class: `nav-item ${path === item.path || path.startsWith(`${item.path}/`) ? 'active' : ''}`,
          href: `#${item.path}`,
          onClick: () => document.getElementById('sidebar')?.classList.remove('open'),
        },
        el('span', { class: 'ico', text: item.icon }),
        el('span', { text: item.label })
      )
    )),
    el('div', { class: 'sidebar-footer' },
      el('div', { text: `ปีการศึกษา ${state.system.academic_year || '-'} / ${state.system.semester || '1'}` }),
      el('div', { class: 'text-xs', style: { marginTop: '.3rem' }, text: 'CWK Smart Exam v1.0' })
    )
  );
}

function buildTopbar() {
  const bell = el('button', {
    class: 'btn ghost', title: 'การแจ้งเตือน', style: { position: 'relative' },
    onClick: openNotifications,
  }, '🔔', state.unread
    ? el('span', { class: 'nav-badge', style: { position: 'absolute', top: '-2px', right: '-2px' },
        text: String(state.unread) })
    : null);

  return el('header', { class: 'topbar' },
    el('button', { class: 'menu-toggle', title: 'เมนู',
      onClick: () => document.getElementById('sidebar')?.classList.toggle('open') }, '☰'),
    el('h1', { id: 'page-title', text: '' }),
    el('div', { class: 'spacer' }),
    bell,
    el('div', { class: 'user-chip', onClick: () => navigate('/profile') },
      el('div', { class: 'avatar', text: initials(state.user.full_name) }),
      el('div', { class: 'text-sm', style: { lineHeight: '1.25' } },
        el('div', { style: { fontWeight: '600' }, text: state.user.full_name }),
        el('div', { class: 'text-xs text-muted', text: ROLE_LABEL[state.user.role] })
      )
    ),
    el('button', { class: 'btn secondary sm', onClick: logout, title: 'ออกจากระบบ' }, 'ออกจากระบบ')
  );
}

/** ปรับตัวเลขแจ้งเตือนบนกระดิ่งโดยไม่วาดหน้าใหม่ */
function updateUnreadBadge() {
  if (state.fullscreenRoute) return;
  const bell = document.querySelector('.topbar .btn.ghost');
  if (!bell) return;
  bell.querySelector('.nav-badge')?.remove();
  if (state.unread > 0) {
    bell.append(el('span', {
      class: 'nav-badge',
      style: { position: 'absolute', top: '-2px', right: '-2px' },
      text: String(state.unread),
    }));
  }
}

export function setPageTitle(title) {
  const node = document.getElementById('page-title');
  if (node) node.textContent = title;
  document.title = `${title} — CWK Smart Exam`;
}

/* --------------------------- การแจ้งเตือน --------------------------- */

async function openNotifications() {
  const m = modal({ title: 'การแจ้งเตือน', size: '', body: loading() });
  try {
    const { notifications, unread } = await api.get('/notifications?limit=40');
    state.unread = unread;
    const body = notifications.length
      ? el('div', {}, notifications.map((n) => el('div', {
          class: `ann-item ${n.type}`,
          style: { opacity: n.is_read ? '.65' : '1', cursor: n.link ? 'pointer' : 'default' },
          onClick: async () => {
            await api.post(`/notifications/${n.id}/read`).catch(() => {});
            if (n.link) { m.close(); navigate(n.link.startsWith('/exam/') ? '/my-exams' : n.link); }
          },
        },
          el('h4', { text: n.title }),
          el('div', { class: 'body', text: n.message || '' }),
          el('div', { class: 'meta', text: new Date(n.created_at.replace(' ', 'T') + 'Z').toLocaleString('th-TH') })
        )))
      : el('div', { class: 'empty' }, el('span', { class: 'ico', text: '🔔' }), el('p', { text: 'ไม่มีการแจ้งเตือน' }));

    mount(m.box.querySelector('.modal-body'), body);
    if (unread > 0) {
      await api.post('/notifications/read-all').catch(() => {});
      state.unread = 0;
      updateUnreadBadge();
    }
  } catch (err) {
    mount(m.box.querySelector('.modal-body'), el('div', { class: 'alert danger', text: err.message }));
  }
}

/* --------------------------- เข้า/ออกระบบ --------------------------- */

export async function logout() {
  try { await api.post('/auth/logout'); } catch { /* ignore */ }
  setToken(null);
  state.user = null;
  state.socket?.disconnect();
  state.socket = null;
  navigate('/login', true);
  location.reload();
}

export async function loadSession() {
  if (!getToken()) return false;
  try {
    const data = await api.get('/auth/me');
    state.user = data.user;
    state.system = data.system;
    state.unread = data.unread_notifications || 0;
    const constants = await api.get('/settings/constants').catch(() => ({}));
    state.constants = constants;
    connectSocket();
    return true;
  } catch {
    setToken(null);
    return false;
  }
}

/* --------------------------- เวลาจริง --------------------------- */

function connectSocket() {
  if (state.socket?.connected || typeof io === 'undefined') return;
  state.socket = io({ auth: { token: getToken() }, transports: ['websocket', 'polling'] });

  state.socket.on('notification:new', (payload) => {
    state.unread++;
    updateUnreadBadge();
    toast(payload.message || '', payload.type === 'warning' ? 'warning' : 'info', payload.title);
  });

  state.socket.on('announcement:new', (ann) => {
    toast(ann.title, ann.type === 'urgent' ? 'error' : ann.type === 'warning' ? 'warning' : 'info',
      '📢 ประกาศใหม่');
  });

  state.socket.on('connect_error', (err) => {
    if (err.message === 'session_revoked' || err.message === 'unauthorized') {
      state.socket.disconnect();
    }
  });
}

export function socket() { return state.socket; }

/* --------------------------- การแสดงผลหลัก --------------------------- */

let shellRendered = false;
let currentPageCleanup = null;

function renderShell() {
  if (state.fullscreenRoute) return document.getElementById('page-content');
  const app = document.getElementById('app');
  const existing = document.getElementById('page-content');
  const keep = existing && shellRendered ? existing : null;

  const content = keep || el('main', { class: 'content', id: 'page-content' });
  mount(app,
    el('div', { class: 'layout' }, buildSidebar(), el('div', { class: 'main' }, buildTopbar(), content))
  );
  shellRendered = true;
  return content;
}

async function renderRoute() {
  const path = currentPath();
  const match = matchRoute(path);

  // ยังไม่ได้เข้าสู่ระบบ
  if (!state.user) {
    shellRendered = false;
    const { render } = await import('./pages/login.js');
    const app = document.getElementById('app');
    clear(app);
    render(app);
    return;
  }

  if (!match) { navigate('/dashboard', true); return; }
  const { route, params } = match;

  if (route.guest) { navigate('/dashboard', true); return; }
  if (route.roles && !route.roles.includes(state.user.role)) {
    toast('คุณไม่มีสิทธิ์เข้าถึงหน้านี้', 'error');
    navigate('/dashboard', true);
    return;
  }

  state.route = { name: route.name, params };

  // ล้างการทำงานของหน้าเดิม (ตัวจับเวลา / socket listener)
  try { currentPageCleanup?.(); } catch { /* ignore */ }
  currentPageCleanup = null;

  // หน้าทำข้อสอบใช้พื้นที่เต็มจอ ไม่มีเมนู
  state.fullscreenRoute = !!route.fullscreen;
  if (route.fullscreen) {
    shellRendered = false;
    const app = document.getElementById('app');
    clear(app);
    const mod = await import(route.page);
    currentPageCleanup = await mod.render(app, params);
    return;
  }

  const content = renderShell();
  mount(content, loading());
  try {
    const mod = await import(route.page);
    currentPageCleanup = await mod.render(content, params);
  } catch (err) {
    console.error(err);
    mount(content, el('div', { class: 'alert danger' },
      el('span', { class: 'ico', text: '⛔' }),
      el('div', {},
        el('b', { text: 'เปิดหน้านี้ไม่สำเร็จ' }),
        el('div', { text: err.message })
      )
    ));
  }
}

/* --------------------------- เริ่มต้นระบบ --------------------------- */

setUnauthorizedHandler(() => {
  setToken(null);
  state.user = null;
  if (currentPath() !== '/login') {
    toast('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่', 'warning');
    navigate('/login', true);
    setTimeout(() => location.reload(), 600);
  }
});

window.addEventListener('hashchange', renderRoute);

(async function start() {
  deviceId();
  const ok = await loadSession();
  if (!ok && currentPath() !== '/login') navigate('/login', true);
  await renderRoute();
})();

export { renderShell };
