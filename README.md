# Scattr

**[開啟 Scattr 網頁版](https://hei-ron.github.io/Scattr/)**

目前公開網站為 **Web 2.5.0**，新增 Safari 捷徑掃描匯入、分段下載失敗後在同頁繼續，以及可見版本資訊。Safari 捷徑需依網站指引自行建立。手機真機分享、儲存與完整試播仍待驗證。此儲存庫的桌面程式仍為 2.2.1。

> **獨立網站版本已加入儲存庫。** 請參閱 [網站原始碼與部署說明](web/README.md)。網站可透過 HTTPS 在手機瀏覽器獨立使用，無須安裝 Python、Windows 助手或進行電腦配對。下方的必要軟體表適用於 Windows 桌面版。桌面版在此儲存庫仍為 2.2.1。

**Windows 影片下載助手與 Chrome 擴充功能**

[繁體中文](README.md) · [English](README.en.md) · [更新紀錄](CHANGELOG.md)

> **桌面版 2.2.1 · 手機遙控試用版**
>
> Scattr 的所有自家工具均由 AI 開發，包括擴充功能、Windows 助手、手機介面、安裝工具及測試程式。專案擁有人負責需求、功能決策與驗收。第三方軟體由各自的開發者提供。

## 功能概覽

- 從選定分頁辨識已獲授權、已完結且未加密的 HLS、DASH 及支援的分段 JSON 影片。
- 管理下載佇列、暫停、繼續與頻寬分配，關閉 Chrome 後仍可下載。
- 預覽影片並估算片長與容量，估算結果可能存在誤差。
- 使用手機傳送待核對網址，並下載電腦明確分享的片源至電腦。

Windows 佇列不支援直播或 DRM。Chrome 可另存符合條件的直接影音，亦提供無加密 HLS 前景錄製；錄製期間須保持 Chrome 開啟，未支援斷線續錄。

## 必要軟體與下載

請先完成以下安裝。第三方工具不隨專案提供。

| 軟體 | 用途 | 下載及設定 |
| --- | --- | --- |
| Google Chrome | 執行擴充功能 | [官方下載](https://www.google.com/chrome/) |
| Python（含 Tk） | 執行助手 | [Windows 官方下載](https://www.python.org/downloads/windows/)。需可使用 python、pythonw 與 Tk |
| FFmpeg 與 FFprobe | 合併及檢查影片 | [官方下載頁](https://ffmpeg.org/download.html)。選擇頁面列出的 Windows 編譯版本，將含兩個執行檔的 bin 資料夾加入 PATH |
| yt-dlp | 下載引擎 | [官方安裝說明](https://github.com/yt-dlp/yt-dlp#installation)。將執行檔所在資料夾加入 PATH |
| qrcode 8.2（選用） | 手機配對 QR 碼 | 僅使用手機功能時執行下方安裝指令 |

PATH 是 Windows 搜尋指令的資料夾清單。在「編輯使用者的環境變數」中編輯 Path，新增工具所在資料夾，然後重新開啟終端機與助手。

在 PowerShell 確認安裝結果。Tk 檢查會開啟測試視窗。

```powershell
python --version
python -m tkinter
Get-Command pythonw
ffmpeg -version
ffprobe -version
yt-dlp --version
```

手機功能的選用套件安裝指令如下。

```powershell
python -m pip install qrcode==8.2
```

## 安裝與開始使用

> 同一 Windows 帳戶共用原生通訊登記，安裝器會覆寫現有登記。已有運行版本時，請使用獨立測試帳戶。乾淨帳戶的安裝、升級與移除仍待完整驗證。

1. 選擇此儲存庫的 **Code → Download ZIP**，解壓縮至固定資料夾。
2. 開啟 Chrome 的 `chrome://extensions`，啟用「開發人員模式」，按「載入未封裝項目」，選擇 `extension` 資料夾。
3. 複製擴充功能 ID，在專案根目錄執行以下指令，將 EXTENSION_ID 替換為實際 ID。

   ```powershell
   python install_native.py EXTENSION_ID
   ```

4. 開啟擴充功能並連接助手。助手尚未運行時，也可執行 Start.cmd。

移動資料夾或更換擴充功能 ID 後須重新登記。詳細操作請下載後以瀏覽器開啟「使用說明.html」。

## 手機遙控試用

僅適用於可信任的私人網路。連線使用未加密 HTTP，請勿將連接埠開放至網際網路。實體 iPhone Safari、跨裝置、多網卡及防火牆相容性仍待驗證。

1. 安裝選用套件，在 Windows 助手開啟「手機連線」。
2. 掃描 QR 碼並輸入電腦顯示的 8 位碼，連線有效時間為 10 分鐘。
3. 傳送不含查詢參數及片段的公開 HTTPS 網址。電腦顯示網址供核對，由使用者自行在 Chrome 開啟、登入並選定監察分頁。
4. 在電腦多選片源並按「更新分享清單」。手機勾選後，以最高可用畫質下載 MP4 至電腦。使用完畢後停止連線。

## 權限與隱私

HTTP／HTTPS 權限用於跨站播放器與媒體主機。頁面腳本載入符合條件的網頁與子框架。tabs、scripting、webRequest 及 debugger 用於選定分頁的播放器辨識、請求監察與深入偵測。storage 儲存設定，nativeMessaging 連接本機助手。另存直接影音時會要求選用的 downloads 權限，並使用 Chrome 下載紀錄。

請妥善保管本機設定、配對資料、完整網址及下載記錄，分享截圖前應遮蔽私人資訊。

## 合成測試

在專案根目錄執行 `python tests/formats.py`。測試建立臨時媒體，驗證 DASH、HLS 預覽、含音訊的輸出、損壞資料與原生通訊。成功時顯示 PASS，無須登記擴充功能。

## 移除

等待下載與佇列清空，退出助手並移除擴充功能。使用 regedit 檢查下列機碼，僅在預設值指向要移除的專案資料夾內的 native-host.json 時刪除。備份下載與所需設定後，再移除專案資料夾。

`HKCU\Software\Google\Chrome\NativeMessagingHosts\com.streamlesson.helper`
