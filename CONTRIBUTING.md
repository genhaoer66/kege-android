# 贡献与本地验证

## 工作边界

- 只在 `D:\My class APP\kege-android` 工作区修改。`D:\My class` 与参考项目保持只读；不要读取其中的 `.env`、会话、日志、个人数据或 `AGENTS.md` / `CLAUDE.md`。
- 不提交真实账号、密码、验证码、Cookie、学校个人页面、设备截图、私钥或服务器配置。fixture 必须明确为虚构数据。
- 用户已长期授权：可在其本人已登录的浏览器中低频查看和调试项目范围内的真实教务只读数据，无需逐次确认常规操作。只保留脱敏证据，不代登录或重登，不触碰凭据/会话材料，不重放请求，不操作教务写入；详细边界见[权威计划 §4.1](docs/plan/04-Android移植计划书.md#41-边界与安全)。
- 探针和真实设备联调仍由用户本人操作。真实认证、学习通、MOOC 不在授权范围内；自动测试、CI 与 mock 不访问真实系统。继续禁止签到、答题、提交评教/选退课与其他教务变更。
- 不把功能范围扩展到权威移植计划之外；不编造学期日期、节次时间或未提供的页面字段。

## 开发流程

1. 阅读 `docs/plan/04-Android移植计划书.md`、`contract/API.md` 和相关模块说明。
2. 将协议/解析逻辑留在 `web/native/`；原生层仅提供受限请求和存储桥。前端不添加 `isApp` 分叉。
3. 使用共用虚构 fixture 覆盖 Python/Node 行为；明示未实现查询为 `UNSUPPORTED`，不以空数组假装成功。
4. 运行 `python scripts/check_offline.py`、`python scripts/check_source_untouched.py`、`python scripts/check_privacy.py`；原生变更另跑 `python scripts/check_native_bridge.py`。
5. 网络恢复测试必须先构建 `--variant mock`，只在 Android Emulator 运行 `python scripts/check_android_network_restore.py emulator-5558`。不得将测试 APK 安装到真实账号使用场景。
6. 每个阶段把命令、实际结果、失败/限制和待验收项追加至 `docs/PROGRESS.md` 末尾的「变更记录」（2026-12-01 前的完整历史在 `docs/archive/`）；区分本地 mock、用户报告、实体机证据与正式发布。

## 变更检查

保留项目 MIT `LICENSE` 与 `NOTICE`。新增依赖或复制代码时先核对许可证、来源和兼容性，并更新 NOTICE。不要把调试 keystore、CA 私钥、dist APK、build 输出或 `.handoff/` 检查点加入版本控制。
