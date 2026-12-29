// 화면을 하나로 묶는다: 입력(마우스, 손, 자동) → 점검 계산 → 3D와 패널.
import * as THREE from 'three';
import { POINTS, BY_ID, PARTS, ANOMALIES, REASONS, CFG, ROOM, BLOCKS, DOOR } from './data.js';
import { Sim, Motor, BUZZ, PHASES, planScenario, randomScenario, standAt, limit, clamp, lerp, ease, wrap, basis, aimAt, directionWord, josa } from './logic.js';
import { Stage, toWorld, toDir } from './stage.js';
import { Overlay, COLORS, NAMES, shown } from './overlay.js';
import { LED_NAMES, LED_CSS } from './lantern.js';
import { Sound } from './audio.js';
import { Hand, BONES } from './hand.js';
import { reportTable, saveReport, summary, clock } from './report.js';

const $ = (id) => document.getElementById(id);
const setText = (e, s) => e.textContent !== s && (e.textContent = s);
const params = new URLSearchParams(location.search);
// 다른 페이지 안에 끼워 넣으면 카메라와 파일 저장이 막힌다. 눌러도 안 되는 단추는 감춘다
document.body.classList.toggle('framed', self !== top);

let stage;
try {
  stage = new Stage($('scene'));
} catch (e) {
  document.querySelector('#start p').textContent = '이 브라우저에서 3D 화면을 켤 수 없습니다. Chrome이나 Edge의 설정에서 하드웨어 가속(그래픽 가속)을 켠 뒤 다시 여세요.';
  document.querySelectorAll('#start button').forEach((b) => (b.disabled = true));
  throw e;
}
const overlay = new Overlay($('labels'), $('fx')), sound = new Sound(), hand = new Hand($('video'));

const app = {
  mode: 'auto', intro: true, loop: false, tab: 'points', speed: 1, paused: false, selected: null, hover: null, part: 'body', time: 0,
  photos: {}, log: [], trail: 1, power: 1, wave: [], sent: '', motor: new Motor(), testLed: null,
};
let sim, scenario = planScenario();

// ---------------------------------------------------------------- 점검 시작과 끝

function load(next = scenario, { manual = app.mode !== 'auto' } = {}) {
  scenario = next;
  sim = new Sim(scenario, { manual });
  sim.power = app.power;
  stage.room.load(scenario.anomalies);
  stage.shot = null;
  Object.assign(app, { photos: {}, log: [], wave: [], sent: '', motor: new Motor(), selected: null, rowId: null, saidUntil: 0, buzzUntil: 0, reportAt: 0, endAt: 0 });
  overlay.cardUntil = 0;
  sound.hush();
  me.from(standAt(DOOR));
  if (!app.intro) stage.scan = 0;
  $('say').classList.remove('on');
  $('report').classList.remove('on');
  drawBody(true);
}

const SIZE = [ROOM.w, ROOM.d, ROOM.h];
/** pos에서 dir 쪽으로 가면 방의 어디에 닿는지(cm). */
function reach(pos, dir) {
  const t = Math.min(...dir.map((d, i) => (Math.abs(d) < 1e-6 ? Infinity : ((d > 0 ? SIZE[i] : 0) - pos[i]) / d)));
  return pos.map((v, i) => v + dir[i] * t);
}
/** 랜턴 시점의 눈. 랜턴보다 조금 뒤 위에서, 빛이 닿은 자리를 화면 가운데에 두고 본다. */
function eyeAt(pos, yaw, pitch) {
  const b = basis(yaw, pitch);
  const at = pos.map((v, i) => clamp(v - b.fwd[i] * 40 - b.down[i] * 20 - b.right[i] * 6, 6, SIZE[i] - 6));
  return { pos: at, ...aimAt(at, reach(pos, b.fwd)) };
}

/** 사람이 직접 움직일 때의 자세. view, tilt는 몸이 향한 쪽, ax, ay는 화면 가운데에서 겨눈 곳까지(-1~1). */
const me = {
  pos: [200, 120, 125], view: 180, tilt: 0, ax: 0, ay: 0, want: null, hold: true, trip: null, keys: new Set(),
  from(p) {
    this.pos = [...p.pos];
    this.view = p.yaw;
    this.tilt = p.pitch;
    this.ax = this.ay = 0;
    this.want = this.trip = null;
  },
  /** 화면의 (x, y)를 겨눈다. */
  aim(x, y) {
    const { left, right } = stage.pad;
    this.want = { x: clamp(((x - left) / (stage.w - left - right)) * 2 - 1, -1, 1), y: clamp((y / stage.h) * 2 - 1, -1, 1) };
  },
  /** 지금 랜턴의 자세. 겨눈 화면 위치에 보이는 벽이나 바닥으로 빛이 간다. */
  pose() {
    if (!this.ax && !this.ay) return { pos: [...this.pos], yaw: this.view, pitch: this.tilt };
    const e = eyeAt(this.pos, this.view, this.tilt), b = basis(e.yaw, e.pitch), [kx, ky] = stage.span;
    const a = aimAt(this.pos, reach(e.pos, b.fwd.map((v, i) => v + b.right[i] * this.ax * kx + b.down[i] * this.ay * ky)));
    return { pos: [...this.pos], yaw: this.view + wrap(a.yaw - this.view), pitch: clamp(a.pitch, -85, 60) };
  },
  /** 지점 앞으로 걸어가 비춘다. */
  go(p) {
    const a = this.pose(), b = standAt(p);
    const secs = clamp(Math.max(Math.abs(wrap(b.yaw - a.yaw)) / 85, Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1]) / 110), 0.7, 2.4);
    this.trip = { a, b, t: 0, secs };
    app.selected = p.id || null;
  },
  step(dt) {
    if (this.trip) {
      const m = this.trip, k = ease(clamp((m.t += dt) / m.secs, 0, 1));
      this.pos = m.a.pos.map((v, i) => lerp(v, m.b.pos[i], k));
      this.view = m.a.yaw + wrap(m.b.yaw - m.a.yaw) * k;
      this.tilt = lerp(m.a.pitch, m.b.pitch, k);
      this.ax = this.ay = 0;
      this.want = null;
      if (k === 1) this.trip = null;
      return;
    }
    if (this.want) {
      const k = 1 - Math.exp(-dt * (app.mode === 'hand' ? 9 : 18));
      this.ax += (this.want.x - this.ax) * k;
      this.ay += (this.want.y - this.ay) * k;
    }
    const on = (...k) => k.some((c) => this.keys.has(c));
    // 화면 끝으로 겨누면 그쪽으로 몸을 돌린다. 마우스가 패널로 나가거나 주먹을 쥐면 멈춘다
    const edge = (v) => Math.sign(v) * Math.max(0, Math.abs(v) - 0.62) / 0.38;
    if (stage.view === 'eye' && !this.hold) {
      this.view += edge(this.ax) * 78 * dt;
      this.tilt = clamp(this.tilt - edge(this.ay) * 46 * dt, -58, 32);
    }
    this.view += ((on('KeyE') ? 1 : 0) - (on('KeyQ') ? 1 : 0)) * 85 * dt;
    const f = (on('KeyW', 'ArrowUp') ? 1 : 0) - (on('KeyS', 'ArrowDown') ? 1 : 0), s = (on('KeyD', 'ArrowRight') ? 1 : 0) - (on('KeyA', 'ArrowLeft') ? 1 : 0);
    this.walk(f, s, 95 * dt);
  },
  walk(f, s, d) {
    if (!f && !s) return;
    const a = (this.view * Math.PI) / 180, k = d / Math.hypot(f, s);
    const free = (x, y) => x > 18 && y > 18 && x < ROOM.w - 18 && y < ROOM.d - 18 && !BLOCKS.some((b) => b[5] > 100 && x > b[0] - 14 && x < b[3] + 14 && y > b[1] - 14 && y < b[4] + 14)
      && !BLOCKS.some((b) => b[5] <= 100 && x > b[0] - 6 && x < b[3] + 6 && y > b[1] + 2);
    const x = this.pos[0] + (Math.sin(a) * f + Math.cos(a) * s) * k, y = this.pos[1] + (Math.cos(a) * f - Math.sin(a) * s) * k;
    if (free(x, this.pos[1])) this.pos[0] = x;
    if (free(this.pos[0], y)) this.pos[1] = y;
  },
};

// ---------------------------------------------------------------- 모드

const HELP = {
  auto: [['드래그', '둘러보기'], ['휠', '확대, 축소'], ['지점 누르기', '그 지점의 판정 보기'], ['V', '랜턴 시점']],
  manual: [['마우스', '비출 곳을 겨눕니다. 화면 끝으로 가면 몸을 돌립니다'], ['W A S D', '걷기'], ['지점 누르기', '그 앞으로 걸어갑니다'], ['V', '전체 보기로 바꾸기']],
  hand: [['손바닥', '빛의 방향을 움직입니다'], ['주먹', '빛을 그 자리에 멈춥니다'], ['검지', '가리킨 지점으로 걸어갑니다']],
};
async function setMode(mode) {
  sound.unlock();
  app.intro = false;
  app.hintUntil = 0; // 앞 모드의 도움말은 지운다
  document.body.classList.remove('intro');
  const before = app.mode;
  if (before === 'hand' && mode !== 'hand') hand.stop();
  app.mode = mode;
  setPause(false);
  document.body.classList.toggle('lab', mode === 'lab');
  document.body.classList.toggle('auto', mode === 'auto');
  document.body.classList.toggle('manual', mode === 'manual' || mode === 'hand');
  document.body.classList.toggle('hand', mode === 'hand');
  document.querySelectorAll('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  setText($('m-tag'), { auto: '자동 시연', manual: '직접 비추기', hand: '손으로 비추기', lab: '랜턴 구조' }[mode]);
  stage.mode = mode === 'lab' ? 'lab' : 'room';
  stage.settle = 2;
  $('help').innerHTML = (HELP[mode] || []).map(([k, v]) => `<div><kbd>${k}</kbd><span>${v}</span></div>`).join('');
  sound.hush();
  if (mode === 'lab') {
    stage.explode = 0;
    setExplode(1);
    drawLabSide();
  } else {
    load(scenario, { manual: mode !== 'auto' });
    setView(mode === 'auto' ? 'auto' : 'eye');
    if (sound.on && sound.voiceMissing) hint('이 컴퓨터에 한국어 음성이 없어 자막으로만 안내합니다. 윈도우 설정의 시간 및 언어 > 음성에서 추가할 수 있습니다.', 9);
    else if (mode === 'manual') hint('출입구 표식을 1초쯤 비추면 점검이 시작됩니다.', 8);
  }
  layout();
  if (mode === 'hand') {
    try {
      await hand.start((s) => setText($('cam-t'), s || '손을 화면에 보여 주세요'));
      if (sim.guide.phase === 'READY') hint('손바닥을 펴서 움직이면 빛이 따라옵니다. 출입구 표식을 1초쯤 비추면 점검이 시작됩니다.', 8);
    } catch (e) {
      if (app.mode === 'hand') {
        await setMode('manual');
        hint(`${e.message} 마우스로 비출 수 있게 바꿨습니다.`, 9);
      }
    }
  }
}
function setView(v) {
  stage.view = v;
  document.body.classList.toggle('eye', v === 'eye');
  $('t-eye').classList.toggle('on', v === 'eye');
  $('t-auto').classList.toggle('on', v === 'auto');
  layout();
}
function hint(text, secs = 5) {
  setText($('hint'), text);
  $('hint').classList.add('on');
  app.hintUntil = performance.now() + secs * 1000;
}
/** 패널이 가리는 자리를 재서 3D 화면과 자막이 남은 자리의 가운데에 오게 한다. */
function layout() {
  const r = (id) => $(id).getBoundingClientRect(), wide = innerWidth > 1000;
  if (app.intro) {
    stage.pad = { left: wide ? document.querySelector('.card').getBoundingClientRect().right : 0, right: 0 };
    return;
  }
  stage.pad = { left: r('panel').width && r('panel').right, right: r('side').width && innerWidth - r('side').left };
  overlay.bottom = innerHeight - r('chips').top;
  overlay.top = r('buzz').bottom + 9;
  document.body.style.setProperty('--bottom', `${overlay.bottom}px`);
  document.body.style.setProperty('--mid', `${(stage.pad.left - stage.pad.right) / 2}px`);
  document.body.style.setProperty('--used', `${stage.pad.left + stage.pad.right}px`);
}
const setExplode = (k) => {
  stage.explodeWant = k;
  $('r-explode').value = Math.round(k * 100);
  setText($('v-explode'), `${Math.round(k * 100)}%`);
};
function randomize() {
  load(randomScenario((Math.random() * 2 ** 31) | 0));
  setPause(false);
  const n = Object.keys(scenario.anomalies).length;
  hint(app.mode === 'auto' ? `이상 ${n}곳을 새로 숨겼고, 빠뜨리는 곳도 바꿨습니다.` : `이상 ${n}곳을 새로 숨겼습니다. 찾아보세요.`, 5);
}

// ---------------------------------------------------------------- 점검에서 생긴 일

function handle(e) {
  if (app.intro) return; // 시작 화면 뒤에서는 소리와 카드 없이 움직임만 보여 준다
  if (e.type === 'say') {
    app.log.unshift({ t: e.t, text: e.text });
    setText($('say').querySelector('p'), e.text);
    $('say').classList.add('on');
    app.saidUntil = app.time + (2.6 + e.text.length * 0.13) / Math.max(1, app.speed * 0.75);
    sound.rate = app.speed;
    sound.say(e.text);
  } else if (e.type === 'buzz') {
    app.motor.buzz(e.pattern, sim.t);
    app.log.unshift({ t: e.t, buzz: true, text: e.pattern === BUZZ.long ? '진동: 길게 한 번 (빠진 곳 있음)' : '진동: 짧게 두 번 (이상 발견)' });
    app.sent = `C ${sim.led} 0 ${e.pattern}`;
    app.sentAt = app.time;
    app.buzzText = e.pattern === BUZZ.long ? '빠진 곳 있음' : '이상 발견';
    app.buzzUntil = app.time + 1.6;
  } else if (e.type === 'filled') {
    app.photos[e.id] = photo(e.id);
    sound.tone([880, 1318], { gap: 0.07, gain: 0.05 });
  } else if (e.type === 'anomaly') {
    app.photos[`${e.id} bad`] = photo(e.id);
    overlay.callout(e, app.photos[`${e.id} bad`], app.time);
    app.selected = e.id;
    if (app.mode === 'auto') stage.focus(BY_ID[e.id], 3.4);
    sound.tone([520, 390], { gap: 0.12, gain: 0.1, type: 'triangle' });
  } else if (e.type === 'phase') {
    if (e.phase === 'INSPECT') {
      app.hintUntil = 0;
      if (app.mode === 'manual') hint("지점마다 1초 넘게 비추세요. 9번과 10번은 바닥에 있습니다. 다 비췄으면 아래 '나가기 전 확인'을 누르세요.", 9);
      if (app.mode === 'hand') hint("손바닥으로 비추고, 검지로 갈 지점을 가리키세요. 다 비췄으면 아래 '나가기 전 확인'을 누르세요.", 9);
    }
    if (e.phase === 'DONE') {
      sound.tone([523, 659, 784], { gap: 0.12, len: 0.4, gain: 0.07 });
      app.reportAt = app.time + 6;
    }
  }
  drawBody(true);
}
/** 지금 웹캠 장면에서 표식과 점검할 곳을 크게 잘라 사진으로 남긴다. */
function photo(id) {
  const view = Overlay.crop(sim.pose, BY_ID[id]);
  return stage.snapshot((g, w, h) => Overlay.paint(g, w, h, sim, sim.pose, { view, size: w / 170 }), { view });
}

// ---------------------------------------------------------------- 패널

const METERS = [
  ['거리', (m, p) => [m.distance / 250, limit(p) / 250, `${Math.round(m.distance)}cm`, m.distance <= limit(p)]],
  ['밝기', (m, p) => [m.brightness / 255, (p.brightMin || CFG.brightMin) / 255, `${Math.round(m.brightness)}`, m.brightness >= (p.brightMin || CFG.brightMin)]],
  ['빛 반사', (m) => [m.glare / 0.5, CFG.glareMax / 0.5, `${Math.round(m.glare * 100)}%`, m.glare <= CFG.glareMax]],
  ['선명도', (m) => [m.sharpness, CFG.sharpMin, `${Math.round(m.sharpness * 100)}%`, m.sharpness >= CFG.sharpMin]],
];
$('meters').innerHTML = METERS.map(([n]) => `<div class="meter"><label>${n}</label><div class="bar"><i></i><u></u></div><b>-</b></div>`).join('')
  + '<div class="meter sum"><label>비춘 시간</label><div class="bar"><i></i></div><b>-</b></div>';
const bars = [...document.querySelectorAll('.meter')].map((e) => ({ e, fill: e.querySelector('i'), mark: e.querySelector('u'), text: e.querySelector('b') }));
$('cells').innerHTML = POINTS.map((p) => `<button data-id="${p.id}" title="${p.id}번 ${p.name}">${p.id}<i></i></button>`).join('');
const cells = [...$('cells').children];
$('plist').innerHTML = PARTS.map((p) => `<li><button data-part="${p.key}">${p.name}</button></li>`).join('');

function drawPanel() {
  const g = sim.guide, recs = Object.values(sim.judge.records), lit = recs.filter((r) => r.done).length, left = recs.length - lit, late = g.phase === 'RELIGHT' || g.phase === 'DONE';
  const target = g.target;
  setText($('p-title'), g.phase === 'DONE' ? (left ? `${left}곳이 빠졌습니다` : '안 비춘 곳이 없습니다') : PHASES[g.phase]);
  setText($('p-sub'), g.phase === 'READY' ? '출입구 표식을 비추면 점검이 시작됩니다.' : g.phase === 'INSPECT' ? '빠진 곳은 나가기 전에 알려줍니다.'
    : g.phase === 'RELIGHT' ? `갈 곳: ${directionWord(sim.relative(target))} ${target.id}번 ${target.name}` : `다시 비춰 채운 곳 ${recs.filter((r) => r.relit).length}곳`);
  setText($('s-lit'), `${lit}/${recs.length}`);
  setText($('s-bad'), String(recs.filter((r) => r.anomalies.length).length));
  setText($('s-time'), clock(sim.t));
  setText($('s-left'), late ? `${left}곳` : '-');
  cells.forEach((c, i) => {
    const r = recs[i], st = shown(sim, r);
    if (c.dataset.state !== st) c.dataset.state = st;
    c.classList.toggle('bad', !!r.anomalies.length);
    c.classList.toggle('sel', app.selected === r.point.id);
    c.lastChild.style.transform = `scaleX(${clamp(r.lit / CFG.need, 0, 1)})`;
  });

  const m = sim.focus(), p = m && BY_ID[m.id], r = m && sim.judge.records[m.id], active = g.phase === 'INSPECT' || g.phase === 'RELIGHT';
  setText($('sd-now'), m ? `${p.id}번 ${p.name}` : sim.markers.length ? '출입구' : '표식 없음');
  $('sd-dot').style.background = !m ? '#4b586b' : m.reason ? '#ffa53a' : '#ffdf9e';
  METERS.forEach(([, f], i) => {
    const b = bars[i], v = m ? f(m, p) : null;
    b.e.className = `meter ${v ? (v[3] ? 'ok' : 'no') : ''}`;
    b.fill.style.width = v ? `${clamp(v[0], 0, 1) * 100}%` : '0';
    b.mark.style.left = v ? `${v[1] * 100}%` : `${[80, 23.5, 40, 50][i]}%`;
    setText(b.text, v ? v[2] : '-');
  });
  bars[4].fill.style.width = r ? `${clamp(r.lit / CFG.need, 0, 1) * 100}%` : '0';
  setText(bars[4].text, r ? `${r.seconds}초` : '-');
  const votes = (m && sim.finder.votes[m.id]) || [], hits = votes.filter(Boolean).length;
  const key = `${m?.id} ${votes.map((v) => (v ? 1 : 0)).join('')}`;
  if (app.voteKey !== key) {
    app.voteKey = key;
    $('votes').innerHTML = `<span>이상 찾기 · 최근 5장면 중 ${hits}장면</span>${Array.from({ length: 5 }, (_, i) => `<i class="${votes[i] ? 'y' : ''}"></i>`).join('')}`;
  }
  $('pip').classList.toggle('good', !!m && !m.reason);
  setText($('pip-why'), !m ? (sim.markers.length ? '출입구 표식이 보입니다' : '보이는 표식이 없습니다') : m.reason ? `${p.id}번 ${p.name}: ${REASONS[m.reason]}` : !active ? `${p.id}번 ${p.name}: 기준 통과 (점검 시작 전)` : r.done ? `${p.id}번 ${p.name}: 비춤으로 기록함` : `${p.id}번 ${p.name}: 기준 통과, 시간을 재는 중`);
  drawCard();
}
function drawCard() {
  const p = BY_ID[app.selected] || (sim.focus() && BY_ID[sim.focus().id]), r = p && sim.judge.records[p.id], st = r && shown(sim, r);
  const a = r?.anomalies[0], key = `${p?.id} ${st} ${a?.cls} ${r?.why}`;
  if (app.cardKey === key) return;
  app.cardKey = key;
  const e = $('ptcard');
  if (!p) {
    e.innerHTML = '<p>지점을 누르면 무엇을 보는 곳인지 나옵니다.</p>';
    return;
  }
  e.style.setProperty('--st', COLORS[st]);
  e.innerHTML = `<em>${NAMES[st]}</em><b>${p.id}번 ${p.name}</b><p class="look">${p.look}</p>${a ? `<p class="bad">${ANOMALIES[a.cls].label}. ${ANOMALIES[a.cls].act}</p>` : st === 'FAST' || st === 'MISSED' ? `<p>${r.why}</p>` : ''}`;
}

function drawBody(force) {
  const now = performance.now();
  if (!force && now < (app.bodyAt || 0)) return;
  app.bodyAt = now + 250;
  const b = $('body'), recs = Object.values(sim.judge.records);
  if (app.tab === 'points') {
    // 누르는 도중에 줄이 바뀌면 눌림이 사라지므로, 줄은 한 번만 만들고 글자만 고친다
    if (!b.querySelector('.row')) {
      b.innerHTML = POINTS.map((p) => `<button class="row" data-id="${p.id}"><i>${p.id}</i><span><b>${p.name}</b><small></small></span><em><span></span><small></small></em></button>`).join('');
      b.dataset.html = '';
    }
    recs.forEach((r, i) => {
      const e = b.children[i], st = shown(sim, r), a = r.anomalies[0], [sub, state, bad] = [e.querySelector('span small'), e.querySelector('em span'), e.querySelector('em small')];
      e.dataset.state = st;
      e.style.setProperty('--st', COLORS[st]);
      e.classList.toggle('sel', app.selected === r.point.id);
      setText(sub, r.done ? `${r.seconds}초 비춤${r.relit ? ' · 안내 뒤 다시 비춤' : ''}` : st === 'WAIT' ? (r.lit ? `${r.seconds}초` : limitText(r.point)) : r.why);
      setText(state, NAMES[st]);
      setText(bad, a ? ANOMALIES[a.cls].label : '');
    });
    // 지금 비추는 지점의 줄이 보이게 목록을 따라 내린다
    const now = sim.focus()?.id;
    if (now && now !== app.rowId && !b.matches(':hover')) {
      app.rowId = now;
      const e = b.children[now - 1];
      b.scrollTo({ top: e.offsetTop - b.offsetTop - (b.clientHeight - e.offsetHeight) / 2, behavior: 'smooth' });
    }
  } else if (app.tab === 'bad') {
    const finds = recs.flatMap((r) => r.anomalies.map((a) => ({ ...a, p: r.point }))).sort((x, y) => y.t - x.t);
    const html = finds.length ? finds.map((f) => `<div class="find"><img src="${app.photos[`${f.id} bad`]}" alt="${ANOMALIES[f.cls].label} 사진"><div><b>${ANOMALIES[f.cls].label}</b><p>${f.id}번 ${f.p.name} · ${clock(f.t)}</p><p>신뢰도 ${Math.round(f.score * 100)}% · ${ANOMALIES[f.cls].act}</p></div></div>`).join('') : '<p class="empty">아직 찾은 이상이 없습니다.</p>';
    if (b.dataset.html !== html) b.innerHTML = b.dataset.html = html;
  } else if (app.tab === 'log') {
    const html = app.log.length ? app.log.map((l) => `<div class="log${l.buzz ? ' buzz' : ''}"><time>${clock(l.t)}</time><span>${l.text}</span></div>`).join('') : '<p class="empty">아직 안내한 말이 없습니다.</p>';
    if (b.dataset.html !== html) b.innerHTML = b.dataset.html = html;
  } else {
    if (!b.querySelector('#sg-wave')) {
      b.innerHTML = b.dataset.html = `<div class="sig"><div><span>노트북 → ESP32</span><code id="sg-c"></code></div><p>표시등, 방향 떨림, 한 번 떨림</p></div>
        <div class="sig"><div><span>ESP32 → 노트북</span><code id="sg-y"></code></div><p>켠 뒤로 돌아간 각도(도). 1초에 50번</p></div>
        <div class="sig"><div><span>진동 모터</span><b id="sg-m"></b></div><canvas id="sg-wave"></canvas></div>
        <div class="sig"><div><span>상태 표시등</span><b id="sg-l"></b></div></div>`;
    }
    drawSignals();
  }
}
const limitText = (p) => (p.crack ? '40cm 안에서 비춰야 함' : p.brightMin ? `밝기 기준 ${p.brightMin}` : '2m 안에서 1초');
function drawSignals() {
  const c = $('sg-wave');
  if (!c) return;
  setText($('sg-c'), app.sent && app.time - app.sentAt < 0.9 ? app.sent : `C ${sim.led} ${sim.guide.aiming ? 1 : 0} 0`);
  setText($('sg-y'), `Y ${(-(sim.pose.yaw - 180)).toFixed(2)}`);
  setText($('sg-m'), app.vib ? '떨림' : '멈춤');
  if ($('sg-l').dataset.n !== String(sim.led)) {
    $('sg-l').dataset.n = sim.led;
    $('sg-l').innerHTML = `<i class="led" style="background:${LED_CSS[sim.led]}"></i>${LED_NAMES[sim.led]}`;
  }
  const w = (c.width = c.clientWidth * 2), h = (c.height = 88), g = c.getContext('2d');
  g.strokeStyle = '#ffb547';
  g.lineWidth = 2.4;
  g.beginPath();
  app.wave.forEach((v, i) => {
    const x = (i / 150) * w, y = h / 2 + (v ? Math.sin(i * 2.1) * h * 0.4 : 0);
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  });
  g.stroke();
}

// ---------------------------------------------------------------- 랜턴 구조

function drawLabSide() {
  const p = PARTS.find((x) => x.key === app.part), box = (x, y, w, t, s) => `<rect x="${x}" y="${y}" width="${w}" height="42" rx="9" fill="#0d1a29" stroke="#2f6c84"/><text x="${x + w / 2}" y="${y + 18}" text-anchor="middle" fill="#ebeff6" font-size="12.5" font-weight="600">${t}</text><text x="${x + w / 2}" y="${y + 33}" text-anchor="middle" fill="#929db2" font-size="10.5">${s}</text>`;
  const wire = (d, id, color, label, x, y) => `<path id="${id}" d="${d}" fill="none" stroke="${color}" stroke-width="1.5" stroke-dasharray="4 4"/><circle r="3.4" fill="${color}"><animateMotion dur="1.8s" repeatCount="indefinite"><mpath href="#${id}"/></animateMotion></circle><text x="${x}" y="${y}" fill="${color}" font-size="10.5" text-anchor="middle">${label}</text>`;
  $('labside').innerHTML = `<h3 id="lab-name">${p.name}</h3><p id="lab-desc">${p.desc}</p>
    <h4>신호가 흐르는 길</h4>
    <svg viewBox="0 0 300 236" role="img" aria-label="웹캠에서 노트북으로 영상이 가고, 노트북과 ESP32가 신호를 주고받으며, ESP32가 진동 모터와 표시등을 움직인다">
      ${box(10, 12, 82, '웹캠', '1920×1080')}${box(190, 12, 100, '노트북', '판정과 안내')}${box(108, 104, 88, 'ESP32', 'USB 연결')}
      ${box(10, 182, 82, '자이로', 'MPU6050')}${box(108, 182, 88, '진동 모터', '떨림 3가지')}${box(212, 182, 78, '표시등', '색 4가지')}
      ${wire('M92 33 H190', 'w1', '#5fe4ff', '영상', 141, 26)}
      ${wire('M218 54 V116 H196', 'w2', '#ffb547', 'C 신호', 244, 92)}
      ${wire('M122 104 V72 H204 V54', 'w3', '#9fe8c4', 'Y 각도', 150, 66)}
      ${wire('M51 182 V125 H108', 'w4', '#9fe8c4', '회전', 72, 118)}
      ${wire('M152 146 V182', 'w5', '#ffb547', '', 0, 0)}${wire('M196 136 H251 V182', 'w6', '#ffb547', '', 0, 0)}
    </svg>
    <h4>신호 보내 보기</h4>
    <div class="tries"><button data-try="1">이상 발견 (짧게 두 번)</button><button data-try="2">빠진 곳 있음 (길게)</button><button data-try="aim">방향 안내 (끊어서)</button><button data-try="led">표시등 색 바꾸기</button></div>
    <p id="lab-try">단추를 누르면 모터가 떨리고 표시등 색이 바뀝니다.</p>`;
  for (const b of $('plist').querySelectorAll('button')) b.classList.toggle('on', b.dataset.part === app.part);
}
function selectPart(key) {
  app.part = key;
  const p = PARTS.find((x) => x.key === key);
  setText($('lab-name'), p.name);
  setText($('lab-desc'), p.desc);
  for (const b of $('plist').querySelectorAll('button')) b.classList.toggle('on', b.dataset.part === key);
}
$('labside').addEventListener('click', (e) => {
  const k = e.target.dataset?.try;
  if (!k) return;
  sound.unlock();
  if (k === 'led') {
    app.testLed = ((app.testLed ?? 0) + 1) % 5;
    setText($('lab-try'), `표시등: ${LED_NAMES[app.testLed]}. ${['시작 전입니다.', '점검 중입니다.', '빠진 곳이 있습니다.', '안 비춘 곳이 없습니다.', '노트북과 연결이 끊겼습니다.'][app.testLed]}`);
    selectPart('lamp');
  } else {
    if (k === 'aim') app.aimUntil = app.time + 2.6;
    else app.motor.buzz(+k, app.time);
    setText($('lab-try'), { 1: '짧게 두 번: 이상을 찾았습니다.', 2: '길게 한 번: 나가기 전에 빠진 곳이 있습니다.', aim: '끊어서 계속: 빠진 곳을 향할 때까지 떨립니다.' }[k]);
    selectPart('motor');
  }
});

// ---------------------------------------------------------------- 입력

const canvas = $('scene');
let press = null;
canvas.addEventListener('pointerdown', (e) => {
  sound.unlock();
  press = { x: e.clientX, y: e.clientY, moved: 0 };
  stage.held = true;
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch { /* 이미 뗀 손가락 */ }
});
canvas.addEventListener('pointermove', (e) => {
  if (stage.mode === 'room' && stage.view === 'eye' && app.mode === 'manual' && !me.trip) {
    me.aim(e.clientX, e.clientY);
    me.hold = false;
    if (press) press.moved += Math.hypot(e.movementX, e.movementY);
    return;
  }
  if (press) {
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    press.moved += Math.hypot(dx, dy);
    press.x = e.clientX;
    press.y = e.clientY;
    if (press.moved > 4) {
      stage.drag(dx, dy);
      $('t-auto').classList.toggle('on', stage.view === 'auto');
    }
  } else if (stage.mode === 'room') {
    app.hover = stage.pick(e.clientX, e.clientY)?.id || null;
    canvas.style.cursor = app.hover ? 'pointer' : '';
  }
});
const release = (e) => {
  if (press && press.moved < 5 && e.type === 'pointerup') {
    if (stage.mode === 'lab') {
      const part = stage.partAt(e.clientX, e.clientY);
      if (part) selectPart(part);
    } else choose(stage.pick(e.clientX, e.clientY));
  }
  press = null;
  stage.held = false;
  if (e.pointerType === 'touch') me.hold = true;
};
canvas.addEventListener('pointerleave', () => (me.hold = true));
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (stage.mode === 'room' && stage.view === 'eye') {
    if (app.mode === 'manual') me.walk(e.deltaY < 0 ? 1 : -1, 0, 9);
  } else {
    stage.zoom(Math.exp(clamp(e.deltaY, -120, 120) * 0.0011));
    $('t-auto').classList.toggle('on', stage.view === 'auto');
  }
}, { passive: false });

function choose(p) {
  if (!p) return;
  app.selected = app.selected === p.id && app.mode === 'auto' ? null : p.id;
  if (app.mode === 'manual' || app.mode === 'hand') me.go(p);
  drawBody(true);
}
$('labels').addEventListener('click', (e) => {
  const b = e.target.closest('.pt');
  if (!b) return;
  if (b.dataset.part) selectPart(b.dataset.part);
  else if (b.dataset.id === '0') {
    if (app.mode !== 'auto') me.go(DOOR);
  } else choose(BY_ID[b.dataset.id]);
});
for (const id of ['cells', 'body']) $(id).addEventListener('click', (e) => {
  const b = e.target.closest('[data-id]');
  if (b) choose(BY_ID[b.dataset.id]);
});
$('plist').addEventListener('click', (e) => e.target.dataset.part && selectPart(e.target.dataset.part));
$('tabs').addEventListener('click', (e) => {
  if (!e.target.dataset.tab) return;
  app.tab = e.target.dataset.tab;
  for (const b of $('tabs').children) b.classList.toggle('on', b === e.target);
  drawBody(true);
});
$('modes').addEventListener('click', (e) => e.target.dataset.mode && setMode(e.target.dataset.mode));
$('start').addEventListener('click', (e) => e.target.dataset.start && setMode(e.target.dataset.start));
const setPause = (v) => {
  app.paused = v;
  $('b-pause').classList.toggle('on', v);
  setText($('b-pause'), v ? '계속' : '멈춤');
  if (v) sound.hush();
};
const setSpeed = (v) => {
  app.speed = v;
  document.querySelectorAll('#speeds [data-speed]').forEach((b) => b.classList.toggle('on', +b.dataset.speed === v));
};
$('speeds').addEventListener('click', (e) => {
  if (e.target.dataset.speed) setSpeed(+e.target.dataset.speed);
  else if (e.target.id === 'b-pause') setPause(!app.paused);
  else if (e.target.id === 'b-loop') e.target.classList.toggle('on', (app.loop = !app.loop));
});
const again = () => {
  load();
  setPause(false);
  if (app.mode !== 'auto') setView('eye');
};
$('b-again').onclick = again;
$('b-random').onclick = randomize;
$('b-check').onclick = () => {
  if (sim.guide.phase === 'READY') hint('아직 점검을 시작하지 않았습니다. 출입구 표식을 1초쯤 비추세요.');
  else if (sim.guide.phase !== 'DONE') sim.guide.check(sim.t, sim.relative);
};
$('b-finish').onclick = () => {
  if (sim.guide.phase === 'READY') hint('아직 점검을 시작하지 않았습니다. 출입구 표식을 1초쯤 비추세요.');
  else sim.guide.finish();
};
function openReport() {
  setText($('rp-sub'), summary(sim));
  $('rp-body').replaceChildren(reportTable(sim, app.photos));
  $('report').classList.add('on');
  $('rp-close').focus();
}
const closeReport = () => $('report').classList.remove('on');
$('b-report').onclick = openReport;
$('rp-close').onclick = closeReport;
$('rp-save').onclick = () => saveReport(sim, app.photos);
$('report').addEventListener('click', (e) => e.target === $('report') && closeReport());

const toggles = {
  sound() {
    sound.on = !sound.on;
    $('t-sound').classList.toggle('on', sound.on);
    if (!sound.on) sound.hush();
  },
  labels() {
    overlay.showLabels = !overlay.showLabels;
    $('t-labels').classList.toggle('on', overlay.showLabels);
  },
  lights() {
    stage.lightsWant = stage.lightsWant ? 0 : 1;
    $('t-lights').classList.toggle('on', !!stage.lightsWant);
  },
  eye() {
    if (stage.mode === 'room') setView(stage.view === 'eye' ? (app.mode === 'auto' ? 'auto' : 'free') : 'eye');
  },
  auto() {
    if (stage.mode === 'room') setView(stage.view === 'auto' ? 'free' : 'auto');
  },
  hide() {
    document.body.classList.toggle('bare');
    $('t-hide').classList.toggle('on', document.body.classList.contains('bare'));
    layout();
  },
  full() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => hint('이 브라우저에서는 F11로 전체 화면을 켜세요.'));
  },
};
for (const [k, f] of Object.entries(toggles)) $(`t-${k}`).onclick = f;
$('r-power').oninput = (e) => {
  app.power = sim.power = e.target.value / 100;
  setText($('v-power'), `${e.target.value}%`);
};
$('r-trail').oninput = (e) => {
  app.trail = e.target.value / 100;
  setText($('v-trail'), `${e.target.value}%`);
};
$('r-explode').oninput = (e) => setExplode(e.target.value / 100);

const KEYS = { KeyM: 'sound', KeyT: 'labels', KeyL: 'lights', KeyV: 'eye', KeyC: 'auto', KeyH: 'hide', KeyF: 'full' };
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || document.body.classList.contains('intro')) return;
  if (e.code === 'Escape') return closeReport();
  if ($('report').classList.contains('on')) return;
  me.keys.add(e.code);
  if (/^Arrow/.test(e.code) && e.target.type !== 'range') e.preventDefault();
  if (e.repeat) return;
  if (KEYS[e.code]) toggles[KEYS[e.code]]();
  else if (e.code === 'Space' && e.target.tagName !== 'BUTTON') {
    e.preventDefault();
    if (app.mode === 'lab') setExplode(stage.explodeWant > 0.5 ? 0 : 1);
    else if (app.mode === 'auto') setPause(!app.paused);
  } else if (e.code === 'KeyN' && app.mode !== 'lab') randomize();
  else if (e.code === 'KeyR' && app.mode !== 'lab') again();
});
addEventListener('keyup', (e) => me.keys.delete(e.code));
addEventListener('blur', () => me.keys.clear());
const resize = () => {
  stage.resize();
  overlay.resize(Math.min(devicePixelRatio || 1, 2));
  layout();
};
addEventListener('resize', resize);

/** 카메라 속 위치(0~1) → 화면 위치. 팔을 조금만 움직여도 끝까지 닿게 넓힌다. */
const handAt = (p) => {
  const { left, right } = stage.pad, free = stage.w - left - right;
  return { x: left + free * (0.5 + (p.x - 0.5) * 1.35), y: stage.h * (0.5 + (p.y - 0.52) * 1.45) };
};
/** 손 모양을 랜턴의 움직임으로 옮긴다. */
function useHand(dt) {
  const h = hand.read(app.time);
  setText($('cam-t'), hand.state !== 'on' ? $('cam-t').textContent : !h ? '손을 화면에 보여 주세요' : { OPEN: '손바닥: 빛을 움직입니다', FIST: '주먹: 빛을 멈췄습니다', POINT: '검지: 갈 지점을 가리키세요', NONE: '손바닥을 활짝 펴 주세요' }[h.gesture]);
  drawCam();
  app.ghost = null;
  me.hold = h?.gesture !== 'OPEN';
  if (!h) return;
  const at = handAt(h);
  app.ghost = { ...at, gesture: h.gesture, k: 0 };
  if (h.gesture === 'OPEN' && !me.trip) me.aim(at.x, at.y);
  else if (h.gesture === 'POINT') {
    // 손끝은 손바닥보다 높이 있다. 그만큼 내려야 손을 편하게 든 채로 화면 전체를 가리킬 수 있다
    const tip = handAt({ x: h.tip.x, y: h.tip.y + 1.15 * h.size }), p = stage.pick(tip.x, tip.y, 80);
    app.dwell = p && p.id === app.dwellId ? app.dwell + dt : 0;
    app.dwellId = p?.id;
    app.ghost = { ...tip, gesture: 'POINT', k: clamp(app.dwell / 0.9, 0, 1) };
    app.hover = p?.id || null;
    if (p && app.dwell > 0.9 && !me.trip) {
      app.dwell = -1.5;
      me.go(p);
    }
  }
}
function drawCam() {
  const c = $('cam-fx'), w = (c.width = c.clientWidth * 2), h = (c.height = c.clientHeight * 2), g = c.getContext('2d');
  for (const { lm } of hand.list) {
    g.strokeStyle = '#8ff0ff';
    g.lineWidth = 3;
    for (const [a, b] of BONES) {
      g.beginPath();
      g.moveTo(lm[a].x * w, lm[a].y * h);
      g.lineTo(lm[b].x * w, lm[b].y * h);
      g.stroke();
    }
  }
}

// ---------------------------------------------------------------- 매 장면

/** 랜턴 시점의 카메라. */
function eyeView(pose) {
  const e = app.mode === 'auto' ? eyeAt(pose.pos, pose.yaw, pose.pitch) : eyeAt(me.pos, me.view, me.tilt), b = basis(e.yaw, e.pitch);
  return { pos: toWorld(e.pos), quat: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(toDir(b.right), toDir(b.down).negate(), toDir(b.fwd).negate())) };
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  stage.watch((now - last) / 1000);
  last = now;
  tick(dt);
}
function tick(dt) {
  app.time += dt;
  const lab = app.mode === 'lab', auto = app.mode === 'auto', run = !app.paused && !lab ? dt * (auto && !app.intro ? app.speed : 1) : 0;
  if (app.mode === 'hand') useHand(dt);
  if (app.mode !== 'auto' && !lab) me.step(dt);
  const scenes = sim.scenes;
  if (run && !app.endAt) sim.advance(run, me.pose());
  if (auto && !app.endAt && sim.t > scenario.walk.length) ended();
  if (sim.scenes !== scenes) stage.room.cover.add(sim.pose, basis(sim.pose.yaw, sim.pose.pitch).fwd, (sim.scenes - scenes) / Sim.FPS, sim.power);

  // 장면 사이도 부드럽게 보이도록 지금 시각의 자세로 그린다
  const pose = app.mode === 'auto' ? scenario.walk.at(sim.t + sim.acc) : { ...me.pose() };
  if (app.mode !== 'auto') pose.pitch += 0.25 * Math.sin(app.time * 1.7);
  const aim = lab ? app.time < (app.aimUntil || 0) : sim.guide.aiming;
  app.vib = (run > 0 || lab) && app.motor.on(lab ? app.time : sim.t, aim);
  sound.vibrate(app.vib);
  app.wave.push(app.vib ? 1 : 0);
  if (app.wave.length > 150) app.wave.shift();
  stage.place(pose, dt, { power: app.power, shake: app.vib ? 1 : 0, time: app.time });
  const events = sim.events.splice(0);
  if (events.length) {
    stage.webcam.updateMatrixWorld();
    for (const e of events) handle(e);
  }
  const led = lab ? app.testLed ?? 1 : sim.led;
  stage.lantern.setLed(led, app.time);
  stage.big.setLed(led, app.time);
  if (lab) {
    stage.big.setGlow(0.5);
    const m = stage.big.parts.motor.group.position, h = stage.big.parts.handle.group.position;
    if (app.vib) for (const v of [m, h]) v.x += Math.sin(app.time * 200) * 0.004;
  }
  if (!lab) updateMarks();
  stage.tour = app.intro;
  stage.moveCamera(dt, sim, eyeView(pose));
  stage.camera.updateMatrixWorld();

  const r = $('pip-fx').getBoundingClientRect(), pip = r.width && !lab && !app.intro ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
  stage.render(dt, app.time, { pip, light: app.trail });
  overlay.draw(stage, sim, app.time, {
    selected: app.selected, hover: app.hover, lab: lab ? app : null, pip: pip && { canvas: $('pip-fx'), pose: sim.pose },
    hand: app.mode === 'hand' && app.ghost && hand.list.length ? { ...app.ghost, lm: hand.list[0].lm, aspect: hand.aspect, bones: BONES } : null,
  });
  if (!lab) {
    drawPanel();
    if (app.tab === 'link') drawSignals();
    drawBody();
  }
  $('say').classList.toggle('on', app.time < app.saidUntil && !lab);
  $('hint').classList.toggle('on', performance.now() < (app.hintUntil || 0));
  const showBuzz = !lab && !app.intro && (app.time < app.buzzUntil || aim);
  $('buzz').classList.toggle('on', showBuzz);
  $('buzz').classList.toggle('live', app.vib);
  if (showBuzz) setText($('buzz').lastChild, app.time < app.buzzUntil ? `진동 · ${app.buzzText}` : `${josa(directionWord(sim.relative(sim.guide.target)), '으로', '로')} 도세요 · ${sim.guide.target.id}번 ${sim.guide.target.name}`);
  if (app.endAt && auto && !app.paused && app.time > app.endAt + (app.intro ? 2 : 10) && !$('report').classList.contains('on')) {
    if (app.intro) load();
    else if (app.loop) randomize();
  }
  if (app.reportAt && app.time > app.reportAt) {
    app.reportAt = 0;
    if (app.mode !== 'auto' && sim.guide.phase === 'DONE') openReport();
  }
}
/** 자동 시연의 길이 끝났다. */
function ended() {
  app.endAt = app.time;
  if (sim.guide.phase !== 'DONE') sim.guide.finish(); // 랜턴을 어둡게 해 두면 다 못 채운 채 끝난다
  if (!app.intro && !app.loop) hint("'점검표'에서 결과와 사진을 볼 수 있습니다. '임의로 만들기'를 누르면 이상과 빠뜨리는 곳이 바뀝니다.", 9);
}
/** 지점 고리와 발밑 화살표. */
function updateMarks() {
  const g = sim.guide, focus = sim.focus();
  for (const r of Object.values(sim.judge.records)) {
    const st = shown(sim, r), id = r.point.id, bad = r.anomalies.length > 0, live = focus?.id === id;
    stage.rings.set(id, {
      color: bad ? COLORS.bad : live && !r.done ? (focus.reason ? COLORS.FAST : '#fff0cf') : COLORS[st], progress: clamp(r.lit / CFG.need, 0, 1),
      dash: st === 'WAIT' || st === 'MISSED' ? 1 : 0, hot: bad || live || app.selected === id ? 1 : 0, pulse: g.target?.id === id ? 1 : st === 'MISSED' || st === 'FAST' ? 0.5 : 0,
      on: (stage.view === 'eye' ? 0.5 : live || bad || g.phase !== 'INSPECT' ? 1 : 0.55) * (stage.room.side?.[r.point.wall] === false && !live ? 0.5 : 1),
    });
  }
  const rel = g.target ? sim.relative(g.target) : 0;
  stage.compass.update(stage.person.pos, sim.pose.yaw, rel, g.phase === 'RELIGHT', !g.aiming);
}

load();
setSpeed(params.has('speed') ? +params.get('speed') || 1 : 1);
resize();
document.body.classList.add('auto');
if (params.has('q')) {
  stage.locked = true;
  stage.level = clamp(+params.get('q') || 0, 0, 3);
  resize();
}
if (params.get('mode') && HELP[params.get('mode')]) setMode(params.get('mode'));
requestAnimationFrame(frame);
globalThis.cracktern = { app, stage, me, hand, overlay, tick, setMode, setView, load, randomize, openReport, get sim() { return sim; } };
