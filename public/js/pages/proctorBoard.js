/**
 * กระดานคุมสอบแบบเรียลไทม์ — เฝ้าระวังพฤติกรรมเสี่ยงและสั่งการถึงผู้เข้าสอบ
 */
import { api, download, getToken } from '../api.js';
import {
  el, mount, loading, table, badge, toast, modal, field, formValues, confirmDialog,
  promptDialog, empty, formatDuration, humanDuration, num, timeAgo, thaiDateTime, alertBox,
  progressBar,
} from '../ui.js';
import { setPageTitle, navigate, socket, state } from '../app.js';
import { donutChart, barChart } from '../charts.js';

export async function render(root, { examId }) {
  mount(root, loading());
  const id = Number(examId);

  let data = await api.get(`/proctor/exams/${id}/live`);
  setPageTitle(`คุมสอบ: ${data.exam.title}`);

  const selected = new Set();
  const summaryHost = el('div', {});
  const gridHost = el('div', { class: 'monitor-grid' });
  const feedHost = el('div', { class: 'live-feed' });
  const notStartedHost = el('div', {});
  let roomFilter = '';
  let viewMode = localStorage.getItem('proctorView') || 'grid';

  /* --------------------------- ส่วนแสดงผล --------------------------- */

  function renderSummary() {
    const s = data.summary;
    mount(summaryHost,
      el('div', { class: 'grid cols-4' },
        statBox('👥', `${s.in_progress}`, 'กำลังทำข้อสอบ', 'blue'),
        statBox('✅', `${s.submitted}`, 'ส่งข้อสอบแล้ว', 'green'),
        statBox('⚠️', `${s.flagged}`, 'ถูกตั้งข้อสงสัย', 'red'),
        statBox('⏳', `${s.not_started}`, 'ยังไม่เข้าสอบ', '')
      ),
      el('div', { class: 'grid cols-2', style: { marginTop: '.2rem' } },
        el('div', { class: 'card' },
          el('div', { class: 'card-head' }, el('h3', { text: 'ระดับความเสี่ยงของผู้เข้าสอบ' })),
          el('div', { class: 'card-body text-c' },
            donutChart(s.risk_breakdown.map((r) => ({ label: r.label, value: r.count, color: r.color })),
              { centerLabel: String(s.in_progress + s.submitted), title: 'ผู้เข้าสอบ' }))),
        el('div', { class: 'card' },
          el('div', { class: 'card-head' }, el('h3', { text: 'ความคืบหน้าการสอบ' })),
          el('div', { class: 'card-body' },
            el('div', { class: 'text-sm', text: `ผู้มีสิทธิ์สอบ ${s.total_candidates} คน` +
              (s.ineligible ? ` (ตัดสิทธิ์ ${s.ineligible} คน)` : '') }),
            el('div', { style: { marginTop: '.5rem' } },
              el('div', { class: 'flex between text-sm' },
                el('span', { text: 'ส่งข้อสอบแล้ว' }),
                el('span', { text: `${s.submitted}/${s.total_candidates}` })),
              progressBar(s.total_candidates ? (s.submitted / s.total_candidates) * 100 : 0, 'success')),
            el('div', { style: { marginTop: '.6rem' } },
              el('div', { class: 'flex between text-sm' },
                el('span', { text: 'กำลังทำข้อสอบ' }),
                el('span', { text: `${s.in_progress} คน` })),
              progressBar(s.total_candidates ? (s.in_progress / s.total_candidates) * 100 : 0)),
            s.locked ? el('div', { class: 'alert warning', style: { marginTop: '.7rem' },
              text: `มีผู้เข้าสอบถูกล็อกข้อสอบ ${s.locked} คน รอการปลดล็อก` } ) : null))
      )
    );
  }

  function attemptCard(a) {
    const cls = a.status !== 'in_progress' ? 'finished' : a.risk_level;
    return el('div', { class: `monitor-card ${cls}`, onClick: () => openDetail(a.id) },
      el('div', { class: 'flex between' },
        el('div', { class: 'name', text: a.full_name }),
        el('input', {
          type: 'checkbox', checked: selected.has(a.id),
          onClick: (e) => {
            e.stopPropagation();
            if (e.target.checked) selected.add(a.id); else selected.delete(a.id);
            updateSelectionLabel();
          },
        })),
      el('div', { class: 'meta', text: `${a.student_code || ''} · ${a.classroom_name || '-'}` +
        (a.room_name ? ` · ${a.room_name}` : '') + (a.set_code ? ` · ชุด ${a.set_code}` : '') }),
      el('div', { class: 'flex between', style: { marginTop: '.4rem' } },
        el('span', { class: 'text-xs',
          text: a.status === 'in_progress'
            ? `ทำแล้ว ${a.answered_count}/${a.total_questions} ข้อ`
            : statusLabel(a.status) }),
        el('span', { class: 'text-xs mono', text: a.status === 'in_progress'
          ? formatDuration(a.seconds_remaining) : (a.raw_score !== null ? `${num(a.raw_score, 1)} คะแนน` : '-') })),
      a.status === 'in_progress' ? progressBar(a.progress) : null,
      el('div', { class: 'flex wrap', style: { marginTop: '.4rem', gap: '.25rem' } },
        a.risk_score > 0
          ? el('span', { class: 'badge', style: { background: `${a.risk_color}22`, color: a.risk_color },
              text: `เสี่ยง ${a.risk_score}` })
          : badge('ปกติ', 'green'),
        a.tab_switch_count > 0 ? badge(`สลับจอ ${a.tab_switch_count}`, 'yellow') : null,
        a.locked ? badge('🔒 ถูกล็อก', 'red') : null,
        a.is_flagged ? badge('🚩 สงสัยทุจริต', 'red') : null)
    );
  }

  function statusLabel(status) {
    return { submitted: 'ส่งข้อสอบแล้ว', auto_submitted: 'ระบบส่งอัตโนมัติ',
      terminated: 'ถูกยุติการสอบ', locked: 'ถูกล็อก' }[status] || status;
  }

  function renderGrid() {
    let rows = data.attempts;
    if (roomFilter) rows = rows.filter((a) => String(a.room_id) === roomFilter);

    if (viewMode === 'table') {
      mount(gridHost, el('div', { class: 'card' }, el('div', { class: 'card-body tight' },
        table([
          { key: 'full_name', label: 'นักเรียน', render: (a) => el('div', {},
            el('div', { style: { fontWeight: '600' }, text: a.full_name }),
            el('div', { class: 'text-xs text-muted',
              text: `${a.student_code || ''} ${a.classroom_name || ''}` })) },
          { key: 'set_code', label: 'ชุด', align: 'center' },
          { key: 'room_name', label: 'ห้องสอบ' },
          { key: 'progress', label: 'ความคืบหน้า', render: (a) => el('div', { style: { minWidth: '120px' } },
            el('div', { class: 'text-xs', text: `${a.answered_count}/${a.total_questions} ข้อ` }),
            progressBar(a.progress)) },
          { key: 'seconds_remaining', label: 'เวลาเหลือ', align: 'right', render: (a) =>
            a.status === 'in_progress' ? formatDuration(a.seconds_remaining) : '-' },
          { key: 'risk_score', label: 'ความเสี่ยง', align: 'center', render: (a) =>
            el('span', { class: 'badge', style: { background: `${a.risk_color}22`, color: a.risk_color },
              text: `${a.risk_score} (${a.risk_label})` }) },
          { key: 'status', label: 'สถานะ', align: 'center', render: (a) => a.status === 'in_progress'
            ? badge('กำลังสอบ', 'blue') : badge(statusLabel(a.status), 'green') },
          { key: 'action', label: '', align: 'center', render: (a) =>
            el('button', { class: 'btn sm secondary', onClick: () => openDetail(a.id) }, 'ตรวจสอบ') },
        ], rows, { emptyMessage: 'ยังไม่มีผู้เข้าสอบ',
          rowClass: (a) => (a.risk_level === 'critical' ? 'row-danger'
            : a.risk_level === 'high' ? 'row-warning' : '') })
      )));
    } else {
      mount(gridHost, rows.length ? rows.map(attemptCard) : empty('ยังไม่มีผู้เข้าสอบ', '👥'));
    }

    mount(notStartedHost, data.not_started.length
      ? el('div', { class: 'card' },
          el('div', { class: 'card-head' },
            el('h3', { text: `⏳ ยังไม่เข้าสอบ (${data.not_started.length} คน)` })),
          el('div', { class: 'card-body tight' },
            table([
              { key: 'student_code', label: 'เลขประจำตัว' },
              { key: 'full_name', label: 'ชื่อ-สกุล' },
              { key: 'classroom_name', label: 'ห้องเรียน' },
              { key: 'room_name', label: 'ห้องสอบ/ที่นั่ง', render: (s) =>
                s.room_name ? `${s.room_name}${s.seat_no ? ` (${s.seat_no})` : ''}` : '-' },
              { key: 'eligible', label: 'สิทธิ์สอบ', align: 'center', render: (s) => s.eligible
                ? badge('มีสิทธิ์', 'green')
                : el('div', {}, badge('ตัดสิทธิ์', 'red'),
                    el('div', { class: 'text-xs text-muted', text: s.ineligible_reason || '' })) },
            ], data.not_started)))
      : null);
  }

  /* --------------------------- การสั่งการ --------------------------- */

  const selectionLabel = el('span', { class: 'text-sm text-muted', text: 'เลือกแล้ว 0 คน' });
  function updateSelectionLabel() {
    selectionLabel.textContent = `เลือกแล้ว ${selected.size} คน`;
  }

  async function bulkCommand(action) {
    if (!selected.size) { toast('กรุณาเลือกผู้เข้าสอบก่อน', 'warning'); return; }
    let message = null;
    if (['warn', 'lock', 'message'].includes(action)) {
      message = await promptDialog('ข้อความที่จะแจ้งนักเรียน', {
        title: action === 'warn' ? `ส่งคำเตือนถึง ${selected.size} คน` : `ส่งข้อความถึง ${selected.size} คน`,
        value: action === 'warn'
          ? 'พบพฤติกรรมเสี่ยงต่อการทุจริต กรุณาหยุดพฤติกรรมดังกล่าวทันที มิฉะนั้นจะถูกยุติการสอบ'
          : '', multiline: true });
      if (!message) return;
    }
    try {
      const res = await api.post(`/proctor/exams/${id}/bulk-command`, {
        attempt_ids: [...selected], action, message,
      });
      toast(res.message, 'success');
      selected.clear();
      updateSelectionLabel();
      await refresh();
    } catch (err) { toast(err.message, 'error'); }
  }

  async function broadcast() {
    const message = await promptDialog('ข้อความประกาศถึงผู้เข้าสอบทุกคนที่กำลังสอบอยู่', {
      title: '📢 ประกาศระหว่างสอบ', multiline: true,
      value: 'ขอให้นักเรียนทุกคนตรวจสอบคำตอบให้เรียบร้อยก่อนส่งข้อสอบ' });
    if (!message) return;
    try {
      const res = await api.post(`/proctor/exams/${id}/broadcast`, { message });
      toast(res.message, 'success');
    } catch (err) { toast(err.message, 'error'); }
  }

  /* --------------------------- รายละเอียดผู้สอบ --------------------------- */

  async function openDetail(attemptId) {
    const m = modal({ title: 'ข้อมูลผู้เข้าสอบ', size: 'wide', body: loading() });
    const detail = await api.get(`/proctor/attempts/${attemptId}`);
    const a = detail.snapshot;

    const commandBtn = (label, action, cls = 'secondary', needMessage = false) =>
      el('button', { class: `btn sm ${cls}`, onClick: async () => {
        let message = null;
        let minutes = null;
        if (needMessage) {
          message = await promptDialog('ข้อความถึงนักเรียน', { title: label, multiline: true,
            value: action === 'warn'
              ? 'พบพฤติกรรมเสี่ยงต่อการทุจริต กรุณาหยุดพฤติกรรมดังกล่าวทันที' : '' });
          if (!message) return;
        }
        if (action === 'extend_time') {
          const input = await promptDialog('เพิ่มเวลากี่นาที', { title: 'เพิ่มเวลาสอบ', value: '10' });
          if (!input) return;
          minutes = Number(input);
          if (!Number.isFinite(minutes) || minutes <= 0) { toast('กรุณากรอกจำนวนนาทีให้ถูกต้อง', 'warning'); return; }
        }
        if (action === 'terminate' && !await confirmDialog(
          `ยืนยันยุติการสอบของ ${a.full_name} หรือไม่ ระบบจะส่งข้อสอบและบันทึกว่าถูกยุติการสอบ`,
          { danger: true, confirmText: 'ยุติการสอบ' })) return;
        try {
          const res = await api.post(`/proctor/attempts/${attemptId}/command`,
            { action, message, minutes });
          toast(res.message, 'success');
          m.close();
          await refresh();
        } catch (err) { toast(err.message, 'error'); }
      } }, label);

    const actions = el('div', { class: 'btn-group', style: { marginBottom: '1rem' } },
      commandBtn('⚠️ ส่งคำเตือน', 'warn', 'warning', true),
      commandBtn('💬 ส่งข้อความ', 'message', 'secondary', true),
      a.locked
        ? commandBtn('🔓 ปลดล็อกข้อสอบ', 'unlock', 'success')
        : commandBtn('🔒 ล็อกข้อสอบ', 'lock', 'warning', true),
      a.status === 'in_progress' ? commandBtn('⏰ เพิ่มเวลา', 'extend_time') : null,
      a.status === 'in_progress' ? commandBtn('⛔ ยุติการสอบ', 'terminate', 'danger') : null,
      a.is_flagged ? commandBtn('✅ ยกเลิกข้อสงสัย', 'clear_flag', 'success', true) : null
    );

    mount(m.box.querySelector('.modal-body'),
      el('div', { class: 'flex between wrap', style: { marginBottom: '.8rem' } },
        el('div', {},
          el('h3', { style: { margin: 0 }, text: a.full_name }),
          el('div', { class: 'text-sm text-muted',
            text: `${a.student_code || ''} · ${a.classroom_name || '-'} · ${a.room_name || 'ไม่ระบุห้องสอบ'} · ชุด ${a.set_code || '-'}` })),
        el('div', { class: 'pill-row' },
          el('span', { class: 'badge', style: { background: `${a.risk_color}22`, color: a.risk_color },
            text: `ความเสี่ยง ${a.risk_score} (${a.risk_label})` }),
          a.locked ? badge('ถูกล็อก', 'red') : null,
          a.is_flagged ? badge('สงสัยทุจริต', 'red') : null)),

      actions,

      el('div', { class: 'grid cols-4', style: { marginBottom: '1rem' } },
        miniStat('สถานะ', a.status === 'in_progress' ? 'กำลังสอบ' : statusLabel(a.status)),
        miniStat('ทำข้อสอบแล้ว', `${a.answered_count}/${a.total_questions} ข้อ`),
        miniStat('เวลาคงเหลือ', a.status === 'in_progress' ? formatDuration(a.seconds_remaining) : '-'),
        miniStat('จำนวนพฤติกรรมเสี่ยง', `${a.violation_count} ครั้ง`)),

      detail.snapshots?.length ? el('div', { style: { marginBottom: '1rem' } },
        el('h4', { text: '📷 ภาพจากกล้องล่าสุด' }),
        el('div', { class: 'flex wrap' }, detail.snapshots.slice(0, 6).map((s) =>
          el('img', { src: `/uploads/${s.file_path}?token=${getToken()}`,
            style: { width: '140px', borderRadius: '8px', border: '1px solid var(--border)' },
            title: thaiDateTime(s.taken_at) })))) : null,

      el('h4', { text: '🚨 ไทม์ไลน์พฤติกรรมเสี่ยง' }),
      detail.violations.length
        ? el('div', { class: 'live-feed' }, detail.violations.map((v) =>
            el('div', { class: `feed-item ${v.severity}` },
              el('span', { class: 'time', text: thaiDateTime(v.occurred_at) }),
              el('div', {},
                el('b', { text: v.label }),
                el('div', { class: 'text-xs text-muted', text: v.detail || '' })),
              el('span', { style: { marginLeft: 'auto' }, class: 'badge red', text: `+${v.risk_points}` }))))
        : el('p', { class: 'text-muted', text: 'ไม่พบพฤติกรรมเสี่ยง' }),

      detail.actions.length ? el('div', { style: { marginTop: '1rem' } },
        el('h4', { text: '📋 ประวัติการสั่งการของผู้คุมสอบ' }),
        table([
          { key: 'created_at', label: 'เวลา', render: (r) => thaiDateTime(r.created_at) },
          { key: 'action', label: 'คำสั่ง', render: (r) => ({
            warn: 'ส่งคำเตือน', lock: 'ล็อกข้อสอบ', unlock: 'ปลดล็อก', terminate: 'ยุติการสอบ',
            extend_time: `เพิ่มเวลา ${r.minutes} นาที`, message: 'ส่งข้อความ', clear_flag: 'ยกเลิกข้อสงสัย',
          }[r.action] || r.action) },
          { key: 'message', label: 'ข้อความ' },
          { key: 'sender_name', label: 'โดย' },
        ], detail.actions)) : null
    );
  }

  /* --------------------------- การรีเฟรช/เรียลไทม์ --------------------------- */

  const feedItems = [];
  function pushFeed(entry) {
    feedItems.unshift(entry);
    if (feedItems.length > 60) feedItems.pop();
    mount(feedHost, feedItems.length
      ? feedItems.map((f) => el('div', { class: `feed-item ${f.severity || ''}` },
          el('span', { class: 'time', text: f.time }),
          el('div', {},
            el('b', { text: f.name }),
            el('div', { class: 'text-xs', text: f.text })),
          f.points ? el('span', { style: { marginLeft: 'auto' }, class: 'badge red',
            text: `+${f.points}` }) : null))
      : el('p', { class: 'text-muted text-c', style: { padding: '1rem' },
          text: 'ยังไม่มีเหตุการณ์' }));
  }
  pushFeed.init = true;
  mount(feedHost, el('p', { class: 'text-muted text-c', style: { padding: '1rem' },
    text: 'กำลังเฝ้าระวัง... เหตุการณ์จะแสดงที่นี่แบบเรียลไทม์' }));

  async function refresh() {
    try {
      data = await api.get(`/proctor/exams/${id}/live`);
      renderSummary();
      renderGrid();
    } catch (err) {
      if (err.status === 403 || err.status === 404) {
        toast(err.message, 'error');
        navigate('/proctor');
      }
    }
  }

  const sock = socket();
  const handlers = [];
  if (sock) {
    sock.emit('proctor:watch', id, (res) => {
      if (!res?.ok) toast(res?.error || 'เข้าเฝ้าระวังไม่สำเร็จ', 'error');
    });

    const onViolation = (payload) => {
      if (payload.exam_id !== id) return;
      const snap = payload.snapshot;
      pushFeed({
        name: snap?.full_name || 'ผู้เข้าสอบ',
        text: `${payload.label}${payload.warning ? ` — ${payload.warning}` : ''}`,
        points: payload.risk_points,
        severity: payload.severity,
        time: new Date().toLocaleTimeString('th-TH'),
      });
      if (payload.severity === 'critical' || payload.risk_level === 'critical') {
        toast(`${snap?.full_name || ''}: ${payload.label}`, 'error', '🚨 พฤติกรรมเสี่ยงสูง');
      }
      // ปรับข้อมูลในกระดานทันทีโดยไม่ต้องรอรอบรีเฟรช
      if (snap) {
        const idx = data.attempts.findIndex((a) => a.id === snap.id);
        if (idx >= 0) data.attempts[idx] = snap;
        renderGrid();
      }
    };
    const onStarted = () => refresh();
    const onFinished = () => refresh();
    const onProgress = (payload) => {
      const target = data.attempts.find((a) => a.id === payload.attempt_id);
      if (target) {
        target.answered_count = payload.answered_count;
        target.progress = target.total_questions
          ? Math.round((payload.answered_count / target.total_questions) * 100) : 0;
      }
    };

    sock.on('violation:new', onViolation);
    sock.on('attempt:started', onStarted);
    sock.on('attempt:finished', onFinished);
    sock.on('attempt:progress', onProgress);
    handlers.push(['violation:new', onViolation], ['attempt:started', onStarted],
      ['attempt:finished', onFinished], ['attempt:progress', onProgress]);
  }

  const poll = setInterval(refresh, 20000);

  /* ------------------------------ โครงหน้า ------------------------------ */

  const roomSelect = el('select', { onChange: (e) => { roomFilter = e.target.value; renderGrid(); } },
    el('option', { value: '' }, 'ทุกห้องสอบ'),
    ...data.rooms.map((r) => el('option', { value: r.id }, r.name)));

  mount(root,
    el('div', { class: 'toolbar' },
      el('button', { class: 'btn secondary sm', onClick: () => navigate('/proctor') }, '← กลับ'),
      el('div', {},
        el('h2', { style: { margin: 0 }, text: data.exam.title }),
        el('div', { class: 'text-sm text-muted', text: `${data.exam.subject_name} · ` +
          (data.window.is_open ? `เหลือเวลาสอบ ${humanDuration(data.window.seconds_to_end)}`
            : data.window.before_start ? 'ยังไม่ถึงเวลาสอบ' : 'ปิดสอบแล้ว') })),
      el('div', { class: 'spacer' }),
      roomSelect,
      el('button', { class: 'btn secondary sm', onClick: () => {
        viewMode = viewMode === 'grid' ? 'table' : 'grid';
        localStorage.setItem('proctorView', viewMode);
        renderGrid();
      } }, '🔄 สลับมุมมอง'),
      el('button', { class: 'btn sm', onClick: broadcast }, '📢 ประกาศถึงผู้สอบ'),
      el('button', { class: 'btn secondary sm', onClick: () => showRiskReport(id) }, '📑 รายงานความเสี่ยง'),
      data.can_manage ? el('button', { class: 'btn danger sm', onClick: async () => {
        const reason = await promptDialog('เหตุผลในการเก็บข้อสอบทั้งห้อง', {
          title: '⛔ เก็บข้อสอบทุกคน', value: 'ผู้คุมสอบสั่งเก็บข้อสอบ' });
        if (!reason) return;
        if (!await confirmDialog('ยืนยันเก็บข้อสอบและส่งให้ผู้เข้าสอบทุกคนที่กำลังสอบอยู่',
          { danger: true, confirmText: 'เก็บข้อสอบ' })) return;
        const res = await api.post(`/proctor/exams/${id}/force-submit`, { reason });
        toast(res.message, 'success');
        refresh();
      } }, '⛔ เก็บข้อสอบทั้งห้อง') : null
    ),

    summaryHost,

    el('div', { class: 'grid', style: { gridTemplateColumns: 'minmax(0,2.1fr) minmax(0,1fr)' } },
      el('div', {},
        el('div', { class: 'toolbar' },
          el('h3', { style: { margin: 0 }, text: '👥 ผู้เข้าสอบ' }),
          el('div', { class: 'spacer' }),
          selectionLabel,
          el('button', { class: 'btn sm warning', onClick: () => bulkCommand('warn') }, '⚠️ เตือน'),
          el('button', { class: 'btn sm secondary', onClick: () => bulkCommand('message') }, '💬 ส่งข้อความ'),
          el('button', { class: 'btn sm secondary', onClick: () => bulkCommand('lock') }, '🔒 ล็อก'),
          el('button', { class: 'btn sm success', onClick: () => bulkCommand('unlock') }, '🔓 ปลดล็อก')),
        gridHost),
      el('div', { class: 'card' },
        el('div', { class: 'card-head' }, el('h3', { text: '🚨 เหตุการณ์เรียลไทม์' })),
        feedHost)
    ),

    notStartedHost
  );

  renderSummary();
  renderGrid();

  return () => {
    clearInterval(poll);
    for (const [event, handler] of handlers) sock?.off(event, handler);
    sock?.emit('proctor:unwatch', id);
  };
}

function statBox(icon, value, label, cls) {
  return el('div', { class: `stat ${cls === 'red' ? 'danger' : cls === 'green' ? 'success' : ''}` },
    el('div', { class: 'stat-icon', text: icon }),
    el('div', {}, el('div', { class: 'value', text: value }), el('div', { class: 'label', text: label })));
}

function miniStat(label, value) {
  return el('div', { class: 'stat-box' },
    el('div', { class: 'k', text: label }),
    el('div', { class: 'v', style: { fontSize: '1rem' }, text: value }));
}

async function showRiskReport(examId) {
  const m = modal({ title: '📑 รายงานพฤติกรรมเสี่ยงต่อการทุจริต', size: 'xwide', body: loading() });
  const data = await api.get(`/proctor/exams/${examId}/risk-report`);

  mount(m.box.querySelector('.modal-body'),
    el('div', { class: 'grid cols-4', style: { marginBottom: '1rem' } },
      ...data.summary.by_level.map((l) => el('div', { class: 'stat-box' },
        el('div', { class: 'k', text: l.label }),
        el('div', { class: 'v', style: { color: l.color }, text: String(l.count) })))),
    el('div', { class: 'toolbar' },
      el('span', { class: 'text-sm text-muted',
        text: `ผู้เข้าสอบ ${data.summary.total} คน · ถูกตั้งข้อสงสัย ${data.summary.flagged} คน · ` +
              `มีข้อสังเกตเพิ่มเติม ${data.summary.with_suspicion} คน` }),
      el('div', { class: 'spacer' }),
      el('button', { class: 'btn sm secondary', onClick: () =>
        download(`/proctor/exams/${examId}/risk-report/export`, `risk-report-${examId}.csv`)
          .catch((e) => toast(e.message, 'error')) }, '📤 ส่งออก CSV')),
    table([
      { key: 'full_name', label: 'นักเรียน', render: (r) => el('div', {},
        el('div', { style: { fontWeight: '600' }, text: r.full_name }),
        el('div', { class: 'text-xs text-muted',
          text: `${r.student_code || ''} ${r.classroom_name || ''} ${r.room_name || ''}` })) },
      { key: 'risk_score', label: 'คะแนนเสี่ยง', align: 'center', render: (r) =>
        el('span', { class: 'badge', style: { background: `${r.risk_color}22`, color: r.risk_color },
          text: `${r.risk_score} (${r.risk_label})` }) },
      { key: 'violation_types', label: 'พฤติกรรมที่พบ', render: (r) => r.violation_types.length
        ? el('div', { class: 'pill-row' }, r.violation_types.map((v) =>
            badge(`${v.label} ×${v.count}`, 'yellow')))
        : '-' },
      { key: 'suspicion_flags', label: 'ข้อสังเกตจากระบบ', render: (r) => r.suspicion_flags.length
        ? el('ul', { class: 'text-xs', style: { margin: 0, paddingLeft: '1rem' } },
            r.suspicion_flags.map((f) => el('li', { text: f })))
        : '-' },
      { key: 'percent', label: 'คะแนนสอบ', align: 'right', render: (r) =>
        r.percent !== null ? `${num(r.percent, 1)}%` : '-' },
      { key: 'time_spent_sec', label: 'เวลาที่ใช้', align: 'right',
        render: (r) => humanDuration(r.time_spent_sec) },
    ], data.report, { emptyMessage: 'ไม่พบข้อมูล',
      rowClass: (r) => (r.risk_level === 'critical' ? 'row-danger'
        : r.risk_level === 'high' ? 'row-warning' : '') })
  );
}
