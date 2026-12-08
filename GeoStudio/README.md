# GeoStudio · 2026-11-30

这个目录是从 GeoTexture System 独立维护的 GeoStudio 工作副本。

完整工作快照由维护者从 GitHub Releases 单独提供，包括制图样本、Blender 和 QGIS 工程及研究资料。[GeoStudio Releases](https://github.com/wery-oo/Geo-texture-system/releases)

在 `GeoStudio/geo-texture-app/` 运行 `npm ci`，在本机环境配置 `NEXT_PUBLIC_MAPBOX_TOKEN` 和 `BLENDER_PATH`。`npm run dev` 和 `npm start` 都绑定 `127.0.0.1:3012`。macOS 或 Linux 可双击 `GeoStudio/启动 GeoStudio.command`，Windows 可双击 `GeoStudio/启动 GeoStudio.cmd`。打开 [本机 GeoStudio](http://127.0.0.1:3012/)。

岩性贴图保存在 `rock-material-study/maps/`（约 74 MiB）。`npm run dev`、`npm start` 和 `npm run build` 在贴图缺少时从 Release `rock-maps-2026-12-08` 下载。贴图齐全时直接使用本地文件。下载失败时应用仍会启动，缺贴图的岩层在网页预览、图例和 Blender 出图中使用图层纯色。`npm run build:pages` 需要完整贴图，下载失败会停止构建。

可在 `geo-texture-app/` 执行 `npm run fetch:rock-maps` 手动下载。`ROCK_MAPS_URL` 可指定镜像，`ROCK_MAPS_SHA256` 可指定镜像校验值，下载支持 `HTTPS_PROXY`、`HTTP_PROXY` 和 `NO_PROXY`。见 [岩性贴图来源及使用条件](rock-material-study/SOURCES.md)。

自动化检查在同一目录执行 `npm test`，覆盖 DEM 画笔、区界裁切和 SHP 导入。

泰山、九龙东和珠江口示例优先读取本机 `public/atlas-*` 缓存。新检出仓库时，高程从 Mapzen、矢量从 OpenFreeMap、卫星影像从 Esri 获取。泰山实景示例在影像不可用时显示随应用提供的 ASTER 高程。内置行政区划和岩性库配置（`rock-material-library.json`）随应用提供。

本机环境文件、依赖、运行日志与临时质检文件不在快照内。
