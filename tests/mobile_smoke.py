"""Loopback only. Test the phone UI against an isolated desktop queue."""
import os
import sys
import subprocess
import tempfile
import time
import tkinter as tk
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import app
import mobile

with tempfile.TemporaryDirectory(dir=app.BASE) as tmp:
    app.STATE = Path(tmp)/'state'
    app.PORT = 0
    root = tk.Tk()
    root.withdraw()
    desktop = app.App(root)
    desktop.settings['folder'] = tmp
    desktop.schedule = lambda:None
    try:
        with patch.object(mobile,'address',return_value='127.0.0.1'), patch.object(mobile.messagebox,'askokcancel',return_value=True):
            mobile.show(desktop)
        s = desktop.mobile
        for i in range(3):
            desktop.events.put(('source',dict(url=f'https://example.org/{i}.m3u8',title=f'Test {i}',kind='HLS')))
        desktop.process_events()
        s.shared = dict(list(desktop.sources.items())[:2])
        script = """
        const {chromium}=require('playwright'), assert=require('node:assert/strict');
        (async()=>{
          const b=await chromium.launch({channel:'chrome'});
          try{
            const p=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
            p.setDefaultTimeout(7000)
            await p.goto('http://'+process.env.TEST_HOST+'/')
            await p.fill('#pair input',process.env.TEST_PIN)
            await p.click('#pair button')
            await p.waitForSelector('label')
            assert.equal(await p.locator('label').count(),2)
            assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
            await p.click('summary')
            await p.fill('#link input','https://example.org/demo')
            await p.click('#link button')
            await p.waitForFunction(()=>document.querySelector('#msg').textContent.includes('已傳送'))
            await p.locator('label').first().click()
            await p.click('#save')
            await p.waitForFunction(()=>document.querySelectorAll('input[type=checkbox]').length===1)
            await p.evaluate(()=>api('save',{id:JSON.parse(previous)[0].id}))
            await p.reload()
            await p.waitForSelector('label')
            assert.equal(await p.locator('input[type=checkbox]').count(),1)
          } finally {await b.close()}
        })().catch(e=>{console.error(e.message.slice(0,120));process.exitCode=1})
        """
        proc = subprocess.Popen(['node','-e',script],env=dict(os.environ,TEST_HOST=s.host,TEST_PIN=s.pin))
        while proc.poll() is None:
            root.update()
            time.sleep(.02)
        assert proc.returncode==0 and len(desktop.jobs)==1
        assert s.pending.get()=='https://example.org/demo'
        print('PASS mobile pairing, URL inbox, scoped list, enqueue once, reload')
    finally:
        desktop.mobile.close()
        desktop.server.shutdown()
        desktop.server.server_close()
        root.destroy()
