"""Chrome native messaging bootstrap; never log credentials to stdout."""
import json
import os
import socket
from pathlib import Path
import struct
import subprocess
import sys
import time
from urllib.request import Request, urlopen
from urllib.error import HTTPError

BASE = Path(__file__).resolve().parent


def connect():
    # Chrome may open several native hosts before the first helper binds its port.
    import msvcrt
    folder = BASE / '.state'
    folder.mkdir(exist_ok=True)
    with (folder / 'startup.lock').open('a+b') as lock:
        lock.seek(0)
        for _ in range(45):
            try:
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                break
            except OSError:
                time.sleep(.2)
        else:
            return {'ok':False, 'error':'另一個連線正在啟動，請稍後再試。'}
        return connect_once()


def connect_once():
    def state():
        token = json.loads((BASE / '.state/settings.json').read_text('utf-8'))['token']
        request = Request('http://127.0.0.1:48763/control',
                          data=b'{"action":"state"}',
                          headers={'Content-Type':'application/json', 'X-StreamLesson-Token':token})
        with urlopen(request, timeout=.5) as response:
            result = json.load(response)
        if not isinstance(result.get('sources'), list) or not isinstance(result.get('jobs'), list):
            raise ValueError('Invalid helper response')
        return {'ok':True, 'token':token, 'version':result.get('version', 'legacy')}
    try:
        return state()
    except (OSError, ValueError, KeyError):
        pass
    try:
        token = json.loads((BASE / '.state/settings.json').read_text('utf-8'))['token']
        request = Request('http://127.0.0.1:48763/health',
                          headers={'X-StreamLesson-Token': token})
        with urlopen(request, timeout=.5) as response:
            if response.status == 200:
                return {'ok':False, 'error':'背景助手仍在運行，但操作介面無回應；請檢查是否有未關閉的視窗。'}
    except HTTPError:
        return {'ok':False, 'error':'48763 已有助手，但配對狀態不符；請檢查現有助手。'}
    except (OSError, ValueError, KeyError):
        pass
    # A busy or mismatched listener must never trigger another helper.
    with socket.socket() as probe:
        try:
            probe.bind(('127.0.0.1', 48763))
        except OSError:
            return {'ok':False,'error':'本機連接埠忙碌，請稍後重試或使用手動連接。'}
    pythonw = Path(sys.executable).with_name('pythonw.exe')
    subprocess.Popen([str(pythonw), str(BASE / 'app.py'), '--background'], cwd=BASE,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP)
    for _ in range(12):
        time.sleep(.5)
        try:
            return state()
        except (OSError, ValueError, KeyError):
            pass
    return {'ok':False, 'error':'背景引擎未能啟動，請查看擴充功能連線狀態。'}


def main():
    if os.name == 'nt':
        import msvcrt
        msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
        msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)
    allowed = json.loads((BASE / 'native-host.json').read_text('utf-8'))['allowed_origins']
    if len(sys.argv) < 2 or sys.argv[1] not in allowed:
        return
    header = sys.stdin.buffer.read(4)
    if len(header) != 4:
        return
    size = struct.unpack('<I', header)[0]
    if not 0 < size <= 4096:
        return
    try:
        message = json.loads(sys.stdin.buffer.read(size))
        result = connect() if message == {'action':'connect'} else {'ok':False,'error':'未知操作'}
    except Exception:
        result = {'ok':False,'error':'背景引擎連線失敗。'}
    data = json.dumps(result).encode('utf-8')
    sys.stdout.buffer.write(struct.pack('<I', len(data)) + data)
    sys.stdout.buffer.flush()


if __name__ == '__main__':
    main()
