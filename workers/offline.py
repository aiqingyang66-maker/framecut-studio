"""Offline media worker. Only fixed DSP/ONNX operations; never evaluates prompt code."""
import sys,os,json,math,wave,subprocess,tempfile
from pathlib import Path
sys.stdin.reconfigure(encoding='utf-8'); sys.stdout.reconfigure(encoding='utf-8')
def main(q):
 import numpy as np
 from PIL import Image,ImageDraw,ImageFont
 from io import BytesIO
 mode=q['name'];root=Path(q.get('models') or '.'); file=q.get('source');out=q.get('output')
 start=q.get('start',0);dur=q['duration'];prompt=q.get('text','')
 def proc(args,raw=None):
  p=subprocess.run(args,input=raw,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=120)
  if p.returncode: raise ValueError(p.stderr.decode(errors='replace')[-350:])
  return p.stdout
 def ff(*args,raw=None):return proc(['ffmpeg','-hide_banner','-v','error','-nostdin','-y',*map(str,args)],raw)
 def model(rel):
  import onnxruntime as ort
  op=ort.SessionOptions();op.log_severity_level=3;op.intra_op_num_threads=2
  return ort.InferenceSession(str(root/rel),sess_options=op,providers=['CPUExecutionProvider'])
 def sound(path,rate):
  return np.frombuffer(ff('-ss',start,'-t',dur,'-protocol_whitelist','file','-i',path,'-vn','-ac',1,'-ar',rate,'-f','f32le','-'),dtype='<f4')
 def wav(x,rate):
  with wave.open(out,'wb') as w:
   w.setparams((1,2,rate,0,'NONE',''));w.writeframes((np.clip(x,-1,1)*32767).astype('<i2').tobytes())
 def frames(size,hz):
  raw=ff('-ss',start,'-t',dur,'-protocol_whitelist','file','-i',file,'-an','-vf',f'fps={hz},scale={size}:{size}:force_original_aspect_ratio=decrease,pad={size}:{size}:(ow-iw)/2:(oh-ih)/2','-f','rawvideo','-pix_fmt','rgb24','-')
  if not raw: raise ValueError('空视频区间')
  return np.frombuffer(raw,np.uint8).reshape(-1,size,size,3)
 if mode=='asr':
  import sherpa_onnx
  x=sound(file,16000)
  rec=sherpa_onnx.OfflineRecognizer.from_sense_voice(model=str(root/'sensevoice-small/model.int8.onnx'),tokens=str(root/'sensevoice-small/tokens.txt'),num_threads=2,use_itn=True)
  stream=rec.create_stream();stream.accept_waveform(16000,x);rec.decode_stream(stream)
  res=stream.result;tokens=list(res.tokens);times=list(res.timestamps)
  words=[]
  if len(tokens)==len(times):
   for i,t in enumerate(times):
    end=min(len(x)/16000,times[i+1] if i+1<len(times) else len(x)/16000)
    if end>t and tokens[i].strip():words.append({'start':start+t,'end':start+end,'text':tokens[i]})
  text=res.text.strip()
  return {'note':'SenseVoice 选区转录；只有模型提供时才返回 token 时标','transcript':([{'start':start,'end':start+len(x)/16000,'text':text,**({'words':words} if words else {})}] if text else [])}
 if mode=='matte':
  s=model('u2net_human_seg.onnx'); key=s.get_inputs()[0].name; images=frames(320,6)
  dst=[]
  for im in images:
   x=((im.astype('float32')/255-np.array([.485,.456,.406],np.float32))/np.array([.229,.224,.225],np.float32)).transpose(2,0,1)[None]
   m=np.clip(s.run([s.get_outputs()[0].name],{key:x})[0][0,0],0,1)[...,None]
   dst.append((im*m+np.array([24,175,83])*(1-m)).astype('uint8').tobytes())
  ff('-f','rawvideo','-pix_fmt','rgb24','-s','320x320','-r',6,'-i','pipe:0','-an','-c:v','libx264','-pix_fmt','yuv420p',out,raw=b''.join(dst))
  return {'note':'U²-Net 人像绿幕预览，320×320 / 6fps，无音轨；非透明通道。','frames':len(images)}
 if mode in ('identify','gallery'):
  import cv2,sqlite3
  db=sqlite3.connect(q['gallery']);db.execute('CREATE TABLE IF NOT EXISTS persons (name TEXT PRIMARY KEY, embedding BLOB NOT NULL)')
  if mode=='gallery' and prompt.startswith('删除:'):
   with db: n=db.execute('DELETE FROM persons WHERE name=?',(prompt[3:].strip(),)).rowcount
   return {'removed':n}
  known=[(n,np.frombuffer(b,np.float32)) for n,b in db.execute('SELECT name,embedding FROM persons')]
  if mode=='gallery' and not prompt.strip():return {'people':[n for n,_ in known]}
  detector=cv2.FaceDetectorYN.create(str(root/'face/face_detection_yunet_2023mar.onnx'),'',(640,640),.85)
  recog=cv2.FaceRecognizerSF.create(str(root/'face/face_recognition_sface_2021dec.onnx'),'')
  observations=[]
  for ti,im in enumerate(frames(640,2)):
   img=np.ascontiguousarray(im[:,:,::-1]);_,faces=detector.detect(img)
   if faces is None:continue
   if mode=='gallery' and len(faces)!=1:raise ValueError('登记时需选择仅包含一个人的清晰画面')
   for face in faces:
    feat=recog.feature(recog.alignCrop(img,face)).flatten();feat/=max(1e-8,np.linalg.norm(feat))
    if mode=='gallery':
     if len(prompt.strip())>60:raise ValueError('姓名过长')
     with db:db.execute('INSERT OR REPLACE INTO persons VALUES (?,?)',(prompt.strip(),feat.astype(np.float32).tobytes()))
     return {'enrolled':prompt.strip(),'note':'登记单个样本，可用 删除:姓名 移除'}
    score,n=max(((float(feat@v),n) for n,v in known),default=(0,''))
    observations.append({'time':start+ti/2,'name':n if score>.48 else '未匹配','similarity':round(score,3)})
  if mode=='gallery':raise ValueError('选区没有检测到可登记的人脸')
  return {'observations':observations,'note':'仅匹配本机显式登记的人物；分数不是身份认证。'}
 if mode in ('faces','track','facecheck'):
  roi=None
  if mode=='facecheck':
   roi=[float(t) for t in prompt.split(',')]
   if len(roi)!=4 or not all(0<=x<=1 for x in roi) or roi[2]<=roi[0] or roi[3]<=roi[1]:raise ValueError('需要正方形补边画布上的区域 x1,y1,x2,y2')
  s=model('face/face_detection_yunet_2023mar.onnx');images=frames(640,2)
  prev={};seq=[];counter=0
  for t,im in enumerate(images):
   data=dict(zip([i.name for i in s.get_outputs()],s.run(None,{s.get_inputs()[0].name:im[:,:,::-1].transpose(2,0,1)[None].astype('float32')})))
   cand=[]
   for k in (8,16,32):
    score=np.sqrt(np.clip(data['cls_'+str(k)].flatten()*data['obj_'+str(k)].flatten(),0,1))
    for idx in np.where(score>.8)[0]:
     grid=640//k;dx,dy,lw,lh=data['bbox_'+str(k)][0,idx];cx=(idx%grid+dx)*k/640;cy=(idx//grid+dy)*k/640
     w,h=np.exp(np.clip([lw,lh],-10,10))*k/640
     cand.append((float(score[idx]),[max(0,float(cx-w/2)),max(0,float(cy-h/2)),min(1,float(cx+w/2)),min(1,float(cy+h/2))]))
   def iou(a,b):
    area=max(0,min(a[2],b[2])-max(a[0],b[0]))*max(0,min(a[3],b[3])-max(a[1],b[1]))
    return area/max(1e-8,(a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-area)
   boxes=[];assigned={}
   for score,b in sorted(cand,reverse=True):
    if any(iou(b,c)>.35 for c in boxes):continue
    boxes.append(b); best=max(((iou(b,c),j) for j,c in prev.items() if j not in assigned),default=(0,0))
    if best[0]>.25:j=best[1]
    else: counter+=1;j=counter
    assigned[j]=b
   prev=assigned;seq.append({'time':start+t/2,'faces':[{'track':j,'box':[round(x,4) for x in b]}for j,b in assigned.items()]})
  if roi is not None:
   for sample in seq:
    for f in sample['faces']:
     a=f['box'];f['occludedFraction']=round(max(0,min(a[2],roi[2])-max(a[0],roi[0]))*max(0,min(a[3],roi[3])-max(a[1],roi[1]))/max(1e-9,(a[2]-a[0])*(a[3]-a[1])),3)
  return {'samples':seq,'note':'框坐标相对等比补边的正方形画面；track 仅为短时人脸框关联，不识别人物身份。不能只凭这些框判定遮挡。'}
 if mode=='clap':
  from tokenizers import Tokenizer
  x=sound(file,48000)
  if len(x)<1:raise ValueError('没有音频')
  x=np.resize(x,480000) if len(x)<480000 else x[:480000]
  fr=np.lib.stride_tricks.sliding_window_view(np.pad(x,(512,512),mode='reflect'),1024)[::480]
  mel=lambda x:2595*np.log10(1+x/700)
  freq=mel(np.fft.rfftfreq(1024,1/48000));edges=np.linspace(mel(50),mel(14000),66)
  bank=np.maximum(0,np.minimum((freq-edges[:-2,None])/(edges[1:-1]-edges[:-2])[:,None],(edges[2:,None]-freq)/(edges[2:]-edges[1:-1])[:,None]))
  power=abs(np.fft.rfft(fr*np.hanning(1025)[:-1]))**2
  feat=(10*np.log10(np.maximum(power@bank.T,1e-10))).astype('float32')[None,None]
  aud=model('clap/audio_model_quantized.onnx');txt=model('clap/text_model_quantized.onnx');tokenizer=Tokenizer.from_file(str(root/'clap/tokenizer.json'))
  av=aud.run(None,{aud.get_inputs()[0].name:feat})[0].flatten()
  tags=[t.strip() for t in prompt.split('|') if t.strip()][:8] or ['calm piano music','energetic dance music','human speech']
  ranking=[]
  for tag in tags:
   ids=tokenizer.encode(tag).ids[:77];v=txt.run(None,{txt.get_inputs()[0].name:np.asarray([ids],np.int64)})[0].flatten()
   ranking.append({'tag':tag,'similarity':round(float(av@v/(np.linalg.norm(av)*np.linalg.norm(v)+1e-8)),4)})
  return {'ranking':sorted(ranking,key=lambda x:-x['similarity']),'note':'CLAP 对当前片段与英文描述排序。使用 | 分隔候选，不是联网曲库。'}
 if mode=='process':
  vf={'水平翻转':'hflip','垂直翻转':'vflip','旋转90':'transpose=clock','黑白':'hue=s=0'}.get(prompt.strip())
  if not vf:raise ValueError('选择：水平翻转、垂直翻转、旋转90、黑白。不能执行任意代码。')
  ff('-ss',start,'-t',dur,'-protocol_whitelist','file','-i',file,'-map','0:v:0','-map','0:a:0?','-vf',vf,'-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',out)
  return {'note':'允许列表处理：'+prompt}
 if mode=='repair':
  import cv2
  box=[float(t) for t in prompt.split(',')]
  if len(box)!=4 or not all(math.isfinite(v) and 0<=v<=1 for v in box) or not(box[0]<box[2] and box[1]<box[3]):raise ValueError('填写归一化区域 x1,y1,x2,y2，例如 0.3,0.2,0.5,0.4（相对于正方形补边画布）')
  if mode=='repair':
   images=frames(320,6);mask=np.zeros((320,320),np.uint8);x,y,r,b=[round(t*320) for t in box];mask[y:b,x:r]=255
   raw=b''.join(cv2.inpaint(im,mask,3,cv2.INPAINT_TELEA).tobytes() for im in images)
   ff('-f','rawvideo','-pix_fmt','rgb24','-s','320x320','-r',6,'-i','pipe:0','-an','-c:v','libx264','-pix_fmt','yuv420p',out,raw=raw)
   return {'note':'局部像素修补小样；不含音轨。'}
 if mode in ('speaker','timbre'):
  x=sound(file,16000)
  if len(x)<8000:raise ValueError('需要至少半秒音频')
  if mode=='timbre':
   a=np.abs(np.fft.rfft(np.lib.stride_tricks.sliding_window_view(x,1024)[::512]*np.hanning(1024))).mean(axis=0)
   f=np.fft.rfftfreq(1024,1/16000)
   return {'rms':round(float(np.sqrt(np.mean(x*x))),4),'centroidHz':round(float((a*f).sum()/max(1e-9,a.sum()))),'note':'频谱听感描述，不是 CLAP 语义检索。'}
  s=model('speaker/3dspeaker_campplus_zh_16k.onnx')
  m=lambda hz:1127*np.log1p(hz/700)
  edges=np.linspace(m(20),m(8000),82); freq=m(np.fft.rfftfreq(512,1/16000))
  bank=np.maximum(0,np.minimum((freq-edges[:-2,None])/(edges[1:-1]-edges[:-2])[:,None],(edges[2:,None]-freq)/(edges[2:]-edges[1:-1])[:,None]))
  fr=np.lib.stride_tricks.sliding_window_view(x*32768,400)[::160].copy();fr-=fr.mean(axis=1,keepdims=True);fr[:,1:]-=.97*fr[:,:-1].copy();fr[:,0]*=.03
  feat=np.log(np.maximum(1e-6,abs(np.fft.rfft(fr*(np.hanning(400)**.85),512))**2@bank.T));feat-=feat.mean(axis=0)
  v=s.run(None,{s.get_inputs()[0].name:feat[None].astype('float32')})[0].flatten();v/=max(1e-8,np.linalg.norm(v))
  return {'embedding':v.round(5).tolist(),'note':'所选音频片段的 CAMPPlus 声纹，不是自动分人或身份认证。'}
 if mode=='stems':
  s=model('spleeter-2stems/vocals.fp16.onnx')
  raw=np.frombuffer(ff('-ss',start,'-t',dur,'-protocol_whitelist','file','-i',file,'-vn','-ac',2,'-ar',44100,'-f','f32le','-'),'<f4').reshape(-1,2)
  n=4096;hop=1024;win=np.hanning(n+1)[:-1].astype('float32')
  padded=np.pad(raw,((n//2,n//2+hop),(0,0)));fr=np.lib.stride_tricks.sliding_window_view(padded,n,axis=0)[::hop]
  spec=np.fft.rfft(fr*win,axis=-1);T=len(fr);mag=np.abs(spec[:,:,:1024]).transpose(1,0,2).astype('float32')
  packed=np.pad(mag,((0,0),(0,(-T)%512),(0,0))).reshape(2,-1,512,1024)
  voice=s.run(None,{'x':packed})[0].reshape(2,-1,1024)[:,:T,:];ratio=np.clip(voice/np.maximum(mag,1e-7),0,1)
  target=np.zeros_like(spec);target[:,:,:1024]=spec[:,:,:1024]*ratio.transpose(1,0,2)
  inv=np.fft.irfft(target,n=n,axis=-1)*win;buf=np.zeros_like(padded);weight=np.zeros(len(buf))
  for i,f in enumerate(inv):
   j=i*hop;buf[j:j+n]+=f.T;weight[j:j+n]+=win**2
  y=(buf/np.maximum(weight[:,None],1e-6))[n//2:n//2+len(raw)]
  with wave.open(out,'wb') as w:
   w.setparams((2,2,44100,0,'NONE',''));w.writeframes((np.clip(y,-1,1)*32767).astype('<i2').tobytes())
  return {'note':'Spleeter 人声估计，仅输出选区声轨；实际分离质量依赖素材。'}
 if mode=='tts':
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/'text.txt';p.write_text(prompt or 'FrameCut',encoding='utf-8')
   env=dict(os.environ,FC_TEXT=str(p),FC_WAV=out)
   cmd="Add-Type -AssemblyName System.Speech;$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;try{$s.SetOutputToWaveFile($env:FC_WAV);$s.Speak([IO.File]::ReadAllText($env:FC_TEXT))}finally{$s.Dispose()}"
   subprocess.run(['powershell.exe','-NoProfile','-NonInteractive','-Command',cmd],check=True,env=env,timeout=90,stdout=subprocess.DEVNULL)
  return {'note':'Windows 本地语音，仅合成，不克隆。'}
 if mode in ('music','sfx'):
  rate=48000;t=np.arange(round(rate*dur))/rate
  if mode=='sfx':
   f=880 if '低' not in prompt else 220;x=.32*np.sin(2*np.pi*f*t)*np.exp(-5*t)
  else:
   bpm=q.get('bpm',100);step=60/bpm/2;notes=np.array([0,4,7,12,9,7,4,2]);i=(t/step).astype(int)
   f=220*2**(notes[i%len(notes)]/12);u=t-i*step;x=.26*np.sin(2*np.pi*f*u)*np.minimum(1,u*100)*np.exp(-6*u)
  wav(x,rate);return {'note':'本地程序合成，不是训练过的音频生成模型。'}
 if mode in ('draw','motion'):
  w,h=640,360;steps=int(dur*12) if mode=='motion' else 1;files=[]
  try:font=ImageFont.truetype(os.path.join(os.environ.get('WINDIR','C:/Windows'),'Fonts','msyh.ttc'),32)
  except OSError:font=ImageFont.load_default()
  for i in range(steps):
   im=Image.new('RGB',(w,h),(19,27,49));d=ImageDraw.Draw(im)
   dx=int(200*i/max(1,steps-1));d.rounded_rectangle((38+dx,68,390+dx,280),22,fill=(67,79,150));d.text((55+dx,150),prompt[:16] or 'FrameCut',font=font,fill='white')
   files.append(im.tobytes())
  ff('-f','rawvideo','-pix_fmt','rgb24','-s','640x360','-r',12,'-i','pipe:0','-vf',('tpad=stop_mode=clone:stop_duration='+str(dur) if steps==1 else 'null'),'-t',dur,'-c:v','libx264','-pix_fmt','yuv420p',out,raw=b''.join(files))
  return {'note':'可控模板绘制/动画；不执行模型生成的代码。'}
 raise ValueError('不支持的本地操作')
try: print(json.dumps(main(json.load(sys.stdin)),ensure_ascii=False,allow_nan=False))
except Exception as e: print(str(e)[:600],file=sys.stderr);sys.exit(1)
