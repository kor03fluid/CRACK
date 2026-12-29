// 시연 화면의 점검을 화면 없이 돌려 장면마다의 측정값과 안내를 적는다. tests/test_demo.py가 읽어
// 같은 측정값을 실제 프로그램에 넣고, 같은 때에 같은 말을 하는지 비교한다.
// 사용: node demo/test/trace.mjs <임의 점검 수> <마구 움직인 점검 수>
import { POINTS, BY_ID, DOOR, ANOMALIES, REASONS, AXES, CFG, ROOM, MARKER_BITS } from '../src/data.js';
import { Sim, PHASES, planScenario, randomScenario, standAt, directionWord, josa, random, lerp, wrap, clamp } from '../src/logic.js';

/** 사람이 아무렇게나 움직인 점검: 너무 멀리, 비스듬히, 어둡게, 빠르게도 비춘다. */
function wander(seed) {
  const rng = random(seed), able = POINTS.filter((p) => p.anomalies.length), anomalies = {};
  for (const p of able) if (rng() < 0.6) anomalies[p.id] = p.anomalies[Math.floor(rng() * p.anomalies.length)];
  const stops = [{ ...standAt(DOOR), t: 0 }, { ...standAt(DOOR), t: 1.4 }];
  for (let t = 1.4; t < 75; ) {
    const p = rng() < 0.16 ? DOOR : POINTS[Math.floor(rng() * POINTS.length)];
    const near = p.id && rng() < 0.7, s = standAt(p, near ? undefined : 25 + 200 * rng(), near ? 0 : (rng() - 0.5) * 70);
    const last = stops[stops.length - 1];
    s.yaw = last.yaw + wrap(s.yaw - last.yaw + (near ? 0 : (rng() - 0.5) * 16));
    stops.push({ ...s, t: (t += 0.3 + 1.6 * rng()) });
    stops.push({ ...s, t: (t += 0.1 + 2.4 * rng()) });
  }
  const at = (t) => {
    const i = Math.max(1, stops.findIndex((s) => s.t >= t)), a = stops[i - 1], b = stops[i], k = clamp((t - a.t) / Math.max(b.t - a.t, 1e-6), 0, 1);
    return { pos: a.pos.map((v, n) => lerp(v, b.pos[n], k)), yaw: lerp(a.yaw, b.yaw, k), pitch: lerp(a.pitch, b.pitch, k) };
  };
  const press = {}; // 화면의 단추
  if (rng() < 0.6) press[Math.floor(rng() * 1000)] = 'check';
  if (rng() < 0.4) press[Math.floor(400 + rng() * 700)] = 'finish';
  return { scenario: { seed, name: '마구 움직임', anomalies }, manual: true, at, press, scenes: 75 * Sim.FPS, power: rng() < 0.3 ? 0.35 + rng() * 0.5 : 1 };
}

function run({ scenario, manual = false, at, press = {}, scenes, power = 1 }) {
  const sim = new Sim(scenario, { manual }), log = [], events = [], find = sim.finder.update;
  sim.power = power;
  let hits = null;
  sim.finder.update = function (t, measures) { // 모델이 이 장면에서 찾은 것
    const due = t >= this.next && measures.some((m) => !m.reason), out = find.call(this, t, measures);
    if (due) hits = Object.fromEntries(measures.filter((m) => !m.reason).map((m) => [m.id, this.votes[m.id].at(-1)]));
    return out;
  };
  for (let i = 0; i < scenes; i++) {
    const active = sim.guide.phase === 'INSPECT' || sim.guide.phase === 'RELIGHT';
    if (press[i] === 'check' && active) sim.guide.check(sim.t, sim.relative);
    if (press[i] === 'finish' && active) sim.guide.finish();
    hits = null;
    const before = sim.pose;
    sim.advance(1 / Sim.FPS, at?.(i / Sim.FPS));
    if (sim.pose === before) throw new Error('장면이 하나씩 넘어가지 않음');
    log.push({
      t: sim.t, door: sim.doorLit(), press: active ? press[i] : undefined, hits, aiming: sim.guide.aiming, led: sim.led,
      turn: Object.fromEntries(POINTS.map((p) => [p.id, sim.relative(p)])),
      measures: sim.measures.map(({ id, distance, visible, brightness, glare, sharpness, reason }) => ({ id, distance, visible, brightness, glare, sharpness, reason })),
    });
    for (const { type, text, pattern, phase, id, cls } of sim.events.splice(0)) events.push({ scene: i, type, text, pattern, phase, id, cls });
  }
  const records = Object.values(sim.judge.records).map((r) => ({ id: r.point.id, state: r.state, seconds: r.seconds, why: r.why, relit: r.relit, anomalies: r.anomalies.map((a) => a.cls) }));
  return { name: `${scenario.name} ${scenario.seed}`, scenes: log, events, records };
}

const [, , random_ = 6, wander_ = 10] = process.argv, plan = planScenario();
const whole = (s) => ({ scenario: s, scenes: Math.ceil((s.walk.length + 1) * Sim.FPS) });
const runs = [whole(plan)];
for (let i = 0; i < random_; i++) runs.push(whole(randomScenario(1000 + i)));
for (let i = 0; i < wander_; i++) runs.push(wander(500 + i));
const words = ['배관', '밸브', '덮개', '벽', '바닥'].map((w) => [w, josa(w, '을', '를'), josa(w, '은', '는')]);
process.stdout.write(JSON.stringify({
  room: ROOM, door: DOOR, points: POINTS, axes: AXES, cfg: CFG, anomalies: ANOMALIES, reasons: REASONS, phases: PHASES, bits: MARKER_BITS,
  directions: Array.from({ length: 145 }, (_, i) => [i * 5 - 360, directionWord(i * 5 - 360)]), words, runs: runs.map(run),
}));
