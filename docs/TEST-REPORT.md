# 测试报告（2026-11-24）

## 范围

本报告记录当前工作树可重现的本地检查，不是正式发布验收、真实教务协议验收或安全认证。自动化网络测试仅使用本机 fixture 与 Android Emulator；没有请求真实学校接口或使用真实凭据。

## 环境

- Windows；Python 3.8.6；Node.js 24.18.0；Temurin JDK 17.0.21；Android SDK Platform 34 / Build Tools 34.0.0。
- Android Emulator `emulator-5558`，API 34。
- 离线预览 APK：`dist/kege-preview.apk`，SHA-256 `EF575BE5447700896DE9BBAF721CC84E656E01C8D4F2E9C4162F26FFE9BE5E5F`；网络 mock APK：`dist/kege-network.apk`，SHA-256 `3090EF47D0982AD5D1AF194719C638F8203A7EE81CC606711443272393F41C36`。两者都是调试签名测试包，不是发布文件。

## 结果

| 检查 | 结果 | 说明 |
|---|---|---|
| `node --check web/app.js`、`node --check web/native/api.js` | PASS | 最近 UI/API 清理改动后语法有效 |
| `python scripts/check_offline.py` | PASS | 3 份 golden；Python 19/19；Node 43/43 |
| `python scripts/check_source_untouched.py` | PASS | My class 与 hangyuantong 基线仍匹配 |
| `python scripts/check_native_bridge.py` | PASS | JDK 17 / Android API 34 隔离编译通过 |
| `git diff --check` | PASS（无输出） | 当时仓库还无提交；本报告未把此项当作对未跟踪文件的完整空白检查 |
| `python scripts/build_apk.py --clean` + `python scripts/check_android_preview.py emulator-5558` | PASS | 离线 APK 精确资源/零权限边界通过；API 34 模拟器飞行模式冷启动显示预期课表；测试前飞行模式已恢复 |
| `python scripts/build_network_apk.py --variant mock` | PASS | APK 签名/权限/资源隔离检查通过；仅 `INTERNET` 权限；学校 host 不在 mock dex 中 |
| `python scripts/check_android_network_restore.py emulator-5558` | PASS | 虚构登录、Cookie 重用、CAS 静默 SSO、加密凭据回退、离线缓存、退出清理通过；模拟器数据已清理 |
| 同一脚本中的手动验证码 UI 分支 | PASS | fixture 图片 + 虚构答案；未使用 OCR |
| `python scripts/check_privacy.py` | 当前树 PASS / 历史 WARN | 111 个文本类文件未发现邮箱、手机号、学号形态、私钥标记或常见 token 候选；排除 build/dist/会话/日志/私有样本；仓库无提交，无法扫描 Git 历史 |

构建器输出过非致命的 Java deprecated API 与 ZIP header 警告；最终 APK 签名验证、边界检查和模拟器测试均成功。

## T-04 说明

用户本人先前报告手动验证成功；既有阶段记录也保存了该用户报告。此次继续执行的 ADB 操作仅截取当前显示画面，看到 T-04 空白登录表单，未读取输入值或发起网络请求。因此本次画面不作为新的成功状态证明，也不推翻用户先前报告。临时截图已删除。

## 未覆盖 / 仍待验收

- T-02 离线预览实体机验收、T-10 完整功能评审、T-45 作息表图片核对、T-U1 脱敏教务样本。
- 真实课表同步/读取、生产 TLS/HTTP 风险处理、正式签名、多设备发布验收均未完成；禁止将 mock 结果等同于这些验收。
- 小组件/提醒与后台任务尚未实现，不能用本报告宣称通过。
- 仓库没有 Git commits；全历史 PII 扫描、供应链与独立安全审计未完成。

## 复现

```powershell
python scripts/check_offline.py
python scripts/check_source_untouched.py
python scripts/check_privacy.py
$env:JAVA_HOME = 'D:\AndroidDev\jdk-17'
$env:ANDROID_HOME = 'D:\AndroidDev\sdk'
$env:OPENSSL = 'C:\Program Files\Git\usr\bin\openssl.exe'
python scripts/build_network_apk.py --variant mock
python scripts/check_android_network_restore.py emulator-5558
```

## T-02 实体机状态补充

本轮尝试通过 ADB 安装离线预览 APK 时，Android 返回 `INSTALL_FAILED_ABORTED: User rejected permissions`。APK 未安装、未启动，也未进行实体机验收；没有重试。T-02 仍待用户端同意安装后另行测试。
