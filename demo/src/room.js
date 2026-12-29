// 시연용 기계실. 점검 지점 10곳의 설비와, 그 사이를 채우는 물건들.
// 설비는 표식 가운데를 원점으로 [오른쪽, 위, 벽 앞]을 x, y, z로 두고 cm로 만든다.
import * as THREE from 'three';
import { ROOM, AXES, DOOR, POINTS, MARKER_BITS } from './data.js';
import { Kit, U, solid, wallMaterial, lineMaterial, plaster, rustTexture, crackTexture, stainTexture, wetTexture, WET, blob, waterMaterial, glassMaterial, dialTexture, markerTexture, signTexture, hazard, canvasTexture } from './materials.js';
import { random, DEG } from './logic.js';

/** 방 좌표(cm) → 3D 좌표(m). 위가 y, 맞은편 벽이 -z. */
export const toWorld = ([x, y, z], out = new THREE.Vector3()) => out.set((x - ROOM.w / 2) / 100, z / 100, (ROOM.d / 2 - y) / 100);
export const toDir = ([x, y, z], out = new THREE.Vector3()) => out.set(x, z, -y);

export function makePalette() {
  const M = {
    // 어두운 방이라 금속에 비칠 것이 없다. 금속 느낌을 줄이고 제 색을 밝게 해야 실물처럼 보인다
    steel: solid(0xb9c0c5, { rough: 0.42, metal: 0.3 }),
    dark: solid(0x3c4249, { rough: 0.6, metal: 0.2 }),
    iron: solid(0xa2a9ad, { rough: 0.6, metal: 0.2 }),
    paint: solid(0xb2c3ca, { rough: 0.55 }),
    panel: solid(0xc8cecb, { rough: 0.55 }),
    green: solid(0x7bae9b, { rough: 0.55 }),
    blue: solid(0x6797c8, { rough: 0.5 }),
    red: solid(0xd84b3c, { rough: 0.45 }),
    yellow: solid(0xe0ae1b, { rough: 0.5 }),
    copper: solid(0xd08a56, { rough: 0.36, metal: 0.45 }),
    brass: solid(0xd6b45c, { rough: 0.36, metal: 0.45 }),
    white: solid(0xe6e5df, { rough: 0.7 }),
    wrap: solid(0xcfd2cd, { rough: 0.95 }),
    rubber: solid(0x17191c, { rough: 0.9 }),
    wireR: solid(0xa82a22, { rough: 0.7 }), wireB: solid(0x2a55a8, { rough: 0.7 }), wireG: solid(0x2f8a4d, { rough: 0.7 }), wireY: solid(0xc9a11d, { rough: 0.7 }),
    pit: solid(0xb5b0a3, { rough: 1, gain: 0.3 }),
    glass: glassMaterial(),
    hazard: solid(0xffffff, { rough: 0.7, map: hazard() }),
    line: lineMaterial(),
    lineFar: lineMaterial(0x58dcff, 0.42), // 등 돌린 벽의 물건
    lineSoft: lineMaterial(0x58dcff, 0.55),
  };
  M.rust = [11, 23, 37].map((s) => solid(0xffffff, { rough: 0.95, map: rustTexture(s), transparent: true, depthWrite: false, gain: 0, polygonOffset: true, polygonOffsetFactor: -2 }));
  M.rustPlain = solid(0xffffff, { rough: 0.95, map: rustTexture(51, false), transparent: true, depthWrite: false, gain: 0, polygonOffset: true, polygonOffsetFactor: -2 });
  M.crack = solid(0xffffff, { rough: 1, map: crackTexture(5), transparent: true, depthWrite: false, gain: 0, polygonOffset: true, polygonOffsetFactor: -2 });
  M.water = waterMaterial({ polygonOffset: true, polygonOffsetFactor: -2 });
  M.stain = solid(0xffffff, { rough: 0.75, map: stainTexture(8), transparent: true, opacity: 0.62, depthWrite: false, gain: 0, polygonOffset: true, polygonOffsetFactor: -1 });
  M.wet = solid(0x23282a, { rough: 0.12, transparent: true, opacity: 0.42, depthWrite: false, gain: 0, polygonOffset: true, polygonOffsetFactor: -1 }); // 젖은 관
  M.drop = solid(0x64777d, { rough: 0.06, transparent: true, opacity: 0.6, gain: 0.4 });
  return M;
}

/** 벽에 붙는 좌표계. 원점은 방 좌표(cm). */
export function mount(wall, origin) {
  const g = new THREE.Group(), [r, u, n] = AXES[wall];
  g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(toDir(r), toDir(u), toDir(n)));
  toWorld(origin, g.position);
  g.userData.wall = wall;
  return g;
}

/** 모서리를 둥글게 꺾은 관. */
export function pipe(kit, mat, pts, r, { bend = r * 2.2, seg = 20 } = {}) {
  const v = pts.map((p) => new THREE.Vector3(...p)), path = new THREE.CurvePath();
  let from = v[0];
  for (let i = 1; i < v.length; i++) {
    if (i === v.length - 1) {
      path.add(new THREE.LineCurve3(from, v[i]));
      break;
    }
    const a = v[i].clone().sub(from).setLength(bend), b = v[i + 1].clone().sub(v[i]).setLength(bend);
    const p = v[i].clone().sub(a), q = v[i].clone().add(b);
    path.add(new THREE.LineCurve3(from, p));
    path.add(new THREE.QuadraticBezierCurve3(p, v[i].clone(), q));
    from = q;
  }
  return kit.add(new THREE.TubeGeometry(path, Math.max(24, v.length * 26), r, seg), mat, [0, 0, 0], [0, 0, 0], { edge: 0 });
}
/** 관의 이음 플랜지. axis: 관이 뻗은 방향. */
function flange(kit, mat, bolt, at, r, axis = 'x', n = 8, gap = 0.9) {
  const rot = axis === 'x' ? [0, 0, 90] : axis === 'z' ? [90, 0, 0] : [0, 0, 0];
  const i = 'xyz'.indexOf(axis);
  for (const s of [-1, 1]) {
    const p = [...at];
    p[i] += s * gap;
    kit.cyl(mat, r, 1.5, p, rot, { seg: 36 });
  }
  for (let k = 0; k < n; k++) {
    const a = ((k + 0.5) / n) * Math.PI * 2, p = [...at], o = [0, 1, 2].filter((j) => j !== i);
    p[o[0]] += Math.cos(a) * r * 0.78;
    p[o[1]] += Math.sin(a) * r * 0.78;
    kit.cyl(bolt, 0.8, gap * 2 + 3.6, p, rot, { seg: 6 });
  }
}
/** 관을 벽에 잡아 주는 고리. */
function clampRing(kit, M, at, r, axis) {
  kit.torus(M.dark, r + 0.35, 0.55, at, axis === 'x' ? [0, 90, 0] : [90, 0, 0], { seg: 8, steps: 32 });
  kit.box(M.dark, axis === 'x' ? 2.4 : 3, axis === 'x' ? 3 : 2.4, at[2], [at[0], at[1], at[2] / 2], [0, 0, 0]);
}
/** 관에 감긴 녹. */
function rustOn(kit, mat, at, r, length, axis) {
  kit.cyl(mat, r + 0.12, length, at, axis === 'x' ? [0, 0, 90] : axis === 'z' ? [90, 0, 0] : [0, 0, 0], { open: true, edge: 0, seg: 40 });
}
function decal(kit, mat, w, h, at, rot = [0, 0, 0]) {
  kit.add(new THREE.PlaneGeometry(w, h), mat, at, rot, { edge: 0 });
}
function plate(M, kind) {
  return (M.signs ||= {})[kind] || (M.signs[kind] = solid(0xffffff, { rough: 0.6, map: signTexture(kind), transparent: kind === 'volt' }));
}
/** 네모난 틀에 찬 물. */
function sheet(kit, M, w, h, at) {
  const g = new THREE.PlaneGeometry(w, h);
  g.attributes.uv.array.fill(0);
  kit.add(g, M.water, at, [0, 0, 0], { edge: 0 });
}
/** 물웅덩이. 가운데에서 물가까지 고리로 나눈 판이다. top: 이보다 위로는 물이 못 간다 */
function puddle(kit, M, w, h, at, seed, rot = [0, 0, 0], top = Infinity) {
  const N = 128, edge = blob(seed), rings = [0, 0.3, 0.55, 0.72, 0.84, 0.92, 0.97, 1], pos = [], uv = [], index = [];
  rings.forEach((k, j) => {
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * Math.PI * 2, r = edge(t);
      pos.push((Math.cos(t) * r * k * w) / 2, Math.min((Math.sin(t) * r * h) / 2, top) * k, 0);
      uv.push(k, 0);
      if (j && i) {
        const a = j * (N + 1) + i, b = a - N - 1;
        index.push(b - 1, a - 1, a, b - 1, a, b);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  g.setIndex(index);
  kit.add(g, M.water, at, rot, { edge: 0 });
}
/** 물이 배어 짙어진 바닥. */
function damp(kit, M, w, h, at, seed, rot, hollow) {
  const mat = ((M.damps ||= {})[seed] ||= solid(0xffffff, { rough: 0.4, map: wetTexture(seed, hollow), transparent: true, opacity: 0.5, depthWrite: false, gain: 0, polygonOffset: true, polygonOffsetFactor: -1 }));
  kit.add(new THREE.PlaneGeometry(w * WET, h * WET), mat, at, rot, { edge: 0 });
}
/** 바닥에 고인 물과 둘레의 젖은 자국. */
function pool(kit, M, w, h, at, seed, rot, top) {
  damp(kit, M, w * 1.06, h * 1.08, at, seed, rot, true);
  puddle(kit, M, w, h, at.map((v, i) => v + (i === (rot ? 1 : 2) ? 0.12 : 0)), seed, rot, top);
}
/** 맺힌 물방울. */
function beads(kit, M, list) {
  list.forEach(([x, y, z], i) => kit.add(new THREE.SphereGeometry([0.42, 0.62, 0.5, 0.34][i % 4], 12, 9), M.drop, [x, y, z], [0, 0, 0], { edge: 0, scale: [1, 1.35, 1] }));
}
/** 떨어지는 물방울. from에서 floor(지역 y)까지. */
function drips(group, M, from, floor) {
  const drops = [0, 0.37, 0.71].map((off) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 10, 8), M.drop);
    group.add(m);
    return { m, off };
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 40), new THREE.MeshBasicMaterial({ color: 0xbfe9f5, transparent: true, opacity: 0, depthWrite: false }));
  ring.material.userData.own = true;
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(from[0] / 100, floor / 100 + 0.004, from[2] / 100);
  group.add(ring);
  const h = (from[1] - floor) / 100, fall = Math.sqrt((2 * h) / 9.8);
  return (t) => {
    for (const { m, off } of drops) {
      const k = (t * 0.62 + off) % 1, hang = 0.55;
      const d = k < hang ? 0 : Math.min(h, 4.9 * ((k - hang) / 0.62) ** 2);
      m.position.set(from[0] / 100, from[1] / 100 - d, from[2] / 100);
      m.scale.set(1, k < hang ? 0.3 + (k / hang) * 1.1 : 1.5, 1).multiplyScalar(k < hang ? 0.35 + (0.65 * k) / hang : 1);
      m.visible = d < h;
    }
    const land = (t * 0.62 + 1 - (0.55 + fall * 0.62)) % 0.34;
    ring.scale.setScalar(0.01 + land * 0.35);
    ring.material.opacity = Math.max(0, 0.3 - land) * U.uBeamOn.value * 0.8;
  };
}

// ---------------------------------------------------------------- 점검 지점

function gaugeFace(group, M, at, r, dial, value) {
  const g = new THREE.Group();
  g.position.set(at[0] / 100, at[1] / 100, at[2] / 100);
  const face = new THREE.Mesh(new THREE.CircleGeometry(r / 100, 48), ((M.dials ||= {})[dial.title] ||= solid(0xffffff, { rough: 0.8, map: dialTexture(dial), gain: 0.4 })));
  const needle = new THREE.Group();
  const bar = new THREE.Mesh(new THREE.BoxGeometry(r * 0.0085, r * 0.00045, 0.002), M.wireR);
  bar.position.x = r * 0.0028;
  needle.add(bar);
  needle.position.z = 0.004;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.0011, r * 0.0011, 0.006, 20), M.dark);
  hub.rotation.x = Math.PI / 2;
  hub.position.z = 0.004;
  const glass = new THREE.Mesh(new THREE.CircleGeometry(r / 100, 48), M.glass);
  glass.position.z = 0.012;
  g.add(face, needle, hub, glass);
  for (const m of [face, bar, hub]) m.receiveShadow = true;
  group.add(g);
  return (t) => {
    needle.rotation.z = (225 - (270 * (value + 0.006 * Math.sin(t * 7) + 0.004 * Math.sin(t * 17.3)))) * DEG;
  };
}

const THINGS = {
  1(M, k, group) {
    // 오른쪽에서 비스듬히 봐도 표식이 가리지 않게 얇은 판으로 한다
    k.box(M.dark, 25, 33, 2, [19.5, 0, 1]).box(M.panel, 23, 31, 1.6, [19.5, 0, 2.6]).box(M.panel, 24, 1.4, 3, [19.5, 16, 2.6]);
    k.torus(M.steel, 8.3, 0.85, [18, 3, 3.4], [0, 0, 0]).cyl(M.steel, 8.6, 1.6, [18, 3, 3.6], [90, 0, 0], { open: true, edge: 0, seg: 48 });
    [[11.5, M.red], [18, M.yellow], [24.5, M.green]].forEach(([x, m]) => {
      k.torus(M.dark, 1.35, 0.35, [x, -10, 3.5], [0, 0, 0], { steps: 24 });
      k.add(new THREE.SphereGeometry(1.2, 18, 10), m, [x, -10, 3.4], [0, 0, 0], { edge: 0 });
    });
    k.cyl(M.dark, 1.6, 2.4, [28.2, 3, 4.4], [90, 0, 0]).box(M.white, 0.35, 1.5, 0.2, [28.2, 3.6, 5.7]);
    decal(k, plate(M, '계기판'), 9, 3.4, [13.5, 13, 3.5]);
    for (const [x, y] of [[9, 14.3], [30, 14.3], [9, -14.3], [30, -14.3]]) k.cyl(M.steel, 0.7, 0.7, [x, y, 3.6], [90, 0, 0], { seg: 6 });
    k.cyl(M.steel, 1.7, 74, [24, 53, 2.2]).cyl(M.dark, 2.1, 3, [24, 18, 2.2]);
    for (const y of [36, 70]) clampRing(k, M, [24, y, 2.2], 1.7, 'y');
    pipe(k, M.rubber, [[14, -15, 2], [14, -34, 2], [14, -48, 1.4], [14, -130, 1.4]], 0.9, { bend: 4, seg: 10 });
    return [gaugeFace(group, M, [18, 3, 3.6], 8, { max: 100, unit: '°C', red: 80, title: '전동기 온도' }, 0.41)];
  },

  2(M, k, group, bad) {
    const cx = 20.5, w = 25, h = 38, d = 13;
    k.box(M.paint, w, h, 1, [cx, 0, 0.5]);
    for (const s of [-1, 1]) k.box(M.paint, 1, h, d, [cx + (s * (w - 1)) / 2, 0, d / 2]).box(M.paint, w, 1, d, [cx, (s * (h - 1)) / 2, d / 2]);
    // 안쪽: 차단기, 구리 막대, 전선
    k.box(M.white, w - 4, h - 5, 0.6, [cx, 0, 1.6]);
    for (const y of [9, -2]) {
      k.box(M.steel, w - 6, 1.6, 0.8, [cx, y, 2.4]);
      for (let i = 0; i < 6; i++) {
        const x = cx - 7.6 + i * 3.05;
        k.box(M.dark, 2.7, 6.6, 4, [x, y, 4.6]).box(i === 4 && y < 0 ? M.red : M.white, 1, 1.9, 1.4, [x, y + (i === 4 && y < 0 ? -0.9 : 0.9), 7]);
      }
    }
    for (let i = 0; i < 3; i++) k.box(M.copper, 1.1, 0.5, 0.5, [cx - 6 + i * 6, 3.6, 5]).box(M.copper, 17, 0.7, 0.5, [cx, 14.4 + i * 1.3, 3.4]);
    k.box(M.wireY, 16, 2.2, 2.4, [cx, -10.5, 3]);
    [M.wireR, M.wireB, M.wireG, M.wireR, M.wireB, M.rubber].forEach((m, i) => {
      const x = cx - 7.6 + i * 3.05;
      k.tube(m, [[x, 5.6, 4.6], [x + 0.6, 3.6, 6.4], [x - 0.5, 2.4, 6.1], [x, 1.4, 4.8]], 0.32, { seg: 7 });
      k.tube(m, [[x, -5.4, 4.6], [x + 1, -7.6, 7], [x - 0.6, -9, 5.4], [x, -10, 4]], 0.32, { seg: 7 });
      k.tube(m, [[x, -11.4, 3.6], [x * 0.6 + cx * 0.4, -14, 6], [cx - 3 + i * 1.1, -16.5, 6.4], [cx - 3 + i * 1.1, -19, 6]], 0.32, { seg: 7 });
    });
    // 덮개
    const door = new Kit(), dw = w - 0.4;
    door.box(M.paint, dw, h, 1.2, [-dw / 2, 0, 0.6]).box(M.paint, dw - 3, h - 3, 0.5, [-dw / 2, 0, 1.4]);
    for (let i = 0; i < 6; i++) door.box(M.dark, 11, 0.55, 0.5, [-dw / 2, -11 - i * 1.15, 1.85]);
    door.box(M.dark, 2.6, 6.4, 0.9, [-dw + 3, 0, 2]).cyl(M.steel, 0.8, 2.4, [-dw + 3, 1, 3.2], [90, 0, 0]).box(M.steel, 1, 4.4, 0.8, [-dw + 3, -0.6, 4.2]);
    decal(door, plate(M, 'volt'), 7.4, 7.4, [-dw / 2, 7.4, 1.75]);
    decal(door, plate(M, '배전함'), 9, 3.4, [-dw / 2, -3, 1.75]);
    if (bad === 'rust') {
      decal(door, M.rust[0], 17, 24, [-6, -4, 1.72]);
      decal(door, M.rust[1], 13, 15, [-18, -11, 1.72]);
    }
    const leaf = door.build(M.line);
    leaf.position.set((cx + w / 2) / 100, 0, d / 100);
    leaf.rotation.y = (bad === 'cover_open' ? 112 : 0) * DEG;
    group.add(leaf);
    for (const y of [-13, 0, 13]) k.cyl(M.steel, 0.75, 4.4, [cx + w / 2 + 0.2, y, d + 0.4]);
    for (const x of [15, 26]) {
      k.cyl(M.steel, 1.7, 81, [x, 59.5, 6]).cyl(M.dark, 2.5, 2.4, [x, 20, 6]);
      for (const y of [40, 76]) clampRing(k, M, [x, y, 6], 1.7, 'y');
    }
    k.cyl(M.steel, 1.9, 101, [20.5, -69.5, 6]).cyl(M.dark, 2.7, 2.4, [20.5, -20, 6]);
    clampRing(k, M, [20.5, -52, 6], 1.9, 'y');
    if (bad === 'cover_open') return [(t) => (leaf.rotation.y = (112 + 1.2 * Math.sin(t * 0.9)) * DEG)];
  },

  3(M, k, group, bad) {
    // 손잡이 그림자가 표식을 덮지 않게 벽에 바짝 붙인다
    const x = 19, z = 8.5, r = 4.2;
    k.cyl(M.blue, r, 108, [x, -66, z], [0, 0, 0], { edge: 0 }).cyl(M.blue, r, 88, [x, 56, z], [0, 0, 0], { edge: 0 });
    flange(k, M.blue, M.steel, [x, -11.5, z], 7.8, 'y');
    flange(k, M.blue, M.steel, [x, 11.5, z], 7.8, 'y');
    k.add(new THREE.SphereGeometry(6.6, 32, 20), M.green, [x, 0, z], [0, 0, 0], { edge: 0, scale: [1, 1.06, 1] });
    k.cyl(M.green, 4.9, 20, [x, 0, z], [0, 0, 0], { edge: 0 });
    k.cyl(M.green, 4.4, 5, [x, 0, z + 5], [90, 0, 0], { edge: 0 }).cyl(M.green, 6, 1.2, [x, 0, z + 6.8], [90, 0, 0], { seg: 36 }).cyl(M.green, 6, 1.2, [x, 0, z + 8.1], [90, 0, 0], { seg: 36 });
    k.bolts(M.steel, 8, 4.9, [x, 0, z + 8.7], 0.75, 0.8);
    k.cyl(M.green, 3.2, 2.4, [x, 0, z + 9.9], [90, 0, 0], { top: 2 });
    for (const s of [-1, 1]) k.box(M.iron, 0.9, 1.5, 3.2, [x + s * 2.3, 0, z + 11.8]);
    k.box(M.iron, 5.8, 1.9, 1, [x, 0, z + 13.2]).cyl(M.steel, 0.8, 5.4, [x, 0, z + 13.2], [90, 0, 0]);
    const wz = z + 14.6;
    k.torus(M.red, 7.4, 0.85, [x, 0, wz], [0, 0, 0], { seg: 16, steps: 64 }).cyl(M.red, 1.8, 2, [x, 0, wz], [90, 0, 0]).cyl(M.steel, 1, 1.2, [x, 0, wz + 1.4], [90, 0, 0], { seg: 6 });
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      k.cyl(M.red, 0.56, 6.2, [x + Math.cos(a) * 4.3, Math.sin(a) * 4.3, wz], [0, 0, a / DEG - 90], { edge: 0, seg: 12 });
    }
    for (const y of [-62, 52]) clampRing(k, M, [x, y, z], r, 'y');
    k.tube(M.steel, [[x + 4.6, -8.8, z + 5], [x + 6, -12.6, z + 6], [x + 6, -16, z + 6.2]], 0.14, { seg: 5 });
    decal(k, plate(M, 'V-03'), 6, 2.6, [x + 6, -17.4, z + 6.4]);
    if (bad === 'rust') {
      rustOn(k, M.rustPlain, [x, 17, z], r, 13, 'y');
      rustOn(k, M.rust[0], [x, -20, z], r, 16, 'y');
      decal(k, M.rust[1], 13, 13, [x, -1, z + 8.78]);
      for (const y of [-11.5, 11.5]) rustOn(k, M.rustPlain, [x, y, z], 7.85, 3.2, 'y');
      decal(k, M.rust[2], 17, 22, [x - 1, -20, 0.25]);
    }
    if (bad === 'water') {
      rustOn(k, M.wet, [x, -30, z], r, 36, 'y');
      decal(k, M.stain, 19, 92, [x, -56, 0.25]);
      beads(k, M, Array.from({ length: 15 }, (_, i) => [x + 7.5 * Math.cos((i * 11 + 13) * DEG), -13.5 - (i % 3) * 0.25, z + 7.5 * Math.sin((i * 11 + 13) * DEG)]));
      beads(k, M, Array.from({ length: 12 }, (_, i) => [x + r * Math.cos((35 + ((i * 47) % 110)) * DEG), -16.5 - i * 2.1, z + r * Math.sin((35 + ((i * 47) % 110)) * DEG)]));
      pool(k, M, 46, 30, [x, -119.6, 24], 4, [-90, 0, 0]);
      return [drips(group, M, [x, -14, z + 7.6], -119.4), drips(group, M, [x - 3.4, -14, z + 6.6], -119.4)];
    }
  },

  4(M, k, group, bad) {
    const cx = 21, w = 27, d = 9, open = bad === 'cover_open';
    k.box(M.pit, w - 2, w - 2, 0.6, [cx, 0, 0.4]);
    for (const s of [-1, 1]) k.box(M.iron, 1.8, w, d, [cx + (s * (w - 1.8)) / 2, 0, d / 2]).box(M.iron, w, 1.8, d, [cx, (s * (w - 1.8)) / 2, d / 2]);
    // 안쪽 배선과 작은 관
    pipe(k, M.copper, [[cx - 7, -12, 3], [cx - 7, 4, 3], [cx + 3, 4, 3], [cx + 3, 12, 3]], 1.1, { bend: 3 });
    pipe(k, M.copper, [[cx - 3, -12, 4.6], [cx - 3, -3, 4.6], [cx + 8, -3, 4.6], [cx + 8, 12, 4.6]], 1.1, { bend: 3 });
    k.box(M.dark, 6, 4.4, 4, [cx + 6, -8.4, 3]).cyl(M.brass, 1.5, 3, [cx - 3, -7, 5.2], [90, 0, 0], { seg: 6 });
    k.tube(M.wireR, [[cx - 11, 9, 2], [cx - 4, 10.4, 5], [cx + 2, 7, 6], [cx + 11, 9, 3]], 0.45, { seg: 8 });
    k.tube(M.wireB, [[cx - 11, 7.6, 2], [cx - 5, 8, 6], [cx + 4, 9.4, 5.4], [cx + 11, 6.8, 3]], 0.45, { seg: 8 });
    const lid = new Kit(), lw = w - 1;
    lid.box(M.iron, lw, lw, 1.1, [-lw / 2, 0, 0.55]);
    for (const a of [45, -45]) lid.box(M.iron, lw * 1.12, 1.1, 0.6, [-lw / 2, 0, 1.3], [0, 0, a]);
    lid.torus(M.steel, 3, 0.55, [-lw / 2 - 7.4, 0, 2.6], [0, 90, 0], { arc: Math.PI, steps: 24 }).box(M.dark, 2, 8.4, 0.6, [-lw / 2 - 7.4, 0, 1.4]);
    for (const [x, y] of [[-1.8, 11.4], [-1.8, -11.4], [-lw + 1.8, 11.4], [-lw + 1.8, -11.4], [-lw / 2, 11.4], [-lw / 2, -11.4]]) {
      if (open) lid.cyl(M.pit, 0.7, 0.2, [x, y, 1.16], [90, 0, 0], { seg: 16, edge: 0 });
      else lid.cyl(M.steel, 1, 1, [x, y, 1.5], [90, 0, 0], { seg: 6 });
    }
    decal(lid, plate(M, '점검구'), 8, 3, [-lw / 2 + 5.4, -7.6, 1.68]);
    if (bad === 'rust') {
      decal(lid, M.rust[2], 20, 22, [-12, 1, 1.72]);
      decal(lid, M.rust[0], 14, 16, [-20, -6, 1.72]);
    }
    const leaf = lid.build(M.line);
    leaf.position.set((cx + w / 2) / 100, 0, (d + 0.1) / 100);
    leaf.rotation.y = (open ? 124 : 0) * DEG;
    group.add(leaf);
    for (const y of [-8, 8]) k.cyl(M.steel, 0.85, 5, [cx + w / 2 + 0.3, y, d + 0.5]);
    if (open) { // 풀어 놓은 볼트가 바닥에 있다
      for (const [x, z, a] of [[14, 12, 20], [19, 17, 75], [24, 11, 130], [29, 15, 200]]) k.cyl(M.steel, 1, 1, [x, -119.4, z], [0, a, 0], { seg: 6 }).cyl(M.steel, 0.5, 3.4, [x + 1.6, -119.4, z + 0.8], [90, a, 0], { edge: 0 });
      return [(t) => (leaf.rotation.y = (124 + 1.5 * Math.sin(t * 0.8 + 1)) * DEG)];
    }
  },

  5(M, k, group, bad) {
    const z = 9, r = 4.6;
    pipe(k, M.paint, [[12, -120, z], [12, 1, z], [62, 1, z], [62, 100, z]], r, { bend: 8 });
    pipe(k, M.copper, [[30, -120, 5], [30, -11, 5], [50, -11, 5], [50, 100, 5]], 1.9, { bend: 5 });
    flange(k, M.paint, M.steel, [23, 1, z], 8.2);
    k.cyl(M.wrap, 6.2, 16, [44, 1, z], [0, 0, 90], { edge: 0 });
    for (const x of [36.6, 44, 51.4]) k.cyl(M.steel, 6.35, 0.8, [x, 1, z], [0, 0, 90], { seg: 32 });
    for (const y of [-40, -90]) clampRing(k, M, [12, y, z], r, 'y');
    clampRing(k, M, [62, 60, z], r, 'y');
    clampRing(k, M, [32, 1, z], r, 'x');
    for (const [y, h, m] of [[30, 7, M.blue], [35.6, 2, M.white], [24.4, 2, M.white]]) k.cyl(m, r + 0.07, h, [62, y, z], [0, 0, 0], { open: true, edge: 0, seg: 40 }); // 무엇이 흐르는지 알리는 색띠
    if (bad === 'rust') {
      rustOn(k, M.rustPlain, [23, 1, z], 8.25, 3.6, 'x');
      rustOn(k, M.rustPlain, [29, 1, z], r, 9, 'x');
      rustOn(k, M.rust[0], [17.5, 1, z], r, 9, 'x');
      decal(k, M.rust[1], 30, 34, [24, -15, 0.25]);
      decal(k, M.rust[2], 9, 11, [23, 0, z + 8.4]);
    }
    if (bad === 'water') {
      rustOn(k, M.wet, [25, 1, z], r, 16, 'x');
      decal(k, M.stain, 17, 84, [23.6, -50, 0.25]);
      beads(k, M, Array.from({ length: 13 }, (_, i) => [22 + (i % 2) * 2.6, 1 - 8.3 * Math.cos((i * 9 - 34) * DEG), z + 8.3 * Math.sin((i * 9 - 34) * DEG)]));
      beads(k, M, [[27.4, -3.7, z + 1], [30, -3.8, z - 0.6], [32.6, -3.4, z + 2.4], [19, -3.6, z + 1.8], [26.4, -2, z + 3.6]]);
      pool(k, M, 50, 28, [24, -119.6, 22], 9, [-90, 0, 0]);
      return [drips(group, M, [23, -7.4, z], -119.4), drips(group, M, [27.4, -4, z], -119.4)];
    }
  },

  6(M, k, group, bad) {
    k.box((M.patch ||= solid(0xffffff, { rough: 0.95, map: plaster(77, '#c4c1b6', null, 14), gain: 0.4 })), 52, 44, 0.5, [13, -1, 0.25]);
    // 균열이 벌어지는지 보는 눈금 자
    M.ruler ||= solid(0xffffff, { rough: 0.6, map: canvasTexture(512, 128, (g, w, h) => {
      g.fillStyle = '#e9edf0';
      g.fillRect(0, 0, w, h);
      g.strokeStyle = g.fillStyle = '#1c2a33';
      for (let i = 0; i <= 40; i++) {
        g.lineWidth = i % 5 ? 2 : 4;
        g.beginPath();
        g.moveTo(16 + i * 12, 0);
        g.lineTo(16 + i * 12, i % 10 === 0 ? 52 : i % 5 ? 24 : 38);
        g.stroke();
      }
      g.font = '700 32px Arial';
      g.textAlign = 'center';
      for (let i = 0; i <= 4; i++) g.fillText(String(i), 16 + i * 120, 90);
      g.fillText('cm', 452, 116);
    }) });
    decal(k, M.ruler, 5, 1.25, [10, -6.6, 0.56]);
    if (bad === 'crack') decal(k, M.crack, 40, 34, [14, -1.6, 0.55]);
  },

  7(M, k, group) {
    pipe(k, M.steel, [[6, -120, 5], [6, -13, 5], [42, -13, 5], [42, 100, 5]], 2, { bend: 5 });
    k.cyl(M.brass, 1.5, 6, [18, -9.6, 5]).cyl(M.brass, 2.1, 2.2, [18, -8, 5], [0, 0, 0], { seg: 6 }).box(M.red, 5.4, 1, 0.8, [20, -10.4, 7.2]);
    k.cyl(M.dark, 8.8, 4.6, [18, 1.4, 5], [90, 0, 0], { seg: 48 }).torus(M.steel, 8.4, 0.8, [18, 1.4, 7.5], [0, 0, 0]);
    k.cyl(M.brass, 1.1, 8, [33, -8.6, 5]).box(M.red, 4, 0.8, 0.7, [34.4, -9.4, 6.8]);
    k.cyl(M.dark, 5, 3.6, [33, 0.6, 5], [90, 0, 0], { seg: 40 }).torus(M.steel, 4.7, 0.55, [33, 0.6, 7], [0, 0, 0]);
    for (const y of [-50, -95]) clampRing(k, M, [6, y, 5], 2, 'y');
    clampRing(k, M, [42, 55, 5], 2, 'y');
    clampRing(k, M, [26, -13, 5], 2, 'x');
    decal(k, plate(M, '압력계'), 8, 3, [18, 13.6, 0.4]);
    return [
      gaugeFace(group, M, [18, 1.4, 7.5], 8.1, { max: 1, unit: 'MPa', red: 0.8, title: '송출 압력' }, 0.56),
      gaugeFace(group, M, [33, 0.6, 7], 4.5, { max: 0.5, unit: 'MPa', red: 0.4, title: '흡입 압력' }, 0.3),
    ];
  },

  8(M, k, group, bad) {
    pipe(k, M.wrap, [[11, -120, 9], [11, 3, 9], [47, 3, 9], [47, 100, 9]], 4.4, { bend: 8 });
    for (const x of [17, 33, 40]) k.cyl(M.steel, 4.55, 0.7, [x, 3, 9], [0, 0, 90], { seg: 32 });
    k.cyl(M.steel, 4.7, 8, [25, 3, 9], [0, 0, 90], { edge: 0 });
    flange(k, M.steel, M.dark, [25, 3, 9], 7.6);
    pipe(k, M.copper, [[25, -10, 6], [40, -10, 6], [40, 100, 6]], 1.6, { bend: 4 });
    pipe(k, M.copper, [[25, -10, 6], [18, -10, 6], [18, -120, 6]], 1.6, { bend: 4 });
    k.cyl(M.brass, 2.7, 4.6, [27, -10, 6], [0, 0, 90], { seg: 6 }).cyl(M.brass, 1.2, 3, [27, -10, 9], [90, 0, 0]).box(M.blue, 7, 1.4, 0.8, [30, -10, 10.8]);
    clampRing(k, M, [11, -70, 9], 4.4, 'y');
    clampRing(k, M, [47, 62, 9], 4.4, 'y');
    if (bad === 'rust') {
      rustOn(k, M.rustPlain, [25, 3, 9], 7.65, 3.6, 'x');
      rustOn(k, M.rust[1], [25, 3, 9], 4.75, 8, 'x');
      decal(k, M.rust[0], 26, 30, [26, -13, 0.25]);
      decal(k, M.rust[2], 8.6, 10.4, [25, 2, 9 + 7.8]);
    }
    if (bad === 'water') {
      rustOn(k, M.wet, [25, 3, 9], 4.75, 9, 'x');
      decal(k, M.stain, 18, 88, [25.4, -48, 0.25]);
      beads(k, M, Array.from({ length: 13 }, (_, i) => [24 + (i % 2) * 2.4, 3 - 7.7 * Math.cos((i * 9 - 34) * DEG), 9 + 7.7 * Math.sin((i * 9 - 34) * DEG)]));
      beads(k, M, [[20.4, -1.8, 9.6], [29.6, -1.9, 8.8], [31.8, -1.5, 11], [18.6, -1.4, 11.4]]);
      pool(k, M, 48, 30, [24, -119.6, 22], 14, [-90, 0, 0]);
      return [drips(group, M, [25, -5, 9], -119.4)];
    }
  },

  9(M, k, group, bad) {
    const y = -22, w = 28, h = 22, deep = 46;
    for (const s of [-1, 1]) {
      k.box(M.steel, w + 5, 2.4, 0.8, [0, y + s * (h / 2 + 1.1), 0.3]).box(M.steel, 2.4, h, 0.8, [s * (w / 2 + 1.1), y, 0.3]);
      k.add(new THREE.PlaneGeometry(w, deep), M.pit, [0, y + (s * h) / 2, -deep / 2], [s * 90, 0, 0]);
      k.add(new THREE.PlaneGeometry(deep, h), M.pit, [(s * w) / 2, y, -deep / 2], [0, -s * 90, 0]);
    }
    k.box(M.pit, w, h, 1, [0, y, -deep]);
    k.cyl(M.iron, 4, 8, [w / 2 - 2, y, -30], [0, 0, 90]);
    sheet(k, M, w - 1, h - 1, [0, y, -deep + 7]);
    const grate = new Kit();
    for (const s of [-1, 1]) grate.box(M.steel, w - 0.6, 1.2, 1.8, [0, s * (h / 2 - 0.9), 0]);
    for (let i = 0; i < 12; i++) grate.box(M.steel, 0.9, h - 1.6, 1.6, [-w / 2 + 1.5 + i * 2.27, 0, 0]);
    for (const s of [-0.33, 0.33]) grate.box(M.steel, w - 1, 0.7, 1, [0, s * h, -0.2]);
    const lid = grate.build(M.line);
    if (bad === 'hole') {
      lid.position.set(0.31, -0.36, 0.022);
      lid.rotation.set(0.04, -0.05, 0.42);
    } else lid.position.set(0, y / 100, -0.004);
    group.add(lid);
    if (bad === 'water') pool(k, M, 64, 52, [3, -33, 0.2], 21, undefined, 23); // 배수구가 막혀 물이 차오르고 넘친다
  },

  10(M, k, group, bad) {
    k.add(new THREE.PlaneGeometry(44, 3), M.hazard, [0, 12, 0.12], [0, 0, 0], { edge: 0 });
    if (bad === 'water') {
      // 탱크의 배수 밸브에서 떨어진 물이 바닥을 적시며 낮은 쪽으로 흘러 고인다
      pool(k, M, 54, 34, [0, -29, 0.18], 23);
      pool(k, M, 24, 18, [39, -39, 0.16], 8);
      const up = new THREE.Group();
      up.rotation.x = Math.PI / 2;
      group.add(up);
      return [drips(up, M, [40.5, 8, 40.5], 0.5)];
    }
  },
};

/** 표식 종이. */
function markerSheet(M, p) {
  const s = p.size / 7, w = 9 * s, h = 11 * s;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w / 100, h / 100), ((M.markers ||= {})[p.id] ||= solid(0xffffff, { rough: 0.85, map: markerTexture(MARKER_BITS[p.id], p.id ? `${p.id}  ${p.name}` : '출입구'), gain: 0.5 })));
  m.position.set(0, -s / 100, (p.id === 0 ? 2.6 : p.wall === 'floor' ? 0.4 : 0.6) / 100);
  m.receiveShadow = true;
  return m;
}

/** 지점의 설비 하나. bad: 숨겨 둔 이상 */
export function buildThing(M, p, bad) {
  const g = mount(p.wall, [p.x, p.y, p.z]), kit = new Kit();
  const ticks = THINGS[p.id](M, kit, g, bad) || [];
  g.add(kit.build(M.line), markerSheet(M, p));
  g.userData.tick = (t) => ticks.forEach((f) => f(t));
  g.userData.point = p;
  return g;
}

// ---------------------------------------------------------------- 방과 나머지 물건

const SHELL = {
  floor: { o: [0, 0, 0], w: ROOM.w, h: ROOM.d }, back: { o: [0, ROOM.d, 0], w: ROOM.w, h: ROOM.h }, door: { o: [ROOM.w, 0, 0], w: ROOM.w, h: ROOM.h },
  left: { o: [0, 0, 0], w: ROOM.d, h: ROOM.h }, right: { o: [ROOM.w, ROOM.d, 0], w: ROOM.d, h: ROOM.h },
};

/** 빛이 지나간 자리. 벽을 4cm 칸으로 나눠 받은 빛을 쌓는다. */
export class Cover {
  static CELL = 4;
  static W = 104;
  constructor() {
    this.cells = [];
    let row = 1;
    for (const [wall, s] of Object.entries(SHELL)) {
      const nx = s.w / Cover.CELL, ny = s.h / Cover.CELL, [r, u, n] = AXES[wall];
      SHELL[wall].row = row;
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const a = (i + 0.5) * Cover.CELL, b = (j + 0.5) * Cover.CELL;
          this.cells.push([s.o[0] + r[0] * a + u[0] * b, s.o[1] + r[1] * a + u[1] * b, s.o[2] + r[2] * a + u[2] * b, n, (row + j) * Cover.W + 1 + i]);
        }
      }
      row += ny + 2;
    }
    Cover.H = row;
    this.data = new Uint8Array(Cover.W * row);
    this.sum = new Float32Array(this.cells.length);
    this.texture = new THREE.DataTexture(this.data, Cover.W, row, THREE.RedFormat);
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.unpackAlignment = 1;
    U.uCover.value = this.texture;
    this.reset();
  }
  reset() {
    this.sum.fill(0);
    this.data.fill(0);
    this.texture.needsUpdate = true;
  }
  /** 한 장면만큼 빛을 더한다. 빨리 지나간 곳은 옅게 남는다. */
  add(pose, fwd, dt, power) {
    if (power <= 0) return;
    const [px, py, pz] = pose.pos;
    for (let i = 0; i < this.cells.length; i++) {
      const c = this.cells[i], x = c[0] - px, y = c[1] - py, z = c[2] - pz, d2 = x * x + y * y + z * z, d = Math.sqrt(d2);
      const cos = (x * fwd[0] + y * fwd[1] + z * fwd[2]) / d;
      if (cos < 0.86) continue;
      const facing = -(x * c[3][0] + y * c[3][1] + z * c[3][2]) / d;
      if (facing <= 0) continue;
      const light = (Math.exp(-22 * (1 - cos)) * facing) / (1 + d2 / 12100);
      if (light < 0.06) continue;
      this.sum[i] = Math.min(1, this.sum[i] + light * dt * 1.9);
      this.data[c[4]] = this.sum[i] * 255;
    }
    this.texture.needsUpdate = true;
  }
}

function shellMesh(wall, mat) {
  const s = SHELL[wall], g = mount(wall, s.o);
  let geo;
  if (wall === 'floor') { // 배수구 자리는 뚫는다
    const shape = new THREE.Shape([[0, 0], [s.w, 0], [s.w, s.h], [0, s.h]].map((p) => new THREE.Vector2(p[0] / 100, p[1] / 100)));
    const p = POINTS[8], [cx, cy] = [p.x, p.y - 22];
    shape.holes.push(new THREE.Path([[-14, -11], [-14, 11], [14, 11], [14, -11]].map(([a, b]) => new THREE.Vector2((cx + a) / 100, (cy + b) / 100))));
    geo = new THREE.ShapeGeometry(shape);
  } else geo = new THREE.PlaneGeometry(s.w / 100, s.h / 100).translate(s.w / 200, s.h / 200, 0);
  const pos = geo.attributes.position, atlas = [], metric = [], uv = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    metric.push(x, y);
    uv.push(x / 2.4, wall === 'floor' ? y / 2.4 : y / (s.h / 100));
    atlas.push((1 + (x * 100) / Cover.CELL) / Cover.W, (s.row + (y * 100) / Cover.CELL) / Cover.H);
  }
  geo.setAttribute('atlas', new THREE.Float32BufferAttribute(atlas, 2));
  geo.setAttribute('metric', new THREE.Float32BufferAttribute(metric, 2));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  g.add(m);
  return g;
}

function furniture(M) {
  const out = [];
  const put = (wall, o, fn) => {
    const g = mount(wall, o), k = new Kit();
    fn(k, g);
    g.add(k.build(M.line));
    out.push(g);
  };
  // 출입문
  put('door', [200, 0, 0], (k, g) => {
    for (const s of [-1, 1]) k.box(M.iron, 6, 212, 5, [s * 49, 106, 2.5]);
    k.box(M.iron, 104, 6, 5, [0, 208, 2.5]).box(M.green, 92, 205, 2, [0, 102.5, 1]);
    k.box(M.green, 74, 58, 0.7, [0, 46, 2.3]).box(M.dark, 24, 34, 0.8, [24, 168, 2.3]).add(new THREE.PlaneGeometry(20, 30), M.glass, [24, 168, 2.9]);
    k.box(M.steel, 78, 3.4, 3.4, [0, 98, 6]).box(M.dark, 7, 8, 5, [-37, 98, 4.4]).box(M.dark, 7, 8, 5, [37, 98, 4.4]);
    for (const y of [24, 104, 186]) k.cyl(M.steel, 1.2, 11, [-46, y, 3.2]);
    k.box(M.iron, 24, 6, 5, [-28, 198, 4.5]).box(M.iron, 30, 1.6, 1, [-8, 202, 8], [0, 14, 0]);
    k.box(M.hazard, 92, 4, 0.4, [0, 3, 2.3]);
    k.box(M.dark, 44, 15.6, 5, [0, 219.6, 3]);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.144), new THREE.MeshBasicMaterial({ map: signTexture('exit'), color: 0xb8c4bd }));
    sign.position.set(0, 2.196, 0.056);
    g.add(sign);
  });
  // 펌프와 전동기
  put('back', [187, 300, 0], (k, g) => {
    for (const z of [4, 27]) k.box(M.iron, 148, 7, 4, [0, 3.5, z]);
    for (const x of [-72, -24, 24, 72]) k.box(M.iron, 4, 5, 22, [x, 3.5, 15.5]);
    k.box(M.iron, 148, 1.2, 28, [0, 7.6, 15]).add(new THREE.PlaneGeometry(148, 5), M.hazard, [0, 3.6, 29.1], [0, 0, 0], { edge: 0 });
    const my = 27;
    k.cyl(M.blue, 11.5, 44, [-38, my, 15], [0, 0, 90], { seg: 40 });
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      if (Math.sin(a) < -0.75) continue;
      k.box(M.blue, 38, 2.2, 0.55, [-38, my + Math.sin(a) * 12.4, 15 + Math.cos(a) * 12.4], [90 - a / DEG, 0, 0], { edge: 0 });
    }
    k.cyl(M.blue, 13, 3, [-15.4, my, 15], [0, 0, 90], { seg: 40 }).cyl(M.blue, 12.6, 9, [-63, my, 15], [0, 0, 90], { seg: 40 });
    for (const r of [4, 7, 10]) k.torus(M.dark, r, 0.4, [-67.7, my, 15], [0, 90, 0]);
    k.box(M.blue, 15, 9, 11, [-34, my + 15, 15]).box(M.dark, 15.4, 1, 11.4, [-34, my + 20, 15]).tube(M.rubber, [[-42, my + 15, 15], [-52, my + 17, 12], [-60, my + 4, 5], [-66, 8, 3]], 1.2);
    for (const x of [-52, -24]) k.box(M.iron, 7, 9, 20, [x, 12, 15]);
    // 이음 덮개, 펌프
    k.add(new THREE.CylinderGeometry(8.4, 8.4, 17, 28, 1, false, 0, Math.PI), M.yellow, [-2, my, 15], [90, 0, 90]).box(M.yellow, 17, 16, 0.6, [-2, my - 8, 23.2]).box(M.yellow, 17, 16, 0.6, [-2, my - 8, 6.8]);
    k.cyl(M.steel, 2, 24, [2, my, 15], [0, 0, 90]).box(M.iron, 12, 14, 14, [14, 15, 15]).cyl(M.green, 8, 10, [15, my, 15], [0, 0, 90]);
    k.torus(M.green, 9.5, 6, [28, my, 15], [0, 90, 0], { seg: 20, steps: 44 }).cyl(M.green, 13, 7, [28, my, 15], [0, 0, 90], { seg: 40 });
    k.cyl(M.green, 6, 12, [38, my, 15], [0, 0, 90]);
    flange(k, M.green, M.steel, [45, my, 15], 9.4);
    pipe(k, M.paint, [[46, my, 15], [60, my, 15], [60, 15, 15], [213, 15, 15]], 5, { bend: 8 });
    pipe(k, M.paint, [[28, my + 12, 15], [28, 56, 15], [48, 56, 11], [48, 220, 11]], 4.6, { bend: 9 });
    flange(k, M.paint, M.steel, [48, 92, 11], 8.4, 'y');
    flange(k, M.paint, M.steel, [48, 122, 11], 8.4, 'y');
    k.cyl(M.green, 6.4, 27, [48, 107, 11], [0, 0, 0], { edge: 0 }).cyl(M.green, 4.6, 7, [48, 110, 18], [58, 0, 0]);
    clampRing(k, M, [48, 170, 11], 4.6, 'y');
    for (const x of [105, 160]) k.box(M.iron, 6, 10, 14, [x, 5, 15]);
    decal(k, plate(M, 'P-01'), 11, 4, [-38, my + 2, 27.9]);
  });
  // 물탱크
  put('floor', [377, 23, 0], (k) => {
    const R = 20;
    for (let i = 0; i < 4; i++) {
      const a = ((i + 0.5) / 4) * Math.PI * 2;
      k.box(M.iron, 3.6, 3.6, 26, [Math.cos(a) * 16, Math.sin(a) * 16, 13]).box(M.iron, 7, 7, 1, [Math.cos(a) * 16, Math.sin(a) * 16, 0.5]);
    }
    k.cyl(M.steel, R, 104, [0, 0, 78], [90, 0, 0], { seg: 56 });
    for (const [z, s] of [[130, 1], [26, -1]]) k.add(new THREE.SphereGeometry(R, 44, 12, 0, Math.PI * 2, 0, Math.PI / 2), M.steel, [0, 0, z], [s * 90, 0, 0], { edge: 0, scale: [1, 0.42, 1] });
    for (const z of [30, 62, 94, 126]) k.torus(M.iron, R + 0.3, 0.7, [0, 0, z], [0, 0, 0], { steps: 64 });
    k.cyl(M.iron, 8, 3, [0, 0, 139.6], [90, 0, 0]).bolts(M.steel, 8, 6.4, [0, 0, 141], 0.7, 0.9);
    // 수위계
    k.cyl(M.glass, 1, 70, [-14.6, 14.6, 78], [90, 0, 0], { edge: 0 }).cyl(M.blue, 0.7, 38, [-14.6, 14.6, 62], [90, 0, 0], { edge: 0 });
    for (const z of [42, 114]) k.cyl(M.brass, 1.5, 6, [-13.6, 13.6, z], [0, 0, 45]);
    // 바닥 쪽 배수관
    pipe(k, M.copper, [[0, 0, 20], [0, 0, 10], [-13, 13, 10], [-13, 13, 1]], 1.8, { bend: 3 });
    k.cyl(M.brass, 2.6, 4, [-6.5, 6.5, 10], [0, 0, 45], { seg: 6 }).box(M.red, 5, 1.2, 0.8, [-6.5, 6.5, 13.4]);
    decal(k, plate(M, '급수 탱크'), 17, 6.4, [-R * 0.74, R * 0.74, 96], [90, -135, 0]);
  });
  // 공구함
  put('right', [400, 174, 0], (k) => {
    k.box(M.paint, 43, 146, 26, [0, 75, 13]).box(M.dark, 43.4, 3, 26.4, [0, 1.5, 13]).box(M.dark, 0.5, 138, 0.4, [0, 75, 26.1]);
    for (const s of [-1, 1]) {
      k.box(M.paint, 19.6, 138, 0.7, [s * 10.6, 75, 26.3]).box(M.dark, 1.4, 11, 1.6, [s * 2.8, 78, 27.3]);
      for (let i = 0; i < 5; i++) k.box(M.dark, 11, 0.7, 0.4, [s * 10.6, 128 + i * 2.2, 26.8]);
    }
    decal(k, plate(M, '공구함'), 13, 4.8, [-10.6, 112, 26.75]);
    k.box(M.red, 30, 11, 16, [-2, 153.6, 13]).box(M.red, 31, 2, 17, [-2, 159.8, 13]).cyl(M.steel, 0.7, 14, [-2, 163.6, 13], [0, 0, 90]);
    for (const x of [-8.6, 4.6]) k.box(M.steel, 1.2, 3.6, 1.2, [x, 162, 13]);
    k.box(M.steel, 3, 3, 1, [-9, 157, 21.6]).box(M.steel, 3, 3, 1, [5, 157, 21.6]);
  });
  // 소화기
  put('left', [0, 112, 0], (k) => {
    k.cyl(M.red, 7, 36, [0, 25, 10], [0, 0, 0], { edge: 0, seg: 36 }).add(new THREE.SphereGeometry(7, 32, 12, 0, 7, 0, Math.PI / 2), M.red, [0, 43, 10], [0, 0, 0], { edge: 0, scale: [1, 0.7, 1] });
    k.cyl(M.dark, 7.3, 2.4, [0, 6.6, 10]).cyl(M.brass, 1.9, 6, [0, 50, 10]).box(M.dark, 2, 1.4, 13, [0, 54, 13]).box(M.dark, 2, 1, 11, [0, 57, 13], [-14, 0, 0]);
    k.cyl(M.white, 1.7, 1, [2.4, 50.4, 10], [0, 0, 90]).tube(M.rubber, [[-2, 51, 10], [-9.4, 47, 11], [-10.6, 30, 12], [-9, 16, 13]], 0.95).cyl(M.rubber, 1.7, 7, [-8.8, 14, 13.2], [0, 0, 0], { top: 1 });
    k.box(M.white, 9.4, 13, 0.3, [0, 28, 17]).box(M.steel, 18, 2, 0.6, [0, 36, 1]).box(M.steel, 1, 2, 10, [8, 36, 5]).box(M.steel, 1, 2, 10, [-8, 36, 5]);
    decal(k, plate(M, '소화기'), 17, 6.4, [0, 84, 0.5]);
  });
  // 천장 가까이의 전선 받침과 환기관
  put('back', [200, 300, 0], (k) => {
    for (const z of [6, 24]) k.box(M.steel, 398, 5, 1, [0, 203, z]);
    for (let x = -190; x <= 190; x += 19) k.box(M.steel, 1.6, 1.2, 18, [x, 201.6, 15], [0, 0, 0], { edge: 0 });
    [[M.rubber, 9.4, 1.3], [M.wireB, 12.6, 1.1], [M.rubber, 15.8, 1.5], [M.wireR, 19, 0.9], [M.wireY, 21.4, 0.8]].forEach(([m, z, r], i) => k.tube(m, Array.from({ length: 9 }, (_, j) => [-198 + j * 49.5, 203.4 + r + Math.sin(j * 2.1 + i) * 0.5, z + Math.sin(j * 1.7 + i * 2) * 0.7]), r, { steps: 60, seg: 8 }));
    for (const x of [-150, -50, 50, 150]) k.box(M.iron, 2, 2, 28, [x, 199.6, 14]).box(M.iron, 2, 14, 2, [x, 208, 1.4]);
  });
  put('left', [0, 150, 0], (k) => {
    k.box(M.panel, 296, 22, 26, [0, 206, 14]);
    for (let x = -120; x <= 120; x += 60) k.box(M.steel, 2.4, 24, 28, [x, 206, 14]);
    for (const x of [-90, 30]) {
      k.box(M.dark, 34, 12, 1.4, [x, 206, 27.4]);
      for (let i = 0; i < 5; i++) k.box(M.steel, 31, 0.6, 2, [x, 201.6 + i * 2.2, 28.2], [28, 0, 0]);
    }
  });
  put('right', [400, 108, 0], (k) => {
    k.box(M.iron, 46, 46, 3, [0, 172, 1.5]).box(M.pit, 38, 38, 1, [0, 172, 3.2]).torus(M.steel, 18, 1, [0, 172, 5], [0, 0, 0]).cyl(M.dark, 5, 5, [0, 172, 5], [90, 0, 0]);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * 360 + 11;
      k.box(M.steel, 11, 6.6, 0.5, [Math.cos(a * DEG) * 11, 172 + Math.sin(a * DEG) * 11, 4.6], [22, 0, a]);
    }
    for (const r of [6, 10.5, 15]) k.torus(M.dark, r, 0.28, [0, 172, 8], [0, 0, 0], { seg: 6 });
    for (let i = 0; i < 4; i++) k.box(M.dark, 37, 0.55, 0.55, [0, 172, 7.8], [0, 0, i * 45], { edge: 0 });
    pipe(k, M.rubber, [[22, 150, 2], [22, 140, 2], [30, 130, 2], [30, 0, 2]], 0.9, { bend: 4, seg: 8 });
  });
  // 바닥의 안내선과 배수로
  put('floor', [0, 0, 0], (k) => {
    const strip = (x0, y0, x1, y1) => {
      const w = Math.hypot(x1 - x0, y1 - y0), g = new THREE.PlaneGeometry(w, 5), uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (w / 40));
      k.add(g, M.hazard, [(x0 + x1) / 2, (y0 + y1) / 2, 0.12], [0, 0, Math.atan2(y1 - y0, x1 - x0) / DEG], { edge: 0 });
    };
    M.hazard.map.wrapS = THREE.RepeatWrapping;
    strip(104, 262, 270, 262);
    strip(104, 262, 104, 298);
    strip(270, 298, 270, 262);
    strip(346, 54, 398, 54);
    strip(346, 54, 346, 2);
  });
  return out;
}

/** 방 전체. things는 시나리오가 바뀔 때 다시 만든다. */
export class Room {
  constructor() {
    this.group = new THREE.Group();
    this.M = makePalette();
    this.cover = new Cover();
    this.walls = {};
    const paint = { back: 3, door: 4, left: 5, right: 6 };
    for (const [wall, seed] of Object.entries(paint)) this.walls[wall] = [shellMesh(wall, wallMaterial({ map: plaster(seed, '#c9c6ba', '#7f9593') }))];
    this.walls.floor = [shellMesh('floor', wallMaterial({ map: plaster(9, '#b3b6b2', null, 22), rough: 0.8 }))];
    const doorKit = mount('door', [DOOR.x, DOOR.y, DOOR.z]);
    doorKit.add(markerSheet(this.M, DOOR));
    this.walls.door.push(doorKit);
    for (const g of furniture(this.M)) this.walls[g.userData.wall].push(g);
    for (const list of Object.values(this.walls)) this.group.add(...list);
    this.group.add(this.frame());
    this.things = {};
  }
  /** 방의 바깥 테두리. */
  frame() {
    const w = ROOM.w / 200, d = ROOM.d / 200, h = ROOM.h / 100, p = [];
    const c = [[-w, -d], [w, -d], [w, d], [-w, d]];
    for (let i = 0; i < 4; i++) {
      const [a, b] = [c[i], c[(i + 1) % 4]];
      p.push(a[0], 0, a[1], b[0], 0, b[1], a[0], h, a[1], b[0], h, b[1], a[0], 0, a[1], a[0], h, a[1]);
    }
    const l = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3)), lineMaterial(0x7fe9ff, 1.5));
    l.layers.set(1);
    return l;
  }
  load(anomalies) {
    for (const g of Object.values(this.things)) {
      this.group.remove(g);
      g.traverse((o) => {
        o.geometry?.dispose();
        if (o.material?.userData.own) o.material.dispose();
      });
    }
    for (const p of POINTS) this.group.add((this.things[p.id] = buildThing(this.M, p, anomalies[p.id])));
    this.cover.reset();
  }
  tick(t) {
    for (const g of Object.values(this.things)) g.userData.tick(t);
  }
  /** 카메라에서 등을 돌린 벽의 물건은 옅은 선만 남긴다. 0번 층은 보통 화면, 2번 층은 웹캠 화면에서만 보인다. */
  cull(camera) {
    const v = new THREE.Vector3();
    const side = {};
    for (const wall of ['back', 'door', 'left', 'right']) {
      const n = toDir(AXES[wall][2]);
      side[wall] = v.copy(camera.position).sub(this.walls[wall][0].position).dot(n) > -0.02;
    }
    const set = (g, on) => {
      if (g.userData.shown === on) return;
      g.userData.shown = on;
      g.traverse((o) => {
        if (o.isMesh) o.layers.set(on ? 0 : 2);
        else if (o.isLineSegments) o.material = on ? this.M.line : this.M.lineFar;
      });
    };
    for (const wall of Object.keys(side)) for (const g of this.walls[wall]) set(g, side[wall]);
    for (const g of Object.values(this.things)) set(g, side[g.userData.wall] ?? true);
    this.side = side;
  }
}
