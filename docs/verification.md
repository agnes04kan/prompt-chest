# 验证方式

## 自动检查

```powershell
node scripts/build.mjs --check
node --test tests/*.test.mjs
powershell.exe -NoProfile -File tests/server.integration.ps1 -RequireSupported
```

Node 检查覆盖变量替换、布尔检索、数据规范化、导入合并、显示转义、步骤顺序、独立构建、字体许可与发布清单。

Windows 集成检查只操作独立的临时示例副本，覆盖首次初始化、会话令牌、保存与历史备份、版本冲突、词库身份校验、完整 ZIP、分享包的数据隔离及重启持久化。不使用日常词库。

## 界面检查

- 宽屏、390px 窄屏、浅色与深色主题。
- 新建、编辑、保存、复制后实际粘贴。
- 展开变量、填写与替换，确认收藏原文保留占位符。
- Workflow 切换步骤，逐步复制与手动带入结果。
- 同类型记录的只读对比。
- Save、Backup、Clear 与 Exit 的各项操作。
- 完整解压后启动、保存、退出、重新打开。

## 打包检查

使用固定清单打包，核对 SHA-256。公开包不含个人词库、历史、运行状态和测试临时文件。安全软件扫描与设备策略兼容性单独验收；源码检查和功能测试不能代替安全软件结论。
