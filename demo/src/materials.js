// 홀로그램과 실물이 섞인 재질. 랜턴 빛이 닿은 곳만 실물로 보이고, 나머지는 청록 홀로그램으로 남는다.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { random, lerp, ease, clamp } from './logic.js';

/** 모든 재질이 함께 쓰는 값. */
export const U = {
  uTime: { value: 0 },
  uHolo: { value: 1 },          // 0이면 웹캠이 보는 실제 장면
  uBeamPos: { value: new THREE.Vector3() },
  uBeamDir: { value: new THREE.Vector3(0, 0, -1) },
  uBeamOn: { value: 1 },
  uScan: { value: -1 },         // 방을 훑는 띠의 높이(m). 음수면 없음
  uTrail: { value: 1 },         // 빛이 지나간 자리를 얼마나 진하게 보일지
  uCover: { value: null },
};

const GLSL = /* glsl */ `
uniform float uTime, uHolo, uScan, uTrail;
uniform vec3 uHoloColor;
uniform float uHoloGain;
varying vec3 vWorld;
varying vec3 vWorldN;
vec3 hologram(vec3 lit) {
  vec3 v = normalize(cameraPosition - vWorld);
  float rim = pow(1.0 - abs(dot(normalize(vWorldN), v)), 2.2);
  float lines = 0.82 + 0.18 * sin(vWorld.y * 210.0 - uTime * 2.4);
  float band = uScan < 0.0 ? 0.0 : exp(-pow((vWorld.y - uScan) * 9.0, 2.0));
  float dark = 1.0 - smoothstep(0.015, 0.16, dot(lit, vec3(0.3, 0.5, 0.2)));
  return uHoloColor * (0.035 + 0.42 * rim) * lines * uHoloGain * dark * uHolo + uHoloColor * band * 0.5 * uHolo;
}
`;

function patch(mat, holo, gain, extra) {
  const color = new THREE.Color(holo);
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uTime: U.uTime, uHolo: U.uHolo, uScan: U.uScan, uTrail: U.uTrail, uCover: U.uCover, uBeamPos: U.uBeamPos, uBeamDir: U.uBeamDir, uBeamOn: U.uBeamOn, uHoloColor: { value: color }, uHoloGain: { value: gain } });
    const { vertHead = '', vertBody = '', head = '', normal = '', body = '' } = extra || {};
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWorld;\nvarying vec3 vWorldN;\n${vertHead}`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>\nvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWorldN = mat3(modelMatrix) * objectNormal;\n${vertBody}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL}${head}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${normal}`)
      .replace('#include <opaque_fragment>', `outgoingLight += hologram(reflectedLight.directDiffuse + reflectedLight.directSpecular);\n${body}\n#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => `holo${extra?.key || ''}`;
  return mat;
}

/** 실물 색 + 홀로그램. */
export function solid(color, { rough = 0.6, metal = 0, holo = 0x43cdf2, gain = 1, extra, ...rest } = {}) {
  return patch(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...rest }), holo, gain, extra);
}

// 벽과 바닥: 50cm 격자와, 랜턴 빛이 지나간 자리를 덧그린다
const WALL = {
  key: 'wall',
  vertHead: 'attribute vec2 atlas;\nattribute vec2 metric;\nvarying vec2 vAtlas;\nvarying vec2 vMetric;',
  vertBody: 'vAtlas = atlas;\nvMetric = metric;',
  head: /* glsl */ `
uniform sampler2D uCover;
varying vec2 vAtlas;
varying vec2 vMetric;
float gridLine(vec2 p, float step, float width) {
  vec2 q = abs(fract(p / step - 0.5) - 0.5) * step;
  vec2 w = fwidth(p);
  vec2 a = 1.0 - smoothstep(vec2(width) , vec2(width) + w * 1.2, q);
  return max(a.x, a.y);
}
`,
  body: /* glsl */ `
{
  float litK = smoothstep(0.02, 0.2, dot(reflectedLight.directDiffuse, vec3(0.3, 0.5, 0.2)));
  float g = gridLine(vMetric, 0.5, 0.0015) * 0.20 + gridLine(vMetric, 0.1, 0.0004) * 0.045;
  outgoingLight += uHoloColor * g * (1.0 - litK) * uHolo;
  float c = texture2D(uCover, vAtlas).r;
  // 가까이서는 고운 점, 멀리서는 고른 빛으로 보인다
  vec2 cell = vMetric / 0.0125;
  float dots = mix(smoothstep(0.42, 0.18, length(fract(cell) - 0.5)), 0.3, smoothstep(0.15, 0.5, max(fwidth(cell.x), fwidth(cell.y))));
  outgoingLight += vec3(1.0, 0.60, 0.22) * c * (0.065 + 0.085 * dots) * uTrail * (1.0 - litK) * uHolo;
}
`,
};
export const wallMaterial = (opts) => solid(0xffffff, { rough: 0.92, gain: 0.55, extra: WALL, ...opts });

// 계기의 유리: 가까이서 똑바로 비추면 랜턴 빛이 하얗게 되비친다. logic.js의 measure와 같은 식이다
const GLASS = {
  key: 'glass',
  head: 'uniform vec3 uBeamPos, uBeamDir;\nuniform float uBeamOn;\n',
  body: /* glsl */ `
{
  vec3 l = uBeamPos - vWorld;
  float r = length(l);
  l /= r;
  float nh = max(dot(normalize(vWorldN), normalize(l + normalize(cameraPosition - vWorld))), 0.0);
  float g = pow(nh, max(40.0, 560.0 * pow(r / 0.95, 2.5))) / (1.0 + r * r / 0.36) * smoothstep(0.75, 0.95, dot(-l, uBeamDir)) * uBeamOn;
  g = clamp(3.0 * g, 0.0, 1.0);
  outgoingLight = mix(outgoingLight, vec3(1.6, 1.56, 1.45), g);
  diffuseColor.a = mix(diffuseColor.a, 1.0, g);
}
`,
};
export const glassMaterial = (opts) => solid(0xffffff, { rough: 0.04, transparent: true, opacity: 0.13, depthWrite: false, gain: 0.8, extra: GLASS, ...opts });

// 고인 물. 잔물결이 빛을 모아 바닥에 그물무늬를 만들고, 표면에는 방의 벽이 비친다. uv.x는 가운데가 0, 물가가 1이다
const WATER = {
  key: 'water',
  vertHead: 'varying float vShore;',
  vertBody: 'vShore = uv.x;',
  head: /* glsl */ `
uniform vec3 uBeamPos, uBeamDir;
uniform float uBeamOn;
varying float vShore;
// 물결 일곱 개를 더한 기울기와 휘어진 정도(xx, yy, xy)
void waves(vec2 p, out vec2 slope, out vec3 bend) {
  slope = vec2(0.0);
  bend = vec3(0.0);
  vec2 k = vec2(58.0, 19.0);
  for (int i = 0; i < 7; i++) {
    float ph = dot(k, p) + uTime * (1.1 + 0.3 * float(i)) + 1.9 * float(i), kk = dot(k, k);
    slope += k / kk * cos(ph);
    bend -= vec3(k.x * k.x, k.y * k.y, k.x * k.y) / kk * sin(ph);
    k = 1.13 * vec2(0.42 * k.x - 0.907 * k.y, 0.907 * k.x + 0.42 * k.y);
  }
}
// 비친 자리의 밝기는 랜턴 빛의 식으로 어림한다
vec3 mirrored(vec3 p, vec3 dir) {
  vec3 t = max((vec3(-2.0, -0.01, -1.5) - p) / dir, (vec3(2.0, 2.2, 1.5) - p) / dir);
  vec3 q = p + dir * min(t.x, min(t.y, t.z));
  vec3 d = q - uBeamPos;
  float r = length(d), ang = degrees(acos(clamp(dot(d / r, uBeamDir), -1.0, 1.0)));
  vec3 paint = q.y > 2.19 ? vec3(0.35) : mix(vec3(0.38, 0.47, 0.45), vec3(0.80, 0.76, 0.66), smoothstep(1.04, 1.06, q.y));
  return paint * (exp(-pow(ang / 17.0, 2.0)) + 0.05) / (1.0 + r * r / 1.2);
}
`,
  normal: /* glsl */ `
vec2 slope;
vec3 bend;
waves(vWorld.xz, slope, bend);
vec3 waterUp;
{
  // 물가는 봉긋하게 말려 올라와 그 선을 따라 빛이 맺힌다
  vec3 px = dFdx(vWorld), py = dFdy(vWorld);
  vec2 g = vec2(dFdx(vShore) * py.z - dFdy(vShore) * px.z, dFdy(vShore) * px.x - dFdx(vShore) * py.x) * sign(px.x * py.z - px.z * py.x);
  vec2 tilt = slope * 2.4 - g / max(length(g), 1e-9) * smoothstep(0.972, 1.0, vShore) * 1.15;
  waterUp = normalize(vec3(-tilt.x, 1.0, -tilt.y));
  normal = normalize((viewMatrix * vec4(waterUp, 0.0)).xyz);
}
`,
  body: /* glsl */ `
{
  float deep = smoothstep(1.0, 0.7, vShore);
  vec3 b = bend * 0.4 * deep;
  float net = 1.0 / (abs((1.0 + b.x) * (1.0 + b.y) - b.z * b.z) + 0.28);
  vec3 eye = normalize(vWorld - cameraPosition);
  float k = 0.03 + 0.97 * pow(1.0 - clamp(dot(-eye, waterUp), 0.0, 1.0), 4.0);
  vec3 lit = reflectedLight.directDiffuse, dir = reflect(eye, waterUp);
  // 큰 화면에서는 멀리서도 물인 줄 알아보게 푸르게 하고 물가에 빛을 두른다
  outgoingLight += lit * (mix(vec3(1.0), vec3(0.14, 0.46, 0.60), uHolo) * net - 1.0);
  outgoingLight += mirrored(vWorld, dir) * k * mix(4.0, 9.0, uHolo) * uBeamOn;
  outgoingLight += lit * vec3(0.55, 1.1, 1.3) * uHolo * smoothstep(0.90, 0.99, vShore);
  diffuseColor.a = mix(diffuseColor.a * mix(0.45, 1.0, deep), mix(0.55, 0.86, deep), uHolo);
}
`,
};
export const waterMaterial = (opts) => solid(0x819192, { rough: 0.05, transparent: true, opacity: 0.66, depthWrite: false, gain: 0, extra: WATER, ...opts });

/** 모서리 선. 빛이 닿은 곳에서는 옅어져 실물이 드러난다. */
export function lineMaterial(color = 0x58dcff, gain = 1) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: U.uTime, uHolo: U.uHolo, uBeamPos: U.uBeamPos, uBeamDir: U.uBeamDir, uBeamOn: U.uBeamOn, uScan: U.uScan, uColor: { value: new THREE.Color(color) }, uGain: { value: gain } },
    vertexShader: /* glsl */ `
      varying vec3 vW;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; gl_Position.z -= 0.0006 * gl_Position.w; }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor, uBeamPos, uBeamDir; uniform float uGain, uHolo, uTime, uBeamOn, uScan; varying vec3 vW;
      void main() {
        vec3 d = vW - uBeamPos; float r = length(d);
        float ang = degrees(acos(clamp(dot(d / r, uBeamDir), -1.0, 1.0)));
        float lit = exp(-pow(ang / 19.0, 2.0)) / (1.0 + r * r * 0.35) * uBeamOn;
        float band = uScan < 0.0 ? 0.0 : exp(-pow((vW.y - uScan) * 8.0, 2.0));
        float a = (0.44 * (1.0 - 0.85 * smoothstep(0.05, 0.4, lit)) + band) * uGain * uHolo;
        gl_FragColor = vec4(uColor * a, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// ---------------------------------------------------------------- 그림(캔버스)

export function canvasTexture(w, h, draw, { srgb = true, repeat, nearest } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...repeat);
  }
  if (nearest) t.magFilter = THREE.NearestFilter;
  t.anisotropy = 8;
  return t;
}
export const FONT = '"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", "Noto Sans CJK KR", sans-serif';

const step01 = (a, b, x) => ease(clamp((x - a) / (b - a), 0, 1));
/** 부드럽게 이어지는 잡음(0~1). octaves가 클수록 잘다. */
function smoothNoise(seed) {
  const rng = random(seed), v = Float32Array.from({ length: 4096 }, rng), at = (x, y) => v[(y & 63) * 64 + (x & 63)];
  const one = (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), a = ease(x - i), b = ease(y - j);
    return lerp(lerp(at(i, j), at(i + 1, j), a), lerp(at(i, j + 1), at(i + 1, j + 1), a), b);
  };
  return (x, y, octaves = 4) => {
    let sum = 0, all = 0;
    for (let o = 0, k = 1; o < octaves; o++, k /= 2) {
      sum += one(x, y) * k;
      all += k;
      x = x * 2.03 + 19.7;
      y = y * 2.03 + 7.3;
    }
    return sum / all;
  };
}
/** 점마다 [빨강, 초록, 파랑, 진하기 0~1]을 계산해 채운다. u, v는 0~1 */
function pixels(g, w, h, at) {
  const img = g.createImageData(w, h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const c = at((x + 0.5) / w, (y + 0.5) / h);
      img.data[i] = c[0];
      img.data[i + 1] = c[1];
      img.data[i + 2] = c[2];
      img.data[i + 3] = c[3] * 255;
    }
  }
  g.putImageData(img, 0, 0);
}

/** 얼룩과 긁힘이 있는 벽. band: 아래쪽 페인트 띠의 색. */
export function plaster(seed, base, band, spread = 10) {
  const t = canvasTexture(1024, 1024, (g, w, h) => {
    const rng = random(seed);
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    if (band) {
      g.fillStyle = band;
      g.fillRect(0, h * 0.52, w, h * 0.48);
      g.fillStyle = 'rgba(20,24,28,.55)';
      g.fillRect(0, h * 0.517, w, 5);
    }
    for (let i = 0; i < 260; i++) { // 넓은 얼룩
      const x = rng() * w, y = rng() * h, r = 20 + rng() * 130, dark = rng() < 0.6;
      const k = g.createRadialGradient(x, y, 0, x, y, r);
      k.addColorStop(0, dark ? `rgba(30,28,22,${0.02 + rng() * 0.05})` : `rgba(255,255,250,${0.02 + rng() * 0.05})`);
      k.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = k;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 40; i++) { // 위에서 흘러내린 자국
      const x = rng() * w, y = rng() * h * 0.7, l = 60 + rng() * 260;
      const k = g.createLinearGradient(0, y, 0, y + l);
      k.addColorStop(0, `rgba(60,48,30,${0.05 + rng() * 0.1})`);
      k.addColorStop(1, 'rgba(60,48,30,0)');
      g.fillStyle = k;
      g.fillRect(x, y, 2 + rng() * 9, l);
    }
    const img = g.getImageData(0, 0, w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rng() - 0.5) * spread;
      d[i] += n;
      d[i + 1] += n;
      d[i + 2] += n;
    }
    g.putImageData(img, 0, 0);
    g.strokeStyle = 'rgba(40,38,34,.22)';
    for (let i = 0; i < 30; i++) { // 긁힌 자국
      const x = rng() * w, y = rng() * h, a = (rng() - 0.5) * 1.2;
      g.lineWidth = 0.6 + rng();
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * (12 + rng() * 60), y + Math.sin(a) * 40);
      g.stroke();
    }
  });
  t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping; // 그림보다 긴 벽은 뒤집어 이어 붙인다
  return t;
}

/** 녹 얼룩(투명 배경). streak: 아래로 흘러내린 자국. */
export function rustTexture(seed, streak = true) {
  const TONES = [[30, 17, 12], [57, 31, 19], [88, 49, 27], [116, 72, 41]];
  return canvasTexture(384, 384, (g, w, h) => {
    const n = smoothNoise(seed), cy = streak ? 0.36 : 0.5;
    pixels(g, w, h, (u, v) => {
      const r = Math.hypot((u - 0.5) / 0.47, (v - cy) / (streak ? 0.35 : 0.49));
      const body = step01(0.5, 0.64, n(u * 5, v * 5, 5) + 0.4 * (1 - r)); // 가장자리는 들쭉날쭉하다
      const run = streak ? 0.62 * step01(0.46, 0.7, n(u * 24, v * 1.5 + 3, 3)) * step01(0.2, 0.42, v) * step01(1, 0.52, v) * step01(0.5, 0.2, Math.abs(u - 0.5)) : 0;
      // 가운데는 짙은 갈색, 얇게 번진 가장자리는 주황
      const tone = clamp((n(u * 15 + 9, v * 15, 4) - 0.28) / 0.44 + 0.5 * (1 - body) - 0.12, 0, 1) * 2.99, i = Math.floor(tone);
      const pit = n(u * 62, v * 62, 2) > 0.66 ? 0.62 : 1, c = TONES[i], e = TONES[Math.min(3, i + 1)];
      return [0, 1, 2].map((k) => lerp(c[k], e[k], tone - i) * pit).concat(Math.max(body, run));
    });
  });
}

/** 물웅덩이의 둘레. 가운데에서 t(라디안) 쪽으로 잰 반지름이며 1 안팎이다. */
export function blob(seed) {
  const rng = random(seed), a = rng() * 6, b = rng() * 6;
  return (t) => 1 + 0.13 * Math.sin(3 * t + a) + 0.08 * Math.sin(5 * t + b) + 0.04 * Math.sin(9 * t);
}
/** 물이 배어 짙어진 바닥(투명 배경). 둘레가 흐릿하게 번진다. 그림 한 변은 웅덩이의 WET배다. hollow: 물이 고인 가운데는 비운다. */
export const WET = 1.4;
export function wetTexture(seed, hollow) {
  return canvasTexture(256, 256, (g, w, h) => {
    const n = smoothNoise(seed + 3), edge = blob(seed);
    pixels(g, w, h, (u, v) => {
      const x = (u - 0.5) * 2 * WET, y = (0.5 - v) * 2 * WET, d = Math.hypot(x, y) / edge(Math.atan2(y, x)), r = d + 0.3 * (n(u * 9, v * 9, 4) - 0.5);
      if (hollow && d < 0.93) return [0, 0, 0, 0];
      return [24, 24, 21, step01(1.22, 0.96, r) * step01(1, 0.9, Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)) * 2)];
    });
  });
}

/** 벽을 타고 흐른 물 자국(투명 배경). 넓게 배어 짙어진 자리와, 그 위로 흘러내린 굵기가 다른 줄기 몇 개. */
export function stainTexture(seed) {
  return canvasTexture(256, 512, (g, w, h) => {
    const n = smoothNoise(seed), rng = random(seed);
    const runs = [0.5, 0.36, 0.62, 0.27, 0.71].map((x, i) => ({ x: x + (rng() - 0.5) * 0.05, r: [0.05, 0.028, 0.034, 0.016, 0.014][i], end: [0.97, 0.7, 0.86, 0.46, 0.58][i], k: rng() * 40 }));
    pixels(g, w, h, (u, v) => {
      const low = 0.62 + 0.5 * (n(u * 6, 2, 3) - 0.5), side = Math.abs(u - 0.5 - 0.1 * (n(v * 4, 9, 2) - 0.5));
      let a = 0.55 * step01(0.4, 0.2, side + 0.12 * (n(u * 8, v * 16, 3) - 0.5)) * step01(low, low - 0.34, v);
      for (const r of runs) {
        const d = Math.abs(u - r.x - 0.07 * (n(v * 4 + r.k, r.k, 2) - 0.5)), wide = r.r * (0.6 + 0.9 * n(v * 9, r.k + 5, 2));
        a = Math.max(a, 0.95 * step01(wide * 1.5, wide * 0.4, d) * step01(r.end, r.end - 0.07, v));
      }
      return [28, 24, 17, a * step01(0, 0.05, v)];
    });
  });
}

/** 균열(투명 배경). 톱니처럼 꺾이며 가로지르는 틈 하나와 몇 안 되는 가지. */
export function crackTexture(seed) {
  return canvasTexture(1024, 1024, (g, w, h) => {
    const rng = random(seed);
    const run = (x, y, dir, width, length, depth) => {
      const pts = [[x, y, width]];
      let a = dir;
      for (let left = length; left > 0 && x < w - 20;) {
        a = dir + (a - dir) * 0.5 + (rng() - 0.5) * 1.7;
        const s = 5 + rng() * 15;
        x += Math.cos(a) * s;
        y += Math.sin(a) * s;
        left -= s;
        pts.push([x, y, Math.max(0.6, width * (depth ? Math.min(1, (1.7 * left) / length) : 1) * (0.5 + rng()))]);
        if (depth < 2 && left > 60 && rng() < (depth ? 0.05 : 0.1)) run(x, y, dir + (rng() < 0.5 ? -1 : 1) * (0.5 + rng() * 0.75), width * 0.5, length * (0.12 + rng() * 0.2), depth + 1);
      }
      for (const [dx, dy, k, add, col] of [[0, 0, 2.6, 4, 'rgba(84,72,56,.13)'], [1.2, 1.5, 1.1, 0.6, 'rgba(255,250,238,.42)'], [0, 0, 1, 0, 'rgba(20,16,13,.97)']]) {
        g.strokeStyle = col;
        g.lineCap = 'round';
        for (let i = 1; i < pts.length; i++) {
          g.lineWidth = pts[i][2] * k + add;
          g.beginPath();
          g.moveTo(pts[i - 1][0] + dx, pts[i - 1][1] + dy);
          g.lineTo(pts[i][0] + dx, pts[i][1] + dy);
          g.stroke();
        }
      }
      return pts;
    };
    const main = run(24, h * 0.4, 0.1, 5, 1100, 0);
    for (let i = 0; i < 15; i++) { // 틈을 따라 떨어져 나간 조각
      const [x, y] = main[Math.floor(rng() * main.length)], r = 3 + rng() * 9, turn = rng() * 6, up = rng() < 0.5 ? -1 : 1;
      g.fillStyle = `rgba(${rng() < 0.5 ? '58,49,40' : '150,138,118'},${0.45 + rng() * 0.35})`;
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const t = turn + (k / 6) * Math.PI * 2, q = r * (0.55 + rng() * 0.6);
        g.lineTo(x + Math.cos(t) * q, y + up * r * 0.6 + Math.sin(t) * q * 0.7);
      }
      g.fill();
    }
  });
}

/** 계기 눈금판. */
export function dialTexture({ max, unit, red, title }) {
  return canvasTexture(512, 512, (g, w) => {
    const c = w / 2, at = (v) => (-225 + (270 * v) / max) * (Math.PI / 180);
    g.fillStyle = '#f4f1e8';
    g.fillRect(0, 0, w, w);
    const arc = (a, b, col, r = 0.4) => {
      g.strokeStyle = col;
      g.lineWidth = 17;
      g.beginPath();
      g.arc(c, c, w * r, at(a), at(b));
      g.stroke();
    };
    arc(0, red * 0.75, '#3b7f5a');
    arc(red * 0.75, red, '#d9a321');
    arc(red, max, '#c4342a');
    g.strokeStyle = g.fillStyle = '#1b1d20';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let i = 0; i <= 50; i++) {
      const a = at((max * i) / 50), big = i % 10 === 0, r0 = w * 0.45, r1 = w * (big ? 0.345 : i % 5 ? 0.415 : 0.385);
      g.lineWidth = big ? 6 : 2.5;
      g.beginPath();
      g.moveTo(c + Math.cos(a) * r0, c + Math.sin(a) * r0);
      g.lineTo(c + Math.cos(a) * r1, c + Math.sin(a) * r1);
      g.stroke();
      if (big) {
        g.font = `700 38px Arial, sans-serif`;
        g.fillText(String(+((max * i) / 50).toFixed(2)), c + Math.cos(a) * w * 0.27, c + Math.sin(a) * w * 0.27);
      }
    }
    g.font = '600 34px Arial, sans-serif';
    g.fillText(unit, c, w * 0.67);
    g.font = `500 24px ${FONT}`;
    g.fillText(title, c, w * 0.78);
  });
}

/** 인쇄 표식(ArUco 5x5). 흰 여백은 한 칸. */
export function markerTexture(bits, label) {
  return canvasTexture(576, 704, (g, w, h) => {
    const cell = 64;
    g.fillStyle = '#f7f6f1';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#0c0c0d';
    g.fillRect(cell, cell, cell * 7, cell * 7);
    g.fillStyle = '#f7f6f1';
    for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) if (bits[y * 5 + x] === '1') g.fillRect((x + 2) * cell, (y + 2) * cell, cell, cell);
    g.fillStyle = '#17191c';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `700 60px ${FONT}`;
    g.fillText(label, w / 2, h - 76, w - 60);
  });
}

/** 배전함과 문에 붙이는 표지. */
export function signTexture(kind) {
  if (kind === 'volt') {
    return canvasTexture(256, 256, (g) => {
      g.fillStyle = '#f2c21a';
      g.beginPath();
      g.moveTo(128, 14);
      g.lineTo(248, 226);
      g.lineTo(8, 226);
      g.closePath();
      g.fill();
      g.lineWidth = 12;
      g.lineJoin = 'round';
      g.strokeStyle = '#17171a';
      g.stroke();
      g.fillStyle = '#17171a';
      g.beginPath();
      [[140, 70], [96, 146], [126, 146], [110, 206], [164, 124], [132, 124], [156, 70]].forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.fill();
    });
  }
  if (kind === 'exit') {
    return canvasTexture(512, 176, (g, w, h) => {
      g.fillStyle = '#0c7a47';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#eafff2';
      g.font = `800 92px ${FONT}`;
      g.textBaseline = 'middle';
      g.fillText('비상구', 196, h / 2 + 6);
      g.lineWidth = 17;
      g.lineCap = g.lineJoin = 'round';
      g.strokeStyle = '#eafff2';
      const line = (p) => {
        g.beginPath();
        p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.stroke();
      };
      g.beginPath();
      g.arc(112, 36, 15, 0, 7);
      g.fill();
      line([[104, 62], [88, 100], [112, 122], [100, 156]]);
      line([[88, 100], [66, 124], [38, 124]]);
      line([[102, 66], [134, 82], [152, 66]]);
      line([[100, 66], [70, 74], [58, 94]]);
    });
  }
  return canvasTexture(256, 96, (g, w, h) => {
    g.fillStyle = '#d9dbdc';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#33373b';
    g.lineWidth = 5;
    g.strokeRect(5, 5, w - 10, h - 10);
    g.fillStyle = '#1c2024';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `700 40px ${FONT}`;
    g.fillText(kind, w / 2, h / 2 + 3, w - 30);
  });
}

export const hazard = () => canvasTexture(256, 32, (g, w, h) => {
  g.fillStyle = '#e2b11c';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#1b1b1d';
  for (let x = -h; x < w; x += 64) {
    g.beginPath();
    g.moveTo(x, h);
    g.lineTo(x + 32, h);
    g.lineTo(x + 64, 0);
    g.lineTo(x + 32, 0);
    g.fill();
  }
});

// ---------------------------------------------------------------- 모양을 모아 붙이는 도구

const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), EU = new THREE.Euler(), V = new THREE.Vector3(), S = new THREE.Vector3();
/** 같은 재질의 조각을 하나로 합쳐 그리는 횟수를 줄인다. 길이는 cm로 적고 m로 바꾼다. */
export class Kit {
  constructor() {
    this.parts = new Map();
    this.edges = [];
  }
  /** at, rot(도), scale. edge: 이보다 크게 꺾인 모서리에 선을 긋는다. 0이면 안 긋는다. */
  add(geom, mat, at = [0, 0, 0], rot = [0, 0, 0], { edge = 28, scale = 1 } = {}) {
    Q.setFromEuler(EU.set(...rot.map((r) => (r * Math.PI) / 180)));
    M4.compose(V.set(...at), Q, typeof scale === 'number' ? S.setScalar(scale) : S.set(...scale));
    const g = (geom.index ? geom.toNonIndexed() : geom.clone()).applyMatrix4(M4);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat).push(g);
    if (edge) this.edges.push(new THREE.EdgesGeometry(geom, edge).applyMatrix4(M4));
    return this;
  }
  box(mat, w, h, d, at, rot, o) {
    return this.add(new THREE.BoxGeometry(w, h, d), mat, at, rot, o);
  }
  /** 축이 y인 원기둥. */
  cyl(mat, r, h, at, rot, o = {}) {
    return this.add(new THREE.CylinderGeometry(o.top ?? r, r, h, o.seg || 28, 1, !!o.open), mat, at, rot, o);
  }
  tube(mat, pts, r, o = {}) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), !!o.closed, 'catmullrom', o.tension ?? 0.5);
    return this.add(new THREE.TubeGeometry(curve, o.steps || pts.length * 10, r, o.seg || 12, !!o.closed), mat, [0, 0, 0], [0, 0, 0], { edge: 0, ...o });
  }
  torus(mat, r, t, at, rot, o = {}) {
    return this.add(new THREE.TorusGeometry(r, t, o.seg || 12, o.steps || 48, o.arc), mat, at, rot, { edge: 0, ...o });
  }
  /** 육각 볼트를 원을 따라 두른다. 앞은 +z. */
  bolts(mat, n, radius, at, size = 0.9, h = 0.8, start = 0) {
    for (let i = 0; i < n; i++) {
      const a = start + (i / n) * Math.PI * 2;
      this.cyl(mat, size, h, [at[0] + Math.cos(a) * radius, at[1] + Math.sin(a) * radius, at[2] + h / 2], [90, 0, 0], { seg: 6 });
    }
    return this;
  }
  build(lines, { cast = true } = {}) {
    const group = new THREE.Group();
    for (const [mat, list] of this.parts) {
      const m = new THREE.Mesh(mergeGeometries(list), mat);
      m.castShadow = cast && !mat.transparent;
      m.receiveShadow = true;
      group.add(m);
    }
    if (lines && this.edges.length) {
      const l = new THREE.LineSegments(mergeGeometries(this.edges), lines);
      l.layers.set(1);
      l.renderOrder = 3;
      group.add(l);
    }
    group.scale.setScalar(0.01);
    return group;
  }
}
