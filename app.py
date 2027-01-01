"""Local Windows download manager paired with the Scattr Chrome extension."""
from __future__ import annotations

import sys
import browser_ui
import json_stream
import ctypes
import hashlib
import hmac
import json
import os
from pathlib import Path
import queue
import re
import secrets
import shutil
import subprocess
import threading
import time
import tkinter as tk
from tkinter import filedialog, messagebox, ttk
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen
import uuid
import xml.etree.ElementTree as ET

BASE = Path(__file__).resolve().parent
STATE = BASE / '.state'
PORT = 48763
HIDDEN = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
UA = 'Mozilla/5.0 StreamLesson/1.0'
ACTIVE = ('準備中', '下載中', '合併中')


def slot_limit(job, budget, parallel):
    if job.get('percent'):
        return budget * job['percent'] / 100
    share = budget / parallel
    return min(share or job['rate'], job['rate']) if job['rate'] else share


def slow_download(job, now, threshold):
    if job['status'] != '下載中' or not threshold:
        job.pop('below', None)
        return False
    # Use half the deliberate cap when it is close to the user's warning level.
    floor = min(threshold, job['limit'] * 512) if job['limit'] else threshold
    if now - job['sample'] >= 30:
        return True
    if job.get('speed') is None or job['speed'] >= floor:
        job.pop('below', None)
        return False
    return now - job.setdefault('below', now) >= 30


def executable(name):
    found = shutil.which(name)
    if found:
        return found
    raise RuntimeError(f'找不到 {name}，請將它加入 PATH。')


def clean_name(value):
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', value).strip().rstrip('. ')
    value = value[:130].rstrip('. ') or '影片'
    if re.match(r'^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)', value, re.I):
        value = '_' + value
    return value


CN = '零一二三四五六七八九'


def chinese_number(n):
    if n < 10:
        return CN[n]
    if n < 100:
        return (CN[n//10] if n >= 20 else '') + '十' + (CN[n%10] if n%10 else '')
    unit = 1000 if n >= 1000 else 100
    rest = n % unit
    tail = ('零' if rest < unit//10 else '') + ('一' if 10 <= rest < 20 else '') + chinese_number(rest) if rest else ''
    return CN[n//unit] + ('千' if unit == 1000 else '百') + tail


def series(value):
    matches = list(re.finditer(r'[0-9]+|(?<=第)[零一二三四五六七八九十百千]+(?=[期課集章節堂部回講卷季])', value))
    for match in reversed(matches):
        raw = match[0]
        if raw.isdigit():
            number = int(raw)
            if number in (144, 240, 360, 480, 720, 1080, 1440, 2160) and value[match.end():].lower().startswith('p'):
                continue
            following = str(number + 1).zfill(len(raw))
        else:
            number = digit = 0
            for char in raw:
                if char in CN:
                    digit = CN.index(char)
                else:
                    number += (digit or 1) * {'十':10,'百':100,'千':1000}[char]
                    digit = 0
            number += digit
            if number >= 9999 or chinese_number(number) != raw:
                continue
            following = chinese_number(number + 1)
        prefix, suffix = value[:match.start()], value[match.end():]
        return (prefix.casefold(), suffix.casefold(), raw.isdigit()), number, prefix + following + suffix


def next_name(value):
    item = series(value)
    return item[2] if item else value + ' 2'


def folder_names(folder):
    """Read only video filenames directly inside the chosen directory."""
    if not Path(folder).is_absolute() or folder.startswith(('\\\\', '//')):
        return []
    groups = {}
    used = set()
    try:
        with os.scandir(folder) as entries:
            for i, entry in enumerate(entries):
                if i >= 3000:
                    break
                path = Path(entry.name)
                if path.suffix.lower() not in ('.mp4','.mkv','.mov','.webm','.avi','.m4v','.ts') or not entry.is_file(follow_symlinks=False):
                    continue
                used.add(path.stem.casefold())
                item = series(path.stem)
                if not item:
                    continue
                key, number, suggestion = item
                group = groups.setdefault(key, [0, -1, ''])
                group[0] += 1
                if number > group[1]:
                    group[1:] = [number, suggestion]
    except OSError:
        return []
    return [name for _, _, name in sorted(groups.values(), reverse=True) if name.casefold() not in used][:6]


def read_settings():
    STATE.mkdir(exist_ok=True)
    defaults = {'token': secrets.token_urlsafe(32), 'folder': str(Path.home() / 'Downloads'),
                'names': [], 'folders': [], 'parallel': 32, 'budget': 0.0, 'slow': 256, 'theme':'light'}
    try:
        defaults.update(json.loads((STATE / 'settings.json').read_text('utf-8')))
    except (OSError, ValueError):
        pass
    if 'speedVersion' not in defaults and defaults['budget'] == 8:
        defaults['budget'] = 0.0
    defaults['speedVersion'] = 1
    if 'queueVersion' not in defaults:
        defaults.update(queueVersion=2, parallel=32)
    return defaults


def write_settings(settings):
    temp = STATE / 'settings.tmp'
    temp.write_text(json.dumps(settings, ensure_ascii=False, indent=2), 'utf-8')
    os.replace(temp, STATE / 'settings.json')


def safe_error(value):
    return re.sub(r'https?://\S+', '[來源網址]', str(value))[-900:]


def protect(data, decrypt=False):
    """Keep signed addresses in the Windows user's DPAPI scope."""
    class Blob(ctypes.Structure):
        _fields_ = [('size', ctypes.c_uint32), ('data', ctypes.c_void_p)]
    buffer = ctypes.create_string_buffer(data)
    source = Blob(len(data), ctypes.addressof(buffer))
    result = Blob()
    api = ctypes.windll.crypt32
    transform = api.CryptUnprotectData if decrypt else api.CryptProtectData
    if not transform(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(result)):
        raise ctypes.WinError()
    try:
        return ctypes.string_at(result.data, result.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(result.data))


def save_pending(job):
    path = STATE / (job['id'] + '.pending')
    record = {k: job[k] for k in ('quality', 'rate')}
    record['percent'] = job.get('percent', 0)
    record['destination'] = str(job['destination'])
    record['source'] = {k: job['source'].get(k, '') for k in ('url', 'page', 'kind')}
    temp = path.with_suffix('.tmp')
    temp.write_bytes(protect(json.dumps(record).encode()))
    temp.replace(path)


def stage_for(job):
    return job['destination'].parent / ('.streamlesson-' + job['id'])


def check_stage(stage, signature):
    marker = stage / 'manifest.sha256'
    if stage.is_symlink() or stage.is_junction():
        raise ValueError('暫存路徑無效。')
    stage.mkdir(exist_ok=True)
    if marker.exists():
        if marker.read_text('ascii') != signature:
            raise ValueError('清單已變更，為免混合不同影片，請取消舊任務並重新加入。')
    elif any(stage.iterdir()):
        raise ValueError('未能核對暫存資料。')
    else:
        marker.write_text(signature, 'ascii')


def inspect_manifest(url, referer='', seen=None, depth=0, cancel=None, deadline=None, digest=None):
    """Validate manifests before invoking a media tool, including HLS children."""
    if seen is None:
        seen = set()
    if deadline is None:
        deadline = time.monotonic() + 40
    if time.monotonic() >= deadline:
        raise TimeoutError('檢查播放清單逾時，請稍後重試。')
    if cancel and cancel.is_set():
        raise InterruptedError()
    if url in seen:
        return
    if depth > 4 or len(seen) >= 80:
        raise ValueError('播放清單結構過大，初版未能完整檢查。')
    if urlsplit(url).scheme not in ('https', 'http'):
        raise ValueError('片源必須是 HTTP 或 HTTPS 網址。')
    seen.add(url)
    headers = {'User-Agent': UA}
    if referer:
        headers['Referer'] = referer
    request = Request(url, headers=headers)
    with urlopen(request, timeout=min(8, max(1, deadline - time.monotonic()))) as response:
        mime = response.headers.get('Content-Type', '').lower()
        final_url = response.url
        if urlsplit(final_url).path.lower().endswith('.mp4') or 'video/mp4' in mime:
            raise ValueError('初版下載支援 HLS／DASH 清單。已找到 MP4，但尚未檢查完整 MP4 的保護狀態。')
        payload = response.read(2_000_001)
    if len(payload) > 2_000_000:
        raise ValueError('回應超過播放清單大小上限。')
    text = payload.decode('utf-8-sig')
    if digest is not None:
        digest.update(hashlib.sha256(final_url.encode() + b'\0' + payload).digest())
    if text.lstrip().startswith('#EXTM3U'):
        lines = text.splitlines()
        if '#EXTINF:' in text and '#EXT-X-ENDLIST' not in text:
            raise ValueError('這是仍在更新的直播清單。初版支援已完結影片下載。')
        child_next = False
        for line in lines:
            line = line.strip()
            if line.startswith(('#EXT-X-KEY:', '#EXT-X-SESSION-KEY:')):
                if not re.search(r'(?:^|,)METHOD=NONE(?:,|$)', line.split(':', 1)[1]):
                    raise ValueError('這個清單有加密內容，初版只處理未加密串流。請使用平台離線功能。')
            if line.startswith('#EXT-X-MEDIA:'):
                uri = re.search(r'URI="([^"]+)"', line)
                if uri:
                    inspect_manifest(urljoin(final_url, uri[1]), referer, seen, depth + 1, cancel, deadline, digest)
            if line.startswith('#EXT-X-STREAM-INF:'):
                child_next = True
            elif line and not line.startswith('#') and child_next:
                inspect_manifest(urljoin(final_url, line), referer, seen, depth + 1, cancel, deadline, digest)
                child_next = False
        return
    try:
        root = ET.fromstring(text)
    except ET.ParseError as error:
        raise ValueError('此請求並非有效的 M3U8／MPD，請選另一個來源。') from error
    if root.tag.split('}')[-1] != 'MPD':
        raise ValueError('此請求並非 DASH 播放清單。')
    if root.attrib.get('type') == 'dynamic':
        raise ValueError('這是直播 DASH 清單。初版支援已完結影片下載。')
    if any(node.tag.split('}')[-1] == 'ContentProtection' for node in root.iter()):
        raise ValueError('此 DASH 清單標示內容保護，請使用平台離線功能。')


def volumes():
    if os.name != 'nt':
        return {}
    mask = ctypes.windll.kernel32.GetLogicalDrives()
    return {f'{chr(65 + i)}:\\': ctypes.windll.kernel32.GetDriveTypeW(f'{chr(65 + i)}:\\')
            for i in range(26) if mask & (1 << i)}


def local_folder(value):
    if not isinstance(value, str) or not re.match(r'^[A-Za-z]:[\\/]', value) or '\0' in value:
        raise ValueError('請選擇本機磁碟或 USB 資料夾。')
    folder = Path(os.path.normpath(value))
    if volumes().get(folder.anchor.upper()) not in (2, 3, 6) or not folder.is_dir():
        raise ValueError('位置無法使用，請檢查磁碟或重新選擇。')
    return folder


def disk_free(value):
    try:
        return shutil.disk_usage(local_folder(value)).free
    except (ValueError, OSError):
        return None


def list_folders(value):
    if value == '':
        return {'path':'', 'parent':'', 'folders':[d for d, kind in volumes().items() if kind in (2, 3, 6)]}
    folder = local_folder(value)
    names = []
    with os.scandir(folder) as entries:
        for item in entries:
            try:
                if item.is_dir(follow_symlinks=False) and not item.is_junction():
                    names.append(item.name)
            except OSError:
                continue
    return {'path':str(folder), 'free':disk_free(str(folder)), 'parent':str(folder.parent) if folder.parent != folder else '',
            'folders':sorted(names, key=str.casefold)}


def recent_directories(roots):
    result = []
    for root in roots:
        try:
            with os.scandir(root) as entries:
                for count, item in enumerate(entries):
                    if count >= 600:
                        break
                    if item.is_dir(follow_symlinks=False) and not item.name.startswith(('.', '$')):
                        result.append((item.stat().st_ctime, item.path))
        except OSError:
            continue
    return [path for _, path in sorted(result, reverse=True)[:8]]


class CaptureServer(ThreadingHTTPServer):
    daemon_threads = True


def start_server(token, events):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def allowed_origin(self):
            origin = self.headers.get('Origin', '')
            return not origin or bool(re.fullmatch(r'chrome-extension://[a-p]{32}', origin))

        def respond(self, code, payload):
            body = json.dumps(payload).encode()
            self.send_response(code)
            origin = self.headers.get('Origin', '')
            if self.allowed_origin() and origin:
                self.send_header('Access-Control-Allow-Origin', origin)
                self.send_header('Vary', 'Origin')
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def authorized(self):
            return (self.allowed_origin() and
                    self.headers.get('Host') == f'127.0.0.1:{PORT}' and
                    hmac.compare_digest(self.headers.get('X-StreamLesson-Token', ''), token))

        def do_OPTIONS(self):
            if not self.allowed_origin():
                self.respond(403, {})
                return
            self.send_response(204)
            self.send_header('Access-Control-Allow-Origin', self.headers.get('Origin', ''))
            self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-StreamLesson-Token')
            self.send_header('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
            self.end_headers()

        def do_GET(self):
            self.respond(200 if self.authorized() and self.path == '/health' else 403, {'app': 'StreamLesson'})

        def do_POST(self):
            if not self.authorized() or self.path not in ('/capture','/control'):
                self.respond(403, {})
                return
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= 65536:
                    raise ValueError('Invalid size')
                data = json.loads(self.rfile.read(length))
                if self.path == '/control':
                    if data.get('action') in ('list_folders', 'choose_folder'):
                        try:
                            if data['action'] == 'list_folders':
                                self.respond(200, list_folders(data.get('folder')))
                                return
                            data['folder'] = str(local_folder(data.get('folder')))
                        except (OSError, ValueError) as error:
                            self.respond(400, {'error': str(error) if isinstance(error, ValueError)
                                               else '無法讀取資料夾，請檢查存取權限或磁碟。'})
                            return
                    if data.get('action') == 'folder_names' and isinstance(data.get('folder'), str):
                        self.respond(200, {'names': folder_names(data['folder']), 'free':disk_free(data['folder'])})
                        return
                    result = queue.Queue(maxsize=1)
                    events.put(('control', data, result))
                    try:
                        code, payload = result.get(timeout=120 if data.get('action') == 'browse' else 20)
                    except queue.Empty:
                        code, payload = 503, {'error':'本機程式正在忙碌。'}
                    self.respond(code, payload)
                    return
                if urlsplit(data['url']).scheme not in ('http', 'https'):
                    raise ValueError('Invalid URL')
                for field in ('url', 'page', 'title', 'kind', 'pageTitle'):
                    if not isinstance(data.get(field, ''), str):
                        raise ValueError('Invalid field')
                events.put(('source', data))
                self.respond(200, {'ok': True})
            except (ValueError, KeyError, TypeError):
                self.respond(400, {'ok': False})

    server = CaptureServer(('127.0.0.1', PORT), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


class App:
    def __init__(self, root):
        self.root = root
        self.settings = read_settings()
        write_settings(self.settings)
        self.thumbnails = {}
        self.events = queue.Queue()
        self.sources = {}
        self.jobs = {}
        self.last_source = ''
        self.drive_snapshot = volumes()
        self.new_drives = set()
        self.folder_scan_running = False
        self.closing = False
        self.tray = None
        self.last_warning = -100
        self.server = start_server(self.settings['token'], self.events)
        root.title('Scattr · 影片下載')
        root.geometry(f'1120x{min(810, root.winfo_screenheight() - 80)}')
        root.minsize(920, 680)
        root.configure(bg='#f3f6f8')
        style = ttk.Style()
        style.theme_use('clam')
        style.configure('.', font=('Microsoft JhengHei UI', 10))
        style.configure('TFrame', background='#f3f6f8')
        style.configure('TLabel', background='#f3f6f8')
        style.configure('TButton', padding=(10, 7))
        style.configure('Treeview', rowheight=28)
        style.configure('Title.TLabel', font=('Microsoft JhengHei UI', 21, 'bold'), foreground='#174f60')
        self.build_ui()
        self.set_theme(self.settings['theme'])
        self.restore_pending()
        root.protocol('WM_DELETE_WINDOW', self.close)
        root.after(200, self.tick)
        root.after(1000, self.scan_folders)

    next_suggestion = staticmethod(next_name)

    def set_theme(self, theme):
        if theme not in ('light','dark'):
            raise ValueError('請選擇深色或淺色。')
        dark = theme == 'dark'
        bg, panel, fg, accent = (('#101d23','#1b3037','#e3f1ee','#6ce2c3') if dark else
                                  ('#f2f7f6','#ffffff','#173437','#00695b'))
        style = ttk.Style()
        self.root.configure(bg=bg)
        for widget in ('TFrame','TLabel','TButton','Treeview','Treeview.Heading','TSpinbox','TCombobox','TEntry'):
            style.configure(widget, background=bg if widget in ('TFrame','TLabel') else panel,
                            foreground=fg, fieldbackground=panel, insertcolor=fg, arrowcolor=fg)
        style.configure('Title.TLabel', foreground=accent, background=bg)
        style.map('Treeview', background=[('selected','#087869')], foreground=[('selected','#ffffff')])
        style.map('TButton', background=[('active','#087869')], foreground=[('active','#ffffff')])
        style.map('TCombobox', fieldbackground=[('readonly',panel)], foreground=[('readonly',fg)])
        self.log_box.configure(bg=panel,fg=fg)
        if theme != self.settings['theme']:
            self.settings['theme'] = theme
            write_settings(self.settings)

    def restore_pending(self):
        for path in STATE.glob('*.pending'):
            if not re.fullmatch('[0-9a-f]{32}', path.stem):
                continue
            try:
                job = json.loads(protect(path.read_bytes(), decrypt=True))
                destination = Path(job['destination'])
                if not destination.is_absolute() or destination.suffix not in ('.mp4', '.mkv'):
                    raise ValueError()
                job.update(id=path.stem, destination=destination, status='已暫停',
                           progress='上次未完成，按繼續核對片源', limit=0, cancel=threading.Event(), process=None)
                self.jobs[path.stem] = job
                self.job_tree.insert('', 'end', iid=path.stem)
                self.render_job(job)
            except (OSError, ValueError, KeyError, TypeError):
                self.log('未能還原一項下載，已保留原有記錄。')

    def remember_folder(self, folder):
        self.folder.set(folder)
        self.settings['folder'] = folder
        write_settings(self.settings)

    def generate_preview(self, key, source):
        try:
            result = browser_ui.thumbnail(source, inspect_manifest, executable, UA, HIDDEN)
        except Exception as error:
            result = {'error':safe_error(error)}
        self.events.put(('thumbnail', key, result))

    def mobile_window(self):
        import mobile
        mobile.choose(self)

    def build_ui(self):
        panel = ttk.Frame(self.root, padding=16)
        panel.pack(fill='both', expand=True)
        top = ttk.Frame(panel)
        top.pack(fill='x')
        ttk.Label(top, text='Scattr', style='Title.TLabel').pack(side='left')
        ttk.Button(top, text='深／淺色', command=lambda:self.set_theme(
            'light' if self.settings['theme']=='dark' else 'dark')).pack(side='left', padx=12)
        ttk.Button(top, text='安裝及使用說明', command=lambda: os.startfile(str(BASE / '使用說明.html'))).pack(side='right')
        ttk.Button(top, text='手機版', command=self.mobile_window).pack(side='right')
        ttk.Button(top, text='複製配對碼', command=self.copy_token).pack(side='right', padx=8)
        ttk.Button(top, text='開啟擴充功能資料夾', command=lambda: os.startfile(str(BASE / 'extension'))).pack(side='right')
        self.status = tk.StringVar(value='先在 Chrome 助手按「監察目前分頁」，再播放影片。')
        ttk.Label(panel, textvariable=self.status, wraplength=1040).pack(anchor='w', pady=(10, 12))
        self.source_tree = ttk.Treeview(panel, columns=('title', 'kind', 'host'), show='headings', height=3)
        for name, label, width in [('title', '網頁影片名稱', 520), ('kind', '來源類型', 140), ('host', '來源網站', 260)]:
            self.source_tree.heading(name, text=label)
            self.source_tree.column(name, width=width)
        self.source_tree.pack(fill='x')
        self.source_tree.bind('<<TreeviewSelect>>', self.select_source)
        source_actions = ttk.Frame(panel)
        source_actions.pack(fill='x', pady=8)
        ttk.Button(source_actions, text='檢查可用畫質', command=self.probe).pack(side='left')
        ttk.Button(source_actions, text='清除片源列表', command=self.clear_sources).pack(side='left', padx=8)
        ttk.Label(source_actions, text='安裝後首次使用，請重新整理影片頁面。').pack(side='left')
        form = ttk.Frame(panel)
        form.pack(fill='x', pady=4)
        form.columnconfigure(1, weight=1)
        ttk.Label(form, text='檔案名稱').grid(row=0, column=0, sticky='w', padx=(0, 12), pady=6)
        self.name = tk.StringVar()
        self.name_box = ttk.Combobox(form, textvariable=self.name)
        self.name_box.grid(row=0, column=1, sticky='ew')
        ttk.Label(form, text='優先使用網頁標題，下拉可選編號建議').grid(row=0, column=2, padx=10)
        ttk.Label(form, text='儲存資料夾').grid(row=1, column=0, sticky='w', pady=6)
        self.folder = tk.StringVar(value=self.settings['folder'])
        self.folder_box = ttk.Combobox(form, textvariable=self.folder)
        self.folder_box.grid(row=1, column=1, sticky='ew')
        ttk.Button(form, text='另選位置及檔名…', command=self.save_dialog).grid(row=1, column=2, sticky='ew', padx=10)
        options = ttk.Frame(panel)
        options.pack(fill='x', pady=8)
        ttk.Label(options, text='畫質').pack(side='left')
        self.quality = tk.StringVar(value='最高可用')
        self.quality_box = ttk.Combobox(options, textvariable=self.quality, values=['最高可用'], state='readonly', width=14)
        self.quality_box.pack(side='left', padx=8)
        ttk.Label(options, text='格式').pack(side='left')
        self.container = tk.StringVar(value='mp4')
        ttk.Combobox(options, textvariable=self.container, values=['mp4', 'mkv'], state='readonly', width=7).pack(side='left', padx=8)
        ttk.Label(options, text='單片限速（0＝自動）').pack(side='left', padx=(12, 0))
        self.rate = tk.StringVar(value='0')
        ttk.Entry(options, textvariable=self.rate, width=7).pack(side='left', padx=8)
        self.unit = tk.StringVar(value='MiB/s')
        ttk.Combobox(options, textvariable=self.unit, values=['MiB/s','總額 %'], state='readonly', width=7).pack(side='left')
        ttk.Button(options, text='加入下載佇列', command=self.enqueue).pack(side='right')
        limits = ttk.Frame(panel)
        limits.pack(fill='x', pady=(4, 12))
        ttk.Label(limits, text='同時下載').pack(side='left')
        self.parallel = tk.StringVar(value=str(self.settings['parallel']))
        ttk.Spinbox(limits, from_=1, to=32, textvariable=self.parallel, width=4).pack(side='left', padx=8)
        ttk.Label(limits, text='總下載額度 MiB/s').pack(side='left', padx=(12, 0))
        self.budget = tk.StringVar(value=str(self.settings['budget']))
        ttk.Entry(limits, textvariable=self.budget, width=7).pack(side='left', padx=8)
        ttk.Label(limits, text='低速提示 KiB/s').pack(side='left')
        self.slow = tk.StringVar(value=str(self.settings['slow']))
        ttk.Entry(limits, textvariable=self.slow, width=6).pack(side='left', padx=8)
        ttk.Button(limits, text='套用', command=self.apply_limits).pack(side='left')
        self.limits_info = tk.StringVar()
        ttk.Label(limits, textvariable=self.limits_info).pack(side='left', padx=12)
        self.update_limits_info()
        self.job_tree = ttk.Treeview(panel, columns=('name', 'status', 'progress', 'rate'), show='headings', height=6)
        for name, label, width in [('name', '下載檔案', 440), ('status', '狀態', 150), ('progress', '下載進度', 210), ('rate', '分配上限', 130)]:
            self.job_tree.heading(name, text=label)
            self.job_tree.column(name, width=width)
        footer = ttk.Frame(panel)
        footer.pack(side='bottom', fill='x')
        actions = ttk.Frame(footer)
        actions.pack(fill='x', pady=8)
        ttk.Button(actions, text='取消所選', command=self.cancel_selected).pack(side='left')
        ttk.Button(actions, text='暫停', command=self.pause_selected).pack(side='left', padx=8)
        ttk.Button(actions, text='繼續／重試', command=self.retry_selected).pack(side='left', padx=8)
        ttk.Button(actions, text='開啟所選下載資料夾', command=self.open_folder).pack(side='left')
        ttk.Label(footer, text='狀態記錄').pack(anchor='w')
        self.log_box = tk.Text(footer, height=3, wrap='word', font=('Microsoft JhengHei UI', 9), bg='#ffffff', relief='flat')
        self.log_box.pack(fill='x', pady=(5, 0))
        scroll = ttk.Scrollbar(panel, command=self.job_tree.yview)
        scroll.pack(side='right',fill='y')
        self.job_tree.configure(yscrollcommand=scroll.set)
        self.job_tree.pack(fill='both', expand=True)
        self.log('支援未加密 HLS、DASH 及分段 JSON。總額度 0 代表不限速。')

    def log(self, text):
        self.log_box.insert('end', time.strftime('%H:%M:%S ') + text + '\n')
        if int(self.log_box.index('end-1c').split('.')[0]) > 250:
            self.log_box.delete('1.0', '50.0')
        self.log_box.see('end')

    def copy_token(self):
        self.root.clipboard_clear()
        self.root.clipboard_append(self.settings['token'])
        self.status.set('配對碼已複製，請貼到 Chrome 助手，再按「儲存並連接」。')

    def select_source(self, event=None):
        selected = self.source_tree.selection()
        if not selected:
            return
        key = selected[0]
        source = self.sources[key]
        if key != self.last_source:
            title = clean_name(source['title'])
            self.name.set(title)
            suggestions = [title] + [next_name(x) for x in self.settings['names'][:8]]
            self.name_box['values'] = list(dict.fromkeys(suggestions))
            choices = ['最高可用'] + source.get('qualities', [])
            self.quality_box['values'] = choices
            self.quality.set('最高可用')
            self.last_source = key

    def clear_sources(self):
        for item in self.source_tree.get_children():
            self.source_tree.delete(item)
        self.sources.clear()
        self.last_source = ''

    def save_dialog(self):
        folder = self.folder.get()
        if not Path(folder).is_dir():
            folder = str(Path.home())
        result = filedialog.asksaveasfilename(parent=self.root, initialdir=folder,
            initialfile=clean_name(self.name.get()) + '.' + self.container.get(),
            defaultextension='.' + self.container.get(), filetypes=[('影片', '*.mp4 *.mkv')])
        if result:
            path = Path(result)
            self.folder.set(str(path.parent))
            self.name.set(path.stem)
            if path.suffix.lower() in ('.mp4', '.mkv'):
                self.container.set(path.suffix[1:].lower())
            self.settings['folder'] = str(path.parent)
            write_settings(self.settings)

    def probe(self):
        selected = self.source_tree.selection()
        if not selected:
            messagebox.showinfo('選擇片源', '請先選擇一個已偵測片源。')
            return
        key = selected[0]
        source = dict(self.sources[key])
        if source.get('probe', {}).get('status') == 'pending':
            return
        self.sources[key]['probe'] = {'status': 'pending', 'text': '正在檢查影片時長同規格…'}
        self.status.set('正在檢查播放清單及畫質…')
        def worker():
            try:
                if source.get('kind') == 'JSON 分段清單':
                    cancel = threading.Event()
                    document, url = json_stream.load(source, cancel)
                    heights = sorted({int(t['height']) for t in document['video']}, reverse=True)
                    self.events.put(('qualities', key, [str(h)+'p' for h in heights]))
                    self.events.put(('probe', key, {'status':'ok','estimating':True,'text':f'JSON · 最高 {heights[0]}p · 正在估算時長…'}))
                    estimate = json_stream.estimate(document,url,source,cancel,executable('ffprobe'),HIDDEN)
                    self.events.put(('probe',key,estimate))
                    return
                inspect_manifest(source['url'], source['page'])
                command = [executable('ffprobe'), '-v', 'error', '-rw_timeout', '15000000',
                           '-user_agent', UA, '-referer', source['page'], '-show_entries',
                           'stream=codec_type,width,height,codec_name:format=duration', '-of', 'json', source['url']]
                result = subprocess.run(command, capture_output=True, encoding='utf-8', errors='replace',
                                        timeout=90, creationflags=HIDDEN)
                if result.returncode:
                    raise ValueError(safe_error(result.stderr))
                details = json.loads(result.stdout)
                streams = details.get('streams', [])
                heights = sorted({s['height'] for s in streams if s.get('codec_type') == 'video' and s.get('height')}, reverse=True)
                if not heights:
                    raise ValueError('此來源未找到影片軌，請選另一個清單。')
                self.events.put(('qualities', key, [str(h) + 'p' for h in heights]))
                raw_duration = details.get('format', {}).get('duration')
                seconds = float(raw_duration) if raw_duration and raw_duration != 'N/A' else 0
                duration = time.strftime('%H:%M:%S', time.gmtime(seconds)) if seconds > 0 else '未提供'
                codec = next((s.get('codec_name', '') for s in streams if s.get('codec_type') == 'video'), '')
                audio = '有音軌' if any(s.get('codec_type') == 'audio' for s in streams) else '未見音軌'
                self.events.put(('probe', key, {'status':'ok','text':f'時長 {duration} · 最高 {heights[0]}p · {codec} · {audio}'}))
            except Exception as error:
                self.events.put(('probe', key, {'status':'error','text':safe_error(error)}))
                self.events.put(('notice', safe_error(error)))
        threading.Thread(target=worker, daemon=True).start()

    def apply_limits(self, remote=None):
        try:
            parallel = int(remote['parallel'] if remote else self.parallel.get())
            budget = float(remote['budget'] if remote else self.budget.get())
            slow = int(remote.get('slow', self.settings['slow']) if remote else self.slow.get())
            if not 1 <= parallel <= 32 or not (budget == 0 or 0.1 <= budget <= 1000) or not 0 <= slow <= 1048576:
                raise ValueError('請選 1–32 項，總上限 0 或 0.1–1000 MiB/s，低速提示 0–1048576 KiB/s。')
            if budget != self.settings['budget'] and any(j['status'] in ACTIVE for j in self.jobs.values()):
                raise ValueError('請先暫停執行中的任務再改總上限。')
            if not budget and any(j.get('percent') and j['status']=='排隊中' for j in self.jobs.values()):
                raise ValueError('仍有按百分比分配的排隊任務，請保留總上限。')
        except ValueError as error:
            if remote:
                raise
            messagebox.showerror('設定未套用', str(error))
            return
        self.settings.update(parallel=parallel, budget=budget, slow=slow)
        self.parallel.set(parallel)
        self.budget.set(budget)
        self.slow.set(slow)
        write_settings(self.settings)
        self.update_limits_info()

    def update_limits_info(self):
        share = self.settings['budget'] / self.settings['parallel']
        self.limits_info.set(f'自動每槽 {share:.3f} MiB/s' if share else '總額 0 代表不限速')

    def enqueue(self, remote=False, percent=0, *, phone_key=None):
        selected = (phone_key,) if phone_key else self.source_tree.selection()
        if not selected:
            messagebox.showinfo('選擇片源', '請先選擇一個片源。')
            return
        source = dict(self.sources[selected[0]])
        try:
            executable('yt-dlp')
            executable('ffmpeg')
            rate = float(remote['rate'] if remote else self.rate.get())
            if not remote and self.unit.get() == '總額 %':
                percent, rate = int(self.rate.get()), 0
            if not 0 <= percent <= 100 or (percent and (rate or not self.settings['budget'])):
                raise ValueError('百分比分配需要先設定總上限，請選 1–100%。')
            if not 0 <= rate <= 1000:
                raise ValueError('限速須為 0–1000 MiB/s。')
            folder = Path(remote['folder'] if phone_key else self.folder.get()).expanduser()
            if not folder.is_absolute():
                raise ValueError('請選擇完整資料夾路徑。')
            folder.mkdir(parents=True, exist_ok=True)
        except (OSError, ValueError, RuntimeError) as error:
            if remote:
                raise
            messagebox.showerror('未能加入任務', str(error))
            return
        name = clean_name(source['title'] if phone_key else self.name.get())
        extension = 'mp4' if phone_key else self.container.get()
        if name.lower().endswith(('.mp4', '.mkv')):
            name = name.rsplit('.', 1)[0]
        destination = self.unique_path(folder / (name + '.' + extension))
        job_id = uuid.uuid4().hex
        job = {'id': job_id, 'source': source, 'destination': destination, 'quality': '最高可用' if phone_key else self.quality.get(),
               'rate': rate, 'percent': percent, 'status': '排隊中', 'progress': '', 'limit': 0, 'cancel': threading.Event(), 'process': None}
        try:
            save_pending(job)
        except OSError as error:
            if remote:
                raise
            messagebox.showerror('無法保存下載記錄', str(error))
            return
        self.jobs[job_id] = job
        self.job_tree.insert('', 'end', iid=job_id, values=(destination.name, '排隊中', '', '待分配'))
        if not phone_key:
            self.settings['folder'] = str(folder)
        self.settings['folders'] = list(dict.fromkeys([str(folder)] + self.settings['folders']))[:12]
        self.settings['names'] = list(dict.fromkeys([name] + self.settings['names']))[:20]
        write_settings(self.settings)
        self.name_box['values'] = list(dict.fromkeys([clean_name(source['title'])] + [next_name(n) for n in self.settings['names'][:8]]))
        self.log(f'已加入 {destination.name}')
        return job_id

    def unique_path(self, target):
        used = {os.path.normcase(str(j['destination'])) for j in self.jobs.values() if j['status'] != '已取消'}
        candidate = target
        count = 2
        while candidate.exists() or os.path.normcase(str(candidate)) in used:
            candidate = target.with_name(f'{target.stem} ({count}){target.suffix}')
            count += 1
        return candidate

    def schedule(self):
        running = [j for j in self.jobs.values() if j['status'] in ACTIVE]
        active = len(running)
        budget = self.settings['budget']
        available = budget - sum(j['limit'] for j in running)
        for job in self.jobs.values():
            if active >= self.settings['parallel']:
                break
            if job['status'] != '排隊中':
                continue
            limit = slot_limit(job, budget, self.settings['parallel'])
            if (budget and limit > available + 1e-9) or (not budget and job.get('percent')):
                job['progress'] = '等候可用頻寬' if budget else '請先設定總上限'
                self.render_job(job)
                break
            available -= limit
            job.update(limit=limit, status='準備中', progress='', speed=None, slow=False, sample=time.monotonic())
            job.pop('below', None)
            self.render_job(job)
            active += 1
            job['thread'] = threading.Thread(target=self.download, args=(job,), daemon=True)
            job['thread'].start()

    def download(self, job):
        source = job['source']
        stage = stage_for(job)
        process = None
        terminal = ('失敗', '下載意外結束')
        try:
            if source.get('kind') == 'JSON 分段清單':
                files = json_stream.download(self, job, stage, check_stage)
                command = [executable('ffmpeg'), '-nostdin', '-y', '-v', 'error']
                for file in files:
                    command += ['-i', str(file)]
                command += ['-map', '0:v:0']
                if len(files) > 1:
                    command += ['-map', '1:a:0']
                command += ['-c', 'copy', str(stage / ('video' + job['destination'].suffix))]
                self.events.put(('job', job['id'], '合併中', 'FFmpeg 處理中'))
            else:
                digest = hashlib.sha256()
                inspect_manifest(source['url'], source['page'], cancel=job['cancel'], digest=digest)
                if job['cancel'].is_set():
                    raise InterruptedError()
                check_stage(stage, digest.hexdigest())
                height = job['quality'].removesuffix('p')
                selector = 'bv+ba/b'
                if height.isdigit():
                    selector = f'bv[height<={height}]+ba/b[height<={height}]'
                command = [executable('yt-dlp'), '--ignore-config', '--no-playlist', '--part', '--newline',
                           '--no-colors', '--no-warnings', '--no-check-formats', '--continue',
                           '--retry-sleep', 'fragment:exp=1:8',
                           '--socket-timeout', '20', '--retries', '3', '--fragment-retries', '3',
                           '--abort-on-unavailable-fragments', '--concurrent-fragments', '1',
                           '--downloader', 'm3u8:native', '--downloader', 'dash:native',
                           *(['--limit-rate', str(max(1, int(job['limit'] * 1048576)))] if job['limit'] else []),
                           '--ffmpeg-location', str(Path(executable('ffmpeg')).parent),
                           '--user-agent', UA, '--referer', source['page'],
                           '-f', selector, '--merge-output-format', job['destination'].suffix[1:],
                           '--remux-video', job['destination'].suffix[1:],
                           '--progress-delta', '0.5',
                           '--progress-template', 'download:PROGRESS %(progress.speed)s %(progress._percent_str)s | %(progress._speed_str)s | ETA %(progress._eta_str)s',
                           '-o', str(stage / 'video.%(ext)s'), source['url']]
            process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                       encoding='utf-8', errors='replace', creationflags=HIDDEN)
            job['process'] = process
            if job['cancel'].is_set():
                raise InterruptedError()
            if source.get('kind') != 'JSON 分段清單':
                self.events.put(('job', job['id'], '下載中', '連接中'))
            tail = []
            for line in process.stdout:
                if job['cancel'].is_set():
                    break
                line = line.strip()
                if line.startswith('PROGRESS '):
                    speed, _, progress = line[9:].partition(' ')
                    try:
                        speed = float(speed)/1024
                    except ValueError:
                        speed = None
                    self.events.put(('job', job['id'], '下載中', progress.strip(), speed))
                elif '[Merger]' in line or '[VideoRemuxer]' in line:
                    self.events.put(('job', job['id'], '合併中', 'FFmpeg 處理中'))
                else:
                    tail.append(safe_error(line))
                    tail = tail[-8:]
            if job['cancel'].is_set():
                raise InterruptedError()
            code = process.wait()
            if code:
                raise RuntimeError('\n'.join(tail) or f'下載程式結束碼 {code}')
            result = stage / ('video' + job['destination'].suffix)
            if not result.exists() or result.stat().st_size == 0:
                raise RuntimeError('下載程式未產生預期格式的影片。')
            verify = subprocess.run([executable('ffprobe'), '-v', 'error', '-show_entries',
                                     'stream=codec_type,width,height', '-of', 'json', str(result)],
                                    capture_output=True, encoding='utf-8', timeout=30, creationflags=HIDDEN)
            if verify.returncode:
                raise RuntimeError('成品未能通過 FFprobe 讀取檢查。')
            streams = json.loads(verify.stdout).get('streams', [])
            videos = [s for s in streams if s.get('codec_type') == 'video']
            if not videos:
                raise RuntimeError('成品沒有影片軌，請選擇包含影片的主清單。')
            has_audio = any(s.get('codec_type') == 'audio' for s in streams)
            if job['cancel'].is_set():
                raise InterruptedError()
            destination = job['destination']
            suffix = 2
            while True:
                try:
                    os.rename(result, destination)
                    break
                except FileExistsError:
                    destination = job['destination'].with_name(f'{job["destination"].stem} ({suffix}){job["destination"].suffix}')
                    suffix += 1
            job['destination'] = destination
            dimensions = f'{videos[0].get("width", "?")}×{videos[0].get("height", "?")}'
            terminal = ('已完成', dimensions + (' · 有聲音' if has_audio else ' · 沒有音軌'))
        except InterruptedError:
            terminal = ('已取消', '')
        except Exception as error:
            status = '已取消' if job['cancel'].is_set() else '失敗'
            terminal = (status, safe_error(error))
        finally:
            if process and process.poll() is None:
                self.kill_process(process)
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    pass
            job['process'] = None
            if terminal[0] == '已取消' and job.get('pause'):
                terminal = ('已暫停', '已保留進度')
            if terminal[0] in ('已完成', '已取消'):
                self.discard(job)
            self.events.put(('job', job['id'], *terminal))

    @staticmethod
    def discard(job):
        stage = stage_for(job)
        if not stage.is_symlink() and not stage.is_junction():
            shutil.rmtree(stage, ignore_errors=True)
        try:
            (STATE / (job['id'] + '.pending')).unlink(missing_ok=True)
        except OSError:
            pass

    @staticmethod
    def kill_process(process):
        if process.poll() is not None:
            return
        try:
            if os.name == 'nt':
                subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'],
                               capture_output=True, creationflags=HIDDEN, timeout=10)
            else:
                process.terminate()
        except (subprocess.TimeoutExpired, OSError):
            if process.poll() is None:
                process.kill()

    def pause_selected(self):
        self.cancel_selected(pause=True)

    def cancel_selected(self, pause=False):
        for key in self.job_tree.selection():
            job = self.jobs[key]
            if job['status'] in ('已完成', '已取消') or job['cancel'].is_set() and job['status'] not in ('已暫停', '失敗'):
                continue
            if job['status'] in ('已暫停', '失敗') and pause:
                continue
            job['pause'] = pause
            job['cancel'].set()
            if job['status'] in ('排隊中', '已暫停', '失敗'):
                if not pause:
                    self.discard(job)
                job.update(status='已暫停' if pause else '已取消', progress='')
                self.render_job(job)
            if job['process']:
                threading.Thread(target=self.kill_process, args=(job['process'],), daemon=True).start()

    def retry_selected(self):
        for key in self.job_tree.selection():
            job = self.jobs[key]
            if job['status'] in ('失敗', '已取消', '已暫停') and job['process'] is None:
                if job['status'] == '已取消':
                    save_pending(job)
                job.update(status='排隊中', progress='', cancel=threading.Event(), pause=False)
                self.render_job(job)
                self.log('重試沿用已擷取的網址。若已過期，請重新播放並加入新任務。')

    def open_folder(self):
        selected = self.job_tree.selection()
        path = self.jobs[selected[0]]['destination'].parent if selected else Path(self.folder.get())
        if path.is_dir():
            os.startfile(str(path))

    def render_job(self, job):
        limit = f'{job["limit"]:.3f} MiB/s' if job['limit'] else '不限速'
        if job['status'] in ('排隊中','已暫停'):
            limit = '待分配'
        if job.get('percent'):
            limit = f'{job["percent"]}% · {limit}'
        status = '下載偏慢' if job.get('slow') and job['status']=='下載中' else job['status']
        self.job_tree.item(job['id'], values=(job['destination'].name, status, job['progress'], limit))

    def scan_folders(self):
        if self.closing:
            return
        if not self.folder_scan_running:
            self.folder_scan_running = True
            previous = dict(self.drive_snapshot)
            folder = self.folder.get()
            history = list(self.settings['folders'])
            known_new = set(self.new_drives)
            def worker():
                drives = volumes()
                new = (set(drives) - set(previous)) | (known_new & set(drives))
                removable = [d for d, kind in drives.items() if kind == 2 or d in new]
                suggestions = list(dict.fromkeys(removable + recent_directories(removable + [folder]) + [folder] + history))
                self.events.put(('folders', drives, new, suggestions))
            threading.Thread(target=worker, daemon=True).start()
        self.root.after(8000, self.scan_folders)

    def tick(self):
        if self.closing:
            return
        try:
            self.process_events()
        except Exception:
            try:
                self.status.set('助手處理事件時遇到錯誤；已恢復接收請求。')
            except Exception:
                pass
        finally:
            self.root.after(200, self.tick)

    def process_events(self):
        for _ in range(100):
            try:
                event = self.events.get_nowait()
            except queue.Empty:
                break
            kind = event[0]
            if kind == 'mobile':
                event[1].dispatch(self, *event[2:])
            elif kind == 'control':
                _, data, answer = event
                try:
                    answer.put((200, browser_ui.dispatch(self, data)))
                except Exception as error:
                    answer.put((400, {'error':safe_error(error)}))
            elif kind == 'tray':
                self.tray.handle(event[1])
            elif kind == 'thumbnail':
                self.thumbnails[event[1]] = event[2]
            elif kind == 'source':
                source = event[1]
                key = hashlib.sha256((source['url'] + source.get('page', '') + str(source.get('tabId','')) + source['title']).encode()).hexdigest()[:24]
                if key not in self.sources:
                    self.sources[key] = source
                    address = urlsplit(source['url'])
                    display_source = (address.hostname or '') + address.path[-65:]
                    self.source_tree.insert('', 'end', iid=key, values=(source['title'], source.get('kind', '播放清單'), display_source))
                    self.status.set(f'已找到 {len(self.sources)} 個片源。選取後可檢查畫質或直接加入佇列。')
                    if len(self.sources) == 1:
                        self.source_tree.selection_set(key)
                        self.select_source()
            elif kind == 'qualities':
                _, key, qualities = event
                if key in self.sources:
                    self.sources[key]['qualities'] = qualities
                    if self.last_source == key:
                        self.quality_box['values'] = ['最高可用'] + qualities
                    self.status.set('可用畫質 ' + '、'.join(qualities))
            elif kind == 'probe':
                _, key, probe = event
                if key in self.sources:
                    self.sources[key]['probe'] = probe
                    self.status.set(probe['text'])
            elif kind == 'notice':
                self.status.set(event[1])
                self.log(event[1])
            elif kind == 'job':
                _, key, state, progress, *sample = event
                job = self.jobs[key]
                if state == '下載中':
                    job.update(sample=time.monotonic(), speed=sample[0] if sample else None)
                job.update(status=state, progress=progress)
                self.render_job(job)
                if state in ('失敗', '已完成', '已取消'):
                    self.log(f'{job["destination"].name} · {state} · {progress}')
            elif kind == 'folders':
                _, drives, new, suggestions = event
                if new - self.new_drives:
                    self.log('偵測到新磁碟，已加入儲存位置下拉選單 ' + '、'.join(sorted(new - self.new_drives)))
                self.drive_snapshot = drives
                self.new_drives = new
                self.folder_box['values'] = suggestions
                self.folder_scan_running = False
        self.schedule()
        self.check_speeds()

    def check_speeds(self):
        now = time.monotonic()
        count = 0
        changed = False
        for job in self.jobs.values():
            slow = slow_download(job, now, self.settings['slow'])
            changed |= slow and not job.get('slow')
            if slow != job.get('slow',False):
                job['slow'] = slow
                self.render_job(job)
            count += int(slow)
        if self.tray:
            self.tray.update(self.jobs, count)
        if changed and now - self.last_warning >= 60:
            self.last_warning = now
            message = f'{count} 項下載持續低速，建議減少同時下載數量或暫停部分任務。'
            self.status.set(message)
            self.log(message)
            if self.tray:
                self.tray.notify(message)

    def close(self):
        active = [j for j in self.jobs.values() if j['status'] in ('下載中', '準備中', '合併中', '排隊中')]
        if active and self.root.state() == 'withdrawn':
            self.root.deiconify()
        if active and not messagebox.askyesno('關閉下載工具', '未完成任務會暫停，下次開啟可按繼續。確定關閉？'):
            return
        if getattr(self, 'mobile', None): self.mobile.close()
        self.closing = True
        for job in active:
            job['pause'] = True
            job['cancel'].set()
            if job['process']:
                threading.Thread(target=self.kill_process, args=(job['process'],), daemon=True).start()
        self.settings['folder'] = self.folder.get()
        write_settings(self.settings)
        self.status.set('正在暫停下載…')
        self.root.protocol('WM_DELETE_WINDOW', lambda: None)
        self.finish_close()

    def finish_close(self):
        if any(job.get('thread') and job['thread'].is_alive() for job in self.jobs.values()):
            self.root.after(200, self.finish_close)
            return
        self.server.shutdown()
        self.server.server_close()
        if self.tray:
            self.tray.close()
        self.root.destroy()


if __name__ == '__main__':
    root = tk.Tk()
    if '--background' in sys.argv:
        root.withdraw()
    try:
        app = App(root)
        if os.name == 'nt':
            try:
                from tray import Tray
                app.tray = Tray(app, BASE / 'streamstash.ico')
                root.protocol('WM_DELETE_WINDOW', root.withdraw)
            except Exception as error:
                app.log('系統匣未能啟動：' + safe_error(error))
        root.mainloop()
    except Exception as error:
        if '--background' not in sys.argv:
            messagebox.showerror('Scattr 未能啟動', safe_error(error) + '\n若工具已開啟，請使用現有視窗。')
        root.destroy()
