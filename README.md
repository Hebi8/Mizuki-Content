# Mizuki 博客内容仓库 (Mizuki-Content)

`Hebi8/Mizuki` 博客的内容真源仓库，采用**内容与主题代码分离**架构，并通过内置的 **`studio/` 本地 Web 写作台**完成日常创作、Mizuki 原语提示、图片转码上 R2、本地 Codex 多语言增量翻译、本地 Astro 预览验收与 Cloudflare Pages `dist` 直传发布。

> `studio/` 目录对主站 `scripts/sync-content.js`（仅白名单映射 `posts`、`spec`、`data`、`images`）完全透明，零构建侵入。

## 目录结构

```text
Mizuki-Content/
├── posts/              # 博客文章 (.md 中文源稿 + .en.md / .ja.md 多语言变体)
├── spec/               # 独立页面 (about.md / about.en.md / about.ja.md / friends.md)
├── data/               # 结构化数据 (diary.ts / projects.ts / friends.ts / post-taxonomy.mjs / image-previews.json)
├── images/             # 本地图片资源
├── studio/             # 本地按需启动的 Web 管理与发布台
└── .github/            # 多语言缓存状态与手动兜底触发器
```

## 快速启动 (从零在新机器上初始化)

```bash
# 1. 克隆内容仓库
git clone https://github.com/Hebi8/Mizuki-Content.git
cd Mizuki-Content

# 2. 一键初始化（自动安装 studio 依赖、生成 studio/.env、拉取同级 ../Mizuki 主站并挂载本地符号链接）
npm --prefix studio run setup

# 3. 按需填写 studio/.env（R2 图床密钥、Cloudflare Pages 参数；未开启 R2 时图片自动回退存入 images/posts/）
# 4. 启动本地 Web 写作台（默认 http://127.0.0.1:4322）
npm --prefix studio start
```

若需要从其他设备访问本地面板，可通过 SSH 端口转发访问（例如 `ssh -L 4322:127.0.0.1:4322 user@host`），或在受控内网环境中设置 `STUDIO_TOKEN` 后再在 `studio/.env` 中配置监听地址：

```ini
STUDIO_HOST=0.0.0.0
ASTRO_PREVIEW_HOST=0.0.0.0
```

## 四步写作与发布流

1. **本地写作 / Draft**：在 Web 面板新建或编辑文章（默认 `draft: true`），支持剪贴板 `Cmd+V` 贴图、拖入 iPhone `HEIC` 原图自动转 JPEG、行首敲 `/` 插入 `::x` / `::tg` / `::github` / `::site` / `:::grid` / `:::warning` 等 Mizuki 原语，裸链自动气泡提示转为卡片原语；也可切换到 **Diary** 页随时快发短动态。
2. **媒体同步 & 翻译**：后台自动将本地图片去重上传 Cloudflare R2、更新 `data/image-previews.json`，并按源稿哈希增量调用本地 Codex CLI 生成 `.en.md` 与 `.ja.md`（默认保留已有手调 SEO `description`）。
3. **本地博客预览 Check**：一键拉起本地 `Mizuki` (`astro dev`) 并在右侧分栏或独立标签页实时查看 `CN` / `EN` / `JP` 真实渲染（`astro dev` 下 `draft: true` 文章可直接预览）。
4. **正式发布**：确认无误后点击「正式发布」，自动将文章及多语言变体置为 `draft: false`、在本地快速完成 `astro build` + `pagefind`、通过 `wrangler pages deploy dist` 直传 Cloudflare Pages，并将 `Mizuki-Content` 提交推送至 GitHub 安静归档（不再触发远端重复 CI 构建）。

## 运行测试

```bash
npm --prefix studio test
```
