# 架构说明

## 状态与分层

仓库把离线展示、网络自动化测试、手动探针、USB 联调、自有服务器快照和学号密码直连拆成不同 APK/包名，避免网络能力混入离线预览。

| 变体 | 入口与源文件 | 能力边界 |
|---|---|---|
| 离线预览 | `android/src/`、`android/AndroidManifest.xml`、`web/`、`scripts/build_apk.py` | 内置虚构快照；Manifest 不声明网络权限；原生 WebView 只从 APK assets 提供页面 |
| 网络 mock | `android/network_app/`、`android/network/`、`web/native/`、`proto/network_app_server.py` | 仅供模拟器连接本机 fixture 的协议/会话测试；`10.0.2.2` 是模拟器到宿主机的回环映射 |
| T-04 探针 | `android/t04_app/`、`web/native/t04_login.html`、`scripts/build_network_apk.py --variant t04` | 用户主动点击后才进行一次手动认证流程；没有课表 UI，不请求课表，不启用持久化 NativeStorage |
| USB 联调 | `android/usb_fixture/`、`scripts/run_usb_fixture.py`、`scripts/build_network_apk.py --variant usb` | 实体机只连本机 TLS 测试服务，内置虚构账号，用于验证同步与缓存行为 |
| vps | `android/vps_app/`、`web/native/vps_login.html`、`vps/`、`scripts/build_network_apk.py --variant vps` | 仅 HTTPS、仅系统 CA，只访问构建时注入的单一自有域名；只服务服务器所有者本人，不是多用户方案 |
| **direct** | `android/direct_app/`、`web/native/direct_*.js`、`scripts/build_network_apk.py --variant direct` | 每位同学用自己的学号密码直连教务，读取课表、考试、成绩；认证中心 HTTPS，教务仅 `jwgl.snut.edu.cn` 明文 HTTP/80 |

## direct 的调用链与边界

```text
WebView UI (bundled assets, FLAG_SECURE)
  -> web/native/direct_app.js        界面、同步按钮、学期选择、提示文案
  -> web/native/direct_session.js    登录、SSO 跳转、课表/考试/成绩流程、诊断
  -> DirectNativeBridge.java         逐请求校验、Cookie 分罐、每台服务器各自至少间隔 3 秒、请求上限
  -> DirectPolicy.java               主机、协议、端口、精确路径、表单字段集合
```

- **原生层只传字节。** 不解析 HTML；解析在 JS（`parse_timetable.js`、`parse_exams.js`、`parse_grades.js`），并由 `core_py/` 里的 Python 参考实现逐字段对照。
- **主机写死在原生层。** 认证中心 `authserver.snut.edu.cn` 仅 HTTPS/443；教务 `jwgl.snut.edu.cn` 仅 HTTP/80。JS 不能指定主机、请求头或任意 URL，不自动跟随重定向，每一跳都由 JS 校验后再发。
- **Cookie 分罐与受限持久化。** 认证 Cookie 只发 HTTPS 认证主机，教务 Cookie 只发 `jwgl`，互不共享且全程不暴露给 JS。默认仅在内存保留教务会话供后续考试、成绩同步复用；仅当用户勾选「在本机加密记住登录信息」且登录同步成功后，原生层才用两套独立的 Android Keystore/AES-GCM 密钥分别加密缓存认证 Cookie（最长 7 天）和教务 Cookie（最长 2 小时），供点击同步时按「教务 Cookie → 静默 SSO → 重新登录」三级恢复；取消勾选、点击「重新登录」或退出清除时立即销毁双罐密文与密钥。
- **轮次与请求优化。** 登录、课表、考试、成绩、学期列表各是独立轮次，复用同一会话，每轮最多 16 个请求。每台服务器各自保持请求最小冷却且跨轮不重置，仅 `ssoLogin.action` 的 301/302/303 跳转免除冷却，同时启用 HTTP Keep-Alive 复用连接；遇到“过快点击”等限流提示或 `ORA-00257` 数据库故障立即停止。课表落盘展示后即解锁界面，考试与成绩随后在后台静默补同步。
- **只读。** GET 仅限登录/验证码、SSO 回调、首页、课表页、学籍页及考试/成绩（含 `person!historyCourseGrade.action?projectType=MAJOR`）只读路由；POST 仅限认证登录、学期列表和项目值查询、课表数据、成绩与考试的学期切换，字段集合恰好匹配，多一个或少一个都拒绝。
- **失败不覆盖缓存。** 会话失效、限流、页面结构未知都只提示；“看起来是空”只有在页面有已知表头时才算空结果。默认学期成绩被学校拦截（需评教或未公布）是独立结果，不是错误，并触发自动改取最近学期。
- **诊断。** 失败时输出阶段、方法、host、path、状态码、固定类别标签和逐请求耗时；不含查询串、票据、Cookie、正文、学号、密码或成绩。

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
- `scripts/build_network_apk.py --variant direct` 创建学号密码直连包 `dist/kege-direct.apk`，只信任系统 CA，不需要 `openssl`；`--variant vps` 需要通过环境变量 `KEGE_VPS_HOST` 或本机 `~/.kege-secrets/vps.env` 提供自有域名，域名不进入仓库。
- `scripts/build_network_apk.py --variant t04` 创建独立用户手动探针；构建脚本仅接受精确 HTTPS 端点，Android 无明文例外。该命令不发网络请求，也不验证端点可达；真实联调目前暂停。
- `scripts/check_offline.py` 验证 golden、Python/Node 测试及静态前端；`scripts/check_native_bridge.py` 单独编译原生桥；`scripts/check_android_network_restore.py` 只接受 Android Emulator。

## 尚未实现

当前不是完整 M1–M9 产品。正式学期/作息表数据、离线预览真机验收、查询扩展、提醒/小组件、后台调度、正式签名、独立安全审计和两位用户的发布验收都不由上述原型覆盖。字段与未实现接口以 `contract/API.md` 和权威计划为准。

## 学校直连的共用界面

直连入口复用今日／整周课表和四栏导航。`direct_api.js` 仅适配本机课表快照、学期设置和退出清除；考试与成绩视图直接读写各自的本机缓存，学校请求仍由原有直连会话处理。课表设置从「⋮」打开。日历生成使用构建时嵌入的本机作息表，`.ics` 由非导出的 `CalendarShareProvider` 向用户选定的接收方临时授予读取权限；WebView 仍保持 `connect-src 'none'`。

- **设置导航**：`index.html` 与 `native/direct_login.html` 使用同一套一级列表和四个二级面板。图签仅在一级；进入时聚焦面板标题，子页返回按钮恢复到来源行，切页或再点底栏设置则复位。直连诊断的两个槽位始终保留在 DOM，`direct_app.js` 仍在登录和设置槽位之间移动同一文本框。离线资料样例留在账号子页，已有关于配置留在关于与隐私子页。
- **顶栏操作**：`app.js` 按底栏页面选择「⋮」所控制的菜单：课表保持原四项；只有直连版的考试、成绩显示「同步所选学期」和「获取往期学期」；设置无菜单。同步按钮仍用原有 ID、回调和忙碌禁用状态，学期选择及进度、成绩新鲜度留在页面内。菜单共用方向键、退出、点外关闭和焦点恢复逻辑。
- **外观令牌**：`style.css` 集中定义六套 `:root[data-theme]` 令牌，共享底色、卡片面、边线、三层文字、重点色及其文字色、焦点、错误色和遮罩。蓝图与白图才使用图纸装饰；重点色仅用于今天／正在上课、主按钮和底栏当前页（色块只作预览）。单选组即时更新 `data-theme` 和 `theme-color`，偏好仍保存在 `kege.theme`。
- **学期起始日**：`/api/timetable` 优先采用 `snut.settings.semesterStarts[id]` 的手改值，其次是校方日期（已预留，当前解析不提供），最后才根据快照学期名估算：第一学期取起始年 9 月 1 日、第二学期取结束年 3 月 1 日附近最近的周一。不能识别学期名时不估算；返回 `semester_start_source` 和 `semester_start_anchor`，以北京时间确定今日、按 UTC 日历日算教学周。估算只在读取时计算；点击 ±1 周或手动修改才会保存成手改值，课表设置仅查看或保存其他项不会写入估算。
