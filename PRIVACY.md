# Privacy Policy / 隐私政策 — Vellum

**Last updated / 最后更新：2026-12-28**

---

## 中文说明

**Vellum - 轻量视频观看记录器** 是一款完全在本地运行的浏览器扩展。我们重视你的隐私，绝不收集、上传、出售或共享任何用户数据。

### 1. 数据收集与存储
- **100% 本地存储**：所有视频观看记录（网页标题、规范化网址、域名、官方图标地址、观看时长、播放进度、观看次数、时间戳）及用户设置（开关状态、最短记录时长、站点黑名单、外观主题）仅保存在你本机浏览器的 **IndexedDB**（`video_recorder_db`）与 **`chrome.storage.local`** 中。
- **零联网上传**：本扩展不包含任何后端服务器、统计分析、广告或追踪代码，不会向任何外部服务器发送你的浏览或观看记录。

### 2. 权限使用说明
- **`storage` / `unlimitedStorage`**：保存用户偏好设置，并允许在本地 IndexedDB 中无上限保存视频观看记录。
- **`tabs`**：用于获取当前标签页域名（支持弹窗一键屏蔽站点），以及在 iframe 嵌套播放场景下关联主页面网址与官方站点图标。
- **`favicon`**：通过浏览器内置的本地 `/_favicon/` 接口显示已记录网站的官方图标。
- **`scripting` & `host_permissions` (`http://*/*`, `https://*/*`)**：仅在扩展安装或更新时，将采集脚本自动注入到已打开的网页标签页中，无需用户手动刷新即可开始记录；不用于读取敏感表单、密码或任何非视频内容。
- **`content_scripts` (`http://*/*`, `https://*/*`, `file://*/*`)**：仅监听网页 `<video>` 元素的播放生命周期事件（如播放、暂停、结束）并读取当前视频标题与链接。

### 3. 数据导出与删除
- 你可以随时在管理页点击 **「导出 JSON / CSV」** 备份数据。
- 你可以随时删除单条记录或点击 **「清空全部」** 永久清除所有本地记录。
- 卸载本扩展时，浏览器会自动删除保存在本地的所有扩展数据。

### 4. 联系方式
如有隐私或安全疑问，请通过 GitHub 仓库提交 Issue：
https://github.com/LosNadie/Vellum/issues

---

## English

**Vellum - Lightweight Video Watch History Recorder** is a strictly local browser extension. We respect your privacy and do **not** collect, transmit, sell, or share any user data.

### 1. Data Collection & Storage
- **100% Local Only**: All watched video records (page/video title, normalized URL, domain, official favicon URL, watch duration, playback position, watch count, and timestamps) and preferences (enabled toggle, minimum watch seconds, ignored domains, theme) are stored exclusively on your device in **IndexedDB** (`video_recorder_db`) and **`chrome.storage.local`**.
- **Zero External Transmission**: Vellum contains no remote servers, analytics, telemetry, ads, or tracking scripts. Nothing leaves your browser.

### 2. Permissions Explanation
- **`storage` / `unlimitedStorage`**: Stores extension settings and allows unlimited local video history storage in IndexedDB.
- **`tabs`**: Reads the active tab's domain for one-click site ignoring, and resolves the parent page URL and official tab favicon for embedded iframe videos.
- **`favicon`**: Displays official site icons via the browser's built-in local `/_favicon/` API.
- **`scripting` & `host_permissions` (`http://*/*`, `https://*/*`)**: Used solely on extension install/update to inject the video listener script into already-open tabs so users do not need to reload pages manually. It never reads passwords, forms, or unrelated page content.
- **`content_scripts` (`http://*/*`, `https://*/*`, `file://*/*`)**: Listens only to HTML5 `<video>` playback lifecycle events (`play`, `playing`, `pause`, `ended`, `emptied`) and extracts the video title and permalink.

### 3. Data Export & Deletion
- You can export your records at any time as **JSON** or **CSV**.
- You can delete individual entries or click **Clear All** to permanently erase all local records.
- Uninstalling the extension removes all extension data stored by the browser.

### 4. Contact
For privacy or security questions, please open an issue on GitHub:
https://github.com/LosNadie/Vellum/issues
