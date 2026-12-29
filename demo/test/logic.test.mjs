// 화면 없이 점검 흐름을 시험한다. 실행: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { POINTS, BY_ID, DOOR, ANOMALIES, CFG } from '../src/data.js';
import { Sim, Judge, Finder, Motor, BUZZ, planScenario, randomScenario, check, standAt, findMarker, measure, directionWord, josa } from '../src/logic.js';

const at = (id, dist, off, opt = {}) => ({ ...standAt(BY_ID[id], dist, off), speed: 0, ...opt });
const look = (pose, id, power = 1) => {
  const m = findMarker(pose, BY_ID[id], power);
  return m && measure(pose, BY_ID[id], m, power);
};
const play = (scenario) => {
  const sim = new Sim(scenario), log = [];
  while (sim.t < scenario.walk.length + 1) {
    sim.advance(1 / Sim.FPS);
    log.push(...sim.events.splice(0));
  }
  return { sim, log, said: log.filter((e) => e.type === 'say').map((e) => e.text) };
};

test('기본 시연: 기획서의 순서대로 흘러간다', () => {
  const { sim, log, said } = play(planScenario());
  assert.deepEqual(log.filter((e) => e.type === 'phase').map((e) => e.phase), ['INSPECT', 'RELIGHT', 'DONE']);
  assert.equal(said[0], '점검을 시작합니다. 10곳입니다.');
  assert.deepEqual(log.filter((e) => e.type === 'anomaly').map((e) => `${e.id} ${e.cls}`), ['4 cover_open', '5 rust', '6 crack', '9 hole', '10 water']);
  assert.ok(said.includes('더 가까이 비춰 주세요.') && said.includes('빛이 반사됩니다. 다른 각도로 비춰 주세요.'));
  assert.ok(said.includes('3번 밸브는 너무 빨리 지나갔습니다. 왼쪽 뒤 배관을 안 비췄습니다.'));
  assert.equal(said.at(-1), '안 비춘 곳이 없습니다.');
  assert.deepEqual(Object.values(sim.judge.records).filter((r) => r.relit).map((r) => r.point.id), [3, 8]);
  assert.ok(Object.values(sim.judge.records).every((r) => r.done && r.lit >= CFG.need - 1e-6));
});

test('진동: 이상은 짧게 두 번, 빠진 곳은 길게 한 번', () => {
  const { log } = play(planScenario()), of = (p) => log.filter((e) => e.type === 'buzz' && e.pattern === p).length;
  assert.deepEqual([of(BUZZ.twice), of(BUZZ.long)], [5, 1]);
  const pulses = (pattern, aim, secs) => {
    const m = new Motor(), out = [];
    if (pattern) m.buzz(pattern, 0);
    for (let t = 0, was = false; t < secs; t += 0.01) {
      const on = m.on(t, aim);
      if (on && !was) out.push(0);
      if (on) out[out.length - 1] += 0.01;
      was = on;
    }
    return out.map((v) => +v.toFixed(1));
  };
  assert.deepEqual(pulses(BUZZ.twice, false, 2), [0.1, 0.1]);
  assert.deepEqual(pulses(BUZZ.long, false, 2), [1]);
  assert.deepEqual(pulses(0, true, 2), [0.2, 0.2, 0.2, 0.2]);
  assert.deepEqual(pulses(0, false, 2), []);
});

test('임의 점검: 정한 곳만 빠지고, 숨긴 이상을 모두 찾고, 매번 다르다', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    const s = randomScenario(seed * 7), r = check(s), n = Object.keys(s.anomalies).length;
    assert.ok(r.ok, `${s.seed}: ${JSON.stringify(r.left)} ${r.want}`);
    assert.equal(s.name, '임의 점검');
    assert.ok(n >= 3 && n <= 6 && s.skip.length >= 1);
    for (const [id, cls] of Object.entries(s.anomalies)) assert.ok(BY_ID[id].anomalies.includes(cls));
    seen.add(JSON.stringify([s.anomalies, s.skip, s.fast]));
  }
  assert.equal(seen.size, 60);
});

test('비췄다고 사람이 확인한 것은 아니므로 정상이라고 말하지 않는다', () => {
  const said = new Set(play(planScenario()).said);
  for (let seed = 1; seed <= 8; seed++) for (const s of play(randomScenario(seed)).said) said.add(s);
  for (const s of said) assert.doesNotMatch(s, /정상|이상 없|다 봤|완료|안전/);
});

test('권하는 자리에 서면 모든 지점이 기준을 통과한다', () => {
  for (const p of POINTS) {
    const m = look(at(p.id), p.id);
    assert.equal(m?.reason, null, `${p.id}번 ${JSON.stringify(m)}`);
  }
});

test('판정: 멀거나, 어둡거나, 반사되거나, 흔들리면 비춘 시간에 넣지 않는다', () => {
  assert.equal(look(at(5, 240), 5).reason, 'far');
  assert.equal(look(at(6, 60), 6).reason, 'far'); // 균열은 40cm 안에서만
  assert.equal(look(at(6, 33), 6).reason, null);
  assert.equal(look(at(3), 3, 0.4).reason, 'dark');
  assert.equal(look(at(7, 48, 17), 7).reason, 'glare');
  assert.equal(look(at(7, 98, -12), 7).reason, null);
  assert.equal(look(at(5, 98, 0, { speed: 0.5 }), 5).reason, 'blur');
  assert.equal(look(at(5), 5, 0), undefined ?? null); // 랜턴을 끄면 표식도 안 보인다
  assert.equal(look(at(5), 2), null); // 등 뒤의 지점은 재지 않는다
});

test('비춘 시간: 이어진 장면만 더하고, 나눠 비춰도 합친다', () => {
  const j = new Judge(), good = [{ id: 1, reason: null }], bad = [{ id: 1, reason: 'dark' }], r = j.records[1];
  j.update(0, good);
  assert.equal(r.lit, 0); // 한 장면만으로는 시간이 없다
  j.update(0.2, good);
  j.update(0.6, good); // 0.4초 비었으면 세지 않는다
  assert.ok(Math.abs(r.lit - 0.2) < 1e-9);
  j.update(0.7, bad);
  j.update(0.8, good); // 사이에 기준 미달 장면이 끼어도 세지 않는다
  assert.ok(Math.abs(r.lit - 0.2) < 1e-9);
  assert.equal(r.state, 'FAST');
  assert.equal(r.why, '0.2초만 비춤');
  let filled = [];
  for (let t = 5; !filled.length; t += 0.1) filled = j.update(t, good);
  assert.deepEqual([filled, r.state, r.seconds], [[1], 'LIT', '1.0']);
  assert.equal(j.leftovers().length, 9);
});

test('이상 찾기: 5장면 가운데 3장면에서 보일 때만 한 번 알린다', () => {
  const run = (rolls) => {
    const f = new Finder({ 5: 'rust' }, () => rolls.shift() ?? 0.99), out = [];
    for (let i = 0; rolls.length; i++) out.push(...f.update(i * 0.2, [{ id: 5, reason: null }, { id: 6, reason: null }]).map((a) => [i, a.id, a.cls]));
    return out;
  };
  const hit = [0.1, 0.5], miss = [0.9];
  assert.deepEqual(run([hit, miss, miss, hit, miss, miss, hit, miss].flat()), []);
  assert.deepEqual(run([hit, miss, hit, miss, hit, hit, hit].flat()), [[4, 5, 'rust']]);
});

test('방향과 조사', () => {
  assert.deepEqual([0, 45, 90, 180, -135, -45, 359].map(directionWord), ['앞', '오른쪽 앞', '오른쪽', '뒤', '왼쪽 뒤', '왼쪽 앞', '앞']);
  assert.deepEqual([josa('배관', '을', '를'), josa('밸브', '을', '를'), josa('바닥 배수구', '은', '는')], ['배관을', '밸브를', '바닥 배수구는']);
  assert.ok(Object.values(ANOMALIES).every((a) => a.label && a.say && a.act));
  assert.equal(findMarker(at(1), DOOR), null);
});

test('나눠 주는 파일이 지금 소스로 만든 것과 같다', () => {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cracktern-')), 'demo.html');
  execFileSync(process.execPath, [path.join(root, 'build.mjs'), tmp]);
  const [a, b] = [tmp, path.join(root, '../release/Cracktern-demo.html')].map((f) => fs.readFileSync(f, 'utf8'));
  fs.rmSync(path.dirname(tmp), { recursive: true });
  assert.ok(a === b, 'npm run build를 다시 하세요');
});
