/**
 * กราฟแบบ SVG (ไม่ต้องพึ่งไลบรารีภายนอก ใช้งานได้แม้ไม่มีอินเทอร์เน็ต)
 */
import { el } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
const PALETTE = ['#1d4ed8', '#0891b2', '#16a34a', '#ca8a04', '#ea580c',
                 '#dc2626', '#7c3aed', '#db2777', '#0d9488', '#65a30d'];

function svgEl(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

function wrap(svg) {
  return el('div', { class: 'chart-wrap' }, svg);
}

function niceMax(value) {
  if (value <= 0) return 1;
  const exp = Math.floor(Math.log10(value));
  const base = 10 ** exp;
  const scaled = value / base;
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10;
  return step * base;
}

/**
 * กราฟแท่ง
 * data: [{ label, value, color? }]
 */
export function barChart(data, {
  width = 680, height = 280, valueFormat = (v) => v, title = null, horizontal = false,
} = {}) {
  if (!data?.length) return el('div', { class: 'text-muted text-c', text: 'ไม่มีข้อมูลสำหรับแสดงกราฟ' });

  const padding = { top: title ? 30 : 16, right: 16, bottom: horizontal ? 30 : 58, left: horizontal ? 110 : 46 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;
  const max = niceMax(Math.max(...data.map((d) => d.value || 0), 1));

  const svg = svgEl('svg', { class: 'chart', viewBox: `0 0 ${width} ${height}`, width, height });
  if (title) svg.append(svgEl('text', { x: width / 2, y: 18, 'text-anchor': 'middle',
    'font-size': 13, 'font-weight': 700, fill: '#0f172a' }, title));

  // เส้นแกนและตัวเลขกำกับ
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const value = (max / ticks) * i;
    if (horizontal) {
      const x = padding.left + (plotW / ticks) * i;
      svg.append(svgEl('line', { x1: x, y1: padding.top, x2: x, y2: padding.top + plotH,
        stroke: '#e2e8f0', 'stroke-width': 1 }));
      svg.append(svgEl('text', { x, y: height - padding.bottom + 16, 'text-anchor': 'middle',
        'font-size': 10, fill: '#64748b' }, valueFormat(value)));
    } else {
      const y = padding.top + plotH - (plotH / ticks) * i;
      svg.append(svgEl('line', { x1: padding.left, y1: y, x2: width - padding.right, y2: y,
        stroke: '#e2e8f0', 'stroke-width': 1 }));
      svg.append(svgEl('text', { x: padding.left - 6, y: y + 3, 'text-anchor': 'end',
        'font-size': 10, fill: '#64748b' }, valueFormat(value)));
    }
  }

  const count = data.length;
  data.forEach((d, i) => {
    const color = d.color || PALETTE[i % PALETTE.length];
    const ratio = (d.value || 0) / max;
    if (horizontal) {
      const bandH = plotH / count;
      const barH = Math.min(24, bandH * 0.68);
      const y = padding.top + bandH * i + (bandH - barH) / 2;
      const w = Math.max(0, ratio * plotW);
      svg.append(svgEl('rect', { x: padding.left, y, width: w, height: barH, fill: color, rx: 3 }));
      svg.append(svgEl('text', { x: padding.left - 8, y: y + barH / 2 + 4, 'text-anchor': 'end',
        'font-size': 11, fill: '#334155' }, d.label));
      svg.append(svgEl('text', { x: padding.left + w + 5, y: y + barH / 2 + 4,
        'font-size': 10, fill: '#475569' }, valueFormat(d.value)));
    } else {
      const bandW = plotW / count;
      const barW = Math.min(52, bandW * 0.68);
      const x = padding.left + bandW * i + (bandW - barW) / 2;
      const h = Math.max(0, ratio * plotH);
      const y = padding.top + plotH - h;
      svg.append(svgEl('rect', { x, y, width: barW, height: h, fill: color, rx: 3 },
        svgEl('title', {}, `${d.label}: ${valueFormat(d.value)}`)));
      if (h > 16) {
        svg.append(svgEl('text', { x: x + barW / 2, y: y - 4, 'text-anchor': 'middle',
          'font-size': 10, fill: '#475569' }, valueFormat(d.value)));
      }
      const label = String(d.label);
      svg.append(svgEl('text', {
        x: x + barW / 2, y: padding.top + plotH + 14, 'text-anchor': 'middle',
        'font-size': 10, fill: '#475569',
        transform: label.length > 6 ? `rotate(-35 ${x + barW / 2} ${padding.top + plotH + 14})` : null,
      }, label));
    }
  });

  svg.append(svgEl('line', { x1: padding.left, y1: padding.top + plotH,
    x2: width - padding.right, y2: padding.top + plotH, stroke: '#94a3b8', 'stroke-width': 1.5 }));
  return wrap(svg);
}

/** ฮิสโทแกรมการแจกแจงคะแนน */
export function histogram(bins, { width = 680, height = 260, title = null } = {}) {
  return barChart(
    bins.map((b) => ({ label: `${Math.round(b.from)}-${Math.round(b.to)}`, value: b.count })),
    { width, height, title, valueFormat: (v) => Math.round(v) }
  );
}

/** กราฟเส้น */
export function lineChart(series, {
  width = 680, height = 260, labels = [], title = null, valueFormat = (v) => v,
} = {}) {
  if (!series?.length || !series[0].points?.length) {
    return el('div', { class: 'text-muted text-c', text: 'ไม่มีข้อมูลสำหรับแสดงกราฟ' });
  }
  const padding = { top: title ? 30 : 16, right: 16, bottom: 44, left: 46 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;
  const allValues = series.flatMap((s) => s.points);
  const max = niceMax(Math.max(...allValues, 1));
  const count = Math.max(...series.map((s) => s.points.length));

  const svg = svgEl('svg', { class: 'chart', viewBox: `0 0 ${width} ${height}`, width, height });
  if (title) svg.append(svgEl('text', { x: width / 2, y: 18, 'text-anchor': 'middle',
    'font-size': 13, 'font-weight': 700, fill: '#0f172a' }, title));

  for (let i = 0; i <= 5; i++) {
    const y = padding.top + plotH - (plotH / 5) * i;
    svg.append(svgEl('line', { x1: padding.left, y1: y, x2: width - padding.right, y2: y,
      stroke: '#e2e8f0' }));
    svg.append(svgEl('text', { x: padding.left - 6, y: y + 3, 'text-anchor': 'end',
      'font-size': 10, fill: '#64748b' }, valueFormat((max / 5) * i)));
  }

  const xAt = (i) => padding.left + (count > 1 ? (plotW / (count - 1)) * i : plotW / 2);
  const yAt = (v) => padding.top + plotH - (v / max) * plotH;

  series.forEach((s, si) => {
    const color = s.color || PALETTE[si % PALETTE.length];
    const d = s.points.map((v, i) => `${i === 0 ? 'M' : 'L'}${xAt(i)},${yAt(v)}`).join(' ');
    svg.append(svgEl('path', { d, fill: 'none', stroke: color, 'stroke-width': 2.2,
      'stroke-linejoin': 'round' }));
    s.points.forEach((v, i) => {
      svg.append(svgEl('circle', { cx: xAt(i), cy: yAt(v), r: 3.2, fill: color },
        svgEl('title', {}, `${labels[i] ?? i}: ${valueFormat(v)}`)));
    });
  });

  labels.forEach((label, i) => {
    if (count > 12 && i % Math.ceil(count / 10) !== 0) return;
    svg.append(svgEl('text', { x: xAt(i), y: padding.top + plotH + 15, 'text-anchor': 'middle',
      'font-size': 9.5, fill: '#475569' }, label));
  });

  if (series.length > 1) {
    series.forEach((s, si) => {
      const x = padding.left + si * 110;
      svg.append(svgEl('rect', { x, y: height - 14, width: 10, height: 10, rx: 2,
        fill: s.color || PALETTE[si % PALETTE.length] }));
      svg.append(svgEl('text', { x: x + 14, y: height - 5, 'font-size': 10, fill: '#475569' }, s.name));
    });
  }
  return wrap(svg);
}

/** กราฟวงกลมแบบโดนัท */
export function donutChart(data, { size = 210, thickness = 34, title = null, centerLabel = null } = {}) {
  const total = data.reduce((s, d) => s + (d.value || 0), 0);
  if (!total) return el('div', { class: 'text-muted text-c', text: 'ไม่มีข้อมูล' });

  const r = size / 2 - thickness / 2 - 2;
  const cx = size / 2, cy = size / 2;
  const svg = svgEl('svg', { class: 'chart', viewBox: `0 0 ${size} ${size}`, width: size, height: size });

  let angle = -Math.PI / 2;
  data.forEach((d, i) => {
    const portion = (d.value || 0) / total;
    if (portion <= 0) return;
    const sweep = portion * Math.PI * 2;
    const x1 = cx + r * Math.cos(angle);
    const y1 = cy + r * Math.sin(angle);
    const x2 = cx + r * Math.cos(angle + sweep);
    const y2 = cy + r * Math.sin(angle + sweep);
    const largeArc = sweep > Math.PI ? 1 : 0;
    // วงกลมเต็มวงต้องวาดเป็น 2 ส่วน
    const path = portion >= 0.999
      ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r}`
      : `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2}`;
    svg.append(svgEl('path', {
      d: path, fill: 'none', stroke: d.color || PALETTE[i % PALETTE.length],
      'stroke-width': thickness, 'stroke-linecap': 'butt',
    }, svgEl('title', {}, `${d.label}: ${d.value} (${(portion * 100).toFixed(1)}%)`)));
    angle += sweep;
  });

  if (centerLabel !== null) {
    svg.append(svgEl('text', { x: cx, y: cy - 2, 'text-anchor': 'middle', 'font-size': 22,
      'font-weight': 700, fill: '#0f172a' }, centerLabel));
    if (title) svg.append(svgEl('text', { x: cx, y: cy + 16, 'text-anchor': 'middle',
      'font-size': 11, fill: '#64748b' }, title));
  }

  const legend = el('div', { class: 'flex wrap', style: { gap: '.4rem .9rem', marginTop: '.6rem',
    fontSize: '.8rem', justifyContent: 'center' } },
    data.filter((d) => d.value > 0).map((d, i) => el('span', { class: 'flex', style: { gap: '.3rem' } },
      el('span', { style: { width: '11px', height: '11px', borderRadius: '3px',
        background: d.color || PALETTE[i % PALETTE.length], display: 'inline-block' } }),
      el('span', { text: `${d.label} (${d.value})` })
    ))
  );
  return el('div', { class: 'text-c' }, svg, legend);
}

/**
 * แผนภาพกระจาย ความยาก (p) กับ อำนาจจำแนก (r) — ใช้ดูคุณภาพข้อสอบทั้งฉบับ
 * points: [{ x, y, label, color }]
 */
export function scatterPlot(points, {
  width = 680, height = 420, xLabel = 'ค่าความยาก (p)', yLabel = 'อำนาจจำแนก (r)',
  xMin = 0, xMax = 1, yMin = -0.5, yMax = 1, zones = null, title = null,
} = {}) {
  if (!points?.length) return el('div', { class: 'text-muted text-c', text: 'ไม่มีข้อมูล' });

  const padding = { top: title ? 34 : 18, right: 20, bottom: 48, left: 56 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;
  const xAt = (v) => padding.left + ((v - xMin) / (xMax - xMin)) * plotW;
  const yAt = (v) => padding.top + plotH - ((v - yMin) / (yMax - yMin)) * plotH;

  const svg = svgEl('svg', { class: 'chart', viewBox: `0 0 ${width} ${height}`, width, height });
  if (title) svg.append(svgEl('text', { x: width / 2, y: 18, 'text-anchor': 'middle',
    'font-size': 13, 'font-weight': 700, fill: '#0f172a' }, title));

  // แถบพื้นที่ "ข้อสอบใช้ได้" ตามเกณฑ์
  if (zones) {
    svg.append(svgEl('rect', {
      x: xAt(zones.pMin), y: yAt(yMax),
      width: xAt(zones.pMax) - xAt(zones.pMin), height: yAt(zones.rMin) - yAt(yMax),
      fill: '#16a34a', opacity: .08,
    }));
    svg.append(svgEl('text', { x: (xAt(zones.pMin) + xAt(zones.pMax)) / 2, y: yAt(yMax) + 14,
      'text-anchor': 'middle', 'font-size': 10.5, fill: '#15803d' }, 'พื้นที่ข้อสอบที่ใช้ได้ตามเกณฑ์'));
  }

  // เส้นตาราง
  for (let i = 0; i <= 5; i++) {
    const xv = xMin + ((xMax - xMin) / 5) * i;
    const yv = yMin + ((yMax - yMin) / 5) * i;
    svg.append(svgEl('line', { x1: xAt(xv), y1: padding.top, x2: xAt(xv), y2: padding.top + plotH,
      stroke: '#e2e8f0' }));
    svg.append(svgEl('line', { x1: padding.left, y1: yAt(yv), x2: padding.left + plotW, y2: yAt(yv),
      stroke: '#e2e8f0' }));
    svg.append(svgEl('text', { x: xAt(xv), y: padding.top + plotH + 15, 'text-anchor': 'middle',
      'font-size': 10, fill: '#64748b' }, xv.toFixed(1)));
    svg.append(svgEl('text', { x: padding.left - 7, y: yAt(yv) + 3, 'text-anchor': 'end',
      'font-size': 10, fill: '#64748b' }, yv.toFixed(1)));
  }

  // เส้นเกณฑ์
  if (zones) {
    svg.append(svgEl('line', { x1: padding.left, y1: yAt(zones.rMin), x2: padding.left + plotW,
      y2: yAt(zones.rMin), stroke: '#16a34a', 'stroke-width': 1.5, 'stroke-dasharray': '5,4' }));
  }
  svg.append(svgEl('line', { x1: padding.left, y1: yAt(0), x2: padding.left + plotW, y2: yAt(0),
    stroke: '#94a3b8', 'stroke-width': 1.5 }));

  for (const p of points) {
    const cx = xAt(Math.max(xMin, Math.min(xMax, p.x)));
    const cy = yAt(Math.max(yMin, Math.min(yMax, p.y)));
    svg.append(svgEl('circle', { cx, cy, r: 5, fill: p.color || PALETTE[0], opacity: .8,
      stroke: '#fff', 'stroke-width': 1 },
      svgEl('title', {}, `${p.label}\np = ${p.x?.toFixed(3)}\nr = ${p.y?.toFixed(3)}`)));
  }

  svg.append(svgEl('text', { x: padding.left + plotW / 2, y: height - 6, 'text-anchor': 'middle',
    'font-size': 11.5, fill: '#334155', 'font-weight': 600 }, xLabel));
  svg.append(svgEl('text', { x: 14, y: padding.top + plotH / 2, 'text-anchor': 'middle',
    'font-size': 11.5, fill: '#334155', 'font-weight': 600,
    transform: `rotate(-90 14 ${padding.top + plotH / 2})` }, yLabel));

  return wrap(svg);
}

export { PALETTE };
