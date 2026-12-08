# GeoStudio 应用

在本目录运行 `npm ci` 和 `npm run dev`，打开 [本机 GeoStudio](http://127.0.0.1:3012/)。

在本机 `.env.local` 中配置 `NEXT_PUBLIC_MAPBOX_TOKEN`。需要 Blender 出图时配置 `BLENDER_PATH`。岩性贴图缺少时会自动下载，离线时使用图层纯色。

运行 `npm test`、`npm run lint`、`npx tsc --noEmit` 和 `npm run build` 可检查改动。数据来源、启动脚本和使用说明见 [GeoStudio README](../README.md)。
