// 점검표. 화면에 보여 주고, 사진까지 담은 HTML 파일 하나로 저장한다.
import { ANOMALIES } from './data.js';
import { NAMES, shown } from './overlay.js';

export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function summary(sim) {
  const rs = Object.values(sim.judge.records), left = rs.filter((r) => !r.done).length, bad = rs.filter((r) => r.anomalies.length).length;
  const going = sim.guide.phase === 'READY' || sim.guide.phase === 'INSPECT'; // 나가기 전 확인을 하기 전에는 아직 빠진 것이 아니다
  const state = !left ? '안 비춘 곳이 없습니다.' : going ? `점검 중입니다. ${rs.length}곳 가운데 ${rs.length - left}곳을 비췄습니다.` : `${rs.length}곳 가운데 ${left}곳이 빠졌습니다.`;
  return `${state} 이상 ${bad}곳 · 점검 시간 ${clock(sim.t)} · ${sim.scenario.name}`;
}

export function reportTable(sim, photos) {
  const table = document.createElement('table');
  table.innerHTML = '<thead><tr><th>지점</th><th>결과</th><th>비춘 시간</th><th>찾은 이상</th><th>사진</th></tr></thead>';
  const body = table.createTBody();
  for (const r of Object.values(sim.judge.records)) {
    const tr = body.insertRow(), cell = (text, cls = '') => Object.assign(tr.insertCell(), { textContent: text, className: cls });
    cell(`${r.point.id}. ${r.point.name}`);
    const st = shown(sim, r);
    cell(r.done ? (r.relit ? '비춤 (안내 뒤 다시 비춤)' : '비춤') : st === 'WAIT' ? NAMES.WAIT : `${NAMES[st]} · ${r.why}`, r.done || st === 'WAIT' ? '' : 'bad');
    cell(`${r.seconds}초`);
    const a = r.anomalies[0];
    cell(a ? `${ANOMALIES[a.cls].label} (${Math.round(a.score * 100)}%)` : '-', a ? 'bad' : 'none');
    const src = photos[`${r.point.id} bad`] || photos[r.point.id], pic = tr.insertCell();
    if (src) pic.append(Object.assign(new Image(), { src, alt: `${r.point.name} 판정 사진` }));
    else Object.assign(pic, { textContent: '-', className: 'none' });
  }
  return table;
}

export function saveReport(sim, photos) {
  const doc = document.implementation.createHTMLDocument('Cracktern 점검표 (모의)');
  doc.documentElement.lang = 'ko';
  const style = doc.createElement('style');
  style.textContent = 'body{font:15px/1.5 "Malgun Gothic",sans-serif;max-width:900px;margin:32px auto;padding:0 16px;color:#16202b}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px;border-bottom:1px solid #d5dce3}img{width:180px;display:block;border-radius:6px}.bad{color:#b3202e;font-weight:600}small{color:#5a6775}@media print{body{margin:0}}';
  const meta = doc.createElement('meta');
  meta.setAttribute('charset', 'utf-8');
  doc.head.prepend(meta);
  doc.head.append(style);
  const add = (tag, text) => doc.body.appendChild(Object.assign(doc.createElement(tag), { textContent: text }));
  add('h1', 'Cracktern 점검표 (모의)');
  add('p', summary(sim));
  doc.body.append(doc.importNode(reportTable(sim, photos), true));
  add('p', '시연용으로 만든 값이며 실제 점검 결과가 아닙니다. 비췄다고 해서 사람이 확인한 것은 아닙니다.');
  const url = URL.createObjectURL(new Blob([`<!doctype html>${doc.documentElement.outerHTML}`], { type: 'text/html' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `cracktern-report-${sim.scenario.seed}.html` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
