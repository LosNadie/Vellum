# Vellum - 轻量视频观看记录器

一个**极其轻量、零依赖、纯本地存储**的 Chrome Manifest V3 扩展：自动记录你在全网看过的每一个 HTML5 视频（包括 X / Twitter、YouTube、B 站及任意网页视频），基于 IndexedDB + `unlimitedStorage` 权限，支持**无限保存**。


- **全网一切视频皆可记录**：无站点白名单、无静音/循环/尺寸过滤；同时监听 `play` + `playing` 与轻量节流扫描，默认 **1 秒**即可记录（支持设为 **0–60 秒**），重载插件自动注入已打开的标签页。
- **无限本地保存 & 100% 隐私**：IndexedDB（`video_recorder_db`）+ `unlimitedStorage`，零云端上传，支持导出 JSON / CSV 和批量去重导入 JSON。
