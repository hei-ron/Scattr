"""Offline regression checks using synthetic video and a local HTTP server."""
import importlib.util
import base64
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import tempfile
import threading
import time
import tkinter as tk
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen
from urllib.error import HTTPError

BASE = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('streamlesson', BASE / 'app.py')
sys.path.insert(0,str(BASE))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
module.PORT = 48765 if os.environ.get('STREAMLESSON_BROWSER') else 48764


def pump(root, predicate, timeout=90):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        root.update()
        if predicate():
            return
        time.sleep(0.03)
    raise AssertionError('Timed out')


def main():
    assert module.clean_name('CON') == '_CON'
    assert module.clean_name('A/B: C?') == 'A_B_ C_'
    assert module.next_name('lesson 009') == 'lesson 010'
    assert module.next_name('Chapter 3 - lesson 9') == 'Chapter 3 - lesson 10'
    with tempfile.TemporaryDirectory(prefix='smoke-', dir=BASE) as directory:
        work = Path(directory)
        module.STATE = work / 'state'
        web = work / 'web'
        web.mkdir()
        ffmpeg = module.executable('ffmpeg')
        subprocess.run([ffmpeg, '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
                        'testsrc2=size=640x360:rate=12', '-t', '8', '-c:v', 'libx264', '-preset', 'ultrafast',
                        '-g', '24', '-b:v', '800k', '-an', '-f', 'hls', '-hls_time', '2',
                        '-hls_list_size', '0', str(web / 'video.m3u8')], check=True, creationflags=module.HIDDEN)
        subprocess.run([ffmpeg, '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
                        'anullsrc=r=48000:cl=stereo', '-t', '8', '-c:a', 'aac', '-f', 'hls',
                        '-hls_time', '2', '-hls_list_size', '0', str(web / 'audio.m3u8')], check=True, creationflags=module.HIDDEN)
        (web / 'master.m3u8').write_text('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Original",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2",AUDIO="audio"\nvideo.m3u8\n')
        (web / 'protected.m3u8').write_text('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="key"\n#EXT-X-ENDLIST\n')
        (web / 'protected.mpd').write_text('<MPD><Period><ContentProtection/></Period></MPD>')
        (web / 'live.m3u8').write_text('#EXTM3U\n#EXTINF:2,\na.ts\n')

        class Handler(SimpleHTTPRequestHandler):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=web, **kwargs)
            def log_message(self, *args):
                pass
            def do_GET(self):
                if self.path=='/video0.ts':
                    first_part.append(1)
                if self.path=='/video2.ts' and offline.is_set():
                    self.send_error(503)
                    return
                super().do_GET()
        offline = threading.Event()
        first_part = []
        server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        origin = f'http://127.0.0.1:{server.server_port}'
        for filename in ('protected.m3u8', 'protected.mpd', 'live.m3u8'):
            try:
                module.inspect_manifest(origin + '/' + filename)
            except ValueError:
                pass
            else:
                raise AssertionError('Expected unsupported source rejection')
        module.inspect_manifest(origin + '/master.m3u8')
        root = tk.Tk()
        root.withdraw()
        app = module.App(root)
        try:
            token = app.settings['token']
            if os.environ.get('STREAMLESSON_BROWSER'):
                (work/'downloads').mkdir()
                for name in ('本月精選','剪輯素材','已完成','旅遊紀錄'):
                    (work/'downloads'/name).mkdir()
                app.remember_folder(str(work/'downloads'/'本月精選'))
                for name in ('lesson1.mp4','lesson2.mkv','第一期.mp4','第二期.mp4','lesson5.txt'):
                    (work/'downloads'/name).touch()
                subprocess.run([ffmpeg,'-v','error','-i','video.m3u8','-c','copy','-f','hls',
                    '-hls_segment_type','fmp4','-hls_time','2','-hls_list_size','0','parts.m3u8'],cwd=web,check=True)
                track=dict(format='dash',height=360,init_segment=base64.b64encode((web/'init.mp4').read_bytes()).decode(),
                           segments=[dict(url=p.name,size=p.stat().st_size) for p in sorted(web.glob('parts*.m4s'))])
                (web/'playlist.json').write_text(json.dumps(dict(video=[track])))
                (web/'index.html').write_text('<title>Local player</title><button class="selected" style="position:absolute;right:0">Test Clip 00:08</button><script type="application/json">{"video":"playlist.json","hls":"master.m3u8"}</script>')
                browser = subprocess.Popen(['node', 'tests/browser.cjs',origin,str(work/'downloads'),str(module.PORT)],
                    env={**os.environ,'TEST_PAIR':token},cwd=BASE)
                try:
                    pump(root,lambda:browser.poll() is not None,timeout=100)
                    assert browser.returncode==0
                    job=next(iter(app.jobs.values()))
                    assert job['percent']==30 and abs(job['limit']-.12)<.0001
                    assert job['status']=='下載中'
                    pump(root,lambda:job['status'] in ('已完成','失敗'),timeout=60)
                    assert job['status']=='已完成', job['progress']
                    assert (work/'downloads'/'Browser clip.mp4').exists()
                    seconds=subprocess.check_output([module.executable('ffprobe'),'-v','error','-show_entries',
                        'format=duration','-of','csv=p=0',str(work/'downloads'/'Browser clip.mp4')])
                    assert 7.9 <= float(seconds) <= 8.2, seconds
                    print('PASS MP4 completed after browser exit, duration checked')
                finally:
                    if browser.poll() is None:
                        browser.kill()
                return
            endpoint = f'http://127.0.0.1:{module.PORT}'
            def post(source, supplied_token=token, supplied_origin='chrome-extension://' + 'a' * 32):
                request = Request(endpoint + '/capture', data=json.dumps(source).encode(), headers={
                    'Content-Type': 'application/json', 'X-StreamLesson-Token': supplied_token,
                    'Origin': supplied_origin})
                return urlopen(request, timeout=5).status
            source = {'url': origin + '/master.m3u8', 'page': origin, 'title': 'Lesson 001', 'kind': '播放清單'}
            for supplied_token, supplied_origin in [('bad', 'chrome-extension://' + 'a' * 32), (token, 'https://example.com')]:
                try:
                    post(source, supplied_token, supplied_origin)
                except HTTPError as error:
                    assert error.code == 403
                else:
                    raise AssertionError('Expected unauthorized request rejection')
            assert post(source) == 200
            assert post(source) == 200
            pump(root, lambda: len(app.sources) == 1)
            assert len(app.source_tree.get_children()) == 1
            assert module.browser_ui.dispatch(app, {'action':'state'})['version'] == json.loads((BASE/'extension/manifest.json').read_text('utf-8'))['version']
            assert app.name.get() == 'Lesson 001'
            sid = next(iter(app.sources))
            result = module.browser_ui.dispatch(app, {'action':'preview','id':sid})
            assert result.get('pending')
            pump(root, lambda: not app.thumbnails[sid].get('pending'))
            assert app.thumbnails[sid].get('image','').startswith('data:image/jpeg;base64,/9j'), app.thumbnails[sid]
            app.probe()
            pump(root, lambda: '360p' in next(iter(app.sources.values())).get('qualities', []))
            pump(root, lambda: next(iter(app.sources.values())).get('probe', {}).get('status') == 'ok')
            assert '時長' in next(iter(app.sources.values()))['probe']['text']
            app.parallel.set('2')
            app.budget.set('0.24')
            app.apply_limits()
            app.folder.set(str(work / 'downloads'))
            module.browser_ui.dispatch(app, dict(action="enqueue",id=sid,name=app.name.get(),folder=app.folder.get(),format=app.container.get(),quality="最高可用",rate=0))
            app.enqueue()
            app.enqueue()
            jobs = list(app.jobs.values())
            assert len({str(j['destination']) for j in jobs}) == 3
            assert jobs[1]['destination'].name == 'Lesson 001 (2).mp4'
            pump(root, lambda: sum(j['status'] in ('準備中', '下載中', '合併中') for j in jobs) == 2)
            assert jobs[2]['status'] == '排隊中'
            app.job_tree.selection_set(jobs[2]['id'])
            app.cancel_selected()
            assert jobs[2]['status'] == '已取消'
            pump(root, lambda: all(j['status'] in ('已完成', '失敗') for j in jobs[:2]), timeout=120)
            for job in jobs[:2]:
                assert job['status'] == '已完成', job['progress']
                assert '640×360' in job['progress'], job['progress']
                assert '有聲音' in job['progress'], job['progress']
                assert job['destination'].exists()
                assert abs(job['limit'] - 0.12) < 0.0001
            app.job_tree.selection_set(jobs[2]['id'])
            app.retry_selected()
            pump(root, lambda: jobs[2]['process'] is not None)
            app.cancel_selected()
            pump(root, lambda: jobs[2]['status'] == '已取消')
            assert not jobs[2]['destination'].exists()
            assert not list((work / 'downloads').glob('.streamlesson-*'))
            app.job_tree.selection_set(jobs[2]['id'])
            app.retry_selected()
            pump(root, lambda: jobs[2]['status'] in ('已完成', '失敗'), timeout=120)
            assert jobs[2]['status'] == '已完成', jobs[2]['progress']
            app.container.set('mkv')
            app.enqueue()
            mkv_job = list(app.jobs.values())[-1]
            pump(root, lambda: mkv_job['status'] in ('已完成', '失敗'), timeout=120)
            assert mkv_job['status'] == '已完成', mkv_job['progress']
            assert mkv_job['destination'].suffix == '.mkv'
            assert 'Lesson 002' in app.name_box['values']
            app.container.set('mp4')
            app.name.set('Interrupted')
            first_part.clear()
            offline.set()
            app.enqueue()
            interrupted=list(app.jobs.values())[-1]
            pump(root,lambda: interrupted['status'] in ('已完成','失敗'))
            assert interrupted['status']=='失敗' and first_part
            hits=len(first_part)
            pending=list(module.STATE.glob('*.pending'))
            assert len(pending)==1 and origin.encode() not in pending[0].read_bytes()
            app.job_tree.delete(interrupted['id'])
            app.jobs.clear()
            app.restore_pending()
            recovered=app.jobs[interrupted['id']]
            assert recovered['status']=='已暫停'
            offline.clear()
            module.browser_ui.dispatch(app,{'action':'retry','id':recovered['id']})
            pump(root,lambda:recovered['status'] in ('已完成','失敗'))
            assert recovered['status']=='已完成',recovered['progress']
            assert hits==len(first_part), 'Repeated a completed HLS fragment'
            assert not pending[0].exists()
            print('PASS HLS 503, encrypted persistence, resume without repeating fragment 0',flush=True)
            print('PASS: capture authentication, deduplication, page title, quality probe, two parallel downloads, queue, bandwidth allocation, audio/video merge, MP4/MKV, cancellation, retry, filename collision, cleanup and naming suggestions.', flush=True)
        finally:
            for job in app.jobs.values():
                job['cancel'].set()
                if job['process']:
                    app.kill_process(job['process'])
            app.closing = True
            app.server.shutdown()
            app.server.server_close()
            root.destroy()
            server.shutdown()
            server.server_close()


if __name__ == '__main__':
    main()
