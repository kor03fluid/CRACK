// 랜턴. x 왼쪽(뒤에서 볼 때), y 위, z 빛이 나가는 쪽. 부품마다 따로 묶어 분해해서 볼 수 있다.
// 거치대와 배선은 아직 실물이 없어, 기획서의 구성을 바탕으로 그린 예시 모양이다.
import * as THREE from 'three';
import { PARTS } from './data.js';
import { Kit, solid, canvasTexture, FONT } from './materials.js';
import { lerp, ease, clamp } from './logic.js';

const LED_COLORS = [0x0a0f14, 0x2f7dff, 0xffa21f, 0xf4f8ff, 0xff2a1c];

const lathe = (pts, seg = 64) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
/** z축 둘레로 돌린 모양. */
const turned = (k, mat, pts, o = {}) => k.add(lathe(pts, o.seg), mat, [0, 0, 0], [90, 0, 0], { edge: 0, ...o });

function pcb(color, w, h, draw) {
  return solid(0xffffff, { rough: 0.45, metal: 0.1, map: canvasTexture(512, Math.round((512 * h) / w), (g, W, H) => {
    g.fillStyle = color;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,.16)';
    g.lineWidth = 3;
    for (let i = 0; i < 22; i++) {
      const y = 20 + ((i * 53) % (H - 40));
      g.beginPath();
      g.moveTo((i * 97) % W, y);
      g.lineTo(((i * 97) % W) + 60, y);
      g.lineTo(((i * 97) % W) + 60 + ((i % 3) - 1) * 26, y + 26);
      g.lineTo(((i * 97) % W) + 150, y + 26);
      g.stroke();
    }
    g.fillStyle = '#e8d08a';
    for (let x = 18; x < W; x += 40) for (const y of [16, H - 16]) {
      g.beginPath();
      g.arc(x, y, 8, 0, 7);
      g.fill();
    }
    g.fillStyle = '#f2f5f7';
    draw(g, W, H);
  }) });
}

export function buildLantern(M) {
  const P = {
    body: solid(0x23282e, { rough: 0.42, metal: 0.55 }), orange: solid(0xf07a1f, { rough: 0.62 }), mirror: solid(0xf3f5f7, { rough: 0.08, metal: 0.95, side: THREE.DoubleSide }),
    cell: solid(0x1f6f5b, { rough: 0.4, metal: 0.2 }), chip: solid(0x141619, { rough: 0.4 }), can: solid(0xc9ced2, { rough: 0.3, metal: 0.85 }),
    glow: new THREE.MeshBasicMaterial({ color: 0xfff0d2 }), lens: solid(0xffffff, { rough: 0.02, transparent: true, opacity: 0.16, depthWrite: false }),
    lamp: new THREE.MeshBasicMaterial({ color: 0x0a0f14 }), eye: solid(0x0b1220, { rough: 0.05, metal: 0.4 }),
    esp: pcb('#141a20', 5.2, 2.2, (g, W, H) => {
      g.font = '700 34px Arial';
      g.fillText('ESP32', 300, H - 50);
    }),
    mpu: pcb('#17439c', 2.2, 1.7, (g, W, H) => {
      g.font = '700 58px Arial';
      g.fillText('MPU6050', 110, H - 60);
    }),
    label: solid(0xffffff, { rough: 0.5, map: canvasTexture(512, 128, (g, w, h) => {
      g.fillStyle = '#101418';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#ffd9a0';
      g.font = `800 70px ${FONT}`;
      g.textBaseline = 'middle';
      g.textAlign = 'center';
      g.fillText('CRACKTERN', w / 2, h / 2 + 4);
    }) }),
  };
  const kits = Object.fromEntries(PARTS.map((p) => [p.key, new Kit()]));
  const { bezel, reflector, led, body, battery, cap, handle, motor, holder, webcam, esp32, gyro, lamp } = kits;

  turned(bezel, P.body, [[5.0, 5.9], [5.7, 6.1], [5.9, 6.6], [5.9, 8.4], [5.6, 9.0], [4.9, 9.0], [4.8, 8.4], [4.8, 6.2], [5.0, 5.9]]);
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2;
    bezel.box(P.body, 0.5, 0.42, 1.7, [Math.cos(a) * 5.95, Math.sin(a) * 5.95, 7.5], [0, 0, (a * 180) / Math.PI], { edge: 30 });
  }
  bezel.torus(M.rubber, 4.75, 0.28, [0, 0, 8.2], [0, 0, 0]).cyl(P.lens, 4.7, 0.3, [0, 0, 8.4], [90, 0, 0], { edge: 0, seg: 56 });

  turned(reflector, P.mirror, Array.from({ length: 22 }, (_, i) => {
    const r = 0.75 + (3.85 * i) / 21;
    return [r, 2.4 + (r * r) / 4.15];
  }), { seg: 72 });
  reflector.torus(P.can, 4.6, 0.16, [0, 0, 7.5], [0, 0, 0]);

  led.cyl(P.can, 1.9, 0.3, [0, 0, 1.9], [90, 0, 0], { seg: 6 }).box(P.chip, 1.1, 1.1, 0.2, [0, 0, 2.15]).add(new THREE.SphereGeometry(0.55, 24, 12, 0, 7, 0, Math.PI / 2), P.glow, [0, 0, 2.22], [90, 0, 0], { edge: 0 });
  led.tube(M.wireR, [[0.9, 0.7, 1.7], [1.2, 0.9, 0.6], [0.8, 0.8, -0.8]], 0.12, { seg: 6 }).tube(M.wireB, [[-0.9, -0.7, 1.7], [-1.2, -0.9, 0.6], [-0.8, -0.8, -0.8]], 0.12, { seg: 6 });

  const prof = [[3.1, -8], [4.3, -8], [4.5, -7.6], [4.5, -2.4]];
  for (let i = 0; i < 6; i++) prof.push([4.5, -2.2 + i * 1.0], [5.0, -2.1 + i * 1.0], [5.0, -1.55 + i * 1.0], [4.5, -1.45 + i * 1.0]);
  prof.push([4.6, 4.6], [5.1, 5.2], [5.1, 6.2], [4.6, 6.2], [4.6, 1.5], [3.1, 1.2], [3.1, -8]);
  turned(body, P.body, prof, { seg: 72 });
  body.add(new THREE.CylinderGeometry(4.56, 4.56, 2.2, 40, 1, true, -0.95, 1.9), P.label, [0, 0, -5.2], [90, 0, 90], { edge: 0 });

  battery.cyl(P.cell, 2.7, 8.2, [0, 0, -3.4], [90, 0, 0], { edge: 0, seg: 48 }).cyl(M.white, 2.74, 1.6, [0, 0, -1.2], [90, 0, 0], { edge: 0, seg: 48 }).cyl(P.can, 0.9, 0.5, [0, 0, 0.9], [90, 0, 0]).cyl(P.can, 2.5, 0.2, [0, 0, -7.6], [90, 0, 0]);
  battery.box(M.white, 0.3, 1, 0.05, [0, 2.74, -0.2], [90, 0, 0], { edge: 0 }).torus(M.rubber, 2.7, 0.12, [0, 0, 0.7], [0, 0, 0]);

  turned(cap, P.body, [[0, -10.4], [3.8, -10.4], [4.4, -9.8], [4.4, -8.1], [3.0, -8.05], [3.0, -7.2], [0, -7.2]]);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    cap.box(P.body, 0.4, 0.4, 1.4, [Math.cos(a) * 4.42, Math.sin(a) * 4.42, -9], [0, 0, (a * 180) / Math.PI], { edge: 30 });
  }
  cap.cyl(P.orange, 1.5, 0.5, [0, 0, -10.6], [90, 0, 0]);

  handle.tube(P.body, [[0, 4.6, 4.4], [0, 7.4, 4.5], [0, 9.1, 2.9], [0, 9.3, -1], [0, 9.1, -4.9], [0, 7.4, -6.5], [0, 4.4, -6.4]], 0.95, { steps: 90, seg: 18 });
  handle.cyl(M.rubber, 1.42, 6.4, [0, 9.3, -1], [90, 0, 0], { edge: 0, seg: 32 });
  for (let i = 0; i < 9; i++) handle.torus(M.rubber, 1.42, 0.14, [0, 9.3, -3.8 + i * 0.7], [0, 0, 0], { steps: 28, seg: 8 });
  for (const z of [4.4, -6.4]) handle.box(P.body, 2.6, 1, 2.2, [0, 4.9, z]).cyl(M.steel, 0.4, 3, [0, 5, z], [0, 0, 90], { seg: 6 });

  motor.cyl(P.can, 0.95, 0.62, [0, 9.3, -1], [90, 0, 0], { seg: 40 }).cyl(P.chip, 0.6, 0.66, [0, 9.3, -1], [90, 0, 0]);
  motor.tube(M.wireR, [[0.3, 8.5, -1], [0.5, 8.2, -2.2], [0.3, 8.3, -3.6]], 0.08, { seg: 6 }).tube(M.wireB, [[-0.3, 8.5, -1], [-0.5, 8.2, -2.2], [-0.3, 8.3, -3.6]], 0.08, { seg: 6 });

  // 거치대: 몸통을 감싸는 고리 두 개와 웹캠 받침. 출력 층이 보이게 얇은 테를 쌓는다.
  // 표식은 설비의 왼쪽에 붙으므로 웹캠을 랜턴의 오른쪽에 단다. 그래야 설비의 그림자가 표식 쪽으로 지지 않는다
  for (const z of [-1.7, 3.2]) {
    holder.torus(P.orange, 5.35, 0.42, [0, 0, z], [0, 0, 0], { steps: 72 });
    for (let i = -2; i <= 2; i++) holder.torus(P.orange, 5.72, 0.09, [0, 0, z + i * 0.17], [0, 0, 0], { seg: 6, steps: 72 });
    holder.box(P.orange, 1.6, 2.4, 1, [-5.9, -1.4, z]).cyl(M.steel, 0.3, 3.2, [-6.2, -1.4, z], [90, 0, 0], { seg: 6 });
  }
  holder.box(P.orange, 1, 4.2, 6, [-6.3, 0, 0.8]).box(P.orange, 6.4, 0.7, 4.4, [-9.2, -1.9, 1.8]).box(P.orange, 0.7, 2.6, 4.4, [-12.1, -0.8, 1.8]);
  for (let i = 0; i < 7; i++) holder.box(P.orange, 6.44, 0.07, 4.44, [-9.2, -2.18 + i * 0.1, 1.8], [0, 0, 0], { edge: 0 });
  // 왼쪽: 보드 받침
  holder.box(P.orange, 0.7, 5.2, 6.4, [5.9, 0.4, -0.6]).box(P.orange, 1.4, 0.5, 6.4, [6.5, -2, -0.6]);

  webcam.box(P.chip, 4.9, 3.1, 3, [-9.2, 0.1, 2.2]).box(P.body, 4.3, 2.5, 0.4, [-9.2, 0.1, 3.8]);
  webcam.cyl(P.can, 1.12, 0.7, [-9.2, 0.1, 4.2], [90, 0, 0], { seg: 40 }).cyl(P.eye, 0.86, 0.1, [-9.2, 0.1, 4.6], [90, 0, 0], { edge: 0, seg: 40 }).add(new THREE.SphereGeometry(0.62, 24, 12, 0, 7, 0, 1.2), P.eye, [-9.2, 0.1, 4.28], [90, 0, 0], { edge: 0 });
  webcam.cyl(P.lamp, 0.12, 0.1, [-10.8, 0.9, 4.05], [90, 0, 0], { edge: 0 }).tube(M.rubber, [[-9.2, 0, 0.7], [-9.2, -0.4, -2.4], [-8.6, -2.2, -6], [-6.5, -4.6, -9.5], [-3.2, -6.2, -13]], 0.24, { seg: 8 });

  // 보드는 왼쪽 받침에 붙고 부품 면이 바깥(+x)을 본다. USB 단자는 뒤쪽이다
  const side = { rot: [0, 90, 0] };
  esp32.add(new THREE.BoxGeometry(5.2, 2.2, 0.16), P.esp, [6.5, 1.6, -0.6], side.rot);
  esp32.box(P.can, 0.32, 1.6, 1.9, [6.75, 1.6, 0.7]).box(P.chip, 0.2, 0.7, 0.7, [6.68, 1.6, -1.6]).box(P.can, 0.36, 0.9, 0.8, [6.74, 1.6, -3.05]);
  for (const z of [-2.15, -2.45]) esp32.box(M.white, 0.2, 0.3, 0.22, [6.68, 2.35, z]);
  for (let i = 0; i < 11; i++) for (const y of [0.62, 2.58]) esp32.box(M.brass, 0.5, 0.1, 0.1, [6.3, y, -2.9 + i * 0.46], [0, 0, 0], { edge: 0 });
  esp32.tube(M.rubber, [[6.8, 1.6, -3.4], [6.9, 1.3, -5], [6.2, -1.6, -7.6], [4.2, -4.8, -10.4], [1.2, -6.2, -13]], 0.24, { seg: 8 });

  gyro.add(new THREE.BoxGeometry(2.2, 1.7, 0.14), P.mpu, [6.5, -0.8, -1.6], side.rot).box(P.chip, 0.18, 0.55, 0.55, [6.66, -0.7, -1.7]);
  for (let i = 0; i < 8; i++) gyro.box(M.brass, 0.4, 0.1, 0.1, [6.4, -1.5, -2.5 + i * 0.25], [0, 0, 0], { edge: 0 });
  [M.wireR, M.rubber, M.wireY, M.wireG].forEach((m, i) => gyro.tube(m, [[6.7, -0.2, -2.4 + i * 0.3], [7.4, 0.3, -2.6 + i * 0.3], [6.9, 0.55, -2.8 + i * 0.46]], 0.07, { seg: 6 }));

  lamp.cyl(P.body, 0.62, 0.7, [0, 9.0, 4.2], [55, 0, 0]).add(new THREE.SphereGeometry(0.46, 24, 14), P.lamp, [0, 9.25, 4.5], [0, 0, 0], { edge: 0 });

  const root = new THREE.Group(), parts = {};
  for (const p of PARTS) {
    const g = new THREE.Group();
    g.add(kits[p.key].build(M.lineSoft));
    g.userData.part = p.key;
    root.add(g);
    parts[p.key] = { group: g, center: new THREE.Vector3(...p.mid).multiplyScalar(0.01), out: new THREE.Vector3(...p.at).multiplyScalar(0.01) };
  }
  return {
    root, parts, materials: P,
    /** k: 0 조립, 1 분해. 바깥 부품부터 차례로 나온다. */
    explode(k) {
      PARTS.forEach((p, i) => {
        const part = parts[p.key], d = (i % 5) * 0.05;
        part.group.position.copy(part.out).multiplyScalar(ease(clamp((k - d) / (1 - 0.2), 0, 1)));
      });
    },
    setLed(n, t = 0) {
      const on = n !== 4 || (t * 1000) % 600 < 300;
      P.lamp.color.setHex(on ? LED_COLORS[n] : LED_COLORS[0]);
    },
    setGlow(k) {
      P.glow.color.setRGB(lerp(0.08, 2.6, k), lerp(0.08, 2.3, k), lerp(0.07, 1.8, k));
    },
  };
}
export const LED_NAMES = ['꺼짐', '파랑', '노랑', '흰색', '빨강 깜빡임'];
export const LED_CSS = ['#33404a', '#4d92ff', '#ffb547', '#f4f8ff', '#ff5a4a'];
