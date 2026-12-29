// 랜턴을 든 점검자. 사람은 판정에 쓰이지 않으므로 반투명 홀로그램으로만 그린다.
import * as THREE from 'three';
import { U } from './materials.js';
import { lerp, clamp, DEG } from './logic.js';

const ghost = (color, gain) => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  uniforms: { uTime: U.uTime, uColor: { value: new THREE.Color(color) }, uGain: { value: gain } },
  vertexShader: `varying vec3 vN, vV, vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: `uniform vec3 uColor; uniform float uTime, uGain; varying vec3 vN, vV, vW;
    void main(){ float r = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.8); float l = 0.7 + 0.3 * sin(vW.y * 190.0 - uTime * 3.0);
      float near = smoothstep(0.4, 1.3, distance(cameraPosition, vW)); // 바로 앞에서는 시야를 가리지 않게 옅어진다
      gl_FragColor = vec4(uColor * (0.045 + 0.85 * r) * l * uGain * near, 1.0);
      #include <colorspace_fragment>
    }`,
});

const UP = new THREE.Vector3(0, 1, 0);
export class Person {
  constructor() {
    this.group = new THREE.Group();
    this.skin = ghost(0x5fd8ff, 0.62);
    this.gear = ghost(0xffb547, 0.7);
    const mesh = (g, m = this.skin) => {
      const o = new THREE.Mesh(g, m);
      o.layers.set(1);
      o.renderOrder = 4;
      this.group.add(o);
      return o;
    };
    // 길이 1인 뼈대. 두 점 사이에 맞춰 늘인다
    const limb = (r0, r1, m) => mesh(new THREE.CylinderGeometry(r1, r0, 1, 20, 6).translate(0, 0.5, 0), m);
    const ball = (r, m) => mesh(new THREE.SphereGeometry(r, 22, 16), m);
    this.head = ball(0.098);
    this.neck = limb(0.05, 0.048);
    this.torso = mesh(new THREE.LatheGeometry([[0, 0], [0.135, 0.01], [0.15, 0.08], [0.138, 0.2], [0.165, 0.38], [0.185, 0.47], [0.13, 0.54], [0.055, 0.56], [0, 0.56]].map(([r, y]) => new THREE.Vector2(r, y)), 32));
    this.vest = mesh(new THREE.CylinderGeometry(0.182, 0.152, 0.05, 32, 1, true), this.gear);
    this.helmet = mesh(new THREE.SphereGeometry(0.122, 30, 14, 0, 7, 0, Math.PI / 2), this.gear);
    this.brim = mesh(new THREE.CylinderGeometry(0.135, 0.142, 0.012, 32), this.gear);
    this.legs = [0, 1].map(() => ({ thigh: limb(0.082, 0.058), shin: limb(0.055, 0.04), knee: ball(0.06), boot: mesh(new THREE.CapsuleGeometry(0.046, 0.15, 6, 14).rotateX(Math.PI / 2), this.gear) }));
    this.arms = [0, 1].map(() => ({ upper: limb(0.052, 0.042), fore: limb(0.04, 0.031), elbow: ball(0.043), shoulder: ball(0.06), hand: ball(0.042) }));
    Object.assign(this, { yaw: null, phase: 0, gait: 0, pos: new THREE.Vector3(), last: null });
  }
  static set(limb, a, b) {
    const d = b.clone().sub(a);
    limb.position.copy(a);
    limb.scale.set(1, d.length(), 1);
    limb.quaternion.setFromUnitVectors(UP, d.normalize());
  }
  /** 두 마디 관절의 가운데 점. pole 쪽으로 굽힌다. */
  static bend(a, b, l1, l2, pole) {
    const d = b.clone().sub(a), len = Math.min(d.length(), (l1 + l2) * 0.999);
    d.normalize();
    const x = (l1 * l1 - l2 * l2 + len * len) / (2 * len), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
    const side = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
    return a.clone().addScaledVector(d, x).addScaledVector(side, h);
  }
  /** lantern: 랜턴의 3D 위치, grip: 손잡이 위치, yaw/pitch: 방 기준 각도 */
  update(dt, lantern, grip, yaw, pitch) {
    const y = this.yaw === null ? yaw : this.yaw;
    const diff = ((((yaw - y + 180) % 360) + 360) % 360) - 180;
    this.yaw = y + diff * (1 - Math.exp(-dt * 7));
    const a = this.yaw * DEG, fwd = new THREE.Vector3(Math.sin(a), 0, -Math.cos(a)), right = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const down = clamp(-pitch / 60, 0, 1);
    const base = new THREE.Vector3(lantern.x, 0, lantern.z).addScaledVector(fwd, -0.4).addScaledVector(right, -0.17);
    if (!this.last) this.last = this.pos.copy(base).clone();
    this.pos.lerp(base, 1 - Math.exp(-dt * 9));
    const moved = Math.hypot(this.pos.x - this.last.x, this.pos.z - this.last.z), turned = Math.abs(diff) * 0.004;
    this.last.copy(this.pos);
    const speed = dt > 0 ? (moved + turned * dt * 10) / dt : 0;
    this.gait += (clamp(speed / 0.7, 0, 1) - this.gait) * (1 - Math.exp(-dt * 8));
    this.phase += (moved * 5.2 + this.gait * dt * 2.4);

    const g = this.gait, hipY = 0.9 - 0.05 * down - 0.02 * g * Math.abs(Math.sin(this.phase));
    const at = (r, h, f) => this.pos.clone().addScaledVector(right, r).addScaledVector(fwd, f).setY(h);
    const lean = 0.05 + 0.2 * down;
    const hip = at(0, hipY, -0.02 - 0.1 * down), chest = at(0, hipY + 0.5, lean - 0.02), neck = at(0, hipY + 0.555, lean);
    this.torso.position.copy(hip).add(new THREE.Vector3(0, -0.03, 0));
    this.torso.quaternion.setFromUnitVectors(UP, chest.clone().sub(hip).normalize()).multiply(new THREE.Quaternion().setFromAxisAngle(UP, -a));
    this.torso.scale.set(1.14, 1, 0.74);
    this.vest.position.copy(hip).lerp(chest, 0.55);
    this.vest.quaternion.copy(this.torso.quaternion);
    this.vest.scale.copy(this.torso.scale).multiplyScalar(1.03);
    const head = at(0, hipY + 0.73 - 0.05 * down, lean + 0.03 + 0.07 * down);
    this.head.position.copy(head);
    this.head.scale.set(0.86, 1.14, 0.96);
    this.head.rotation.y = -a;
    const tip = new THREE.Quaternion().setFromAxisAngle(UP, -a).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.1 - 0.4 * down));
    this.helmet.position.copy(head).add(new THREE.Vector3(0, 0.03, 0));
    this.helmet.quaternion.copy(tip);
    this.brim.position.copy(this.helmet.position).addScaledVector(fwd, 0.014);
    this.brim.quaternion.copy(tip);
    Person.set(this.neck, neck, head);

    this.legs.forEach((leg, i) => {
      const s = i ? 1 : -1, ph = this.phase + (i ? Math.PI : 0), swing = Math.sin(ph) * 0.24 * g, lift = Math.max(0, Math.cos(ph)) * 0.11 * g;
      const h = at(s * 0.085, hipY, -0.02 - 0.1 * down), ankle = at(s * 0.1, 0.08 + lift, swing + (s * 0.05 * (1 - g)));
      const knee = Person.bend(h, ankle, 0.43, 0.42, fwd);
      Person.set(leg.thigh, h, knee);
      Person.set(leg.shin, knee, ankle);
      leg.knee.position.copy(knee);
      leg.boot.position.copy(ankle).addScaledVector(fwd, 0.055).setY(ankle.y - 0.03);
      leg.boot.rotation.set(0, -a, 0);
    });
    this.arms.forEach((arm, i) => {
      const s = i ? 1 : -1, sh = at(s * 0.205, hipY + 0.455, lean - 0.02);
      const hand = i ? grip.clone() : at(-0.27, lerp(hipY - 0.04, hipY + 0.12, g), 0.08 + Math.sin(this.phase) * 0.17 * g);
      const reach = hand.clone().sub(sh);
      if (reach.length() > 0.58) hand.copy(sh).addScaledVector(reach.normalize(), 0.58);
      const elbow = Person.bend(sh, hand, 0.3, 0.29, new THREE.Vector3(0, -1, 0).addScaledVector(right, s * 0.5).addScaledVector(fwd, -0.3));
      Person.set(arm.upper, sh, elbow);
      Person.set(arm.fore, elbow, hand);
      arm.elbow.position.copy(elbow);
      arm.shoulder.position.copy(sh);
      arm.hand.position.copy(hand);
    });
  }
}
