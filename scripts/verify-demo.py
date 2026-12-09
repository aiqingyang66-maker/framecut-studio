import subprocess,json,sys
from pathlib import Path
import numpy as np
D=Path(sys.argv[1]); film=D/'Daylight-1080p50.mp4'
def run(*args):return subprocess.check_output([str(x) for x in args])
def rgb(file,time,size):
 return np.frombuffer(run('ffmpeg','-v','error','-ss',time,'-i',file,'-frames:v','1','-vf','scale=%d:%d'%size,'-pix_fmt','rgb24','-f','rawvideo','-'),np.uint8).reshape(size[1],size[0],3).astype(float)
probe=json.loads(run('ffprobe','-v','error','-show_entries','stream=codec_name,width,height,r_frame_rate,nb_frames,duration','-of','json',film))
v,a=probe['streams'];assert(v['width'],v['height'],v['r_frame_rate'],v['nb_frames'])==(1920,1080,'50/1','300')
assert a['codec_name']=='aac' and abs(float(a['duration'])-6)<.03
p=json.loads((D/'Daylight.framecut.json').read_text(encoding='utf8'));assert all((D/asset['path']).exists() and not Path(asset['path']).is_absolute() for asset in p['assets'])
report={'streams':probe['streams'],'pixel_checks':[]}
for t,source,start,x,y,w,h in [(0.6,'01-dawn',0,0,0,960,540),(4.5,'02-dusk',3,0,0,960,540),(1.8,'03-sea',1,605,32,307,173),(3.4,'03-sea',1,605,32,307,173),(3.4,'04-sun',2.5,48,54,230,130)]:
 dst=rgb(film,t,(960,540))[y:y+h,x:x+w];orig=rgb(D/'media'/(source+'.mp4'),t-start,(w,h))
 mae=float(np.abs(dst[4:-4,4:-4]-orig[4:-4,4:-4]).mean());assert mae<5,(t,source,mae)
 report['pixel_checks'].append(dict(t=t,source=source,mean_abs_error=round(mae,2)))
def pcm(file):
 return np.frombuffer(run('ffmpeg','-v','error','-i',file,'-vn','-ac','1','-ar','48000','-f','f32le','-'),np.float32)
mix=pcm(film)
for t in [.15,5.8]:assert np.max(np.abs(mix[int(t*48000):int((t+.1)*48000)]))<.001
for name,at,offset in [('05-score',.5,.1),('06-bell',3,0.02)]:
 src=pcm(D/'media'/(name+'.wav'));i=int(offset*48000);j=round((at+offset)*48000);n=9600
 corr=float(np.corrcoef(src[i:i+n],mix[j:j+n])[0,1]);report[name+'_correlation']=round(corr,3);assert corr>(.9 if name=='05-score' else .25),corr
print(json.dumps(report,indent=2));(D/'verification.json').write_text(json.dumps(report,indent=2),encoding='utf8')
