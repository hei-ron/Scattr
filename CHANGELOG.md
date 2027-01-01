# Scattr

## Web 2.5.0 / Desktop 2.2.1

- 網站新增 SCATTR2 掃描報告、同源框架、開放 Shadow DOM、結構化媒體與集數偵測，按網域分批檢查，保留舊版匯入。 / Added SCATTR2 reports, same-origin frames, open Shadow DOM, structured media and episode discovery, per-domain review and legacy import support.
- 捷徑需更新 JavaScript，另提供實驗性書籤選項，尚無已簽署的捷徑安裝檔。 / Update the shortcut JavaScript, or try the experimental bookmark option. No signed shortcut installer is provided.
- 同步 Chrome 即時影音、HLS 錄製及工具列入口；修正下載按鈕版面。 / Synced Chrome direct media, HLS recording and toolbar access, with download button layout fixes.
- iPhone 真機分享、儲存與長時間錄製仍待驗證。 / Physical iPhone sharing, saving and long recording sessions still need validation.

## Web 2.4.0

- 同步已發佈網站至 main 的 web/dist。 / Synced the published website into main under web/dist.
- Safari 捷徑掃描匯入，最多 60 個候選，經使用者確認後才發出請求。 / Safari Shortcut imports with up to 60 candidates and confirmation before requests.
- 非直播分段失敗後可在同頁繼續，未支援關頁復原。 / Recover failed non-live segments within the same page, without recovery after closing.
- 桌面程式維持 2.0.0，手機真機驗收仍待完成。 / Desktop remains at 2.0.0. Physical iPhone validation is pending.

## 網站原始碼同步 / Website source import

- 加入 2.1.0 開發階段的獨立手機網站、示範素材與第三方授權。 / Added the standalone mobile website from 2.1.0 development, demo assets and third-party license.
- 新增雙語部署及限制說明，未啟用 GitHub Pages。桌面程式維持 2.0.0。 / Added bilingual deployment and limitations documentation. GitHub Pages remains disabled and desktop code remains at 2.0.0.

## 文件更新 / Documentation update

- 中文 README 改為繁體中文書面語，整理功能、安裝與手機操作說明。 / Revised the Traditional Chinese README and installation layout.
- 新增雙語必要軟體下載表、PATH 設定與安裝檢查指令。 / Added prerequisite download links, PATH guidance and setup checks in both languages.
- 程式版本維持 2.0.0。 / Application version remains 2.0.0.

## 2.0.0 · 手機遙控試用版 / Mobile remote preview

Scattr 自家工具全部由 AI 開發。AI developed all first-party Scattr tools.

- StreamStash 改名為 Scattr，沿用原生通訊識別碼同圖示檔名。 / Renamed StreamStash to Scattr while retaining the native host ID and icon filename.
- 新增限時手機配對、網址核對同手動分享片源。 / Added time-limited mobile pairing, URL review and explicit source sharing.
- 手機可排隊下載到 Windows。私人網絡連線使用未加密 HTTP。 / Queue downloads on Windows from a phone over unencrypted HTTP on a trusted private network.
- 手機功能可選用 qrcode 8.2，新增隔離手機測試。 / Mobile control uses the optional qrcode 8.2 dependency and includes an isolated mobile test.

## 1.6.0 · Private import draft / 私人匯入草稿

- Windows tray controls and up to 32 concurrent jobs / 系統匣控制及最多 32 個並行任務
- Shared bandwidth budget and slow download alerts / 共用頻寬及低速提示
- Segmented JSON duration and size estimates / 分段 JSON 片長及容量估算

Import adjustments / 匯入調整

- Resolve Python launchers and media tools via PATH / 啟動器同媒體工具改用 PATH
- Test native messaging with a temporary origin and manifest / 用臨時來源同設定測試原生通訊

No release tag or binary package yet. 未建立發佈標籤或安裝包。
