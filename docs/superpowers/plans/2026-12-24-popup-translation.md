# 随手译 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** 在 Chrome 原生右键菜单翻译选区或图片，仅用弹窗显示译文。

**Architecture** 后台负责密钥、请求和目标文档路由。设置页管理授权，隔离世界的脚本负责识别目标、显示安全内容和复制。图片优先本地画布，跨域降级为经确认的可见裁剪。

**Tech Stack** Chrome MV3，原生 JS、CSS，Node 内置测试，Playwright 仅供开发验收。

**Spec** [首版设计](../specs/2026-12-24-translation-design.md)

## Global Constraints

- 直接调用 OpenAI Responses 格式，可改地址、密钥、模型和语言。默认 https://api.openai.com/v1/responses、gpt-6.3-astra、简体中文。
- 仅在右键命令后读取选区或图片。保持原文原图，提供复制、关闭及 Esc。
- 无运行时依赖，无历史，无密钥同步。只向选定端点发送内容，禁止隐式重试。

## Review Focus

- 改地址、取消授权或重定向时旧密钥不能跟随。
- 多输出、限流和不完整响应要显示正确结果或可理解的错误。
- 复杂表格和恶意 HTML 应按结构或普通文本展示。
- 跨域、重复图片、切换标签页时避免误传截图。
- 第二次翻译、关闭和导航不能让过期结果出现。

---

### Task 1: 设置与接口（约 5 分钟）

**Files** `extension/config.js`、`extension/api.js`、`tests/core.test.js`、`package.json`。
**Interfaces** `normalize(settings)` 返回 endpoint、model、language，`loadConfig(storage)` 合并匹配密钥，`saveConfig(storage,settings,apiKey,remember)`，`translate(config,payload,signal)` 返回字符串。

- [x] 先写 `assert.equal(config.language,'简体中文')`、密钥隔离、请求内容、响应多项、敏感错误、截断和 429 测试。
- [x] 运行 `node --test tests/core.test.js`，预期新接口缺失。
- [x] 实现可信存储、精确地址绑定、HTTPS 和本机校验、无重定向的 Responses 调用及错误映射。
- [x] `npm test` 全绿后 `git add extension tests package.json && git commit -m "feat: configure translation and call Responses"`。

### Task 2: 可读译文与弹窗（约 4 分钟）

**Files** `extension/format.js`、`extension/content.js`、`tests/format.test.js`。
**Interfaces** `parseBlocks(text)` 返回标题、段落、列表或表格块。页面接收 `open`、`confirm`、`result`、`failure` 消息，按 id 过滤，关闭时发 `dismiss`。

- [x] 先断言 `assert.equal(parseBlocks('# 说明')[0].type, 'heading')` 并覆盖列表、表格与原始 HTML。
- [x] `node --test tests/format.test.js` 预期解析器不存在。
- [x] 实现只用文本节点的渲染、定位、复制、关闭和图像画布读取。
- [x] `npm test` 全绿后 `git add extension tests && git commit -m "feat: show selectable translations in an isolated popup"`。

### Task 3: 右键流程和设置页（约 5 分钟）

**Files** `extension/manifest.json`、`extension/background.js`、`extension/capture.js`、`extension/settings.{html,css,js}`、`extension/icons/`、`tests/flow.test.js`。
**Interfaces** 后台 `handleMenu(info,tab)` 使用任务 1、2 的配置和消息。裁剪函数 `cropRect(rect,viewport,bitmap)` 返回整像素矩形。设置页读写任务 1 的存储。

- [x] 检查 `assert.equal(cropRect(outside,view,bitmap),null)`、缩放和遮挡边界，模拟页面跳转与旧响应。
- [x] `node --test tests/flow.test.js` 预期缺失模块。
- [x] 实现菜单和按需注入，确认裁剪图后才送出。工具栏支持显式保存、清除密钥和可选授权。
- [x] `npm test` 全绿后 `git add extension tests && git commit -m "feat: translate from Chrome context menus"`。

### Task 4: 浏览器验收和交付（约 5 分钟）

**Files** `tests/browser.mjs`、`package.json`、`package-lock.json`、`scripts/package.mjs`、`README.md`。
**Interfaces** `npm run test:browser` 在临时 Chromium 配置中触发任务 3 的菜单回调，模拟 Responses。运行 `npm run package` 生成 `dist/web_translation.zip`。

- [x] 编写浏览器端到端测试和 ZIP 文件清单断言，验证图文保留、表格、晚到结果、配置、裁剪确认及 XSS 防护。
- [x] 运行测试，预期缺少安装包。实现白名单打包和中文说明。
- [x] `npm test && npm run package && npm run test:browser && unzip -t dist/web_translation.zip` 全部成功，核对压缩包和源码。
- [x] `git add README.md scripts tests package*.json && git commit -m "test: verify the unpacked extension and ship an installable zip"`。
