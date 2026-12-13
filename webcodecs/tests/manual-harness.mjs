// Harness for browsers Playwright can't drive (real Safari): serves site/ unchanged, but injects a small
// reporter into each page that POSTs measured results back here, so nobody has to copy and paste.
// Run: node tests/manual-harness.mjs [port]   then open http://127.0.0.1:<port>/ in the browser and press the big button.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const root = path.resolve('site'), port = +(process.argv[2] || 8765);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mp4': 'video/mp4' };
const post = `async function __post(kind, data){ await fetch('/results', {method:'POST', body: JSON.stringify({kind, ua:navigator.userAgent, at:new Date().toISOString(), ...data})}); }`;
const inject = {
  '/index.html': `<script>${post}
(async()=>{ await wc.ready; const b=document.getElementById('suite'); const big=b.cloneNode(true); big.id='suiteReport'; big.textContent='Run test suite + send results to Claude'; big.style.cssText='font-size:20px;padding:12px;background:#ffd400;color:#000';
 b.parentNode.prepend(big); big.disabled=false;
 big.addEventListener('click', async()=>{ wc.player.ctx.resume(); big.textContent='Running… (~75 s, keep this tab in front)'; const r=await wc.runSuite(); const c=wc.player.ctx;
  await __post('webcodecs', {sampleRate:c.sampleRate, baseLatencyMs:(c.baseLatency||0)*1000, outputLatencyMs:(c.outputLatency||0)*1000, decoders:document.getElementById('fPath').textContent, tsUncompensated:wc.player.tsUncompensated, tickMs:wc.player.tickMs, frames:{now:wc.player.openFrames,max:wc.player.maxOpen}, cases:r});
  big.textContent='Sent. Thanks!'; });
 const dg=big.cloneNode(false); dg.id='diagReport'; dg.textContent='Timing diagnostics (6 s) + send'; dg.style.cssText=big.style.cssText+';background:#9cf'; big.after(dg);
 dg.addEventListener('click', async()=>{ const p=wc.player, c=p.ctx; c.resume(); dg.textContent='Recording… (6 s)';
  const read=()=>{ const d=p.g.getImageData(0,12,960,1).data, bits=[]; for(let b=0;b<16;b++){const i=(b*60+30)*4; bits.push(d[i]+d[i+1]+d[i+2]>384?1:0);} if(!bits[0]||!bits[15]) return null; let f=0; for(let b=1;b<15;b++) f=f*2+bits[b]; return f; };
  const log=[], oa=p.afterDraw, ob=p.beforeDraw;
  p.beforeDraw=now=>{ ob&&ob(now); const ts=c.getOutputTimestamp?c.getOutputTimestamp():{}; log.push({now, pn:performance.now(), cur:c.currentTime, oc:ts.contextTime, op:ts.performanceTime, T:p.mediaAtSpeaker(now), before:read(), frames:p.frames.length, q:p.vdec&&p.vdec.decodeQueueSize}); };
  p.afterDraw=(now,mt)=>{ oa&&oa(now,mt); const L=log[log.length-1]; if(L){L.drawn=Math.round(mt*60); L.after=read();} };
  await p.setChain({compressor:false,limiter:false,heavyMs:0}); p.setGain(4); p.play(0.5); await new Promise(r=>setTimeout(r,6000)); p.pause();
  p.afterDraw=oa; p.beforeDraw=ob;
  await __post('diag', {base:c.baseLatency, out:c.outputLatency, sampleRate:c.sampleRate, ctxStart:p.ctxStart, pos0:p.pos0, prerollMs:p.prerollMs, log});
  dg.textContent='Sent. Thanks!'; });

 // ---- mic check: record the speaker with the Mac's mic during the suite; round trip = mic onset - tap time ----
 const mc=big.cloneNode(false); mc.id='micReport'; mc.textContent='Mic check: suite + microphone, send'; mc.style.cssText=big.style.cssText+';background:#f9a'; big.after(mc);
 mc.addEventListener('click', async()=>{ const p=wc.player, c=p.ctx; c.resume(); mc.textContent='Asking for the microphone…';
  const prevSession=navigator.audioSession&&navigator.audioSession.type; if(navigator.audioSession) navigator.audioSession.type='play-and-record'; // Safari: 'playback' forbids capture
  let stream; try { stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:1}}); } catch(e){ mc.textContent='Mic refused: '+e.message; return; }
  const track=stream.getAudioTracks()[0];
  await c.audioWorklet.addModule('/mictap.js'); const src=c.createMediaStreamSource(stream), mt=new AudioWorkletNode(c,'mictap'), sink=c.createGain(); sink.gain.value=0;
  src.connect(mt); mt.connect(sink); sink.connect(c.destination);
  const mic=[], taps=[]; mt.port.onmessage=e=>mic.push(e.data);
  const oc=p.onClick; p.onClick=m=>{ const ts=p.outputTs(), now=performance.now(); const assumed= ts? (c.currentTime-(ts.contextTime+(now-ts.performanceTime)/1000)) : null;
    taps.push({t:m.ctxT, H:p.heardPerf(m.ctxT), assumedOutSec:assumed, cur:c.currentTime}); oc(m); };
  mc.textContent='Running suite with mic (~75 s)…'; const r=await wc.runSuite();
  p.onClick=oc; let st=null; try{ st=track.stats? JSON.parse(JSON.stringify({latency:track.stats.latency,averageLatency:track.stats.averageLatency,minimumLatency:track.stats.minimumLatency,maximumLatency:track.stats.maximumLatency})):null }catch(e){}
  const settings=track.getSettings(); stream.getTracks().forEach(t=>t.stop()); src.disconnect(); mt.disconnect(); if(navigator.audioSession&&prevSession) navigator.audioSession.type=prevSession;
  await __post('mic', {sampleRate:c.sampleRate, baseLatencyMs:(c.baseLatency||0)*1000, outputLatencyMs:(c.outputLatency||0)*1000, tsUncompensated:p.tsUncompensated, tickMs:p.tickMs, trackStats:st, trackSettings:settings, audioSession:prevSession, cases:r, rows:wc.rows.map(x=>({tag:x.tag,H:x.H,off:x.off,fr:x.fr})), taps, mic});
  mc.textContent='Sent. Thanks!'; });
})();</script>`,
  '/baseline/index.html': `<script>${post}
(()=>{ const big=document.createElement('button'); big.textContent='Measure delay on + off, send to Claude'; big.style.cssText='font-size:20px;padding:12px;background:#ffd400;color:#000;margin:8px';
 document.body.prepend(big);
 const $=id=>document.getElementById(id);
 const set=on=>{ if($('delayOn').checked!==on) $('delayOn').click(); $('gain').value=400; $('gain').dispatchEvent(new Event('input')); $('play').click(); };
 const grab=on=>[...document.querySelectorAll('#log tr')].map(tr=>[...tr.children].map(td=>td.textContent)).filter(c=>c[1]===(on?'on':'off')&&c[3]!=='n/a').map(c=>+c[3]);
 big.addEventListener('click', async()=>{ big.textContent='Measuring… (~16 s)'; const out={};
  for(const on of [true,false]){ set(on); await new Promise(r=>setTimeout(r,7500)); $('pause').click(); out['delay '+(on?'on':'off')]=grab(on); }
  await __post('baseline', {latencyText: document.body.innerText.match(/latency[^\\n]*/gi)?.slice(0,6), offs: out}); big.textContent='Sent. Thanks!'; }); })();</script>`,
};
http.createServer((req, res) => {
  const u = new URL('http://x' + req.url);
  if (u.pathname === '/duo.html') { res.writeHead(200, { 'Content-Type': 'text/html' }).end(fs.readFileSync('tests/duo.html')); return; }
  if (u.pathname === '/duotap.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(`class M extends AudioWorkletProcessor{constructor(){super();this.q=1e9;this.ns=1e-4}
process(i){const ch=i[0]&&i[0][0];if(ch){for(let n=0;n<ch.length;n++){const a=Math.abs(ch[n]);
 if(a>0.02&&a>12*this.ns&&this.q>9600){this.port.postMessage({r:currentTime+n/sampleRate,a});this.q=0}else this.q++;
 if(this.q>2400)this.ns=this.ns*0.9995+a*0.0005}}return true}}registerProcessor('duotap',M)`); return; }
  if (u.pathname === '/mictap.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(`class M extends AudioWorkletProcessor{constructor(){super();this.q=1e9;this.ns=1e-4}
process(i){const ch=i[0]&&i[0][0];if(ch){for(let n=0;n<ch.length;n++){const a=Math.abs(ch[n]);
 if(a>0.02&&a>12*this.ns&&this.q>24000){this.port.postMessage({r:currentTime+n/sampleRate,a,ns:this.ns});this.q=0}else this.q++;
 if(this.q>2400)this.ns=this.ns*0.9995+a*0.0005}}return true}}registerProcessor('mictap',M)`); return; }
  if (req.method === 'POST' && u.pathname === '/results') {
    let b = ''; req.on('data', d => b += d); req.on('end', () => {
      const j = JSON.parse(b), f = `tests/results-manual-${j.kind}-${Date.now()}.json`; fs.writeFileSync(f, JSON.stringify(j, null, 1));
      console.log('saved', f); res.writeHead(200).end('ok'); }); return; }
  let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, path.normalize(p));
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404).end(); return; }
  const type = types[path.extname(f)] || 'application/octet-stream', size = fs.statSync(f).size;
  if (inject[p]) { const html = fs.readFileSync(f, 'utf8').replace('</body>', inject[p] + '</body>'); res.writeHead(200, { 'Content-Type': type }).end(html); return; }
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (m) { const s = m[1] ? +m[1] : 0, e = m[2] ? +m[2] : size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${s}-${e}/${size}`, 'Content-Length': e - s + 1, 'Accept-Ranges': 'bytes' });
    fs.createReadStream(f, { start: s, end: e }).pipe(res); }
  else { res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes' }); fs.createReadStream(f).pipe(res); }
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`));
