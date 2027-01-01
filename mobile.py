"""Opt-in, temporary remote for a trusted private Wi-Fi network."""
import ipaddress
import json
import queue
import secrets
import socket
import threading
import time
import tkinter as tk
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tkinter import ttk, messagebox
from urllib.parse import urlsplit



def address():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect(('192.0.2.1', 80))
        ip = s.getsockname()[0]
    if not any(ipaddress.ip_address(ip) in ipaddress.ip_network(net)
               for net in ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')):
        raise OSError('需要私人網絡')
    return ip


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(4)

    def reply(self, status, data=None):
        html = isinstance(data, bytes)
        body = data if html else json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type', ('text/html' if html else 'application/json') + '; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != '/' or self.headers.get('Host') != self.server.session.host:
            return self.reply(404)
        self.reply(200, Path(__file__).with_name('mobile.html').read_bytes())

    def do_POST(self):
        session = self.server.session
        if (self.path != '/phone' or self.headers.get('Host') != session.host
                or self.headers.get('Origin') != 'http://' + session.host
                or self.headers.get('Content-Type') != 'application/json'):
            return self.reply(403)
        try:
            n = int(self.headers['Content-Length'])
            if not 0 < n <= 2048:
                return self.reply(400)
            data = json.loads(self.rfile.read(n))
            if not isinstance(data, dict):
                return self.reply(400)
        except (ValueError, TypeError, RecursionError):
            return self.reply(400)
        result = queue.Queue(1)
        session.events.put(('mobile', session, data, result, time.monotonic()+4))
        try:
            status, body = result.get(timeout=5)
        except queue.Empty:
            return self.reply(503)
        self.reply(status, body)


class Session:
    def __init__(self, events, ip):
        self.events = events
        self.pin = f'{secrets.randbelow(10**8):08d}'
        self.token = None
        self.tries = 0
        self.shared = {}
        self.jobs = {}
        self.deadline = time.monotonic()+600
        self.server = ThreadingHTTPServer((ip, 0), Handler)
        self.host = '%s:%s' % self.server.server_address
        self.server.session = self
        threading.Thread(target=self.server.serve_forever, args=(0.1,), daemon=True).start()

    def close(self):
        self.deadline = 0
        self.server.shutdown()
        self.server.server_close()

    def dispatch(self, app, data, result, until):
        try:
            if time.monotonic() >= min(self.deadline, until):
                return result.put((410, {}))
            op = data.get('op')
            if op == 'pair' and not self.token and self.tries < 5:
                self.tries += 1
                if data.get('pin') == self.pin:
                    self.token = secrets.token_urlsafe(32)
                    return result.put((200, {'token':self.token}))
            if not self.token or data.get('token') != self.token:
                return result.put((403, {}))
            if op == 'submit':
                url = data['url']
                parsed = urlsplit(url)
                if (not url.startswith('https://') or not parsed.hostname or parsed.username is not None
                        or any(c.isspace() or ord(c)<32 or c in '?#\\' for c in url)
                        or not url.isascii() or len(url)>1024 or self.pending.get()):
                    return result.put((400, {}))
                self.pending.set(url)
            elif op == 'save':
                key = data['id']
                if key not in self.shared or app.sources.get(key) is not self.shared[key]:
                    return result.put((409, {}))
                if key not in self.jobs:
                    self.jobs[key] = app.enqueue(remote=dict(rate=0, folder=self.folder), phone_key=key)
            elif op != 'list':
                return result.put((400, {}))
            items = []
            for key, src in self.shared.items():
                if app.sources.get(key) is src or key in self.jobs:
                    job = app.jobs.get(self.jobs.get(key), {})
                    probe = src.get('probe') or {}
                    items.append(dict(id=key, title=src['title'][:150],
                                      info=probe.get('text','') if probe.get('status')=='ok' else src.get('kind',''),
                                      status=job.get('status', '已加入' if key in self.jobs else '')))
            result.put((200, {'items':items}))
        except Exception:
            result.put((400, {}))


WEB_APP = 'https://hei-ron.github.io/Scattr/'


def draw_qr(panel, url):
    import qrcode
    qr = qrcode.QRCode()
    qr.add_data(url)
    matrix = qr.get_matrix()
    size = len(matrix)*5
    canvas = tk.Canvas(panel, width=size, height=size, bg='white', highlightthickness=0)
    canvas.pack()
    for y, row in enumerate(matrix):
        for x, on in enumerate(row):
            if on:
                canvas.create_rectangle(x*5,y*5,x*5+5,y*5+5,fill='black',outline='')


def choose(app):
    import webbrowser
    existing = getattr(app, 'phone_window', None)
    if existing and existing.winfo_exists():
        return existing.lift()
    window = app.phone_window = tk.Toplevel(app.root)
    window.title('Scattr · 手機版')
    panel = ttk.Frame(window, padding=20)
    panel.pack()
    ttk.Label(panel, text='用 iPhone 獨立下載', style='Title.TLabel').pack()
    ttk.Label(panel, text='私人網站 · 毋須配對或同一 Wi-Fi').pack(pady=8)
    try:
        draw_qr(panel, WEB_APP)
    except ImportError:
        pass
    ttk.Label(panel, text=WEB_APP).pack()
    ttk.Label(panel, text='Safari 登入後按「分享」，再選擇「加入主畫面」。').pack(pady=8)
    ttk.Button(panel, text='開啟網頁版', command=lambda: webbrowser.open(WEB_APP)).pack()
    ttk.Separator(panel).pack(fill='x', pady=16)
    ttk.Button(panel, text='舊版遙控電腦下載（同一私人網絡）',
               command=lambda: show(app)).pack()


def show(app):
    if getattr(app, 'mobile', None):
        return app.mobile.window.lift()
    try:
        ip = address()
        import qrcode
    except ImportError:
        return messagebox.showerror('手機連線', '請先安裝 python -m pip install qrcode==8.2')
    except OSError:
        return messagebox.showerror('手機連線', '請先連接私人 Wi-Fi。')
    if not messagebox.askokcancel('手機連線', '只限可信私人 Wi-Fi。HTTP 未加密，請勿傳送私人連結。開啟限時 10 分鐘連線？'):
        return
    try:
        session = Session(app.events, ip)
    except OSError:
        return messagebox.showerror('手機連線', '未能開啟手機入口，請檢查網絡。')
    app.mobile = session
    window = session.window = tk.Toplevel(app.root)
    window.title('Scattr · 手機連線')
    panel = ttk.Frame(window, padding=16)
    panel.pack()
    url = 'http://' + session.host + '/'
    draw_qr(panel, url)
    ttk.Label(panel, text=url).pack()
    status = ttk.Label(panel)
    status.pack(pady=8)
    session.pending = tk.StringVar()
    ttk.Label(panel,text='手機送來的網址 · 核對後自行貼入 Chrome，監察該分頁再播放').pack()
    ttk.Entry(panel,textvariable=session.pending,state='readonly',width=60).pack()
    ttk.Button(panel,text='清除網址',command=lambda:session.pending.set('')).pack()
    session.folder = app.settings['folder']
    ttk.Label(panel,text='MP4 · 最高可用畫質 · '+session.folder,wraplength=420).pack(pady=8)
    shared = ttk.Label(panel,text='尚未分享影片')
    shared.pack()

    def share():
        keys = app.source_tree.selection()
        if not session.token or not keys:
            shared.config(text='請先配對，再在主視窗選擇影片（Ctrl 可多選）')
            return
        session.shared = {k:app.sources[k] for k in keys}
        shared.config(text=f'已分享 {len(keys)} 條影片，手機可以直接加入佇列')

    def stop():
        app.mobile = None
        session.close()
        window.destroy()

    def tick():
        left = int(session.deadline-time.monotonic())
        if left <= 0:
            return stop()
        label = '已配對' if session.token else ('已鎖定，請重新開啟' if session.tries>=5 else '配對碼 '+session.pin)
        status.config(text=f'{label} · {left//60}:{left%60:02d}')
        window.after(1000,tick)

    ttk.Button(panel,text='更新分享清單為主視窗所選影片',command=share).pack(pady=6)
    ttk.Button(panel,text='停止連線',command=stop).pack()
    window.protocol('WM_DELETE_WINDOW',stop)
    tick()
