// 3D 위에 덧그리는 것: 이름표, 이상 카드, 거리선, 웹캠 화면의 표식과 박스.
import { POINTS, BY_ID, DOOR, AXES, ANOMALIES, REASONS, PARTS } from './data.js';
import { project, areaCenter, clamp } from './logic.js';
import { toWorld } from './stage.js';
import { FONT } from './materials.js';

export const COLORS = { WAIT: '#5fe4ff', LIT: '#ffdf9e', FAST: '#ffa53a', MISSED: '#ff5d52', bad: '#ff4f5e' };
export const NAMES = { WAIT: '아직', LIT: '비춤', FAST: '너무 빨리 지나감', MISSED: '안 비춤' };
const el = (tag, cls, html = '') => Object.assign(document.createElement(tag), { className: cls, innerHTML: html });

/** 화면에 보일 상태. 점검 중에는 안 간 곳을 아직이라고 하고, 나가기 전 확인 뒤에 안 비춤이라고 한다. */
export function shown(sim, r) {
  if (r.done) return 'LIT';
  if (sim.guide.phase === 'READY') return 'WAIT';
  if (sim.guide.phase === 'INSPECT') return r.good && !sim.measures.some((m) => m.id === r.point.id) ? 'FAST' : 'WAIT';
  return r.state;
}

const anchor = (p) => {
  const n = AXES[p.wall][2], c = [p.x, p.y, p.z];
  if (p.wall === 'floor') return toWorld([c[0], c[1], 6]);
  return toWorld([c[0] + n[0] * 8, c[1] + n[1] * 8, c[2] + 24]);
};

export class Overlay {
  constructor(root, fx) {
    this.fx = fx;
    this.root = root;
    this.labels = {};
    this.showLabels = true;
    for (const p of [...POINTS, DOOR]) {
      const e = el('button', 'pt', p.id ? `<i>${p.id}</i><span><b></b><small></small></span>` : '<span><b>출입구</b></span>');
      if (p.id) e.querySelector('b').textContent = p.name;
      else e.classList.add('door');
      e.dataset.id = p.id;
      root.append(e);
      this.labels[p.id] = { e, p, at: anchor(p), small: e.querySelector('small'), x: 0, y: 0 };
    }
    this.card = el('div', 'callout', '<img alt=""><div><b></b><p></p><small></small><small></small></div>');
    root.append(this.card);
    this.parts = {};
    for (const p of PARTS) {
      const e = el('button', 'pt part', `<span><b>${p.name}</b></span>`);
      e.dataset.part = p.key;
      root.append(e);
      this.parts[p.key] = e;
    }
    this.cardUntil = 0;
    this.bottom = 80; // 아래 단추 줄이 차지하는 높이
    this.top = 64; // 위쪽 진동 알림의 아래
  }
  resize(ratio) {
    this.fx.width = innerWidth * ratio;
    this.fx.height = innerHeight * ratio;
    this.ratio = ratio;
  }
  /** 이상을 찾았을 때 뜨는 카드. */
  callout(find, photo, t, seconds = 5.2) {
    const p = BY_ID[find.id], a = ANOMALIES[find.cls];
    this.card.querySelector('img').src = photo;
    this.card.querySelector('b').textContent = a.label;
    this.card.querySelector('p').textContent = `${p.id}번 ${p.name}`;
    const [score, act] = this.card.querySelectorAll('small');
    score.textContent = `5장면 중 ${find.votes.filter(Boolean).length}장면 · 신뢰도 ${Math.round(find.score * 100)}%`;
    act.textContent = a.act;
    this.cardFor = p;
    this.cardUntil = t + seconds;
  }
  draw(stage, sim, t, { selected, hover, hand, lab, pip }) {
    const g = this.fx.getContext('2d');
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    g.clearRect(0, 0, innerWidth, innerHeight);
    if (lab) this.drawLab(g, stage, lab);
    else for (const e of Object.values(this.parts)) e.hidden = true;
    this.drawLabels(g, stage, sim, t, selected, hover, !!lab);
    if (!lab) {
      this.drawMeasure(g, stage, sim, t);
      this.drawCard(g, stage, t);
      if (stage.view === 'eye') this.drawTurn(g, stage, sim, t);
    } else this.card.classList.remove('on');
    if (hand) this.drawHand(g, stage, hand);
    if (pip) this.drawPip(pip, sim, stage);
  }

  drawLabels(g, stage, sim, t, selected, hover, lab) {
    const list = [], eye = stage.view === 'eye', left = stage.pad.left, right = stage.w - stage.pad.right;
    for (const l of Object.values(this.labels)) {
      const p = l.p, s = !lab && this.showLabels ? stage.screen(l.at) : null;
      const back = p.wall !== 'floor' && !stage.room.side?.[p.wall];
      const card = p === this.cardFor && t < this.cardUntil && !eye; // 같은 내용이 카드에 있다
      l.e.hidden = !s || card || (back && stage.shot) || s.x < left - 30 || s.x > right + 30 || s.y < 4 || s.y > stage.h - this.bottom - 6;
      if (l.e.hidden) continue;
      l.e.classList.toggle('back', back);
      if (p.id) {
        const r = sim.judge.records[p.id], st = shown(sim, r), bad = r.anomalies.length ? ANOMALIES[r.anomalies[0].cls].label : '';
        const text = bad ? (st === 'LIT' ? bad : `${bad} · ${NAMES[st]}`) : st === 'WAIT' ? '' : NAMES[st];
        if (l.text !== text) l.small.textContent = l.text = text;
        l.e.dataset.state = bad ? 'BAD' : st;
        l.e.classList.toggle('sel', selected === p.id || hover === p.id);
        l.e.classList.toggle('goal', sim.guide.target?.id === p.id);
      }
      if (l.lastText !== l.text || !l.w) {
        l.w = l.e.offsetWidth || 90;
        l.lastText = l.text;
      }
      list.push({ l, x: clamp(s.x, left + l.w / 2 + 6, right - l.w / 2 - 6), y: s.y, w: l.w, ax: s.x, ay: s.y });
    }
    // 겹치면 위아래로 밀어낸다
    list.sort((a, b) => a.y - b.y);
    for (let k = 0; k < 6; k++) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i], b = list[j], dx = (a.w + b.w) / 2 + 6 - Math.abs(a.x - b.x), dy = 32 - Math.abs(a.y - b.y);
          if (dx > 0 && dy > 0) {
            const s = a.y <= b.y ? 1 : -1;
            a.y -= (s * dy) / 2;
            b.y += (s * dy) / 2;
          }
        }
      }
    }
    const box = t < this.cardUntil && !eye && !lab ? this.cardBox : null;
    for (const it of list) {
      const { l } = it;
      if (box && it.x + it.w / 2 > box.x - 4 && it.x - it.w / 2 < box.x + box.w + 4 && it.y > box.y - 18 && it.y < box.y + box.h + 18) {
        l.e.hidden = true; // 카드에 가려 반쯤 보이느니 숨긴다
        continue;
      }
      l.x = it.x;
      l.y = l.y && Math.abs(l.y - it.y) < 60 && !eye ? l.y + (it.y - l.y) * 0.35 : it.y;
      l.e.style.transform = `translate(${it.x.toFixed(1)}px, ${l.y.toFixed(1)}px) translate(-50%, -50%)`;
      if (Math.abs(l.y - it.ay) > 18) this.line(g, it.ax, it.ay, it.x, l.y, 'rgba(95,228,255,.35)');
    }
  }
  /** 랜턴 시점에서 빠진 곳이 화면 밖에 있을 때, 그쪽으로 흐르는 화살표. */
  drawTurn(g, stage, sim, t) {
    const p = sim.guide.target;
    if (!p) return;
    const s = stage.screen(this.labels[p.id].at), left = stage.pad.left, right = stage.w - stage.pad.right;
    if (s && s.x > left && s.x < right && s.y > 0 && s.y < stage.h - this.bottom) return;
    const rel = sim.relative(p), side = Math.abs(rel) > 24 ? Math.sign(rel) : 0, down = !side && p.wall === 'floor';
    const cx = side ? (side > 0 ? right - 70 : left + 70) : (left + right) / 2, cy = side ? stage.h * 0.44 : stage.h - this.bottom - 90;
    for (let i = 0; i < 4; i++) {
      const k = (t * 1.6 + i / 4) % 1, d = (k - 0.5) * 60;
      g.save();
      g.translate(cx + side * d, cy + (side ? 0 : (down ? 1 : -1) * d));
      g.rotate(side ? (side > 0 ? 0 : Math.PI) : down ? Math.PI / 2 : -Math.PI / 2);
      g.strokeStyle = `rgba(255,181,71,${Math.sin(k * Math.PI) * 0.95})`;
      g.lineWidth = 5;
      g.lineCap = g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(-9, -20);
      g.lineTo(9, 0);
      g.lineTo(-9, 20);
      g.stroke();
      g.restore();
    }
    this.tag(g, side ? cx - side * 14 : cx, cy + 46, `${p.id}번 ${p.name}`, '#ffd9a0');
  }
  line(g, x0, y0, x1, y1, color, width = 1, dash) {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.setLineDash(dash || []);
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
    g.setLineDash([]);
  }
  /** 랜턴에서 표식까지의 거리. */
  drawMeasure(g, stage, sim, t) {
    const m = sim.focus();
    if (!m || stage.view === 'eye' || sim.guide.phase === 'DONE') return;
    const p = BY_ID[m.id], a = stage.screen(stage.spot.position), b = stage.screen(toWorld([p.x, p.y, p.z]));
    if (!a || !b) return;
    const col = m.reason ? 'rgba(255,165,58,.95)' : 'rgba(255,236,200,.95)';
    this.line(g, a.x, a.y, b.x, b.y, m.reason ? 'rgba(255,165,58,.6)' : 'rgba(255,236,200,.65)', 1.2, [6, 5]);
    g.lineDashOffset = -t * 30;
    const s = 9;
    g.strokeStyle = col;
    g.lineWidth = 1.6;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      g.beginPath();
      g.moveTo(b.x + sx * s, b.y + sy * (s - 5));
      g.lineTo(b.x + sx * s, b.y + sy * s);
      g.lineTo(b.x + sx * (s - 5), b.y + sy * s);
      g.stroke();
    }
    this.tag(g, (a.x + b.x) / 2, (a.y + b.y) / 2, m.reason ? `${Math.round(m.distance)}cm · ${REASONS[m.reason]}` : `${Math.round(m.distance)}cm`, col);
  }
  tag(g, x, y, text, color) {
    g.font = `600 12px ${FONT}`;
    const w = g.measureText(text).width + 14;
    g.fillStyle = 'rgba(6,10,18,.8)';
    g.beginPath();
    g.roundRect(x - w / 2, y - 10, w, 20, 6);
    g.fill();
    g.fillStyle = color;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, x, y + 0.5);
  }
  drawCard(g, stage, t) {
    const on = this.cardFor && t < this.cardUntil && stage.view !== 'eye';
    this.card.classList.toggle('on', !!on);
    if (!on) return;
    const s = stage.screen(toWorld(areaCenter(this.cardFor)));
    if (!s) return;
    const w = this.card.offsetWidth, h = this.card.offsetHeight, left = s.x - stage.pad.left > stage.w - stage.pad.right - s.x, low = stage.h - this.bottom - h - 70;
    const x = Math.min(Math.max(left ? s.x - w - 86 : s.x + 86, stage.pad.left + 12), stage.w - stage.pad.right - w - 12);
    let y = Math.max(this.top, Math.min(s.y - h - 46, low));
    // 좁은 화면에서는 옆자리가 없다. 카드를 지점의 위나 아래에 두고 선도 위아래로 잇는다
    const over = s.x > x - 30 && s.x < x + w + 30;
    if (over && y + h > s.y - 40) y = Math.max(this.top, Math.min(s.y + 104, low));
    this.cardBox = { x, y, w, h };
    this.card.style.transform = `translate(${x}px, ${y}px)`;
    const up = y > s.y, ex = over ? clamp(s.x, x + 18, x + w - 18) : left ? x + w : x, ey = over ? (up ? y : y + h) : y + h / 2;
    g.strokeStyle = COLORS.bad;
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(s.x, s.y);
    if (over) g.lineTo(ex, ey + (up ? -16 : 16));
    else g.lineTo(ex + (left ? 26 : -26), ey);
    g.lineTo(ex, ey);
    g.stroke();
    g.fillStyle = COLORS.bad;
    g.beginPath();
    g.arc(s.x, s.y, 3.4, 0, 7);
    g.fill();
  }

  drawLab(g, stage, lab) {
    const list = [];
    for (const p of PARTS) {
      const part = stage.big.parts[p.key], e = this.parts[p.key];
      const at = part.center.clone().add(part.group.position).multiplyScalar(10), s = stage.screen(at);
      e.hidden = !s || stage.explode < 0.12 || !this.showLabels;
      if (e.hidden) continue;
      e.classList.toggle('sel', lab.part === p.key);
      const mid = stage.pad.left + (stage.w - stage.pad.left - stage.pad.right) / 2, side = s.x < mid ? -1 : 1;
      list.push({ e, s, side, w: e.offsetWidth, y: s.y - 26, key: p.key });
    }
    for (const side of [-1, 1]) {
      const col = list.filter((i) => i.side === side).sort((a, b) => a.y - b.y);
      if (!col.length) continue;
      // 이름표는 양옆에 한 줄로 세운다
      const out = 26 + stage.perUnit * 0.6; // 부품의 반지름만큼 더 비켜선다
      const edge = side < 0 ? Math.min(...col.map((c) => c.s.x)) - out : Math.max(...col.map((c) => c.s.x)) + out;
      const widest = Math.max(...col.map((c) => c.w)), x = side < 0 ? Math.max(edge, stage.pad.left + widest + 8) : Math.min(edge, stage.w - stage.pad.right - widest - 8);
      for (const c of col) c.x = x;
      for (let i = 1; i < col.length; i++) if (col[i].y - col[i - 1].y < 30) col[i].y = col[i - 1].y + 30;
      const over = col[col.length - 1].y - (stage.h - this.bottom - 24);
      if (over > 0) for (const c of col) c.y -= over;
    }
    for (const i of list) {
      const k = Math.min(1, (stage.explode - 0.12) * 4), sel = lab.part === i.key;
      i.e.style.opacity = k;
      i.e.style.transform = `translate(${i.x}px, ${i.y}px) translate(${i.side < 0 ? '-100%' : '0'}, -50%)`;
      g.strokeStyle = sel ? `rgba(255,181,71,${k})` : `rgba(95,228,255,${0.55 * k})`;
      g.lineWidth = sel ? 1.6 : 1;
      g.beginPath();
      g.moveTo(i.s.x, i.s.y);
      g.lineTo(i.x - i.side * 18, i.y);
      g.lineTo(i.x, i.y);
      g.stroke();
      g.fillStyle = g.strokeStyle;
      g.beginPath();
      g.arc(i.s.x, i.s.y, 2.6, 0, 7);
      g.fill();
    }
  }

  /** 손 홀로그램. 손바닥과 주먹은 겨눈 자리의 바로 아래에, 검지는 손끝이 가리킨 자리에 오게 그린다. */
  drawHand(g, stage, { x, y, gesture, k, lm, aspect, bones }) {
    const point = gesture === 'POINT', d = (a, b) => Math.hypot((lm[a].x - lm[b].x) * aspect, lm[a].y - lm[b].y);
    x = clamp(x, stage.pad.left + 24, stage.w - stage.pad.right - 24);
    y = clamp(y, 24, stage.h - this.bottom - 24);
    const scale = 58 / Math.max(0.02, (d(0, 9) + d(0, 5) + d(5, 17)) / 2.6); // 카메라와의 거리와 상관없이 같은 크기로
    const top = lm.reduce((a, p) => (p.y < a.y ? p : a)), from = point ? lm[8] : { x: (lm[9].x + top.x) / 2, y: top.y - 30 / scale };
    const P = lm.map((p) => [x + (p.x - from.x) * aspect * scale, y + (p.y - from.y) * scale]);
    const color = { OPEN: '95,228,255', FIST: '255,181,71', POINT: '150,240,255', NONE: '130,150,175' }[gesture];
    g.save();
    g.globalAlpha = gesture === 'NONE' ? 0.45 : 0.9;
    g.fillStyle = `rgba(${color},.13)`;
    g.beginPath();
    [0, 1, 5, 9, 13, 17].forEach((i, n) => g[n ? 'lineTo' : 'moveTo'](...P[i]));
    g.closePath();
    g.fill();
    g.lineCap = 'round';
    for (const [a, b] of bones) {
      this.line(g, ...P[a], ...P[b], `rgba(${color},.24)`, 8);
      this.line(g, ...P[a], ...P[b], `rgba(${color},.95)`, 1.6);
    }
    g.fillStyle = '#fff3d6';
    for (const p of P) {
      g.beginPath();
      g.arc(...p, 2.2, 0, 7);
      g.fill();
    }
    g.restore();
    if (point) { // 가리킨 채로 머무는 시간이 차면 그 지점으로 걸어간다
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(95,228,255,.4)';
      g.beginPath();
      g.arc(x, y, 17, 0, 7);
      g.stroke();
      g.strokeStyle = '#ffb547';
      g.beginPath();
      g.arc(x, y, 17, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2);
      g.stroke();
    }
  }

  // ---------------------------------------------------------------- 웹캠 화면

  /** 점검할 곳의 네 모서리(화면의 0~1). 화면 뒤로 넘어가면 null. */
  static area(pose, p, scale = 1) {
    const [r, u] = AXES[p.wall], c = areaCenter(p), a = (p.area[2] / 2) * scale, b = (p.area[3] / 2) * scale;
    const q = [[-a, b], [a, b], [a, -b], [-a, -b]].map(([i, j]) => project(pose, [0, 1, 2].map((n) => c[n] + r[n] * i + u[n] * j)));
    return q.every(Boolean) ? q : null;
  }
  /** 표식과 점검할 곳이 사진의 6할을 채우게 자를 자리. */
  static crop(pose, p) {
    const pts = [...(Overlay.area(pose, p) || []), project(pose, [p.x, p.y, p.z])].filter(Boolean), xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const x0 = Math.min(...xs) - 0.03, x1 = Math.max(...xs) + 0.03, y0 = Math.min(...ys) - 0.03, y1 = Math.max(...ys) + 0.03;
    const zoom = clamp(0.6 / Math.max(x1 - x0, y1 - y0, 0.01), 1, 3), side = 1 / zoom;
    return { zoom, x: clamp((x0 + x1 - side) / 2, 0, 1 - side), y: clamp((y0 + y1 - side) / 2, 0, 1 - side) };
  }
  /** 웹캠 화면 위: 읽은 표식, 점검할 곳, 찾은 이상. 사진에도 같은 그림을 넣는다. */
  static paint(g, w, h, sim, pose, { view = { x: 0, y: 0, zoom: 1 }, size: k = w / 300 } = {}) {
    const X = (s) => (s[0] - view.x) * view.zoom * w, Y = (s) => (s[1] - view.y) * view.zoom * h;
    const quad = (pts, color, width, dash) => {
      g.strokeStyle = color;
      g.lineWidth = width * k;
      g.setLineDash(dash || []);
      g.beginPath();
      pts.forEach((p, i) => (i ? g.lineTo(X(p), Y(p)) : g.moveTo(X(p), Y(p))));
      g.closePath();
      g.stroke();
      g.setLineDash([]);
    };
    const text = (s, x, y, color, back = 'rgba(4,8,14,.72)', size = 9.5) => {
      g.font = `700 ${size * k}px ${FONT}`;
      const tw = g.measureText(s).width + 7 * k, th = (size + 4.5) * k;
      x = Math.min(Math.max(x, 2), w - tw - 2);
      y = Math.min(Math.max(y, 2), h - th - 2);
      g.fillStyle = back;
      g.fillRect(x, y, tw, th);
      g.fillStyle = color;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(s, x + 3.5 * k, y + th / 2 + 0.5 * k);
    };
    for (const m of sim.markers) {
      quad(m.corners, '#5fe4ff', 1.5);
      const top = Math.min(...m.corners.map(Y));
      text(m.id ? `${m.id}번` : '출입구', X(m.corners[0]), top - 16 * k, '#bff4ff');
    }
    for (const m of sim.measures) {
      const p = BY_ID[m.id], q = Overlay.area(pose, p);
      if (!q) continue;
      quad(q, m.reason ? 'rgba(255,165,58,.9)' : 'rgba(255,236,200,.95)', 1.2, m.reason ? [4 * k, 3 * k] : null);
      const find = sim.judge.records[m.id].anomalies[0];
      if (find) {
        const b = Overlay.area(pose, p, 0.86), xs = b.map(X), ys = b.map(Y), x = Math.min(...xs), y = Math.min(...ys);
        g.strokeStyle = COLORS.bad;
        g.lineWidth = 2 * k;
        g.strokeRect(x, y, Math.max(...xs) - x, Math.max(...ys) - y);
        text(`${ANOMALIES[find.cls].label} ${Math.round(find.score * 100)}%`, x, Math.max(...ys) + 2 * k, '#fff', 'rgba(214,38,56,.92)');
      }
    }
  }
  drawPip({ canvas, pose }, sim) {
    const r = this.ratio, w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w) return;
    if (canvas.width !== Math.round(w * r)) {
      canvas.width = Math.round(w * r);
      canvas.height = Math.round(h * r);
    }
    const g = canvas.getContext('2d');
    g.setTransform(r, 0, 0, r, 0, 0);
    g.clearRect(0, 0, w, h);
    Overlay.paint(g, w, h, sim, pose);
    g.strokeStyle = 'rgba(255,255,255,.32)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(w / 2 - 5, h / 2);
    g.lineTo(w / 2 + 5, h / 2);
    g.moveTo(w / 2, h / 2 - 5);
    g.lineTo(w / 2, h / 2 + 5);
    g.stroke();
  }
}
