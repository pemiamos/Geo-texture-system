# GeoStudio · 2026-11-30

这个目录是从 GeoTexture System 独立维护的 GeoStudio 工作副本。

完整快照包含源码、岩性贴图、制图数据、Blender 和 QGIS 工程、渲染成品及研究资料。
[下载完整快照](https://github.com/wery-oo/Geo-texture-system/releases/tag/geostudio-2026-11-30)。

解压后在 `GeoStudio/geo-texture-app/` 运行 `npm ci`，在本机环境配置 `NEXT_PUBLIC_MAPBOX_TOKEN` 和 `BLENDER_PATH`。`npm run dev` 和 `npm start` 都绑定 `127.0.0.1:3012`。macOS 或 Linux 可双击 `GeoStudio/启动 GeoStudio.command`，Windows 可双击 `GeoStudio/启动 GeoStudio.cmd`。打开 [本机 GeoStudio](http://127.0.0.1:3012/)。

自动化检查在同一目录执行 `npm test`，覆盖 DEM 画笔、区界裁切和 SHP 导入。

本机环境文件、依赖、运行日志与临时质检文件不在快照内。
