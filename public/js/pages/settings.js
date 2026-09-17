import { api } from '../api.js';
import {
  el, mount, loading, table, badge, toast, field, formValues, confirmDialog,
  thaiDateTime, int, num, alertBox, timeAgo,
} from '../ui.js';
import { setPageTitle, state } from '../app.js';

export async function render(root) {
  setPageTitle('ตั้งค่าระบบ');
  mount(root, loading());

  const [{ settings }, health] = await Promise.all([
    api.get('/settings'),
    api.get('/settings/health').catch(() => null),
  ]);

  const tabHost = el('div', {});
  const tabs = [
    { key: 'general', label: '⚙️ ทั่วไป', render: () => generalTab(settings) },
    { key: 'security', label: '🛡️ ค่าเริ่มต้นการป้องกันทุจริต', render: () => securityTab(settings) },
    { key: 'analysis', label: '📊 เกณฑ์วิเคราะห์ข้อสอบ', render: () => analysisTab(settings) },
    { key: 'system', label: '🖥️ สถานะระบบและสำรองข้อมูล', render: () => systemTab(health) },
    { key: 'logs', label: '📜 บันทึกการใช้งาน', render: () => logsTab() },
  ];

  const tabBar = el('div', { class: 'tabs' });
  const showTab = async (key) => {
    tabBar.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.key === key));
    mount(tabHost, loading());
    mount(tabHost, await tabs.find((t) => t.key === key).render());
  };
  tabs.forEach((t) => tabBar.append(
    el('button', { class: 'tab', dataset: { key: t.key }, onClick: () => showTab(t.key) }, t.label)));

  mount(root, tabBar, tabHost);
  await showTab('general');
}

function saveButton(form, extra = {}) {
  return el('button', { class: 'btn', onClick: async (e) => {
    e.target.disabled = true;
    try {
      const values = { ...formValues(form), ...extra };
      // แปลงค่า checkbox เป็น 1/0 ให้ตรงกับรูปแบบที่เก็บในระบบ
      for (const [k, v] of Object.entries(values)) {
        if (typeof v === 'boolean') values[k] = v ? '1' : '0';
      }
      const res = await api.put('/settings', values);
      toast(res.message, 'success');
      Object.assign(state.system, {
        school_name: res.settings.school_name,
        system_name: res.settings.system_name,
        academic_year: res.settings.academic_year,
        semester: res.settings.semester,
      });
    } catch (err) { toast(err.message, 'error'); }
    e.target.disabled = false;
  } }, '💾 บันทึกการตั้งค่า');
}

function generalTab(s) {
  const form = el('form', {},
    el('div', { class: 'form-row' },
      field({ name: 'school_name', label: 'ชื่อสถานศึกษา', value: s.school_name || '' }),
      field({ name: 'system_name', label: 'ชื่อระบบ', value: s.system_name || '' })
    ),
    el('div', { class: 'form-row' },
      field({ name: 'academic_year', label: 'ปีการศึกษาปัจจุบัน (พ.ศ.)', value: s.academic_year || '' }),
      field({ name: 'semester', label: 'ภาคเรียนปัจจุบัน', type: 'select', value: s.semester || '1',
        options: [{ value: '1', label: 'ภาคเรียนที่ 1' }, { value: '2', label: 'ภาคเรียนที่ 2' }] }),
      field({ name: 'contact_email', label: 'อีเมลผู้ดูแลระบบ', type: 'email', value: s.contact_email || '' })
    ),
    field({ name: 'min_password_length', label: 'ความยาวรหัสผ่านขั้นต่ำ (ตัวอักษร)', type: 'number',
      min: 6, max: 32, value: s.min_password_length || 8 })
  );

  return el('div', { class: 'card' },
    el('div', { class: 'card-head' }, el('h3', { text: 'ข้อมูลทั่วไปของระบบ' })),
    el('div', { class: 'card-body' }, form, saveButton(form)));
}

function securityTab(s) {
  const form = el('form', {},
    alertBox('ค่าที่ตั้งไว้ที่นี่จะถูกใช้เป็นค่าเริ่มต้นเมื่อครูสร้างข้อสอบใหม่ ' +
      'ครูยังปรับแต่งรายข้อสอบได้ที่หน้าสร้างข้อสอบ', 'info'),
    field({ name: 'default_require_fullscreen', label: 'บังคับโหมดเต็มหน้าจอเป็นค่าเริ่มต้น',
      type: 'checkbox', value: s.default_require_fullscreen === '1' }),
    field({ name: 'default_detect_tab_switch', label: 'ตรวจจับการสลับหน้าจอเป็นค่าเริ่มต้น',
      type: 'checkbox', value: s.default_detect_tab_switch === '1' }),
    el('div', { class: 'form-row' },
      field({ name: 'default_tab_switch_limit', label: 'จำนวนครั้งที่ยอมให้สลับหน้าจอ', type: 'number',
        min: 0, value: s.default_tab_switch_limit || 3 }),
      field({ name: 'default_violation_limit', label: 'คะแนนความเสี่ยงสะสมสูงสุด', type: 'number',
        min: 0, value: s.default_violation_limit || 10 }),
      field({ name: 'default_on_limit_action', label: 'เมื่อถึงเกณฑ์ให้ระบบ', type: 'select',
        value: s.default_on_limit_action || 'lock',
        options: [
          { value: 'warn', label: 'เตือนและตั้งข้อสงสัย' },
          { value: 'lock', label: 'ล็อกข้อสอบรอผู้คุมสอบ' },
          { value: 'submit', label: 'ยุติการสอบทันที' },
        ] })
    )
  );

  const rules = Object.entries(state.constants.violation_rules || {}).map(([key, r]) => ({
    key, ...r,
  }));

  return el('div', {},
    el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h3', { text: 'ค่าเริ่มต้นระบบป้องกันการทุจริต' })),
      el('div', { class: 'card-body' }, form, saveButton(form))),
    el('div', { class: 'card' },
      el('div', { class: 'card-head' },
        el('h3', { text: 'ตารางคะแนนความเสี่ยงของพฤติกรรมแต่ละประเภท' })),
      el('div', { class: 'card-body tight' },
        table([
          { key: 'label', label: 'พฤติกรรมที่ตรวจจับได้' },
          { key: 'key', label: 'รหัสประเภท', render: (r) => el('code', { class: 'text-xs', text: r.key }) },
          { key: 'points', label: 'คะแนนความเสี่ยง', align: 'right' },
          { key: 'severity', label: 'ระดับความรุนแรง', align: 'center', render: (r) => badge(
            { low: 'ต่ำ', medium: 'ปานกลาง', high: 'สูง', critical: 'รุนแรงมาก' }[r.severity],
            { low: '', medium: 'yellow', high: 'orange', critical: 'red' }[r.severity]) },
        ], rules.sort((a, b) => b.points - a.points)))),
    el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h3', { text: 'ระดับความเสี่ยงตามคะแนนสะสม' })),
      el('div', { class: 'card-body tight' },
        table([
          { key: 'label', label: 'ระดับ', render: (r) =>
            el('span', { class: 'badge', style: { background: `${r.color}22`, color: r.color },
              text: r.label }) },
          { key: 'range', label: 'ช่วงคะแนน', render: (r) =>
            `${r.min} ${r.max === null ? 'ขึ้นไป' : `– ${r.max}`}` },
        ], state.constants.risk_levels || []))));
}

function analysisTab(s) {
  const form = el('form', {},
    alertBox('เกณฑ์เหล่านี้ใช้ตัดสินว่าข้อสอบข้อใดใช้ได้และข้อใดควรตัดทิ้ง ' +
      'ค่ามาตรฐานทางการวัดผลคือ p อยู่ระหว่าง 0.20–0.80 และ r ตั้งแต่ 0.20 ขึ้นไป', 'info'),
    el('div', { class: 'form-row' },
      field({ name: 'item_p_min', label: 'ค่าความยากต่ำสุดที่ยอมรับ (p min)', type: 'number',
        min: 0, max: 1, step: '0.05', value: s.item_p_min || '0.20' }),
      field({ name: 'item_p_max', label: 'ค่าความยากสูงสุดที่ยอมรับ (p max)', type: 'number',
        min: 0, max: 1, step: '0.05', value: s.item_p_max || '0.80' }),
      field({ name: 'item_r_min', label: 'ค่าอำนาจจำแนกต่ำสุดที่ยอมรับ (r min)', type: 'number',
        min: 0, max: 1, step: '0.05', value: s.item_r_min || '0.20' })
    )
  );

  return el('div', { class: 'card' },
    el('div', { class: 'card-head' }, el('h3', { text: 'เกณฑ์ตัดสินคุณภาพข้อสอบ' })),
    el('div', { class: 'card-body' }, form, saveButton(form)));
}

async function systemTab(health) {
  const backupsHost = el('div', {}, loading());

  const loadBackups = async () => {
    const { backups } = await api.get('/settings/backups');
    mount(backupsHost, table([
      { key: 'filename', label: 'ชื่อไฟล์', render: (b) => el('code', { class: 'text-xs', text: b.filename }) },
      { key: 'size', label: 'ขนาด', align: 'right',
        render: (b) => `${num(b.size / 1048576, 2)} MB` },
      { key: 'created_at', label: 'สร้างเมื่อ', render: (b) => `${thaiDateTime(b.created_at)} (${timeAgo(b.created_at)})` },
    ], backups, { emptyMessage: 'ยังไม่มีไฟล์สำรองข้อมูล' }));
  };
  loadBackups();

  return el('div', {},
    health ? el('div', { class: 'grid cols-4' },
      ...Object.entries({
        users: 'ผู้ใช้งาน', classrooms: 'ห้องเรียน', subjects: 'รายวิชา', exams: 'ข้อสอบ',
        questions: 'ข้อสอบในคลัง', attempts: 'ครั้งที่เข้าสอบ', violations: 'พฤติกรรมเสี่ยงที่บันทึก',
        active_sessions: 'เซสชันที่ใช้งานอยู่',
      }).map(([key, label]) => el('div', { class: 'stat-box' },
        el('div', { class: 'k', text: label }),
        el('div', { class: 'v', text: int(health.counts[key]) })))) : null,

    health ? el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h3', { text: 'ข้อมูลเซิร์ฟเวอร์' })),
      el('div', { class: 'card-body tight' },
        table([{ key: 'k', label: 'รายการ' }, { key: 'v', label: 'ค่า' }], [
          { k: 'ไฟล์ฐานข้อมูล', v: `${health.database.file} (${num(health.database.size_bytes / 1048576, 2)} MB)` },
          { k: 'Node.js', v: health.server.node_version },
          { k: 'เวลาทำงานต่อเนื่อง', v: `${Math.floor(health.server.uptime_sec / 3600)} ชม. ` +
            `${Math.floor((health.server.uptime_sec % 3600) / 60)} นาที` },
          { k: 'หน่วยความจำที่ใช้', v: `${health.server.memory_mb} MB` },
          { k: 'เขตเวลา', v: health.server.timezone },
        ]))) : null,

    el('div', { class: 'card' },
      el('div', { class: 'card-head' },
        el('h3', { text: '💾 สำรองข้อมูล' }),
        el('div', { class: 'spacer' }),
        el('button', { class: 'btn sm', onClick: async (e) => {
          e.target.disabled = true;
          try {
            const res = await api.post('/settings/backup');
            toast(res.message, 'success');
            loadBackups();
          } catch (err) { toast(err.message, 'error'); }
          e.target.disabled = false;
        } }, '💾 สำรองข้อมูลตอนนี้')),
      el('div', { class: 'card-body' },
        alertBox('ไฟล์สำรองถูกเก็บไว้ที่โฟลเดอร์ data/backups บนเซิร์ฟเวอร์ ' +
          'แนะนำให้สำรองข้อมูลก่อนและหลังการสอบทุกครั้ง', 'info'),
        backupsHost)));
}

async function logsTab() {
  const host = el('div', {}, loading());
  const load = async (action = '') => {
    mount(host, loading());
    const { logs } = await api.get(`/settings/audit-logs?limit=200${action ? `&action=${action}` : ''}`);
    mount(host, table([
      { key: 'created_at', label: 'เวลา', render: (l) => el('div', {},
        el('div', { class: 'text-sm', text: thaiDateTime(l.created_at) }),
        el('div', { class: 'text-xs text-muted', text: timeAgo(l.created_at) })) },
      { key: 'user_name', label: 'ผู้ใช้', render: (l) => el('div', {},
        el('div', { text: l.user_name || 'ระบบ' }),
        el('div', { class: 'text-xs text-muted', text: l.username || '' })) },
      { key: 'action', label: 'การกระทำ', render: (l) => badge(ACTION_LABEL[l.action] || l.action,
        l.action.includes('delete') ? 'red' : l.action.includes('create') ? 'green' : '') },
      { key: 'entity', label: 'รายการ', render: (l) => l.entity ? `${l.entity} #${l.entity_id ?? '-'}` : '-' },
      { key: 'detail', label: 'รายละเอียด', render: (l) => el('div', {
        class: 'text-xs', style: { maxWidth: '320px', wordBreak: 'break-all' },
        text: (l.detail || '').slice(0, 160) }) },
      { key: 'ip_address', label: 'IP' },
    ], logs, { emptyMessage: 'ยังไม่มีบันทึกการใช้งาน' }));
  };
  await load();

  return el('div', { class: 'card' },
    el('div', { class: 'card-head' },
      el('h3', { text: 'บันทึกการใช้งานระบบ (Audit Log)' }),
      el('div', { class: 'spacer' }),
      el('select', { onChange: (e) => load(e.target.value) },
        el('option', { value: '' }, 'ทุกการกระทำ'),
        ...Object.entries(ACTION_LABEL).map(([v, l]) => el('option', { value: v }, l)))),
    el('div', { class: 'card-body tight' }, host));
}

const ACTION_LABEL = {
  login: 'เข้าสู่ระบบ', login_failed: 'เข้าสู่ระบบไม่สำเร็จ', logout: 'ออกจากระบบ',
  create_user: 'เพิ่มผู้ใช้', update_user: 'แก้ไขผู้ใช้', delete_user: 'ลบผู้ใช้',
  reset_password: 'ตั้งรหัสผ่านใหม่', change_role: 'เปลี่ยนบทบาท', change_status: 'เปลี่ยนสถานะผู้ใช้',
  import_users: 'นำเข้าผู้ใช้', create_subject: 'เพิ่มรายวิชา', create_exam: 'สร้างข้อสอบ',
  update_exam: 'แก้ไขข้อสอบ', delete_exam: 'ลบข้อสอบ', publish_exam: 'เผยแพร่ข้อสอบ',
  close_exam: 'ปิดการสอบ', release_results: 'ประกาศผลสอบ', regrade_exam: 'ตรวจใหม่ทั้งฉบับ',
  generate_sets: 'สร้างชุดข้อสอบ', assign_proctor: 'จัดผู้คุมสอบ',
  revoke_eligibility: 'ตัดสิทธิ์สอบ', grant_eligibility: 'คืนสิทธิ์สอบ',
  start_attempt: 'เริ่มทำข้อสอบ', submit_attempt: 'ส่งข้อสอบ',
  proctor_warn: 'ผู้คุมสอบเตือน', proctor_lock: 'ผู้คุมสอบล็อกข้อสอบ',
  proctor_unlock: 'ผู้คุมสอบปลดล็อก', proctor_terminate: 'ผู้คุมสอบยุติการสอบ',
  force_submit_all: 'เก็บข้อสอบทั้งห้อง', backup_db: 'สำรองฐานข้อมูล',
  update_settings: 'แก้ไขการตั้งค่าระบบ', save_item_analysis: 'บันทึกผลวิเคราะห์ข้อสอบ',
};
