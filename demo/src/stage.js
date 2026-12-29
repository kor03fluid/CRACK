// 화면: 방과 랜턴 두 장면, 카메라 움직임, 웹캠 화면(작은 창), 빛 번짐.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { POINTS, AXES, CFG, PARTS } from './data.js';
import { U, canvasTexture } from './materials.js';
import { Room, toWorld, toDir } from './room.js';
import { buildLantern } from './lantern.js';
import { Person } from './person.js';
import { makeBeam, makeDust, Rings, Compass, makeHud } from './effects.js';
import { BEAM, basis, lens as lensOf, areaCenter, clamp, wrap, DEG } from './logic.js';

const LANTERN_SCALE = 1.3;
const WEBCAM_AT = new THREE.Vector3(-0.092, 0.001, 0.05); // 랜턴 안에서 웹캠 렌즈의 자리
const GRIP_AT = new THREE.Vector3(0, 0.093, -0.01);
const UP = new THREE.Vector3(0, 1, 0);
const CENTER = new THREE.Vector3(0, 0.82, 0);
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));

const EYE_FOV = 62; // 랜턴 시점의 세로 화각
const SPOT = 8.4, SPOT_WEBCAM = BEAM * Math.PI; // 큰 화면과 웹캠 화면에서 랜턴 빛의 세기
const WARM = 0xffebd0, WARM_WEBCAM = 0xfff6ea; // 웹캠은 흰색을 맞춰 찍으므로 덜 노랗다

// 빛이 멀어지며 약해지는 정도를 판정에 쓰는 식(logic.js의 beam)과 같게 한다. 가까이 가도 끝없이 밝아지지 않는다
THREE.ShaderChunk.lights_pars_begin = THREE.ShaderChunk.lights_pars_begin.replace('1.0 / max( pow( lightDistance, decayExponent ), 0.01 )', '1.0 / ( 1.0 + lightDistance * lightDistance / 1.21 )');
// 웹캠 화면의 밝기도 판정에 쓰는 식과 같다: 0~1로 적은 화소값은 받은 빛의 0.8제곱이다
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', `vec3 CustomToneMapping( vec3 color ) {
  vec3 v = pow( clamp( color * toneMappingExposure, 0.0, 1.0 ), vec3( 0.8 ) );
  return mix( pow( v * 0.9478672986 + 0.0521327014, vec3( 2.4 ) ), v * 0.0773993808, vec3( lessThanEqual( v, vec3( 0.04045 ) ) ) );
}`);

/** 손전등의 빛 모양: 가운데가 밝고, 그 바깥으로 옅은 빛이 넓게 퍼진다. 세기는 판정에 쓰는 식과 같다. */
const SPOT_DEG = 58;
function cookie(n = 384) {
  const data = new Uint16Array(n * n * 4), T = Math.tan(SPOT_DEG * DEG), half = THREE.DataUtils.toHalfFloat; // 옅은 빛에 계단이 지지 않게 실수로 담는다
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const r = Math.hypot(x - n / 2 + 0.5, y - n / 2 + 0.5) / (n / 2), ang = Math.atan(r * T) / DEG, warm = Math.min(1, ang / 40);
      const v = Math.exp(-((ang / 17) ** 2)) + 0.045 + 0.02 * Math.exp(-(((ang - 27) / 1.8) ** 2)) - 0.02 * Math.exp(-(((ang - 12) / 1.5) ** 2));
      const edge = clamp((0.98 - r) / 0.4, 0, 1), k = v * edge * edge * (3 - 2 * edge); // 가장자리는 서서히 어두워진다
      data.set([half(k), half(k * (0.985 - 0.05 * warm)), half(k * (0.96 - 0.14 * warm)), half(1)], (y * n + x) * 4);
    }
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.12;
    // 그림자는 한 장면에 한 번만 그려 큰 화면과 웹캠 화면이 같이 쓴다. 등 돌린 벽의 물건도 그림자는 남긴다
    r.shadowMap.autoUpdate = false;
    const drawShadows = r.shadowMap.render;
    r.shadowMap.render = (lights, scene, cam) => {
      const mask = cam.layers.mask;
      cam.layers.enable(2);
      drawShadows.call(r.shadowMap, lights, scene, cam);
      cam.layers.mask = mask;
    };

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x03060c);
    this.room = new Room();
    this.scene.add(this.room.group);
    this.hemi = new THREE.HemisphereLight(0x9fc4e6, 0x20303a, 0.045);
    this.scene.add(this.hemi);
    this.work = new THREE.DirectionalLight(0xfff4e2, 0);
    this.work.position.set(1.4, 4, 1.8);
    this.scene.add(this.work);
    this.spot = new THREE.SpotLight(WARM, SPOT, 9, SPOT_DEG * DEG, 0.12, 1.25);
    this.spot.castShadow = true;
    this.spot.shadow.mapSize.set(2048, 2048);
    this.spot.shadow.camera.near = 0.08;
    this.spot.shadow.bias = -0.0006;
    this.spot.shadow.normalBias = 0.012;
    this.spot.shadow.radius = 3;
    this.spot.map = cookie();
    this.scene.add(this.spot, this.spot.target);
    this.lantern = buildLantern(this.room.M);
    this.lantern.root.scale.setScalar(LANTERN_SCALE);
    this.lantern.root.traverse((o) => {
      if (o.isMesh) {
        o.layers.set(3);
        o.castShadow = o.receiveShadow = false;
      }
    });
    this.scene.add(this.lantern.root);
    this.flare = new THREE.Sprite(new THREE.SpriteMaterial({
      map: canvasTexture(256, 256, (g) => {
        const k = g.createRadialGradient(128, 128, 0, 128, 128, 128);
        [[0, 'rgba(255,250,236,1)'], [0.08, 'rgba(255,240,210,.8)'], [0.25, 'rgba(255,205,130,.2)'], [1, 'rgba(255,180,90,0)']].forEach(([a, c]) => k.addColorStop(a, c));
        g.fillStyle = k;
        g.fillRect(0, 0, 256, 256);
      }), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    }));
    this.flare.layers.set(1);
    this.flare.renderOrder = 9;
    this.beam = makeBeam();
    this.dust = makeDust();
    this.rings = new Rings();
    this.compass = new Compass();
    this.person = new Person();
    this.hud = makeHud();
    this.hud.position.y = -0.03;
    this.scene.add(this.flare, this.beam, this.dust, this.rings.group, this.compass.mesh, this.person.group, this.hud);

    // 랜턴만 크게 보는 장면
    this.lab = new THREE.Scene();
    this.lab.background = new THREE.Color(0x040912);
    const env = new THREE.PMREMGenerator(r), soft = new RoomEnvironment();
    this.lab.environment = env.fromScene(soft, 0.04).texture; // 금속에 비칠 주변
    soft.dispose();
    env.dispose();
    this.big = buildLantern(this.room.M);
    this.big.root.scale.setScalar(10);
    this.labHemi = new THREE.HemisphereLight(0xbfe4ff, 0x0b1a26, 0.85);
    this.lab.add(this.big.root, this.labHemi);
    for (const [c, i, p] of [[0xffffff, 2.3, [3, 5, 4]], [0x5fd4ff, 1.7, [-5, 1.5, -3]], [0xffb060, 0.9, [2, -3, 3]]]) {
      const l = new THREE.DirectionalLight(c, i);
      l.position.set(...p);
      this.lab.add(l);
    }
    this.labHud = makeHud(2.3);
    this.labHud.position.y = -1.35;
    this.lab.add(this.labHud);

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.05, 60);
    [1, 3].forEach((l) => this.camera.layers.enable(l));
    const v = 2 * Math.atan(Math.tan((CFG.hfov / 2) * DEG) * (CFG.height / CFG.width)) / DEG;
    this.webcam = new THREE.PerspectiveCamera(v, CFG.width / CFG.height, 0.03, 20);
    this.webcam.layers.enable(2);
    this.orbit = { az: 28, el: 30, dist: 7.4, target: CENTER.clone() };
    this.want = { az: 28, el: 34, dist: 6.4, target: CENTER.clone(), rate: 1 };
    this.labOrbit = { az: 145, el: 16, dist: 5 };
    this.view = 'auto'; // auto, free, eye
    this.explode = 0;
    this.explodeWant = 0;
    this.pad = { left: 0, right: 0 };
    this.shot = null;
    this.mode = 'room';
    this.lights = 0;
    this.lightsWant = 0;
    this.level = 0;
    this.slow = 0;
    this.settle = 3;
    this.scan = -1; // 방을 훑어 올라가는 띠의 높이(m)

    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(r, target);
    this.pass = new RenderPass(this.scene, this.camera);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.3, 0.6, 0.95);
    this.composer.addPass(this.pass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.resize();
  }

  resize() {
    const w = innerWidth, h = innerHeight, [cap, shadow] = [[2, 2048], [1.25, 1536], [1, 1024], [0.75, 512]][this.level];
    this.w = w;
    this.h = h;
    this.ratio = Math.min(devicePixelRatio || 1, cap);
    if (this.spot.shadow.mapSize.x !== shadow) {
      this.spot.shadow.mapSize.setScalar(shadow);
      this.spot.shadow.map?.dispose();
      this.spot.shadow.map = null;
    }
    document.body.classList.toggle('lite', this.level > 1); // 패널 뒤 흐림도 끈다
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.ratio);
    this.composer.setSize(w, h);
    this.bloom.enabled = this.level < 3;
  }
  /** 느린 컴퓨터에서는 해상도를 낮춰 움직임을 지킨다. */
  watch(dt) {
    // 화면을 바꾼 직후에는 셰이더를 준비하느라 한두 번 멈칫하므로 세지 않는다
    if (this.locked || document.hidden || (this.settle -= dt) > 0) return;
    this.slow = Math.max(0, this.slow + (dt > 1 / 26 ? Math.min(dt, 0.4) : -dt * 0.6));
    if (this.slow > 1.6 && this.level < 3) {
      this.level++;
      this.slow = 0;
      this.resize();
    }
  }

  // ---------------------------------------------------------------- 랜턴과 빛

  /** pose: 방 좌표의 웹캠 자세. shake: 진동 세기 0~1 */
  place(pose, dt, { power = 1, shake = 0, time = 0 } = {}) {
    if (this.scan >= 0) this.scan = this.scan > 2.7 ? -1 : this.scan + dt * 1.6;
    const b = basis(pose.yaw, pose.pitch);
    const right = toDir(b.right), up = toDir(b.down).negate(), look = toDir(b.fwd), eye = toWorld(pose.pos);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right.clone().negate(), up, look)).multiply(new THREE.Quaternion().setFromAxisAngle(UP, -lensOf(pose).toe));
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const root = this.lantern.root;
    root.quaternion.copy(q);
    root.position.copy(eye).sub(WEBCAM_AT.clone().multiplyScalar(LANTERN_SCALE).applyQuaternion(q));
    if (shake) root.position.addScaledVector(right, Math.sin(time * 190) * 0.0035 * shake).addScaledVector(up, Math.cos(time * 230) * 0.003 * shake);
    const lens = new THREE.Vector3(0, 0, 0.09 * LANTERN_SCALE).applyQuaternion(q).add(root.position);
    this.spot.position.copy(lens);
    this.spot.target.position.copy(lens).add(fwd);
    this.power = power;
    U.uBeamPos.value.copy(lens);
    U.uBeamDir.value.copy(fwd);
    U.uBeamOn.value = power;
    this.beam.position.copy(lens);
    this.beam.quaternion.copy(q);
    this.flare.position.copy(lens).addScaledVector(fwd, 0.015);
    const see = Math.max(0, this.camera.position.clone().sub(lens).normalize().dot(fwd));
    this.flare.scale.setScalar(0.24 + 0.75 * see ** 3);
    this.flare.material.opacity = power * (0.2 + 0.8 * see);
    this.webcam.position.copy(eye);
    this.webcam.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, look.clone().negate()));
    this.lantern.setGlow(power);
    this.person.update(dt, root.position, GRIP_AT.clone().multiplyScalar(LANTERN_SCALE).applyQuaternion(q).add(root.position), pose.yaw, pose.pitch);
    this.lanternPos = root.position;
    this.fwd = fwd;
    this.poseYaw = pose.yaw;
    this.posePitch = pose.pitch;
  }

  // ---------------------------------------------------------------- 카메라

  /** 잠깐 가까이 보여 줄 곳. */
  focus(p, seconds = 3.2) {
    const n = AXES[p.wall][2], floor = p.wall === 'floor';
    // 바닥은 탱크와 사람이 가리지 않는 문 쪽에서 내려다본다
    const az = floor ? -30 : Math.atan2(toDir(n).x, toDir(n).z) / DEG + (p.id === 8 ? -40 : 38);
    this.shot = { id: p.id, until: seconds, az, el: floor ? 46 : 17, dist: p.crack ? 1.55 : 2.3, target: toWorld(areaCenter(p)) };
  }
  direct(dt, sim) {
    const w = this.want, phase = sim.guide.phase, here = this.person.pos;
    // 등 뒤에서 랜턴을 든 오른쪽으로 비껴 서면 사람, 빛기둥, 지점이 겹치지 않는다
    const behind = 34 - this.poseYaw, down = clamp(-this.posePitch / 50, 0, 1);
    w.rate = 0.75;
    if (this.shot) {
      this.shot.until -= dt;
      Object.assign(w, { az: this.shot.az, el: this.shot.el, dist: this.shot.dist, rate: 2.1 });
      w.target.copy(this.shot.target);
      if (this.shot.until <= 0 || sim.pose.to !== this.shot.id) this.shot = null; // 사람이 떠나면 빛도 없으니 같이 떠난다
    } else if (this.tour || phase === 'READY') {
      Object.assign(w, { az: w.az + dt * 5, el: 31, dist: this.tour ? 7.4 : 6.5 });
      w.target.copy(CENTER);
    } else if (phase === 'INSPECT') {
      Object.assign(w, { az: behind, el: 29 + 16 * down, dist: 5.1 });
      w.target.copy(CENTER).lerp(here, 0.5).setY(0.9 - 0.25 * down);
    } else if (phase === 'RELIGHT') {
      const turn = sim.guide.aiming || sim.pose.to === 0; // 도는 동안에는 발밑 화살표가 보이게 위에서 본다
      Object.assign(w, { az: turn ? -this.poseYaw : behind, el: turn ? 50 : 33, dist: turn ? 5.4 : 4.9 });
      w.target.copy(CENTER).lerp(here, 0.6).setY(turn ? 0.55 : 0.8);
    } else {
      Object.assign(w, { az: w.az + dt * 7, el: 34, dist: 6.7 });
      w.target.copy(CENTER);
    }
  }
  /** 랜턴 시점에서 남은 화면의 [가로, 세로] 끝이 가운데에서 벌어진 정도(탄젠트). */
  get span() {
    const v = Math.tan((EYE_FOV / 2) * DEG);
    return [(v * (this.w - this.pad.left - this.pad.right)) / this.h, v];
  }
  drag(dx, dy) {
    const o = this.mode === 'lab' ? this.labOrbit : this.orbit;
    if (this.mode === 'room') this.view = 'free';
    o.az -= dx * 0.28;
    o.el = clamp(o.el + dy * 0.22, this.mode === 'lab' ? -70 : 4, 86);
  }
  zoom(k) {
    const o = this.mode === 'lab' ? this.labOrbit : this.orbit;
    if (this.mode === 'room') this.view = 'free';
    o.dist = clamp(o.dist * k, this.mode === 'lab' ? 2.2 : 1, this.mode === 'lab' ? 11 : 12);
  }
  moveCamera(dt, sim, eye) {
    const cam = this.camera, free = Math.max(0.35, (this.w - this.pad.left - this.pad.right) / this.w);
    cam.aspect = this.w / this.h;
    cam.setViewOffset(this.w, this.h, (this.pad.right - this.pad.left) / 2, 0, this.w, this.h); // 패널 사이의 가운데에 오게 한다
    const wide = clamp(1.38 / (cam.aspect * free), 1, 2.2); // 좁은 화면에서는 뒤로 물러난다
    if (this.mode === 'room' && this.view === 'eye' && eye) {
      cam.fov = damp(cam.fov, EYE_FOV, 6, dt);
      cam.position.lerp(eye.pos, 1 - Math.exp(-dt * 14));
      cam.quaternion.slerp(eye.quat, 1 - Math.exp(-dt * 14));
      cam.updateProjectionMatrix();
      return;
    }
    cam.fov = damp(cam.fov, 36, 4, dt);
    let o = this.orbit, target = o.target;
    if (this.mode === 'lab') {
      o = this.labOrbit;
      target = new THREE.Vector3(0, 0.25 * this.explode, -0.5 * this.explode); // 펼친 부품들의 가운데
      if (!this.held) o.az += dt * 4 * (this.spin ?? 1);
    } else if (this.view === 'auto') {
      this.direct(dt, sim);
      const w = this.want, k = w.rate;
      o.az += wrap(w.az - o.az) * (1 - Math.exp(-k * dt * 1.25));
      o.el = damp(o.el, w.el, k * 1.3, dt);
      o.dist = damp(o.dist, w.dist, k * 1.3, dt);
      o.target.lerp(w.target, 1 - Math.exp(-dt * k * 1.7));
    }
    const a = o.az * DEG, e = o.el * DEG, d = o.dist * (this.shot && this.view === 'auto' ? 1 : wide) * (this.mode === 'lab' ? 1 + 0.78 * this.explode : 1);
    this.perUnit = this.h / (2 * d * Math.tan(18 * DEG)); // 가운데에서 길이 1이 차지하는 픽셀
    const y = target.y + Math.sin(e) * d;
    cam.position.set(target.x + Math.sin(a) * Math.cos(e) * d, this.mode === 'lab' ? y : Math.max(0.12, y), target.z + Math.cos(a) * Math.cos(e) * d);
    cam.up.set(0, 1, 0);
    cam.lookAt(target);
    cam.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- 그리기

  /** 웹캠이 보는 장면만 그린다. 홀로그램은 빠지고 실제 빛만 남는다. gain: 작은 창에서도 보이게 밝히는 정도 */
  drawWebcam(x, y, w, h, gain = 1.35) {
    const r = this.renderer, holo = U.uHolo.value, exposure = r.toneMappingExposure;
    U.uHolo.value = 0;
    const hemi = this.hemi.intensity;
    this.hemi.intensity = 0.03 + hemi * 0.4;
    this.spot.intensity = SPOT_WEBCAM * this.power;
    this.spot.color.set(WARM_WEBCAM);
    r.toneMapping = THREE.CustomToneMapping;
    r.toneMappingExposure = gain;
    r.setRenderTarget(null);
    r.setScissorTest(true);
    r.setViewport(x, y, w, h);
    r.setScissor(x, y, w, h);
    r.clear();
    r.render(this.scene, this.webcam);
    r.setScissorTest(false);
    r.setViewport(0, 0, this.w, this.h);
    U.uHolo.value = holo;
    this.hemi.intensity = hemi;
    this.spot.color.set(WARM);
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = exposure;
  }
  /** 지금 웹캠 장면을 사진으로 남긴다. paint: 위에 덧그리는 함수, view: 잘라 낼 자리 {x, y, zoom} (왼쪽 위는 0~1) */
  snapshot(paint, { w = 640, h = 360, view = { x: 0, y: 0, zoom: 1 }, gain } = {}) {
    const k = Math.min(1, this.w / w, this.h / h), cw = w * k, ch = h * k, full = [w * view.zoom, h * view.zoom];
    this.renderer.shadowMap.needsUpdate = true;
    this.webcam.setViewOffset(...full, view.x * full[0], view.y * full[1], w, h);
    this.drawWebcam(0, this.h - ch, cw, ch, gain);
    this.webcam.clearViewOffset();
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.drawImage(this.canvas, 0, 0, cw * this.ratio, ch * this.ratio, 0, 0, w, h);
    paint?.(g, w, h);
    return c.toDataURL('image/jpeg', 0.86);
  }
  render(dt, t, { pip, light }) {
    U.uTime.value = t;
    this.lights = damp(this.lights, this.lightsWant, 3, dt);
    this.hemi.intensity = 0.045 + this.lights * 1.35;
    this.work.intensity = this.lights * 1.5;
    this.renderer.shadowMap.needsUpdate = true;
    U.uScan.value = this.mode === 'lab' ? -1 : this.scan;
    if (this.mode === 'lab') {
      this.explode = damp(this.explode, this.explodeWant, 4, dt);
      this.big.explode(this.explode);
      this.pass.scene = this.lab;
      U.uBeamOn.value = 0;
      U.uTrail.value = 0;
      U.uHolo.value = 0.62 * (1 - this.lights); // 불을 켜면 실물 색만 남는다
      this.labHemi.intensity = 0.7 + this.lights * 0.6;
      this.lab.environmentIntensity = 0.12 + this.lights * 0.75;
    } else {
      U.uHolo.value = 1;
      // 가까이 보여 줄 때는 카메라와 지점 사이에 낀 벽의 선을 지운다
      const far = this.room.M.lineFar.uniforms.uGain;
      far.value = damp(far.value, this.shot ? 0.05 : 0.42, 4, dt);
      // 빛기둥 옆에 바짝 붙어 볼 때는 옅게 해서 뒤의 물건이 보이게 한다
      const to = this.camera.position.clone().sub(this.beam.position), along = clamp(to.dot(this.fwd), 0, 2.2);
      const away = to.addScaledVector(this.fwd, -along).length();
      for (const b of this.beam.children) b.material.uniforms.uFade.value = clamp((away - 0.35) / 2.4, 0.16, 1);
      this.spot.intensity = SPOT * this.power;
      this.pass.scene = this.scene;
      this.room.tick(t);
      this.room.cull(this.camera);
      U.uTrail.value = light;
    }
    this.pass.camera = this.camera;
    this.composer.render(dt);
    if (pip && this.mode === 'room') this.drawWebcam(pip.x, this.h - pip.y - pip.h, pip.w, pip.h);
  }
  /** 3D 위치 → 화면 픽셀. 뒤에 있으면 null */
  screen(v) {
    const p = v.clone().applyMatrix4(this.camera.matrixWorldInverse);
    if (p.z > -0.02) return null;
    p.applyMatrix4(this.camera.projectionMatrix);
    return { x: (p.x * 0.5 + 0.5) * this.w, y: (-p.y * 0.5 + 0.5) * this.h, z: p.z };
  }
  /** 화면 위치에서 가장 가까운 지점. 점검할 곳, 표식, 이름표 자리 어디를 가리켜도 된다. */
  pick(x, y, reach = 46) {
    let best = null;
    for (const p of POINTS) {
      for (const at of [areaCenter(p), [p.x, p.y, p.z], [p.x, p.y, p.z + (p.wall === 'floor' ? 6 : 24)]]) {
        const s = this.screen(toWorld(at)), d = s ? Math.hypot(s.x - x, s.y - y) : Infinity;
        if (d < reach && (!best || d < best.d)) best = { p, d };
      }
    }
    return best?.p || null;
  }
  partAt(x, y) {
    const ray = new THREE.Raycaster();
    ray.layers.enableAll();
    ray.setFromCamera(new THREE.Vector2((x / this.w) * 2 - 1, 1 - (y / this.h) * 2), this.camera);
    const hit = ray.intersectObjects(PARTS.map((p) => this.big.parts[p.key].group), true).find((h) => h.object.isMesh);
    let o = hit?.object;
    while (o && !o.userData.part) o = o.parent;
    return o?.userData.part || null;
  }
}
export { toWorld, toDir };
