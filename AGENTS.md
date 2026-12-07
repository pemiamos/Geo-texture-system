# Geo-texture-system 项目规范（Codex）

@see ~/.codex/AGENTS.md 全局规范同样适用

## 项目特定规则

- public/textures/ 已加入 gitignore，不要尝试提交贴图文件
- 禁止直接向 main 提交
- 组件文件位于 geo-texture-app/src/components/

## 当前技术栈

- Next.js + Tailwind CSS
- 组件格式：.tsx + .module.css 配对

## 平行副本

`GeoStudio/` 是单独维护的工作副本，不替换根目录的 `geo-texture-app/`。两套应用各自修改。上面的仓库规则对整个仓库仍然有效，包括 GeoStudio 里的贴图和提交方式。

接手 GeoStudio 时读 [GeoStudio/AGENTS.md](GeoStudio/AGENTS.md) 和 [PROJECT_MEMORY.md](PROJECT_MEMORY.md)。本机入口在 `GeoStudio/geo-texture-app/` 执行 `npm run dev`，地址是 `http://127.0.0.1:3012/`。macOS、Linux 和 Windows 使用同一条命令。
