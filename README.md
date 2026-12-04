<p align="center"><img src="docs/assets/cover.png" alt="词匣 Prompt Chest：收藏提示词，复用你的工作方法。" width="100%"></p>

<p align="center"><strong>一个保存在自己电脑上的提示词收藏工具。</strong><br>收藏单条表达，整理多步骤方法；填写变量后复制到你习惯的 AI 工具。</p>

<p align="center">Windows 便携 · 独立 HTML · 无需 API Key · MIT</p>


## 好用的提示词，值得留下来

一条满意的提示词，不必下次重新翻聊天记录。一套多步骤方法，也可以按场景、分类和标签放好。

词匣帮助你把它们变成可复用的个人收藏：保存原文，用变量带入本次内容，比较两版差异，再复制到 AI 工具中使用。

![收藏总览：分类、标签、卡片与高亮](docs/assets/01-overview.png)

## 看一次完整操作

搜索「会议」，打开提示词，填入本次会议记录，再复制。演示末尾展示实际粘贴得到的文本。

![20.7 秒：搜索、填写变量、复制与粘贴验证](docs/assets/demo.gif)

[查看静态变量图解](docs/assets/03-variables.png) · [查看完整快速开始](docs/quick-start.md)

获取程序：[Releases](https://github.com/agnes04kan/prompt-chest/releases) · [项目展示](preview.html)

## 三步开始

1. 获取 Windows 便携 ZIP，**完整解压**到可写文件夹。
2. 双击 **`启动词匣.cmd`**，浏览器会自动打开。保持命令窗口打开，通过页面底部 Exit 退出。
3. 点击「打开示例」，展开「填写变量」，放入会议记录并复制。

运行需要 Windows PowerShell 5.1、现代浏览器，以及允许运行本地脚本的环境。启动器遵循系统现有执行策略。无需 Node.js、Python、数据库或模型 API Key。

退出便携服务请使用页面底部 **Exit ↗**。只关闭标签页不会结束服务。

也可以直接打开 `app.html`：修改先暂存当前浏览器，需通过 **Save → 下载 HTML** 留下文件备份。文件自动保存、完整 ZIP 和分享包依赖便携服务。

## 能做什么

| 能力 | 使用方式 |
|---|---|
| **Entry · 收藏单条提示词** | 保存正文、备注、分类和标签，编辑、克隆和复制常用表达。 |
| **Workflow · 整理完整方法** | 拆成多个步骤，调整顺序，逐步填写和复制。 |
| **变量 · 换内容，保留原文** | 写入 `{{变量名}}`，使用时填写；复制结果替换变量，收藏原文不变。 |
| **搜索 · 快速找到收藏** | 检索标题、正文和标签；支持 AND、OR、NOT、括号及短语。 |
| **只读对比 · 看清两版差异** | 选择两条同类型记录，对照正文和元数据；Workflow 可逐步比较。 |
| **数据 · 自己保存和迁移** | 文件自动保存、历史备份、JSON 导入导出与合并、HTML 和 ZIP 快照。 |

Workflow 是手动使用的多步骤提示词集合。词匣不会调用模型，也不会自动传递上一步结果。

<details><summary><strong>查看变量、步骤与内容对比图解</strong></summary>

### 变量填写

![填写变量，复制时替换，收藏保留原文](docs/assets/03-variables.png)

### 多步骤方法

![Workflow 的步骤切换与手动使用边界](docs/assets/04-workflow.png)

### 两版对比

![早版在左，新版在右的只读对比](docs/assets/05-compare.png)

</details>

## 数据保存在自己手里

便携版首次启动从 `data/examples.json` 创建这份副本的个人词库，写入 `data/prompts.json`，每次写入前保存历史到 `backups/`。已有个人词库不会被示例覆盖。

| 入口 | 用途 |
|---|---|
| **Save ↗** | 下载当前 HTML，或含个人词库及历史的完整 ZIP，供自用备份与迁移。 |
| **Backup ↗** | 导出 JSON、确认后替换导入、合并 DATA。 |
| **Clear ↗** | 清理使用痕迹、导出空白模版，或通过「分享给其他人」下载仅含程序与示例的包。 |
| **Exit ↗** | 结束便携版本地服务。 |

完整 ZIP 包含真实收藏与目录中的普通文件；给他人分发工具，请使用 Clear 中的分享功能。

[数据范围与恢复步骤](docs/data-and-backup.md) · [数据迁移](docs/migration.md) · [数据操作图解](docs/assets/06-backup.png)

## 常见问题

<details><summary><strong>双击没有反应、保存与迁移问题</strong></summary>

**双击没有反应？** 先完整解压，确认目录可写。若被策略或安全软件阻止，请保留拦截并直接打开 `app.html` 使用独立模式；组织管理设备遵循本机策略。启动错误见 `.runtime/startup-error.txt`。

**需要联网吗？** 程序运行不加载外部脚本或在线字体，不配置模型 API。下载程序、更新或把文本粘贴到在线 AI 工具，分别取决于这些操作使用的服务。

**为什么直接打开 HTML 后，原文件没有变化？** 修改暂存在当前浏览器；使用 Save 再下载 HTML 才得到新的文件快照。

**如何换电脑或文件夹？** 先导出 JSON 并下载完整 ZIP，Exit 后在另一处完整解压，通过 Backup 导入 JSON。详见 [迁移指南](docs/migration.md)。

**可以把 localhost 地址发给别人吗？** localhost 指访问者自己的电脑。请发送仓库或干净分享包，让对方在自己的电脑启动。

**快捷键？** `/` 聚焦搜索，`N` 新建当前类型，`Ctrl+S` 在编辑页保存、其他情况下下载 HTML，`Esc` 关闭弹窗。更多说明见 [快速开始](docs/quick-start.md)。

</details>

## 开发与发布

维护源码位于 `src/`，构建后仍分发单文件 `app.html`。开发使用 Node.js 22 或更新的受支持版本，无需安装 npm 包。

```powershell
node scripts/build.mjs
node --test tests/*.test.mjs
powershell.exe -NoProfile -File tests/server.integration.ps1 -RequireSupported
powershell.exe -NoProfile -File scripts/package.ps1
```

打包读取 `release-files.json`，生成带版本号的 ZIP 与 SHA-256 文件。分享包使用同一清单并替换内嵌词库；个人词库、备份与运行状态不在发布清单中。

[更新记录](CHANGELOG.md) · [架构说明](docs/architecture.md) · [参与维护](CONTRIBUTING.md) · [验证记录](docs/verification.md) · [设计源文件](docs/design/README.md) · [MIT 许可证](LICENSE) · [字体来源](FONT-NOTICES.md)
