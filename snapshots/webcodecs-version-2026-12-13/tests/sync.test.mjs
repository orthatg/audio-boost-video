// Headless Chrome sync tests for the WebCodecs player.  Run: node --test tests/
// Numbers come from Chrome's fake audio output in headless mode, not a real speaker.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright-core';
import { serve } from './server.mjs';

const CHROME = process.env.CHROME || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
const HEADED = process.env.HEADED === '1'; // real window, real audio output device
const OUT = process.env.OUT || 'tests/results.json';
const FRAME = 1000 / 60;
let browser, page, server, base;
const report = { env: {}, cases: [], baseline: {} };

before(async () => {
  ({ srv: server, url: base } = await serve(path.resolve('site')));
  browser = await chromium.launch({ executablePath: CHROME, headless: !HEADED, ignoreDefaultArgs: HEADED ? ['--mute-audio'] : [], args: ['--autoplay-policy=no-user-gesture-required'] });
  page = await browser.newPage();
  page.on('pageerror', e => console.error('pageerror:', e.message));
  await page.goto(base);
  await page.evaluate(() => wc.ready);
  report.env = await page.evaluate(async () => { const c = wc.player.ctx; await c.resume();
    return { ua: navigator.userAgent, sampleRate: c.sampleRate, baseLatencyMs: c.baseLatency * 1000, outputLatencyMs: c.outputLatency * 1000 }; });
});
after(async () => {
  fs.writeFileSync(OUT, JSON.stringify(report, null, 1));
  const f = x => x == null ? '–' : (x > 0 ? '+' : '') + x.toFixed(1);
  console.log(HEADED ? '\nheaded Chrome, real audio out:' : '\nheadless Chrome, fake audio out:', report.env.ua.match(/Chrome\/[\d.]+/)[0], 'base+output latency', (report.env.baseLatencyMs + report.env.outputLatencyMs).toFixed(1), 'ms');
  console.log('| Case | Clicks | Mean ms | Min ms | Max ms | Result |\n|---|---|---|---|---|---|');
  for (const r of report.cases) console.log(`| ${r.name} | ${r.n} | ${f(r.mean)} | ${f(r.min)} | ${f(r.max)} | ${r.pass ? (r.expectFail ? 'caught' : 'pass') : 'FAIL'} |`);
  for (const [k, r] of Object.entries(report.baseline)) console.log(`| Baseline media element, ${k} | ${r.n} | ${f(r.mean)} | ${f(r.min)} | ${f(r.max)} | reference |`);
  await browser?.close(); server?.close();
});

test('demux + decode: first click lands at 1.000 s in the decoded audio (edit list / AAC priming handled)', async () => {
  const r = await page.evaluate(() => { const b = wc.player.audio.buffer, x = b.getChannelData(0);
    let i = 0; while (i < x.length && Math.abs(x[i]) < 0.03) i++;
    const v = wc.player.media.video.chunks;
    return { clickAt: i / b.sampleRate, firstVideoTs: Math.min(...v.map(c => c.t)), path: wc.player.audio.path, frames: v.length }; });
  assert.equal(r.path, 'AudioDecoder');
  assert.ok(Math.abs(r.clickAt - 1.0) < 0.001, `click at ${r.clickAt}s`);
  assert.ok(Math.abs(r.firstVideoTs) < 0.001, `first frame at ${r.firstVideoTs}s`);
  assert.equal(r.frames, 1290);
});

test('effect latency is measured, including latency the browser does not declare', async () => {
  const r = await page.evaluate(async () => {
    const out = {}; for (const [k, cfg] of Object.entries({ none: {}, comp: { compressor: true }, lim: { limiter: true }, heavy: { heavyMs: 100 }, all: { compressor: true, limiter: true, heavyMs: 100 } })) {
      await wc.player.setChain({ compressor: false, limiter: false, heavyMs: 0, ...cfg }); out[k] = { ...wc.player.latency }; }
    return out; });
  report.latency = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { measuredMs: v.measuredSec * 1000, declaredMs: v.declaredSec * 1000 }]));
  assert.equal(r.none.measuredSec, 0);
  assert.ok(Math.abs(r.heavy.measuredSec - 0.1) < 0.0005);
  assert.ok(Math.abs(r.lim.measuredSec - 0.005) < 0.0005);
  assert.ok(r.comp.measuredSec > 0.001 && r.comp.declaredSec === 0, 'compressor adds undeclared look-ahead');
  assert.ok(Math.abs(r.all.measuredSec - (r.comp.measuredSec + r.lim.measuredSec + r.heavy.measuredSec)) < 0.0005);
});

const names = ['Gain 100%, no effects', 'Gain 600%, no effects', 'Gain 600%, compressor + limiter', 'Gain 300%, heavy +100 ms effect',
  'All effects, 600%', 'Pause 1.5 s and resume', 'Seek forward and back', 'Loop from end to start',
  'Should fail: ignore effect latency', 'Should fail: ignore all latency'];
for (const name of names) {
  test(name, { timeout: 30000 }, async () => {
    const [r] = await page.evaluate(n => wc.runSuite([n]), name);
    report.cases.push(r);
    assert.ok(r.n >= 3, `only ${r.n} clicks measured`);
    if (r.expectFail) { assert.ok(r.pass, `negative control not caught: mean ${r.mean}`); return; }
    for (const o of r.offs) assert.ok(Math.abs(o) <= FRAME, `click off by ${o} ms (> 1 frame)`);
    assert.ok(Math.abs(r.mean) <= FRAME / 2, `mean ${r.mean} ms`);
    assert.equal(r.clipped, 0, 'clipped samples');
    assert.ok(r.pass);
  });
}

test('audio actually leaves the chain (tap passes it through to the speakers)', { timeout: 15000 }, async () => {
  const peak = await page.evaluate(async () => { const p = wc.player, an = p.ctx.createAnalyser(); an.fftSize = 2048; p.tap.connect(an);
    await p.setChain({ compressor: false, limiter: false, heavyMs: 0 }); p.setGain(6); p.play(0.8);
    const buf = new Float32Array(an.fftSize); let m = 0; const t0 = performance.now();
    while (performance.now() - t0 < 1500) { an.getFloatTimeDomainData(buf); for (const x of buf) m = Math.max(m, Math.abs(x)); await new Promise(r => setTimeout(r, 10)); }
    p.pause(); p.tap.disconnect(an); return m; });
  report.outputPeak = peak;
  assert.ok(peak > 0.1, `tap output peak ${peak}: the speakers get silence`);
});

test('optional extra speaker delay moves the picture later by that amount', async () => {
  const d = await page.evaluate(async () => { const p = wc.player; p.play(2); await new Promise(r => setTimeout(r, 600));
    const now = performance.now(), a = p.mediaAtSpeaker(now); p.extraOutSec = 0.0107; const b = p.mediaAtSpeaker(now); p.extraOutSec = 0; p.pause(); return (a - b) * 1000; });
  assert.ok(Math.abs(d - 10.7) < 0.01, `moved ${d} ms`);
});

test('VideoFrames are closed: open frame count stays bounded', async () => {
  const r = await page.evaluate(() => ({ now: wc.player.openFrames, max: wc.player.maxOpen }));
  report.frames = r;
  assert.ok(r.max <= 24, `max open ${r.max}`);
  assert.ok(r.now <= 16, `open now ${r.now}`);
});

test('baseline: media-element page (copied frames delayed by reported latency)', { timeout: 60000 }, async () => {
  const p = await browser.newPage();
  await p.goto(base + 'baseline/');
  const grab = async (on) => {
    await p.evaluate(on => { const d = document.getElementById('delayOn'); if (d.checked !== on) d.click(); document.getElementById('gain').value = 400; document.getElementById('gain').dispatchEvent(new Event('input')); document.getElementById('play').click(); }, on);
    await p.waitForTimeout(7500);
    await p.evaluate(() => document.getElementById('pause').click());
    return p.evaluate(on => [...document.querySelectorAll('#log tr')].map(tr => [...tr.children].map(td => td.textContent))
      .filter(c => c[1] === (on ? 'on' : 'off') && c[3] !== 'n/a').map(c => +c[3]), on);
  };
  for (const on of [true, false]) {
    const offs = await grab(on);
    report.baseline['delay ' + (on ? 'on' : 'off')] = { n: offs.length, offs, mean: offs.reduce((a, b) => a + b, 0) / offs.length, min: Math.min(...offs), max: Math.max(...offs) };
  }
  await p.close();
  assert.ok(report.baseline['delay on'].n >= 3);
});
