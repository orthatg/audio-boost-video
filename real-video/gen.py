# Generates sync-test.mp4: 60 fps 960x540, a click every second, a ms ruler around each click.
import numpy as np, subprocess, wave, sys
from PIL import Image, ImageDraw, ImageFont
W,H,FPS=960,540,60
N_CLICKS=20; FIRST=1.0; DUR=FIRST+N_CLICKS+0.5
SR=48000; WIN=250  # ms each side
clicks=[FIRST+k for k in range(N_CLICKS)]
F=lambda s,b=True: ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans%s.ttf'%('-Bold' if b else ''),s)
M=lambda s: ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf',s)
f14,f18,f22,f28,m40,m22=F(14),F(18),F(22,False),F(28),M(44),M(22)
X0,X1=80,880; px=(X1-X0)/(2*WIN); RY=250
def xof(ms): return X0+(ms+WIN)*px
# audio
n=int(DUR*SR); a=np.zeros(n,np.float32)
L=int(0.005*SR); t=np.arange(L)/SR
click=(0.15*np.sin(2*np.pi*3000*t)*np.exp(-t/0.0008)).astype(np.float32)
for c in clicks:
    i=round(c*SR); a[i:i+L]+=click
with wave.open('/home/user/work/a.wav','wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((a*32767).astype('<i2').tobytes())
# video
p=subprocess.Popen(['ffmpeg','-y','-loglevel','error','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r',str(FPS),'-i','-',
  '-i','/home/user/work/a.wav','-c:v','libx264','-preset','slow','-crf','18','-pix_fmt','yuv420p','-g','60',
  '-c:a','aac','-b:a','128k','-ar','48000','-movflags','+faststart','-shortest',sys.argv[1]],stdin=subprocess.PIPE)
NF=int(DUR*FPS)
for f in range(NF):
    tm=f/FPS
    k=min(range(N_CLICKS),key=lambda i:abs(clicks[i]-tm)); dt=round((tm-clicks[k])*1000,1)
    im=Image.new('RGB',(W,H),(11,15,30)); d=ImageDraw.Draw(im)
    # frame-number barcode: 14 bits, 60x24 blocks across top, between white guard blocks
    for b in range(16):
        bit = 1 if b in (0,15) else (f>>(13-(b-1)))&1
        d.rectangle([b*60,0,b*60+59,23],fill=(255,255,255) if bit else (0,0,0))
    d.text((20,36),'SYNC RULER  ·  one click per second  ·  read the marker when you hear the click',font=f18,fill=(154,166,196))
    # zones
    d.rectangle([X0,RY-70,xof(0),RY+40],fill=(40,20,40)); d.rectangle([xof(0),RY-70,X1,RY+40],fill=(15,40,45))
    d.text((X0+8,RY-64),'◀ PICTURE LATE',font=f18,fill=(240,120,160))
    d.text((X1-8,RY-64),'PICTURE EARLY ▶',font=f18,fill=(120,220,230),anchor='ra')
    # ticks: every frame minor, 50ms labelled
    for i in range(-15,16):
        ms=i*1000/FPS; x=xof(ms); d.line([x,RY+20,x,RY+40],fill=(110,120,150),width=1)
    for ms in range(-WIN,WIN+1,50):
        x=xof(ms); d.line([x,RY+5,x,RY+40],fill=(220,225,240),width=2)
        d.text((x,RY+48),('+' if ms>0 else '')+str(ms),font=f14,fill=(220,225,240),anchor='ma')
    d.line([xof(0),RY-70,xof(0),RY+40],fill=(255,255,255),width=4)
    d.text((xof(0),RY+66),'ms',font=f14,fill=(154,166,196),anchor='ma')
    # marker
    if abs(dt)<=WIN:
        x=xof(dt); col=(255,214,0) if abs(dt)>1 else (255,255,255)
        d.rectangle([x-5,RY-50,x+5,RY+40],fill=col)
        d.polygon([(x-14,RY-62),(x+14,RY-62),(x,RY-48)],fill=col)
    # flash at the click frame and 2 decaying frames
    fi=int(round(dt*FPS/1000))
    if 0<=fi<=2:
        v=[255,130,60][fi]; d.ellipse([480-70,400-70+0,480+70,400+70],fill=(v,v,v))
    else:
        d.ellipse([480-70,400-70,480+70,400+70],outline=(60,70,100),width=3)
    d.text((480,400),'CLICK',font=f14,fill=(90,100,130) if not 0<=fi<=2 else (0,0,0),anchor='mm')
    # numeric readout
    s=('+' if dt>0 else '')+f'{dt:.1f} ms' if abs(dt)<=WIN else '—'
    d.text((60,380),'this frame vs click',font=f14,fill=(154,166,196))
    d.text((60,400),s,font=m40,fill=(255,214,0))
    d.text((900,380),f'click {k+1}/{N_CLICKS}',font=f18,fill=(220,225,240),anchor='ra')
    d.text((900,410),f't {tm:6.3f} s',font=m22,fill=(220,225,240),anchor='ra')
    d.text((900,440),f'frame {f}',font=m22,fill=(154,166,196),anchor='ra')
    # progress
    d.rectangle([0,H-8,W*tm/DUR,H],fill=(224,17,95))
    p.stdin.write(im.tobytes())
p.stdin.close(); p.wait(); print('ok',NF)
