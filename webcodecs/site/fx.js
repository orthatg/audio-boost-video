// AudioWorklet processors for the WebCodecs sync prototype.
// tap: detects each test click after the effect chain, and tracks the peak level (for clipping checks).
class Tap extends AudioWorkletProcessor{
  constructor(){super();this.q=1e9;this.peak=0;this.over=0;this.n=0;this.port.onmessage=e=>{if(e.data==='resetPeak'){this.peak=0;this.over=0}}}
  process(i,o){const inp=i[0],out=o[0];for(let c=0;c<out.length;c++){const x=inp[c]||inp[0];if(x)out[c].set(x)} // pass audio through to the speakers
    const ch=inp&&inp[0];if(ch){for(let n=0;n<ch.length;n++){const a=Math.abs(ch[n]);if(a>this.peak)this.peak=a;if(a>=1)this.over++;
    if(a>0.03&&this.q>9600)this.port.postMessage({type:'click',t:currentTime+n/sampleRate});this.q=a>0.03?0:this.q+1}
    if((this.n+=ch.length)>=sampleRate/4){this.n=0;this.port.postMessage({type:'peak',peak:this.peak,over:this.over})}}return true}}
registerProcessor('tap',Tap);
// delayfx: a fixed block delay, standing in for heavy processing (FFT, convolution, look-ahead) that adds latency.
class DelayFx extends AudioWorkletProcessor{
  constructor(o){super();this.d=Math.max(0,o.processorOptions.samples|0);this.buf=[];this.w=0}
  process(i,o){const inp=i[0],out=o[0];for(let c=0;c<out.length;c++){const x=inp[c]||inp[0],y=out[c];
      if(!this.buf[c])this.buf[c]=new Float32Array(this.d+1);const b=this.buf[c],L=b.length;let w=this.w;
      for(let n=0;n<y.length;n++){b[w]=x?x[n]:0;y[n]=b[(w+1)%L];w=(w+1)%L}if(c===out.length-1)this.w=w}
    if(!out.length)return true;return true}}
registerProcessor('delayfx',DelayFx);
// limiter: look-ahead brickwall limiter, linked channels. Adds `look` samples of latency.
class Limiter extends AudioWorkletProcessor{
  constructor(o){super();const p=o.processorOptions;this.look=p.look|0;this.ceil=p.ceil;this.rel=1/(p.releaseMs*sampleRate/1000);
    this.need=new Float32Array(this.look+1).fill(1);this.dl=[];this.w=0;this.g=1}
  process(i,o){const inp=i[0],out=o[0];if(!out.length)return true;const C=out.length,N=out[0].length,L=this.look+1;
    for(let c=0;c<C;c++)if(!this.dl[c])this.dl[c]=new Float32Array(L);
    for(let n=0;n<N;n++){let pk=0;for(let c=0;c<C;c++){const x=(inp[c]||inp[0]||[])[n]||0;this.dl[c][this.w]=x;const a=Math.abs(x);if(a>pk)pk=a}
      this.need[this.w]=pk>this.ceil?this.ceil/pk:1;let m=1;for(let k=0;k<L;k++)if(this.need[k]<m)m=this.need[k];
      this.g=m<this.g?m:Math.min(m,this.g+this.rel);const r=(this.w+1)%L;
      for(let c=0;c<C;c++)out[c][n]=this.dl[c][r]*this.g;this.w=r}
    return true}}
registerProcessor('limiter',Limiter);
