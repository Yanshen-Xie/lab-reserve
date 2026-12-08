// 极简的图示绘制脚本：按坐标放置图形、画连线，输出 SVG。各图的 HTML 只提供数据。
// 节点 { id, x, y, w, h, shape, label, sub, attrs, fill, stroke, bold }
//   shape: rect | round | diamond | ellipse | entity | store | circle | text | group
// 连线 { from, to, label, dashed, arrow(默认 true), via:[[x,y]...], fromSide/toSide, endLabels:[起点旁, 终点旁] }
(function () {
  const FONT = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif';
  const C = { line: '#64748b', text: '#1f2937', sub: '#6b7280', fill: '#ffffff', stroke: '#94a3b8', accent: '#2f5bea' };
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  };
  const text = (parent, x, y, s, o = {}) => {
    const t = el('text', { x, y, 'font-family': FONT, 'font-size': o.size || 14, fill: o.fill || C.text,
      'text-anchor': o.anchor || 'middle', 'dominant-baseline': 'central', 'font-weight': o.bold ? 600 : 400 }, parent);
    t.textContent = s;
    return t;
  };

  // 从节点中心沿方向 (dx, dy) 射出，与节点边界的交点
  function borderPoint(n, dx, dy) {
    const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
    if (dx === 0 && dy === 0) return [cx, cy];
    if (n.shape === 'diamond') {
      const t = 1 / (Math.abs(dx) / (n.w / 2) + Math.abs(dy) / (n.h / 2));
      return [cx + dx * t, cy + dy * t];
    }
    if (n.shape === 'ellipse' || n.shape === 'circle') {
      const a = n.w / 2, b = n.h / 2;
      const t = 1 / Math.sqrt((dx * dx) / (a * a) + (dy * dy) / (b * b));
      return [cx + dx * t, cy + dy * t];
    }
    const tx = dx !== 0 ? (n.w / 2) / Math.abs(dx) : Infinity;
    const ty = dy !== 0 ? (n.h / 2) / Math.abs(dy) : Infinity;
    const t = Math.min(tx, ty);
    return [cx + dx * t, cy + dy * t];
  }
  const sidePoint = (n, side) => ({
    top: [n.x + n.w / 2, n.y], bottom: [n.x + n.w / 2, n.y + n.h],
    left: [n.x, n.y + n.h / 2], right: [n.x + n.w, n.y + n.h / 2],
  })[side];

  function drawNode(svg, n) {
    const g = el('g', {}, svg);
    const fill = n.fill || C.fill, stroke = n.stroke || C.stroke;
    const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
    switch (n.shape) {
      case 'group':
        el('rect', { x: n.x, y: n.y, width: n.w, height: n.h, rx: 14, fill: n.fill || '#f8fafc', stroke: n.stroke || '#e2e8f0', 'stroke-dasharray': n.dashed ? '6 4' : '' }, g);
        text(g, n.x + 16, n.y + 18, n.label, { anchor: 'start', size: 13, fill: n.color || C.sub, bold: true });
        return;
      case 'text':
        text(g, cx, cy, n.label, { size: n.size || 13, fill: n.color || C.sub, bold: n.bold });
        return;
      case 'diamond':
        el('polygon', { points: `${cx},${n.y} ${n.x + n.w},${cy} ${cx},${n.y + n.h} ${n.x},${cy}`, fill: n.fill || '#fff7ed', stroke: n.stroke || '#f59e0b', 'stroke-width': 1.4 }, g);
        if (n.identifying) el('polygon', { points: `${cx},${n.y+5} ${n.x+n.w-8},${cy} ${cx},${n.y+n.h-5} ${n.x+8},${cy}`, fill: 'none', stroke: n.stroke || '#f59e0b', 'stroke-width': 1 }, g);
        break;
      case 'ellipse':
        el('ellipse', { cx, cy, rx: n.w / 2, ry: n.h / 2, fill, stroke, 'stroke-width': 1.3 }, g);
        break;
      case 'circle':
        el('ellipse', { cx, cy, rx: n.w / 2, ry: n.h / 2, fill: n.fill || C.text, stroke: n.stroke || C.text }, g);
        break;
      case 'store':
        el('rect', { x: n.x, y: n.y, width: n.w, height: n.h, fill: n.fill || '#f8fafc', stroke: 'none' }, g);
        el('line', { x1: n.x, y1: n.y, x2: n.x + n.w, y2: n.y, stroke: n.stroke || '#64748b', 'stroke-width': 1.4 }, g);
        el('line', { x1: n.x, y1: n.y + n.h, x2: n.x + n.w, y2: n.y + n.h, stroke: n.stroke || '#64748b', 'stroke-width': 1.4 }, g);
        el('line', { x1: n.x + 44, y1: n.y, x2: n.x + 44, y2: n.y + n.h, stroke: n.stroke || '#64748b', 'stroke-width': 1.2 }, g);
        text(g, n.x + 22, cy, n.code || 'D', { size: 13, bold: true, fill: C.sub });
        text(g, n.x + 44 + (n.w - 44) / 2, cy, n.label, { size: 14 });
        return;
      case 'entity': {
        const head = 32;
        el('rect', { x: n.x, y: n.y, width: n.w, height: n.h, rx: 6, fill: '#fff', stroke: n.stroke || '#2f5bea', 'stroke-width': 1.5 }, g);
        el('path', { d: `M${n.x} ${n.y + head} H${n.x + n.w}`, stroke: n.stroke || '#2f5bea', 'stroke-width': 1 }, g);
        el('rect', { x: n.x + 0.75, y: n.y + 0.75, width: n.w - 1.5, height: head - 0.75, rx: 5, fill: n.fill || '#eef2ff' }, g);
        text(g, cx, n.y + head / 2, n.label, { size: 14.5, bold: true, fill: '#1e3a8a' });
        (n.attrs || []).forEach((a, i) => {
          const pk = a.startsWith('#');
          const s = pk ? a.slice(1) : a;
          const t = text(g, n.x + 10, n.y + head + 15 + i * 19, s, { anchor: 'start', size: 12.5, fill: pk ? C.text : C.sub, bold: pk });
          if (pk) {
            if (n.weak) {
              const len = t.getComputedTextLength() || s.length * 7;
              el('line', { x1:n.x+10,y1:n.y+head+23+i*19,x2:n.x+10+len,y2:n.y+head+23+i*19,stroke:C.text,'stroke-width':1,'stroke-dasharray':'3 2' }, g);
            } else t.setAttribute('text-decoration', 'underline');
          }
        });
        if (n.weak) el('rect', { x:n.x+4,y:n.y+4,width:n.w-8,height:n.h-8,rx:3,fill:'none',stroke:n.stroke || '#2f5bea','stroke-width':1 }, g);
        return;
      }
      default:
        el('rect', { x: n.x, y: n.y, width: n.w, height: n.h, rx: n.shape === 'round' ? n.h / 2 : (n.rx ?? 8), fill, stroke, 'stroke-width': n.sw || 1.3 }, g);
    }
    if (n.shape === 'circle') return;
    const lines = String(n.label).split('\n');
    const total = lines.length + (n.sub ? 1 : 0);
    lines.forEach((l, i) => text(g, cx, cy + (i - (total - 1) / 2) * 18, l, { size: n.size || 14, bold: n.bold !== false && n.shape !== 'ellipse', fill: n.color || C.text }));
    if (n.sub) text(g, cx, cy + (lines.length - (total - 1) / 2) * 18, n.sub, { size: 12, fill: C.sub });
  }

  function drawEdge(svg, e, nodes) {
    const a = nodes[e.from], b = nodes[e.to];
    const via = e.via || [];
    const first = via[0] || [b.x + b.w / 2, b.y + b.h / 2];
    const last = via[via.length - 1] || [a.x + a.w / 2, a.y + a.h / 2];
    const p0 = e.fromPt || (e.fromSide ? sidePoint(a, e.fromSide) : borderPoint(a, first[0] - (a.x + a.w / 2), first[1] - (a.y + a.h / 2)));
    const p1 = e.toPt || (e.toSide ? sidePoint(b, e.toSide) : borderPoint(b, last[0] - (b.x + b.w / 2), last[1] - (b.y + b.h / 2)));
    const pts = [p0, ...via, p1];
    const color = e.color || C.line;
    el('polyline', {
      points: pts.map((p) => p.join(',')).join(' '), fill: 'none', stroke: color, 'stroke-width': e.width || 1.4,
      'stroke-dasharray': e.dashed ? '5 4' : '', 'marker-end': e.arrow === false ? '' : `url(#arrow-${color.replace('#', '')})`,
    }, svg);
    if (e.label) {
      const i = Math.floor((pts.length - 1) / 2);
      const [x, y] = e.labelAt || [(pts[i][0] + pts[i + 1][0]) / 2 + (e.dx || 0), (pts[i][1] + pts[i + 1][1]) / 2 + (e.dy || 0)];
      const t = text(svg, x, y, e.label, { size: e.size || 12.5, fill: e.labelColor || '#334155' });
      const bb = t.getBBox();
      const bg = el('rect', { x: bb.x - 4, y: bb.y - 2, width: bb.width + 8, height: bb.height + 4, rx: 4, fill: '#fff', opacity: 0.92 });
      svg.insertBefore(bg, t);
    }
    (e.endLabels || []).forEach((lab, k) => {
      if (!lab) return;
      const p = k === 0 ? pts[0] : pts[pts.length - 1];
      const q = k === 0 ? pts[1] : pts[pts.length - 2];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const ux = (q[0] - p[0]) / len, uy = (q[1] - p[1]) / len;
      text(svg, p[0] + ux * 16 - uy * 10, p[1] + uy * 16 + ux * 10, lab, { size: 13, bold: true, fill: '#b45309' });
    });
  }

  window.drawDiagram = function (spec) {
    const svg = el('svg', { xmlns: NS, width: spec.width, height: spec.height, viewBox: `0 0 ${spec.width} ${spec.height}` });
    document.getElementById(spec.mount || 'app').appendChild(svg);
    el('rect', { width: spec.width, height: spec.height, fill: '#ffffff' }, svg);
    const defs = el('defs', {}, svg);
    const colors = new Set([C.line, ...(spec.edges || []).map((e) => e.color).filter(Boolean)]);
    colors.forEach((c) => {
      const m = el('marker', { id: `arrow-${c.replace('#', '')}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs);
      el('path', { d: 'M0,0 L10,5 L0,10 z', fill: c }, m);
    });
    if (spec.title) text(svg, spec.width / 2, 26, spec.title, { size: 18, bold: true });
    const nodes = {};
    (spec.nodes || []).forEach((n) => (nodes[n.id] = n));
    (spec.nodes || []).filter((n) => n.shape === 'group').forEach((n) => drawNode(svg, n));
    (spec.edges || []).forEach((e) => drawEdge(svg, e, nodes));
    (spec.nodes || []).filter((n) => n.shape !== 'group').forEach((n) => drawNode(svg, n));
    (spec.notes || []).forEach((t) => text(svg, t.x, t.y, t.text, { size: t.size || 12.5, fill: t.color || C.sub, anchor: t.anchor || 'middle', bold: t.bold }));
  };
})();
