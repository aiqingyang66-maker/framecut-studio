from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
import subprocess,math,wave,numpy as np,sys
D=Path(sys.argv[1]);W,H=960,540
for name,title,sub,c1,c2 in [('01-dawn','DAWN','01  /  FIRST LIGHT',(20,48,80),(242,155,111)),('02-dusk','DUSK','02  /  AFTERGLOW',(31,27,72),(194,93,129)),('03-sea','TIDE','FIELD NOTES  /  COAST',(14,93,102),(102,195,169)),('04-sun','ORBIT','FIELD NOTES  /  SOLAR',(144,72,28),(246,193,80))]:
 im=Image.new('RGB',(W,H));d=ImageDraw.Draw(im)
 for y in range(H):
  u=y/H;d.line((0,y,W,y),fill=tuple(int(a*(1-u)+b*u)for a,b in zip(c1,c2)))
 d.ellipse((660,105,780,225),fill=(250,213,148))
 for j in range(3):
  y=300+60*j;pts=[(x,y+int(27*math.sin(x/96+j)+26*math.cos(x/181+j)))for x in range(-10,W+12,8)]
  d.polygon(pts+[(W,H),(0,H)],fill=tuple(int(v*(.82-.16*j)) for v in c1))
 d.text((52,49),'FRAMECUT   /   MOTION STUDY',font=ImageFont.truetype('C:/Windows/Fonts/arial.ttf',17),fill='white')
 d.text((48,326),title,font=ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf',80),fill='white')
 d.text((54,428),sub,font=ImageFont.truetype('C:/Windows/Fonts/arial.ttf',21),fill='white')
 import io
 raw=io.BytesIO();im.save(raw,format='PNG')
 subprocess.run(['ffmpeg','-v','error','-y','-f','image2pipe','-i','pipe:0','-vf',"zoompan=z='1+on*0.0005':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=150:s=960x540:fps=50",'-t','3','-pix_fmt','yuv420p','-c:v','libx264',str(D/(name+'.mp4'))],input=raw.getvalue(),check=True)
for n,length in [('05-score',5),('06-bell',1)]:
 rate=48000;t=np.arange(rate*length)/rate
 if length==1: samples=.20*np.sin(2*np.pi*988*t)*np.exp(-4*t)
 else:
  samples=np.zeros(len(t))
  for i,f in enumerate([261.63,329.63,392,523.25,440,392,329.63,293.66]):
   u=t-i*.55;samples+=.14*np.sin(2*np.pi*f*u)*np.exp(-3*np.maximum(u,0))*(u>=0)*np.minimum(np.maximum(u,0)*40,1)
 with wave.open(str(D/(n+'.wav')),'wb') as w:
  w.setparams((1,2,rate,0,'NONE',''));w.writeframes((samples*32767).astype('<i2').tobytes())
