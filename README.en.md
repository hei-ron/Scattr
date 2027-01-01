# Scattr 2.2.1

**[Open Scattr Web](https://hei-ron.github.io/Scattr/)**

The published site is **Web 2.5.0**, with Safari Shortcut scan imports, in-page recovery after segment failures and visible version information. Follow the site instructions to create the shortcut. Physical iPhone sharing, saving and full playback still need validation. Desktop code in this repository remains at 2.2.1.

> **The standalone website is now included.** See [website source and deployment](web/README.md). Over HTTPS, it runs in a mobile browser without Python, the Windows helper or PC pairing. The prerequisites below apply to the desktop edition, which remains at 2.2.1 in this repository.

**AI developed every first-party tool in Scattr**, including the Chrome extension, Windows helper, mobile remote, installer and tests. The project owner defined requirements, selected features and reviewed results. The third-party software listed below comes from its respective developers.

[繁體中文](README.md) · [Changelog](CHANGELOG.md) · Windows + Chrome · Mobile remote preview

Queue authorized, completed, unencrypted HLS, DASH and supported segmented JSON videos from a selected tab. The Windows helper can keep downloading after Chrome closes. Size and duration are estimates. The Windows queue does not support live streams or DRM. Chrome can save eligible direct media and record unencrypted HLS in the foreground. Keep Chrome open while recording. Reconnecting recordings is unsupported.

## Mobile remote preview

Use only on a trusted private network. The phone connects over unencrypted HTTP. Never expose the port to the internet. Physical iPhone Safari, cross-device connectivity, multiple network adapters and firewall compatibility still need validation.

1. For mobile control, run `python -m pip install qrcode==8.2`. Open 手機連線 in the Windows helper, scan the QR code and enter the eight-digit code shown on the computer. Sessions last ten minutes.
2. Send a public HTTPS URL without a query or fragment. The desktop displays it for review. Open it yourself in Chrome, sign in if needed and select the tab to monitor.
3. Select sources on the PC and click 更新分享清單. Choose items on the phone to queue best-available MP4 downloads on the PC. Stop the session when done.

## Required software

Install these tools before setting up Scattr. Third-party tools are supplied separately.

| Software | Purpose | Download and setup |
| --- | --- | --- |
| Google Chrome | Run the extension | [Official download](https://www.google.com/chrome/) |
| Python with Tk | Run the Windows helper | [Windows downloads](https://www.python.org/downloads/windows/). Ensure python, pythonw and Tk are available |
| FFmpeg and FFprobe | Merge and inspect media | [Official download page](https://ffmpeg.org/download.html). Choose a listed Windows build and add its bin directory to PATH |
| yt-dlp | Download engine | [Official installation guide](https://github.com/yt-dlp/yt-dlp#installation). Add the executable directory to PATH |
| qrcode 8.2, optional | Generate mobile pairing codes | Run `python -m pip install qrcode==8.2` for mobile control |

PATH is the list of folders Windows searches for commands. Add the tool folders through your user environment variables, then reopen the terminal and helper.

```powershell
python --version
python -m tkinter
Get-Command pythonw
ffmpeg -version
ffprobe -version
yt-dlp --version
```

The Tk command opens a test window. Clean-account installation, upgrade and removal still need full validation.

## Install in a clean test account

Registration replaces the current Windows user's native host mapping. Keep the existing installation in a separate account.

1. Complete the prerequisites above. Download this repository using **Code → Download ZIP** and extract it to a permanent folder.
2. Enable Developer mode at chrome://extensions, load the unpacked `extension` folder and copy its ID.
3. From the project root run `python install_native.py EXTENSION_ID` with that ID. Repeat after moving the folder or changing the ID.
4. Open the extension to connect. Start.cmd opens the desktop UI when the helper is stopped.

## Permissions and privacy

HTTP and HTTPS access covers embedded players and media hosts. Content scripts load in matching pages and frames. The extension uses tabs, scripting, webRequest and debugger for player discovery, request monitoring and deeper inspection of the selected tab. Storage keeps preferences. Native messaging connects the Windows helper. Keep local settings, pairing data, full URLs, download history and unredacted screenshots private.

## Synthetic demo

Run `python tests/formats.py` from the project root. It generates temporary media, serves it on loopback, checks DASH and HLS previews and output with audio, then validates malformed data handling and native messaging. Expect PASS. No browser registration is needed.

## Remove

Wait for active and queued jobs to finish. Exit the helper and remove the test extension. In regedit delete the key below only if its default value points to this test folder's native-host.json. Back up downloads and any settings you need before removing the test folder.

`HKCU\Software\Google\Chrome\NativeMessagingHosts\com.streamlesson.helper`

Direct media saving requests the optional downloads permission and uses Chrome download history.
