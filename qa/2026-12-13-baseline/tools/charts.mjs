// Turns the raw QA JSON into static SVG charts (GitHub renders them inline; hover a dot when the SVG is opened directly).
// Run: node qa/2026-12-13-baseline/tools/charts.mjs <raw-prefix> [label]
//   e.g. node .../charts.mjs qa/2026-12-13-baseline/raw/headed-2026-12-13T20-50-00-000Z "Chrome 158, headed, MacBook Pro speakers"
import fs from 'node:fs'; import path from 'node:path';
const [prefix, label = ''] = process.argv.slice(2);
const read = n => { const f = `${prefix}-${n}.json`; return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
const outDir = path.join(path.dirname(prefix), '..', 'charts'); fs.mkdirSync(outDir, { recursive: true });
const tagName = path.basename(prefix);
const FRAME = 1000 / 60;
const C = { ink: '#191919', mute: '#666666', grid: '#e4e4e4', s1: '#257de0', s2: '#f47230', bad: '#c62828', ok: '#1b7f3b', band: '#257de0' };
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="12"><rect width="${w}" height="${h}" fill="#fff"/>${body}</svg>`;
const write = (n, s) => { const f = path.join(outDir, `${tagName}-${n}.svg`); fs.writeFileSync(f, s); console.log('wrote', f); };

// ---- 1. per-click offset, per case, every run (strip chart) ----
const suite = read('suite');
if (suite) {
  const names = suite.suites[0].cases.filter(c => !c.expectFail).map(c => c.name);
  const W = 900, rowH = 34, top = 70, left = 260, right = 40, H = top + names.length * rowH + 60;
  const lo = -20, hi = 20, x = v => left + (v - lo) / (hi - lo) * (W - left - right);
  let b = `<text x="16" y="24" font-size="16" font-weight="600" fill="${C.ink}">Picture minus sound per click, by the browser's own output clock</text>`;
  b += `<text x="16" y="44" fill="${C.mute}">${esc(label)} · ${suite.suites.length} runs · positive = picture late · shaded: ±8.3 ms (mean limit), lines: ±16.7 ms (per-click limit)</text>`;
  b += `<rect x="${x(-FRAME / 2)}" y="${top - 10}" width="${x(FRAME / 2) - x(-FRAME / 2)}" height="${names.length * rowH}" fill="${C.band}" opacity="0.08"/>`;
  for (const v of [-FRAME, FRAME]) b += `<line x1="${x(v)}" x2="${x(v)}" y1="${top - 10}" y2="${top - 10 + names.length * rowH}" stroke="${C.bad}" stroke-dasharray="4 3"/>`;
  for (let v = lo; v <= hi; v += 5) { b += `<line x1="${x(v)}" x2="${x(v)}" y1="${top - 10}" y2="${top - 10 + names.length * rowH}" stroke="${v === 0 ? '#999' : C.grid}"/><text x="${x(v)}" y="${top + names.length * rowH + 6}" text-anchor="middle" fill="${C.mute}">${v > 0 ? '+' : ''}${v}</text>`; }
  b += `<text x="${(left + W - right) / 2}" y="${top + names.length * rowH + 26}" text-anchor="middle" fill="${C.mute}">ms</text>`;
  names.forEach((n, i) => {
    const y = top + i * rowH + rowH / 2 - 10;
    b += `<text x="${left - 10}" y="${y + 4}" text-anchor="end" fill="${C.ink}">${esc(n)}</text>`;
    suite.suites.forEach((s, ri) => {
      const c = s.cases.find(c => c.name === n);
      c.offs.forEach((o, j) => { const cx = Math.max(lo, Math.min(hi, o)); b += `<circle cx="${x(cx)}" cy="${y + (ri - (suite.suites.length - 1) / 2) * 9}" r="4" fill="${ri ? C.s2 : C.s1}" stroke="#fff" stroke-width="1.5"><title>${esc(n)} run ${ri + 1} click ${j + 1}: ${o.toFixed(2)} ms</title></circle>`; });
      if (c.mean != null) b += `<line x1="${x(c.mean)}" x2="${x(c.mean)}" y1="${y + (ri - (suite.suites.length - 1) / 2) * 9 - 6}" y2="${y + (ri - (suite.suites.length - 1) / 2) * 9 + 6}" stroke="${C.ink}" stroke-width="2"><title>mean ${c.mean.toFixed(2)} ms</title></line>`;
    });
  });
  suite.suites.forEach((s, ri) => { b += `<circle cx="${W - 180 + ri * 80}" cy="58" r="4" fill="${ri ? C.s2 : C.s1}"/><text x="${W - 172 + ri * 80}" y="62" fill="${C.ink}">run ${ri + 1}</text>`; });
  write('per-click', svg(W, H, b));

  // controls: separate chart because they sit 100+ ms away
  const ctl = suite.suites[0].cases.filter(c => c.expectFail).map(c => c.name);
  const W2 = 900, H2 = 70 + ctl.length * 34 + 60, lo2 = -160, hi2 = 20, x2 = v => left + (v - lo2) / (hi2 - lo2) * (W2 - left - right);
  let b2 = `<text x="16" y="24" font-size="16" font-weight="600" fill="${C.ink}">Negative controls: deliberate timing mistakes must show the picture early</text>`;
  b2 += `<text x="16" y="44" fill="${C.mute}">${esc(label)} · dashed line: the −80 ms "caught" limit (ignore-all also subtracts the reported output latency)</text>`;
  b2 += `<line x1="${x2(-80)}" x2="${x2(-80)}" y1="60" y2="${60 + ctl.length * 34}" stroke="${C.bad}" stroke-dasharray="4 3"/>`;
  for (let v = lo2; v <= hi2; v += 20) b2 += `<line x1="${x2(v)}" x2="${x2(v)}" y1="60" y2="${60 + ctl.length * 34}" stroke="${v === 0 ? '#999' : C.grid}"/><text x="${x2(v)}" y="${70 + ctl.length * 34 + 6}" text-anchor="middle" fill="${C.mute}">${v}</text>`;
  ctl.forEach((n, i) => { const y = 60 + i * 34 + 17; b2 += `<text x="${left - 10}" y="${y + 4}" text-anchor="end" fill="${C.ink}">${esc(n)}</text>`;
    suite.suites.forEach((s, ri) => s.cases.find(c => c.name === n).offs.forEach(o => { b2 += `<circle cx="${x2(o)}" cy="${y + (ri - 0.5) * 9}" r="4" fill="${ri ? C.s2 : C.s1}" stroke="#fff" stroke-width="1.5"><title>${o.toFixed(1)} ms</title></circle>`; })); });
  write('controls', svg(W2, H2, b2));
}

// ---- 2. mutation sweep: injected picture error vs what the suite measured ----
const mut = read('mutation');
if (mut) {
  const W = 900, H = 520, L = 80, R = 300, T = 70, B = 60, lo = -30, hi = 30;
  const x = v => L + (v - lo) / (hi - lo) * (W - L - R), y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  let b = `<text x="16" y="24" font-size="16" font-weight="600" fill="${C.ink}">Can the suite see a timing error? Injected error vs measured mean</text>`;
  b += `<text x="16" y="44" fill="${C.mute}">${esc(label)} · case "Gain 100%, no effects" · shaded: ±8.3 ms mean limit · filled = suite passed, ring = suite failed</text>`;
  b += `<rect x="${L}" y="${y(FRAME / 2)}" width="${W - L - R}" height="${y(-FRAME / 2) - y(FRAME / 2)}" fill="${C.band}" opacity="0.08"/>`;
  for (let v = lo; v <= hi; v += 10) { b += `<line x1="${x(v)}" x2="${x(v)}" y1="${T}" y2="${H - B}" stroke="${C.grid}"/><text x="${x(v)}" y="${H - B + 18}" text-anchor="middle" fill="${C.mute}">${v > 0 ? '+' : ''}${v}</text>`;
    b += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${C.grid}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" fill="${C.mute}">${v > 0 ? '+' : ''}${v}</text>`; }
  b += `<text x="${(L + W - R) / 2}" y="${H - 16}" text-anchor="middle" fill="${C.mute}">injected error, ms (positive = picture made late)</text>`;
  b += `<text x="20" y="${(T + H - B) / 2}" transform="rotate(-90 20 ${(T + H - B) / 2})" text-anchor="middle" fill="${C.mute}">measured mean, ms</text>`;
  const base = suite ? suite.suites.map(s => s.cases.find(c => c.name === 'Gain 100%, no effects').mean) : [];
  const b0 = base.length ? base.reduce((a, v) => a + v, 0) / base.length : 0;
  b += `<line x1="${x(lo)}" y1="${y(lo + b0)}" x2="${x(hi)}" y2="${y(hi + b0)}" stroke="#999" stroke-dasharray="2 3"><title>expected if the suite sees the full error: baseline ${b0.toFixed(1)} + error</title></line>`;
  const pts = [...base.map(m => ({ e: 0, m, pass: true, label: 'no error (suite runs)' })),
    ...mut.filter(m => m.label.startsWith('B')).map(m => ({ e: +m.label.match(/shifted ([+-]?\d+)/)[1], m: m.mean, pass: m.pass, label: m.label }))];
  for (const p of pts) b += `<circle cx="${x(p.e)}" cy="${y(Math.max(lo, Math.min(hi, p.m)))}" r="6" fill="${p.pass ? C.s1 : '#fff'}" stroke="${p.pass ? '#fff' : C.bad}" stroke-width="2.5"><title>${esc(p.label)}: mean ${p.m?.toFixed(1)} ms, ${p.pass ? 'PASS' : 'FAIL'}</title></circle>`;
  // A and C as labelled points at the side
  let ly = T + 10;
  b += `<text x="${W - R + 20}" y="${ly}" font-weight="600" fill="${C.ink}">Other mutations</text>`;
  for (const m of mut.filter(m => !m.label.startsWith('B'))) {
    ly += 22; b += `<text x="${W - R + 20}" y="${ly}" fill="${m.pass ? C.bad : C.ok}" font-weight="600">${m.pass ? 'NOT caught (passed)' : 'caught (failed)'}</text>`;
    const words = m.label.split(' '); let line = ''; for (const w of words) { if ((line + w).length > 42) { ly += 16; b += `<text x="${W - R + 20}" y="${ly}" fill="${C.ink}">${esc(line)}</text>`; line = ''; } line += w + ' '; }
    ly += 16; b += `<text x="${W - R + 20}" y="${ly}" fill="${C.ink}">${esc(line)}</text>`;
    ly += 16; b += `<text x="${W - R + 20}" y="${ly}" fill="${C.mute}">measured mean ${m.mean?.toFixed(1)} ms</text>`; ly += 8;
  }
  write('mutation', svg(W, H, b));
}

// ---- 3. microphone round trip vs the browser's reported output latency ----
const mic = read('mic');
if (mic) {
  const r = mic.rtt.filter(v => v.rttMs != null), W = 900, H = 420, L = 80, R = 40, T = 70, B = 60, hi = Math.ceil(Math.max(...r.map(v => v.rttMs), (mic.trackStats?.latency || 0) + 40) / 10) * 10 + 10;
  const x = i => L + (i + 0.5) / mic.rtt.length * (W - L - R), y = v => T + (hi - v) / hi * (H - T - B);
  let b = `<text x="16" y="24" font-size="16" font-weight="600" fill="${C.ink}">Microphone loopback: speaker-to-mic round trip per click (independent of getOutputTimestamp)</text>`;
  b += `<text x="16" y="44" fill="${C.mute}">${esc(label)} · blue dot = measured round trip · gray bar = browser-reported output latency</text>`;
  const inMs = mic.trackStats && mic.trackStats.latency, medOut = mic.rtt.map(v => v.reportedOutMs).sort((a, b) => a - b)[mic.rtt.length >> 1];
  if (inMs) { const yy = T + (hi - (medOut + inMs)) / hi * (H - T - B); b += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="${C.bad}" stroke-dasharray="5 4"/><text x="${W - R}" y="${yy - 6}" text-anchor="end" fill="${C.ink}">browser-reported output ${medOut.toFixed(1)} + input ${inMs.toFixed(1)} = ${(medOut + inMs).toFixed(1)} ms</text>`; }
  for (let v = 0; v <= hi; v += 10) b += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${C.grid}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" fill="${C.mute}">${v}</text>`;
  const bw = (W - L - R) / mic.rtt.length - 6;
  mic.rtt.forEach((v, i) => { b += `<rect x="${x(i) - bw / 2}" y="${y(v.reportedOutMs)}" width="${bw}" height="${y(0) - y(v.reportedOutMs)}" fill="#cfcfcf" rx="2"><title>reported output ${v.reportedOutMs.toFixed(1)} ms</title></rect>`;
    if (v.rttMs != null) b += `<circle cx="${x(i)}" cy="${y(v.rttMs)}" r="5" fill="${C.s1}" stroke="#fff" stroke-width="1.5"><title>click ${i + 1}: round trip ${v.rttMs.toFixed(2)} ms</title></circle>`;
    else b += `<text x="${x(i)}" y="${y(hi) + 12}" text-anchor="middle" fill="${C.bad}">miss</text>`; });
  b += `<text x="20" y="${(T + H - B) / 2}" transform="rotate(-90 20 ${(T + H - B) / 2})" text-anchor="middle" fill="${C.mute}">ms</text><text x="${(L + W - R) / 2}" y="${H - 20}" text-anchor="middle" fill="${C.mute}">click</text>`;
  write('mic', svg(W, H, b));
}

// ---- 4. media-element page ----
const me = read('media-element');
if (me) {
  const W = 900, H = 200, left = 160, right = 40, lo = -60, hi = 20, x = v => left + (v - lo) / (hi - lo) * (W - left - right);
  let b = `<text x="16" y="24" font-size="16" font-weight="600" fill="${C.ink}">Media-element page: picture minus sound per click</text><text x="16" y="44" fill="${C.mute}">${esc(label)} · browser output clock · positive = picture late</text>`;
  for (let v = lo; v <= hi; v += 10) b += `<line x1="${x(v)}" x2="${x(v)}" y1="60" y2="140" stroke="${v === 0 ? '#999' : C.grid}"/><text x="${x(v)}" y="156" text-anchor="middle" fill="${C.mute}">${v}</text>`;
  Object.entries(me).forEach(([k, v], i) => { const y = 80 + i * 40; b += `<text x="${left - 10}" y="${y + 4}" text-anchor="end" fill="${C.ink}">${esc(k)}</text>`;
    v.forEach(o => { b += `<circle cx="${x(Math.max(lo, Math.min(hi, o.off)))}" cy="${y}" r="5" fill="${i ? C.s2 : C.s1}" stroke="#fff" stroke-width="1.5"><title>${o.off} ms (applied delay ${o.applied} ms)</title></circle>`; }); });
  write('media-element', svg(W, H, b));
}
