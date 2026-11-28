# 架构说明

## 状态与分层

仓库把离线展示、网络自动化测试、用户手动 T-04 探针拆成不同 APK/包名，避免测试网络能力混入离线预览。

| 变体 | 入口与源文件 | 能力边界 |
|---|---|---|
| 离线预览 | `android/src/`、`android/AndroidManifest.xml`、`web/`、`scripts/build_apk.py` | 内置虚构快照；Manifest 不声明网络权限；原生 WebView 只从 APK assets 提供页面 |
| 网络 mock | `android/network_app/`、`android/network/`、`web/native/`、`proto/network_app_server.py` | 仅供模拟器连接本机 fixture 的协议/会话测试；`10.0.2.2` 是模拟器到宿主机的回环映射 |
| T-04 探针 | `android/t04_app/`、`web/native/t04_login.html`、`scripts/build_network_apk.py --variant t04` | 用户主动点击后才进行一次手动认证流程；没有课表 UI，不请求课表，不启用持久化 NativeStorage |

## 网络 mock 的调用链

```text
WebView UI (bundled assets)
  -> web/native/bootstrap.js
  -> runtime.js / api.js / session.js
  -> bridge.js (Promise + callback correlation)
  -> NativeBridge.java (host allowlist, async HTTP bytes, visible redirects)
  -> emulator-only loopback fixture
```

前端只有一份 `web/app.js`，通过注入的 `KegeApi` 处理统一接口。`NativeApi` 负责接口映射、会话恢复、快照与退出；`SessionClient` 负责 CAS/EAMS 流程、验证码挑战、请求限速与解析；Java 桥只搬运请求/响应字节，不解析学校页面。

原生壳将页面固定从 `https://appassets.androidplatform.net` 加载，拒绝外部 WebView 导航和非 assets 资源，关闭 WebView 自身网络加载、文件访问、内容访问与 DOM storage。上游网络只能经 NativeBridge，桥对允许主机进行校验、手动暴露重定向，并使用异步线程池；JS 决定是否接受允许范围内的认证跳转。

## 数据生命周期

1. 用户输入只进入登录表单和当前 JS 请求。测试包使用虚构数据；T-04 页面只在用户主动提交时开始请求。
2. 网络 mock 成功认证后可将凭据与 Cookie 保存在本机测试应用存储，以覆盖恢复路径；凭据和 Cookie 使用 Android Keystore 管理的 AES-GCM 密钥加密。T-04 不注入存储桥，Cookie 仅内存持有。
3. 课表快照写入 Android 应用私有文件以支持断网查看；当前快照本身是 JSON 明文文件，不承诺静态加密。退出流程清除 Cookie、凭据、快照和设置；存储清理失败会返回错误，不报告成功。
4. mock 自动化使用合成课表/验证码，完成后 `pm clear` 清理模拟器应用数据。

## 构建与验证

- `scripts/build_apk.py` 仅构建离线预览。
- `scripts/build_network_apk.py --variant mock` 创建独立网络测试 APK；测试 CA/密钥只在 ignored `build/`，且只供本地模拟器 fixture。
- `scripts/build_network_apk.py --variant t04` 创建独立用户手动探针；构建脚本仅接受精确 HTTPS 端点，Android 无明文例外。该命令不发网络请求，也不验证端点可达；真实联调目前暂停。
- `scripts/check_offline.py` 验证 golden、Python/Node 测试及静态前端；`scripts/check_native_bridge.py` 单独编译原生桥；`scripts/check_android_network_restore.py` 只接受 Android Emulator。

## 尚未实现

当前不是完整 M1–M9 产品。正式学期/作息表数据、离线预览真机验收、查询扩展、提醒/小组件、后台调度、正式签名、独立安全审计和两位用户的发布验收都不由上述原型覆盖。字段与未实现接口以 `contract/API.md` 和权威计划为准。
