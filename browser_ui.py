"""Actions invoked by the paired Chrome popup, on the Tk event thread."""
import base64
import tempfile
from pathlib import Path
import json_stream
import subprocess
import threading
from tkinter import filedialog

def dispatch(app, request):
    action = request['action']
    if action == 'clear_sources':
        tab = int(request['tab'])
        for key, source in list(app.sources.items()):
            if source.get('tabId') == tab:
                del app.sources[key]
                app.source_tree.delete(key)
                app.thumbnails.pop(key, None)
                if app.last_source == key:
                    app.last_source = ''
        return {}
    if action == 'state':
        return {
            'version': '2.0.0', 'background': app.root.state() == 'withdrawn', 'resume': True,
            'slow': app.settings['slow'], 'theme': app.settings['theme'], 'tray':bool(app.tray),
            'folderBrowser': True,
            'sources': [{'id': key, 'title': src['title'], 'tab': src.get('tabId'),
                         'kind': src.get('kind'), 'qualities': src.get('qualities', []),
                         'pageTitle': src.get('pageTitle', ''),
                         'probe': src.get('probe'),
                         'path': app.source_tree.item(key, 'values')[-1]}
                        for key, src in app.sources.items()],
            'jobs': [{'id': job['id'], 'name': job['destination'].name, 'status': job['status'],
                      'progress': job['progress'], 'limit': job['limit'], 'percent':job.get('percent',0),
                      'slow':job.get('slow',False)} for job in reversed(app.jobs.values())],
            'folder': app.settings['folder'], 'folders': list(app.folder_box.cget('values') or ()),
            'names': [app.next_suggestion(n) for n in app.settings['names'][:8]],
            'parallel': app.settings['parallel'], 'budget': app.settings['budget']}
    if action == 'limits':
        app.apply_limits(request)
        return {}
    if action == 'theme':
        app.set_theme(request['theme'])
        return {}
    if action == 'choose_folder':
        app.remember_folder(request['folder'])
        return {'folder': request['folder']}
    if action == 'browse':
        if app.root.state() == 'withdrawn':
            raise ValueError('背景模式請直接喺「儲存資料夾」輸入路徑。')
        path = filedialog.askdirectory(parent=app.root, initialdir=app.settings['folder'])
        if path:
            app.remember_folder(path)
        return {'folder': path}
    if action in ('cancel','retry','open','pause'):
        job_id = request['id']
        if job_id not in app.jobs:
            raise ValueError('找不到這項下載。')
        app.job_tree.selection_set(job_id)
        {'cancel':app.cancel_selected,'retry':app.retry_selected,'open':app.open_folder,
         'pause':app.pause_selected}[action]()
        return {}
    key = request['id']
    if key not in app.sources:
        raise ValueError('請重新播放影片以取得片源。')
    source = app.sources[key]
    if action == 'preview':
        previous = app.thumbnails.get(key)
        if previous:
            return previous
        if sum(value.get('pending', False) for value in app.thumbnails.values()) >= 2:
            return {'pending': True}
        if len(app.thumbnails) >= 40:
            oldest = next(k for k,v in app.thumbnails.items() if not v.get('pending'))
            del app.thumbnails[oldest]
        app.thumbnails[key] = {'pending': True}
        threading.Thread(target=app.generate_preview, args=(key, dict(source)), daemon=True).start()
        return {'pending': True}
    app.source_tree.selection_set(key)
    app.select_source()
    if action == 'probe':
        app.probe()
        return {}
    if action != 'enqueue':
        raise ValueError('未知操作')
    quality = request.get('quality','最高可用')
    if quality not in ['最高可用', *source.get('qualities', [])]:
        raise ValueError('請重新選擇畫質。')
    if request['format'] not in ('mp4','mkv'):
        raise ValueError('請選擇 MP4 或 MKV。')
    app.name.set(request['name'] or source['title'])
    app.folder.set(request['folder'])
    app.container.set(request['format'])
    app.quality.set(quality)
    app.enqueue(remote=request, percent=int(request.get('percent',0)))
    return {}

def thumbnail(source, inspect_manifest, executable, user_agent, hidden):
    if source.get('kind') == 'JSON 分段清單':
        cancel = threading.Event()
        document, url = json_stream.load(source, cancel)
        track = min(document['video'], key=lambda t: int(t.get('height', 0)))
        with tempfile.TemporaryDirectory(prefix='streamlesson-preview-') as folder:
            file = Path(folder) / 'preview.mp4'
            json_stream.save_track(document, track, url, file, source, cancel, first=True)
            for position in ('1', '0'):
                result = subprocess.run([executable('ffmpeg'), '-nostdin', '-v', 'error',
                    '-i', str(file), '-ss', position, '-frames:v', '1', '-vf', 'scale=320:-2',
                    '-an', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1'],
                    capture_output=True, timeout=30, creationflags=hidden)
                if result.returncode == 0 and result.stdout.startswith(b'\xff\xd8'):
                    return {'image':'data:image/jpeg;base64,' + base64.b64encode(result.stdout).decode('ascii')}
            raise ValueError('未能抽取 JSON 影片預覽。')
    inspect_manifest(source['url'], source.get('page',''))
    options = [executable('ffmpeg'), '-nostdin', '-v', 'error', '-protocol_whitelist',
               'http,https,tcp,tls', '-rw_timeout','10000000', '-user_agent', user_agent]
    if source.get('page'):
        options += ['-referer', source['page']]
    for position in ('1','0'):
        result = subprocess.run(options + ['-i',source['url'],'-ss',position,'-map','0:v:0',
            '-frames:v','1','-vf','scale=320:180:force_original_aspect_ratio=decrease',
            '-an','-c:v','mjpeg','-f','image2pipe','pipe:1'],
            capture_output=True, timeout=35, creationflags=hidden)
        if result.returncode == 0 and result.stdout.startswith(b'\xff\xd8'):
            return {'image':'data:image/jpeg;base64,' + base64.b64encode(result.stdout).decode('ascii')}
    raise ValueError('未能讀取影片畫面。')
