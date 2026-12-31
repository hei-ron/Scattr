@echo off
cd /d "%~dp0"
powershell -NoProfile -Command "Set-Clipboard -Value ((Get-Content -Raw -LiteralPath '.state/settings.json' | ConvertFrom-Json).token)"
