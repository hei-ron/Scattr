"""Exercise real Windows tray callbacks with isolated state and a simulated 33-job load."""
import sys, tempfile, tkinter as tk
from pathlib import Path
from unittest.mock import patch
import threading
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import app, tray

with tempfile.TemporaryDirectory(dir=app.BASE) as work:
    app.STATE=Path(work)
    app.PORT=48766
    root=tk.Tk()
    root.withdraw()
    manager=app.App(root)
    try:
        assert manager.settings['parallel']==32
        manager.tray=tray.Tray(manager,app.BASE/'streamstash.ico')
        icon=manager.tray
        tray.user.PostMessageW(tray.w.HWND(icon.data.window),tray.MESSAGE,1,0x202)
        root.update()
        manager.process_events()
        root.update()
        assert root.state()=='normal'
        root.withdraw()
        assert root.state()=='withdrawn'
        tray.user.PostMessageW(tray.w.HWND(icon.data.window),tray.MESSAGE,1,0x205)
        root.update()
        manager.process_events()
        root.update()
        assert icon.menu.winfo_ismapped()
        import queue
        reply=queue.Queue()
        manager.events.put(('control',{'action':'state'},reply))
        manager.process_events()
        assert reply.get_nowait()[0]==200
        manager.set_theme('dark')
        manager.set_theme('light')
        for i in range(33):
            j=dict(id=str(i),status='排隊中',destination=Path(work)/f'{i}.mp4',cancel=threading.Event(),
                   process=None,progress='',rate=0,percent=0,limit=0)
            manager.jobs[str(i)]=j
            manager.job_tree.insert('', 'end', iid=str(i))
        with patch.object(threading.Thread,'start') as start:
            manager.schedule()
            assert start.call_count==32 and j['status']=='排隊中'
            icon.menu.winfo_children()[1].invoke()
            assert all(job['cancel'].is_set() for job in manager.jobs.values())
            for job in manager.jobs.values():job['status']='已暫停'
            manager.apply_limits(dict(parallel=32, budget=20, slow=256))
            for i,share in enumerate([30,70,10]):
                manager.jobs[str(i)]['percent']=share
            icon.handle('menu')
            icon.menu.winfo_children()[2].invoke()
            manager.schedule()
            assert [manager.jobs[str(i)]['limit'] for i in range(3)]==[6,14,0]
            manager.jobs['0']['status']='已完成'
            manager.schedule()
            assert manager.jobs['2']['limit']==2
        task=dict(status='下載中',speed=100,limit=2,sample=29)
        assert not app.slow_download(task,0,256)
        assert not app.slow_download(task,29,256)
        assert app.slow_download(task,30,256)
        task.update(speed=300)
        assert not app.slow_download(task,31,256)
        task.update(limit=.1,speed=90)
        assert not app.slow_download(task,32,256)
        assert app.slow_download(task,60,256)
        assert not app.slow_download(task,60,0)
        print('PASS Windows tray callback, batch pause/resume, 32 slots, budget, slow alerts and recovery')
    finally:
        if manager.tray:manager.tray.close()
        manager.server.shutdown()
        manager.server.server_close()
        root.destroy()
