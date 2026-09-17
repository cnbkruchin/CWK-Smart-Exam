/** ตัวช่วยสร้างส่วนติดต่อผู้ใช้ */

/* ------------------------------ สร้าง DOM ------------------------------ */

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, value);
  }
  for (const child of children.flat(3)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

export function mount(parent, ...children) {
  clear(parent);
  parent.append(...children.flat(3).filter(Boolean));
  return parent;
}

/** ป้องกัน XSS เมื่อต้องใส่ค่าลงใน innerHTML */
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/* ------------------------------ แจ้งเตือน ------------------------------ */

export function toast(message, type = 'info', title = null, duration = 4200) {
  const host = document.getElementById('toast-host');
  const icons = { success: '✅', error: '⛔', warning: '⚠️', info: 'ℹ️' };
  const node = el('div', { class: `toast ${type}` },
    el('span', { text: icons[type] || icons.info }),
    el('div', {}, title ? el('b', { text: title }) : null, el('span', { text: message }))
  );
  host.append(node);
  setTimeout(() => {
    node.style.transition = 'opacity .25s';
    node.style.opacity = '0';
    setTimeout(() => node.remove(), 260);
  }, duration);
  return node;
}

/* -------------------------------- Modal -------------------------------- */

export function modal({ title, body, footer, size = '', onClose }) {
  const host = document.getElementById('modal-host');
  const backdrop = el('div', { class: 'modal-backdrop' });
  const box = el('div', { class: `modal ${size}` });

  const close = () => {
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };

  // กรองค่าว่างออกก่อน เพราะ Node.append(null) จะกลายเป็นข้อความ "null" บนหน้าจอ
  box.append(...[
    el('div', { class: 'modal-head' },
      el('h3', { text: title }),
      el('button', { class: 'close-x', onClick: close, title: 'ปิด' }, '×')
    ),
    el('div', { class: 'modal-body' }, body),
    footer ? el('div', { class: 'modal-foot' }, footer) : null,
  ].filter(Boolean));

  backdrop.append(box);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', onKey);
  host.append(backdrop);
  return { close, box, backdrop };
}

export function confirmDialog(message, { title = 'ยืนยันการทำรายการ', danger = false,
  confirmText = 'ยืนยัน', cancelText = 'ยกเลิก' } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; resolve(value); } };
    const m = modal({
      title,
      body: el('p', { text: message }),
      footer: [
        el('button', { class: 'btn secondary', onClick: () => { done(false); m.close(); } }, cancelText),
        el('button', {
          class: `btn ${danger ? 'danger' : ''}`,
          onClick: () => { done(true); m.close(); },
        }, confirmText),
      ],
      onClose: () => done(false),
    });
  });
}

export function promptDialog(label, { title = 'กรอกข้อมูล', value = '', multiline = false,
  placeholder = '', required = true } = {}) {
  return new Promise((resolve) => {
    const input = multiline
      ? el('textarea', { placeholder, rows: 4 })
      : el('input', { type: 'text', placeholder });
    input.value = value;
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    const submit = () => {
      if (required && !input.value.trim()) { toast('กรุณากรอกข้อมูล', 'warning'); return; }
      done(input.value.trim());
      m.close();
    };
    const m = modal({
      title,
      body: el('div', { class: 'field' }, el('label', { text: label }), input),
      footer: [
        el('button', { class: 'btn secondary', onClick: () => { done(null); m.close(); } }, 'ยกเลิก'),
        el('button', { class: 'btn', onClick: submit }, 'ตกลง'),
      ],
      onClose: () => done(null),
    });
    setTimeout(() => input.focus(), 50);
  });
}

/* ------------------------------ สถานะหน้า ------------------------------ */

export function loading(message = 'กำลังโหลดข้อมูล...') {
  return el('div', { class: 'loading' }, el('div', { class: 'spinner' }), el('p', { text: message }));
}

export function empty(message = 'ยังไม่มีข้อมูล', icon = '📭', action = null) {
  return el('div', { class: 'empty' },
    el('span', { class: 'ico', text: icon }),
    el('p', { text: message }),
    action
  );
}

export function alertBox(message, type = 'info', items = null) {
  const icons = { info: 'ℹ️', success: '✅', warning: '⚠️', danger: '⛔' };
  return el('div', { class: `alert ${type}` },
    el('span', { class: 'ico', text: icons[type] }),
    el('div', {},
      el('div', { text: message }),
      items?.length ? el('ul', {}, items.map((i) => el('li', { text: i }))) : null
    )
  );
}

/* -------------------------------- ตาราง -------------------------------- */

/**
 * สร้างตารางข้อมูล
 * columns: [{ key, label, align, render(row), width, sortable }]
 */
export function table(columns, rows, { rowClass, footer, emptyMessage = 'ไม่พบข้อมูล' } = {}) {
  if (!rows?.length) return empty(emptyMessage);
  const thead = el('thead', {}, el('tr', {}, columns.map((c) =>
    el('th', { class: c.align === 'right' ? 'num' : c.align === 'center' ? 'center' : '',
               style: c.width ? { width: c.width } : {} }, c.label)
  )));
  const tbody = el('tbody', {}, rows.map((row, i) =>
    el('tr', { class: rowClass ? rowClass(row, i) : '' }, columns.map((c) => {
      const content = c.render ? c.render(row, i) : row[c.key];
      return el('td', { class: c.align === 'right' ? 'num' : c.align === 'center' ? 'center' : '' },
        content instanceof Node ? content : (content ?? '-'));
    }))
  ));
  return el('div', { class: 'table-wrap' },
    el('table', { class: 'data' }, thead, tbody, footer ? el('tfoot', {}, footer) : null));
}

export function badge(text, color = '') {
  return el('span', { class: `badge ${color}`, text });
}

export function progressBar(percent, type = '') {
  const pct = Math.max(0, Math.min(100, percent || 0));
  return el('div', { class: `progress ${type}` }, el('span', { style: { width: `${pct}%` } }));
}

/* ------------------------------ ฟอร์ม ------------------------------ */

/**
 * สร้างฟิลด์ฟอร์ม
 * spec: { name, label, type, value, options, required, hint, min, max, step, placeholder, rows }
 */
export function field(spec) {
  const id = `f_${spec.name}_${Math.random().toString(36).slice(2, 7)}`;
  let input;

  if (spec.type === 'select') {
    input = el('select', { id, name: spec.name, disabled: spec.disabled },
      (spec.options || []).map((o) =>
        el('option', { value: o.value, selected: String(o.value) === String(spec.value ?? '') },
          o.label)));
  } else if (spec.type === 'textarea') {
    input = el('textarea', { id, name: spec.name, rows: spec.rows || 3,
      placeholder: spec.placeholder || '', disabled: spec.disabled });
    input.value = spec.value ?? '';
  } else if (spec.type === 'checkbox') {
    input = el('input', { type: 'checkbox', id, name: spec.name, checked: !!spec.value,
      disabled: spec.disabled });
    return el('label', { class: 'checkbox' }, input,
      el('span', {}, spec.label, spec.hint ? el('div', { class: 'hint', text: spec.hint }) : null));
  } else {
    input = el('input', {
      type: spec.type || 'text', id, name: spec.name,
      placeholder: spec.placeholder || '', min: spec.min, max: spec.max, step: spec.step,
      disabled: spec.disabled, maxlength: spec.maxlength,
    });
    input.value = spec.value ?? '';
  }

  return el('div', { class: `field ${spec.required ? 'required' : ''}` },
    el('label', { for: id, text: spec.label }),
    input,
    spec.hint ? el('div', { class: 'hint', text: spec.hint }) : null
  );
}

/** อ่านค่าจากฟอร์มเป็นอ็อบเจกต์ */
export function formValues(form) {
  const values = {};
  for (const input of form.querySelectorAll('input, select, textarea')) {
    if (!input.name) continue;
    if (input.type === 'checkbox') values[input.name] = input.checked;
    else if (input.type === 'number') values[input.name] = input.value === '' ? null : Number(input.value);
    else values[input.name] = input.value;
  }
  return values;
}

/* ------------------------------ รูปแบบข้อมูล ------------------------------ */

const THAI_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/** แปลงเวลาจากฐานข้อมูล (UTC) เป็น Date */
export function parseDate(value) {
  if (!value) return null;
  const normalized = String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** วันที่แบบไทย : 17 ก.ย. 2569 */
export function thaiDate(value, withTime = false) {
  const d = parseDate(value);
  if (!d) return '-';
  const day = d.getDate();
  const month = THAI_MONTHS_SHORT[d.getMonth()];
  const year = d.getFullYear() + 543;
  const time = withTime
    ? ` ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} น.`
    : '';
  return `${day} ${month} ${year}${time}`;
}

export function thaiDateTime(value) { return thaiDate(value, true); }

/** แปลงเวลาสำหรับ input[type=datetime-local] (เวลาท้องถิ่น) */
export function toLocalInput(value) {
  const d = parseDate(value);
  if (!d) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** แปลงค่าจาก input[type=datetime-local] เป็น ISO (UTC) */
export function fromLocalInput(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** เวลานับถอยหลัง : 01:23:45 */
export function formatDuration(seconds) {
  if (seconds === null || seconds === undefined) return '--:--';
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

/** ระยะเวลาแบบอ่านง่าย : 1 ชม. 5 นาที */
export function humanDuration(seconds) {
  if (!seconds) return '-';
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h > 0) return `${h} ชม.${m ? ` ${m} นาที` : ''}`;
  return `${m || 1} นาที`;
}

/** เวลาที่ผ่านมา : 5 นาทีที่แล้ว */
export function timeAgo(value) {
  const d = parseDate(value);
  if (!d) return '-';
  const diff = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diff < 60) return 'เมื่อสักครู่';
  if (diff < 3600) return `${Math.floor(diff / 60)} นาทีที่แล้ว`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} ชั่วโมงที่แล้ว`;
  if (diff < 604800) return `${Math.floor(diff / 86400)} วันที่แล้ว`;
  return thaiDate(value);
}

export function num(value, digits = 2) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '-';
  return Number(value).toLocaleString('th-TH', {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  });
}

export function int(value) {
  if (value === null || value === undefined) return '-';
  return Number(value).toLocaleString('th-TH');
}

export function initials(name) {
  if (!name) return '?';
  const parts = String(name).trim().split(/\s+/);
  return (parts.length > 1 ? parts[1][0] : parts[0][0]) || '?';
}

export const EXAM_STATUS = {
  draft:     { label: 'ร่าง', color: '' },
  published: { label: 'เผยแพร่แล้ว', color: 'blue' },
  running:   { label: 'กำลังสอบ', color: 'green' },
  closed:    { label: 'ปิดสอบแล้ว', color: 'purple' },
  archived:  { label: 'จัดเก็บ', color: '' },
};

export const ATTEMPT_STATUS = {
  in_progress:    { label: 'กำลังสอบ', color: 'blue' },
  submitted:      { label: 'ส่งแล้ว', color: 'green' },
  auto_submitted: { label: 'ระบบส่งอัตโนมัติ', color: 'yellow' },
  terminated:     { label: 'ถูกยุติการสอบ', color: 'red' },
  locked:         { label: 'ถูกล็อก', color: 'orange' },
  absent:         { label: 'ขาดสอบ', color: '' },
};
