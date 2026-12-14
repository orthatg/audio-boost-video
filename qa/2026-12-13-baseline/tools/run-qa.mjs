// QA runner for the WebCodecs player and the media-element page. Read-only towards product code:
// it serves webcodecs/site/ unchanged and drives it from outside, then patches the live page object
// (never the files) for the mutation tests.
//
// Run from the repo root:
//   HEADED=1 node qa/2026-12-13-baseline/tools/run-qa.mjs     real window, real speakers (unmuted)
//   node qa/2026-12-13-baseline/tools/run-qa.mjs              headless, muted (Chrome's fake audio output)
// Options: RUNS=n suite repeats (default 2), MIC=1 adds the microphone loopback (headed only),
//          OUT=dir (default qa/2026-12-13-baseline/raw), SHOTS=1 saves screenshots afterwards.
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const ROOT = path.resolve(new URL('../../..', import.meta.url).pathname);
const require = createRequire(path.join(ROOT, 'webcodecs/package.json'));
const { chromium } = require('playwright-core');
const { serve } = await import(path.join(ROOT, 'webcodecs/tests/server.mjs'));

const HEADED = process.env.HEADED === '1', MIC = process.env.MIC === '1' && HEADED, SHOTS = process.env.SHOTS === '1';
const RUNS = +(process.env.RUNS || 2);
const OUT = path.resolve(process.env.OUT || path.join(ROOT, 'qa/2026-12-13-baseline/raw'));
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
fs.mkdirSync(OUT, { recursive: true });
const tag = (HEADED ? 'headed' : 'headless') + '-' + new Date().toISOString().replace(/[:.]/g, '-');
const save = (name, obj) => { const f = path.join(OUT, `${tag}-${name}.json`); fs.writeFileSync(f, JSON.stringify(obj, null, 1)); console.log('wrote', path.relative(ROOT, f)); };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const { srv, url: base } = await serve(path.join(ROOT, 'webcodecs/site'));
const args = ['--autoplay-policy=no-user-gesture-required'];
if (MIC) args.push('--use-fake-ui-for-media-stream'); // auto-accept the permission prompt (real mic, not a fake device)
const browser = await chromium.launch({ executablePath: CHROME, headless: !HEADED, ignoreDefaultArgs: HEADED ? ['--mute-audio'] : [], args });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
const page = await ctx.newPage();
page.on('pageerror', e => console.error('pageerror:', e.message));
await page.goto(base); await page.evaluate(() => wc.ready);
await page.evaluate(() => wc.player.ctx.resume());

// ---------- 1. environment: what the browser reports, sampled, plus the display rate ----------
const env = await page.evaluate(async () => {
  const c = wc.player.ctx, gaps = [];
  for (let i = 0; i < 40; i++) { const ts = c.getOutputTimestamp(); gaps.push((c.currentTime - ts.contextTime) * 1000 - (performance.now() - ts.performanceTime)); await new Promise(r => setTimeout(r, 25)); }
  const raf = await new Promise(res => { const t = []; const f = n => { t.push(n); t.length < 121 ? requestAnimationFrame(f) : res(t); }; requestAnimationFrame(f); });
  const dts = raf.slice(1).map((x, i) => x - raf[i]).sort((a, b) => a - b);
  const pn = []; for (let i = 0; i < 2000; i++) pn.push(performance.now());
  const steps = pn.slice(1).map((x, i) => x - pn[i]).filter(x => x > 0).sort((a, b) => a - b);
  return { ua: navigator.userAgent, sampleRate: c.sampleRate, baseLatencyMs: c.baseLatency * 1000, outputLatencyMs: c.outputLatency * 1000,
    // currentTime minus the speaker's context time, i.e. how far behind "now" getOutputTimestamp says the speaker is
    tsBehindCurrentMs: { median: gaps.sort((a, b) => a - b)[20], min: gaps[0], max: gaps[39] },
    rafIntervalMs: { median: dts[60], min: dts[0], max: dts[dts.length - 1] }, perfNowStepMs: steps[0] ?? null, hardwareConcurrency: navigator.hardwareConcurrency };
});
log('env', JSON.stringify(env));

// ---------- 2. test asset ground truth, decoded by the browser's own demuxer (not mp4box / not the player) ----------
const asset = await page.evaluate(async () => {
  const buf = await (await fetch('sync-test.mp4')).arrayBuffer();
  const oc = new OfflineAudioContext(1, 1, 48000), ab = await oc.decodeAudioData(buf.slice(0)), x = ab.getChannelData(0);
  const onsets = []; for (let i = 0, q = 1e9; i < x.length; i++) { const a = Math.abs(x[i]); if (a > 0.03 && q > 9600) onsets.push(i / ab.sampleRate); q = a > 0.03 ? 0 : q + 1; }
  // the player's own decode, for comparison
  const y = wc.player.audio.buffer.getChannelData(0), own = [];
  for (let i = 0, q = 1e9; i < y.length; i++) { const a = Math.abs(y[i]); if (a > 0.03 && q > 9600) own.push(i / wc.player.audio.buffer.sampleRate); q = a > 0.03 ? 0 : q + 1; }
  // video: native <video> element; seek into the middle of each click frame and read the barcode and the flash
  const v = document.createElement('video'); v.muted = true; v.src = 'sync-test.mp4'; await new Promise(r => v.addEventListener('loadeddata', r, { once: true }));
  const cv = document.createElement('canvas'); cv.width = 960; cv.height = 540; const g = cv.getContext('2d', { willReadFrequently: true });
  const frames = [];
  for (let k = 0; k < 20; k++) {
    for (const df of [-1, 0, 1]) {
      const f = 60 * (1 + k) + df; v.currentTime = (f + 0.5) / 60; await new Promise(r => v.addEventListener('seeked', r, { once: true }));
      await new Promise(r => { setTimeout(r, 150); if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => r()); }); // rVFC may not fire for a paused seek
      g.drawImage(v, 0, 0, 960, 540); const d = g.getImageData(0, 0, 960, 540).data, bits = [];
      for (let b = 0; b < 16; b++) { const i = (12 * 960 + b * 60 + 30) * 4; bits.push(d[i] + d[i + 1] + d[i + 2] > 384 ? 1 : 0); }
      let n = 0; for (let b = 1; b < 15; b++) n = n * 2 + bits[b];
      const fi = (400 * 960 + 430) * 4; // inside the flash disc, left of the CLICK label
      frames.push({ k, expectFrame: f, barcode: bits[0] && bits[15] ? n : null, flash: d[fi] });
    }
  }
  return { decodeAudioDataOnsetsSec: onsets, playerOnsetsSec: own, frames, duration: ab.duration };
});
save('asset', asset);
const flashOk = asset.frames.filter(f => f.expectFrame % 60 === 0).every(f => f.barcode === f.expectFrame && f.flash > 200);
const preOk = asset.frames.filter(f => f.expectFrame % 60 === 59).every(f => f.flash < 100);
log('asset: native onsets', asset.decodeAudioDataOnsetsSec.length, 'first', asset.decodeAudioDataOnsetsSec[0], '| click frames flash + barcode ok:', flashOk, '| frame before is dark:', preOk);

// ---------- 3. the product suite, repeated ----------
const suites = [];
for (let i = 0; i < RUNS; i++) {
  log('suite run', i + 1, 'of', RUNS);
  await page.evaluate(() => { wc.rows.length = 0; });
  const cases = await page.evaluate(() => wc.runSuite());
  const rows = await page.evaluate(() => wc.rows.map(r => ({ k: r.k, tag: r.tag, H: r.H, D: r.D, off: r.off, fr: r.fr, gain: r.gain })));
  suites.push({ cases, rows });
  log('  passed', cases.filter(c => c.pass).length, 'of', cases.length, cases.map(c => `${c.name}: ${c.mean?.toFixed(1)}`).join(' | '));
}
save('suite', { env, suites });
if (SHOTS) { fs.mkdirSync(path.join(OUT, '..', 'screenshots'), { recursive: true }); await page.screenshot({ path: path.join(OUT, '..', 'screenshots', `${tag}-webcodecs-page-after-suite.png`), fullPage: true }); }

// ---------- 4. mutation tests: does the suite notice a wrong picture time? ----------
// Each one patches the live player object, runs one case, and restores it.
const mutation = await page.evaluate(async () => {
  const p = wc.player, byName = n => wc.cases.find(c => c.name === n), out = [];
  const one = async (label, caseName, patch) => {
    const restore = patch(); wc.rows.length = 0;
    const [r] = await wc.runSuite([caseName]); restore();
    out.push({ label, caseName, n: r.n, mean: r.mean, min: r.min, max: r.max, offs: r.offs, pass: r.pass });
  };
  // A. Output latency wrong by +50 ms, as when the browser under-reports it. extraOutSec feeds both the picture
  //    clock and the measurement clock, exactly like a wrong outputLatency would.
  await one('A: speaker 50 ms later than the browser reports (shifts picture AND measurement)', 'Gain 100%, no effects', () => { p.extraOutSec = 0.05; return () => { p.extraOutSec = 0; }; });
  // B. Picture-side error only: picture late by e ms, measurement clock untouched. Sweep e to find what the thresholds catch.
  const orig = p.mediaAtSpeaker;
  for (const e of [-20, -12, -8, -4, 4, 8, 12, 20]) {
    await one(`B: picture clock shifted ${e > 0 ? '+' : ''}${e} ms (picture ${e > 0 ? 'late' : 'early'})`, 'Gain 100%, no effects',
      () => { p.mediaAtSpeaker = function (t) { return orig.call(this, t) - e / 1000; }; return () => { p.mediaAtSpeaker = orig; }; });
  }
  // C. Forget the compressor's undeclared 6 ms look-ahead (use the declared latency instead of the measured one).
  const fx = p.fxLatency;
  await one('C: compressor look-ahead ignored (declared latency used)', 'Gain 600%, compressor + limiter', () => { p.fxLatency = function () { return this.mode === 'full' ? this.latency.declaredSec : 0; }; return () => { p.fxLatency = fx; }; });
  return out;
});
for (const m of mutation) log(m.pass ? 'PASS  ' : 'FAIL  ', m.label, 'mean', m.mean?.toFixed(1), 'range', m.min?.toFixed(1), m.max?.toFixed(1));
save('mutation', mutation);

// ---------- 5. media-element page (same method as tests/sync.test.mjs) ----------
{
  const p = await ctx.newPage(); await p.goto(base + 'baseline/');
  const grab = async on => {
    await p.evaluate(on => { const d = document.getElementById('delayOn'); if (d.checked !== on) d.click(); document.getElementById('gain').value = 400; document.getElementById('gain').dispatchEvent(new Event('input')); document.getElementById('play').click(); }, on);
    await p.waitForTimeout(7500); await p.evaluate(() => document.getElementById('pause').click());
    return p.evaluate(on => [...document.querySelectorAll('#log tr')].map(tr => [...tr.children].map(td => td.textContent)).filter(c => c[1] === (on ? 'on' : 'off') && c[3] !== 'n/a').map(c => ({ applied: +c[2], off: +c[3], ruler: c[4] === 'n/a' ? null : +c[4] })), on);
  };
  const res = {}; for (const on of [true, false]) res['delay ' + (on ? 'on' : 'off')] = await grab(on);
  if (SHOTS) await p.screenshot({ path: path.join(OUT, '..', 'screenshots', `${tag}-media-element-page.png`), fullPage: true });
  await p.close(); save('media-element', res);
  for (const [k, v] of Object.entries(res)) log('media element', k, v.map(x => x.off).join(' '));
}

// ---------- 6. microphone loopback: the one measurement that does not use the browser's output clock ----------
if (MIC) {
  const mic = await page.evaluate(async () => {
    const c = new AudioContext({ latencyHint: 'interactive' }); await c.resume();
    const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    const code = `class M extends AudioWorkletProcessor{constructor(){super();this.q=1e9;this.ns=1e-4}
      process(i){const ch=i[0]&&i[0][0];if(ch){for(let n=0;n<ch.length;n++){const a=Math.abs(ch[n]);
      if(a>0.02&&a>12*this.ns&&this.q>24000){this.port.postMessage({r:currentTime+n/sampleRate,a,ns:this.ns});this.q=0}else this.q++;
      if(this.q>2400)this.ns=this.ns*0.9995+a*0.0005}}return true}}registerProcessor('qamic',M)`;
    await c.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    const src = c.createMediaStreamSource(st), mt = new AudioWorkletNode(c, 'qamic'), sink = c.createGain(); sink.gain.value = 0;
    src.connect(mt).connect(sink).connect(c.destination);
    const onsets = []; mt.port.onmessage = e => onsets.push(e.data);
    const b = c.createBuffer(1, 96, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < 96; i++) d[i] = (i % 2 ? -1 : 1) * 0.5 * (1 - i / 96);
    await new Promise(r => setTimeout(r, 1500)); // let the noise floor settle
    const sched = [];
    for (let i = 0; i < 20; i++) {
      const ts = c.getOutputTimestamp(), now = performance.now();
      const t = c.currentTime + 0.1, s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(t);
      sched.push({ t, reportedOutMs: (c.currentTime - (ts.contextTime + (now - ts.performanceTime) / 1000)) * 1000 });
      await new Promise(r => setTimeout(r, 700));
    }
    await new Promise(r => setTimeout(r, 800));
    const tr = st.getAudioTracks()[0], settings = tr.getSettings();
    let stats = null; try { stats = tr.stats ? { latency: tr.stats.latency, averageLatency: tr.stats.averageLatency, minimumLatency: tr.stats.minimumLatency, maximumLatency: tr.stats.maximumLatency } : null; } catch (e) { /* not supported */ }
    st.getTracks().forEach(t => t.stop()); await c.close();
    const rtt = sched.map(s => { const o = onsets.find(o => o.r > s.t && o.r - s.t < 0.4); return o ? { ...s, rttMs: (o.r - s.t) * 1000, amp: o.a } : { ...s, rttMs: null }; });
    return { sampleRate: c.sampleRate, baseLatencyMs: c.baseLatency * 1000, outputLatencyMs: c.outputLatency * 1000, trackSettingsLatencyMs: settings.latency != null ? settings.latency * 1000 : null, trackStats: stats, rtt, onsets: onsets.length };
  });
  save('mic', mic);
  const r = mic.rtt.filter(x => x.rttMs != null).map(x => x.rttMs).sort((a, b) => a - b);
  log('mic: matched', r.length, 'of 20; round trip ms median', r[r.length >> 1]?.toFixed(1), 'min', r[0]?.toFixed(1), 'max', r[r.length - 1]?.toFixed(1), '| track latency', mic.trackSettingsLatencyMs);
}

// ---------- 7. screenshots (after all timing work, since they perturb timing) ----------
if (SHOTS) {
  const dir = path.join(OUT, '..', 'screenshots'); fs.mkdirSync(dir, { recursive: true });
  // The canvas as it stood at the first animation frame after each click was heard: the frame a viewer saw at that moment.
  const snaps = await page.evaluate(async () => {
    const p = wc.player, out = [], prev = p.beforeDraw; let H = [];
    const oc = p.onClick; p.onClick = m => { const h = p.heardPerf(m.ctxT); if (h) H.push({ h, ctxT: m.ctxT }); oc(m); };
    p.beforeDraw = now => { prev && prev(now); for (const x of H.slice()) if (x.h <= now) { H.splice(H.indexOf(x), 1); if (out.length < 4) out.push({ lagMs: now - x.h, png: p.cv.toDataURL('image/png') }); } };
    await p.setChain({ compressor: true, limiter: true, heavyMs: 100 }); p.setGain(6); p.play(0.5);
    await new Promise(r => setTimeout(r, 5500)); p.pause(); p.beforeDraw = prev; p.onClick = oc; return out;
  });
  snaps.forEach((s, i) => fs.writeFileSync(path.join(dir, `${tag}-canvas-at-click-${i + 1}.png`), Buffer.from(s.png.split(',')[1], 'base64')));
  log('canvas snapshots at click', snaps.map(s => s.lagMs.toFixed(1) + ' ms after heard').join(', '));
}

await browser.close(); srv.close();
