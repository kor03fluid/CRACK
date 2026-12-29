// 빛기둥, 먼지, 지점 고리, 방향 화살표, 바깥 HUD 고리.
import * as THREE from 'three';
import { U } from './materials.js';
import { ROOM, POINTS, AXES } from './data.js';
import { areaCenter, DEG, random } from './logic.js';
import { toWorld, toDir } from './room.js';

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
const holoLayer = (o, order = 5) => {
  o.traverse((c) => c.layers.set(1));
  o.renderOrder = order;
  return o;
};

/** 공기 중에 보이는 빛기둥. 방 밖으로는 나가지 않는다. */
export function makeBeam() {
  const g = new THREE.Group();
  for (const [deg, gain] of [[23, 0.34], [12, 0.42]]) {
    const len = 5, r = Math.tan(deg * DEG) * len;
    const geo = new THREE.CylinderGeometry(r, 0.03, len, 72, 24, true).translate(0, len / 2, 0).rotateX(Math.PI / 2);
    const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      ...additive, side: THREE.DoubleSide,
      uniforms: { uTime: U.uTime, uOn: U.uBeamOn, uGain: { value: gain }, uFade: { value: 1 }, uHalf: { value: new THREE.Vector3(ROOM.w / 200, ROOM.h / 100, ROOM.d / 200) } },
      vertexShader: `varying vec3 vW, vN; varying float vD; void main(){ vD = position.z; vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform float uTime, uOn, uGain, uFade; uniform vec3 uHalf; varying vec3 vW, vN; varying float vD;
        float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719))) * 43758.5453); }
        float n(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
        void main(){
          if (abs(vW.x) > uHalf.x || abs(vW.z) > uHalf.z || vW.y < 0.0 || vW.y > uHalf.y) discard;
          float face = abs(dot(normalize(vN), normalize(cameraPosition - vW)));
          float smoke = 0.55 + 0.75 * n(vW * 3.2 + vec3(uTime * 0.12, -uTime * 0.07, uTime * 0.05)) * n(vW * 8.0 - uTime * 0.1);
          vec3 gap = uHalf - abs(vW - vec3(0.0, uHalf.y * 0.5, 0.0)) - vec3(0.0, uHalf.y * 0.5, 0.0);
          float wall = smoothstep(0.0, 0.7, min(gap.x, min(gap.y, gap.z))); // 벽에 닿기 전에 사라져 자른 자국이 안 보인다
          float a = wall * pow(face, 1.7) * exp(-vD * 0.95) * smoothstep(0.0, 0.12, vD) * smoke * uGain * uFade * uOn;
          gl_FragColor = vec4(vec3(1.0, 0.86, 0.62) * a, 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    m.frustumCulled = false;
    g.add(m);
  }
  return holoLayer(g, 6);
}

/** 떠다니는 먼지. 빛 안에 든 것만 반짝인다. */
export function makeDust(count = 1600) {
  const rng = random(3), p = [], s = [];
  for (let i = 0; i < count; i++) {
    p.push((rng() - 0.5) * ROOM.w / 100, rng() * ROOM.h / 100, (rng() - 0.5) * ROOM.d / 100);
    s.push(rng());
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('seed', new THREE.Float32BufferAttribute(s, 1));
  const m = new THREE.Points(geo, new THREE.ShaderMaterial({
    ...additive,
    uniforms: { uTime: U.uTime, uPos: U.uBeamPos, uDir: U.uBeamDir, uOn: U.uBeamOn, uSize: { value: 5 } },
    vertexShader: `attribute float seed; uniform float uTime, uSize, uOn; uniform vec3 uPos, uDir; varying float vA;
      void main(){ vec3 p = position + 0.09 * vec3(sin(uTime * 0.31 + seed * 40.0), sin(uTime * 0.23 + seed * 70.0), cos(uTime * 0.27 + seed * 55.0));
        vec3 d = p - uPos; float r = length(d); float ang = degrees(acos(clamp(dot(d / r, uDir), -1.0, 1.0)));
        vA = exp(-pow(ang / 13.0, 2.0)) / (1.0 + r * r * 0.9) * uOn * (0.35 + 0.65 * seed);
        vec4 v = viewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * v; gl_PointSize = clamp(uSize * (0.4 + seed) / -v.z, 1.0, 7.0); }`,
    fragmentShader: `varying float vA; void main(){ float r = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(1.0, 0.9, 0.72) * vA * smoothstep(0.5, 0.1, r) * 0.75, 1.0);
      #include <colorspace_fragment>
    }`,
  }));
  m.frustumCulled = false;
  return holoLayer(m, 6);
}

const RING_FRAG = `uniform float uTime, uProgress, uDash, uOn, uHot, uPulse; uniform vec3 uColor; varying vec2 vP; varying float vZ;
  void main(){
    float r = length(vP), a = atan(vP.x, vP.y) / 6.28318530718 + 0.5, px = fwidth(r) * 1.3;
    a = fract(a + 0.5);
    float line = smoothstep(px, 0.0, abs(r - 0.74) - 0.006);
    float dash = mix(1.0, step(0.42, fract(a * 26.0 - uTime * 0.35)), uDash);
    float v = line * dash * 0.75;
    float arc = smoothstep(px, 0.0, abs(r - 0.66) - 0.014) * step(a, uProgress);
    float rail = smoothstep(px, 0.0, abs(r - 0.66) - 0.014) * 0.13;
    float tick = smoothstep(px, 0.0, abs(r - 0.84) - 0.03) * step(0.965, fract(a * 36.0 + 0.5)) * 0.5;
    float big = smoothstep(px, 0.0, abs(r - 0.92) - 0.012) * step(0.34, abs(fract(a * 4.0 + uTime * 0.05) - 0.5)) * uHot;
    float wave = uPulse * smoothstep(0.05, 0.0, abs(r - 0.3 - 0.66 * fract(uTime * 0.7))) * (1.0 - fract(uTime * 0.7));
    vec3 c = uColor * (v + tick + big + wave + rail) + mix(uColor, vec3(1.0, 0.95, 0.85), 0.35) * arc * 0.95;
    float fill = 0.03 * smoothstep(0.66, 0.2, r);
    gl_FragColor = vec4((c + uColor * fill) * uOn * smoothstep(0.35, 1.3, vZ), 1.0); // 눈앞의 고리는 옅게
    #include <colorspace_fragment>
  }`;

/** 지점마다 점검할 곳을 두르는 고리. 비춘 시간이 차오른다. */
export class Rings {
  constructor() {
    this.group = new THREE.Group();
    this.items = {};
    for (const p of POINTS) {
      const [r, u, n] = AXES[p.wall], size = (Math.max(p.area[2], p.area[3]) / 100) * 1.02;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
        ...additive, side: THREE.DoubleSide, depthTest: false,
        uniforms: { uTime: U.uTime, uProgress: { value: 0 }, uDash: { value: 1 }, uOn: { value: 1 }, uHot: { value: 0 }, uPulse: { value: 0 }, uColor: { value: new THREE.Color() } },
        vertexShader: 'varying vec2 vP; varying float vZ; void main(){ vP = position.xy; vec4 v = modelViewMatrix * vec4(position, 1.0); vZ = -v.z; gl_Position = projectionMatrix * v; }',
        fragmentShader: RING_FRAG,
      }));
      m.scale.setScalar(size);
      m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(toDir(r), toDir(u), toDir(n)));
      const c = areaCenter(p), out = p.wall === 'floor' ? 3 : p.crack ? 3 : 14;
      toWorld([c[0] + n[0] * out, c[1] + n[1] * out, c[2] + n[2] * out], m.position);
      this.group.add(m);
      this.items[p.id] = m;
    }
    holoLayer(this.group, 8);
    for (const m of Object.values(this.items)) m.renderOrder = 8;
  }
  set(id, { color, progress, dash = 0, hot = 0, pulse = 0, on = 1 }) {
    const u = this.items[id].material.uniforms;
    u.uColor.value.set(color);
    u.uProgress.value += (progress - u.uProgress.value) * 0.25;
    u.uDash.value = dash;
    u.uHot.value = hot;
    u.uPulse.value = pulse;
    u.uOn.value += (on - u.uOn.value) * 0.12;
  }
}

/** 발밑의 방향 화살표: 지금 향한 쪽에서 빠진 곳까지. */
export class Compass {
  constructor() {
    this.mesh = new THREE.Mesh(new THREE.CircleGeometry(0.86, 96), new THREE.ShaderMaterial({
      ...additive, depthTest: false,
      uniforms: { uTime: U.uTime, uRel: { value: 0 }, uOn: { value: 0 }, uOk: { value: 0 } },
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float uTime, uRel, uOn, uOk; varying vec2 vP;
        void main(){
          float r = length(vP), a = atan(vP.x, vP.y), px = fwidth(r) * 1.2;
          float s = sign(uRel), w = abs(uRel), k = a * s; if (k < -0.35) k += 6.28318530718;
          vec3 amber = mix(vec3(1.0, 0.64, 0.2), vec3(1.0, 0.93, 0.78), uOk);
          float ring = smoothstep(px, 0.0, abs(r - 0.8) - 0.003) * 0.4 + smoothstep(px, 0.0, abs(r - 0.52) - 0.003) * 0.25;
          float tick = step(0.95, fract(a / 6.2831853 * 24.0)) * smoothstep(px, 0.0, abs(r - 0.77) - 0.02) * 0.4;
          float band = step(0.0, k) * step(k, w) * smoothstep(px, 0.0, abs(r - 0.66) - 0.085);
          float chev = step(0.5, fract(k * 3.4 - abs(r - 0.66) * 3.6 - uTime * 1.5));
          float va = smoothstep(0.06, 0.0, abs(k - w)) * smoothstep(px, 0.0, abs(r - 0.66) - 0.13);
          float ahead = smoothstep(0.02, 0.0, abs(a)) * smoothstep(px, 0.0, abs(r - 0.66) - 0.13) * 0.8;
          vec3 c = vec3(0.37, 0.89, 1.0) * (ring + tick + ahead) + amber * (band * (0.14 + 0.62 * chev) + va * 1.2);
          gl_FragColor = vec4(c * uOn, 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.layers.set(1);
    this.mesh.renderOrder = 7;
  }
  /** yaw: 몸이 향한 각도, rel: 돌려야 할 각도(오른쪽 +) */
  update(pos, yaw, rel, on, ok) {
    this.mesh.position.set(pos.x, 0.02, pos.z);
    this.mesh.rotation.set(-Math.PI / 2, 0, -yaw * DEG);
    const u = this.mesh.material.uniforms;
    u.uRel.value = rel * DEG;
    u.uOn.value += ((on ? 1 : 0) - u.uOn.value) * 0.1;
    u.uOk.value += ((ok ? 1 : 0) - u.uOk.value) * 0.15;
    this.mesh.visible = u.uOn.value > 0.01;
  }
}

/** 방 바깥의 HUD 고리와 바닥 격자. */
export function makeHud(radius = 3.5) {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.CircleGeometry(radius * 1.9, 128), new THREE.ShaderMaterial({
    ...additive, uniforms: { uTime: U.uTime, uR: { value: radius } },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float uTime, uR; varying vec2 vP;
      float ring(float r, float c, float w, float px){ return smoothstep(px, 0.0, abs(r - c) - w); }
      void main(){
        float r = length(vP) / uR, a = atan(vP.y, vP.x) / 6.28318530718 + 0.5, px = fwidth(r) * 1.4;
        float v = ring(r, 0.80, 0.0012, px) * 0.35;
        v += ring(r, 0.90, 0.010, px) * step(0.8, fract(a * 180.0)) * 0.32;
        v += ring(r, 0.90, 0.020, px) * step(0.95, fract(a * 36.0)) * 0.7;
        v += ring(r, 0.98, 0.004, px) * step(0.28, fract(a * 6.0 + uTime * 0.012)) * 0.55;
        v += ring(r, 1.05, 0.012, px) * step(0.72, fract(a * 3.0 - uTime * 0.02)) * 0.5;
        v += ring(r, 1.18, 0.0015, px) * 0.22;
        vec2 q = abs(fract(vP / 0.5 - 0.5) - 0.5) * 0.5, w = fwidth(vP);
        float grid = max(smoothstep(w.x * 1.3, 0.0, q.x), smoothstep(w.y * 1.3, 0.0, q.y)) * 0.11 * smoothstep(1.85, 0.5, r);
        float sweep = pow(fract(a - uTime * 0.03), 14.0) * smoothstep(1.2, 0.75, r) * step(0.8, r) * 0.22;
        gl_FragColor = vec4(vec3(0.25, 0.78, 0.96) * (v + grid + sweep), 1.0);
        #include <colorspace_fragment>
      }`,
  }));
  m.rotation.x = -Math.PI / 2;
  g.add(m);
  return holoLayer(g, 1);
}
