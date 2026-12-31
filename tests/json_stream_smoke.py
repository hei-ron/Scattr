import base64, json, sys, tempfile, subprocess, threading, queue
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
BASE=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE))
import app, json_stream, browser_ui
sample_track=lambda height:dict(format='dash',height=height,init_segment=base64.b64encode(b'init').decode(),segments=[{'url':'part.m4s'}])
sample=dict(video=[sample_track(720),sample_track(1080)],audio=[sample_track(0)])
json_stream.validate(sample)
assert json_stream.select_tracks(sample,'720p')[0]['height']==720
assert len(json_stream.select_tracks(sample,'最高可用'))==2
with tempfile.TemporaryDirectory(dir=BASE) as temp:
 root=Path(temp).resolve()
 tracks={}
 for kind in ('video','audio'):
  folder=root/kind
  folder.mkdir()
  args=['-f','lavfi','-i','testsrc2=size=320x180:rate=12','-c:v','libx264','-g','12','-an'] if kind=='video' else ['-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-c:a','aac']
  subprocess.run([app.executable('ffmpeg'),'-v','error',*args,'-t','3','-f','hls','-hls_segment_type','fmp4','-hls_fmp4_init_filename','init.mp4','-hls_time','1','-hls_list_size','0',str(folder/'list.m3u8')],check=True,cwd=folder,creationflags=app.HIDDEN)
  segments=[{'url':p.name,'size':p.stat().st_size + 1} for p in sorted(folder.glob('*.m4s'))]
  tracks[kind]=[dict(format='dash',height=180,bitrate=50000,base_url=kind+'/',init_segment=base64.b64encode((folder/'init.mp4').read_bytes()).decode(),segments=segments)]
 (root/'playlist.json').write_text(json.dumps(dict(base_url='./',**tracks)))
 (root/'bad.txt').write_text('not a video segment')
 requests=[]
 offline=True
 class Handler(SimpleHTTPRequestHandler):
  def __init__(self,*a,**k):super().__init__(*a,directory=str(root),**k)
  def log_message(self,*args):pass
  def do_GET(self):
   requests.append(self.path)
   if offline and self.path=='/video/list1.m4s':
    return self.send_error(503)
   super().do_GET()
 server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
 threading.Thread(target=server.serve_forever,daemon=True).start()
 try:
  source=dict(url=f'http://127.0.0.1:{server.server_port}/playlist.json',page='',kind='JSON 分段清單')
  try:
   json_stream.fetch(f'http://127.0.0.1:{server.server_port}/bad.txt','',threading.Event(),expected=1)
  except ValueError:
   pass
  else:
   raise AssertionError('Invalid mismatched segment was accepted')
  thumb=browser_ui.thumbnail(source,app.inspect_manifest,app.executable,app.UA,app.HIDDEN)
  assert thumb['image'].startswith('data:image/jpeg;base64,/9j')
  def estimate():
   return json_stream.estimate(tracks,source['url'],source,threading.Event(),app.executable('ffprobe'),app.HIDDEN)
  result=estimate()
  assert '約 00:00:03' in result['text'],result
  assert result['sizes']['最高可用']==result['sizes']['180p']>0
  bare=json.loads(json.dumps(tracks))
  for kind in ('video','audio'):
   del bare[kind][0]['bitrate']
   for part in bare[kind][0]['segments']:
    del part['size']
  measured=json_stream.estimate(bare,source['url'],source,threading.Event(),app.executable('ffprobe'),app.HIDDEN)
  assert '約 00:00:03' in measured['text'] and measured['sizes']['180p']>0
  for segment in tracks['video'][0]['segments']:
   segment['duration']=1
  requests.clear()
  assert '約' not in estimate()['text'] and not requests
  for segment in tracks['video'][0]['segments']:
   del segment['duration']
  app.STATE=root/'state'
  app.STATE.mkdir()
  manager=app.App.__new__(app.App)
  manager.events=queue.Queue()
  job=dict(id='test',source=source,destination=root/'result.mp4',quality='最高可用',limit=2,cancel=threading.Event(),process=None)
  requests.clear()
  manager.download(job)
  assert manager.events.queue[-1][2]=='失敗'
  assert requests.count('/video/list0.m4s')==1
  stage=app.stage_for(job)
  with (stage/'track-0.mp4').open('ab') as partial:
   partial.write(b'interrupted')
  offline=False
  tracks['video'][0]['height']=181
  (root/'playlist.json').write_text(json.dumps(dict(base_url='./',**tracks)))
  manager.download(job)
  assert '清單已變更' in manager.events.queue[-1][3]
  tracks['video'][0]['height']=180
  (root/'playlist.json').write_text(json.dumps(dict(base_url='./',**tracks)))
  job['limit']=0
  manager.download(job)
  assert requests.count('/video/list0.m4s')==1 and not stage.exists()
  events=[]
  while not manager.events.empty():events.append(manager.events.get())
  assert events[-1][2]=='已完成',events[-1]
  assert '有聲音' in events[-1][3]
  assert (root/'result.mp4').exists()
  print('PASS synthetic JSON structure and quality selection; local JSON segments, thumbnail, rate-controlled download and FFmpeg audio/video merge')
 finally:
  server.shutdown();server.server_close()
