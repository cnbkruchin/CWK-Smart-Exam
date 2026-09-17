/**
 * ============================================================================
 *  ระบบป้องกันการทุจริตระหว่างสอบ (ฝั่งเบราว์เซอร์)
 * ----------------------------------------------------------------------------
 *  ครอบคลุม
 *   - บังคับโหมดเต็มหน้าจอ และตรวจจับการออกจากเต็มหน้าจอ
 *   - ตรวจจับการสลับแท็บ / สลับหน้าต่าง / ย่อหน้าจอ
 *   - ปิดกั้นการคัดลอก วาง คลิกขวา ลากข้อความ และการเลือกข้อความ
 *   - ปิดกั้นปุ่มลัดสำหรับค้นหาข้อมูล เปิดแท็บใหม่ พิมพ์ บันทึกหน้า และ DevTools
 *   - ตรวจจับการเปิดเครื่องมือนักพัฒนา
 *   - ตรวจจับการเปิดข้อสอบหลายแท็บ/หลายอุปกรณ์พร้อมกัน
 *   - ถ่ายภาพจากกล้องเป็นระยะ (เมื่อเปิดใช้งาน)
 *  ทุกเหตุการณ์จะถูกส่งไปบันทึกที่เซิร์ฟเวอร์และแจ้งผู้คุมสอบแบบเรียลไทม์
 * ============================================================================
 */

const BLOCKED_COMBOS = [
  // [เงื่อนไข, ประเภทพฤติกรรม, คำอธิบาย]
  { test: (e) => e.key === 'F12', type: 'devtools_open', detail: 'กดปุ่ม F12' },
  { test: (e) => e.ctrlKey && e.shiftKey && ['I', 'J', 'C'].includes(e.key.toUpperCase()),
    type: 'devtools_open', detail: 'กด Ctrl+Shift+I/J/C' },
  { test: (e) => (e.ctrlKey || e.metaKey) && e.key.toUpperCase() === 'U',
    type: 'devtools_open', detail: 'กด Ctrl+U (ดูซอร์สโค้ด)' },
  { test: (e) => (e.ctrlKey || e.metaKey) && ['F', 'E', 'G'].includes(e.key.toUpperCase()),
    type: 'search_shortcut', detail: 'กดปุ่มลัดค้นหาข้อมูล' },
  { test: (e) => (e.ctrlKey || e.metaKey) && e.key.toUpperCase() === 'P',
    type: 'print_attempt', detail: 'กด Ctrl+P (สั่งพิมพ์)' },
  { test: (e) => (e.ctrlKey || e.metaKey) && e.key.toUpperCase() === 'S',
    type: 'print_attempt', detail: 'กด Ctrl+S (บันทึกหน้าเว็บ)' },
  { test: (e) => (e.ctrlKey || e.metaKey) && ['T', 'N'].includes(e.key.toUpperCase()),
    type: 'new_tab_attempt', detail: 'กดเปิดแท็บ/หน้าต่างใหม่' },
  { test: (e) => (e.ctrlKey || e.metaKey) && e.key.toUpperCase() === 'W',
    type: 'navigation_attempt', detail: 'กดปิดแท็บ' },
  { test: (e) => e.key === 'PrintScreen', type: 'screenshot_attempt', detail: 'กดปุ่ม PrintScreen' },
  { test: (e) => e.altKey && e.key === 'Tab', type: 'tab_switch', detail: 'กด Alt+Tab' },
];

export class AntiCheat {
  /**
   * @param {object} options
   * @param {number} options.attemptId
   * @param {object} options.security การตั้งค่าความปลอดภัยของข้อสอบ
   * @param {function} options.onViolation เรียกเมื่อบันทึกพฤติกรรมสำเร็จ (รับผลจากเซิร์ฟเวอร์)
   * @param {function} options.onWarn แสดงคำเตือนบนหน้าจอ
   * @param {function} options.report ฟังก์ชันส่งข้อมูลไปเซิร์ฟเวอร์
   */
  constructor({ attemptId, security, onViolation, onWarn, report }) {
    this.attemptId = attemptId;
    this.security = security || {};
    this.onViolation = onViolation || (() => {});
    this.onWarn = onWarn || (() => {});
    this.report = report;

    this.active = false;
    this.listeners = [];
    this.timers = [];
    this.lastEventAt = new Map();
    this.queue = [];
    this.flushing = false;
    this.channel = null;
    this.videoStream = null;
  }

  /* ------------------------------ เริ่ม/หยุด ------------------------------ */

  start() {
    if (this.active) return;
    this.active = true;

    this._guardTabSwitch();
    this._guardClipboard();
    this._guardContextMenu();
    this._guardKeyboard();
    this._guardDevTools();
    this._guardMultiTab();
    this._guardNavigation();
    this._guardWebcam();
  }

  stop() {
    this.active = false;
    for (const off of this.listeners) {
      try { off(); } catch { /* ignore */ }
    }
    this.listeners = [];
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    try { this.channel?.close(); } catch { /* ignore */ }
    this.channel = null;
    if (this.videoStream) {
      this.videoStream.getTracks().forEach((t) => t.stop());
      this.videoStream = null;
    }
    this.exitFullscreen();
  }

  /* ------------------------------ ตัวช่วย ------------------------------ */

  _on(target, event, handler, options) {
    target.addEventListener(event, handler, options);
    this.listeners.push(() => target.removeEventListener(event, handler, options));
  }

  /** บันทึกพฤติกรรม โดยกันไม่ให้ส่งซ้ำถี่เกินไป */
  flag(type, detail, meta = null, throttleMs = 1200) {
    if (!this.active) return;
    const now = Date.now();
    const last = this.lastEventAt.get(type) || 0;
    if (now - last < throttleMs) return;
    this.lastEventAt.set(type, now);

    this.queue.push({ type, detail, meta });
    this._flush();
  }

  async _flush() {
    if (this.flushing || !this.queue.length) return;
    this.flushing = true;
    while (this.queue.length) {
      const item = this.queue.shift();
      try {
        const result = await this.report(item);
        if (result && !result.ignored) {
          this.onViolation(result);
          if (result.warning) this.onWarn(result.warning, result.action);
        }
      } catch {
        // ส่งไม่สำเร็จ (เช่น เน็ตหลุด) — ไม่ขัดจังหวะการสอบ
      }
    }
    this.flushing = false;
  }

  /* --------------------------- โหมดเต็มหน้าจอ --------------------------- */

  async requestFullscreen() {
    const target = document.documentElement;
    try {
      if (target.requestFullscreen) await target.requestFullscreen({ navigationUI: 'hide' });
      else if (target.webkitRequestFullscreen) await target.webkitRequestFullscreen();
      else if (target.msRequestFullscreen) await target.msRequestFullscreen();
      return true;
    } catch {
      return false;
    }
  }

  exitFullscreen() {
    try {
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen();
      else if (document.webkitFullscreenElement && document.webkitExitFullscreen) document.webkitExitFullscreen();
    } catch { /* ignore */ }
  }

  isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement);
  }

  /* ------------------------ ตรวจจับการสลับหน้าจอ ------------------------ */

  _guardTabSwitch() {
    if (!this.security.detect_tab_switch) return;

    this._on(document, 'visibilitychange', () => {
      if (document.hidden) {
        this.flag('tab_switch', 'สลับไปหน้าต่าง/แท็บอื่นระหว่างสอบ');
      }
    });

    this._on(window, 'blur', () => {
      // การเปิด DevTools ก็ทำให้เกิด blur ได้ จึงบันทึกแยกประเภทกัน
      if (!document.hidden) this.flag('window_blur', 'ออกจากหน้าต่างข้อสอบ', null, 2500);
    });

    this._on(document, 'mouseleave', (e) => {
      if (e.clientY <= 0) this.flag('mouse_leave', 'เลื่อนเมาส์ออกนอกหน้าต่างด้านบน', null, 8000);
    });

    if (this.security.require_fullscreen) {
      const onChange = () => {
        if (!this.isFullscreen() && this.active) {
          this.flag('fullscreen_exit', 'ออกจากโหมดเต็มหน้าจอ');
          this.onWarn('กรุณากลับเข้าสู่โหมดเต็มหน้าจอเพื่อทำข้อสอบต่อ', 'fullscreen');
        }
      };
      this._on(document, 'fullscreenchange', onChange);
      this._on(document, 'webkitfullscreenchange', onChange);
    }

    let lastSize = `${window.innerWidth}x${window.innerHeight}`;
    this._on(window, 'resize', () => {
      const size = `${window.innerWidth}x${window.innerHeight}`;
      if (size !== lastSize) {
        lastSize = size;
        this.flag('window_resize', `ปรับขนาดหน้าต่างเป็น ${size}`, null, 5000);
      }
    });
  }

  /* --------------------------- คัดลอก/วาง --------------------------- */

  _guardClipboard() {
    if (!this.security.block_copy_paste) return;
    const block = (type, detail) => (e) => {
      e.preventDefault();
      this.flag(type, detail);
      return false;
    };
    this._on(document, 'copy', block('copy', 'พยายามคัดลอกข้อความในข้อสอบ'));
    this._on(document, 'cut', block('cut', 'พยายามตัดข้อความในข้อสอบ'));
    this._on(document, 'paste', block('paste', 'พยายามวางข้อความจากภายนอก'));
    this._on(document, 'dragstart', (e) => { e.preventDefault(); });

    // ห้ามเลือกข้อความ (ยกเว้นช่องกรอกคำตอบ)
    this._on(document, 'selectstart', (e) => {
      const tag = e.target?.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA') e.preventDefault();
    });
  }

  _guardContextMenu() {
    if (!this.security.block_right_click) return;
    this._on(document, 'contextmenu', (e) => {
      e.preventDefault();
      this.flag('right_click', 'คลิกขวาระหว่างสอบ', null, 4000);
      return false;
    });
  }

  /* ----------------------------- ปุ่มลัด ----------------------------- */

  _guardKeyboard() {
    this._on(document, 'keydown', (e) => {
      for (const rule of BLOCKED_COMBOS) {
        if (!rule.test(e)) continue;
        // ปิดกั้นเฉพาะเมื่อเปิดใช้งานการป้องกันที่เกี่ยวข้อง
        const needsDevtoolsGuard = ['devtools_open', 'search_shortcut', 'print_attempt',
                                    'new_tab_attempt', 'navigation_attempt', 'screenshot_attempt'];
        if (needsDevtoolsGuard.includes(rule.type) && !this.security.block_devtools) continue;
        e.preventDefault();
        e.stopPropagation();
        this.flag(rule.type, rule.detail);
        this.onWarn(`ระบบไม่อนุญาตให้ใช้ปุ่มลัดนี้ระหว่างสอบ (${rule.detail})`, 'key');
        return false;
      }
      return true;
    }, true);

    // ล้างคลิปบอร์ดเมื่อพยายามจับภาพหน้าจอ
    this._on(document, 'keyup', (e) => {
      if (e.key === 'PrintScreen' && this.security.block_devtools) {
        navigator.clipboard?.writeText('การจับภาพหน้าจอระหว่างสอบถูกบันทึกไว้แล้ว').catch(() => {});
      }
    });
  }

  /* -------------------- ตรวจจับเครื่องมือนักพัฒนา -------------------- */

  _guardDevTools() {
    if (!this.security.block_devtools) return;

    let wasOpen = false;
    const timer = setInterval(() => {
      if (!this.active) return;
      // ตรวจจากส่วนต่างของขนาดหน้าต่าง (DevTools แบบ dock จะทำให้ต่างกันมาก)
      const widthGap = window.outerWidth - window.innerWidth;
      const heightGap = window.outerHeight - window.innerHeight;
      const isOpen = widthGap > 180 || heightGap > 200;
      if (isOpen && !wasOpen) {
        this.flag('devtools_open', `ตรวจพบการเปิดเครื่องมือนักพัฒนา (ส่วนต่าง ${widthGap}x${heightGap} px)`);
        this.onWarn('ตรวจพบการเปิดเครื่องมือนักพัฒนา กรุณาปิดทันที มิฉะนั้นอาจถูกยุติการสอบ', 'devtools');
      }
      wasOpen = isOpen;
    }, 2000);
    this.timers.push(timer);
  }

  /* ------------------- ตรวจจับการเปิดหลายแท็บ ------------------- */

  _guardMultiTab() {
    if (!this.security.single_session) return;
    const key = `cwk_exam_${this.attemptId}`;
    const myId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    try {
      this.channel = new BroadcastChannel(key);
      this.channel.onmessage = (e) => {
        if (e.data?.from && e.data.from !== myId) {
          this.flag('multi_session', 'ตรวจพบการเปิดข้อสอบในแท็บ/หน้าต่างอื่นพร้อมกัน');
          this.onWarn('ตรวจพบการเปิดข้อสอบหลายหน้าต่างพร้อมกัน กรุณาปิดหน้าต่างอื่นทันที', 'multi');
        }
      };
      const timer = setInterval(() => {
        if (this.active) this.channel?.postMessage({ from: myId, at: Date.now() });
      }, 4000);
      this.timers.push(timer);
    } catch {
      // เบราว์เซอร์ที่ไม่รองรับ BroadcastChannel ใช้ localStorage แทน
      const timer = setInterval(() => {
        if (!this.active) return;
        try {
          const raw = localStorage.getItem(key);
          const data = raw ? JSON.parse(raw) : null;
          if (data && data.owner !== myId && Date.now() - data.at < 9000) {
            this.flag('multi_session', 'ตรวจพบการเปิดข้อสอบในแท็บอื่นพร้อมกัน');
          }
          localStorage.setItem(key, JSON.stringify({ owner: myId, at: Date.now() }));
        } catch { /* ignore */ }
      }, 4000);
      this.timers.push(timer);
    }
  }

  /* --------------------- ป้องกันการออกจากหน้าสอบ --------------------- */

  _guardNavigation() {
    const onBeforeUnload = (e) => {
      if (!this.active) return undefined;
      this.flag('navigation_attempt', 'พยายามปิด/รีเฟรชหน้าข้อสอบ', null, 500);
      e.preventDefault();
      e.returnValue = 'หากออกจากหน้านี้ ระบบจะบันทึกเป็นพฤติกรรมเสี่ยง และเวลาสอบยังคงเดินต่อ';
      return e.returnValue;
    };
    this._on(window, 'beforeunload', onBeforeUnload);

    // ปิดกั้นปุ่มย้อนกลับของเบราว์เซอร์
    history.pushState(null, '', location.href);
    this._on(window, 'popstate', () => {
      history.pushState(null, '', location.href);
      this.flag('navigation_attempt', 'กดปุ่มย้อนกลับของเบราว์เซอร์');
      this.onWarn('ไม่สามารถออกจากหน้าข้อสอบได้ กรุณาส่งข้อสอบเมื่อทำเสร็จ', 'nav');
    });
  }

  /* --------------------------- กล้องเฝ้าระวัง --------------------------- */

  async _guardWebcam() {
    if (!this.security.webcam_monitor) return;
    try {
      this.videoStream = await navigator.mediaDevices.getUserMedia({
        video: { width: 320, height: 240 }, audio: false,
      });
    } catch {
      this.flag('heartbeat_lost', 'ไม่สามารถเปิดกล้องเพื่อเฝ้าระวังได้', null, 60000);
      this.onWarn('ข้อสอบนี้กำหนดให้เปิดกล้องระหว่างสอบ กรุณาอนุญาตการใช้กล้องแล้วรีเฟรชหน้า', 'webcam');
      return;
    }

    const video = document.createElement('video');
    video.srcObject = this.videoStream;
    video.muted = true;
    video.playsInline = true;
    await video.play().catch(() => {});

    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 240;
    const ctx = canvas.getContext('2d');

    const capture = async () => {
      if (!this.active || !this.onSnapshot) return;
      try {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        await this.onSnapshot(canvas.toDataURL('image/jpeg', 0.55));
      } catch { /* ignore */ }
    };
    const interval = Math.max(15, this.security.webcam_interval || 60) * 1000;
    this.timers.push(setInterval(capture, interval));
    setTimeout(capture, 3000);
  }
}

/** สร้างลายน้ำชื่อผู้สอบเพื่อยับยั้งการแคปหน้าจอส่งต่อ */
export function createWatermark(text) {
  const node = document.createElement('div');
  node.className = 'watermark';
  node.setAttribute('aria-hidden', 'true');
  const items = [];
  for (let i = 0; i < 28; i++) items.push(`<span>${text}</span>`);
  node.innerHTML = items.join('');
  return node;
}
