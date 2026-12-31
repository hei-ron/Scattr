"""Windows notification icon. The Tk thread owns the window and dispatches menu actions."""
import ctypes as c
from ctypes import wintypes as w
import tkinter as tk
from tkinter import ttk

user = c.WinDLL('user32', use_last_error=True)
shell = c.WinDLL('shell32', use_last_error=True)
pointer = c.c_void_p
proc = c.WINFUNCTYPE(c.c_ssize_t, w.HWND, w.UINT, w.WPARAM, w.LPARAM)
MESSAGE = 0x8001


class IconData(c.Structure):
    _fields_ = [('size',w.DWORD), ('window',w.HWND), ('id',w.UINT), ('flags',w.UINT),
                ('message',w.UINT), ('icon',w.HICON), ('tip',w.WCHAR*128),
                ('state',w.DWORD), ('mask',w.DWORD), ('info',w.WCHAR*256),
                ('timeout',w.UINT), ('title',w.WCHAR*64), ('infoFlags',w.DWORD),
                ('guid',c.c_byte*16), ('balloon',w.HICON)]


user.CreateWindowExW.restype = w.HWND
user.LoadImageW.restype = w.HICON
user.SetWindowLongPtrW.argtypes = [w.HWND,c.c_int,pointer]
user.SetWindowLongPtrW.restype = pointer
user.CallWindowProcW.argtypes = [pointer,w.HWND,w.UINT,w.WPARAM,w.LPARAM]
user.CallWindowProcW.restype = c.c_ssize_t
shell.Shell_NotifyIconW.argtypes = [w.DWORD,c.POINTER(IconData)]


class Tray:
    def __init__(self, app, path):
        self.app = app
        app.root.iconbitmap(str(path))
        self.restart = user.RegisterWindowMessageW('TaskbarCreated')
        self.callback = proc(self.receive)
        self.data = data = IconData()
        data.size, data.id, data.message = c.sizeof(data), 1, MESSAGE
        data.tip = 'Scattr'
        data.icon = user.LoadImageW(None,str(path),1,32,32,0x10)
        data.window = user.CreateWindowExW(0,'STATIC','Scattr Tray',0,0,0,0,0,None,None,None,None)
        self.original = user.SetWindowLongPtrW(data.window,-4,self.callback)
        if not (data.icon and data.window and self.original and self.add()):
            self.close()
            raise OSError('未能建立通知圖示')

    def add(self):
        self.data.flags = 1 | 2 | 4  # message, icon, tooltip
        return shell.Shell_NotifyIconW(0,c.byref(self.data))

    def receive(self, hwnd, message, wp, lp):
        if message == MESSAGE:
            if lp in (0x202,0x205,0x405):  # left up, right up, balloon click
                self.app.events.put(('tray','menu' if lp==0x205 else 'open'))
            return 0
        if message == self.restart:
            self.add()
        return user.CallWindowProcW(self.original,hwnd,message,wp,lp)

    def handle(self, action):
        root = self.app.root
        if action == 'open':
            root.deiconify()
            root.lift()
            root.focus_force()
            return
        # Windows native popup menus block Tk's control loop until dismissed.
        if hasattr(self,'menu') and self.menu.winfo_exists():
            self.menu.destroy()
        self.menu = menu = tk.Toplevel(root)
        menu.withdraw()
        menu.overrideredirect(True)
        menu.attributes('-topmost', True)
        def choose(action):
            menu.destroy()
            action()
        actions = [('開啟下載管理', lambda:self.handle('open')),
                   ('暫停全部下載', lambda:self.batch(False)),
                   ('繼續已暫停任務', lambda:self.batch(True)),
                   ('退出 Scattr', self.app.close)]
        for label, action in actions:
            ttk.Button(menu,text=label,command=lambda f=action:choose(f)).pack(fill='x')
        menu.update_idletasks()
        x,y=root.winfo_pointerxy()
        x=max(0,min(x-menu.winfo_reqwidth()//2,root.winfo_screenwidth()-menu.winfo_reqwidth()))
        y=max(0,y-menu.winfo_reqheight()-5)
        menu.geometry(f'+{x}+{y}')
        menu.bind('<Escape>',lambda _:menu.destroy())
        def dismiss():
            if menu.winfo_exists() and not str(root.focus_displayof()).startswith(str(menu)):
                menu.destroy()
        menu.bind('<FocusOut>',lambda _:menu.after_idle(dismiss))
        menu.deiconify()
        menu.focus_force()
        menu.winfo_children()[0].focus_set()

    def batch(self, resume):
        app = self.app
        states = ('已暫停',) if resume else ('準備中','下載中','合併中','排隊中')
        keys = [k for k,j in app.jobs.items() if j['status'] in states]
        if keys:
            app.job_tree.selection_set(*keys)
            (app.retry_selected if resume else app.pause_selected)()

    def update(self, jobs, slow):
        states = [j['status'] for j in jobs.values()]
        active = sum(s in ('準備中','下載中','合併中') for s in states)
        text = f"Scattr · 執行 {active} · 排隊 {states.count('排隊中')} · 暫停 {states.count('已暫停')} · 低速 {slow}"
        if self.data.tip != text:
            self.data.tip = text
            self.data.flags = 4
            shell.Shell_NotifyIconW(1,c.byref(self.data))

    def notify(self, message):
        self.data.flags = 16
        self.data.infoFlags = 2
        self.data.title = 'Scattr · 下載速度偏低'
        self.data.info = message
        shell.Shell_NotifyIconW(1,c.byref(self.data))

    def close(self):
        shell.Shell_NotifyIconW(2,c.byref(self.data))
        if self.original:
            user.SetWindowLongPtrW(self.data.window,-4,self.original)
        user.DestroyWindow(w.HWND(self.data.window))
        user.DestroyIcon(w.HICON(self.data.icon))
