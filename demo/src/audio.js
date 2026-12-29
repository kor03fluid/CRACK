// 음성 안내, 진동 소리, 짧은 알림음. 소리는 모두 브라우저가 만든다.
export class Sound {
  constructor() {
    this.on = true;
    this.ctx = null;
    this.voice = null;
    this.rate = 1;
    if ('speechSynthesis' in window) {
      const pick = () => {
        const ko = speechSynthesis.getVoices().filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith('ko'));
        this.voice = ko.find((v) => /natural|online|google/i.test(v.name)) || ko[0] || null;
        this.checked = speechSynthesis.getVoices().length > 0;
      };
      pick();
      speechSynthesis.addEventListener?.('voiceschanged', pick);
    }
  }
  /** 단추를 누른 뒤에만 소리를 낼 수 있다(브라우저 규칙). */
  unlock() {
    if (this.ctx) return this.ctx.resume();
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = (this.ctx = new AC());
    this.out = c.createGain();
    this.out.gain.value = 0.7;
    this.out.connect(c.destination);
    // 진동 모터: 낮은 톱니파 둘을 겹쳐 떠는 소리를 낸다
    this.motor = c.createGain();
    this.motor.gain.value = 0;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    for (const f of [148, 151.5]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(lp);
      o.start();
    }
    lp.connect(this.motor);
    this.motor.connect(this.out);
  }
  get voiceMissing() {
    return !('speechSynthesis' in window) || (this.checked && !this.voice);
  }
  vibrate(on) {
    if (this.ctx) this.motor.gain.setTargetAtTime(on && this.on ? 0.2 : 0, this.ctx.currentTime, 0.012);
  }
  tone(freqs, { len = 0.13, gap = 0.08, gain = 0.09, type = 'sine' } = {}) {
    if (!this.ctx || !this.on) return;
    freqs.forEach((f, i) => {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain(), t = this.ctx.currentTime + i * gap;
      o.type = type;
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g).connect(this.out);
      o.start(t);
      o.stop(t + len + 0.02);
    });
  }
  say(text) {
    if (!this.on || !this.voice) return;
    const u = new SpeechSynthesisUtterance(text);
    u.voice = this.voice;
    u.lang = 'ko-KR';
    u.rate = Math.min(1.8, 1.05 * this.rate);
    // 밀린 말보다 지금 할 말이 먼저다. 끊은 직후에 바로 말하면 빠뜨리는 브라우저가 있어 잠깐 기다린다
    const busy = speechSynthesis.speaking || speechSynthesis.pending;
    if (busy) speechSynthesis.cancel();
    clearTimeout(this.later);
    this.later = setTimeout(() => speechSynthesis.speak(u), busy ? 90 : 0);
  }
  hush() {
    this.vibrate(false);
    clearTimeout(this.later);
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }
}
