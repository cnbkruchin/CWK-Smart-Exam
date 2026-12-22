/**
 * แกนหลักของส่วนหน้าเว็บ : สถานะผู้ใช้ เส้นทาง เมนู และการเชื่อมต่อเวลาจริง
 */
import { api, getToken, setToken, setUnauthorizedHandler, deviceId } from './api.js';
import { el, mount, clear, toast, loading, initials, modal, field, formValues, table, timeAgo } from './ui.js';
import * as offline from './offline.js';

export const state = {
  user: null,
  system: {},
  constants: {},
  socket: null,
  unread: 0,
  route: { name: '', params: {} },
  // หน้าทำข้อสอบใช้พื้นที่เต็มจอ ห้ามวาดโครงหน้าหลักทับ มิฉะนั้นข้อสอบจะหายไป
  fullscreenRoute: false,
  connection: { online: true, pending: 0, checking: false },
  installPrompt: null,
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
    connectionBadge(),
    installButton(),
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

/* ------------------------------ ติดตั้งเป็นแอป ------------------------------ */

/** ปุ่มติดตั้งแอป จะแสดงเฉพาะเมื่อเบราว์เซอร์รองรับและยังไม่ได้ติดตั้ง */
function installButton() {
  if (!state.installPrompt) return null;
  return el('button', {
    class: 'btn secondary sm', title: 'ติดตั้งเป็นแอปบนอุปกรณ์',
    onClick: async () => {
      const prompt = state.installPrompt;
      if (!prompt) return;
      state.installPrompt = null;
      prompt.prompt();
      const choice = await prompt.userChoice.catch(() => null);
      if (choice?.outcome === 'accepted') {
        toast('ติดตั้งแอปเรียบร้อย เปิดใช้งานได้จากหน้าจอหลักของอุปกรณ์', 'success');
      }
      renderShell();
    },
  }, '⬇️ ติดตั้งแอป');
}

/** ลงทะเบียน service worker และเฝ้าดูการอัปเดตเวอร์ชัน */
async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });

    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        // มีเวอร์ชันใหม่พร้อมใช้งาน และเคยติดตั้งไว้แล้ว
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          toast('มีระบบเวอร์ชันใหม่ กดเพื่อโหลดใหม่', 'info', 'อัปเดตระบบ', 12000)
            .addEventListener('click', () => {
              worker.postMessage('skip-waiting');
              location.reload();
            });
        }
      });
    });
  } catch (err) {
    console.warn('[pwa] ลงทะเบียน service worker ไม่สำเร็จ:', err.message);
  }
}

/* --------------------------- สถานะออนไลน์/ออฟไลน์ --------------------------- */

/** สร้างป้ายแสดงสถานะการเชื่อมต่อ */
export function connectionBadge({ compact = false } = {}) {
  const node = el('button', {
    class: 'conn-badge', id: compact ? null : 'conn-badge',
    title: 'สถานะการเชื่อมต่อ — กดเพื่อดูรายละเอียด',
    onClick: openConnectionPanel,
  });
  paintConnectionBadge(node, state.connection, compact);
  return node;
}

function paintConnectionBadge(node, conn, compact = false) {
  if (!node) return;
  const { online, pending, checking } = conn;
  node.className = `conn-badge ${online ? 'online' : 'offline'}${checking ? ' checking' : ''}`;
  const label = online
    ? (pending > 0 ? `กำลังส่งข้อมูล ${pending}` : 'ออนไลน์')
    : (pending > 0 ? `ออฟไลน์ · ค้าง ${pending}` : 'ออฟไลน์');
  node.replaceChildren(
    el('span', { class: 'conn-dot' }),
    compact ? null : el('span', { class: 'conn-text', text: label })
  );
  node.setAttribute('aria-label', label);
}

/** อัปเดตป้ายสถานะทุกจุดบนหน้าจอโดยไม่วาดหน้าใหม่ */
function paintAllConnectionBadges() {
  for (const node of document.querySelectorAll('.conn-badge')) {
    paintConnectionBadge(node, state.connection, node.id !== 'conn-badge');
  }
}

/** หน้าต่างรายละเอียดสถานะการเชื่อมต่อ */
async function openConnectionPanel() {
  const { online, pending } = state.connection;
  const body = el('div', {});

  const render = async () => {
    const items = await offline.queuedItems().catch(() => []);
    const kinds = items.reduce((acc, i) => {
      acc[i.kind] = (acc[i.kind] || 0) + 1;
      return acc;
    }, {});
    const kindLabel = { answer: 'คำตอบข้อสอบ', violation: 'บันทึกพฤติกรรมระหว่างสอบ', other: 'อื่น ๆ' };

    mount(body,
      el('div', { class: `alert ${online ? 'success' : 'warning'}` },
        el('span', { class: 'ico', text: online ? '🟢' : '📡' }),
        el('div', {},
          el('b', { text: online ? 'เชื่อมต่อเซิร์ฟเวอร์ได้ตามปกติ' : 'ขณะนี้ออฟไลน์' }),
          el('div', { class: 'text-sm', text: online
            ? 'ข้อมูลทุกอย่างถูกบันทึกขึ้นเซิร์ฟเวอร์ทันที'
            : 'ระบบยังใช้งานต่อได้ ข้อมูลจะถูกเก็บไว้ในเครื่องและส่งให้อัตโนมัติเมื่อกลับมาออนไลน์' }))),

      items.length
        ? el('div', {},
            el('h4', { text: `ข้อมูลที่รอส่ง ${items.length} รายการ` }),
            table([
              { key: 'kind', label: 'ประเภท', render: (i) => kindLabel[i.kind] || i.kind },
              { key: 'count', label: 'จำนวน', align: 'right',
                render: (i) => kinds[i.kind] },
            ], Object.keys(kinds).map((k) => ({ kind: k }))),
            el('div', { class: 'text-xs text-muted', style: { marginTop: '.4rem' },
              text: `รายการเก่าสุดเมื่อ ${timeAgo(items[0]?.queued_at)}` }))
        : el('p', { class: 'text-muted text-c', text: 'ไม่มีข้อมูลค้างส่ง' }),

      state.user?.role === 'admin' ? el('div', { id: 'cloud-box' }, loading('กำลังตรวจสถานะคลาวด์...')) : null
    );

    if (state.user?.role === 'admin') {
      try {
        const cloud = await api.get('/cloud/status');
        const sync = cloud.database_sync;
        mount(document.getElementById('cloud-box'),
          el('h4', { text: '☁️ การสำรองข้อมูลขึ้นคลาวด์' }),
          table([
            { key: 'k', label: 'รายการ' },
            { key: 'v', label: 'สถานะ' },
          ], [
            { k: 'สำรองขึ้น Firestore', v: sync.enabled ? (sync.online === false ? 'เปิดอยู่ แต่ติดต่อคลาวด์ไม่ได้' : 'เปิดใช้งาน') : 'ปิดอยู่' },
            { k: 'โครงการ Google Cloud', v: cloud.credentials.project_id || 'ยังไม่ได้ตั้งค่า' },
            { k: 'ข้อมูลรอสำรอง', v: `${sync.pending} รายการ` },
            { k: 'สำรองล่าสุด', v: sync.last_sync_at ? timeAgo(sync.last_sync_at) : 'ยังไม่เคย' },
            { k: 'ที่เก็บไฟล์', v: `${cloud.storage.label}${cloud.storage.ok ? '' : ' (ติดต่อไม่ได้)'}` },
          ]));
      } catch {
        mount(document.getElementById('cloud-box'),
          el('p', { class: 'text-muted', text: 'ดึงสถานะคลาวด์ไม่สำเร็จ' }));
      }
    }
  };

  const m = modal({
    title: '📡 สถานะการเชื่อมต่อ',
    body,
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ปิด'),
      el('button', { class: 'btn', onClick: async (e) => {
        e.target.disabled = true;
        e.target.textContent = 'กำลังตรวจสอบ...';
        await offline.checkConnection();
        if (offline.isOnline()) await offline.flush();
        await render();
        e.target.disabled = false;
        e.target.textContent = 'ตรวจสอบและส่งข้อมูลที่ค้าง';
      } }, 'ตรวจสอบและส่งข้อมูลที่ค้าง'),
    ],
  });
  await render();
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
  // เริ่มด้วย polling แล้วให้ Socket.IO ยกระดับเป็น WebSocket เองเมื่อทำได้
  // จำเป็นเมื่อให้บริการผ่าน Firebase Hosting ซึ่งไม่รองรับ WebSocket
  state.socket = io({
    auth: { token: getToken() },
    transports: ['polling', 'websocket'],
    upgrade: true,
  });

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

/** เฝ้าดูสถานะการเชื่อมต่อ และส่งข้อมูลที่ค้างเมื่อกลับมาออนไลน์ */
function watchConnection() {
  let wasOnline = true;
  offline.subscribe(async (conn) => {
    const previous = state.connection;
    state.connection = conn;
    paintAllConnectionBadges();

    if (!conn.online && wasOnline) {
      wasOnline = false;
      toast('ขาดการเชื่อมต่อ — ระบบจะเก็บข้อมูลไว้ในเครื่องและส่งให้เมื่อกลับมาออนไลน์',
        'warning', '📡 ออฟไลน์', 7000);
    } else if (conn.online && !wasOnline) {
      wasOnline = true;
      const result = await offline.flush();
      if (result.sent > 0) {
        toast(`ส่งข้อมูลที่ค้างไว้ ${result.sent} รายการเรียบร้อย`, 'success', '🟢 กลับมาออนไลน์');
      } else {
        toast('กลับมาเชื่อมต่อได้แล้ว', 'success', '🟢 ออนไลน์');
      }
    } else if (conn.pending !== previous.pending) {
      paintAllConnectionBadges();
    }
  });
}

// รับสัญญาณว่าเบราว์เซอร์ติดตั้งแอปนี้ได้
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.installPrompt = e;
  if (state.user && !state.fullscreenRoute) renderShell();
});
window.addEventListener('appinstalled', () => { state.installPrompt = null; });

(async function start() {
  deviceId();
  registerServiceWorker();
  offline.initOffline();
  watchConnection();
  const ok = await loadSession();
  if (!ok && currentPath() !== '/login') navigate('/login', true);
  await renderRoute();
})();

export { renderShell, offline, paintAllConnectionBadges };
