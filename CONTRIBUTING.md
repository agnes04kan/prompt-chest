# 参与维护

欢迎报告问题、改进引导或提交小范围修改。请先描述复现问题和希望看到的行为，避免提交真实词库、运行状态或个人截图。

## 本地修改

使用 Node.js 22 或更新的受支持版本进行开发；运行便携版不需要 Node.js。

```powershell
node scripts/build.mjs
node --test tests/*.test.mjs
powershell.exe -NoProfile -File tests/server.integration.ps1
powershell.exe -NoProfile -File scripts/package.ps1
```

`src/app.template.html`、`src/styles.css`、`src/compare.css` 和 `src/app.js` 是维护入口；`app.html` 是生成结果。修改源码后重新构建，再提交源码与产物。只改示例也要重新构建。

无需安装 npm 包。浏览器界面检查应覆盖浅色/深色、窄屏、编辑保存、变量填写和多步骤切换。测试只能使用临时副本，不能指向日常词库。

离线标题字体子集已包含在仓库中，普通构建无需 Python 或原始字体文件。只有修改固定标题字形集或重新制作字体子集时，才使用 `scripts/build-title-font.py`，提供官方原始字体和原始许可；字体生成需要维护用 fontTools 与 Brotli。字体许可独立于项目 MIT，见 [字体说明](FONT-NOTICES.md)。

## 提交前

- 一次修改围绕一个明确问题，并说明验证方式。
- 数据格式修改须说明兼容、迁移与回退方案。
- 视觉修改更新对应截图和设计源文件。
- `Clear`、`Save`、`Backup`、分享和 `Exit` 的入口及职责应与使用指南保持一致。
- 打包输入由 `release-files.json` 决定；不要通过「打包整个工作区」发布。
- 工作流只检查和上传构建产物，不会自动创建 Release 或发布。
