# 发布前复核（T-91 / T-92）

截至 2026-11-27：**未达到正式发布条件**。以下是本机复核结果，不是独立安全或法律审计。

## 隐私复核

| 检查项 | 当前结果 |
|---|---|
| 当前树模式 | `python scripts/check_privacy.py` 通过；其中包括已跟踪的 `web/data/`，不扫描凭据、私有样本及本机产物。 |
| 本地 Git 历史模式 | `python scripts/check_git_privacy.py` 扫描本地引用可达的文本 blob、树项名称和提交/标签说明；不回显命中内容，也不抓取远端对象。65 个提交的基线中，仍有 45 个提交说明的邮箱候选，均位于共同作者尾注。独立复核限于分类，不证明这些身份信息可公开。 |
| 历史测试候选 | 4 个历史文本版本中的 6 处匹配均定位在 `tests/test_real_probe.py` 的模拟失败/不回显测试。值由测试本身声明和注入，用于断言不会泄露，不来自学校响应或真实凭据；未输出值，也未加入扫描忽略规则。 |
| 历史二进制 | 自动扫描跳过的 2 个 blob，与当前站点的 PNG/ICO 图标逐字节相同。另行解码、查看图像并检查了可见元数据字段，两者均是应用图标，未见人员信息或文字元数据。自动扫描仍将其列为未覆盖。 |
| Git 身份头 | `python scripts/check_git_privacy.py --include-identities` 将作者、提交者与标签签注者头部纳入模式检查，只报告分类/计数。65 个提交的基线有 130 个邮箱候选头部（计数不是独立身份数）。保持非零，不输出值、不重写历史。 |
| 覆盖缺口 | reflog、其他克隆、任意姓名、未匹配格式的秘密均未验收。IPv4、学号与身份头仅做模式检查，不能视为零风险。T-91 未完成；不收集或要求用户把姓名/账号贴到聊天，仓库继续保持私有。 |
| 数据流 | 见 [PRIVACY.md](../PRIVACY.md)；EAMS 的 HTTP 风险未解决，真实 Android 同步未验收。 |
| 免责声明 | 非学校官方项目，只用于本人账号和授权范围内的只读查询。 |

## Android 权限清单

| 变体 | 声明权限 |
|---|---|
| 离线课表预览 | 无 |
| 独立提醒测试 | `POST_NOTIFICATIONS`、`SCHEDULE_EXACT_ALARM` |
| 网络 mock | `INTERNET`、`POST_NOTIFICATIONS`、`SCHEDULE_EXACT_ALARM` |
| T-04 与网络探针 | 各仅 `INTERNET` |
| 独立离线更新测试 | `REQUEST_INSTALL_PACKAGES`；不包含网络权限 |

6 份源 Manifest 均关闭 Android 备份，只有各自启动 Activity 导出；日历和更新 Provider 均不导出，按流程临时授予只读 URI 访问。没有开机广播、存储、位置或联系人权限。源 Manifest 回归加入离线测试；不把它当作正式 APK 或网络安全配置审计。更新测试包的临时安装权限已由用户关闭，并通过 USB 只读检查确认。

## 依赖许可初步盘点

- 项目和参考来源见 [LICENSE](../LICENSE)、[NOTICE](../NOTICE)。My class 的部分组件按 MIT 使用；hangyuantong 仅作构建参考，无源码复制。
- Android 离线预览以本仓库 Web 资源和 Android 平台 API 构建；JDK/SDK 是构建工具，不作为 App 依赖打进 APK。正式 APK 的第三方清单仍须按实际产物核对。
- 桌面桥直接依赖声明见 `bridge/requirements.txt`。已查看本机分发元数据：Requests（Apache-2.0）、Beautiful Soup（MIT）、PyCryptodome（BSD、公共领域与 Apache 混合）、qrcode（BSD）。本机版本不全满足声明范围；这不是锁定版本、传递依赖、许可证正文或再分发义务的验收。交付桥时须按实际版本生成并复核完整清单。

## 文档验收

已核对 [README](../README.md)、[架构](ARCHITECTURE.md)、[安全说明](../SECURITY.md)、[贡献规则](../CONTRIBUTING.md) 和 [发行说明](../RELEASE-NOTES.md) 的入口与发布边界。在工具链已安装的本机从 `f78ba38` 创建干净检出，无缓存、调试密钥或旧产物：从克隆开始约 4.9 秒生成离线预览并通过签名与权限/资源校验；约 10.1 秒完成额外的联网 mock 构建及资产核对。未安装、未启动模拟器或访问教务。README 已把最短构建路径与回归/维护者检查分开。此结果不是从零安装工具链的耗时，T-92 仍需由未参与开发的人按 README 在 30 分钟内构建 APK。正式签名由用户自己保管；不索取私钥。
