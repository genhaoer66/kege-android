# 课格 Android

## 当前状态

本仓库是独立原型，**尚不是可供日常使用或正式分发的课表 App**。当前有四种互相隔离的构建：

| 产物 | 用途 | 网络/账号边界 |
|---|---|---|
| `dist/kege-preview.apk` | 虚构课表与考试安排离线预览 | 无 `INTERNET` 权限；不含登录入口，不连接网络 |
| `dist/kege-reminder-demo.apk` | T-50 课前提醒真机测试 | 无 `INTERNET` 权限；仅使用固定虚构课表，不含登录入口 |
| `dist/kege-network.apk` | 登录、会话恢复和清除流程的本机 mock 自动化 | 仅用于 Android 模拟器；只连 `10.0.2.2` 上的本机 fixture；禁止输入真实账号 |
| `dist/kege-usb-fixture.apk` | USB 实体机同步测试 | [联调步骤](docs/USB-FIXTURE.md)；独立包、仅连接本机 TLS 测试服务、不接收真实账号 |
| `dist/kege-t04-test.apk` | T-04 手动认证/教务会话探针 | 真实联调暂停，不使用旧 HTTP 版；不读课表、不保存账号/密码，不是日常使用包 |

T-04 曾由用户本人报告通过，不等于真实课表读取验收。T-44 日历导出已由用户完成实体机导入；T-50 已验证实体机设置入口和样例课前通知，不做开机自动排程。T-60 考试安排离线预览已在实体机验证：在底部导航点「考试」，可切换样例学期与期末／重修批次。真实课表、考试同步、成绩接入、正式签名和发布验收仍未完成。

## 构建与测试

### 从干净检出构建离线预览

取得私有仓库的访问权限后，从检出目录根部打开 PowerShell。准备 Python 3、JDK 17、Android SDK Platform 34 和 Build Tools 34.0.0。下面的目录是示例，请使用本机的 JDK/SDK 实际路径。仅构建离线预览不需要 Node.js、学校账号、已有 APK 或开发者的签名密钥。

```powershell
$env:JAVA_HOME = 'D:\AndroidDev\jdk-17'
$env:ANDROID_HOME = 'D:\AndroidDev\sdk'
python scripts/build_apk.py --clean
```

成功时应出现 `PASS offline APK boundary`，产物为 `dist/kege-preview.apk`。首次构建会创建仅供本机测试的调试密钥；`--clean` 不会删除它。不同检出目录可能生成不同调试密钥，不要用另一份调试包覆盖已安装且签名不同的包。需要独立的提醒测试包时，再运行 `python scripts/build_apk.py --reminder-demo`。

### 回归检查

完整离线测试另外需要 Node.js 和 `bridge/requirements.txt` 中的 Python 依赖；仅构建 APK 不必安装这些依赖。

```powershell
python scripts/check_offline.py
python scripts/check_privacy.py
```

维护者可用 `python scripts/check_source_untouched.py` 复核已经配置的源/参考项目路径与基线；独立检出不需要准备这两个项目。可选的 `python scripts/check_git_privacy.py` 另查本地 Git 历史，发现候选或覆盖不完整时会返回非零。

网络联调 APK 仅为 mock：

```powershell
$env:JAVA_HOME = 'D:\AndroidDev\jdk-17'
$env:ANDROID_HOME = 'D:\AndroidDev\sdk'
$env:OPENSSL = 'C:\Program Files\Git\usr\bin\openssl.exe'
python scripts/build_network_apk.py --variant mock
python scripts/check_android_network_restore.py emulator-5558
```

不要在实体机运行 mock 自动化。测试脚本会拒绝非模拟器设备，使用虚构账号/验证码与回环服务，并在结束时清除模拟器应用数据。它不证明真实学校接口可用。

## 安装与使用

- 预览 APK 只显示内置的虚构课程，不需要登录。构建后可用 `adb -d install -r dist/kege-preview.apk` 安装到 Android 10+ 设备；它没有网络权限，看到“虚构课表/离线样例”是预期行为。
- 提醒测试 APK 独立安装为“课格 · 提醒测试”。打开“设置 → 课前提醒”，默认关闭、提前 15 分钟（可设 1–120 分钟）。需要通知和精确闹钟权限时由本人授权，启用后点保存，以设置页显示的下一次提醒时间为准。提醒演示固定使用打包的样例日期及南校区作息，不使用 Web 预览中临时改动的校区或日期。手机重启后请打开一次应用以重新安排提醒。普通预览不提供提醒。
- 网络 mock APK 只安装到模拟器，并应通过下方自动化脚本启动本机服务；禁止输入真实账号。
- T-04 是一次性手动探针，不是日常 App。用户本人若需复测，先阅读 [T-04 操作说明](docs/T04-真机联调操作.md)；本仓库不会代填或代提交账号。 要验证认证后的课表读取，请由用户本人按 [T-47 真实课表复测](docs/T47-真实课表复测.md) 操作，两项验收分开。
- 安装调试 APK 时，Android 可能要求为当前文件来源开启“允许安装未知应用”；安装后可关闭该授权。APK 使用本机调试签名，不代表正式发行签名。

## 常见问题

- **提示找不到 JDK/SDK**：先按“构建”设置 `JAVA_HOME` 与 `ANDROID_HOME`，并确认已安装 Platform 34 和 Build Tools 34.0.0。
- **预览里课程是样例**：这是离线演示设计，不是当前学期数据；不要据此推断校历或课程安排。
- **ADB 显示 unauthorized/offline**：解锁设备并在设备端确认调试授权；网络恢复检查只接受 `emulator-<编号>`，不要把实体机 serial 传给它。
- **模拟器网络 mock 超时**：确认 Android Emulator 已启动，且 mock 服务端口由测试脚本绑定宿主机回环；不要改成真实学校地址或使用真实账号。
- **T-04 显示认证失败或限流**：只记录不含账号、密码、验证码的错误现象；不要反复重试。此探针不等于课表读取成功。

## 架构与安全

- 架构：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 安全说明：[SECURITY.md](SECURITY.md) · [发布前复核](docs/RELEASE-AUDIT.md)
- 隐私与流量说明：[PRIVACY.md](PRIVACY.md)
- 接口契约：[contract/API.md](contract/API.md)
- 测试报告：[docs/TEST-REPORT.md](docs/TEST-REPORT.md)
- 进度与未完成验收：[docs/PROGRESS.md](docs/PROGRESS.md)
- 权威范围/验收计划：[docs/plan/04-Android移植计划书.md](docs/plan/04-Android移植计划书.md)
- 贡献规则：[CONTRIBUTING.md](CONTRIBUTING.md)
- 版本状态：[RELEASE-NOTES.md](RELEASE-NOTES.md)
- 私有 GitHub 的构建、签名与分发：[docs/GITHUB-RELEASE.md](docs/GITHUB-RELEASE.md)

## 不可越过的边界

- `D:\My class` 与参考项目只读；真实账号、验证码、Cookie 和学校页面不得进入仓库。
- 用户已授权 agent 在本人已登录的浏览器中进行项目范围内的真实教务只读调试；不代登录，不处理凭据/验证码，不做写操作。真实探针和真机认证仍由用户本人执行，自动测试不连接学校。详见[贡献规则](CONTRIBUTING.md)。
- 正式签名密钥由用户自己生成并保管。测试 APK 的签名和测试证书不能用于生产。
- 当前 EAMS 流程涉及 HTTP；安全限制与风险见 [SECURITY.md](SECURITY.md)。不得把现有网络原型视作已完成安全评审的发布软件。
### T-80 本地桥（G1）使用说明

本地桥提供同一份 Web 课表界面，服务与数据仅在运行它的电脑及可信局域网内。它不会默认连接学校；只有显式设置下列环境变量、启动服务并由用户在页面提交登录后，才按只读流程访问认证/课表：

```powershell
$env:KEGE_BRIDGE_AUTH_BASE = '<计划书确认的认证 base URL>'
$env:KEGE_BRIDGE_EAMS_BASE = '<计划书确认的教务 base URL>'
python -m pip install -r bridge/requirements.txt
python -m bridge.main
```

终端打印的地址和二维码含一次性随机口令：仅在可信的同一 Wi-Fi/局域网扫码，不截图、不转发；停止进程后口令立即失效。二维码使用 URL fragment，服务端不会收到地址片段。不要在公共 Wi-Fi 或不可信网络使用：桥是本机 HTTP，口令与登录表单没有 TLS 保护，能监控该局域网流量的人可能截获它们。Android/浏览器需允许访问电脑的局域网地址；如防火墙阻止，应由用户手动确认规则，不要把服务暴露到公网。

未授权的 API 请求一律拒绝。Windows 可在登录时勾选“记住账号密码”，凭据用当前 Windows 用户 DPAPI 加密，Cookie 只保存在进程内；其他系统不保存凭据，关闭服务后需重新登录。设置和课程快照保存在本机用户数据目录；退出登录会清除凭据、Cookie、快照与设置。日志不记录客户端 IP、请求参数、账号、口令、验证码、Cookie 或学校页面。

本地桥仍未经过真实设备验收；T-80 当前只做代码与 mock/API 验证。通过本地桥的真实教务请求应由用户在确认边界后自行操作，不属于 Codex 自动化测试。
