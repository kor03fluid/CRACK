// 웹캠으로 손을 읽어 랜턴을 움직인다. 카메라 영상은 이 브라우저 안에서만 처리한다.
// HoloHand-Gesture-Agent-3D(MIT)의 handTracking.js와 gestureEngine.js를 이 화면에 맞게 줄였다.
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { clamp } from './logic.js';

// 학교나 회사 망에서 한쪽이 막히는 일이 있어 두 곳을 차례로 시도한다
const WASM = ['https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm', 'https://unpkg.com/@mediapipe/tasks-vision@0.10.14/wasm'];
const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
export const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];
const FINGERS = [[8, 5], [12, 9], [16, 13], [20, 17]];

const smooth = (a, b, dt) => {
  if (!a) return { ...b };
  const k = clamp(0.16 + (Math.hypot(b.x - a.x, b.y - a.y) / dt) * 0.55, 0.16, 0.8);
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
};

export class Hand {
  constructor(video) {
    Object.assign(this, { video, state: 'off', error: '', list: [], lastVideo: -1, lastT: 0, reset: true });
    this.clear();
  }
  clear() {
    Object.assign(this, { palm: null, tip: null, size: 0, stable: 'NONE', cand: 'NONE', streak: 0, since: 0, missing: 0 });
  }
  /** 카메라를 켜고 손 인식기를 받는다. 실패하면 이유를 담아 던진다. */
  async start(note) {
    if (this.state === 'on' || this.state === 'loading') return;
    this.state = 'loading';
    try {
      note('카메라를 켜는 중');
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('이 브라우저에서는 카메라를 쓸 수 없습니다. Chrome이나 Edge로 여세요.');
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false });
      } catch (e) {
        if (e.name === 'NotAllowedError' && /system/i.test(e.message)) throw new Error("윈도우가 카메라를 막고 있습니다. 설정의 '개인 정보 및 보안 > 카메라'에서 데스크톱 앱의 카메라 사용을 켜세요.");
        throw new Error({ NotAllowedError: '카메라 사용을 허용해야 합니다. 주소창의 카메라 표시를 눌러 허용하세요.', NotFoundError: '연결된 카메라가 없습니다.', NotReadableError: '다른 프로그램이 카메라를 쓰고 있습니다.' }[e.name] || `카메라를 켤 수 없습니다 (${e.name})`);
      }
      this.video.srcObject = this.stream;
      await this.video.play();
      if (!this.landmarker) {
        note('손 인식기를 받는 중 (처음 한 번 약 20MB)');
        this.landmarker = await this.load();
      }
      if (this.state !== 'loading') return this.stop(); // 받는 사이에 다른 화면으로 넘어갔다
      this.clear();
      this.state = 'on';
      note('');
    } catch (e) {
      this.stop();
      throw e;
    }
  }
  async load() {
    let last;
    for (const url of WASM) {
      let files;
      try {
        files = await FilesetResolver.forVisionTasks(url);
      } catch (e) {
        last = e;
        continue;
      }
      for (const delegate of ['GPU', 'CPU']) {
        try {
          return await HandLandmarker.createFromOptions(files, {
            baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO', numHands: 1,
            minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.6,
          });
        } catch (e) {
          last = e;
        }
      }
    }
    console.warn(last);
    throw new Error('손 인식기를 받지 못했습니다. 인터넷 연결을 확인하세요.');
  }
  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.state = 'off';
    this.list = [];
    this.clear();
  }
  /** 새 카메라 장면이 있으면 읽는다. {gesture, x, y, tip, size} 또는 null. 좌표는 거울처럼 뒤집은 0~1, size는 손목에서 가운뎃손가락 뿌리까지 */
  read(t) {
    if (this.state !== 'on' || this.video.readyState < 2) return null;
    if (this.video.currentTime !== this.lastVideo) {
      this.lastVideo = this.video.currentTime;
      const dt = clamp(t - this.lastT, 0.001, 0.1);
      this.lastT = t;
      let res;
      try {
        res = this.landmarker.detectForVideo(this.video, performance.now());
      } catch {
        return null;
      }
      const raw = res?.landmarks?.[0];
      if (raw) this.process(raw, dt, t);
      else if (++this.missing > 6) {
        this.list = [];
        this.clear();
      }
    }
    // 손이 막 들어온 직후에는 값이 흔들려서 0.3초 기다린다
    if (!this.palm || t - this.since < 0.3) return null;
    return { gesture: this.stable, x: this.palm.x, y: this.palm.y, tip: this.tip, size: this.size };
  }
  process(raw, dt, t) {
    this.missing = 0;
    if (!this.palm) this.since = t;
    const aspect = (this.aspect = this.video.videoWidth / this.video.videoHeight || 16 / 9);
    const L = raw.map((p) => ({ x: (1 - p.x) * aspect, y: p.y })), d = (a, b) => Math.hypot(L[a].x - L[b].x, L[a].y - L[b].y);
    const ratio = FINGERS.map(([tip, base]) => d(tip, 0) / Math.max(1e-4, d(base, 0)));
    const ext = ratio.map((r) => r > 1.5), curl = ratio.map((r) => r < 1.32);
    const g = ext.every(Boolean) ? 'OPEN' : ext[0] && curl[1] && curl[2] && curl[3] ? 'POINT' : curl.every(Boolean) ? 'FIST' : 'NONE';
    this.streak = g === this.cand ? this.streak + 1 : 1;
    this.cand = g;
    if (this.streak >= 4) this.stable = g;
    const M = raw.map((p) => ({ x: 1 - p.x, y: p.y })), k = [0, 5, 9, 13, 17];
    this.palm = smooth(this.palm, { x: k.reduce((s, i) => s + M[i].x, 0) / 5, y: k.reduce((s, i) => s + M[i].y, 0) / 5 }, dt);
    this.tip = smooth(this.tip, M[8], dt);
    this.size += (d(0, 9) - this.size) * (this.size ? 0.2 : 1);
    this.list = [{ lm: M }];
  }
}
