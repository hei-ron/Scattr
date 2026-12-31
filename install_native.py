"""Register the current folder for one Chrome extension, for the current user."""
import json
from pathlib import Path
import re
import sys
import winreg

base = Path(__file__).resolve().parent
extension_id = sys.argv[1] if len(sys.argv) == 2 else ''
if not re.fullmatch('[a-p]{32}', extension_id):
    raise SystemExit('A valid Chrome extension ID is required.')
launcher = base / 'NativeHost.cmd'
launcher.write_text('@echo off\n"' + sys.executable + '" "' + str(base / 'native_host.py') + '" %*\n', encoding='utf-8')
manifest = base / 'native-host.json'
manifest.write_text(json.dumps({'name':'com.streamlesson.helper', 'description':'Scattr background engine',
    'path':str(launcher), 'type':'stdio', 'allowed_origins':['chrome-extension://' + extension_id + '/']}, indent=2), encoding='utf-8')
with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r'Software\Google\Chrome\NativeMessagingHosts\com.streamlesson.helper') as key:
    winreg.SetValueEx(key, '', 0, winreg.REG_SZ, str(manifest))
print('Native messaging registered for the selected extension.')
