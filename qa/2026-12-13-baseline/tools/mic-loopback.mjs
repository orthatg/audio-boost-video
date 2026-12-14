// Microphone loopback in real headed Chrome: schedule a click at a known AudioContext time, find it in the
// built-in mic's input (same context, so both ends use context time), and report the round trip.
// Round trip = true output latency + true input latency. It does not use getOutputTimestamp, so it is the one
// number here that is independent of what the browser says about its own output.
// Run from the repo root: node qa/2026-12-13-baseline/tools/mic-loopback.mjs [clicks=20] [amp=0.9]
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const ROOT = path.resolve(new URL('../../..', import.meta.url).pathname);
const { chromium } = createRequire(path.join(ROOT, 'webcodecs/package.json'))('playwright-core');
const N = +(process.argv[2] || 20), AMP = +(process.argv[3] || 0.9);
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: false, ignoreDefaultArgs: ['--mute-audio'],
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream'] });
const { serve } = await import(path.join(ROOT, 'webcodecs/tests/server.mjs'));
const { srv, url } = await serve(path.join(ROOT, 'webcodecs/site')); // any 127.0.0.1 page: getUserMedia needs a secure context
const page = await browser.newPage(); await page.goto(url + 'fx.js');
const r = await page.evaluate(async ({ N, AMP }) => {
  const c = new AudioContext({ latencyHint: 'interactive' }); await c.resume();
  const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
  // records every input sample's |x| into 1 ms bins (48 samples at 48 kHz), so the analysis runs on the raw envelope here, not on a detector
  const code = `class R extends AudioWorkletProcessor{constructor(){super();this.b=Math.round(sampleRate/1000);this.m=0;this.k=0;this.t0=null;this.out=[]}
    process(i){const ch=i[0]&&i[0][0];if(ch){if(this.t0===null)this.t0=currentTime;for(let n=0;n<ch.length;n++){const a=Math.abs(ch[n]);if(a>this.m)this.m=a;if(++this.k===this.b){this.out.push(this.m);this.m=0;this.k=0;
    if(this.out.length===1000){this.port.postMessage({t0:this.t0,env:this.out});this.out=[];this.t0=currentTime+(n+1)/sampleRate}}}}return true}}registerProcessor('qarec',R)`;
  await c.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  const src = c.createMediaStreamSource(st), rec = new AudioWorkletNode(c, 'qarec'), sink = c.createGain(); sink.gain.value = 0;
  src.connect(rec).connect(sink).connect(c.destination);
  const blocks = []; rec.port.onmessage = e => blocks.push(e.data);
  // the test video's own click shape (3 kHz, 0.8 ms decay, 5 ms), at AMP instead of 0.15
  const L = Math.round(c.sampleRate * 0.005), b = c.createBuffer(1, L, c.sampleRate), d = b.getChannelData(0);
  for (let n = 0; n < L; n++) d[n] = AMP * Math.sin(2 * Math.PI * 3000 * n / c.sampleRate) * Math.exp(-n / c.sampleRate / 0.0008);
  await new Promise(r => setTimeout(r, 1500));
  const sched = [];
  for (let i = 0; i < N; i++) {
    const ts = c.getOutputTimestamp(), now = performance.now(), t = c.currentTime + 0.1;
    const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(t);
    sched.push({ t, reportedOutMs: (c.currentTime - (ts.contextTime + (now - ts.performanceTime) / 1000)) * 1000 });
    await new Promise(r => setTimeout(r, 600 + Math.random() * 200)); // random spacing: clicks not phase-locked to anything
  }
  await new Promise(r => setTimeout(r, 1200));
  const tr = st.getAudioTracks()[0];
  const stats = tr.stats ? { latency: tr.stats.latency, averageLatency: tr.stats.averageLatency, minimumLatency: tr.stats.minimumLatency, maximumLatency: tr.stats.maximumLatency } : null;
  st.getTracks().forEach(t => t.stop()); await c.close();
  return { sampleRate: c.sampleRate, baseLatencyMs: c.baseLatency * 1000, outputLatencyMs: c.outputLatency * 1000, trackStats: stats, sched, blocks };
}, { N, AMP });
await browser.close(); srv.close();
// analysis: noise floor = median envelope; onset = first 1 ms bin above max(6x floor, floor + 0.02) within 0..300 ms after t
const env = []; for (const bl of r.blocks) bl.env.forEach((v, i) => env.push({ t: bl.t0 + i / 1000, v }));
const sorted = env.map(e => e.v).sort((a, b) => a - b), floor = sorted[sorted.length >> 1], thr = Math.max(6 * floor, floor + 0.02);
const rows = r.sched.map(s => { const w = env.filter(e => e.t >= s.t && e.t < s.t + 0.3), hit = w.find(e => e.v > thr), pk = Math.max(...w.map(e => e.v));
  return { ...s, rttMs: hit ? (hit.t - s.t) * 1000 : null, peak: pk }; });
const out = { ...r, blocks: undefined, noiseFloor: floor, threshold: thr, rtt: rows, envelopeMsBins: env.length, systemVolumeNote: 'macOS output volume read with osascript before the run' };
const f = path.join(ROOT, 'qa/2026-12-13-baseline/raw', `headed-mic-loopback-${new Date().toISOString().replace(/[:.]/g, '-')}-mic.json`);
fs.writeFileSync(f, JSON.stringify(out, null, 1)); console.log('wrote', path.relative(ROOT, f));
const v = rows.filter(x => x.rttMs != null).map(x => x.rttMs).sort((a, b) => a - b);
console.log('floor', floor.toFixed(4), 'threshold', thr.toFixed(4), '| matched', v.length, 'of', N, '| round trip ms median', v[v.length >> 1]?.toFixed(1), 'min', v[0]?.toFixed(1), 'max', v.at(-1)?.toFixed(1));
console.log('reported output (getOutputTimestamp) median', rows.map(x => x.reportedOutMs).sort((a, b) => a - b)[N >> 1].toFixed(1), 'ms | Chrome track input latency', r.trackStats?.latency, 'ms');
console.log('peaks', rows.map(x => x.peak.toFixed(3)).join(' '));
