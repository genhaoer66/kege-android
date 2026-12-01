# 课格进度与验收（归档）

> **归档记录（2026-11-24 至 2026-12-01）。** 这是按时间追加的完整历史，各条结论按其记录日期理解，其中不少已被后续进展取代（例如“T-47 暂停”“离线回归 76/64 项”）。当前状态见 [../PROGRESS.md](../PROGRESS.md)。

## 当前状态（2026-11-25）

- T-04 实体认证/EAMS 会话曾由用户本人报告通过；这不构成真实课表读取验收。项目不使用聊天中出现的真实凭据、不读取私密凭据文件；真实教务浏览器调试边界见权威计划 §4.1。
- T-47：据用户 2026-11-28 第三次真机复测回报，认证与回调链已通过（第 7 跳放行），随后因达到原上限退出 5。单轮请求硬上限已从 8 提高到 16；只读边界不变，真实课表仍未验收。
- T-44 日历导出已在实体 Android 14 上通过分享面板和 vivo 日历导入预览验证；用户确认实际保存后可在日历找到样例课程，T-44 已验收。T-50 课前提醒已通过实体机设置及临时虚构课表的定时通知验证，按用户决定取消开机自动排程；T-52 桌面小组件按用户决定暂跳过。考试安排（T-60）已通过 Python/JavaScript 离线对照，已确认官方浏览器的学期及批次查询结构，等待应用接入；考试提醒仍未开工。其他教务样本、F1 协议草案确认、T-80 手机扫码和 T-93 验收仍待处理。按用户要求不做断网冷启动。
- 最新离线回归：`python scripts/check_offline.py` Python 76/76、Node 64/64 通过；Golden/作息检查通过，缺少真实脱敏样本时按设计跳过。`python scripts/check_source_untouched.py` 通过，两个只读基线均匹配。
- T-80/G1 Python 局域网本地桥代码与本机 mock 已完成；并非真实系统或手机浏览器验收。手机浏览器验收仍待用户；局域网 HTTP 无 TLS 风险不可忽略。
- 当前不是可正式发布软件；T-91/92 最终审计与文档验收、T-93 用户自管签名与真机验收未完成。mock 与用户报告不等于真实课表同步验收。

以下为按时间追加的历史阶段记录；各阶段的未完成状态按其记录日期理解，后续更新以本文末尾的新记录为准。

## 阶段日志：离线契约、解析对照与边界核验

- 推进方式：已有授权范围内不等待阶段批准；模拟结果和真机结果分别记录。真实校方行为不猜、不代测。
- `contract/API.md` 记录已实现的离线课表接口、字段和预留接口；T-10 本批次已完成 15 条路径逐条评审，预留查询仍须脱敏页面样本后实现。
- `web/native/parse_timetable.js` 是纯文本解析器，未接入 APK。`preview.js` 与 `empty.js` 两份虚构样例与 Python 金标准逐字段一致；覆盖周次和节次偏移、单双周、缺少常规课程的空课表、多教师和合并。不是正式课表同步验收。
- 增加请求桩回归：重复表单 ID 与验证码标记、课表页内部记录 ID、整学期 `startWeek` 空串、不发送 `project.id`、限流响应拒绝。独立协议模拟服务和 Android HTTPS/HTTP 联调没有跑通，T-11、T-12、T-03 不标完成。
- `python scripts/check_offline.py`：`Golden matches Python parser: empty.json`、`Golden matches Python parser: preview.json`；Python `Ran 6 tests` / `OK`；Node `tests 9`、`pass 9`、`fail 0`。`node --check web/app.js` 退出码 0。
- `python scripts/check_source_untouched.py`：`Baseline matches: My class 1e6f890`、`Baseline matches: hangyuantong 2c3b7b1`。核对 HEAD 与可见工作区状态；不读取计划目录或 Git 忽略文件的内容。
- `python scripts/build_apk.py --clean`：`Verifies`，v3 为 `true`。重新检查 `dist/kege-preview.apk`：包名 `com.kege.snut`、最低 API 29、目标 API 34、无声明权限。此次重建只验签名与元信息，没有重新验收设备交互。
- 下一独立工作项：完成本地模拟服务和独立联调包，运行 Android HTTPS/HTTP 与 Cookie 回归。已有离线 APK 不承载真实登录；T-04 只记录真实设备可验证的结果。

## 2026-11-24：T-03 本地网络协议模拟

- 新增 `proto/loopback.py`、`proto/check_loopback.py`，主机回环测试 5 项通过。命令和输出见 [原型验证记录](PROTO-RESULT.md)。
- 重跑 `python scripts/check_offline.py`：Python `Ran 6 tests` / `OK`，Node `pass 9` / `fail 0`。`python scripts/check_source_untouched.py` 两个基线均匹配。
- 状态：主机模拟已完成，Android 仍待独立联调包，不以 Python 验证代替设备验证。尚未进行校方联调，也未替换离线包。

## 2026-11-24：Android 离线冷启动自动验收

- `adb -s emulator-5558 install -r dist/kege-preview.apk`：`Performing Streamed Install`、`Success`。安装包无声明权限。
- `python scripts/check_android_preview.py emulator-5558`：`PASS API 34 airplane-mode cold launch: preview labels and two sample courses`。脚本验证飞行模式已开启、强制停止后启动、样例标记与两门课程按钮；退出后恢复原飞行模式。
- 一次初始 UI 导出退出码为 137；手工观察到首个界面树未包含 WebView 文本。脚本改为在限定时间内重试并清除旧导出；最终检查通过。
- 回归：`python scripts/check_offline.py` 的 Python `Ran 6 tests` / `OK`、Node `pass 9` / `fail 0`；两份只读仓库基线匹配。
- 这次完成的是 T-02 离线预览补测，不是 T-03 的 Android TLS / Cookie 验收。独立联调 APK 尚未生成，USB 真机及真实校方联调仍未验收。

## 2026-11-24：T-10 客户端契约草案补齐

- `contract/API.md` 定义 15 个客户端路径的请求、响应、稳定错误码、验证码生命周期和缓存降级规则。仅离线课表端点已经实现；其余是应用层提案，不是校方接口或字段。教务查询目前仅约定通用纯文本展示结构。
- 回读检查：`Contract read-back: 15 routes, captcha limit and upstream failure documented`。本阶段是契约文档核对，不代表任何新增端点通过，T-10 最终评审未记录。
- 核实上一轮的 `tests/mock_timetable.py` 不存在；转入合成课表 HTTP 验证。先做课表，不把主机 TLS 或四表单请求桩算作完整的 T-11 登录模拟。

## 2026-11-24：T-11 合成课表 HTTP 回归

- `tests/mock_school/timetable.py` 仅绑定 `127.0.0.1` 随机端口。Python 基准和 Node 测试客户端各自读取虚构记录号、提交整学期查询，再对照同一份金标准；未加入 APK。
- 检查漏传 `startWeek`、误填 `startWeek=1`、误传 `project.id`、记录号错误和限流。错误不会被 Python 课表客户端作为有效响应接受。Node 的此次验证覆盖查询成功与解析，不代表 JS 会话客户端已实现。
- `python scripts/check_offline.py`：`Ran 10 tests` / `OK`（其中一个用例启动 Node HTTP 测试，`pass 1` / `fail 0`）；其余 Node 回归 `pass 9` / `fail 0`；两份 goldens 都匹配。`python scripts/check_source_untouched.py`：两份只读项目基线均匹配。
- T-11 的课表段已验证；认证、验证码续交和跨协议整轮流程尚未完整验收。ADB 当前只看到两个模拟器，没有 USB 真机。下一步补金标准的已知边界与复验离线包。

## 2026-11-24：T-12 补齐合成边界与认证传输回归

- `contract/fixtures/gap.js` / `contract/golden/gap.json` 新增中间无常规课的场景，周次保留 `[1, 3]`，不输出推断的假期或日期。预览包仍使用原有虚构课表。
- `core_py/auth_http.py` 只升级完全匹配的认证主机与默认明文端口；不再在证书失败时禁用校验重试。`tests/test_auth_transport.py` 使用内存传输桩，不访问任何外部地址，也未修改原项目。此结果不替代真实 302 或 Android 联调。
- `python scripts/check_offline.py`：三份 goldens 匹配；Python `Ran 12 tests` / `OK`；Node HTTP `pass 1`，其余 Node `pass 10`，无失败。主机回环 TLS/Cookie 5 项复跑通过；源项目与参考项目基线匹配。
- 正式样本验证仍待脱敏材料。六项已知问题现在有离线回归覆盖，不记为真实校方行为验证。

## 2026-11-24：T-02 离线 APK 重建复验

- `python scripts/build_apk.py --clean`：`Verifies`、签名 v3 `true`。`aapt2 dump permissions` 只输出 `package: com.kege.snut`；`dump badging`：`0.1.0-preview`、最低 API 29、目标 API 34。
- `adb -s emulator-5558 install -r dist/kege-preview.apk`：`Success`。`python scripts/check_android_preview.py emulator-5558`：`PASS API 34 airplane-mode cold launch: preview labels and two sample courses`。
- APK SHA-256：`c1edde84146c01f4361cc6e3a0492fead71d4ac3d6a1ce244d3b6d49a39f519d`。此包为离线调试预览，不含账号入口或真实同步。下一步把包边界检查固化为构建门槛，真机项单列。

## 2026-11-24：离线包构建门槛与待验收项

- `scripts/build_apk.py` 在替换 `dist/kege-preview.apk` 前检查包名、无声明权限、无 XML 配置资源、资产路径及字节与白名单一致；校验未通过时不覆盖现有包。
- `python scripts/check_offline.py`：三份金标准匹配，Python `Ran 13 tests` / `OK`，Node HTTP `pass 1`，其余 Node `pass 10`，均无失败。构建门槛单测覆盖额外权限、额外资产和 XML 配置资源的拒绝。
- 重建输出 `Verifies`、`PASS offline APK boundary: expected package, zero permissions, exact preview assets`。模拟器重装 `Success`，API 34 飞行模式冷启动再次 `PASS`。当前 APK SHA-256：`52a807bce7cd354723e2a1a53aa396608eba0178e3574cfb2675fd72ca24750a`，上节哈希仅对应上一份构建。

| 尚未验收 | 所需条件 | 判定方式 |
|---|---|---|
| T-02 实体机 | Android 10 或更新的手机 | 安装离线预览，打开「今日」，翻周、进课程详情再返回，开启飞行模式后冷启动。此项不需要账号。 |
| T-03 Android 网络 | 独立的本地联调构建；此前网络清单写入被拒，未生成该包 | 在 Android 上验证回环 TLS、Cookie 与明文放行范围。主机的 5 项通过不计入此项。 |
| T-04 实体机决策门 | T-03 Android 验证完成，且已有可手动操作的最小联调页 | 仅由用户在本人手机操作；不向 agent 提供凭据。 |
| T-45 作息数据 | 用户逐行确认转录表 | 已转录，待用户逐行确认；确认前不标为验收完成。 |
| T-U1 教务样本 | 用户提供符合脱敏要求的样本 | 未收到样本，不推测接口或字段。 |

下一独立工作项是 T-11 的本地认证模拟，随后再汇总合成工作流；不需要为已验证的离线阶段逐项审批。

## 2026-11-24：T-11 本地认证与验证码回归

- 新增 `tests/mock_school/auth.py` 与 `tests/test_auth_mock.py`。服务只监听本机回环，认证端和教务端使用不同的本地主机名与随机端口；没有 hosts 文件、外部 DNS、学校域名或真实账号。
- 模拟认证页包含四套重复 `cllt`、虚构 `execution`/`lt`/AES 盐和按需验证码图片。成功路径返回 CAS 票据，教务端签发带域名和路径的会话 Cookie；失败路径只返回虚构错误页面。
- 四项通过：账号密码提交后到达教务端并持久化域名 Cookie；启用验证码时无验证码先拒绝、手动提供虚构答案后成功；错误用户抛出 `AuthError` 且不写会话文件；提交的密码字段不是明文且可验证为 Base64 密文。没有把验证码识别结果扩展成自动短信或真实登录。
- `python scripts/check_offline.py`：三份 golden 匹配；Python `Ran 17 tests` / `OK`；Node `pass 10` / `fail 0`。主机回环 TLS/Cookie 5 项通过，`check_source_untouched.py` 两个基线匹配。此结果只完成本地模拟，不代表 Android 或真实校方验收。
- 夹具中的 80→443 行为仍由 `tests/test_auth_transport.py` 的精确主机改写单测覆盖；没有在系统 80 端口监听，也没有发起真实认证请求。

下一阶段继续做 JS 侧会话协议的纯本地实现前审计；Android 网络包仍与离线预览隔离，未因本地 Python 通过而标记 T-03。

## 2026-11-24：T-20/T-22 JS 协议层本地回归

- 新增 `web/native/crypto.js`：Web Crypto AES-CBC/PKCS7，使用 64 位随机前缀、16 位随机 IV；不保存密码，随机源可注入测试替身。
- 新增 `web/native/session.js`：可注入原生请求函数的协议编排层，包含重复 `cllt` 的登录页解析、认证主机默认 80 端口升级、限速、验证码挑战/过期状态、`ids` 提取、`startWeek=""` 和不发送 `project.id`。Cookie 不由 JS 复制，留给原生传输层。
- `tests/crypto.test.js` 3 项和 `tests/session.test.js` 4 项通过。会话测试使用虚构域名与内存响应，不发起网络请求；Python 端仍有双端口回环认证模拟。
- `python scripts/check_offline.py`：三份 golden 匹配；Python `Ran 17 tests` / `OK`；Node `pass 17` / `fail 0`。主机回环 TLS/Cookie 5 项通过，两个只读仓库基线匹配，`git diff --check` 无输出。
- 阶段边界：JS 协议层尚未接入 `NativeBridge` 或 `NativeApi`，没有 Android 网络权限/明文策略，不能标记 T-03/T-24/T-30；离线预览包不变。

下一项进入原生侧最小请求桥设计与静态编译检查，但仍保持测试网络配置与离线预览 APK 分离。

## 2026-11-24：T-30 原生桥隔离编译

- 新增 `android/network/src/com/kege/snut/NativeBridge.java` 和说明文件。桥接 API 为异步 `req(id, method, url, body, referer, headersJson)`，使用固定 60 秒连接/读取超时、受限线程池、显式不自动跟随重定向，响应体以 Base64 回调给 JS；不解析页面、不保存凭据。
- 新增 `scripts/check_native_bridge.py`。命令：设置 `JAVA_HOME=D:\AndroidDev\jdk-17`、`ANDROID_HOME=D:\AndroidDev\sdk` 后运行 `python scripts/check_native_bridge.py`，输出 `PASS isolated NativeBridge javac/API 34 compile`。
- 隔离证明：`python scripts/build_apk.py --clean` 输出 `Verifies` 和 `PASS offline APK boundary: expected package, zero permissions, exact preview assets`；模拟器重装 `Success`，飞行模式冷启动 `PASS API 34 airplane-mode cold launch: preview labels and two sample courses`。本次离线 APK SHA-256：`4414c158256f1fa7243346ee26d610c1a4532089e551adfbcff6407dab5d345a`。
- 全量回归：Python `Ran 17 tests` / `OK`；Node `pass 17` / `fail 0`；主机回环 TLS/Cookie 5 项通过；两个只读仓库基线匹配。网络桥只完成 API 34 编译，未装入 APK，未在 Android 上发请求，因此 T-03/T-30/T-35 仍不标完整验收。

下一步是给原生桥补独立的本机 HTTP 传输验证和 JS 回调适配；仍不能把它接入无权限离线预览或访问真实学校系统。

## 2026-11-24：T-03/T-30 Android 回环网络探针

- 新增隔离的 `android/network_probe/`、`scripts/build_network_probe.py`、`scripts/check_android_probe.py` 和 `proto/android_probe_server.py`。探针包不是离线预览包，仅使用虚构本机 HTTP 端点和 `INTERNET`/明文测试权限。
- 首次探针结果 404 是测试页重复拼接尾斜杠造成的夹具错误；修正后重新构建、签名、安装并通过 `python scripts/check_android_probe.py emulator-5558 3695`：`PASS Android NativeBridge HTTP callback and Secure-cookie filtering`。UI 树实际观测到 `plain_probe: true`、`secure_probe: false`。
- 这证明 Android API 34 模拟器中的异步回调、HTTP 本地请求及 Secure Cookie 过滤。没有使用学校域名、账号、证书或系统 80 端口。探针服务已停止。
- 探针包 SHA-256：`8a27a9da750ea752162ee8f8d407b82c8edf816cfe2e03bff120c36eeefc6e3`；包名 `com.kege.snut.probe`，最低 API 29、目标 API 34，仅含 `android.permission.INTERNET`。离线预览包仍无权限，未被修改。
- 全量回归：Python `Ran 17 tests` / `OK`；Node `pass 22` / `fail 0`；独立桥编译通过；源项目与参考项目基线匹配。探针是本地合成验收，不等于真实校方联调或实体机验收。

下一项实现 JS 侧 `NativeBridge` 请求适配器和 API 注入的独立单测；完成后再决定是否补 Cookie 持久化与本地缓存，离线预览继续隔离。

## 2026-11-24：T-03 Android 回环验收与本机凭据存储加密

- 补齐 `scripts/build_network_probe.py`、`scripts/probe_certificates.py`、`scripts/check_android_probe.py`、`proto/android_probe_server.py` 与探针网络资源。短期测试 CA/私钥只位于 ignored `build/`，Android 回环服务只绑定主机 `127.0.0.1`；未访问学校网络/账号，未修改系统 CA。
- `python scripts/build_network_probe.py --openssl 'C:\Program Files\Git\usr\bin\openssl.exe'`：签名输出 `Verifies`，探针 APK 创建成功。
- `python scripts/check_android_probe.py emulator-5558`：`PASS Android NativeBridge HTTP/TLS callback, redirect, Cookie policy and persistent storage probe`。API 34 模拟器测试 SAN/受限 CA、HTTPS→HTTP 302、Secure 与 path Cookie 行为、强停重启存储恢复和清理。首次路径用例失败是测试路径与 Cookie Path 不一致，改为 `/secure/set-scoped` 后通过。
- `PersistentCookieStore` 改为 Android Keystore AES-GCM 加密 SharedPreferences 记录，退出删除密文和对应 Keystore key；探针断言 Cookie/凭据虚构值不出现在存储明文。功能已通过模拟器测试，仍不等同完整隐私审计。
- Python 全回归：`Ran 17 tests` / `OK`。Node：`tests 31` / `pass 31` / `fail 0`；新增仅验证码成功后保存凭据、缓存降级为 stale、未知学期 ID 时不发课表请求的单测。`python scripts/check_native_bridge.py`：`PASS isolated NativeBridge javac/API 34 compile`。
- 离线包：`python scripts/build_apk.py --clean` 签名输出 `Verifies` 与 `PASS offline APK boundary: expected package, zero permissions, exact preview assets`；重装 `Success`；`python scripts/check_android_preview.py emulator-5558`：`PASS API 34 airplane-mode cold launch: preview labels and two sample courses`。SHA-256：`ccd6c97dcd7c6862b775c4e799c0cb40ecbf7e9631f6fc0f9e39c2cc1d60fbae`。
- `python scripts/check_source_untouched.py`：`Baseline matches: My class 1e6f890`、`Baseline matches: hangyuantong 2c3b7b1`。`git diff --check` 无输出；抽取探针 HTML 内联 JS 后 `node --check` 通过。
- 状态：T-03 本地 Android 网络 mock 已通过；T-30 仅桥传输探针通过。T-31/T-32 加密/重启恢复及 T-33/T-34 存储探针的底层行为已覆盖，但无正式网络 App 集成，不将这些任务整体标为完成。另一设备为 Android 9 / API 28，低于 minSdk 29，未安装。T-04 仍需用户本人在兼容设备完成真实网络决策；agent 不访问学校系统或凭据。

### 下一步与依赖项

1. 实现仅使用虚构域名/本地 mock 的网络交互壳与登录/验证码界面；构建时不得写入真实学校地址或凭据。
2. 真实验收需 Android 10+ 设备；当前 Android 9 / API 28 设备不兼容。
3. 课表同步还需要真实学期记录、脱敏页面样本；在用户提供前不得臆造。作息表图片未提供，所有时刻相关功能继续不做。
## 2026-11-24：网络联调壳与 T-04 手动验证包

- 新增独立 `dist/kege-network.apk` 本机 mock 包和 `dist/kege-t04-test.apk` 手动验证包；两包与离线预览完全分离。网络包只声明 INTERNET；T-04 包包名 `com.kege.snut.t04test`，最低 API 29、目标 API 34，只声明 INTERNET，Android 明文配置仅对 EAMS 域名开放；未打包测试 CA。
- T-04 包使用专门的 `web/native/t04_login.html`，没有 `app.js` 和课表 UI。启动只显示手动登录表单，不自动连接；只有用户点击按钮后才走认证 HTTPS 与教务 HTTP SSO。通过时只显示会话建立结果，不请求课表；T-04 使用内存 Cookie、成功/失败后清理，不注入 NativeStorage，因此不保存账号、密码或 Cookie。构建脚本只把两个固定 endpoint 编译进独立测试 APK，构建过程本身没有访问网络。
- 手动操作说明：[docs/T04-真机联调操作.md](T04-真机联调操作.md)。T-04 真正验收仍未完成：本机只有模拟器，未向真实系统提交任何请求；用户需在 Android 10+ 实体设备亲自测试并仅回复“成立/不成立+非敏感现象”。
- `python scripts/build_network_apk.py --variant mock`：签名 `Verifies`；`PASS isolated network mock APK build: signed, assets and permission boundary verified`。安装 API 34 模拟器 `Success`，虚构账号/密码和验证码 `2468` 的 CAS→EAMS 登录、302、Cookie、虚构课表解析成功；强停重启后显示旧缓存“离线缓存”标记。只连接回环服务，没有真实凭据/学校请求。
- `python scripts/build_network_apk.py --variant t04`（提供经过校验的构建环境变量）：签名 `Verifies`；`PASS isolated T-04 manual validation APK build: signed, assets and permission boundary verified`，并输出 `Manual test package only; this build command made no network requests.` `aapt2 dump permissions`：`package: com.kege.snut.t04test`、`uses-permission: name='android.permission.INTERNET'`。API 34 模拟器安装 `Success`、启动 `Status: ok`；人工截图确认单独登录页已显示。没有点击登录。
- T-04 APK SHA-256：`B135DAABA56D3BF419C821D8B4712EBB702EFCB5387FD6772FA69BFC61939D3A`。本机 mock APK SHA-256：`2786B755EF6C28E4605ADDE4EE7B8F44002A5221BD2EC43FBEBEEF846495B3A`。
- 离线包重新构建：签名 `Verifies`；`PASS offline APK boundary: expected package, zero permissions, exact preview assets`；API 34 飞行模式冷启动 `PASS API 34 airplane-mode cold launch: preview labels and two sample courses`；权限输出仅 `package: com.kege.snut`。SHA-256：`47480499E9AA5C166AB276011A5AF03AD4D8F665AA8FBB1D95E525FD278CB49F`。
- 回归：`python scripts/check_offline.py`：Python `Ran 19 tests` / `OK`，Node `tests 34` / `pass 34` / `fail 0`；`python scripts/check_native_bridge.py`：`PASS isolated NativeBridge javac/API 34 compile`；`python scripts/check_android_probe.py emulator-5558`：`PASS Android NativeBridge HTTP/TLS callback, redirect, Cookie policy and persistent storage probe`；`python scripts/check_source_untouched.py`：源 `1e6f890`、参考 `2c3b7b1` 基线匹配；`git diff --check` 无输出。
- 当前门槛：按计划 T-04 必须由用户在 Android 10+ 实体机完成真实环境验证。未收到结果前，不把本机 mock 记作校方验收，也不越过该决策门继续依赖 T-04 的阶段。

## 2026-11-24：T-04 实体设备安装与冷启动

- ADB 识别到实体设备：序列号 `10AE5319ML000D4`，品牌 `vivo`，型号 `V2339FA`，设备 `PD2339`，Android `14` / API `34`；满足 T-04 的最低 API 29 要求。
- `dist/kege-t04-test.apk` SHA-256 为 `B135DAABA56D3BF419C821D8B4712EBB702EFCB5387FD6772FA69BFC61939D3A`，与构建记录一致。首次流式安装被系统返回 `INSTALL_FAILED_ABORTED: User rejected permissions`；改用非流式 ADB 安装后返回 `Success`，未修改手机安全设置。
- 启动 `com.kege.snut.t04test` 成功，焦点 Activity 为 `com.kege.snut.NetworkActivity`，进程正常存活。实体机冷启动页面显示 T-04 手动验证说明、空学号/密码输入框和“验证认证与教务会话”按钮；启动阶段无崩溃，未发现认证/教务网络请求。
- 本步骤未点击登录按钮、未输入任何账号/密码/验证码。真实 T-04 决策门仍由用户本人手动完成；只需回复“成立”，或回复“不成立：<不含账号、密码、验证码的现象>”。


## 2026-11-24：T-04 实体认证失败诊断与验证码流程修正

- 用户反馈真机显示认证未通过。通过 ADB 仅检查当前页面，确认应用回到了验证码表单并显示通用认证失败提示；该提示是客户端对响应内容的归类，不能据此断定真实账号/密码错误。应用仍正常运行。
- 诊断时抓取的临时页面图含用户输入内容，仅用于识别错误提示；未抄录或写入日志，诊断完成后删除本地图片。没有自动重新提交任何认证请求。
- 对照只读源实现与 T-04 代码发现两项协议差异：T-04 原先获取验证码后才刷新含一次性 execution/salt 的登录表单，验证码图片与提交参数可能不配套；另未发送认证请求所需的 Referer / Origin 头。
- 已修正验证码流程：先刷新表单、再取验证码图片，并将同一组一次性参数用于验证码提交；获取验证码加入缓存绕过参数。补齐认证头，并在失效挑战时清空页面中的旧验证码及密码，避免误重试旧挑战。测试断言覆盖请求顺序、一次性参数及认证头。
- 完整离线回归：scripts/check_offline.py 通过，Python 19/19、Node 34/34；专项 Session/API/Runtime/Bridge 测试 18/18，JS 语法检查及 git diff --check 通过。无学校网络请求。
- 新 T-04 APK：dist/kege-t04-test.apk，SHA-256 03219A7A70FB1EA36C843BCBEAF768291354930FB3C4FE023FAD5D37E477E10D；签名校验通过，仅声明 INTERNET，构建过程未访问网络。新旧 APK 的调试证书一致。
- 覆盖安装因 INSTALL_FAILED_ABORTED: User rejected permissions 未成功；随后 ADB 查询确认手机处于 vivo 锁屏界面。没有卸载旧包、清除其应用数据或绕过锁屏。旧包 SHA-256 仍为 B135DAABA56D3BF419C821D8B4712EBB702EFCB5387FD6772FA69BFC61939D3A；为清除内存中的表单状态，已强停旧应用。T-04 仍未验收，需用户解锁手机并授权安装新 APK 后再手动重试一次。


## 2026-11-24：T-04 修正版实体机安装与启动

- 用户已解锁设备并明确要求继续。ADB 安装期间出现 vivo 安装器安全确认页，页面显示包名对应的 T-04 应用及“继续安装”；确认后覆盖安装成功。未改安全设置、未卸载应用或清除应用数据。
- 安装包 SHA-256 `03219A7A70FB1EA36C843BCBEAF768291354930FB3C4FE023FAD5D37E477E10D`；设备端 `/data/app/.../base.apk` SHA-256 与本地一致。包名 `com.kege.snut.t04test`，版本名 `0.1.0-t04-test`，更新时间为 2026-11-24 17:45（设备本地时间）。
- 启动后焦点 Activity 为 `com.kege.snut.t04test/com.kege.snut.NetworkActivity`，进程正常存活；最近启动日志未见崩溃，未发现认证或教务请求。没有读取页面输入字段或自动点击登录。
- 当前 T-04 仍等待用户本人手动验证。由于重新安装后需确保挑战状态全新，请用户在手机中自行输入凭据、人工识别验证码并仅点击一次“验证认证与教务会话”。不得发送凭据、验证码或含输入框的截图；结果只回复“成立”，或“不成立：<非敏感错误现象>”。

## 2026-11-24：T-04 修正版等待用户手动验收（设备状态复核）

- ADB 只核对设备连接状态、安装包元信息与前台 Activity：设备在线；版本 `0.1.0-t04-test`（API 29+，target 34），更新时间 `2026-11-24 17:45:23`；前台为 `com.kege.snut.NetworkActivity`。
- 未读取页面内容、输入字段或日志，也未发起认证请求。当前唯一未完成项是用户本人在手机上操作一次 T-04 按钮；结果回复“成立”或“不成立：<不含账号、密码、验证码的现象>”。
- 未收到人工结果前，不继续依赖 T-04 的后续 Android 应用阶段；若修正版仍不成立，依计划暂停 M2 以后并评估 G1 本地桥路线。

## 2026-11-24：对照 My class 登录流程并修正 T-04 SSO 入口

- 按只读边界核对源项目 `snut/auth.py`、`snut/config.py` 与 `snut/login_page.py`；没有读取源项目个人配置、会话、日志或账号信息。源项目 `sso_service_url` 明确使用 EAMS 回调 `/ssoLogin.action`，而 Android T-04 之前在 `bootstrap.js` / `session.js` 使用 `/ssoLogin`。这是已确认的协议偏差，可能导致 CAS 回跳未按源项目预期处理；是否为本次失败的唯一原因仍需新版本人工重试验证。
- Android 默认 service 和启动配置均改为 `/ssoLogin.action`；同步更新 Node/Python 本地合成服务和测试，使旧 `/ssoLogin` 不再被成功 fixture 接受。Session 回归现在直接断言初始及验证码提交中的 `service` 与 Referer 均包含正确入口。
- `python scripts/check_offline.py`：3 份 golden 匹配；Python `Ran 19 tests` / `OK`；Node `tests 34` / `pass 34` / `fail 0`；JS 语法检查通过。`python scripts/check_source_untouched.py`：My class `1e6f890`、hangyuantong `2c3b7b1` 基线匹配。`git diff --check` 通过。
- 新构建 `dist/kege-t04-test.apk` SHA-256：`B86853A560A4362EC0C362B9855F121ECFF3D479C542B505AEBDEB59F98831C5`。构建输出 `Verifies` / `PASS isolated T-04 manual validation APK build: signed, assets and permission boundary verified`；仅 `INTERNET` 权限，构建未访问网络；包内 JS 资源核对到 `/ssoLogin.action`。
- 已在实体机覆盖安装并启动该修正版。ADB 返回 `Success`；版本 `0.1.0-t04-test`，更新时间 `2026-11-24 18:06:33`；设备端 APK SHA-256 与本地一致；前台为 `com.kege.snut.NetworkActivity`。未代填或提交认证，T-04 仍待用户本人在手机手动验证。
- 真实 T-04 仍由用户本人手动验收，agent 未代执行认证。下一步由用户在新版本上手动操作一次，回复“成立”或不含账号/密码/验证码的非敏感现象。若仍不成立，按计划暂停依赖 T-04 的 M2+ 阶段并评估 G1 本地桥路线。

## 2026-11-24：T-04 实体机认证与教务会话验收通过

- 用户在修正版 APK 上手动完成验证并报告“已通过”。经用户授权通过 ADB 检查当前手机画面，成功页明确显示认证跳转与教务会话已建立、临时 Cookie 已清理；该测试没有读取课表。画面只用于确认非敏感成功状态，临时截图随后删除。
- T-04 实体机决策门现记为通过。没有读取或保存账号、密码、验证码，没有自动提交认证或发起额外教务请求。
- 后续可按计划继续 T-04 之后的离线/本地工作；正式功能仍需各自测试与验收。


## 2026-11-24：T-22 三层会话恢复与 Android mock 端到端回归

- web/native/session.js 已实现三层恢复：先探测 EAMS 会话并复用 Cookie；失效后请求 CAS 静默 SSO；仍无会话时才通过延迟读取的本机凭据执行完整登录。验证码仍只返回挑战供本人手动输入，不做 OCR 或自动提交。
- 同一主机的请求现在由串行队列调度，开始时间至少间隔 3 秒；认证重定向、验证码图片、课表请求遇到限流均停止整轮。有效课表页探针会缓存一次并交给课表请求，失效响应会进入恢复路径；startWeek 空串、内部 ids 提取、禁止 project.id 等既有约束未变。
- NativeApi 仅在 Cookie 与静默 SSO 都失败后才读取 NativeStorage.loadCredentials()；恢复时的验证码挑战通过 /api/timetable 的 AUTH_REQUIRED + needCaptcha 交给现有登录界面，续交仍不重复发送账号密码。T-04 probeOnly 明确关闭自动恢复和本地存储注入。
- 新增 tests/session_restore.test.js 与 runtime 隔离用例：Cookie、静默 SSO、凭据回退、限流中止、并发限速、延迟凭据读取、人工验证码和 T-04 隔离均通过。python scripts/check_offline.py：golden 3 份匹配，Python Ran 19 tests / OK，Node 43 / 43，node --check 与 git diff --check 通过。
- python scripts/check_source_untouched.py：My class 1e6f890、hangyuantong 2c3b7b1 基线匹配；python scripts/check_native_bridge.py（JAVA_HOME/ANDROID_HOME 已显式设置）通过 PASS isolated NativeBridge javac/API 34 compile。
- 新增仅本机回环使用的 scripts/check_android_network_restore.py，禁止在实体机运行。重新构建 dist/kege-network.apk 后在 emulator-5558 运行通过：虚构账号首次登录并取课表；强停重启复用持久 Cookie；模拟 EAMS 会话失效后通过 CAS 静默 SSO 且未重复提交凭据；清除仅 Cookie 后再次走本机加密凭据回退。测试应用数据已清除，真实手机和学校系统未访问。
- 同一模拟器检查继续通过了断网降级：mock 端返回合成 503，强停重启后 NativeApi 使用已持久化课表快照，UI 标注“离线缓存”，且期间未再次提交课表请求。另开启仅 mock 验证码开关后，登录 UI 显示验证码图片/输入框，测试输入虚构答案后取得 mock 课表；未使用 OCR。两项结束后均执行 pm clear，避免残留测试账号数据。
- T-22 的本地 mock/Android 模拟器验收完成；不等同真实校方接口、真实账号验收或正式发布签名。底层 T-31/T-32 存储能力已做探针验证，但完整正式 App 发布仍待 T-90/T-93。
- 后续完成 T-34/T-35 的最小用户路径：主课表页增加“退出登录”按钮和应用内确认对话框；确认后调用 NativeApi.logout，清除持久 Cookie、Keystore 凭据、课表快照与设置，再回到登录页。Android mock 检查已实际点击确认退出，强停重启后没有离线快照、没有自动登录。

下一步：继续做 T-24 前端—NativeApi 集成审计和可发布文档/隐私审计；仍不触碰真实学校系统，T-45 作息表与 T-U1 脱敏样本继续等待用户提供。


## 2026-11-24：T-24 集成路径与 T-34 退出/清除 mock 验收

- 主课表页新增“退出登录”入口和应用内确认对话框。取消可返回；确认后请求 NativeApi.logout，先清除 Cookie，再清除 Android Keystore 凭据、课表快照与设置；只有清理成功才返回登录页。账号、密码和验证码输入框随后归零。离线预览的虚构 demo 数据不展示账号/退出入口。
- 扩展 scripts/check_android_network_restore.py（只允许 emulator）：真实的 UI 点击确认退出后强停重启，验证没有自动登录、没有显示旧快照；同脚本也验证 Cookie 重用、CAS 静默 SSO、加密凭据回退、断网快照提示和 CAPTCHA 手动录入。全部为 loopback mock，测试后清理 emulator app data。
- 重新构建 dist/kege-network.apk 并完成 emulator-5558 回归。签名/权限/资源边界通过；SHA-256 8017EE184816F86BCF009A95E0B81DFA4DDD375901E3FEE1915AC0737A0CE8FE。
- 全量离线回归再次通过：3 个 golden；Python 19/19；Node 43/43；NativeBridge API 34 javac 编译通过；源项目和参考项目基线匹配；git diff --check 通过。实体机 T-04 APK 未重建、未覆盖安装或操作。
- README.md 已改为区分离线预览、仅模拟器网络 mock、用户手动 T-04 三类产物，并增加复现命令、限制和当前未发布状态。T-91/T-92 的独立隐私清单、架构与发布文档仍需继续完善。

下一步：补充 docs/ARCHITECTURE.md、SECURITY.md/隐私流量说明和 test report；同时审阅 README 与 API 契约及现有权限/manifest 是否一致。学校系统和真实账号不做自动测试。


## 2026-11-24：ADB 只读复查、mock 回归与 T-90/92 文档初稿

- 用户报告 T-04 已通过后，按授权通过 ADB 只读获取当前实体机画面。观察到 T-04 手动登录初始页，学号/密码输入框为空；没有读取 UI 输入值/无障碍树、课表、Cookie 或日志，也没有点击/键入/发起请求。截图只写入系统临时目录供视觉检查，随后已删除。历史 T-04 成功报告保留；当前空白登录页不是新的认证结果。
- 对最近修改的 `web/app.js` 与 `web/native/api.js` 做语法检查；运行 `python scripts/check_offline.py`：3 个 golden 匹配、Python 19/19、Node 43/43。`python scripts/check_source_untouched.py` 显示 My class `1e6f890`、hangyuantong `2c3b7b1` 基线匹配。`git diff --check` 无输出。
- 以 JDK 17 / SDK 34 重建 `dist/kege-network.apk`，构建器确认签名、仅 INTERNET 权限、资源白名单与 mock dex 不含学校 host。SHA-256：`3090EF47D0982AD5D1AF194719C638F8203A7EE81CC606711443272393F41C36`。模拟器 API 34 (`emulator-5558`) 上 `python scripts/check_android_network_restore.py emulator-5558` 通过：虚构登录、Cookie 重用、CAS 静默 SSO、加密凭据回退、离线缓存、退出清理和虚构验证码流程；结束后清除模拟器应用数据。未在实体机安装或运行 mock 包。
- 增加 `docs/ARCHITECTURE.md`、`SECURITY.md`、`PRIVACY.md`、`CONTRIBUTING.md`、`RELEASE-NOTES.md`、`docs/TEST-REPORT.md`，并扩充 `README.md`，说明三种 APK 边界、数据流、明文 EAMS 风险、未发布状态与可重现测试。`.handoff/` 已加入新仓库 `.gitignore`，避免会话检查点误提交。
- 为覆盖最新 `web/app.js`，重建 `dist/kege-preview.apk`；签名和零权限/精确资源边界检查通过，安装到 `emulator-5558` 后由 `python scripts/check_android_preview.py emulator-5558` 在飞行模式冷启动通过（课表标签和两门样例课程可见），SHA-256：`EF575BE5447700896DE9BBAF721CC84E656E01C8D4F2E9C4162F26FFE9BE5E5F`。
- 文档检查通过：8 份 Markdown 的相对链接、末尾换行与尾随空格检查；`python scripts/check_native_bridge.py` 的 API 34 编译通过；`.handoff/` 已确认被 Git 忽略。
- `python scripts/check_privacy.py` 对当前源码树做有限扫描，未发现邮箱、手机号、学号形态、私钥标记或常见 token 候选；Git 无提交，因此 T-91 全历史检索不可用，本结果不记作完整隐私审计通过。
- 已知限制：T-04 当前手机画面回到空白登录页；本轮未重试认证。网络原型仍含 EAMS HTTP 风险，未具备发布条件。待用户提供作息表图片与脱敏页面样本，并完成离线真机验收、最终范围评审、独立审计及正式签名/多人验收。

- 追加可复跑的隐私红线检查：`python scripts/check_privacy.py` 扫描 111 个文本类文件，未发现邮箱、手机号、学号形态、私钥标记或常见 token 候选；明确跳过 `.env`、会话、日志、私有样本和 build/dist。命令返回历史扫描不可用警告（当前仓库无提交）。该结果只覆盖当前源码树。

## 2026-11-24：T-02 实体机安装尝试未获系统确认

- 为继续 T-02，尝试通过 ADB 在实体机安装刚构建的离线预览 APK；Android 返回 `INSTALL_FAILED_ABORTED: User rejected permissions`，安装没有完成。未重试、未启动该 APK、未进行实体机验收，也未发生网络或账号操作。T-02 保持待完成，之后如需再试应由用户在设备端明确同意安装提示。
## 2026-11-25：T-45 作息表转录与校区设置（待用户逐行确认）

- 已查看用户提供的图片并复制到 `samples/private/periods.png`；该目录由 `.gitignore` 排除。图片可辨读，南校区统一按夏季、北校区统一按冬季实行；作息表共 11 项。第 11 项“熄灯”只有起始时刻，未猜测结束时刻。默认校区为图片中先出现的南校区 (`south`)。T-45 状态：已转录，待用户逐行确认。
- 新增 `web/data/periods.json`、`web/data/periods.js`、`scripts/check_periods.py` 与 Python/Node 测试；设置可选南/北校区，经统一 `api()` 使用 `/api/settings` 读写，无 `isApp` 分叉。`contract/API.md` 记录 `south`/`north` 键及 `getPeriod(campus, section)` 查询函数。作息资源接入本地预览、构建器白名单与 Android assets 路由；未实现提醒、导出或小组件。
- 隐私扫描：116 个文本类当前树文件未发现手机号、学号、IP、令牌、私钥或高置信度密码赋值候选；未提交仓库无法扫描 Git 历史。`.gitignore` 已核验排除 `.handoff/`、`build/`、`dist/`、`samples/private/`、`*.keystore`。
- `python scripts/check_periods.py` 通过；`python -m unittest tests.test_periods -v`：6/6 通过；项目 Node 回归集：45/45 通过；三个 JS 文件 `node --check` 通过。`python scripts/check_offline.py` 因当前 Python 缺少 `bs4`，两个认证/登录解析测试报 `ModuleNotFoundError`，全量检查失败，未标记为通过。源项目检查的基线匹配，但 Git 全局忽略配置读取产生权限警告，见命令原文。
- 首次 Git 提交未完成：最新复核时重试 `git add -A`，创建 `.git/index.lock` 仍被拒绝 (`Permission denied`)；当前仓库仍无提交、未暂存。`.git` 在本运行环境只读，不尝试更改 ACL 或绕过权限。
- `python scripts/check_offline.py` raw result (exit 1):

```text
+ "C:\Program Files\python\python.exe" scripts/generate_golden.py --check
Golden matches Python parser: empty.json
Golden matches Python parser: gap.json
Golden matches Python parser: preview.json
+ "C:\Program Files\python\python.exe" scripts/check_periods.py
PASS periods data: 2 campuses, continuous sections, increasing times, unitCount 11
+ "C:\Program Files\python\python.exe" -m unittest discover -s tests -v
test_auth_mock (unittest.loader._FailedTest) ... ERROR
test_only_exact_auth_host_on_default_http_port_is_upgraded (test_auth_transport.AuthTransportTest) ... ok
test_tls_failure_does_not_trigger_unverified_retry (test_auth_transport.AuthTransportTest) ... ok
test_duplicate_login_form_ids_and_captcha_marker (test_course_request.CourseRequestTest) ... ERROR
test_full_term_form_uses_record_from_page (test_course_request.CourseRequestTest) ... ok
test_throttle_response_is_not_a_timetable (test_course_request.CourseRequestTest) ... ok
test_network_index_injects_modules_and_uses_network_label (test_network_builder.NetworkBuilderTests) ... ok
test_t04_page_explains_manual_test_and_does_not_autosubmit (test_network_builder.NetworkBuilderTests) ... ok
test_only_terminal_lights_out_may_be_a_point (test_periods.PeriodsValidationTest) ... ok
test_rejects_non_continuous_sections (test_periods.PeriodsValidationTest) ... ok
test_rejects_time_regression_or_overlap (test_periods.PeriodsValidationTest) ... ok
test_rejects_unit_count_mismatch (test_periods.PeriodsValidationTest) ... ok
test_summer_and_winter_source_times_are_both_checked (test_periods.PeriodsValidationTest) ... ok
test_transcribed_schedules_match_unit_count (test_periods.PeriodsValidationTest) ... ok
test_loopback_preview (test_preview.PreviewTest) ... 127.0.0.1 - - [24/Nov/2026 23:57:27] "GET / HTTP/1.1" 200 -
127.0.0.1 - - [24/Nov/2026 23:57:27] "GET /app.js HTTP/1.1" 200 -
127.0.0.1 - - [24/Nov/2026 23:57:27] "GET /style.css HTTP/1.1" 200 -
127.0.0.1 - - [24/Nov/2026 23:57:27] "GET /favicon.svg HTTP/1.1" 200 -
127.0.0.1 - - [24/Nov/2026 23:57:27] "GET /data/periods.js HTTP/1.1" 200 -
127.0.0.1 - - [24/Nov/2026 23:57:27] "GET /data/periods.json HTTP/1.1" 200 -
127.0.0.1 - - [24/Nov/2026 23:57:27] "GET /api/timetable HTTP/1.1" 200 -
127.0.0.1 - - [24/Nov/2026 23:57:27] code 404, message Not Found
127.0.0.1 - - [24/Nov/2026 23:57:27] "GET /.env HTTP/1.1" 404 -
ok
test_offsets_alternating_and_merge (test_preview.PreviewTest) ... ok
test_public_fields_and_golden (test_preview.PreviewTest) ... ok
test_rejects_permission_extra_asset_or_xml_resource (test_preview_apk.PreviewApkBoundaryTest) ... ok
test_incomplete_full_term_forms_are_rejected (test_timetable_http.TimetableHttpTest) ... ok
test_node_reads_synthetic_page_and_matches_golden (test_timetable_http.TimetableHttpTest) ... ✔ Node reads a synthetic timetable over loopback HTTP (34.1427ms)
ℹ tests 1
ℹ suites 0
ℹ pass 1
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 96.1845
ok
test_python_reads_synthetic_page_and_matches_golden (test_timetable_http.TimetableHttpTest) ... ok
test_python_rejects_wrong_record_and_throttle (test_timetable_http.TimetableHttpTest) ... ok

======================================================================
ERROR: test_auth_mock (unittest.loader._FailedTest)
----------------------------------------------------------------------
ImportError: Failed to import test module: test_auth_mock
Traceback (most recent call last):
  File "C:\Program Files\python\lib\unittest\loader.py", line 436, in _find_test_path
    module = self._get_module_from_name(name)
  File "C:\Program Files\python\lib\unittest\loader.py", line 377, in _get_module_from_name
    __import__(name)
  File "D:\My class APP\kege-android\tests\test_auth_mock.py", line 8, in <module>
    from core_py.auth import AuthError, CaptchaRequired, LoginClient
  File "D:\My class APP\kege-android\core_py\auth.py", line 44, in <module>
    from bs4 import BeautifulSoup
ModuleNotFoundError: No module named 'bs4'


======================================================================
ERROR: test_duplicate_login_form_ids_and_captcha_marker (test_course_request.CourseRequestTest)
----------------------------------------------------------------------
Traceback (most recent call last):
  File "D:\My class APP\kege-android\tests\test_course_request.py", line 11, in test_duplicate_login_form_ids_and_captcha_marker
    from core_py.login_page import parse_login_page
  File "D:\My class APP\kege-android\core_py\login_page.py", line 5, in <module>
    from bs4 import BeautifulSoup
ModuleNotFoundError: No module named 'bs4'

----------------------------------------------------------------------
Ran 22 tests in 3.420s

FAILED (errors=2)
Traceback (most recent call last):
  File "scripts/check_offline.py", line 27, in <module>
    main()
  File "scripts/check_offline.py", line 23, in main
    subprocess.run(command, cwd=str(ROOT), env=environment, check=True)
  File "C:\Program Files\python\lib\subprocess.py", line 512, in run
    raise CalledProcessError(retcode, process.args,
subprocess.CalledProcessError: Command '['C:\\Program Files\\python\\python.exe', '-m', 'unittest', 'discover', '-s', 'tests', '-v']' returned non-zero exit status 1.
```

- `python scripts/check_source_untouched.py` raw result (exit 0):

```text
warning: unable to access 'C:\Users\chenxun/.config/git/ignore': Permission denied
warning: unable to access 'C:\Users\chenxun/.config/git/ignore': Permission denied
warning: unable to access 'C:\Users\chenxun/.config/git/ignore': Permission denied
warning: unable to access 'C:\Users\chenxun/.config/git/ignore': Permission denied
Baseline matches: My class 1e6f890
Baseline matches: hangyuantong 2c3b7b1
```

## 2026-11-25：任务批次 2（T-45 修正 / T-10 / T-24 / A3/A4/A6/A7）

### 实施记录

- `web/data/periods.json` 不再把原图行号当教学节次：`scheduleRows` 仅留原图行，`bigPeriods` 明确五个教学大节，`periods` 是带 0 基 `unit`、1 基展示 `section` 的教学节次投影。第 1–2、3–4、5–6、7–8、9–10 节分别共用所属大节时刻；第 11 节为 `pending_confirmation`，起止均为 `null`。南校区固定夏季、北校区固定冬季。
- `web/data/periods.js` 的 `getPeriod(campus, unit)` 接受与课表 `courses[].units` 一致的 0 基节次；返回 1 基展示 `section`，不把原图行号当节次。`scripts/check_periods.py` 同时校验原图行、夏冬两季、五大节映射、教学投影未拆分和 unitCount。
- `contract/API.md` 已逐条评审 15 个路径；已实现、拟定和不做边界已写明，并与 `web/native/api.js` 的路由及错误码对齐。无脱敏样本的查询接口不发学校请求，统一返回 HTTP 501、`not_implemented`；`/api/semesters` 仅列本机已同步快照。
- 课表前端支持周视图左右触摸翻周（保留周末表格横向滚动）、周一至周日固定 7 列及日期表头；设置页可按本机学期保存起始周一，并显示“以校方调课通知为准，不要用空白周反推”。缓存键按 `semesterId` 分隔，未知学期只返回 `NO_SNAPSHOT`。

### 测试结果

- `python scripts/check_periods.py`：通过，原文 `PASS periods data: 2 campuses, 5 big periods mapped to units 1-10, unit 11 pending, unitCount 11`。
- Node 定向完整回归（API、NativeStore、解析器、作息、教学周、AES）：`50 pass / 0 fail`；`node --check` 涉及的 app/API/timetable 文件通过。
- `python -m unittest tests.test_periods tests.test_preview tests.test_network_builder -v`：`Ran 13 tests ... OK`；`python -m unittest discover -s tests -p test_timetable_http.py -v`：`Ran 4 tests ... OK`，仅本机 fixture 回环。修正周表作息异步回调的 `unit` 循环闭包后，前端契约测试覆盖此回归。
- `JAVA_HOME=D:\AndroidDev\jdk-17`、`ANDROID_HOME=D:\AndroidDev\sdk` 下 `python scripts/check_native_bridge.py`：`PASS isolated NativeBridge javac/API 34 compile`。
- `python scripts/build_network_apk.py --variant mock` 与 `python scripts/build_apk.py --clean` 均通过签名/资源/权限边界检查。当前 SHA-256：网络 mock `540BDA348FF88AD44C4D0B6EA97C7F29727FB2B85403404EC6B191E0286870A8`；离线预览 `008EDFF5375C12C38BD032D5C9E4F4243BC60F2FEA1D69492B23CE6D4E27278B`。仅重建，未重跑模拟器或真机交互验收。
- `git diff --check`：通过（只有 Git 的 LF/CRLF 转换警告，无 whitespace error）。

### 指定命令原文

`python scripts/check_offline.py` 退出码 1。Golden、作息校验及本机回环测试运行通过；全量 Python unittest 因当前环境缺少 `bs4` 有 2 个导入错误，未联网安装依赖。合并 stdout/stderr 的原文如下：

```text
+ "C:\Program Files\python\python.exe" scripts/generate_golden.py --check
Golden matches Python parser: empty.json
Golden matches Python parser: gap.json
Golden matches Python parser: preview.json
+ "C:\Program Files\python\python.exe" scripts/check_periods.py
PASS periods data: 2 campuses, 5 big periods mapped to units 1-10, unit 11 pending, unitCount 11
+ "C:\Program Files\python\python.exe" -m unittest discover -s tests -v
test_auth_mock (unittest.loader._FailedTest) ... ERROR
test_only_exact_auth_host_on_default_http_port_is_upgraded (test_auth_transport.AuthTransportTest) ... ok
test_tls_failure_does_not_trigger_unverified_retry (test_auth_transport.AuthTransportTest) ... ok
test_duplicate_login_form_ids_and_captcha_marker (test_course_request.CourseRequestTest) ... ERROR
test_full_term_form_uses_record_from_page (test_course_request.CourseRequestTest) ... ok
test_throttle_response_is_not_a_timetable (test_course_request.CourseRequestTest) ... ok
test_network_index_injects_modules_and_uses_network_label (test_network_builder.NetworkBuilderTests) ... ok
test_t04_page_explains_manual_test_and_does_not_autosubmit (test_network_builder.NetworkBuilderTests) ... ok
test_checks_big_period_unit_mapping_and_times (test_periods.PeriodsValidationTest) ... ok
test_only_terminal_lights_out_may_be_a_point (test_periods.PeriodsValidationTest) ... ok
test_rejects_non_continuous_source_rows (test_periods.PeriodsValidationTest) ... ok
test_rejects_split_or_invented_unit_times (test_periods.PeriodsValidationTest) ... ok
test_rejects_time_regression_or_overlap (test_periods.PeriodsValidationTest) ... ok
test_rejects_unit_count_mismatch (test_periods.PeriodsValidationTest) ... ok
test_summer_and_winter_source_times_are_both_checked (test_periods.PeriodsValidationTest) ... ok
test_transcribed_schedules_match_unit_count (test_periods.PeriodsValidationTest) ... ok
test_loopback_preview (test_preview.PreviewTest) ... 127.0.0.1 - - [25/Nov/2026 03:04:21] "GET / HTTP/1.1" 200 -
127.0.0.1 - - [25/Nov/2026 03:04:21] "GET /app.js HTTP/1.1" 200 -
127.0.0.1 - - [25/Nov/2026 03:04:21] "GET /style.css HTTP/1.1" 200 -
127.0.0.1 - - [25/Nov/2026 03:04:21] "GET /favicon.svg HTTP/1.1" 200 -
127.0.0.1 - - [25/Nov/2026 03:04:21] "GET /data/periods.js HTTP/1.1" 200 -
127.0.0.1 - - [25/Nov/2026 03:04:21] "GET /data/periods.json HTTP/1.1" 200 -
127.0.0.1 - - [25/Nov/2026 03:04:21] "GET /data/timetable.js HTTP/1.1" 200 -
127.0.0.1 - - [25/Nov/2026 03:04:21] "GET /api/timetable HTTP/1.1" 200 -
127.0.0.1 - - [25/Nov/2026 03:04:21] "GET /api/semesters HTTP/1.1" 200 -
127.0.0.1 - - [25/Nov/2026 03:04:21] "GET /api/exams HTTP/1.1" 501 -
127.0.0.1 - - [25/Nov/2026 03:04:21] code 404, message Not Found
127.0.0.1 - - [25/Nov/2026 03:04:21] "GET /.env HTTP/1.1" 404 -
ok
test_offsets_alternating_and_merge (test_preview.PreviewTest) ... ok
test_public_fields_and_golden (test_preview.PreviewTest) ... ok
test_rejects_permission_extra_asset_or_xml_resource (test_preview_apk.PreviewApkBoundaryTest) ... ok
test_incomplete_full_term_forms_are_rejected (test_timetable_http.TimetableHttpTest) ... ok
test_node_reads_synthetic_page_and_matches_golden (test_timetable_http.TimetableHttpTest) ... ✔ Node reads a synthetic timetable over loopback HTTP (34.5252ms)
ℹ tests 1
ℹ suites 0
ℹ pass 1
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 100.3833
ok
test_python_reads_synthetic_page_and_matches_golden (test_timetable_http.TimetableHttpTest) ... ok
test_python_rejects_wrong_record_and_throttle (test_timetable_http.TimetableHttpTest) ... ok

======================================================================
ERROR: test_auth_mock (unittest.loader._FailedTest)
----------------------------------------------------------------------
ImportError: Failed to import test module: test_auth_mock
Traceback (most recent call last):
  File "C:\Program Files\python\lib\unittest\loader.py", line 436, in _find_test_path
    module = self._get_module_from_name(name)
  File "C:\Program Files\python\lib\unittest\loader.py", line 377, in _get_module_from_name
    __import__(name)
  File "D:\My class APP\kege-android\tests\test_auth_mock.py", line 8, in <module>
    from core_py.auth import AuthError, CaptchaRequired, LoginClient
  File "D:\My class APP\kege-android\core_py\auth.py", line 44, in <module>
    from bs4 import BeautifulSoup
ModuleNotFoundError: No module named 'bs4'


======================================================================
ERROR: test_duplicate_login_form_ids_and_captcha_marker (test_course_request.CourseRequestTest)
----------------------------------------------------------------------
Traceback (most recent call last):
  File "D:\My class APP\kege-android\tests\test_course_request.py", line 11, in test_duplicate_login_form_ids_and_captcha_marker
    from core_py.login_page import parse_login_page
  File "D:\My class APP\kege-android\core_py\login_page.py", line 5, in <module>
    from bs4 import BeautifulSoup
ModuleNotFoundError: No module named 'bs4'

----------------------------------------------------------------------
Ran 24 tests in 3.456s

FAILED (errors=2)
Traceback (most recent call last):
  File "scripts/check_offline.py", line 28, in <module>
    main()
  File "scripts/check_offline.py", line 24, in main
    subprocess.run(command, cwd=str(ROOT), env=environment, check=True)
  File "C:\Program Files\python\lib\subprocess.py", line 512, in run
    raise CalledProcessError(retcode, process.args,
subprocess.CalledProcessError: Command '['C:\\Program Files\\python\\python.exe', '-m', 'unittest', 'discover', '-s', 'tests', '-v']' returned non-zero exit status 1.
```

`python scripts/check_source_untouched.py` 退出码 0，原文：

```text
warning: unable to access 'C:\Users\chenxun/.config/git/ignore': Permission denied
warning: unable to access 'C:\Users\chenxun/.config/git/ignore': Permission denied
warning: unable to access 'C:\Users\chenxun/.config/git/ignore': Permission denied
warning: unable to access 'C:\Users\chenxun/.config/git/ignore': Permission denied
Baseline matches: My class 1e6f890
Baseline matches: hangyuantong 2c3b7b1
```

### 遗留

- 当前 Python 全量检查仍受本机缺少 `bs4` 阻塞；应在具备既有依赖的环境重跑，不在本批次联网安装。
- T-45 仍需用户逐行确认作息表；unit 11 及提醒/导出等依赖时刻的功能不以本批次完成代替确认。
- T-U1 仍需用户提供脱敏学校页面和参数样本；本批次没有实现任何学校扩展接口。T-02 实体机、正式签名和发布验收未做。

## 2026-11-25：T-47 真实课表只读探针（脚本与 mock）

- 新增 `scripts/real_probe.py`：真实请求仅由显式 CLI 入口、从 `SNUT_USER` / `SNUT_PASS` 读取凭据；使用 core_py 登录和课表读取逻辑，限制 GET/限定只读 POST、间隔至少 3 秒、全程最多 8 次发送，关闭重试；限流立即中止。初始提交遇验证码即停止；后续按交接要求补齐手动验证码流程，见下方复核记录。
- 响应正文写入已由 `.gitignore` 忽略的 `samples/private/real/`；拒绝保存回显凭据的响应。脱敏命令生成 `contract/fixtures/real_sanitized.js` 与 Python golden，保留课程名及排课结构，替换教师/身份/内部标识；加入同样本 Python/Node 逐字段对照及离线缺样本跳过提示。
- 真实探针、真实学校系统、真实凭据与真实课表均未运行或读取；仓库当前无真实脱敏样本，未生成上述 real_sanitized 产物。

### 验证

- `python -m py_compile scripts/real_probe.py scripts/check_offline.py tests/test_real_probe.py`：通过。
- `python -m unittest discover -s tests -p test_real_probe.py -v`：14 项通过；仅合成数据及 Node 本地解析。
- `node --check web/native/parse_timetable.js`：通过；`scripts/generate_golden.py --check` 与 `scripts/check_periods.py`：通过，离线入口提示缺少脱敏真实样本并跳过。
- `python scripts/check_offline.py`：失败；38 项测试中 2 项因当前 Python 环境缺少 `bs4` 导入失败（`test_auth_mock` 与登录页解析测试），其余 36 项通过。未联网安装依赖。
- 未执行 Git commit/push；用户已有未跟踪文件 `tasks/T-47.md` 保持不变。


### 提交前复测（2026-11-25）

- 按当前环境重新执行 `python scripts/check_offline.py`：退出码 0；Python `Ran 41 tests ... OK`，Node `50 pass / 0 fail`。本次 Python 依赖已可用；这不抹去上文记录的早先缺少 `bs4` 时失败。
- `python scripts/check_source_untouched.py`：退出码 0；My class `1e6f890`、hangyuantong `2c3b7b1` 基线匹配。
- 当前没有脱敏真实样本，因此只跳过本地真实样本对照；未访问学校系统、未读取凭据。

## 待用户处理

- T-47：手动验证码实现完成并复核后，由用户本人按本机 PowerShell 步骤运行探针；不得把账号、密码、验证码或原始样本发给 Codex。
- T-02：此前已完成实体 Android 设备安装及 UI 冒烟；按用户决定，不补做断网冷启动验证。
- T-U1：用户提供脱敏教务页面与对应参数样本；此前不猜接口。
- F1：用户确认 `docs/CHAOXING.md` 中的登录流程后再实现只读查询。
- T-93：用户自行保管发布签名密钥，并组织两位同学真机验收；密钥不交给 Codex。
- T-80：代码/mock 已完成但手机浏览器二维码验收未做；先由用户理解并接受局域网 HTTP 无 TLS 限制，仅可在可信局域网操作，设备验证结果只报告非敏感现象。


### T-47 手动验证码补全（2026-11-25）

- 探针遇验证码时将图片写到 `samples/private/real/captcha.png`，在当前 PowerShell 提示用户手动输入；最多三次，每次失败重新获取登录页参数和图片，不使用 OCR。正确输入后才继续只读课表查询；退出/EOF、限流或请求总数达到 8 次都会停止。
- 仅放行验证码图片 GET，以及限定字段的认证 POST（可选非空 `captcha`）；其他方法、主机和路径仍拒绝。验证码内容不进入日志或探针输出。
- `python -m unittest discover -s tests -p test_real_probe.py -v`：18 项通过，覆盖手输成功、三次失败停止、图片路径、POST allowlist 与既有请求限速/上限/脱敏约束。
- `python scripts/check_offline.py`：退出码 0；Python 45 项、Node 50 项通过；因没有脱敏真实样本而跳过真实样本对照。`python scripts/check_source_untouched.py`：退出码 0。
- 尚未由用户运行真实探针；验证码、人机操作及脱敏后的结果仍待用户自行执行并复核。

- 用户操作说明：在本机 PowerShell 按原有私密方式设置 `SNUT_USER` / `SNUT_PASS` 后运行 `python scripts/real_probe.py`。若提示验证码，打开命令显示的 `samples/private/real/captcha.png`，在终端提示处输入（不回显）；最多三次。结束后不要把账号、验证码、原始页面或私有目录内容贴给 Codex，只报告非敏感的结果状态。

## T-48 接续状态（2026-11-25）

- `tasks/T-48.md` 已按权威计划 T-44/T-50/T-51/T-52 重建。当前日历、上课提醒、小组件均等 T-45 作息表书面确认；考试提醒还等 T-U1/T-U2 样本与 T-60，暂未开工，避免虚构时刻或接口。

## F1 学习通协议笔记（2026-11-25）

- 已新建 `docs/CHAOXING.md`，整理手机号+密码登录、验证码手动输入、作业待办只读及未知协议字段；未访问学习通或参考项目，未猜测端点。
- 待用户确认文档中的登录/读取范围；确认前不实现 F1。通过 mock/脱敏资料确认协议后再开始代码工作。

## 2026-11-25：T-80/G1 本地桥实现与回归

### 实施范围

- 完成 `bridge/` Python HTTP 服务、API 适配、显式 endpoint 配置、上游来源限制、最少 3 秒间隔、DPAPI 凭据 vault、本机设置和按学期快照缓存；通过 `/api/*` 复用已评审契约与 `core_py`。不新增查询端点，不启动真实服务。
- 增加浏览器端 `web/native/local_bridge_client.js`，仍使用同一 `web/app.js`；本机 token 从地址 fragment 读入后立即清理，运行期只在内存；API 使用随机 Bearer 认证。静态资源走白名单，同源、无 CORS 与访问日志。
- 验证码仍为用户手输、5 分钟挑战、最多 3 次。已保存凭据遇验证码时正确返回 `401 AUTH_REQUIRED + needCaptcha`，不把挑战对象误作课表数据。
- README、安全与隐私说明已记载：局域网 HTTP 没有 TLS，口令/登录表单可能被同网段窃听，只可在可信网络操作。退出仅清本机 session/cookie 与文件，并不撤销学校服务端会话。

### 验证

- `python -m unittest tests.test_bridge_local -v`：14 项通过，包括真实 `LoginClient` 仅连本机认证 mock，模拟课表仅由 fixture 返回，API、手动验证码、鉴权、设置/缓存/退出、非 Windows不保存、Windows DPAPI 合成数据往返。没有真实学校请求。
- `node --test tests/local_bridge_client.test.js`：4 项通过（口令门、fragment 去除、跨源路径拒绝）。
- `python scripts/check_offline.py`：Python 59 项、Node 54 项均通过；golden 与作息检查通过；真实脱敏样本缺失，按设计跳过。
- `python scripts/check_source_untouched.py`：通过，My class 与 hangyuantong 基线匹配。
- `git diff --check`：无空白错误；三个 Markdown 有 LF→CRLF Git 规范提示。
- 本地 Python 3.8.6 环境编译通过。真实手机浏览器二维码验收与真实学校联调没有执行；G1 未完成用户设备验收。

### 待用户处理

- T-80 需用户评估并接受局域网 HTTP 的明文限制；可信 Wi-Fi 之外不要使用，也不要把本服务暴露公网。若要验收手机扫码，必须由用户在其设备及可信局域网亲自操作；真实学校登录也仅用户自行发起，Codex 不代登。

## 2026-11-25：T-45 课程节次与日常作息边界修正

### 用户确认

- 用户确认起床、早操、早餐及原图第 11 行“熄灯”属于日常作息，不参与课程计算或课程提醒；课程范围是教学第 1–10 节。
- 该确认只针对行类别和教学范围，不代表作息图片里的所有时刻均已逐行核实。时刻准确性继续待用户确认，不虚称真实课表验收。

### 实施

- `web/data/periods.json` 将 `unitCount=10` 与 `scheduleRowCount=11` 分开；六行日常作息标 `daily_routine`，五个教学大节行标 `teaching_big_period`；教学映射仅保留第 1–10 节。
- `scripts/check_periods.py` 分别校验 11 行作息记录与 10 个教学节次、行类别、夏冬时间和五大节映射。
- Python 与 JS 解析器都限制最多 10 个教学节次并丢弃越界单元；更新模拟课表使第 11 节边界用例带有效周次，确认会被两端过滤。
- 前端按最多 10 节展示，并在处理旧缓存时清除越界课程单元；移除了“第 11 节待确认”的占位提示。`contract/API.md` 和 `tasks/T-46.md` 同步记录新范围。

### 验证

- `python scripts/check_offline.py`：退出码 0；Python `60/60`、Node `54/54`；golden、作息与语法检查通过。没有脱敏真实课表样本，真实样本对照按设计跳过。
- `python scripts/check_source_untouched.py`：退出码 0；My class 基线 `1e6f890`、hangyuantong 基线 `2c3b7b1` 匹配。
- `python scripts/check_privacy.py`：当前树 134 个文本文件扫描通过；工具明确提示未扫描 Git 历史，T-91 历史隐私审计仍未完成。
- `git diff --check`：通过，无 whitespace error；Git 对若干文件报告 LF 将按仓库规则转换为 CRLF 的提示。
- 未访问真实教务或学习通系统，未使用真实凭据，未做实体设备验证。

### 待用户处理

- 若要确认提醒/日历中的精确时刻，仍需用户逐行核对 `periods.json` 与作息原图；本次范围确认不代替时刻核验。
- 真实探针、T-U1 脱敏页面样本、学习通流程确认、T-80 手机扫码和发布验收仍依现有“待用户处理”清单执行；Codex 不代登录真实系统。

## 2026-11-25：T-02 实体 Android 离线预览冒烟测试

- 从当前 `main` 提交 `522a945` 重建 `dist/kege-preview.apk`；`python scripts/build_apk.py --clean` 通过签名、零权限和精确资源 allowlist 检查。APK 版本 `0.1.0-preview`，SHA-256：`8991A828CEE016F04163702DF9524D4FC66A9A24C3A9981E72104D72E6CA04BF`。
- 用户明确要求在已连接实体手机上安装。ADB 安装流程先停在手机厂商的第三方应用身份验证界面；未关闭验证、未绕过保护。随后包管理器确认 `com.kege.snut` 已安装，`adb pull` 设备 APK 与本地产物 SHA-256 完全一致。仅目标实体手机；未通过本次流程操作模拟器，未卸载或清除应用数据。
- 实机手动 smoke：启动今日页；进入整周，观察到教学第 1–10 节行；打开课程详情并返回；横向滑动查看周末并切换到下一教学周；打开设置后取消；强制停止后冷启动。前台均保持 `MainActivity`，最近日志未发现该应用的 fatal exception。页面明确标记离线样例/虚构课表，数据为合成样例。
- 没有登录、没有真实学校请求、没有读取账号或个人数据；未切换飞行模式/移动网络，避免改变手机网络状态。该结果是实体机 UI 冒烟，不等于 T-02 完整验收、真实课表验证或可发布认证；T-02 仍部分完成。

### 待用户处理

- 后续决定：用户明确不补做断网冷启动验证，本轮未改动网络开关。
## 2026-11-25：T-47 用户报告失败后的安全诊断增强

- 用户报告其本人在 PowerShell 运行探针，显示验证码图片提示，随后退出码为 1 并只显示通用失败。该现象不能判断验证码、认证、网络或课表阶段；未将其记为限流，也未确认真实课表读取成功。
- 未重跑真实探针，未读取 `samples/private/real/`、验证码图片或原始响应。没有真实脱敏样本证据。
- 修改 `scripts/real_probe.py`：对认证失败、认证/课表网络失败、课表获取/解析失败、安全边界拒绝及阶段内未知本地失败，输出固定类别提示和专用退出码；不输出异常文本、响应内容或凭据。仍保留验证码上限、节流和只读边界。
- `python -m unittest tests.test_real_probe -v`：20 项通过，全部使用合成数据；新增断言覆盖认证和课表网络错误的脱敏阶段提示。
- `python scripts/check_offline.py`：退出码 0；Python 62/62、Node 54/54。`python scripts/check_source_untouched.py`：通过。
- 下一步：待用户选择是否在稍后使用更新后的诊断版本再做一次只读尝试；本记录不代表真实登录或课表验收。


## 2026-11-25：T-47 安全拦截诊断细化

- 用户报告本人运行上版探针：保存验证码图片并输入后，输出“安全边界检查未通过”、退出码 9。记录为用户报告；由于该版本未输出拦截分支，不能判断认证是否完成、后续请求是否已发送，也没有课表读取成功证据。
- 未重跑探针，未读取凭据、验证码图片、原始响应或 `samples/private/real/` 内容；未由 Codex 访问真实学校系统。
- 静态复核发现退出码 9 可以来自多种白名单/方法/表单检查，也可能来自 POST 重定向保护。修改 `scripts/real_probe.py`，只增加固定类别和认证/课表粗阶段提示，不显示 URL、表单值、响应或异常文本；未放宽请求白名单、节流、请求上限或只读范围。
- 定向探针测试 24 项通过，全部为合成数据；覆盖安全原因分类、拦截时机无网络发送及脱敏阶段映射。`python scripts/check_offline.py`：Python 66/66、Node 54/54；`python scripts/check_source_untouched.py`：通过；`python -m py_compile scripts/real_probe.py tests/test_real_probe.py` 与 `git diff --check`：通过。

### 待用户处理

- T-47：当前修订版仅提供更细的固定诊断；是否稍后由用户本人再运行一次只读探针由用户决定。若运行，只需回报 CLI 固定提示和退出码；不要发送账号、密码、验证码、截图或原始页面。此前退出码 9 不可当作成功或失败登录结论。


## 2026-11-25：T-45 作息时刻确认与 T-44 日历导出

### 用户确认

- 用户确认 `web/data/periods.json` 中南、北校区的教学时刻准确。
- 起床、早操、早餐及第 11 行属于日常作息，不参与课程计算；日历导出只采用第 1–10 教学节次。

### T-44 实施

- 新增纯 JavaScript iCalendar 导出器：从本机课表快照读取位图周号，依学期起始周一计算事件日期，不对位图周次加一；按已选校区的季节从 `periods.json` 取大节时刻，时区为 `Asia/Shanghai`。
- 按大节聚合两节的映射，避免同一大节产生重复事件；UTF-8 行折叠、字段转义、隐私事件标记、边界周次和无效输入均有测试。日常行与越界第 11 节不进入事件。
- Web 端提供 `.ics` 下载；Android 预览与网络 mock 使用私有缓存 + `content://` `CalendarShareProvider`，通过系统分享菜单发出临时只读 URI。未申请日历读写权限；真实数据只在用户设备选择分享时离开应用。
- 导出处理在统一前端 `api()` 入口本地拦截，不进入学校请求、`NativeApi` 或 G1 HTTP transport。桌面预览与浏览器本地桥均允许加载导出脚本。
- T-43/A7 本机学期切换依赖此前已实现；T-50/T-52 尚未开工；T-51 等 T-60 用户提供脱敏考试样本。

### 定向验证

- `node --test tests/calendar_export.test.js tests/api_frontend_contract.test.js`：6/6 通过；覆盖周次偏移、校区时刻、周末日期、日常作息剔除、iCalendar 转义与 UTF-8 折行。
- `python -m unittest tests.test_calendar_share tests.test_bridge_local tests.test_network_builder -v`：20 项通过；`python -m unittest tests.test_real_probe -v`：24 项通过（更新了扫描器可识别的合成 fixture 前缀）。
- `python scripts/build_apk.py --clean`：首次因本 shell 未设置 `ANDROID_HOME` 未启动；设置 `JAVA_HOME=D:\AndroidDev\jdk-17`、`ANDROID_HOME=D:\AndroidDev\sdk` 后构建成功，APK 零权限且资源 allowlist 校验通过。
- `python scripts/build_network_apk.py --variant mock`：首次因 OpenSSL 未在 PATH 未启动；加入本机 Git 随附 OpenSSL 路径后构建成功，权限及资源边界校验通过，仅生成本地 mock 包，未安装或访问学校系统。
- 构建输出含 Android deprecated API 与 ZIP header 警告；签名验证和 APK 边界检查均成功。最终 SHA-256：离线预览 `610E73B1DF17396AC5A028BA9853802A5606378C0BAFD31427480D70059C9344`；网络 mock `71F708D9F91848FE63C906ACEB85132EFFCA0D4C1C9E41C7A705BF8D178CDE03`。
- `emulator-5558` 安装并启动离线 APK，今日页及导出按钮可见；点击导出后 Android 分享面板成功打开。临时 ADB root 仅用于读取应用私有缓存中的测试 `.ics`，随后已恢复普通 ADB。文件 4,814 字节、13 个事件；周次偏移与日期断言通过，首事件 `2026-11-23 08:00–09:50`（Asia/Shanghai），日常作息未导出。未选接收应用、未实际导入系统日历，故 importer 验收仍未完成；未触碰实体手机。
- `python scripts/check_offline.py`：退出码 0；Python `Ran 70 tests ... OK`，Node `59 pass / 0 fail`。`python scripts/check_source_untouched.py`：通过。`python scripts/check_native_bridge.py`：通过。
- `python scripts/check_privacy.py`：初次扫到 `tests/test_real_probe.py` 的两条非敏感合成探针测试值；改用 `fixture-` 前缀后当前树 138 个文本文件扫描通过。Git 历史未扫描，T-91 仍未完成。

### 待用户处理

- T-47 是否由用户本人自行重试本地修订版探针仍由用户决定；Codex 不访问真实系统。
- T-U1 教务脱敏页面样本、F1 学习通协议确认、T-80 手机扫码条件与 T-93 发布签名/同学验收仍待用户。
- T-44：使用预览的虚构课表将 `.ics` 导入支持导入的日历应用，推荐导入到单独的测试日历，核对第 1、3、4 周的工程制图日期和 `08:00–09:50` 时段（北京时间）。导出逻辑与模拟器分享已验证，实际导入仍待验收。


## 2026-11-25：实体 Android 14 安装与 T-44 系统分享验证

- 本轮仅使用用户连接的实体 Android 14 手机，不使用电脑模拟器；未访问真实教务/学习通系统，未读取或使用任何真实凭据。
- vivo 安装确认页在用户点击“继续安装”后自行消失；随后通过 ADB 将同一份 `dist/kege-preview.apk` 推送到设备并执行 `pm install -r -d`，设备返回 `Success`。包名 `com.kege.snut`、版本 `0.1.0-preview`，已安装 APK 拉回后的 SHA-256 与本地构建产物一致：`610E73B1DF17396AC5A028BA9853802A5606378C0BAFD31427480D70059C9344`。
- 实体机冷启动后课格页面正常显示，今日/整周视图可用；滚动至页脚后点击“导出日历 (.ics)”，系统 `ChooserActivity` 成功打开，分享预览显示 `kege-timetable.ics`，Intent 类型为 `text/calendar`。未选择接收应用、未发送文件、未导入系统日历。
- 本次验证确认 Android `content://` 分享链路能在实体机打开系统分享面板；不等同于系统日历 importer 验收。由于未选择接收端，T-44 的“实际导入日历后日期/时刻”仍待用户在手机上选一个测试日历应用完成。
- 验证后已返回课格主界面。未启用飞行模式，未执行断网冷启动验证，符合用户明确要求。


## 2026-11-25：T-44 补齐真机日历打开入口

- 上次 vivo 安装窗口消失后，ADB 虽返回 `Success`，但首次复查不到应用包；随后重装成功。后续改用标准非流式 ADB 安装更新版，返回 `Success`，并核对设备上 APK 的 SHA-256 与本地完全一致：`B15B0A94AB51F29B1309D4005AF29E6810378A1D2D58EB92FE68AA968FDB6C6A`。
- vivo 自带日历支持 `ACTION_VIEW` / `text/calendar`，不出现在 `ACTION_SEND` 分享列表。Android 导出现在提供“用日历应用打开”和“分享 .ics 文件”两个入口，均仅临时授予只读 `content://` 访问；浏览器仍直接下载。
- 实体手机上，vivo 日历成功解析从课格导出的虚构课表。导入预览中，工程制图第 1、3、4 周分别为 11 月 23 日、12 月 7 日、12 月 14 日，均为北京时间 08:00–09:50。更新后的分享分支也能打开系统分享面板并显示 `kege-timetable.ics`。未发送、未保存日历事件，未使用模拟器、未验证断网冷启动、未访问真实学校系统。
- 离线与网络 mock APK 签名和构建边界检查通过；Python 70/70、Node 59/59；只读源项目基线及当前树隐私扫描通过。

### 待用户处理

- T-44：若要完成写入验收，推荐由用户把虚构课表导入单独的本地测试日历（避免污染个人日程或产生云同步），保存后核对上述三项；本轮已验证导入预览，未写入。T-52 可独立推进。


## 2026-11-25：调整近期开发顺序

- 用户要求跳过 T-52 桌面小组件；本轮不实施，不记为完成，也不改变权威计划中的依赖。下一功能为 T-50 课前提醒。

### 待用户处理

- T-44：vivo 实体机已通过导入预览；下一步用虚构样例写入独立的本地测试日历，并检查保存后是否能找到“工程制图”（12 月 7 日，08:00–09:50，北京时间）。不要写入或同步到个人日历。


## 2026-11-25：T-44 系统日历写入验收完成

- 用户本人确认实体手机日历中能找到导入的样例课程，并明确报告验收成功。此前由 Codex 在实体手机上验证了导入预览；实际保存与查找是用户本人操作。
- T-44 与 T-45 前置依赖均已满足，转入 T-50 课前提醒。T-52 按用户要求暂跳过。

## 2026-11-25：T-50 课前提醒实现与实体机设置验证

- 提醒默认关闭，提前 15 分钟（可设 1–120 分钟）。从本机快照学期周一、真实教学周号与校区作息按北京时间排程，第 0 周及日常作息不参与，同一大节不会重复提醒。仅排下一次提醒，触发后再排下一次；已实现开机、系统时间变化、应用更新和精确权限授予后的重排。未授权不排程、不降级，账户退出清除提醒。
- 独立“课格 · 提醒测试”仅用固定虚构课表和南校区时刻，没有网络权限；普通离线预览仍无声明权限，T-04 仍无提醒权限或入口。网络 mock 只构建，未安装到实体机。
- vivo 实体 Android 14 已成功更新测试 APK（设备与本地 APK 的 SHA-256 相同）。已打开“设置 → 课前提醒”，实见默认关闭和 15 分钟；临时切换未保存的开关显示两个授权按钮，未发现已排的提醒，验证后开关恢复关闭。未授予权限、未调整系统时间、未重启、未验证断网冷启动。

### 待用户处理

- T-50 准时通知：打开“课格 · 提醒测试 → 设置 → 课前提醒”，本人允许通知和精确闹钟，启用并保存；锁屏等待设置页标出的北京时间，检查收到的通知时间及解锁后的课程内容是否与样例一致。固定样例不是实时校历，无需更改手机时间。
- T-50 重启恢复：首次准时通知验证后，选另一条即将到来的样例提醒，由本人在提醒前重启手机、解锁但不打开课格，确认仍能收到相应提醒。验收后可关闭提醒。两项均未完成前，T-50 不记为最终验收，T-51 与 T-72 不视为满足 T-50 前置依赖。

## 2026-11-25：T-50 实体机定时通知即时验证

- 用户已自行允许通知和精确闹钟并启用提醒。为不等待原样例日期，在 vivo 实体 Android 14 临时更新测试 APK：仅替换两个离线样例资源，原生代码、包名、签名及权限保持一致，不改手机时间。
- 系统精确闹钟排在北京时间 20:42；到点后从系统通知记录核对「课前提醒 · 虚构样例」及「20:57 虚构提醒测试课 · 测试教室」，用户本人同时确认看到了通知。完成本机样例的定时通知验证，无需等待 11 月 30 日再重复此项。
- 已恢复原提醒测试包并核对 SHA-256；原设置、权限均保留，原虚构课表下一条提醒已恢复至 11 月 30 日 14:15（北京时间）。未重启、未访问真实系统、未用模拟器。

### 待用户处理

- T-50 只剩重启恢复：可用另一条几分钟后的临时样例，由用户本人在触发前重启手机并解锁，但不要打开课格；确认仍收到通知后才记为通过。考试提醒仍另依赖 T-60 和脱敏考试样本。

## 2026-11-25：按用户决定取消开机自动排程

- 用户报告重启后没有收到通知，随后决定移除开机自动排程并跳过该验收。没有证据确认重启前另有一条即将触发的样例，不把这次报告写成已复现故障。
- 提醒测试和网络 mock 构建已移除开机广播权限与监听。原课前提醒、提前分钟数及通知权限逻辑保留；手机重启后手动打开课格可按本机课表重新安排。没有为此重启用户手机。T-50 按调整后的范围计为通过（此前实体机样例通知已确认）。T-52 仍按用户决定跳过。


## 2026-11-25：进入 T-60 考试安排取样准备

- 已编写 [T-U1 教务样本清单](T-U1-教务样本清单.md)，先收考试结果和对应学期选择两份最小结构，不增加真实请求、不假定教务字段。

### 待用户处理

- T-U1：按清单由用户本人保存脱敏考试安排/学期选择 HTML 至 Git 忽略的 `samples/private/`，只告知文件名；若校方未开放，告知「未开放」即可。收到安全样本后进行 T-U2 脱敏复核与 T-60 解析对照，再接 T-51 考试提醒。
- 若本学期考试尚未发布，上一学期的脱敏结果区与学期控件可作为结构样本。个人成绩统计与项目取样分开：由用户本人从成绩页导出，统计文件留在仓库外，项目不保存任何个人成绩。

## 2026-11-25：T-60 考试安排离线解析起步

- 用户提供浏览器保存的本地 HTML。考试结果与成绩明细位于各自保存目录的本地内容框架中；仅读取 HTML 文本，没有联网、没有执行网页代码，没有访问凭据。个人成绩统计单独存于仓库外，不记录个人内容或指标。
- 考试表的课名、考试类别、日期、时段、地点与考试情况已观察到。日期和时段可同为「时间未安排」；「考试情况」与时间状态不同，不当作考试分数或通过状态。该快照的可见选择器是考试类别和培养层次，未看到学期切换控件或确证的学期编号，不猜查询参数。
- 新增 Python 纯 HTML 解析基准、重造的虚构表结构和 golden；离线用原保存的考试内容框架核对行数及有日期/待安排分类，与独立读取结果一致。仓库样例不含原网页、真实课名、日期、座位号、身份信息或脚本。`/api/exams` 仍返回未实现，未接 Android/Web 页面。

### 待用户处理

- T-60 按学期查询尚缺可见证据：如果官方考试页确有学期入口，只需提供该控件的脱敏片段或说明页面如何切换，不需要重新提交考试结果或成绩。JavaScript 对照、查询契约及考试提醒尚未完成。

## T-60：考试安排跨语言离线对照

- JavaScript 同样按确认过的表头读取 HTML 文本，不打开页面、执行脚本或载入资源；无记录的有效空表与登录页、未知格式、多个匹配表或错误时间明确区分。只保留已知展示字段，不输出课程序号、座位和备注。
- 虚构样例与 Python golden 逐字段一致，覆盖待安排、未结束、到结束边界已结束（北京时间）及异常输入。用户提供的本地考试 HTML 也只在内存做逐字段对照，两端结果一致；没有打印明细或把原始 HTML、真实日期或个人数据写入仓库。
- `/api/exams` 仍未接入客户端或网络，考试提醒未启用。未从考试类别或培养层次的选项推断学期，未构造真实接口或访问学校。

### 待用户处理

- 若官方考试页支持切学期，只需说明入口或提供学期控件的脱敏片段；若没有入口，说明无法切换即可。不需要重新保存已有考试表或成绩。

## 2026-11-25：T-60 核对学年学期与考试批次

- 用户确认官方考试页的「学年学期」可选学年与学期，「考试批次」可切换期末考试和重修考试，两项互相独立。静态重查了本地保存的外壳及其两个内容框架：考试框架内「学年学期」关联只读显示框，展开控件容器中有「学年」与「学期」标签；「考试批次」旁的下拉框有「期末考试」「重修考试」两项。此前只数原生下拉框，漏看了学年学期控件；培养层次不是学期。
- 拟定课格查询按学年学期与批次分开表达，不把本地契约字段、枚举或课表学期 ID 当成教务请求参数。静态页面不能确认动态选项来源、筛选值映射或真实请求时机。未执行保存页脚本、未发教务请求；`/api/exams` 仍返回 `501 not_implemented`，考试提醒不接入。
- 回归检查通过：离线 Python 76 项、Node 主套件 64 项，源项目只读基线和当前树隐私扫描均通过；未扫描 Git 历史。

### 待用户处理

- T-60：已有结果表和两处筛选控件，无需重存。请用户本人各做一次单独切换，只手工记录是否自动刷新、请求方式、脱敏相对路径及各自改变的参数名（值以 A/B 替代）；没发新请求就记「没有新请求」。不用交整页、完整请求、考试/成绩明细、账号或会话信息。

## 2026-11-25：T-60 教务考试查询结构已补证

- 用户明确单次授权操作已登录的 Edge 考试安排页。仅做两次独立筛选查询：先选另一学期、点「切换学期」，再仅把考试批次从期末考试切到重修考试。前者选中学期时不发考试查询，后者选择批次后自动查询；两次考试请求均为同一只读表单 POST，均返回 HTTP 200，页面仍显示考试表头。
- 只保留相对路径、字段名、来源和变化关系，见 [教务只读端点证据](SCHOOL-ENDPOINTS.md)。未重新登录、未保存或导出完整请求、标识值、会话数据或考试明细。关闭了临时请求观察；浏览器保留在测试筛选，不为恢复初始筛选额外发送请求。本次例外不延续到后续任务。
- 上一节的筛选补证已完成，用户无需重复操作。下一步先用虚构表单完善模拟查询与学期／批次组合隔离测试；真实页面入口、完整动态选项映射、异常入口和 App 集成未验证。`/api/exams` 仍为 501，不提前启用考试提醒。

## 2026-11-25：教务浏览器只读调试授权更新

- 用户将先前一次性例外改为长期项目授权。Codex 可直接操作其本人已登录的浏览器，低频查看、筛选和调试项目范围内有权访问的真实教务数据；无需为常规只读操作逐次询问。此约定以[权威计划 §4.1](plan/04-Android移植计划书.md#41-边界与安全)为准。
- 仍由用户本人登录、处理验证码以及运行真实探针或设备联调；不读取凭据、不导出或复用会话、不重放、不进入学习通或第三方系统、不做教务写入。限流或安全拦截立即停止。自动测试仍只用 mock 与脱敏样本，仓库保持私有。
- 本轮只修改约定，未打开教务或发送真实请求，不改变考试查询实现和验收状态。

## 2026-11-25：T-60 考试安排离线预览已接入并完成真机检查

- 普通离线 APK 和本机 Web 预览新增课表右上角「考试」入口；可独立切换学年学期和期末／重修批次。显示北京时间、“已排定／待安排／已结束”，无考试与加载失败分开提示，可重试；虚构数据不写入联网构建或本地桥。
- ADB 已在实体 vivo Android 14 更新并核对应用包哈希；核对两学期 × 两批次：当前样例期末 3 项（覆盖三种时间状态）、当前重修 1 项、历史期末 1 项、历史重修无安排。Android 返回键可回课表，再进入保留筛选。没有用模拟器，没有做冷启动断网验证。
- 本机 Edge 回环验证桌面与窄屏深色布局、Tab 焦点、Esc 返回及模拟 503 后重试；普通 APK、提醒 APK 与网络 mock APK 均通过构建、签名和权限边界检查。网络 mock 首次因未找到 OpenSSL 失败，指定 Git 随附 OpenSSL 路径后通过。离线回归 Python 77 项、Node 主套件 68 项；源项目基线及当前树隐私检查通过，未扫描 Git 历史。
- 本轮没访问真实学校，不读取账号或考试明细；真正的 `/api/exams` 仍返回 `501 not_implemented`，不启用 T-51 考试提醒。下一步核对真实考试入口、动态学期和批次映射、空结果及登录失效形态，再用 mock 验证只读同步。

### 待用户处理

- 本轮无需操作。后续如需重新登录或做真实设备联调，由用户本人操作；本机离线样例与浏览器证据不替代真实 App 验收。

## 2026-11-25：T-60 本机补充考试时间与地点、教务入口复核

- 新版普通离线预览可在列表内时间或地点缺失的考试下「补充时间或地点」。单填地点也可保存；填写时间需要考试日期和开始时分，结束时分可选。可编辑、移除，按样例学期、批次与唯一考试项隔离，与原安排分开显示、仅存本机。未新增独立考试事项，不同步到教务、不排考试提醒。
- 用户刷新教务后，已在本人登录的 Edge 从「我的 → 我的考试」进入；单次只读切换重修，复核批次筛选和每条记录的“考试类别”可能不同，不能把类别当筛选校验。仅记录脱敏结构。未确认上游真实空结果、完整登录失效响应和动态学期映射；真实 `/api/exams` 仍未实现。
- 浏览器回环已验证自定义的保存、重载留存、编辑、移除、筛选隔离、校验错误、键盘及宽窄布局；普通 APK 构建、验签和权限检查通过。ADB 实体手机更新返回 `INSTALL_FAILED_ABORTED: User rejected permissions`，复查在机包还是上一版；未绕过或重试，不用模拟器，不做断网冷启动。

### 待用户处理

- 如进行新版实体机验收，推荐手机保持解锁，在下一次发起 ADB 更新时本人点系统「继续安装」；本轮未完成新版上机。不必再刷新教务来补本轮已确认的入口与批次证据。

## 2026-11-25：本机考试补充已通过实体手机补验

- 用户解锁后，用 USB ADB 非流式更新普通预览，系统返回 `Success`，已安装 APK 与本地产物 SHA-256 一致。上一节的新版安装待办已解除，不需要用户再操作。
- 实体手机用 Android 原生日期和时间控件为待安排样例录入日期、开始时间和地点，保存为“我的补充”；强制停止后重开仍保留。实测返回键取消编辑、修改地点、移除补充；最后移除了测试记录并保留原样例的“待安排”状态。仅为普通离线预览验收，未断网冷启、未使用模拟器，不涉及真实教务查询或考试提醒。

## 2026-11-25：T-60 只读查询回环联调

- 宿主侧回环模拟串起 `NativeApi` 的考试筛选和查询：使用页面提供的三个表单字段，核对响应范围，避免学期／批次串数据或以返回行的类别覆盖查询批次。模拟覆盖已查到、已知空表、未知结构、登录失效、限流、权限拒绝及退出后旧请求。模拟服务未打入任何 APK，真实考试接口仍为 `501`，手机上的离线预览与自定义补充不变。
- 已在用户登录的 Edge 复核学期面板控件，但触发展开后页面离开考试内容，尚未读到完整的动态学期选项映射；也无真实空表证据。继续使用模拟用例，不拿模拟结构当真实实现。

### 待用户处理

- 只为补动态映射：建议在教务「我的 → 我的考试」手动展开「学年学期」面板并停在那里，不用切换学期、不用再提供截图、数据或凭据；之后可只读检查面板结构。现在不需要手机操作。

## 2026-11-25：T-60 展开后核对学期选项

- 已完成上一节的手动展开补证，无需重复展开。已在本人登录的 Edge 只读核对考试表单：学年、学期使用各自的数字属性，表单另有隐藏 `semester.id`；展开状态不足以证明 UI 选项如何映射到实际提交值。未触发切换或发送新查询，未记录标识值或实际考试内容。
- 真实 `/api/exams` 仍不开放，继续保留已验收的离线考试和本机补充；不启用 T-51，不重装手机。学期映射、真实空结果及完整登录失效处理尚未验收，不能以回环结果替代。

### 待用户处理

- 本轮无需再操作。若后续专门补学期映射，推荐在本人已登录的教务页用官方控件做一次受控的学期切换，核对切换前后控件与实际提交字段的对应关系；不再重复只看展开状态，不提供参数值或凭据。真实空结果只在自然出现时补证，不遍历学期和批次寻找。

## 2026-11-25：T-60 只读学期点选复核

- 在本人已登录的考试页点选了一次同学年的另一学期。面板关闭后，页面最终仍显示原学期；观察到的异步查询未带学期字段，与此前的表单 `POST` 不同。因界面未保留另一个学期，未点「切换学期」按钮、不重复试探，不把该结果视作新学期查询或空表。
- 考试联网接口仍保持关闭，已有离线预览和本机考试补充不变；T-51 不提前启用。

### 待用户处理

- 本轮不需要重新展开面板、登录或操作手机。以后如需补证，只在官方页面能稳定选中一个过去学期时观察一次正式查询；只记录字段名和对应关系，不提交或转交真实标识值。若登录已失效，由用户本人处理后再继续。

## 2026-11-25：T-61 成绩表离线解析（首步）

- T-60 的学期点选未提供可靠映射，先推进不依赖教务会话的成绩解析。用用户已保存的成绩页核对表头，在 Python 和 JavaScript 实现只读解析：分开保留「总评」与「最终」，保留等级、空白、原样数字和同名多条记录；不输出课程代码或课程序号，不计算或推断成绩。未知表头、登录页和异常行不作为空成绩。
- 新增全虚构的成绩表样例及 Python golden。保存的真实成绩和考试结果框架仅在本机内存完成两端逐字段对照，结果一致；未记录或复制个人内容。共享 HTML 表格读取器不执行页面代码或联网，原有考试解析/预览继续通过回归。
- 离线总回归 Python 82 项、Node 主套件 85 项。普通预览 APK 初次缺 `ANDROID_HOME` 未构建；按项目说明设置 SDK/JDK 后，普通预览及网络 mock APK 均构建、验签并通过资源与权限边界检查，构建工具有 ZIP 警告但未阻断。没有更新或测试手机上的安装包。
- 这一步不新增成绩界面，不把成绩解析器或成绩数据打进 APK；真实 `/api/grades` 和 `/api/exams` 继续返回 `501`。后续可先做成绩离线预览与学期筛选，独立于 T-60 的真实查询补证。

### 待用户处理

- 无。无需提供更多成绩、凭据或操作手机。

## 2026-11-27：T-61 成绩离线预览

- 离线预览课表右上新增「成绩」，按独立的样例学期切换（3 条、1 条、空结果）。逐条显示课程名、课程类别、学分、总评、最终成绩和绩点；缺失成绩显示「未提供」，不与原值 0 混淆。只读取打包的虚构表，不缓存个人成绩或调用教务；联网构建和本地桥不加载成绩样例模块，`/api/grades` 与真实 `/api/exams` 仍为 `501`。
- 通过本机 Edge 回环验收桌面浅色、320px 窄屏深色、两个有数据学期和空学期、模拟 503 后重试、Esc 返回焦点以及考试页回归。离线测试 Python 82 项、Node 主套件 87 项；源项目基线与当前树隐私检查通过（不含 Git 历史）。普通 APK 和网络 mock APK 已构建、验签及校验资源和权限，仅向 USB 实体手机发起普通预览更新；未用模拟器，未做冷启动断网验证。
- 手机端已出现 Android 安装确认，最近一次检查时仍在等待，已安装包哈希尚未更新。不能把浏览器验证当作真机验收。

### 待用户处理

- 在手机上的系统弹窗点「继续安装」。安装完成后，用 USB ADB 核对在机包并验收「成绩」入口、三个学期、返回键以及考试入口；无需登录教务。

## 2026-11-27：T-61 成绩离线预览通过 USB 真机验收

- 用户确认安装后，核对 vivo 实体机在装 APK 的 SHA-256 与本地普通预览包一致。用原生学期选择器切换三个学期，分别显示 3 条、1 条和「此样例学期暂无成绩记录」。确认总评与最终分开、缺失总评显示「未提供」、零绩点仍显示为零。
- Android 返回键能回课表，随后可正常进入考试页；未改动本机考试补充。仅验证虚构数据，不登录教务，不用模拟器，不做冷启动断网验证。上一节的安装确认待办已解除；真实成绩和考试同步仍未接入。

## 2026-11-27：T-61 成绩学期查询浏览器补证

- 在用户已登录的 Edge 通过「我的成绩」进行一次历史学期只读查询，观察到学期表单 POST 后接成绩结果 GET，两个请求使用同一个所选学期值，最终可见记录属于选定学期。仅记录字段名、相等关系和结果结构，未保存个人内容或会话信息。详细见「教务只读端点证据」。
- 成功路径已确认一个学期；真实空表、登录失效及其他项目仍未验证。下一步先在本机回环模拟验证两段请求、学期隔离、异常不误报空成绩；不接真实网络，保留 `/api/grades` 返回 `501`。

### 待用户处理

- 无需提供成绩、登录信息或操作手机。真实空表与认证失效后续只在自然出现时补证，不刻意遍历或触发。


## 2026-11-27：T-61 成绩两段查询本机回环模拟

- 新增仅供宿主机测试用的成绩查询模块：按虚构学期目录在显式 IPv4 回环地址完成 POST → GET，两段按相同的虚构上游学期值发送。先核对模拟响应范围，再用现有解析器校验结果表与行所属学期。模拟响应标记不是实际教务契约，不用于真实查询。
- 新增 21 项 Node 测试：两个有数据的学期、合法空表、切回原学期、错误范围或跨学期行、未知表头、认证失效、权限拒绝、限流、上游失败及超大响应。失败不回退为空成绩，不跟随重定向、不重试；切换学期或主动清理会使旧请求失效。
- `check_offline.py`：Python 82 项、Node 主套件 108 项、独立 golden 对照 1 项均通过。预览服务和本地桥不提供模拟器资源；原生 API、预览服务和本地桥的 `/api/grades` 均保持 `501`。核对普通预览和网络 mock 的打包白名单及现有 APK，均不含该模块；首次独立检查因脚本模块搜索路径未设置失败，补上路径后通过。未重建、未安装 APK，未访问真实教务。
- `check_source_untouched.py` 的源项目与参考项目基线匹配；`check_privacy.py` 当前树扫描通过（不含历史）；`git diff --check` 通过。T-61 联网未完成；真实空表和会话失效仍缺证据。

### 待用户处理

- 当前无。真实空表与会话失效等到正常使用时再补证；不故意触发，也不让 App 把未知响应当作空成绩。


## 2026-11-27：T-62a 个人信息只读页 — 待核对页面结构

- T-62 按页实施，从 T-62a「个人信息」开始。仓库未找到该页已核实的脱敏结构；`GET /api/profile` 仍为 `501`，不猜菜单、上游路径、页面字段或解析规则。
- 取样仅核对页面标题、区块标题、字段标签和标签与值的布局关系；不导出整页、截图或网络响应，不记录真实姓名、学号、联系方式及其他个人值。确认结构后用纯虚构值制作样例，通过解析对照后再做离线界面；未知结构或登录页不当作空资料，不添加编辑、保存或提交入口。

### 待用户处理

- 打开已登录的教务系统内「个人信息」页面。只需打开页面，不用发账号、截图或填写任何资料。若正常菜单里没有此入口，先记录未见，不猜测或直连路径。


## 2026-11-27：T-62a 已核对「我的账户」结构，新增离线解析

- 用户已打开账户页，前一节的取样待办解除。已在正常登录浏览器中核对「基本信息」表的字段标签与位置；未打开密码修改入口、未保存个人字段值或网络材料。页面只证实账户概况，不能当作学籍资料。
- 用虚构 HTML 新增 Python / JavaScript 解析与 golden 对照，仅允许姓名、账户状态和有效期限进入输出。两端均区分空值与未知、重复、残缺或过大页面。不挂载浏览器脚本或打包个人信息模块，不新增读写账户请求；`/api/profile` 仍返回 `501`，离线界面尚未做。

- 全量离线回归通过：Python 85 项、Node 主套件 111 项、独立 golden 对照 1 项；源项目与参考项目基线、当前树隐私和差异检查通过（不含 Git 历史）。

### 待用户处理

- 无。下一步用虚构样例做只读预览，不需要再打开教务页或提供个人资料。


## 2026-11-27：T-62a「我的账户」离线预览

- 普通离线版在「设置」新增可展开的「我的账户」，明确标注离线样例，只显示虚构的姓名、账户状态和有效期限，不发请求、不保存账户信息，没有编辑或提交入口。样例展示值与 Python／JS 的 golden 对照；本地桥和联网包裁去整个区块，`/api/profile` 仍为 `501`。
- 本机浏览器实测 1280×720 与 320×560：资料无横向溢出，窄屏弹窗内可滚动到全部字段和按钮；Tab 能到达入口，Enter 可展开，Esc 可关闭设置并返回焦点，重开默认折叠。设计检测报告既有样式告警，未修改无关课表视觉。
- 离线回归 Python 86、Node 主套件 111、独立 golden 对照 1 项通过；源／参考项目基线、当前工作树隐私扫描和 Git 差异通过（不含历史）。普通预览和网络 mock APK 构建、验签及资源／权限检查通过，构建输出既有 ZIP header mismatch 警告；确认只有普通离线包包含预览区块。
- 仅对 USB 实体手机尝试安装普通预览 APK，ADB 返回 `INSTALL_FAILED_ABORTED: User rejected permissions`；未安装新版、未做真机界面验收。未用模拟器、未做冷启动断网验证、未访问真实教务。

### 待用户处理

- 如需真机验收，在愿意重试时解锁手机并留意系统安装确认；不绕过系统拒绝或反复弹窗。浏览器验收及离线回归不依赖此步骤。


## 2026-11-27：T-62a「我的账户」通过 USB 真机验收

- 用户解锁后，通过 `adb -d install -r --no-streaming` 更新普通离线预览包，返回 `Success`，在装 APK 的 SHA-256 与本地 `dist/kege-preview.apk` 一致。前一节的安装确认待办解除。
- 在 USB vivo 实体机打开课表底部「设置 → 我的账户」，展开后确认显示虚构的姓名、账户状态和「有效期限：未提供」；按 Android 返回键能关闭设置、回到课表。仅普通离线预览，不访问真实教务，未用模拟器，未做断网冷启动验证。
- 账户页的离线预览已验收；联网仍未实现。下一项为 T-62b「培养方案」的最小脱敏结构核对，先核实页面是否开放，不猜接口。


## 2026-11-27：取消 T-62b，接续 T-62c「选课」只读

- 用户明确取消培养方案；已同步计划及 API 契约，`/api/plan` 保留原 501 占位，不取样、不开发页面或接口。
- 接续 T-62c，仅确认学校是否提供「已选课程／选课结果」等只读查询。仓库目前无该页脱敏结构，不猜路径、字段或刷新方式；仅在结构确认后，用虚构课名和记录制作离线样例。`/api/elect` 继续返回 501，不触发选课、退课、确认或提交。

### 待用户处理

- 如教务菜单有「已选课程」或「选课结果」这类只读页，打开后告知即可。若只看到可操作的选课入口，先不要提交，不用提供账号、截图或课程明细。


## 2026-11-27：取消 T-62c，盘点剩余范围

- 用户明确取消「选课结果」，前一节的取样待办解除。`/api/elect` 与已取消的 `/api/plan` 均保留 501 占位；不取样、不开发、不访问选课系统。桌面小组件、开机自动排程、断网冷启动验证仍不列入本轮。
- 按用户可见功能分组，仍有 12 项未完成：已有离线预览但未联网的考试安排、成绩、我的账户（3）；未开发的评教、免听、免修只读展示（3），考试提醒（1），学习通作业待办、课表标记、后台定时刷新（3），检查更新、关于页在线联系信息（2）。学习通仅有协议草案，T-71 的作业和考试标记按一项计。
- 另有两个已具备实现或模拟基础、但缺真实端到端验收的模块：App 教务登录与真实课表同步及其关联流程（课前提醒只验过样例），手机浏览器通过本地桥扫码与看课表。发布另有 T-90 至 T-93 四项收尾：最终回归、隐私合规、文档验收、正式签名及同学真机验收。取样和脱敏作为各功能前置，不重复计数。

### 待用户处理

- 当前不要求打开选课页。余项盘点后再决定优先级；未主动启动新的教务浏览器操作。


## 2026-11-27：优先准备 T-47 真实课表复测

- 先补齐真实课表验证，不扩展教务新页面。旧版退出 9 仍无可定性的阶段证据；未访问学校、未读取凭据或私有样本，也未放宽 TLS、请求白名单、限速或验证码规则。
- 探针自动产出的对照样本和 golden 移到 Git 忽略的 `samples/private/comparison/`，不自动写入契约目录。CLI 仅输出固定对照状态：一致退出 0、不一致退出 11、缺可用样本退出 10；不再把没有对照结果的读数写成完成，也不拿旧响应冒充本轮结果。T-47 桌面探针与 App 真实同步验收分开。

- 定向探针 27 项、完整离线回归 Python 89 / Node 111 项及独立对照 1 项通过；源和参考项目基线、当前树隐私与差异检查通过（不含历史）。

### 待用户处理

- 按「T-47 真实课表只读复测」说明由本人手动运行一次；只回报固定提示和退出码。若安全检查或限流阻止，停在该轮，不回传验证码、账号、响应或私有文件。


## 2026-11-27：T-47 用户复测在认证网络阶段停止

- 用户报告验证码图片保存后，出现「认证阶段网络请求失败；本轮已停止，未自动重试」，退出 7。程序没有进入课表读取阶段。该输出不证实验证码错误、认证成功或失败，也无法定位提交与教务会话跳转之间的具体请求。不把先前的退出 9 与本轮混为同一原因。
- 新增固定诊断类别，尽可能区分认证表单、教务会话跳转、课表请求与 TLS／超时／连接异常等；不输出 URL、请求体、票据、异常原文或响应。退出码仍为 7；未扩大网络白名单、未关闭证书校验、未增加重试。没有再次连接真实学校、读取私有文件或操作设备。

- 定向探针测试 28 项、全量离线 Python 90 项、Node 111 项及独立对照 1 项通过；源和参考基线、当前树隐私（不含历史）和差异检查通过。

### 待用户处理

- 本轮已停止，不连续重试。若随后决定复测，由用户本人按 T-47 说明运行一次，仅回报含括号内分类的固定提示及退出码。

## 2026-11-27：T-47 两轮真实课表复测后暂停

- 用户报告两轮均已保存验证码图片并进入不回显的验证码输入提示。第一轮在认证阶段以网络异常退出 `7`，未自动重试；该输出没有细分分类，无法确认具体网络故障或探针版本。
- 第二轮（最新）在认证阶段以 `GET 目标不在只读白名单` 退出 `9`。探针在发送前拦截了该 GET；现有固定提示无法辨认目标或跳转来源，不能据此判定认证成功、账号密码错误或验证码错误。两轮均无课表读取成功证据，桌面探针和 Android 真实课表同步仍未验收。
- 本轮只更新验收记录，不改变探针、白名单、TLS 校验或重试策略。后续优先用合成响应离线核对跳转与请求拦截，未确认用途的路径不放行；继续推进不依赖真实教务的任务。

### 待用户处理

- 暂停 T-47 真实探针复测，暂时无需操作或提供材料；这条记录替代上一节的重试提示。不回传凭据、验证码、完整 URL、原始响应或截图。

## 2026-11-27：T-47 离线验证认证跳转拦截诊断

- 沿用 My Class 已记录的 `/ssoLogin.action` 回调对照，不重新读取或修改源项目。探针退出 `9` 时，若拦截发生在重定向请求发送前，追加固定的上一跳步骤标签；不显示目标地址、查询参数、票据、凭据或响应，非重定向不标为跳转。白名单、TLS、限速、请求上限和重试策略均未修改。
- 用模拟 HTTP 适配器响应验证两条 302 链：提交认证表单后下一跳被拦；先到已批准的 SSO 回调、再被下一跳拦截。两种均退出 `9`，被拦 GET 不进入底层传输或请求计数，后续直接请求不继承跳转标签。模拟不证明学校实际选择了哪条跳转，也不证明登录或读取课表成功。

### 待用户处理

- 仍暂停真实探针复测；目前无需输入验证码、重跑或提供材料。不因离线结果放行未知路径。

## 2026-11-27：T-81 检查更新的离线校验

- T-47 仍暂停真实复测。推进独立的 T-81：新增未集成到 APK 的纯 Java 校验，候选版本号必须高于已装版本；APK URL 必须是预先配置的精确主机名、HTTPS 默认端口，不含用户信息、查询串或片段。没有预置下载域名。
- 对输入流限量计算 SHA-256，拒绝空文件、损坏或截断内容、无效哈希和超限文件，读取 I/O 异常不能成为有效结果。通过虚构域名与字节在宿主机覆盖这些路径；不联网、不下载、不调用安装器、不变更任何 Manifest 权限，不改变现有 APK。
- T-81 尚未完成。接入前需确定私有分发方案：不使仓库公开、不在 App 嵌入仓库凭据。之后才能接真实 `version.json` 和下载；应核对包名、版本号和签名链，安装器只能接收已核验的同一份应用私有暂存文件。仅匹配清单里的哈希不能证明 APK 发行者身份；有未知项不得进入安装。

### 待用户处理

- 当前无需操作或提供凭据。上线更新源前才需确认发布与信任配置；真实教务复测仍暂停。

## 2026-11-27：T-81 虚构清单到 APK 内容校验

- 新增未打包的清单校验：输入是已解码的五个字段 `version`、`code`、`sha256`、`apk`、`notes`。字段缺失、多余、类型错误或超限，以及不可信下载地址或无效哈希均拒绝；合法同版和旧版不生成候选。候选绑定清单中的哈希，后续即使原字段被修改也不能改变候选的校验值。
- 宿主机用虚构清单和字节验证新版本选择、错误清单拒绝以及内容比对。通过哈希只说明字节与清单匹配，不验证 APK 包名或签名，不能启动安装。未实现原始 JSON 解码、网络下载或 Android 安装流程；未增加权限或制作 APK。后续 JSON 解码需在进入该校验前限制响应字节数、拒绝重复键，并严格检查字段类型。
- 私有分发建议：首版先由维护者从可信渠道手动分发签名 APK；需要联网更新时，在选定的独立 HTTPS 分发源上托管清单及包，仓库继续私有，App 不持有 GitHub 仓库凭据。分发源与访问方式尚未决定，不为本任务部署服务。

### 待用户处理

- 当前无需操作。真实教务复测仍暂停；更新分发源启用前再确认。

## 2026-11-27：T-47 具备一次诊断性复测条件

- 用合成登录页、验证码图片和 302 响应走通桌面 CLI：从获取登录页到人工验证码提示，再到 SSO 回调后下一跳被拦。验证保留 TLS 校验，未批准的 GET 未送到底层传输，不读取课表、不产生对照样本；输出退出 `9` 和固定来源提示，不输出敏感字段。探针行为与白名单未修改。
- 可以诊断性复测一次，不依赖 T-81。该测试不能确认真实学校的跳转，也不能预判成功；不因此将 T-47 或 Android 真机同步标为已验收。

### 待用户处理

- 在本机教务网页正常可用且方便时，用当前 `main` 的探针按「T-47 真实课表只读复测」本人操作一次。仅回报终端固定提示和退出码；再次拦截、网络失败或限流时停止，不连续重跑，不提供截图、凭据、验证码或原始响应。这条记录替代此前暂停复测的提示。

## 2026-11-27：T-47 用户复测定位到 SSO 回调后的拦截

- 用户本人完成了一轮诊断性复测：出现验证码提示，随后终端报告「教务会话跳转返回的下一跳：GET 目标不在只读白名单」，退出 `9`。根据固定分类，探针已收到教务 SSO 回调的重定向响应，但其指向的下一跳 GET 在发送前被阻止。这不是回调本身被拦；提示未识别下一跳的用途，也不能判定认证成功、验证码正确或课表可读。
- 本轮只记用户报告，未运行探针、读取凭据/私有响应或修改白名单。后续需从独立证据确认该跳转是否为官方只读流程所需；如需浏览器核对，仅在正常使用期间、按既定授权做最小脱敏核对，不能猜地址或重放会话。无证据则保持 T-47 阻塞，桌面和 Android 同步均不标为验收。

### 待用户处理

- 上一节的单轮诊断待办已完成。先不重跑，无需提供验证码、截图、完整 URL 或响应。

## 2026-11-27：T-47 复核现有证据与探针请求边界

- 核对了仓库中的 My Class 只读对照记录、端点记录和回环 fixture。已有记录确认 SSO 回调路径，不能证明官网正常登录之后的下一跳；模拟回调的响应不是官网证据。未访问教务、读取私有样本或修改路径白名单。
- 加固探针：已批准主机与路径仍需使用 HTTP/HTTPS 对应的默认端口，地址不能带认证信息；非默认端口或这类地址在底层传输和请求计数之前拒绝。合成测试覆盖认证和教务主机的拒绝路径与现有默认端口。认证主机既有的 HTTPS 升级行为不变；这项收紧不解决教务服务的既有 HTTP 风险，也不是上轮退出 `9` 的修复。

### 待用户处理

- 继续暂停真实探针复测，无需重跑或提供材料。只有在用户日常正常使用官网时才有机会补证回调后页面用途；没有独立证据就不加放行路径，继续不依赖真实教务的工作。

## 2026-11-27：T-81 原始 version.json 严格离线解析

- 新增未随 APK 打包的原始清单入口，将最多 48 KiB 的 UTF-8 `version.json` 解码后交给已有候选版本与 SHA-256 校验。拒绝重复字段（包括使用 Unicode 转义拼出相同键名）、非法 UTF-8、无效转义、孤立代理字符、尾随内容及错误类型。版本号 `code` 必须是正整数，不能以字符串、小数或科学计数法代替；继续校验字段长度、HTTPS 下载地址和主机。
- 源码测试覆盖中文及 Unicode 转义、合法候选与已装同版本、恶意或破损的合成清单、超大输入以及候选所绑定的哈希。未接下载端点、未读真实清单、不变更安装权限。未来网络层仍须在读取响应时限量，不能先无界缓存再调用解码器。
- T-81 未完成：真实分发源尚未确定；下载后还须验证 APK 包名、版本号和签名，才能考虑接入安装器。

### 待用户处理

- 当前无需操作。T-47 的真实教务复测继续暂停，保持原白名单。

## 2026-11-27：T-81 APK 身份核对

- 增加未打包的 Android APK 身份核对组件，使用系统 `PackageManager` 读取已安装应用与候选归档的包名、完整版本号和签名信息。要求包名相同、候选归档版本精确等于清单且高于已装版本，且双方当前唯一签名证书完全一致。缺失/无法读取的元数据、多签名及不同当前证书拒绝；本阶段不支持自动签名轮换。
- 宿主机用合成数据覆盖匹配、错误包名/证书、版本不符、版本号截断和空签名；Android 读取组件通过 SDK 34 编译。未在手机上解析实际 APK，未验证 Android 安装器行为，不挂载入口、不加权限、不下载或安装。
- 下一步将身份核对与 SHA-256 检查绑定到同一份应用私有暂存文件，并验证错误状态不会交给安装器；真实分发源仍未配置。

### 待用户处理

- 暂无。真实教务复测继续暂停；本轮未操作手机。

## 2026-11-27：T-81 同一私有暂存文件完成双重校验

- 新增未随 APK 打包的暂存流程：Android 入口只使用应用内部缓存目录，生成唯一文件名；限量保存候选流后，先对该文件核对清单 SHA-256，再把同一文件交给 Android APK 身份核对。任一校验失败不返回文件句柄；按正常文件系统行为删除失败或中断的临时文件。成功句柄关闭时清理文件，尚无跨进程托管和进程异常退出后的清理机制。
- 宿主机通过合成内容验证哈希不符/超限/空内容不能进入身份核对、身份不符不返回可用文件、读流中断清理，以及成功时句柄指向同一个私有暂存文件。Android 入口通过 SDK 34 编译；没有联网、操作设备或调用系统安装器，不声称真机验收。
- 后续接安装需限定 Provider 仅公开已验证的单个文件，通过只读 URI 临时授权，文件不得重写或移位，并明确授权撤销与完成/异常清理时机。当前没有 Provider、安装权限或真实分发源。

### 待用户处理

- 暂无。真实教务复测继续暂停；无需打开终端或连接手机。

## 2026-11-27：T-81 已验证更新包的临时只读交接原型

- 新增未注册、未打包的 `ApkProvider` 和进程内交接登记：只收已通过哈希及身份核对的暂存句柄，一次只允许一份，URI 使用随机标识，不包含或映射任意路径。Provider 若未来注册，要求不可导出、启用 URI 授权且与交接代码在同进程；只打开读取模式，不支持写入。
- 使用单调时钟限制新读取在 2 分钟内；显式关闭会先移除登记，再撤销只读 URI 授权并清理暂存文件。到期拒绝新读取，但本阶段尚未接自动超时清理、安装取消或完成回调，也不能撤回接收方已打开的文件描述符。
- 宿主机测试覆盖未知标识、有效期边界、重复交接拒绝、撤销与清理，Android 组件通过 SDK 34 编译；回归检查现有 Manifest 没注册 Provider、没申请安装权限。没有发出授权、调用系统安装器、打包或在手机上运行。后续需在独立测试构建内验证授权范围和安装/取消清理，正式分发源仍未配置。

### 待用户处理

- 暂无。本轮不用操作手机；真实教务复测继续暂停。

## 2026-11-27：T-81 独立离线更新测试包

- `build_update_demo.py` 构建同一独立包名的 v1 / v2；v1 内含 v2 和虚构清单。每次构建用同一临时测试密钥签这对 APK，检查包名、版本、声明的权限、两包签名证书、内嵌 v2 和清单哈希。测试包没有网络权限，不替换其他课格构建；不同构建批次的测试包不要混用，密钥不保留。
- 测试 Activity 需要用户确认才暂存、校验和打开系统安装器，URI 只带只读授权，不申请持久授权。取消或安装器返回、Activity 销毁、两分钟超时均进入关闭与清理；应用被系统杀死时仍不能保证回调或清理。现有预览 Manifest 无安装权限和该 Provider。
- 仅在宿主机生成并核验 APK，未连手机或验证系统授权与安装结果。测试产物为 `dist/kege-update-demo-v1.apk` 和 `dist/kege-update-demo-v2.apk`，不提交 Git、不做正式发行。T-81 尚未验收；真实分发源仍未配置。

### 待用户处理

- 之后若进行真机验收，只在 USB 实体机安装 v1、使用系统弹窗先取消一次、再从 v1 触发更新至 v2，核对测试包版本。不要直接装 v2 当作安装器链路验证。系统如要求允许未知应用，由用户本人决定是否仅针对测试包临时授权，测试后撤销。当前尚未要求操作；T-47 仍暂停。

## 2026-11-27：T-81 USB 实体机已装 v1，待确认测试包安装权限

- 通过 `adb -d` 仅对 USB vivo 实体机做非流式安装，系统确认后 ADB 返回 `Success`。核对独立测试包 `versionCode=1`，在机 `base.apk` 的 SHA-256 与本地 v1 一致，并从 ADB 启动测试 Activity。未安装 v2、未操作模拟器、未改其他课格包或连接真实系统。
- 安装测试包的系统权限仍是默认状态；仅打开该测试包的「安装未知应用」设置，不代用户开启。还未打开应用内系统安装流程，取消和 v1 → v2 均待实机验证。

### 待用户处理

- 如愿继续，在手机设置中仅为「课格更新测试（离线）」临时打开「允许来自此来源的应用」并告知；测试后撤销。如设置页未显示该应用，不打开其他应用的权限。不要直接安装 v2。

## 2026-11-27：T-81 独立离线更新从 v1 升到 v2

- 用户本人临时授予测试包「安装未知应用」权限。先确认 USB vivo 实体机为 v1，再从测试 Activity 发起更新：系统安装器读出内嵌 v2 的名称、文件尺寸和版本，显示厂商正常风险检查/安装确认界面。未用 ADB 安装 v2，未操作模拟器或正式课格包。
- 执行返回操作后查询时，系统已报告 `versionCode=2`，在机 `base.apk` 的 SHA-256 与本地/内嵌 v2 一致；安装器来源为 `com.android.packageinstaller`，启动也显示 v2。已验证独立测试变体的应用内升级成功；没有观察到“取消后仍是 v1”，不推断期间点击，不将取消、超时或暂存清理标为已验收。不降级、不卸载测试包。真实更新源未接入；T-47 仍暂停。

### 待用户处理

- 已打开同一测试应用的安装权限设置页；测试升级完成后请本人关闭「允许来自此来源的应用」。如之后需单独验证取消分支，须重新准备 v1 并先确认是否移除当前独立测试包，不动正式课格预览和数据。

## 2026-11-27：T-81 更新暂存文件的异常退出恢复

- 新构建的更新测试应用在内部缓存使用专用暂存目录；应用进程启动且尚无活动交接时，仅清理该目录内符合生成命名的普通文件，不跟随链接、不清理其他缓存。暂存目录异常或清理失败时不发起新交接。宿主机验证异常退出遗留文件可清理、重复清理安全，其他文件和目录保持原样。
- Android 组件通过 SDK 34 编译；本轮没有重建、重签或重装已用于验收的 v1/v2，设备仍是之前的 v2。这不是取消、超时或异常退出清理的真机验收，不改动正式预览包。真实教务复测继续暂停。

### 待用户处理

- USB 只读核对时，独立测试包的临时「安装未知应用」权限仍为 `allow`。如无后续即时安装测试，请仅为「课格更新测试（离线）」关闭该权限；未代改系统设置。

## 2026-11-27：T-82 关于页联系方式离线校验

- 先完成不依赖 T-81 正式分发源的离线部分：拟定 `about.json` 仅有可选 `contact`，有效时包含显示文本 `label` 和 HTTPS 链接 `url`；缺省、`null` 或两值均为空时隐藏整块。结构错误不是空配置，调用方不能当作有效联系方式。模块不挂网页、不打包，不包含真实联系方式或默认主机。
- 核对配置来源 `about.json` 和联系方式链接均匹配调用方预设的精确 HTTPS 主机，只允许默认端口，不接受用户信息、查询串、片段或类似域名，严格限制输入大小和 UTF-8。Node 虚构测试覆盖空配置、不安全地址、错误结构、坏编码和超限。未来接入仍须限量读取响应、拒绝未授权重定向，显示文本按纯文本渲染；未配置网络、链接打开或关于页界面。

- 首次当前树隐私扫描将测试中的虚构邮箱判为命中；将该用例改为无需邮箱的 `mailto:` 协议拒绝测试，重跑定向与隐私检查。

### 待用户处理

- 真机只读核对时，独立更新测试包的临时安装权限仍开启，请仅为该测试包关闭。没有修改手机设置；T-47 继续暂停。

## 2026-11-27：T-82 关于页联系方式离线预览

- 在离线 APK 和回环预览的「设置」加入「关于 · 离线样例」。默认隐藏；通过校验时用纯文本展示虚构标签，缺省、空值、无效配置或白名单外链接时隐藏整块，并清除上次的标签。虚构地址仅供校验，不发出请求、不生成链接。联网 APK 和本地桥均剥离预览区块及脚本。
- 验证有效、无效、由有效切换至空值及校验模块缺失的行为；回环资源可用，桥接路由拒绝提供预览脚本。首次构建缺少 `JAVA_HOME`，设置本机 JDK 17 和 SDK 路径后重建成功，APK 签名、零权限及资源白名单检查通过；未安装或在真机验收本版。
- 全量离线回归通过（Python 97 项、Node 118 项及独立对照 1 项）；源与参考项目基线、当前树隐私扫描及 Git 差异检查通过。
- T-82 的正式 `about.json` 获取及联系方式跳转仍未接入，须有获准的生产 HTTPS 主机后再验证；不使用虚构域名作为默认分发源。T-47 继续暂停，未访问真实教务。

### 待用户处理

- 若之前的权限尚未撤销，请仅为「课格更新测试（离线）」关闭临时的「允许来自此来源的应用」。本轮未操作手机，未复查权限状态。

## 2026-11-27：T-91/T-92 发布前隐私与文档复核

- 用户已关闭独立更新测试包的临时安装权限；通过 USB `adb -d` 只读核对为 `deny`。上文相关「待用户处理」已完成；未安装 APK、未修改手机设置。
- 增加只读的本地 Git 历史扫描（不抓取远端，不输出值）与六个源 Manifest 的权限、导出、备份回归。修正当前树扫描误排除 `web/data/` 的问题。当前树扫描通过；历史扫描按设计退出 1：上线前仍有共同作者尾注及历史测试文件候选要复核，另有二进制、身份头和任意姓名等覆盖缺口。详见 `docs/RELEASE-AUDIT.md`，未重写历史，不标记 T-91 已验收。
- 更新 README、隐私、安全和发行说明，确认测试包与正式发行边界，记录依赖许可初步盘点。T-92 仍需独立新人按 README 限时构建验收；T-47 继续暂停，本轮没有真实教务请求或正式发布。
- 验证：全量离线回归通过（Python 100 项、Node 118 项、独立对照 1 项），源/参考项目基线、当前树隐私及 Git 差异检查通过。历史候选单列，不计为发布验收通过。

## 2026-11-27：联网课表刷新拒绝未经证实的空响应

- Android 联网会话不再把任意 HTTP 200 文本交给宽松解析器后直接保存。要求响应有可识别的课表结构并至少解析出一条课程；登录页、错误页、损坏数据以及尚未获得真实证据的空表返回 `INVALID_UPSTREAM_DATA`，不保存新快照、不自动重试。已有同学期快照时按原机制显示旧缓存，保留原课程和更新时间。离线样例的空课表解析不变。
- 本地合成请求覆盖合法课表刷新、错误页/登录页、损坏结构、空样例及旧缓存保持；不证明真实学校课表结构已得到确认。未运行真实探针、未访问教务或操作手机，白名单、TLS 和请求限速不变。T-47 仍暂停，复测条件见 `docs/T47-真实课表复测.md`。
- 全量离线回归通过（Python 100、Node 120、独立对照 1）；源及参考项目基线、当前树隐私、Git 差异检查通过。测试编写时首次把刷新请求序列写成仅 POST，实际还包含常规课表入口 GET；改为断言恰好这两条业务请求后通过。

### 待用户处理

- 本轮无操作待办。暂不重跑真实探针；恢复条件成立后再安排本人复测。

## 2026-11-27：T-92 从干净检出复现两种测试构建

- 在 Git 忽略的独立本地检出验证 `f78ba38`，开始时没有 `build/`、`dist/`、调试密钥或旧产物。从克隆开始约 4.9 秒生成离线预览；约 10.1 秒完成额外的联网 mock APK 构建和资产核对。均通过签名与资源/权限边界核验。构建工具有弃用 API、JKS 格式和 ZIP header 警告，未使校验失败。
- 检查联网 mock APK 确实打入刚修正的会话脚本，没有带入「关于」虚构联系方式。未启动模拟器、未安装或覆盖任何在机包，未触碰正式签名或访问真实教务。验证产物仅在 Git 忽略的隔离目录，不作为分发包。
- README 区分最短构建步骤、完整测试依赖及维护者基线检查。上述计时基于本机已就绪工具链，不代替 T-92 独立新人验收；T-47 仍等待跳转用途证据，暂不重跑真实探针。
- 离线回归（Python 100、Node 120、独立对照 1）、源/参考项目基线、当前树隐私、文档相对链接和 Git 差异检查通过。当前没有新增用户操作待办。

## 2026-11-27：T-91 历史扫描候选复核与身份头计数

- 在不回显命中值的前提下，复核 4 个历史测试版本中的 6 处凭据赋值候选：均来自探针失败/不回显回归中的测试字面量及注入逻辑，未发现由学校响应或真实账户数据生成的迹象。2 个跳过的二进制对象与当前 PNG/ICO 图标一致，已解码、查看并核对元数据字段。
- 历史检查新增可选 `--include-identities`，以纯计数方式覆盖 Git 作者、提交者和标签签注者的头部，不改变默认范围。65 个提交基线下，身份头有 130 个邮箱候选、共同作者尾注仍有 45 个提交说明候选；不输出邮箱或身份名，不修改历史、不更改仓库可见性。
- 历史扫描仍退出 1，不把本次分类当作零命中或独立合规验收。T-47 无新增证据，保持暂停；未访问真实教务、未运行探针、未安装 APK。本轮没有新增用户操作待办。
- 全量离线回归通过（Python 101、Node 120、独立对照 1）；源/参考基线、当前树隐私和 Git 差异检查通过。

## 2026-11-27：本地桥与桌面探针拒绝异常课表正文

- 对本地桥和桌面真实探针共用的 Python 联网课表入口增加结构与非空排课校验。HTTP 200 的登录页、错误页、不可解析段及未经证实的空表不再作为成功；离线解析、golden 和对照入口仍可处理空样例。运行日志不再记录学生记录编号、候选编号或未落格的课程名。
- 回环模拟走实际 Python 课表入口，不再在测试替换解析结果。覆盖登录页、错误页、空表和坏结构拒绝、正常课表写入、之后失败返回旧缓存并保留原更新时间。已有缓存时不重复写入；无缓存时桥返回 502 `INVALID_UPSTREAM_DATA`。桌面真实探针仍暂停，不启动教务请求，不调整白名单、TLS、速率或重试策略。本轮无用户操作待办。
- 全量离线回归通过（Python 101、Node 120、独立对照 1）；源/参考基线、当前树隐私和 Git 差异检查通过。

## 2026-11-27：课表页脚区分缓存与真实更新时间

- 去掉「每日 07:00 自动更新」承诺：当前没有实现这个定时刷新。Android 和网页桥共用的页面把缓存标为「正在显示本机缓存」及原更新时间，不断言设备离线；非缓存显示本机时区的更新时间，非当日或缺失时间单独提示。离线预览仍标记「虚构课表」。没有新增刷新请求或排程。
- 以虚构缓存用 Edge 检查 360、1060 CSS 像素宽度，页脚文案显示且无横向溢出；首次驱动脚本因本机 WebSocket 客户端不支持直接上下文管理而中止，显式关闭连接后复测通过。视觉检测报告四处既有侧栏边框警告，未改动范围外设计。未安装 APK、未访问真实教务。
- 全量离线回归通过（Python 101、Node 122、独立对照 1）；源／参考基线、当前树隐私、Git 差异检查通过。T-47 仍等待独立跳转证据，暂不重跑，本轮无新增用户待办。

## 2026-11-27：T-47 核对已登录首页和官方课表入口

- 用户打开已登录的 Edge 教务首页。只读核对并在 `docs/SCHOOL-ENDPOINTS.md` 记录首页、内容框架及「我的课表」快捷入口路径；未打开课表、刷新、重新登录或运行探针。
- 已确认官方课表入口，仍未确认上次退出 9 时 SSO 回调的直接跳转目标及其只读用途。白名单不变、真实复测继续暂停；桌面真实读取和 Android 真机联网更新均未验收。

- 离线回归退出 0：Python 101 项中 100 通过、1 项因当前环境未识别 JDK／Android SDK 34 跳过，Node 122 项和独立对照 1 项通过；源／参考基线、当前树隐私及 Git 差异检查通过。

### 待用户处理

- 当前无需重试或提供浏览器数据。只有取得学校官方说明、支持答复或正常流程中可独立核验的回调目标与只读用途后，才按 T-47 指南安排一次本人复测。

## 2026-11-27：T-91 Android 网络配置回归

- 六个 Android 变体均检查明文默认禁用和网络配置引用；比较三份网络配置的完整 XML 树，约束明文例外、域范围、系统和测试 CA 的隔离及调试覆盖。用临时副本验证：打开子域、改信任用户 CA、添加调试覆盖均会让回归失败。未改变联网变体配置或 T-47 白名单。
- 对离线更新测试显式声明 `usesCleartextTraffic=false`；SDK 34 编译后的 Manifest 仍仅有原安装请求权限，不含网络权限。第一次读取工具输出因默认编码失败，改用 UTF-8 后核对通过。未安装、覆盖或签发 APK。
- 全量离线回归通过（Python 102，已显式指定本机 JDK 17／SDK 34，上一轮跳过的编译检查本轮执行通过；Node 122、独立对照 1）；源／参考基线、当前树隐私及 Git 差异检查通过。T-91 仍未达到正式发布条件，T-47 继续暂停；本轮无新增用户待办。

## 2026-11-27：本机生成可安装预览，准备私有 GitHub 分发

- 按用户要求重建 `dist/kege-preview.apk`，Android v3 调试签名、对齐、零权限和样例资源白名单验证通过；未安装到手机。另增加 `--unsigned-preview`：在干净目录验证只产出待签名 APK、不生成密钥，且未签名文件不能通过 `apksigner verify`。构建工具有既有 ZIP 头告警，后续对齐及产物验证成功。
- 新增仅 `main` 手动触发的 GitHub Actions：只读权限、无签名秘密，生成待签名 APK、SHA-256 和源提交记录，作为短期构建产物而非 Release。核对 YAML 结构和第三方 Action 固定版本（首次发现 Java Action 的固定值与版本标签不符，已按上游标签更正）；尚未在 GitHub 触发或验收运行，没有创建 Release 或 tag，没有改变仓库可见性。
- 离线回归通过（Python 102、Node 122、独立对照 1）；源／参考基线、当前树隐私和 Git 差异通过。真实联网课表仍未验收，现有调试包不是正式发行包。

### 待用户处理

- 需要在私有 GitHub Releases 分发离线预览时，按 `docs/GITHUB-RELEASE.md` 在本机使用自管密钥签名并完成 USB 真机安装启动验收，再上传签名后 APK；未签名或本机调试签名产物不得作为正式附件。正式联网版仍受发布门槛限制。

## 2026-11-27：离线预览改用四入口底栏

- 底部导航固定为「课表／考试／成绩／设置」，用课格原有青绿色高亮当前页；「今日／整周」留在课表顶栏，离开再回来保留所选视图。设置改为可滚动的独立页面，考试补充和成绩筛选仍可用。共享页面的非预览模式继续隐藏未接入的考试和成绩，不把虚构数据接到联网版。
- 在隔离的 Edge 循环地址上核对 320、390、1180 CSS 像素宽度及明暗主题，检查四页切换、键盘焦点、返回回调、设置保存、末尾内容与底栏避让；底栏文字对比度实测最低 5.79:1（浅色）、8.32:1（深色）。首次渲染脚本选错浏览器目标、桌面误把滚动条计为溢出，修正检测后通过；未打开真实教务或连接模拟器。
- 本地重建并验证 `dist/kege-preview.apk` 的调试签名和零权限资源白名单，未安装到手机。本轮 Python 103、Node 122、独立对照 1 通过；源／参考基线、当前树隐私和 Git 差异检查通过。没有新增用户待办，也没有创建 GitHub Release。

## 2026-11-27：核对官方 HTTPS 门户与校园 VPN 候选

- 学校官网及信息化部门公开指南确认有 HTTPS 教学融合门户和校园 VPN；未确认可用于课格、安全覆盖 EAMS 课表链路或能解释 SSO 回调的直接跳转。详细指南未能打开，不据此推断无其他方案。未访问真实教务、未用凭据、未改 App 或安全规则。

### 待用户处理

- 推荐将 `docs/SCHOOL-ENDPOINTS.md` 的确认要点发给学校信息化建设与管理处；只转回公开链接或脱敏答复，不发送账号、验证码、Cookie 或完整跳转地址。当前不用重跑探针。若学校仅支持浏览器，可请其一并说明能否导出个人课表及导出格式。

- 离线检查通过（Python 103、Node 122、独立对照 1）；源／参考基线、当前树隐私及 Git 差异检查通过。

## 2026-11-27：用户反馈现用教务界面无法导出课表

- 不把文件导入列为本阶段可落地方案；继续以 App 直连、只读同步为主。未独立验证所有门户的导出能力，也未修改 App、白名单或登录策略，T-47 探针继续暂停。

### 待用户处理

- 此处原建议的融合门户核对已取消，见下方最新决定。

## 2026-11-27：排除教学融合门户作为课表数据源

- 用户反馈融合门户的课表更新不及时，本阶段不接入、不作为回退，不再要求用户查看门户协议。当前教务系统也没有用户可用的课表导出，本阶段不做导入。
- 后续只核对原教务系统的只读直连：学校支持的安全传输方式、SSO 回调后的直接目标及用途。没有新证据就保持 T-47 暂停，不放宽白名单，不重跑真实探针。本轮没有访问教务、改动 App 或新增用户待办。

## 2026-11-27：Android 登录跳转使用只读目标白名单

- 原教务直连继续准备：Android 的共享会话层不再只按主机判断登录跳转，而是核对协议、主机、端口和已知 GET 路径；拒绝缺失或无效的目标、地址内凭据、片段及要求保留 POST 的 307/308。认证主机原有 HTTP 升级至 HTTPS 规则不变，课表请求只把匹配的认证登录入口判作会话失效。
- 只使用合成响应验证：回调后拒绝未知路径、协议、端口、主机与片段，被拒请求不交给传输层；固定错误不回显地址或查询串。已知相对课表路径仍可通过；这不是对学校实际下一跳的认定，未增加任何新教务端点。
- T-47 真实复测仍暂停，原教务 HTTP 风险未解决。本轮没有访问真实教务、运行探针、安装 APK 或新增用户待办。
- 离线回归通过（Python 103、Node 130、独立对照 1）；源／参考基线、当前树隐私及 Git 差异检查通过。

## 2026-11-27：确认原教务官方目录的公开入口仍写作 HTTP

- 仅核对教务处公开首页及信息系统目录的链接，两处「教务管理系统」均标为 HTTP；官网自身使用 HTTPS。未访问实际教务目标，未证明原系统不存在其他受保护入口，也未确认 SSO 回调的下一跳。未改 App、白名单或 TLS，T-47 继续暂停。

### 待用户处理

- 如果能联系校方，优先向教务处或信息化建设与管理处确认「原教务管理系统」是否有全程受保护、允许 Android 只读接入的官方入口。已有门户和文件导入均不再作为备选；无需重跑探针，不收集登录链接、票据或 Cookie。

## 2026-11-27：沿用 My Class 的原教务登录流程

- 按用户建议，课格继续沿用旧项目已对照并移植的登录步骤：SSO 回调使用 `/ssoLogin.action`，验证码和一次性表单参数按同一轮处理，提交携带 `Referer` 和 `Origin`。本轮未重新读取旧项目，未修改认证实现或复制任何会话。
- 现阶段缺的是 SSO 回调响应指向的直接下一跳及其只读用途的证据，不是重新实现登录表单。收到回调响应不等于已登录或已同步课表；旧项目能登录也不能证明原教务的 HTTP 会话受到传输保护。白名单、TLS 和 T-47 暂停状态不变，融合门户和导入不再列为备选。

### 待用户处理

- 目前不用重跑探针；如取得校方对安全访问方式或回调后只读页面用途的说明，只转回公开链接或脱敏结论。条件具备后，再由本人跑一次桌面探针，随后以 USB 真机确认 App 显示本轮拉取的真实课表且更新时间改变。

## 2026-11-27：优先验证原教务联网，暂缓独立构建验收

- 按用户决定跳过本轮 T-92 独立构建验收，不标记为通过，优先处理 T-47。鉴于尚未取得校方安全入口或脱敏流程说明，不改为模拟点击自动登录，也不调整跳转白名单或 TLS。
- 下一步先用一次用户本人正常浏览器登录的证据区分「SSO 回调后的直接跳转」和「最后显示的页面」。仅核对直接下一跳的协议、主机、路径与页面用途；不共享完整地址、查询参数、请求头、票据、Cookie、截图或 HAR。只看到最终首页或找不到回调记录时，不推定下一跳。

### 待用户处理

- 在方便进行下一次正常登录时，可先开 Edge 开发者工具的「网络」和「保留日志」，再由本人正常登录并手动处理验证码。找到 `/eams/ssoLogin.action` 回调，若有明确的直接重定向，仅转述目标的协议、主机和路径（无查询串、片段或个人标识）及能确认的页面用途；否则只反馈未找到。不用重跑桌面探针。独立证据充分后再验证桌面读表、USB 真机本轮更新；传输保护未确认前不作为正式联网版本发布。

- 本轮仅更新验证优先级和操作说明；离线检查退出 0（Python 102 通过、1 项 SDK 34 编译检查跳过；Node 130、独立对照 1 通过），源／参考基线与当前工作树隐私检查通过。未访问真实教务或验证真实同步。

## 2026-11-27：核对浏览器 SSO 回调的两次 302

- 用户本人登录后的现有 Edge 记录确认：带票据回调走 HTTP，302 到不带票据的同一路径，随后 302 到教务首页 `/eams/homeExt.action`。初始回调入口跳认证中心的 302 是另一条请求。首页不在当前登录跳转白名单内，可能解释此前退出 9，但并未证明那次探针的目的地。证据见 `docs/SCHOOL-ENDPOINTS.md`。
- 这次已完成浏览器链路核对，不再要求用户重复取证或重跑探针。保持白名单、TLS 和 App 不变；后续恢复真实复测前仍需确认受保护的票据与会话链路。未发起新的真实请求或验证 App 拉取课表。

## 2026-11-28：回归已观察的 SSO 两次 302 与课表缓存

- 在 `tests/session.test.js` 用虚构账号、域名和票据，把 Edge 中观察到的两次回调 302 接入共享会话层和 Native API 的离线测试。HTTPS 配置下在向 HTTP 回调发送 GET 前即拒绝；旧 HTTP 调试配置下仅模拟带票据、无票据的两个回调请求，并在请求教务首页前拒绝。后者并不保护票据传输。
- 两种配置均返回固定错误，不回显票据、地址或查询串；不将登录标为成功、不保存登录凭据或覆盖课表，已有学期快照以缓存状态返回，更新时间保持不变。未改动生产会话、白名单或 TLS；未访问教务、运行真实探针或操作手机。T-47 仍等待受保护的访问方式，无新增用户操作。
- 定向 Node 17 项和全量离线检查通过（Node 132 项），源／参考基线、当前树隐私和 Git 差异检查通过；未执行 Git 历史扫描。

## 2026-11-28：停止构建明文 T-04 真机探针

- T-04 构建只接受精确的 HTTPS 认证与教务 base，HTTP 旧配置在访问工具链前即拒绝；Android 模板移除教务明文例外，仅保留系统根证书。模拟变体、离线预览、真实探针白名单和 TLS 验证方式不变。HTTPS 配置校验不代表校方端点可达。
- 新增旧 HTTP 配置拒绝、非精确端点拒绝及完整 Android 策略树回归。未生成或安装新 APK，未接触手机和真实教务。旧产物不会自动改变；已在 T-04 指南中标记不要再用旧 HTTP 包登录，T-47 仍暂停，当前不用复测。
- 离线回归退出 0：Python 104 项通过、1 项 SDK 34 编译检查跳过，Node 132 项及独立对照 1 项通过；源／参考基线、当前树隐私和 Git 差异检查通过。

## 2026-11-28：桌面真实课表探针拒绝当前明文配置

- 桌面探针的联网命令入口先核对认证与教务 base 均为 HTTPS。当前配置包含 HTTP，因此在读取 `SNUT_USER`／`SNUT_PASS` 或启动登录前返回 `12`，不请求验证码、不产生本轮网络样本。离线 `--sanitize-only` 不经过这道检查，仍可用本地样本对照。只验证本地配置，不证明 HTTPS 可达或整条实际跳转链已受保护；未变更现有端点、白名单或 TLS 验证。
- 定向 34 项通过；首次测试断言误将参数解析器查询语言设置视为真实凭据访问，改为检查两个认证环境变量后通过。未运行真实探针、访问教务、读取个人数据或操作真机；T-47 暂停，无新增用户操作。
- 全量离线检查退出 0，Node 132 项通过；源／参考项目基线、当前树隐私和 Git 差异检查通过。

## 2026-11-28：本阶段跳过原教务联网同步

- 按用户决定，本阶段不再跟进校园 VPN／WebVPN、真实教务认证联调和 T-47 真实课表同步。此前取证、离线回归和安全限制保留，不标记真实联网通过；不运行探针、不使用旧 HTTP APK。往期相关用户待办不再要求执行。
- 不改变已验收的离线预览范围，不恢复此前排除的融合门户或导入方案。本决定不等于正式发行验收；真实同步只在用户明确重新纳入范围且访问链路符合安全条件后恢复。

## 2026-11-28：USB 实体机模拟课表同步与缓存验收

- 新建独立测试 APK `dist/kege-usb-fixture.apk`（`com.kege.snut.usbfixture`），仅声明 `INTERNET`、禁用备份与明文，仅访问固定的回环 HTTPS 服务。USB 模拟包没有真实账号输入框，使用内置虚构账号；未改离线版、原教务白名单或探针。构建、V3 验签、资源及权限白名单检查通过，APK 不入 Git。
- 仅通过 `adb -d` 安装，手机系统确认后返回 `Success`，在机 APK 与本地 SHA-256 一致。使用测试服务实测：首次登录读取虚构课表；再次点「同步测试课表」，服务计数从 1 到 2，App 更新时间向前推进；模拟服务返回 503 后，App 标记本机缓存，仍显示原课程和原更新时间。已退出本机服务并核对移除了两条本轮 ADB 映射，未动已安装的普通课格版本。
- 健康/异常切换和重跑步骤见 `docs/USB-FIXTURE.md`。全量离线及源／参考基线、当前树隐私检查通过。没有访问真实教务或验证真实账号；T-47 的真实同步状态不变。本轮无新增用户待办。

## 2026-11-28：VPS 课表快照构建变体

- 新增 `python scripts/build_network_apk.py --variant vps`，输出独立包 `dist/kege-vps.apk`（`com.kege.snut.vps`）。构建时从 `KEGE_VPS_HOST` 或本机 `~/.kege-secrets/vps.env` 的 `VPS_HOST` 读取主机名；访问口令只在 App 输入。App 只通过 HTTPS 连接本人自管的 VPS，不直连学校；VPS 到学校的原有链路不在本次变更范围内。
- 登录令牌仅加密保存在本机；同步失败、令牌过期或响应无效时保留旧课表和更新时间，并标记「正在显示本机缓存」。使用虚构主机构建验签并核对仅有 `INTERNET`、禁用明文、仅系统 CA；未访问真实服务、运行真实探针或操作设备。
- 当前树隐私检查通过；Node 136 项通过（含新增 VPS 4 项）。全量离线命令仍非零：112 项 Python 测试中 110 项通过，2 项既有 Windows DPAPI 测试因当前进程调用系统加密失败（Win32 错误 2）而报错；未修改或跳过这些测试。


### 2026-11-28 · VPS 考试快照（C/D/E）

- VPS 只读抓取当前学期：动态识别批次，逐批限速查询，沿用现有 Python 考试解析器，完整成功后白名单原子发布。读取路由不接入学校认证模块，沿用已有 VPS Bearer 令牌。
- VPS App 新增考试入口与本机独立快照，通过原生桥的固定 HTTPS GET 路由读取；分别反馈有效空结果、登录失效、无法识别和缓存降级。离线预览和回环测试协议不变。
- 本轮仅做离线验证；真实 VPS 挂载、会话刷新、定时运行和端到端验收留给部署者。旧源码基线未编辑。

## 2026-11-28：方案 A，恢复桌面课表只读复测

- 产品方向改为多用户各自在自己的手机上输入本人学号和密码，由 App 直连学校读取课表、考试与成绩，账号密码不经过第三方服务器。用户接受教务读取段的明文 HTTP 风险，例外仅限 `jwgl.snut.edu.cn`；认证中心仍须使用 HTTPS。此轮只改桌面探针及说明，未修改 Android 或接入考试、成绩。
- 桌面探针在读取认证环境变量前校验配置，明文 base 只接受 `http://jwgl.snut.edu.cn/eams`。沿用精确的回调 GET 路由，新增精确的教务首页 GET，拒绝首页后的再跳转；保留人工验证码、至少 3 秒请求间隔、最多 8 个请求以及原有只读表单约束。旧测试原先断言默认 HTTP 配置必然退出 12；现改为验证唯一定义的明文例外，并验证非法配置仍在凭据访问前退出 12。
- 请求桩定向 35 项通过；当前树隐私和参考源基线检查通过。全量离线检查未通过：122 项 Python 测试中 119 项通过、1 项因缺 SDK 条件跳过，2 项既有 Windows DPAPI 测试仍在本环境的系统加密调用处报错；未改动或跳过这两项。全量脚本未继续到 Node 阶段，单独运行同一 Node 测试命令 144 项通过。未访问外部网络、运行真实探针、操作真机、构建 APK 或提交。真实桌面复测由用户本人按 T-47 文档运行，结果待确认。

## 2026-11-28：真实课表复测退出 9 与离线修正

- 据用户回报，本次止于 `get_target`（退出码 `9`）。脱敏诊断：`request=7 method=GET scheme=http host=jwgl.snut.edu.cn path=/eams/ssoLogin.action redirect_from=handoff`。脱敏链：`POST authserver /authserver/login 302` → `GET jwgl /eams/ssoLogin.action 302` → 第 7 个请求被拦、未发送。
- 诊断会隐藏路径参数，因此不能用此输出确认真实请求含有路径参数。离线桩复现了该机制：旧实现拒绝带参数的白名单 GET；修正后只截掉首个 `;` 或大小写不敏感的 `%3b` 及其后缀，再按主机和剩余路径精确匹配。可疑路径和隐藏的额外路径段仍拒绝，POST 匹配、来源约束、总量和间隔不变，首页之后的跳转仍拒绝。
- 脱敏诊断不输出路径参数，原始响应仍使用固定类别文件名与本地编号，不以 URL 或路径参数命名。本次没有运行真实探针，实际失配原因和真实课表读取结果仍未验证。

## 2026-11-28：T-47 真机第三次复测退出 5

- 据用户回报，认证与回调链已通过，第 7 跳已放行；随后达到原请求上限，退出码为 5，尚未确认读取到真实课表。
- 单轮请求硬上限由 8 提高到 16；整轮不超过 16 个请求（含重定向），脱敏重定向链仍最多输出 8 跳。至少 3 秒间隔、只读白名单和人工验证码均不变。

## 2026-11-28：Android 方案 A · direct 课表

- 据用户回报，桌面真实探针退出 0，登录、SSO、读取及 Python/JS 课表对照通过。该结果不是 Android 真机证据。
- 单独构建 `python scripts/build_network_apk.py --variant direct` → `dist/kege-direct.apk`（`com.kege.snut.direct`）。只有 INTERNET 权限；系统 CA，禁止备份；包内无 mock CA。手机直接向学校 HTTPS 认证提交凭据，不经第三方服务器；仅 `jwgl.snut.edu.cn` 的教务读取/回调允许明文 HTTP，票据、Cookie 与课表可能被监听或篡改。
- 独立原生白名单、逐跳 SSO、全轮 16 请求及 3 秒间隔、人工验证码最多三次、两个严格只读 POST。课表快照使用 `SnapshotStore`，记住凭据使用 `CredentialStore`，失败保留缓存，退出可清除。暂不接考试、成绩；不扩展其他构建变体。
- 真实学校认证、系统 CA 信任、页面识别及真机缓存/退出仍须用户按本人账号验收；实现和构建期间未主动访问学校或外部网络、运行真实探针、使用 ADB 或安装 APK。
- 离线结果：APK 构建、签名与打包权限/传输策略检查通过；隐私扫描和参照源码基线通过。Node 离线套件 150 项通过，Python 套件内的 Node 回环 HTTP 用例另通过。使用本机已有离线依赖后，`check_offline.py` 的 128 项 Python 用例仅有 2 项既有 Windows DPAPI 用例因沙箱凭据加密失败报错；未修改或跳过它们。

- 2026-11-28 direct 真机首测失败：学校系统未授权，已加脱敏诊断。


- 2026-11-28 direct 真机第二次复测：认证 POST 401，原因是 App 未读取 401 正文，已修正为按正文分类。真实 401 的具体原因仍未确认；验证码仅由用户手动填写，限三次；凭据错误或账号限制立即停止。


## 2026-11-28：Android direct 接入当前学期考试安排

- 据用户回报，direct 课表真机同步已成功。本步新增当前学期考试入口，考试轮次复用教务会话，不自动重新认证；打开缓存和切换批次不发请求。新增考试路由只有两条原生只读 GET，既有课表和验证码流程保持不变。
- 逐批校验后整份保存至本机；会话失效、限频、未知结构或批次过多均停止，保留旧缓存。没有可辨识结果表头不显示为空。「退出登录并清除」同时删除考试与课表缓存。未接入跨学期查询、成绩或未安排课程旁表。
- 本次使用虚构样本验证；未访问学校或外部网络、运行真实探针、使用 ADB 或安装 APK。考试真机验收待用户执行。
- 离线签名构建产物为 `dist/kege-direct.apk`；Java 白名单矩阵、APK 资源/权限边界、隐私扫描和参照源码基线通过。Node 独立套件 162 项通过，虚构回环 HTTP 的 Node 用例另经测试夹具通过。`check_offline.py` 的 129 项 Python 用例只有既知的 2 项沙箱 DPAPI 报错，未修改或跳过测试。

## 2026-11-28：Android direct 接入学校页面默认学期成绩

- 2026-11-28 成绩入口页真实结构核对：hidden `semester.id` 的 `value` 为空，项目下拉初始无选项。学期值取自 `bg.Go` 自动请求脚本，并与学期组件初始化值交叉校验；隐藏字段若已填值也必须一致。默认是学校页面选中的学期，不假定为当前学期。结果仍按 T-61 九列表解析，不记录任何真实标识值或成绩内容。
- 独立原生只读成绩轮次复用课表内存会话，只允许两条成绩 GET，不跟随跳转、不自动登录。无权限、未知页面或限速停止并保留旧缓存；只在已知表头下接受零记录。成绩独立保存在应用私有目录，显示缓存提示与更新时间，退出清除一并删除；诊断仅有固定成绩阶段标签及脱敏请求信息。
- 手动切换和所有学期成绩不在本步范围；未执行真实探针、外部请求、ADB 或安装，成绩真机验收待用户执行。
- 离线验证：Node 独立套件 169 项通过，另有虚构回环 HTTP 用例通过。`check_offline.py` 的 129 项 Python 用例只出现 2 项既知的沙箱 DPAPI 报错，没有改动或跳过它们；Java 白名单矩阵、APK 权限/资源边界、隐私扫描及参照源码基线通过。离线签名产物：`dist/kege-direct.apk`。


### 2026-11-28：成绩结果页真机拒绝

- 真机诊断 #2 成绩结果 `other`（HTTP 200），入口已通过。已细分学期、失效、拦截、HTTP 状态与解析拒绝的诊断标签并离线排查。只展示响应字节数、去除惰性内容后的表格标签计数、固定解析类名与短码；不展示响应正文或查询参数。
- 虚构 HTML 片段与本地私有样本均通过模拟 bridge 的 UTF-8 字节链路；未复现真机拒绝，未修改页面接受条件、权限或限速规则。等待使用新诊断真机复测。

- 2026-11-28 真机复测：#6 SSO回调 transport，已细分原生失败原因标签。历史失败仅凭 transport 无法追溯根因；未放宽目标、票据或网络策略。原生仅统计被拒票据值的字符数和固定字符类别，不解码或回显；在 JS 发请求前已拦截的跳转不会产生原生统计。

2026-11-28 真机成绩结果页返回 1226 字节 / 6 th 的非成绩表。浏览器请求带 `X-Requested-With: XMLHttpRequest`，同源发起页为 `http://jwgl.snut.edu.cn/eams/teach/grade/course/person.action`。已仅对成绩结果 GET 对齐该请求头及固定 `Referer`，并在现有白名单范围内添加数字毫秒时间戳 `_` 防缓存。无法识别表头时新增脱敏结构诊断；未放宽解析或请求策略。响应差异是否由请求头引起、对齐后是否恢复，尚未经真机验证。


### 2026-11-28：direct 本学期成绩提示与往期学期

- 用户报告课表、当前学期考试和成绩入口已通过真机；六列无数据结构确认为暂未发布。JS/Python 对照识别，不覆盖本机成绩；原生明文例外、权限和节流不变。
- 往期按学年学期标签倒序选择、单独同步、按学期缓存并可离线查看。用户在浏览器验证的切换形态：表单 POST `person.action`（仅 `project.id`、`semester.id`），随后 GET `person!search.action`（`semesterId`、空 `projectType` 与 `_`）。原生只在成绩轮次新增该 POST，并复用既有学期日历表单。
- 入口动态项目值未得到安全可读证据；如果没有明确的项目选项值，App 报「无法获取往期学期」，不猜值、不发切换 POST。真实学校往期同步仍需验证。未访问真实学校或操作设备。


### 2026-11-28：direct 往期成绩与考试（真实请求形态、离线实现）

- 独立轮次开放学期查询、项目查询及考试切换的精确只读 POST；课表与 GET 边界保持。学期列表扫描完整字面量，拒绝重复或不符合结构的条目，不执行脚本；项目只接受唯一显式选项，切换回页必须返回匹配学期。考试从回页取新批次，最多四批。未发布成绩不是零条成绩，也不写缓存。
- 考试与成绩都有当前/往期选择、获取学期和同步按钮。仅显式同步访问学校；考试快照按已验证的学期 ID 哈希存于本机，成绩维持已有独立默认槽与往期缓存。旧版无可核验学期的考试默认缓存不复用。离线回读带缓存标记和更新时间；退出清除涵盖所有学期。
- 列学期：入口 GET + 日历 POST，共两次。往期成绩：两次前置 + 项目 POST + 切换 POST + 结果 GET，共五次。往期考试：两次前置 + 项目 POST + 切换 POST + 最多四个批次 GET，共最多八次。默认成绩两次、默认考试最多五次。所有轮次保持三秒间隔和十六次上限，无自动重试或重登。
- 验证仅使用合成夹具和离线构建；未访问真实教务、执行探针、安装或操作真机。真实页面结构、会话行为及设备显示仍需用户验收。
- 离线结果：完整 Node 套件三个并行实例均通过（各 191 项，含虚构回环）；Java 策略矩阵、权限和 APK 资源检查、隐私扫描及参照源码基线通过。`check_offline.py` 运行 130 项 Python 用例，只有既知的两项沙箱 DPAPI 报错；未修改或跳过它们。产物 `dist/kege-direct.apk` 为本地离线签名构建。

### 2026-12-01：direct 登录页验证码预取

- 学校登录页的 `captchaImg` 静态无 `src`，旧判断漏掉验证码，先发无验证码的认证请求。现在只读识别内联脚本中的唯一明确开关（不执行脚本）；开启时预取登录页和图片，验证码与学号、密码同屏输入，预取不发送凭据。
- 未识别开关且无有效图片地址时，保留学校要求验证码后的人工兜底。换图和过期回取沿用同轮预算；验证码提交最多三次，错密或限制不自动重试。
- 正常课表同步离线请求桩：旧 11 请求（认证 POST 两次），新 9 请求（认证 POST 一次）；原生仍执行至少 3 秒间隔和每轮最多 16 请求。真实学校联机及真机界面待验收。

### 2026-12-01：成绩页评教提醒、默认学期自动回退、诊断增强

- 真机诊断确认：默认学期的成绩结果页是一个很短的拦截页（无表格、可见文字约 40 字、含“评教”“请先”、脚本跳转），即学校要求先评教才显示成绩。App 将它识别为独立结果 `GRADE_EVALUATION_REQUIRED`（不是错误，不覆盖缓存，提示用户先评教）。识别规则取严：无表格、可见文字不超过 120 字，且同时含“评教”和“请先”；否则仍按未知结构拒绝。
- 默认学期被拦（需评教或未公布）时，`syncWithFallback` 自动取往期列表中最近一个学期并同步，成功后切换选择框并说明原因；往期也被拦则只显示提醒，不写任何缓存。复用已有会话，不重新登录；整个回退多出一次学期列表轮次和一次往期同步轮次。
- 诊断新增“页面特征”（固定词表命中项、脚本提示类别、输入框类型计数，不含页面文字）和逐请求“耗时”。耗时数据显示服务器响应很快（入口约 126ms），登录与同步慢主要来自每个请求强制至少间隔 3 秒。未改动间隔，等待用户决定。
- 界面提示文案改为面向普通用户的表述；选择框默认项改为“学校默认学期”。未访问真实教务，真机验收见本轮对话。
