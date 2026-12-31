"""Offline preflight for DASH timelines, HLS byte ranges, malformed JSON and native framing."""
import json
import queue
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app
import browser_ui
import json_stream
import native_host
from unittest.mock import patch, MagicMock

assert app.next_name('第九期')=='第十期'
assert app.next_name('第一百零九課')=='第一百一十課'
assert app.next_name('Lesson009 1080p')=='Lesson010 1080p'
with tempfile.TemporaryDirectory(dir=app.BASE) as temp:
    with patch.object(native_host,'BASE',Path(temp)), patch.object(native_host.subprocess,'Popen') as spawn:
        folder=Path(temp)/'.state'
        folder.mkdir()
        (folder/'settings.json').write_text('{"token":"fake"}')
        response=MagicMock()
        response.__enter__.return_value.status=200
        with patch.object(native_host,'urlopen',side_effect=[TimeoutError(),response]):
            assert not native_host.connect()['ok']
        with patch.object(native_host,'urlopen',side_effect=TimeoutError()),patch.object(native_host.socket,'socket') as sock:
            sock.return_value.__enter__.return_value.bind.side_effect=OSError()
            assert not native_host.connect()['ok']
        spawn.assert_not_called()

for document in ({'video':[]}, {'video':[None]}, {'video':[{}]}, {'video':[{}],'audio':None}):
    try:
        json_stream.validate(document)
    except ValueError:
        pass
    else:
        raise AssertionError('Malformed JSON accepted')
assert not json_stream.complete_fragment(b'\x00\x00\x01\x00moofshort')
with tempfile.TemporaryDirectory(dir=app.BASE, prefix='formats-') as directory:
    root=Path(directory)
    common=[app.executable('ffmpeg'),'-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=10',
            '-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','2','-c:v','libx264','-g','10','-c:a','aac']
    for extra in (['-f','dash','-use_timeline','1','-use_template','1',str(root/'test.mpd')],
                  ['-f','hls','-hls_segment_type','fmp4','-hls_flags','single_file','-hls_time','1',str(root/'test.m3u8')]):
        subprocess.run(common+extra,check=True,creationflags=app.HIDDEN,cwd=root)
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self,*args,**kwargs):super().__init__(*args,directory=root,**kwargs)
        def log_message(self,*args):pass
        def do_GET(self):
            if not self.headers.get('Range'):
                return super().do_GET()
            data=Path(self.translate_path(self.path)).read_bytes()
            start,end=self.headers['Range'].removeprefix('bytes=').split('-')
            start=int(start);end=int(end) if end else len(data)-1
            payload=data[start:end+1]
            self.send_response(206)
            self.send_header('Content-Range',f'bytes {start}-{end}/{len(data)}')
            self.send_header('Content-Length',str(len(payload)))
            self.end_headers();self.wfile.write(payload)
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        app.STATE=root
        manager=app.App.__new__(app.App)
        manager.events=queue.Queue()
        for name in ('test.mpd','test.m3u8'):
            source={'url':f'http://127.0.0.1:{server.server_port}/{name}','page':''}
            app.inspect_manifest(source['url'])
            assert browser_ui.thumbnail(source,app.inspect_manifest,app.executable,app.UA,app.HIDDEN)['image'].startswith('data:image/jpeg;')
            job=dict(id=name, source=source, destination=root/(name+'.mp4'), quality='最高可用',
                     limit=0, cancel=threading.Event(), process=None)
            manager.download(job)
            event=manager.events.queue[-1]
            assert event[2]=='已完成' and '有聲音' in event[3],event
    finally:
        server.shutdown();server.server_close()
message=json.dumps({'action':'invalid'}).encode()
with tempfile.TemporaryDirectory() as folder:
    host = Path(folder) / 'native_host.py'
    host.write_bytes((app.BASE / host.name).read_bytes())
    origin = 'chrome-extension://' + 'a' * 32 + '/'
    (host.parent / 'native-host.json').write_text(json.dumps({'allowed_origins':[origin]}), encoding='utf8')
    result = subprocess.run([sys.executable, str(host), origin],
        input=struct.pack('<I',len(message))+message,capture_output=True,check=True)
length=struct.unpack('<I',result.stdout[:4])[0]
assert len(result.stdout[4:])==length and json.loads(result.stdout[4:])['ok'] is False
print('PASS DASH timeline, HLS fMP4 byte ranges, malformed JSON, truncated fragment and native framing')
