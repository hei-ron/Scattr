# Scattr 網頁版 / Scattr Web

**[開啟網站 / Open website](https://hei-ron.github.io/Scattr/) · Web 2.5.0**

GitHub Pages 已從 gh-pages 分支發佈。main 的 web/dist 保存相同網站內容。更新 main 不會自動發佈，需同步 gh-pages。

GitHub Pages publishes the gh-pages branch. The matching site source is stored in main under web/dist. Updating main alone does not publish the website.

[網站原始碼](dist/index.html) · [專案說明](../README.md)

## 繁體中文

2.5.0 使用 SCATTR2 掃描格式，保留舊版匯入。請依網站指引更新捷徑中的 JavaScript，或試用本機書籤。尚未提供經 Apple 裝置簽署的捷徑安裝檔。同源框架、開放 Shadow DOM 與結構化媒體可納入掃描，跨站限制仍然適用，不讀取 Cookie 或登入憑證。

網站自家程式由 AI 開發，第三方 mux.js 6.3.0 採用 Apache 2.0 授權，授權全文保留於 [vendor/LICENSE](dist/vendor/LICENSE)。

這是 Web 2.5.0 的獨立手機網頁。使用者透過 HTTPS 網站輸入獲授權的公開影音網址，選擇片源並儲存或分享檔案，無須 Python 或 Windows 助手。支援範圍包括直接影音、部分無加密 HLS、靜態 DASH 及指定 JSON，受來源 CORS 設定與瀏覽器能力限制。

### 部署

將 **dist 資料夾內的全部檔案** 作為靜態網站根目錄部署至 HTTPS 主機，保留相對路徑與 vendor、demo 子目錄。主機應正確提供 JavaScript、JSON、媒體及 webmanifest 的 MIME 類型。HTTP 本機預覽不代表完整下載功能可用，HLS 分段要求 HTTPS。

網站已透過 GitHub Pages 公開發佈。原 Sites 部署、存取權限、私人設定與 Git 歷史未包含於此。

### 使用與限制

- iPhone 可在 Safari 分享選單選擇「加入主畫面」。網站本身需要網路。
- 僅處理已獲授權、未加密的影音。無 Cookie 匯入、DRM 或反機械人繞過功能。
- 網頁無法保證背景錄製，重新開啟後無法續傳。裝置暫存未另行加密。
- 直接檔案上限為 96 MiB，單段上限為 32 MiB，每項裝置暫存上限為 2 GiB。無 OPFS 時，任務共用 128 MiB 記憶體額度。
- iPhone 真機、實際來源、iOS 分享與實際直播仍待驗證。內建示範與模擬畫面測試不代表所有來源均可下載。

## English

Version 2.5.0 uses SCATTR2 with legacy import support. Update the shortcut JavaScript using the site instructions or try the local bookmark option. No Apple-signed shortcut installer is provided. Scanning covers same-origin frames, open Shadow DOM and structured media. Cross-origin restrictions still apply. Cookies and credentials are not collected.

AI developed the first-party website code. Bundled mux.js 6.3.0 is licensed under Apache 2.0. Its license is included in [vendor/LICENSE](dist/vendor/LICENSE).

This is the standalone Web 2.5.0 mobile website. It accepts authorized public media URLs and saves or shares selected media without Python or a Windows helper. Direct media, some unencrypted HLS, static DASH and supported JSON are subject to source CORS policies and browser capabilities.

Deploy **all contents of dist** as the root of an HTTPS static site. Preserve relative paths and the vendor and demo directories. Configure appropriate MIME types. Local HTTP preview does not exercise the full download flow because HLS segments require HTTPS.

The website is publicly published through GitHub Pages. Sites deployment settings, access controls and history are excluded.

On iPhone, use Safari's Share menu to add the site to the Home Screen. The site needs a network connection. Background recording and resuming after reopening are unsupported. Temporary device storage is not separately encrypted. Limits are 96 MiB per direct file, 32 MiB per segment and 2 GiB per task in device storage, with a shared 128 MiB memory allowance without OPFS.

Physical iPhone use, real sources, iOS sharing and real live streams still need validation. Only authorized, unencrypted media is supported.
