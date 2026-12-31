# Scattr 2.0.0

**AI developed every first-party tool in Scattr**, including the Chrome extension, Windows helper, mobile remote, installer and tests. The project owner defined requirements, selected features and reviewed results. The third-party software listed below comes from its respective developers.

[繁體中文](README.md) · [Changelog](CHANGELOG.md) · Windows + Chrome · Mobile remote preview

Queue authorized, completed, unencrypted HLS, DASH and supported segmented JSON videos from a selected tab. The Windows helper can keep downloading after Chrome closes. Size and duration are estimates. Live streams, DRM, direct MP4 and sources requiring extra credentials are unsupported.

## Mobile remote preview

Use only on a trusted private network. The phone connects over unencrypted HTTP. Never expose the port to the internet. Physical iPhone Safari, cross-device connectivity, multiple network adapters and firewall compatibility still need validation.

1. For mobile control, run `python -m pip install qrcode==8.2`. Open 手機連線 in the Windows helper, scan the QR code and enter the eight-digit code shown on the computer. Sessions last ten minutes.
2. Send a public HTTPS URL without a query or fragment. The desktop displays it for review. Open it yourself in Chrome, sign in if needed and select the tab to monitor.
3. Select sources on the PC and click 更新分享清單. Choose items on the phone to queue best-available MP4 downloads on the PC. Stop the session when done.

## Install in a clean test account

Registration replaces the current Windows user's native host mapping. Keep the existing installation in a separate account.

1. Install Chrome and Python with Tk. Put python, pythonw, ffmpeg, ffprobe and yt-dlp on PATH. Dependencies are supplied separately.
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
