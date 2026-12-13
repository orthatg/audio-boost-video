// WebCodecs player prototype: demux with mp4box.js, decode with VideoDecoder/AudioDecoder,
// play audio through a Web Audio effect chain (the master clock), and pick each video frame
// by the media time that is reaching the speaker right now.
/* global MP4Box */

// ---------- demux ----------
async function demux(arrayBuffer) {
  const file = MP4Box.createFile();
  const tracks = {};
  let info;
  const ready = new Promise((res, rej) => {
    file.onError = e => rej(new Error('mp4box: ' + e));
    file.onReady = i => {
      info = i;
      for (const t of [i.videoTracks[0], i.audioTracks[0]]) {
        if (!t) continue;
        tracks[t.id] = { info: t, samples: [] };
        file.setExtractionOptions(t.id, null, { nbSamples: 1e9 });
      }
      file.start();
      res();
    };
  });
  file.onSamples = (id, _u, samples) => {
    for (const s of samples) tracks[id].samples.push({ cts: s.cts, dts: s.dts, dur: s.duration, ts: s.timescale, key: s.is_sync, data: s.data });
  };
  const buf = MP4Box.MP4BoxBuffer.fromArrayBuffer(arrayBuffer, 0);
  file.appendBuffer(buf, true);
  file.flush();
  await ready;
  const movieTs = info.timescale;
  const out = { duration: info.duration / info.timescale };
  for (const id in tracks) {
    const t = tracks[id], trak = file.getTrackById(+id), ti = t.info;
    // edit list: shift timestamps so presentation starts where the file says (AAC priming, B-frame offset)
    let shiftSec = 0;
    const el = trak.edts && trak.edts.elst && trak.edts.elst.entries;
    if (el && el.length) {
      let empty = 0;
      for (const e of el) {
        if (e.media_time === -1) { empty += e.segment_duration / movieTs; continue; }
        shiftSec = e.media_time / ti.timescale - empty; break;
      }
    }
    const entry = trak.mdia.minf.stbl.stsd.entries[0];
    const chunks = t.samples.map(s => ({ t: s.cts / s.ts - shiftSec, d: s.dur / s.ts, key: s.key, data: s.data }));
    if (ti.video) {
      const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
      let description;
      if (box) {
        const ds = new MP4Box.DataStream(undefined, 0, MP4Box.Endianness ? MP4Box.Endianness.BIG_ENDIAN : 1);
        box.write(ds);
        description = new Uint8Array(ds.buffer, 8);
      }
      out.video = { config: { codec: ti.codec, codedWidth: ti.video.width, codedHeight: ti.video.height, description },
        width: ti.video.width, height: ti.video.height, chunks, shiftSec,
        fps: chunks.length / (ti.duration / ti.timescale) };
    } else {
      let description;
      try { description = entry.esds.esd.findDescriptor(4).findDescriptor(5).data; } catch (e) { /* no esds: opus etc. */ }
      if (entry.dOps) { /* Opus in MP4: let decoder use defaults */ }
      out.audio = { config: { codec: ti.codec === 'mp4a.40.02' ? 'mp4a.40.2' : ti.codec, sampleRate: ti.audio.sample_rate,
        numberOfChannels: ti.audio.channel_count, description }, chunks, shiftSec };
    }
  }
  return out;
}

// ---------- audio: decode everything up front into one AudioBuffer ----------
async function decodeAudio(a, arrayBuffer, sampleRateHint) {
  if (typeof AudioDecoder !== 'undefined') {
    try {
      const sup = await AudioDecoder.isConfigSupported(a.config);
      if (sup.supported) return { buffer: await decodeWithWebCodecs(a), path: 'AudioDecoder' };
    } catch (e) { console.warn('AudioDecoder failed, falling back', e); }
  }
  // Fallback (e.g. Safari before 26): let Web Audio decode the whole file.
  const oc = new OfflineAudioContext(1, 1, sampleRateHint || a.config.sampleRate);
  const buffer = await oc.decodeAudioData(arrayBuffer.slice(0));
  return { buffer, path: 'decodeAudioData (fallback)' };
}

async function decodeWithWebCodecs(a) {
  const parts = [];
  let err;
  const dec = new AudioDecoder({
    output: d => {
      const ch = d.numberOfChannels, n = d.numberOfFrames, planes = [];
      for (let c = 0; c < ch; c++) { const p = new Float32Array(n); d.copyTo(p, { planeIndex: c, format: 'f32-planar' }); planes.push(p); }
      parts.push({ t: d.timestamp / 1e6, sr: d.sampleRate, planes });
      d.close();
    },
    error: e => { err = e; }
  });
  dec.configure(a.config);
  for (const c of a.chunks) dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(c.t * 1e6), duration: Math.round(c.d * 1e6), data: c.data }));
  await dec.flush();
  dec.close();
  if (err) throw err;
  const sr = parts[0].sr, ch = parts[0].planes.length;
  const end = parts.reduce((m, p) => Math.max(m, Math.round(p.t * sr) + p.planes[0].length), 0);
  const buf = new AudioBuffer({ length: end, numberOfChannels: ch, sampleRate: sr });
  for (const p of parts) {
    const off = Math.round(p.t * sr); // timestamps already have the edit-list shift applied: priming lands at < 0
    for (let c = 0; c < ch; c++) {
      const src = off < 0 ? p.planes[c].subarray(-off) : p.planes[c];
      if (src.length) buf.copyToChannel(src, c, Math.max(0, off));
    }
  }
  return buf;
}

// ---------- effect chain ----------
// cfg: {gain, compressor, limiter, heavyMs}
function buildChain(ctx, cfg) {
  const nodes = [];
  const gain = ctx.createGain(); gain.gain.value = cfg.gain; nodes.push(gain);
  let declared = 0; // latency the effects themselves tell us about (samples)
  if (cfg.compressor) {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = -24; c.knee.value = 12; c.ratio.value = 4; c.attack.value = 0.003; c.release.value = 0.15;
    nodes.push(c); // browsers add an internal look-ahead here but do not report it
  }
  if (cfg.limiter) {
    const look = Math.round(ctx.sampleRate * 0.005);
    nodes.push(new AudioWorkletNode(ctx, 'limiter', { processorOptions: { look, ceil: 0.89, releaseMs: 80 } }));
    declared += look;
  }
  if (cfg.heavyMs) {
    const samples = Math.round(ctx.sampleRate * cfg.heavyMs / 1000);
    nodes.push(new AudioWorkletNode(ctx, 'delayfx', { processorOptions: { samples } }));
    declared += samples;
  }
  for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
  return { input: nodes[0], output: nodes[nodes.length - 1], gain, nodes, declaredSec: declared / ctx.sampleRate };
}

// Measure the chain's real latency by pushing a click through a copy of it offline.
async function calibrateChain(cfg, sampleRate, fxUrl) {
  const len = Math.round(sampleRate * 0.6);
  const oc = new OfflineAudioContext(1, len, sampleRate);
  await oc.audioWorklet.addModule(fxUrl);
  const ch = buildChain(oc, { ...cfg, gain: 1 });
  const at = Math.round(sampleRate * 0.05), L = Math.round(sampleRate * 0.005);
  const b = oc.createBuffer(1, len, sampleRate), x = b.getChannelData(0);
  const click = new Float32Array(L);
  for (let n = 0; n < L; n++) click[n] = 0.15 * Math.sin(2 * Math.PI * 3000 * n / sampleRate) * Math.exp(-n / sampleRate / 0.0008);
  x.set(click, at);
  const src = oc.createBufferSource(); src.buffer = b; src.connect(ch.input); ch.output.connect(oc.destination); src.start(0);
  const y = (await oc.startRendering()).getChannelData(0);
  let best = -1, bestLag = 0;
  for (let lag = 0; lag + at + L < len; lag++) {
    let s = 0; for (let n = 0; n < L; n++) s += y[at + lag + n] * click[n];
    if (s > best) { best = s; bestLag = lag; }
  }
  return { measuredSec: bestLag / sampleRate, declaredSec: ch.declaredSec };
}

// ---------- the player ----------
class Player {
  constructor({ canvas, fxUrl, onClick, onPeak, onState }) {
    this.cv = canvas; this.g = canvas.getContext('2d', { willReadFrequently: true });
    this.fxUrl = fxUrl; this.onClick = onClick || (() => {}); this.onPeak = onPeak || (() => {}); this.onState = onState || (() => {});
    this.cfg = { gain: 1, compressor: false, limiter: false, heavyMs: 0 };
    this.mode = 'full'; // full | noFx (ignore effect latency) | none (ignore all output latency)
    this.extraOutSec = 0; // optional user offset: speaker delay the browser does not report (differs per machine, OS, browser, output device)
    this.loop = false; this.playing = false; this.pos = 0; this.latency = { measuredSec: 0, declaredSec: 0 };
    this.frames = []; this.openFrames = 0; this.maxOpen = 0; this.lastShownT = -1; this.drawLog = [];
  }

  // Load and decode. Safe to call before any user gesture.
  async load(arrayBuffer) {
    this.media = await demux(arrayBuffer);
    if (!this.media.video) throw new Error('No video track');
    if (typeof VideoDecoder === 'undefined') throw new Error('VideoDecoder is not available in this browser');
    const vs = await VideoDecoder.isConfigSupported(this.media.video.config);
    if (!vs.supported) throw new Error('VideoDecoder does not support ' + this.media.video.config.codec);
    this.cv.width = this.media.video.width; this.cv.height = this.media.video.height;
    this.fd = 1 / this.media.video.fps;
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* ignore */ }
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      await this.ctx.audioWorklet.addModule(this.fxUrl);
      this.tap = new AudioWorkletNode(this.ctx, 'tap');
      this.tap.port.onmessage = e => this._tapMsg(e.data);
      this.tap.connect(this.ctx.destination); // tap copies its input to its output (checked by a test): it sits last in the chain
    }
    this.audio = this.media.audio ? await decodeAudio(this.media.audio, arrayBuffer, this.ctx.sampleRate) : null;
    this.duration = this.media.duration;
    await this.setChain(this.cfg);
    this._seekVideo(0);
    if (!this._raf) { const f = now => { this._raf = requestAnimationFrame(f); this._tick(now); }; this._raf = requestAnimationFrame(f); }
    return { videoCodec: this.media.video.config.codec, audioCodec: this.media.audio && this.media.audio.config.codec, audioPath: this.audio && this.audio.path };
  }

  async setChain(cfg) {
    this.cfg = { ...this.cfg, ...cfg };
    const lat = await calibrateChain(this.cfg, this.ctx.sampleRate, this.fxUrl);
    if (this.chain) { this.chain.output.disconnect(); this.chain.nodes.forEach(n => n.disconnect()); }
    this.chain = buildChain(this.ctx, this.cfg);
    this.chain.output.connect(this.tap);
    this.latency = lat;
    if (this.src) this.src.connect(this.chain.input);
    this.onState();
  }

  setGain(x) { this.cfg.gain = x; if (this.chain) this.chain.gain.gain.setTargetAtTime(x, this.ctx.currentTime, 0.01); }

  // Seconds of effect latency the picture is delayed by, given the mode.
  fxLatency() { return this.mode === 'full' ? this.latency.measuredSec : 0; }

  // getOutputTimestamp, corrected where the browser leaves output latency out of it.
  // Measured on Safari 27.2 (Mac): contextTime is within ~3 ms of currentTime (0 to 3.3 ms seen), while base+output latency is 18.5 ms,
  // so the speaker time it reports is 18.5 ms ahead of the real speaker. Chrome's is already ~33 ms behind currentTime.
  outputTs() {
    const c = this.ctx, ts = c.getOutputTimestamp ? c.getOutputTimestamp() : null;
    if (!ts || !(ts.performanceTime > 0)) return null;
    const lat = (c.baseLatency || 0) + (c.outputLatency || 0);
    const x = this.extraOutSec || 0;
    if (lat > 0.002 && c.currentTime - ts.contextTime < lat / 2) { this.tsUncompensated = true; return { contextTime: ts.contextTime - lat - x, performanceTime: ts.performanceTime }; }
    this.tsUncompensated = false; return x ? { contextTime: ts.contextTime - x, performanceTime: ts.performanceTime } : ts;
  }
  // perf-time -> context time the speaker is playing at that moment
  speakerCtxTime(perfNow) {
    const c = this.ctx;
    if (this.mode === 'none') return c.currentTime;
    const ts = this.outputTs();
    if (ts && ts.performanceTime > 0) return ts.contextTime + (perfNow - ts.performanceTime) / 1000;
    return c.currentTime - (c.baseLatency || 0) - (c.outputLatency || 0);
  }
  // Media time whose sound is at the speaker at perfNow.
  mediaAtSpeaker(perfNow) {
    if (!this.playing) return this.pos;
    return this.pos0 + (this.speakerCtxTime(perfNow) - this.ctxStart) - this.fxLatency();
  }
  // perf time at which context time t reaches the speaker (for measurements; independent of mode)
  heardPerf(ctxT) {
    const ts = this.outputTs();
    if (!ts) return null;
    return ts.performanceTime + (ctxT - ts.contextTime) * 1000;
  }

  // Must be called from the tap/click handler; the first line resumes audio inside the gesture (iOS).
  play(from) {
    const p = this.ctx.resume();
    if (from != null) { this.pos = from; this._seekVideo(from); }
    if (this.pos >= this.duration - 0.05) { this.pos = 0; this._seekVideo(0); }
    this._startWhenReady();
    return p;
  }
  // Pre-roll: hold the audio start until the decoder has the frame for this.pos (or 2 s pass).
  // On a real Mac the hardware decoder can take 100-650 ms to produce the first frame after a seek,
  // which showed up as the first click's picture being that late.
  _startWhenReady() {
    this._gen = (this._gen || 0) + 1; const gen = this._gen, t0 = performance.now(); this._stopAudio(); this.playing = false; this.waiting = true; this.onState();
    const t = this.pos, ok = () => this.frames.some(f => f.timestamp / 1e6 + this.fd / 2 >= t);
    new Promise(res => {
      if (ok()) return res();
      const to = setTimeout(res, 2000);
      this._readyWait = () => { if (ok()) { clearTimeout(to); res(); } };
    }).then(() => {
      this._readyWait = null;
      if (gen !== this._gen) return;
      this.prerollMs = performance.now() - t0; this.waiting = false; this._startAudio();
    });
  }
  _startAudio() {
    this._stopAudio();
    const c = this.ctx;
    this.pos0 = this.pos; this.ctxStart = c.currentTime + 0.06; // small lead so the start is sample-exact
    if (this.audio) {
      const s = c.createBufferSource(); s.buffer = this.audio.buffer; s.connect(this.chain.input);
      s.start(this.ctxStart, Math.max(0, this.pos0)); this.src = s;
    }
    this.acceptAfter = this.ctxStart; // ignore clicks still draining from before
    this.playing = true; this.onState();
  }
  _stopAudio() { if (this.src) { try { this.src.stop(); } catch (e) { /* ok */ } this.src.disconnect(); this.src = null; } }
  pause() {
    this._gen = (this._gen || 0) + 1; this.waiting = false;
    if (!this.playing) return;
    this.pos = Math.max(0, this.mediaAtSpeaker(performance.now()));
    this.playing = false; this._stopAudio(); this.onState();
  }
  seek(t) {
    t = Math.max(0, Math.min(this.duration - 0.05, t));
    const was = this.playing; this.playing = false; this._stopAudio();
    this.pos = t; this._seekVideo(t);
    if (was || this.waiting) this._startWhenReady(); else this.onState();
  }

  // ---------- video decode + presentation ----------
  _seekVideo(t) {
    const v = this.media.video;
    if (this.vdec && this.vdec.state !== 'closed') this.vdec.close();
    for (const f of this.frames) this._close(f);
    this.frames = []; this.lastShownT = -1;
    this.vdec = new VideoDecoder({ output: f => this._onFrame(f), error: e => console.error('VideoDecoder', e) });
    this.vdec.configure(v.config);
    // feed from the last keyframe at or before t (chunks are in decode order)
    let k = 0; for (let i = 0; i < v.chunks.length; i++) if (v.chunks[i].key && v.chunks[i].t <= t + 1e-6) k = i;
    this.vi = k; this.dropBefore = t - this.fd / 2; this._pump();
  }
  _onFrame(f) {
    this.openFrames++; this.maxOpen = Math.max(this.maxOpen, this.openFrames);
    if (f.timestamp / 1e6 + this.fd / 2 < this.dropBefore) { this._close(f); this._pump(); return; }
    this.frames.push(f); this.frames.sort((a, b) => a.timestamp - b.timestamp);
    if (this._readyWait) this._readyWait();
  }
  _close(f) { f.close(); this.openFrames--; }
  _pump() {
    const v = this.media.video, d = this.vdec;
    while (d.state === 'configured' && this.vi < v.chunks.length && d.decodeQueueSize + this.frames.length < 12) {
      const c = v.chunks[this.vi++];
      d.decode(new EncodedVideoChunk({ type: c.key ? 'key' : 'delta', timestamp: Math.round(c.t * 1e6), duration: Math.round(c.d * 1e6), data: c.data }));
    }
    if (this.vi >= v.chunks.length && d.state === 'configured' && !this._flushing) { this._flushing = true; d.flush().catch(() => {}).finally(() => { this._flushing = false; }); }
  }
  _tick(now) {
    if (!this.media) return;
    // Display refresh interval, measured. Safari in Low Power Mode runs rAF at 30 Hz (33 ms), so a 60 fps
    // video can only change every other frame there; aim each draw at the middle of the interval it stays up.
    if (this.now != null) { const dt = now - this.now; if (dt > 2 && dt < 100) this.tickMs = this.tickMs ? this.tickMs * 0.9 + dt * 0.1 : dt; }
    this.now = now;
    const T = this.mediaAtSpeaker(now), ahead = Math.max(this.fd, (this.tickMs || 0) / 1000) / 2;
    this.beforeDraw && this.beforeDraw(now);
    // newest frame whose time has come (rounded to the nearest frame)
    let pick = null;
    while (this.frames.length && this.frames[0].timestamp / 1e6 <= T + ahead) {
      if (pick) this._close(pick);
      pick = this.frames.shift();
    }
    if (pick) {
      this.g.drawImage(pick, 0, 0, this.cv.width, this.cv.height);
      this.lastShownT = pick.timestamp / 1e6;
      this.drawLog.push({ t: now, mt: this.lastShownT }); if (this.drawLog.length > 240) this.drawLog.shift();
      this.afterDraw && this.afterDraw(now, this.lastShownT);
      this._close(pick);
    }
    this._pump();
    if (this.playing && T >= this.duration) {
      if (this.loop) { this.pos = 0; this._seekVideo(0); this._startWhenReady(); }
      else { this.playing = false; this.pos = this.duration; this._stopAudio(); this.onState('ended'); }
    }
  }
  _tapMsg(m) {
    if (m.type === 'peak') { this.onPeak(m); return; }
    if (!this.playing || m.t < this.acceptAfter) return;
    this.onClick({ ctxT: m.t, media: this.pos0 + (m.t - this.ctxStart) });
  }
}
window.WCPlayer = { Player, demux, decodeAudio, buildChain, calibrateChain };
