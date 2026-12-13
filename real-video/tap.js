class Tap extends AudioWorkletProcessor{constructor(){super();this.q=1e9}
process(i){const ch=i[0]&&i[0][0];if(ch){for(let n=0;n<ch.length;n++){const a=Math.abs(ch[n]);if(a>0.03&&this.q>9600){this.port.postMessage(currentTime+n/sampleRate)}this.q=a>0.03?0:this.q+1}}return true}}
registerProcessor('tap',Tap)
