import { api } from '../api.js';
import {
  el, mount, loading, empty, toast, modal, field, formValues, confirmDialog,
  thaiDateTime, badge, table, timeAgo, toLocalInput, fromLocalInput,
} from '../ui.js';
import { state, setPageTitle } from '../app.js';

const TYPE_LABEL = { info: 'ทั่วไป', warning: 'สำคัญ', urgent: 'ด่วนมาก', success: 'ข่าวดี' };
const AUDIENCE_LABEL = {
  all: 'ทุกคน', students: 'นักเรียน', teachers: 'ครู', admins: 'ผู้ดูแลระบบ',
  exam: 'ผู้เข้าสอบวิชานั้น', classroom: 'ห้องเรียนที่ระบุ',
};

export async function render(root) {
  setPageTitle('บอร์ดประกาศ');
  const isStaff = state.user.role !== 'student';
  mount(root, loading());

  const container = el('div', {});
  const refresh = async () => {
    mount(container, loading());
    const { announcements } = await api.get('/announcements');
    mount(container, announcements.length
      ? el('div', {}, announcements.map((a) => el('div', { class: `ann-item ${a.type}` },
          el('div', { class: 'flex between wrap' },
            el('h4', { text: a.title }),
            el('div', { class: 'pill-row' },
              a.pinned ? badge('ปักหมุด', 'purple') : null,
              badge(TYPE_LABEL[a.type] || a.type,
                a.type === 'urgent' ? 'red' : a.type === 'warning' ? 'yellow' : a.type === 'success' ? 'green' : 'blue')
            )
          ),
          el('div', { class: 'meta',
            text: `โดย ${a.author_name || 'ระบบ'} · ${thaiDateTime(a.publish_at)} (${timeAgo(a.publish_at)})` +
                  (a.exam_title ? ` · เกี่ยวกับ: ${a.exam_title}` : '') +
                  (a.classroom_name ? ` · ห้อง ${a.classroom_name}` : '') }),
          el('div', { class: 'body', text: a.content })
        )))
      : empty('ยังไม่มีประกาศ', '📢'));
  };

  const nodes = [];
  if (isStaff) {
    nodes.push(el('div', { class: 'toolbar' },
      el('button', { class: 'btn', onClick: () => openEditor(null, refreshAll) }, '➕ เขียนประกาศใหม่'),
      el('div', { class: 'spacer' }),
      el('button', { class: 'btn secondary', onClick: () => openManage(refreshAll) }, '🗂️ จัดการประกาศของฉัน')
    ));
  }
  nodes.push(container);
  mount(root, ...nodes);

  async function refreshAll() { await refresh(); }
  await refresh();
}

async function openEditor(existing, onDone) {
  const [{ exams }, { classrooms }] = await Promise.all([
    api.get('/exams').catch(() => ({ exams: [] })),
    api.get('/classrooms').catch(() => ({ classrooms: [] })),
  ]);

  const form = el('form', {},
    field({ name: 'title', label: 'หัวข้อประกาศ', required: true, value: existing?.title || '' }),
    field({ name: 'content', label: 'เนื้อหา', type: 'textarea', rows: 5, required: true,
            value: existing?.content || '' }),
    el('div', { class: 'form-row' },
      field({ name: 'type', label: 'ระดับความสำคัญ', type: 'select', value: existing?.type || 'info',
        options: Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label })) }),
      field({ name: 'audience', label: 'กลุ่มผู้รับ', type: 'select', value: existing?.audience || 'all',
        options: Object.entries(AUDIENCE_LABEL).map(([value, label]) => ({ value, label })) })
    ),
    el('div', { class: 'form-row' },
      field({ name: 'exam_id', label: 'ข้อสอบที่เกี่ยวข้อง (ถ้ามี)', type: 'select',
        value: existing?.exam_id || '',
        options: [{ value: '', label: '— ไม่ระบุ —' },
          ...exams.map((e) => ({ value: e.id, label: `${e.subject_code} ${e.title}` }))] }),
      field({ name: 'classroom_id', label: 'ห้องเรียนที่เกี่ยวข้อง (ถ้ามี)', type: 'select',
        value: existing?.classroom_id || '',
        options: [{ value: '', label: '— ไม่ระบุ —' },
          ...classrooms.map((c) => ({ value: c.id, label: c.name }))] })
    ),
    el('div', { class: 'form-row' },
      field({ name: 'publish_at', label: 'เผยแพร่เมื่อ', type: 'datetime-local',
        value: toLocalInput(existing?.publish_at), hint: 'เว้นว่างเพื่อเผยแพร่ทันที' }),
      field({ name: 'expire_at', label: 'หมดอายุเมื่อ', type: 'datetime-local',
        value: toLocalInput(existing?.expire_at), hint: 'เว้นว่างหากไม่มีกำหนด' })
    ),
    field({ name: 'pinned', label: 'ปักหมุดไว้ด้านบนสุด', type: 'checkbox', value: !!existing?.pinned })
  );

  const m = modal({
    title: existing ? 'แก้ไขประกาศ' : 'เขียนประกาศใหม่',
    body: form,
    size: 'wide',
    footer: [
      el('button', { class: 'btn secondary', onClick: () => m.close() }, 'ยกเลิก'),
      el('button', { class: 'btn', onClick: async (e) => {
        const values = formValues(form);
        if (!values.title?.trim() || !values.content?.trim()) {
          toast('กรุณากรอกหัวข้อและเนื้อหา', 'warning'); return;
        }
        e.target.disabled = true;
        try {
          const payload = {
            ...values,
            publish_at: fromLocalInput(values.publish_at),
            expire_at: fromLocalInput(values.expire_at),
            exam_id: values.exam_id || null,
            classroom_id: values.classroom_id || null,
          };
          if (existing) await api.put(`/announcements/${existing.id}`, payload);
          else await api.post('/announcements', payload);
          toast(existing ? 'บันทึกประกาศเรียบร้อย' : 'เผยแพร่ประกาศเรียบร้อย', 'success');
          m.close();
          onDone?.();
        } catch (err) {
          toast(err.message, 'error');
          e.target.disabled = false;
        }
      } }, existing ? 'บันทึก' : 'เผยแพร่'),
    ],
  });
}

async function openManage(onDone) {
  const m = modal({ title: 'จัดการประกาศ', size: 'wide', body: loading() });
  const load = async () => {
    const { announcements } = await api.get('/announcements/manage');
    mount(m.box.querySelector('.modal-body'), table([
      { key: 'title', label: 'หัวข้อ', render: (r) => el('div', {},
        el('div', { style: { fontWeight: '600' }, text: r.title }),
        el('div', { class: 'text-xs text-muted', text: `${AUDIENCE_LABEL[r.audience]} · ${thaiDateTime(r.publish_at)}` })) },
      { key: 'type', label: 'ระดับ', align: 'center', render: (r) => badge(TYPE_LABEL[r.type] || r.type,
        r.type === 'urgent' ? 'red' : r.type === 'warning' ? 'yellow' : 'blue') },
      { key: 'action', label: '', align: 'center', render: (r) => el('div', { class: 'btn-group' },
        el('button', { class: 'btn sm secondary', onClick: () => { m.close(); openEditor(r, onDone); } }, 'แก้ไข'),
        el('button', { class: 'btn sm danger', onClick: async () => {
          if (!await confirmDialog(`ต้องการลบประกาศ "${r.title}" ใช่หรือไม่`, { danger: true })) return;
          await api.del(`/announcements/${r.id}`);
          toast('ลบประกาศเรียบร้อย', 'success');
          await load();
          onDone?.();
        } }, 'ลบ')) },
    ], announcements, { emptyMessage: 'ยังไม่มีประกาศ' }));
  };
  await load();
}
