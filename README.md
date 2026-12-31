# Scattr 2.0.0

**Scattr 全套自家工具均由 AI 開發**，包括 Chrome 擴充功能、Windows 助手、手機遙控介面、安裝工具同測試程式。專案擁有人提出需求、決定功能同驗收。下列第三方軟件由各自嘅開發者提供。

[English](README.en.md) · [更新紀錄](CHANGELOG.md) · Windows + Chrome · 手機遙控試用版

喺選定分頁辨認獲授權、已完結、無加密嘅 HLS、DASH 同指定分段 JSON，交畀 Windows 助手排隊下載。關閉 Chrome 後助手仍可繼續。估算片長同容量可能有偏差。唔支援直播、DRM、直接 MP4 或需要額外登入憑證嘅來源。

## 手機遙控試用

只喺可信私人網絡使用。手機同電腦之間用未加密 HTTP，請勿對外開放連接埠。真機 iPhone Safari、跨裝置連線、多網卡同防火牆相容性仍待驗證。

1. 選用手機功能時先執行 `python -m pip install qrcode==8.2`。喺 Windows 助手開「手機連線」，掃描 QR 碼後輸入電腦顯示嘅 8 位碼。連線限時 10 分鐘。
2. 手機可傳送唔含查詢參數同片段嘅公開 HTTPS 網址。電腦只會顯示網址供核對。自行喺 Chrome 開啟、完成登入並選定要監察嘅分頁。
3. 喺電腦多選片源，按「更新分享清單」。手機勾選後，最高可用畫質嘅 MP4 會儲存到電腦。用完請停止連線。

## 只喺乾淨測試帳戶試裝

同一 Windows 帳戶共用原生通訊登記。喺現用帳戶執行安裝器會覆寫原助手登記。

1. 安裝 Chrome、Python 連 Tk，確認 PATH 搵到 python、pythonw、ffmpeg、ffprobe 同 yt-dlp。工具需自行安裝。
2. 喺 chrome://extensions 開啟開發人員模式，載入未封裝嘅 `extension` 資料夾，複製擴充功能 ID。
3. 喺專案根目錄執行 `python install_native.py EXTENSION_ID`，將最後一項換成實際 ID。移動目錄或更換 ID 後要重新登記。
4. 開啟擴充功能連接助手。助手未運行時亦可用 Start.cmd 開啟桌面介面。詳見[使用說明](使用說明.html)。

## 權限同私隱

跨站播放器及 CDN 需要 HTTP/HTTPS 網站權限。頁面腳本會喺符合條件嘅網頁同子框架載入。tabs、scripting、webRequest 同 debugger 用於選定分頁嘅播放器辨認、請求監察同深入偵測。storage 儲存設定，nativeMessaging 連接本機助手。請勿分享本機設定、配對資料、完整網址、下載記錄或未遮蓋嘅截圖。

## 合成示範

喺根目錄執行 `python tests/formats.py`。測試會建立臨時媒體，經本機 HTTP 驗證 DASH 同 HLS 預覽及有聲輸出，再檢查損壞資料同原生通訊。成功時會顯示 PASS，毋須登記擴充功能。

## 移除

等下載同排隊任務清空，退出助手，移除測試擴充功能。用 regedit 核對以下機碼嘅預設值，只喺指向今次測試目錄嘅 native-host.json 時刪除該機碼。先備份下載同所需設定，再移除測試目錄。

`HKCU\Software\Google\Chrome\NativeMessagingHosts\com.streamlesson.helper`
