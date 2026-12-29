// 점검 흐름의 계산. 화면 없이도 돌아가서 node로 시험한다(test/logic.test.mjs).
// 비춤 판정과 안내 순서는 cracktern/judge.py, guide.py, detector.py를 옮긴 것이다. 다른 점은 하나다:
// 실제 프로그램은 웹캠 사진에서 재고, 여기서는 모의 방의 기하(거리, 각도, 빛의 세기)로 잰다.
import { ROOM, AXES, DOOR, POINTS, BY_ID, BLOCKS, ANOMALIES, REASONS, CFG } from './data.js';

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = (t) => t * t * (3 - 2 * t);
export const DEG = Math.PI / 180;
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** -180 이상 180 미만. */
export const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;

export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 받침에 맞는 조사. josa('배관', '을', '를') → '배관을' */
export function josa(word, withFinal, without) {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return word + (code >= 0 && code < 11172 && code % 28 ? withFinal : without);
}
const SECTORS = ['앞', '오른쪽 앞', '오른쪽', '오른쪽 뒤', '뒤', '왼쪽 뒤', '왼쪽', '왼쪽 앞'];
export const directionWord = (rel) => SECTORS[Math.round((((rel % 360) + 360) % 360) / 45) % 8];

// ---------------------------------------------------------------- 자세와 투영

/** 점검할 곳의 가운데(방 좌표). */
export function areaCenter(p) {
  const [r, u] = AXES[p.wall];
  return add(add([p.x, p.y, p.z], r, p.area[0]), u, -p.area[1]);
}

/** 카메라 [오른쪽, 아래, 앞] 축. yaw는 맞은편 벽이 0도이고 오른쪽이 +, pitch는 위가 +. */
export function basis(yaw, pitch) {
  const a = yaw * DEG, b = pitch * DEG;
  const right = [Math.cos(a), -Math.sin(a), 0];
  const fwd = [Math.sin(a) * Math.cos(b), Math.cos(a) * Math.cos(b), Math.sin(b)];
  return { right, down: cross(fwd, right), fwd };
}
export function aimAt(pos, target) {
  const v = sub(target, pos);
  return { yaw: Math.atan2(v[0], v[1]) / DEG, pitch: Math.atan2(v[2], Math.hypot(v[0], v[1])) / DEG };
}

const TAN = Math.tan((CFG.hfov / 2) * DEG);
const FOCAL = CFG.width / 2 / TAN;
/** 방 좌표 → 화면 [0~1, 0~1]과 깊이(cm). 뒤에 있으면 null. */
export function project(pose, q) {
  const b = pose.basis || (pose.basis = basis(pose.yaw, pose.pitch));
  const v = sub(q, pose.pos), z = dot(v, b.fwd);
  if (z < 1) return null;
  return [0.5 + dot(v, b.right) / z / TAN / 2, 0.5 + (dot(v, b.down) / z / TAN / 2) * (CFG.width / CFG.height), z];
}
const inside = (s) => s && s[0] >= 0 && s[0] < 1 && s[1] >= 0 && s[1] < 1;

/** a에서 b를 볼 때 큰 물건에 가리는지. */
export function blocked(a, b) {
  const d = sub(b, a);
  return BLOCKS.some((box) => {
    let t0 = 0, t1 = 0.98;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(d[i]) < 1e-6) {
        if (a[i] < box[i] || a[i] > box[i + 3]) return false;
        continue;
      }
      const u = (box[i] - a[i]) / d[i], v = (box[i + 3] - a[i]) / d[i];
      t0 = Math.max(t0, Math.min(u, v));
      t1 = Math.min(t1, Math.max(u, v));
    }
    return t0 < t1;
  });
}

const LENS = { left: 12, ahead: 5.2 }; // 웹캠에서 본 랜턴 렌즈의 자리(cm)
/** 랜턴 렌즈의 자리와 빛이 나가는 쪽. 빛의 가운데와 화면의 가운데가 벽이나 바닥에서 만나게, 웹캠 쪽으로 toe 라디안만큼 돌려 단다. */
export function lens(pose) {
  if (pose.lens) return pose.lens;
  const b = pose.basis || (pose.basis = basis(pose.yaw, pose.pitch)), size = [ROOM.w, ROOM.d, ROOM.h];
  const reach = Math.min(...b.fwd.map((v, i) => (Math.abs(v) < 1e-6 ? Infinity : ((v > 0 ? size[i] : 0) - pose.pos[i]) / v)));
  const toe = Math.asin(LENS.left / clamp(reach, 30, 300)), s = Math.sin(toe), c = Math.cos(toe);
  const fwd = add([b.fwd[0] * c, b.fwd[1] * c, b.fwd[2] * c], b.right, s), right = add([b.right[0] * c, b.right[1] * c, b.right[2] * c], b.fwd, -s);
  return (pose.lens = { toe, fwd, pos: add(add(pose.pos, right, -LENS.left), fwd, LENS.ahead) });
}
/** 랜턴 빛의 세기(가운데가 밝은 손전등). cracktern/sim.py의 빛과 같은 식이고, 세기만 조금 더 밝은 손전등이다. */
export const BEAM = 1.875;
export function beam(pose, q, normal, power = 1) {
  const from = lens(pose), v = sub(q, from.pos), d = len(v);
  const cosA = clamp(dot(v, from.fwd) / d, -1, 1), facing = -dot(v, normal) / d;
  if (cosA < 0.2 || facing <= 0) return 0;
  const angle = Math.acos(cosA) / DEG;
  return (power * BEAM * (Math.exp(-((angle / 17) ** 2)) + 0.04) * facing) / (1 + (d / 110) ** 2);
}

/** 표식 한 칸보다 얼마나 번졌는지 → 천천히 비춘 사진 대비 선명도. 실제 판정 코드로 흔들린 사진을 재서 만든 표다. */
const SHARP = [[0, 1], [0.1, 0.87], [0.2, 0.66], [0.3, 0.46], [0.4, 0.32], [0.5, 0.24], [0.6, 0.18], [0.8, 0.14], [1, 0.09], [2, 0]];
export function sharpness(blur) {
  for (let i = 1; i < SHARP.length; i++) {
    if (blur <= SHARP[i][0]) {
      const [x0, y0] = SHARP[i - 1], [x1, y1] = SHARP[i];
      return lerp(y0, y1, (blur - x0) / (x1 - x0));
    }
  }
  return 0;
}

/** 유리에 되비친 랜턴 빛(0~1). 가까이서 똑바로 비추면 하얗게 날아간다. materials.js의 GLASS와 같은 식이다. */
function mirrorGlare(pose, q, n) {
  const from = lens(pose), a = sub(from.pos, q), b = sub(pose.pos, q), d = len(a), h = add([a[0] / d, a[1] / d, a[2] / d], b, 1 / len(b));
  const near = (d / 95) ** 2.5, cosA = -dot(a, from.fwd) / d;
  return clamp((3 / (1 + (d / 60) ** 2)) * Math.max(0, dot(h, n) / len(h)) ** Math.max(40, 560 * near) * ease(clamp((cosA - 0.75) / 0.2, 0, 1)), 0, 1);
}

const GRID = [];
for (let j = 0; j < 6; j++) for (let i = 0; i < 8; i++) GRID.push([(i + 0.5) / 8 - 0.5, (j + 0.5) / 6 - 0.5]);

/** 표식이 화면에서 읽히는지. 읽히면 {거리, 화면의 네 모서리, 번짐}. pose.speed는 화면이 움직이는 빠르기(라디안/초). */
export function findMarker(pose, p, power = 1) {
  const [r, u, n] = AXES[p.wall], o = [p.x, p.y, p.z], h = p.size / 2;
  const d = len(sub(o, pose.pos)), facing = dot(sub(pose.pos, o), n) / d;
  if (facing < 0.25 || d > 450) return null;
  const corners = [[-h, h], [h, h], [h, -h], [-h, -h]].map(([a, b]) => project(pose, add(add(o, r, a), u, b)));
  if (!corners.every(inside) || blocked(pose.pos, o)) return null;
  const side = (p.size * FOCAL) / d;
  const blur = ((pose.speed || 0) * FOCAL * CFG.exposure) / (side / 7);
  if (side < 19 || blur > 1.1 || beam(pose, o, n, power) < 0.035) return null; // 너무 작거나 번지거나 어두우면 못 읽는다
  return { id: p.id, distance: d, corners, blur };
}

/** 점검할 곳을 재서 기준과 비교한다. reason이 null이면 비춘 시간에 넣는다. */
export function measure(pose, p, marker, power = 1) {
  const [r, u, n] = AXES[p.wall], c = areaCenter(p);
  let seen = 0, sum = 0, white = 0;
  for (const [gx, gy] of GRID) {
    const q = add(add(c, r, gx * p.area[2]), u, gy * p.area[3]);
    if (!inside(project(pose, q))) continue;
    seen++;
    let light = 255 ** 0.2 * (p.albedo * beam(pose, q, n, power)) ** 0.8;
    if (p.glass) {
      const [gr, gu, front, radius] = p.glass;
      if (Math.hypot(p.area[0] + gx * p.area[2] - gr, gy * p.area[3] - p.area[1] - gu) < radius) light += 255 * mirrorGlare(pose, add(q, n, front), n);
    }
    sum += Math.min(255, light);
    if (light >= 250) white++;
  }
  const m = {
    id: p.id, distance: marker.distance, visible: seen / GRID.length, brightness: seen ? sum / seen : 0,
    glare: seen ? white / seen : 0, sharpness: sharpness(marker.blur), corners: marker.corners,
  };
  m.reason = m.distance > limit(p) ? 'far' : m.visible < CFG.visibleMin ? 'outside' : m.brightness < (p.brightMin || CFG.brightMin) ? 'dark'
    : m.glare > CFG.glareMax ? 'glare' : m.sharpness < CFG.sharpMin ? 'blur' : null;
  return m;
}
export const limit = (p) => (p.crack ? CFG.crackDistance : CFG.maxDistance);

// ---------------------------------------------------------------- 비춤 기록

export class Record {
  constructor(point) {
    Object.assign(this, { point, lit: 0, done: false, relit: false, seen: false, good: 0, rejects: {}, anomalies: [], filledAt: null });
  }
  get mainReject() {
    return Object.keys(this.rejects).reduce((a, k) => (a === null || this.rejects[k] > this.rejects[a] ? k : a), null);
  }
  get state() {
    return this.done ? 'LIT' : this.good || this.mainReject === 'blur' ? 'FAST' : 'MISSED';
  }
  get seconds() {
    return (Math.floor(this.lit * 10 + 1e-6) / 10).toFixed(1);
  }
  get why() {
    if (this.done) return '';
    if (!this.seen) return '표식이 안 보임';
    if (this.good) return this.seconds === '0.0' ? '스쳐 지나감' : `${this.seconds}초만 비춤`;
    return REASONS[this.mainReject];
  }
}

export class Judge {
  constructor() {
    this.records = Object.fromEntries(POINTS.map((p) => [p.id, new Record(p)]));
    this.last = {};
  }
  update(t, measures) {
    const good = {}, filled = [];
    for (const m of measures) {
      const r = this.records[m.id];
      r.seen = true;
      if (m.reason) {
        r.rejects[m.reason] = (r.rejects[m.reason] || 0) + 1;
        continue;
      }
      good[m.id] = t;
      r.good++;
      const gap = t - (this.last[m.id] ?? -1e9);
      if (gap > 0 && gap <= CFG.maxGap) {
        r.lit += gap;
        if (!r.done && r.lit >= CFG.need - 1e-6) {
          r.done = true;
          r.filledAt = t;
          filled.push(m.id);
        }
      }
    }
    this.last = good;
    return filled;
  }
  leftovers() {
    return Object.values(this.records).filter((r) => !r.done);
  }
}

// ---------------------------------------------------------------- 이상 찾기 (모의)

/** 모델 대신 정답을 가끔 놓치며 돌려준다. 5장면 가운데 3장면에서 보여야 알린다. */
export class Finder {
  constructor(anomalies, rng) {
    Object.assign(this, { anomalies, rng, votes: {}, known: new Set(), next: 0 });
  }
  update(t, measures) {
    const out = [];
    if (t < this.next) return out;
    const good = measures.filter((m) => !m.reason);
    if (good.length) this.next = t + 1 / CFG.detFps;
    for (const m of good) {
      const cls = this.anomalies[m.id];
      const hit = cls && this.rng() < 0.84 ? 0.62 + 0.34 * this.rng() : 0;
      const v = (this.votes[m.id] ||= []);
      v.push(hit);
      if (v.length > CFG.window) v.shift();
      const hits = v.filter(Boolean);
      if (cls && !this.known.has(m.id) && hits.length >= CFG.confirm) {
        this.known.add(m.id);
        out.push({ id: m.id, cls, score: hits.reduce((a, b) => a + b, 0) / hits.length, votes: v.map(Boolean) });
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------- 안내

export const BUZZ = { twice: 1, long: 2 };
export const PHASES = { READY: '시작 전', INSPECT: '점검 중', RELIGHT: '다시 비추는 중', DONE: '점검 끝' };
const DOOR_GAP = 0.25, HINT_GAP = 0.5;

export class Guide {
  constructor(judge, emit) {
    Object.assign(this, { judge, emit, phase: 'READY', target: null, aiming: false, hints: {}, hintSaid: -1e9 });
    Object.assign(this, { doorSince: 0, doorT: null, doorUsed: false, aimSince: 0 });
  }
  say(text) {
    this.emit({ type: 'say', text });
  }
  step(t, door, measures, filled, relative) {
    if (this.doorEvent(t, door)) {
      if (this.phase === 'READY') this.start();
      else if ((this.phase === 'INSPECT' || this.phase === 'RELIGHT') && Object.values(this.judge.records).some((r) => r.seen)) this.check(t, relative);
    }
    if (this.phase === 'RELIGHT') {
      for (const i of filled) this.judge.records[i].relit = true;
      this.relight(t, relative);
    }
    if (this.phase === 'INSPECT' || this.phase === 'RELIGHT') this.hint(t, measures);
  }
  doorEvent(t, seen) {
    if (!seen) return false;
    const away = this.doorT === null ? Infinity : t - this.doorT;
    if (away > CFG.doorGap) this.doorUsed = false;
    if (away > DOOR_GAP) this.doorSince = t;
    this.doorT = t;
    if (this.doorUsed || t - this.doorSince < CFG.doorHold) return false;
    return (this.doorUsed = true);
  }
  setPhase(p) {
    if (p === this.phase) return;
    this.phase = p;
    this.emit({ type: 'phase', phase: p });
  }
  start() {
    this.setPhase('INSPECT');
    this.say(`점검을 시작합니다. ${POINTS.length}곳입니다.`);
  }
  check(t, relative) {
    const left = this.judge.leftovers();
    if (!left.length) return this.finish();
    this.setPhase('RELIGHT');
    this.emit({ type: 'buzz', pattern: BUZZ.long });
    this.say(this.summary(left, relative));
    this.aim(left[0].point, t);
  }
  finish() {
    if (this.phase === 'DONE') return;
    this.target = null;
    this.aiming = false;
    const left = this.judge.leftovers();
    this.setPhase('DONE');
    this.say(left.length ? `점검을 끝냅니다. ${left.length}곳이 빠진 채로 남았습니다.` : '안 비춘 곳이 없습니다.');
  }
  summary(left, relative) {
    const parts = left.slice(0, CFG.speakMax).map((r) => {
      const p = r.point;
      return r.state === 'FAST' ? `${p.id}번 ${josa(p.name, '은', '는')} 너무 빨리 지나갔습니다.`
        : `${directionWord(relative(p))} ${josa(p.name, '을', '를')} 안 비췄습니다.`;
    });
    if (left.length > CFG.speakMax) parts.push(`그 밖에 ${left.length - CFG.speakMax}곳이 더 있습니다.`);
    return parts.join(' ');
  }
  aim(point, t) {
    this.target = point;
    this.aimSince = t;
    this.aiming = false;
  }
  relight(t, relative) {
    const left = this.judge.leftovers();
    if (!left.length) return this.finish();
    if (this.judge.records[this.target.id].done) {
      const p = left[0].point;
      this.aim(p, t);
      this.say(`다음은 ${directionWord(relative(p))} ${p.id}번 ${p.name}입니다.`);
    }
    const edge = this.aiming ? CFG.aimDeg : CFG.aimDeg * 1.5;
    this.aiming = Math.abs(relative(this.target)) > edge && t - this.aimSince < CFG.guideMax;
  }
  hint(t, measures) {
    for (const m of measures) {
      const r = this.judge.records[m.id];
      const near = m.reason === 'far' && r.point.crack && m.distance <= CFG.maxDistance;
      if (!r.done && (near || m.reason === 'glare')) (this.hints[`${m.id} ${m.reason}`] ||= [t, t])[1] = t;
    }
    for (const [k, v] of Object.entries(this.hints)) {
      if (t - v[1] >= HINT_GAP || this.judge.records[k.split(' ')[0]].done) delete this.hints[k];
    }
    if (t - this.hintSaid < CFG.hintRepeat) return;
    const hit = Object.entries(this.hints).find(([, v]) => t - v[0] >= CFG.hintAfter);
    if (hit) {
      this.hintSaid = t;
      this.say(hit[0].endsWith('far') ? '더 가까이 비춰 주세요.' : '빛이 반사됩니다. 다른 각도로 비춰 주세요.');
    }
  }
  anomaly(cls, point) {
    this.emit({ type: 'buzz', pattern: BUZZ.twice });
    this.say((cls === 'water' && point.wall === 'floor' ? '바닥에 ' : '') + ANOMALIES[cls].say);
  }
}

// ---------------------------------------------------------------- 걷는 길

export const EYE = 125; // 랜턴을 든 높이
/** 지점을 비추는 자세. dist를 바꾸면 더 가깝거나 멀리 선다. off: 옆으로 비켜서는 각도. */
export function standAt(p, dist, off = 0) {
  const c = areaCenter(p), n = AXES[p.wall][2], s = p.stand;
  // 표식과 점검할 곳이 함께 들어오도록 둘 사이를 본다
  const target = p.id === 0 ? [p.x, p.y, p.z] : [lerp(p.x, c[0], 0.6), lerp(p.y, c[1], 0.6), lerp(p.z, c[2], 0.6)];
  let dir = s ? s.dir : n;
  const k = 1 / len(dir), a = off * DEG;
  dir = [k * (dir[0] * Math.cos(a) - dir[1] * Math.sin(a)), k * (dir[0] * Math.sin(a) + dir[1] * Math.cos(a)), k * dir[2]];
  const pos = add(target, dir, dist ?? s?.dist ?? 98);
  if (p.wall !== 'floor') pos[2] = EYE;
  pos[0] = clamp(pos[0], 24, ROOM.w - 24);
  pos[1] = clamp(pos[1], 24, ROOM.d - 24);
  return { pos, ...aimAt(pos, target) };
}

/** 정해진 순서대로 방을 도는 길. stop: {id, move, hold, dist, off} */
export class Walk {
  constructor(stops) {
    this.keys = [];
    let t = 0, last = null;
    for (const s of stops) {
      const to = standAt(BY_ID[s.id], s.dist, s.off);
      if (last) to.yaw = last.yaw + wrap(to.yaw - last.yaw); // 가까운 쪽으로 돈다
      t += s.move;
      this.keys.push({ t, ...to, id: s.id });
      t += s.hold;
      this.keys.push({ t, ...to, id: s.id });
      last = to;
    }
    this.length = t;
  }
  at(t) {
    const ks = this.keys;
    let i = ks.findIndex((k) => k.t >= t);
    if (i < 0) i = ks.length - 1;
    const a = ks[Math.max(0, i - 1)], b = ks[i];
    const k = b.t === a.t ? 1 : ease(clamp((t - a.t) / (b.t - a.t), 0, 1));
    const arc = Math.sin(k * Math.PI);
    return {
      pos: [lerp(a.pos[0], b.pos[0], k), lerp(a.pos[1], b.pos[1], k), lerp(a.pos[2], b.pos[2], k)],
      // 손에 든 랜턴은 조금씩 흔들리고, 옮겨 갈 때는 살짝 내려간다
      yaw: lerp(a.yaw, b.yaw, k) + 0.35 * Math.sin(1.9 * t) + 0.12 * Math.sin(5.3 * t),
      pitch: lerp(a.pitch, b.pitch, k) + 0.3 * Math.sin(1.4 * t + 1) + 0.1 * Math.sin(6.1 * t) - (a.id !== b.id ? 5 * arc : 0),
      to: b.id, moving: a.id !== b.id || a.pos !== b.pos,
    };
  }
}

// ---------------------------------------------------------------- 시나리오

const HOLD = 2.0;
/** 비출 순서 → 걷는 길. skip은 건너뛰고 fast는 스쳐 지나갔다가, 안내를 받고 다시 비춘다. */
function route({ anomalies, skip, fast, glare }) {
  const stops = [{ id: 0, move: 0, hold: 2.6 }];
  let from = standAt(DOOR);
  const go = (id, opt = {}) => {
    const to = standAt(BY_ID[id], opt.dist, opt.off);
    const turn = Math.abs(wrap(to.yaw - from.yaw)), walk = Math.hypot(to.pos[0] - from.pos[0], to.pos[1] - from.pos[1]);
    stops.push({ id, move: opt.move ?? clamp(Math.max(turn / 62, walk / 78), 0.9, 3), hold: opt.hold ?? HOLD, dist: opt.dist, off: opt.off });
    from = to;
  };
  for (const p of POINTS) {
    const hold = anomalies[p.id] ? 3.4 : HOLD; // 이상을 찾으면 잠깐 멈춰 들여다본다
    if (skip.includes(p.id)) continue;
    if (fast.includes(p.id)) go(p.id, { hold: 0.35, dist: 112 });
    else if (p.crack) {
      go(p.id, { dist: 96, hold: 1.7 }); // 멀리서 비추다가 "더 가까이"를 듣는다
      go(p.id, { hold, move: 1.2 });
    } else if (p.id === glare) {
      go(p.id, { dist: 48, off: 17, hold: 1.8 }); // 유리 바로 앞에 서면 빛이 반사된다
      go(p.id, { dist: 98, off: -12, hold: 2.0, move: 1.3 });
    } else go(p.id, { hold });
  }
  go(0, { hold: 9.5 });
  const back = [...skip, ...fast].sort((a, b) => a - b);
  for (const id of back) go(id, { hold: anomalies[id] ? 3.4 : 2.4 });
  go(0, { hold: 3.2 });
  return stops;
}

export function planScenario() {
  // 기획서의 시연: 3번은 빨리 지나가고 8번은 안 비춘 채 나가려다가, 안내를 받고 다시 비춘다
  return finishScenario({ seed: 7, name: '기본 시연', anomalies: { 4: 'cover_open', 5: 'rust', 6: 'crack', 9: 'hole', 10: 'water' }, skip: [8], fast: [3], glare: 7 });
}
function finishScenario(s) {
  s.walk = new Walk(route(s));
  return s;
}
const pick = (rng, list, n) => {
  const a = [...list], out = [];
  while (out.length < n && a.length) out.push(a.splice(Math.floor(rng() * a.length), 1)[0]);
  return out;
};

/** 임의로 만든 점검. 이상과 빠뜨리는 곳이 매번 다르다. 뜻한 대로 흘러가는지 미리 돌려 보고 고른다. */
export function randomScenario(seed) {
  for (let k = 0; k < 200; k++) {
    const rng = random(seed + k * 7919);
    const able = POINTS.filter((p) => p.anomalies.length);
    const anomalies = {};
    for (const p of pick(rng, able, 3 + Math.floor(rng() * 4))) anomalies[p.id] = pick(rng, p.anomalies, 1)[0];
    const skip = pick(rng, POINTS.map((p) => p.id), 1 + Math.floor(rng() * 2));
    const fast = pick(rng, POINTS.filter((p) => !skip.includes(p.id) && !p.crack && p.wall !== 'floor').map((p) => p.id), Math.floor(rng() * 2.4));
    const glare = pick(rng, [1, 7, null], 1)[0];
    const s = finishScenario({ seed: seed + k * 7919, name: '임의 점검', anomalies, skip, fast, glare: skip.includes(glare) || fast.includes(glare) ? null : glare });
    if (check(s).ok) return s;
  }
  return planScenario();
}

/** 화면 없이 끝까지 돌려 본다. */
export function check(s) {
  const sim = new Sim(s);
  let left = null;
  for (let i = 0; i < (s.walk.length + 1) * Sim.FPS && sim.guide.phase !== 'DONE'; i++) {
    sim.advance(1 / Sim.FPS);
    if (sim.guide.phase === 'RELIGHT' && !left) left = sim.judge.leftovers().map((r) => [r.point.id, r.state]);
  }
  const want = JSON.stringify([...s.skip.map((i) => [i, 'MISSED']), ...s.fast.map((i) => [i, 'FAST'])].sort((a, b) => a[0] - b[0]));
  const found = Object.values(sim.judge.records).filter((r) => r.anomalies.length).length;
  return { ok: JSON.stringify(left) === want && sim.guide.phase === 'DONE' && !sim.judge.leftovers().length && found === Object.keys(s.anomalies).length, left, want, sim };
}

// ---------------------------------------------------------------- 점검 하나

/** 한 번의 점검. advance로 시간을 보내고, 생긴 일은 events에 쌓인다. */
export class Sim {
  static FPS = 15;
  constructor(scenario, { manual = false } = {}) {
    this.scenario = scenario;
    this.manual = manual;
    this.rng = random(scenario.seed);
    this.t = 0;
    this.acc = 0;
    this.power = 1;
    this.events = [];
    this.judge = new Judge();
    this.finder = new Finder(scenario.anomalies, this.rng);
    this.guide = new Guide(this.judge, (e) => this.events.push({ t: this.t, ...e }));
    this.pose = { ...standAt(DOOR), speed: 0, to: 0, moving: false };
    this.markers = [];
    this.measures = [];
    this.scenes = 0;
  }
  relative = (p) => wrap(aimAt(this.pose.pos, [p.x, p.y, this.pose.pos[2]]).yaw - this.pose.yaw);

  /** manualPose: 사람이 직접 움직일 때의 자세 {pos, yaw, pitch}. */
  advance(dt, manualPose) {
    const step = 1 / Sim.FPS;
    this.acc += dt;
    while (this.acc >= step - 1e-9) {
      this.acc -= step;
      this.t += step;
      const next = this.manual ? { ...manualPose, basis: null, lens: null } : this.scenario.walk.at(this.t);
      this.scene(next, step);
    }
  }
  scene(pose, dt) {
    const p = this.pose, turn = Math.hypot(wrap(pose.yaw - p.yaw) * Math.cos(pose.pitch * DEG), pose.pitch - p.pitch) * DEG;
    pose.speed = turn / dt + len(sub(pose.pos, p.pos)) / dt / 100; // 옆으로 걸어도 1m 앞은 그만큼 움직인다
    this.pose = pose;
    this.scenes++;
    this.markers = [DOOR, ...POINTS].map((q) => findMarker(pose, q, this.power)).filter(Boolean);
    this.measures = this.markers.filter((m) => m.id).map((m) => measure(pose, BY_ID[m.id], m, this.power));
    const active = this.guide.phase === 'INSPECT' || this.guide.phase === 'RELIGHT';
    const filled = active ? this.judge.update(this.t, this.measures) : [];
    for (const id of filled) this.events.push({ t: this.t, type: 'filled', id });
    this.guide.step(this.t, this.doorLit(), this.measures, filled, this.relative);
    if (active) {
      for (const f of this.finder.update(this.t, this.measures)) {
        this.judge.records[f.id].anomalies.push({ ...f, t: this.t });
        this.events.push({ t: this.t, type: 'anomaly', ...f });
        this.guide.anomaly(f.cls, BY_ID[f.id]);
      }
    }
  }
  doorLit() {
    const m = this.markers.find((k) => k.id === 0);
    if (!m || m.distance > CFG.maxDistance) return false;
    const x = m.corners.reduce((s, c) => s + c[0], 0) / 4, y = m.corners.reduce((s, c) => s + c[1], 0) / 4;
    return Math.abs(x - 0.5) <= 0.2 && Math.abs(y - 0.5) <= 0.25;
  }
  /** 화면 가운데에 가장 가까운 지점의 측정값. */
  focus() {
    const far = (m) => Math.hypot((m.corners[0][0] + m.corners[2][0]) / 2 - 0.5, (m.corners[0][1] + m.corners[2][1]) / 2 - 0.5);
    return this.measures.reduce((a, m) => (!a || far(m) < far(a) ? m : a), null);
  }
  /** ESP32로 가는 표시등 번호: 0 꺼짐, 1 점검 중, 2 빠진 곳 있음, 3 안 비춘 곳 없음. */
  get led() {
    const p = this.guide.phase;
    return p === 'READY' ? 0 : p === 'INSPECT' ? 1 : this.judge.leftovers().length ? 2 : 3;
  }
}

/** 진동 모터가 지금 도는지 (firmware/lantern/lantern_logic.h와 같다). */
export class Motor {
  constructor() {
    Object.assign(this, { pulse: 0, start: 0, aim: false, aimStart: 0 });
  }
  buzz(pattern, t) {
    this.pulse = pattern;
    this.start = t;
  }
  on(t, aim) {
    if (aim && !this.aim) this.aimStart = t;
    this.aim = aim;
    const d = t - this.start;
    if (this.pulse === 1) {
      if (d >= 0.6) this.pulse = 0;
      return d < 0.12 || (d >= 0.24 && d < 0.36);
    }
    if (this.pulse === 2) {
      if (d >= 1.3) this.pulse = 0;
      return d < 1.0;
    }
    return aim && (t - this.aimStart) % 0.5 < 0.18;
  }
}
