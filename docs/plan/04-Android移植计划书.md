# 04 · Android 移植计划书（交付给 Codex / 其他 Agent 执行）

> 版本 v1.0　2026-11-23　**取代** [02-任务计划书.md](02-任务计划书.md)（02 假设要改造源项目，本版不改）
> 背景：[01-可行性分析](01-可行性分析.md)、[03-功能清单](03-参考软件功能清单.md)

## 1. 项目定义

**一句话**：把「陕理工课表」做成一个独立的 Android App（每位同学自己登录自己的教务账号，数据只存本机），新开一个仓库实现；源项目 `D:\My class` 完全不动。

| 项 | 约定 |
|---|---|
| 源项目（只读） | `D:\My class`，基线提交 `1e6f890`。**任何 agent 不得修改其中任何文件**（含 `.git`）。邮件推送、班级网站、服务器部署照常运行 |
| 参考项目（只读） | `D:\My class APP\hangyuantong`（航院通，MIT）。学其架构，可带署名地借用代码；**它是郑航的，学校接口/域名/常量一律不可照搬** |
| 新项目目录 | `D:\My class APP\kege-android`（名称可改，下称**新仓库**）。所有写操作只发生在这里 |
| 包名 / 应用名 | `com.kege.snut` / 「课格」（可改，改动一次性替换） |
| 平台 | 仅 Android 10+（minSdk 29，targetSdk 34） |
| 许可证 | MIT；参考项目借用的代码在 `NOTICE` 中保留其版权声明 |

## 2. 范围（用户已确认）

**保留（做）**

| 模块 | 功能 |
|---|---|
| A 课表 | A1 周/日视图　A3 左右滑动翻周　A4 每天显示日期+周末列固定　A6 教学周自动计算+学期起始日设置　A7 学期切换　A8 导出 .ics　A9 深浅色/响应式/打印 |
| B 账号 | B1 App 内登录教务并同步　B2 凭据加密存本机　B3 验证码手输　B4 离线缓存　B5 退出登录/清除数据 |
| C 提醒 | C1 上课前本地通知　C2 考试提醒　C3 桌面小组件（4×1 / 4×2 / 4×4） |
| D 教务 | D1 考试安排　D2 成绩　D4 个人信息/培养方案/选课/评教/免听/免修（**全部只读**） |
| F 学习 | F1 学习通作业待办（只读）　F3 课表叠加作业截止刻度/考试圆点　F4 后台自动查询 |
| G 运维 | G1 网页版+本地桥　G2 App 内检查更新　G3 关于页热更新联系方式　G7 自托管模式（**保持不变**，见 §4.1） |

**不做**：A2 当前课高亮、A5 作息时间表的独立界面（数据保留）、C4、D3、D5、E 全部、F2、G4、G5、G6（iOS/鸿蒙）。**其余一律不做，agent 不得自行加功能。**

**已定决策（用户 2026-11-23 确认，见 §9）**
- **作息时间表：保留，作为内部数据**（节次→起止时刻，无独立管理界面）。数据来源是用户后续**上传的作息时间表图片**，由 agent 转录为 `web/data/periods.json`，**转录结果必须交用户核对确认后才可使用**；在确认前，C1/A8 相关任务不得开工，也不得自行编造时刻。C1 课前提醒、A8 带时刻的日历事件都依赖它。
- 开机后恢复已设提醒：闹钟重启会丢，属于 C1 的一部分，不是 C4。
- 托管平台：GitHub；包名 `com.kege.snut`、应用名「课格」、目录 `D:\My class APP\kege-android` 沿用。

## 3. 目标架构

```
kege-android/
├─ android/            原生壳：src/com/kege/snut/*.java、res/、AndroidManifest.xml
├─ web/                界面（纯静态，无构建链、无外链/CDN）
│   ├─ index.html  app.js  style.css      ← 由源项目 web/ 复制后改造（记录来源提交）
│   └─ native/         crypto.js  parse*.js  session.js  api.js …（JS 数据层，跑在 WebView）
├─ core_py/            源项目 snut/ 中登录与解析模块的拷贝（仅供：生成金标准、本地桥）
├─ bridge/             G1 本地桥（Python 3.8 兼容）
├─ contract/           API.md、fixtures/（脱敏样本）、golden/（Python 产出的期望结果）
├─ tests/              py + node 测试、mock 学校服务器、跨语言对照
├─ scripts/            build_apk.py、check_*.py
├─ samples/private/    用户手工抓取的真实页面（.gitignore，不入库）
├─ docs/  NOTICE  LICENSE  README.md  version.json  about.json
```

**四条铁律**
1. **原生层只发 HTTP 并带 Cookie**，不解析 HTML；解析与登录只在 JS（运行）和 Python（基准）各一份。
2. **前端只有一份**，统一调 `api(path, body)`；契约见 `contract/API.md`；前端**禁止出现** `if (isApp)` 分叉。
3. **Python 是基准，JS 是移植**；两者吃同一份 fixture，输出逐字段一致（CI 阻断）。
4. 原生桥必须**异步回调**（学校单次请求 17–20 秒，同步会冻结界面）。

## 4. 全体 agent 必须遵守的规则（COMMON）

### 4.1 边界与安全
1. 禁止写入 `D:\My class`（可读）。第 0 周期做一次基线记录，里程碑验收时核对该目录 `git status` 仍为 clean 且 HEAD 仍为 `1e6f890`。
2. **agent 不得访问真实学校系统**（authserver / jwgl / 学习通等），不得读取或使用任何真实学号密码。所有测试走本地 mock 与脱敏 fixture。真实环境验证只由用户在真机上手动做。
3. 不读取、不复制、不提交：`D:\My class\.env`、`.session\`、`logs\`、`data\`、`.claude\`、`AGENTS.md`、`CLAUDE.md` 中的任何凭据或个人信息。
4. fixture 一律脱敏：学号、姓名、教师名、内部 ids、手机号替换为虚构值。
5. 不得带入参考项目作者的域名/联系方式/更新地址/统计地址（如 `hobson.*`）。
6. 只读红线：学习通与 MOOC **不签到、不刷课、不答题、不交作业**；教务**不提交评教、不提交选课/退课、不改任何数据**。
7. 请求限速：同一主机最小间隔 ≥3 秒；遇到「请不要过快点击」整轮作废并退避，不得重试风暴；验证码失败 ≥3 次停止。

### 4.2 学校系统的六个坑（来自源项目 CLAUDE.md，必须各有一条回归测试）
1. 登录页有 4 套表单，`cllt` 硬编码 `userNameLogin`、`dllt` 硬编码 `generalLogin`。
2. 课表请求 `startWeek` 传空串；**不能**传 `project.id`。
3. `ids` 是学校内部学生 ID，不是学号；从课表页 JS 中 `bg.form.addInput(form,"ids","…")` 现场提取。
4. 周次位图**下标即周次**，第 0 位占位，**不要 +1**。
5. 节次索引：`index = 星期 * unitCount + 节次`，均从 0 开始。
6. authserver 的 302 指向不通的 80 端口，需强制升级为 https。

另：教务返回的是 **JavaScript 代码**而非 JSON；金智统一认证密码需 AES-CBC/PKCS7；Cookie 必须连 domain 一起存；教学周起始日**以校方调课通知为准**，不得由「空白周」反推。

### 4.3 工程约定
- Python 兼容 3.8；JS 不用构建链、不用 npm 运行时依赖，语法限 ES2017；不引外链。
- 新增文件头注释写清「为什么」，沿用源项目风格；代码注释中文。
- 一个任务 = 一个分支 `feat/T-xx` + 一个或几个 Conventional Commits（中文），提交说明末尾带 agent 署名行。
- 每个任务交付时附 **完成报告**：改了哪些文件、跑了哪些命令、结果原文、遗留问题。**测试失败如实写，不得宣称通过。**
- 遇到本计划没覆盖的决策或疑似与学校实际不符的地方：**停下并在报告里提问**，不要猜（尤其是接口路径、字段含义）。
- 完成定义（DoD）：代码合入 + 测试通过 + 文档同步 + 无隐私信息 + 验收标准逐条满足。

### 4.4 建议的执行方式（Codex）

```bash
codex exec -m gpt-6-astra -c model_reasoning_effort='"medium"' \
  --sandbox workspace-write --skip-git-repo-check "<任务书全文>" < /dev/null
```

- 工作目录设为**新仓库**，sandbox 的可写范围因此天然排除源项目。
- 每个任务书 = 本文件 §4（COMMON）+ 对应任务卡 + 必读文件清单。
- 后台运行必须 `< /dev/null`，否则会卡在 stdin。
- 每个任务完成后由协调者（人或 Claude）复核再合并；复核重点见 §7。

## 5. 里程碑与任务

> 工作量单位：人日（agent 视角 ≈ 一次中等规模任务）。「依赖」未满足不得开工。🧑 = 需要用户动手。

### M0 环境与脚手架（≈4）
| ID | 任务 | 依赖 | 验收 |
|---|---|---|---|
| T-00 🧑 | 安装 JDK 17 与 Android SDK（platform-34、build-tools 34）；`adb devices` 能看到真机并开 USB 调试。设环境变量 `ANDROID_HOME` / `JAVA_HOME` | — | `javac -version`、`adb devices`、`aapt2 version` 均有输出（本机当前**没有 javac 与 SDK**） |
| T-01 | 建新仓库骨架（§3 目录）；复制源项目 `web/` 到 `web/`；**拷贝**登录与解析所需 `snut/*.py` 到 `core_py/`；写 `.gitignore`（含 `samples/private/`、`*.keystore`）、`NOTICE`、`LICENSE`、README 雏形；`docs/SOURCES.md` 记录源提交 `1e6f890` 与参考项目版本 | — | 仓库可 `git log`；源项目 `git status` 仍 clean |
| T-02 | `scripts/build_apk.py`：参考 `hangyuantong/android/build_apk.py`，按 aapt2→javac→d8→zipalign→apksigner 流程；产出可安装的 Hello-WebView APK（加载 `web/index.html`）；调试签名密钥本地生成 | T-00 T-01 | 真机安装并打开显示页面；`--clean` 可重复构建 |
| T-03 | 原型验证（`proto/` 与 `docs/PROTO-RESULT.md`）：① JS 与 Python 的 AES-CBC/PKCS7 用 ≥5 组固定向量**逐字节一致**；② 原生 `HttpURLConnection` 在 https authserver 与 http EAMS 之间 Cookie 联动的**本地 mock 验证**；③ 网络安全配置仅对教务主机放行明文 | T-02 | 向量测试全过；mock 联动测试过；明文放行范围写入 manifest |
| T-04 🧑 | 真机联调确认（用户）：用自己账号手动验证 ② 在真实学校系统上成立（agent 需先做好最小登录页面） | T-03 | 用户回复「成立/不成立」+现象。**不成立则暂停 M2 以后，改走 G1 方案** |

### M1 契约与基准（≈4）
| ID | 任务 | 依赖 | 验收 |
|---|---|---|---|
| T-10 | 写 `contract/API.md`：`/api/health`、`/api/login`、`/api/logout`、`/api/semesters`、`/api/timetable`、`/api/exams`、`/api/grades`、`/api/profile｜plan｜elect｜evaluate｜free_listen｜exemption`、`/api/todo`、`/api/settings`；每个定义请求/响应字段、错误码、`needCaptcha` 流程；课表字段与源项目 `snapshot` 白名单（name/teachers/room/day/units/weeks）兼容 | T-01 | 用户/协调者评审通过 |
| T-11 | 本地 mock 学校服务器 `tests/mock_school/`：模拟 authserver（含四表单页、AES 盐、验证码、302 到 80 端口）与 EAMS（返回 JS 课表）；可开关「请不要过快点击」 | T-01 | 能被 Python 与 Node 两边调用 |
| T-12 | 金标准：用 `core_py` 解析 `tests/fixtures`（脱敏课表 JS 样本，至少含：普通课、连堂、单双周、多教师、空周、实训周），输出到 `contract/golden/*.json`；**六个坑各一条用例** | T-10 | `python -m unittest` 全绿；golden 入库 |

### M2 JS 数据层（≈8）
| ID | 任务 | 依赖 | 验收 |
|---|---|---|---|
| T-20 | `web/native/crypto.js`：AES-CBC/PKCS7（可用 WebCrypto，需同步接口时内置轻量实现，附许可证）；盐/IV 处理 | T-03 | 通过 T-03 全部向量 |
| T-21 | `web/native/parse_timetable.js`：解析课表 JS，输出契约格式 | T-12 | Node 对照测试：每个 fixture 输出与 golden **逐字段相同**，含周次位图与节次索引用例 |
| T-22 | `web/native/session.js`：三层会话（复用 Cookie → 静默 SSO → 完整登录）、限速、认证主机强制 https、`ids` 提取、`startWeek=""` | T-20 T-11 | 对 mock 服务器登录并取到课表；过快点击场景整轮退避 |
| T-23 | 验证码流程：返回 `needCaptcha`+图 → 前端输入 → 重试；失败 ≥3 次停止 | T-22 | mock 验证码场景通过 |
| T-24 | `web/native/api.js`：`NativeApi.handle(path, body)` 与 `contract/API.md` 同构；`web/app.js` 统一 `api()`，无 `isApp` 分叉 | T-21 T-23 | 同一前端在「mock 后端」与「NativeApi」下表现一致 |
| T-25 | 跨语言对照测试入口 `tests/cross/`，并入 CI | T-21 | 一条命令跑 Python+Node 并比对，不一致即失败 |

### M3 Android 壳（≈8）
| ID | 任务 | 依赖 | 验收 |
|---|---|---|---|
| T-30 | `NativeBridge.java`：`req(id,method,url,body,referer,headersJson)` 线程池异步，`evaluateJavascript` 回调；请求头/UA/超时 60s | T-02 | 登录+取课表期间界面不卡 |
| T-31 | `CookieStore`：Cookie 持久化（含 domain/path），支持清除 | T-30 | 杀进程重启后会话仍可复用 |
| T-32 | `CredStore`：Android Keystore 加密保存学号密码；`save/load/clear` | T-30 | 重启免输；清除后无残留；`allowBackup=false` |
| T-33 | 离线缓存（B4）：同步成功后落本地；断网显示缓存并标「更新于…」 | T-24 T-30 | 飞行模式可看课表 |
| T-34 | 退出登录/清除数据（B5）：清凭据、Cookie、缓存、闹钟、小组件 | T-31 T-32 T-33 | 清除后重新进入为空态 |
| T-35 | 主界面集成：WebView 设置、返回键、深色跟随、权限最小化（INTERNET、ACCESS_NETWORK_STATE，其余按后续任务增量加） | T-30 T-24 | 真机完整走通：登录→看课表→退出 |

### M4 课表功能（≈7）
| ID | 任务 | 功能 | 依赖 | 验收 |
|---|---|---|---|---|
| T-40 | 周/日视图适配（A1），深浅色/响应式/打印样式（A9）；每天日期、周末列固定（A4） | A1 A4 A9 | T-35 | 与源网站视觉一致，手机宽度无溢出 |
| T-41 | 左右滑动翻周 | A3 | T-40 | 手势不与系统返回冲突 |
| T-42 | 教学周计算与学期起始日设置；设置页写明「以校方调课通知为准，不要用空白周反推」 | A6 | T-40 | 单测：给定起始日与日期→周次；起始日变更后立即生效 |
| T-43 | 学期切换：`/api/semesters` + 缓存分学期存放 | A7 | T-42 | 切换后课表与周次正确，不串学期 |
| T-44 | .ics 导出：按周位图展开为日历事件，起止时刻取自 `periods.json`，时区 Asia/Shanghai；`ShareProvider` 以 content:// 分享 | A8 | T-43 T-45 | 导入系统日历后第 N 周的课落在正确日期与时刻（**含周次偏移回归用例**） |
| T-45 | 作息时间数据：读取用户上传的作息表图片，转录为 `web/data/periods.json`（节次→起止时刻，含午休/晚间节次），写校验脚本（节次连续、时刻递增、与 `unitCount` 一致）；**转录结果交用户逐行核对确认**；无界面 | 内部 | T-01 🧑图片 | 用户书面确认；校验脚本通过 |

### M5 提醒与桌面（≈7）
| ID | 任务 | 功能 | 依赖 | 验收 |
|---|---|---|---|---|
| T-50 | 提醒引擎：`AlarmManager` 精确闹钟、`Notify` 发通知、开机恢复（`BOOT_COMPLETED`）；权限 `POST_NOTIFICATIONS`、`SCHEDULE_EXACT_ALARM` 引导。课前 N 分钟提醒（N 可设，默认 15），上课时刻取自 `periods.json`；周次按起始日计算 | C1 | T-44 T-45 | 真机按时响；提醒内容与课表一致（含周次偏移回归）；重启手机后仍响 |
| T-51 | 考试提醒（依赖考试数据） | C2 | T-50 T-60 | 考试前提醒按设定触发 |
| T-52 | 桌面小组件 4×1 / 4×2 / 4×4：读本地缓存，不联网；点开进 App；显示今日课程，并标出「下一节」（依据 `periods.json`） | C3 | T-33 T-45 | 三种尺寸各自显示今日课程与下一节；数据过期有标识 |

### M6 教务扩展（只读）（≈10）

> ⚠️ 源项目没有这些接口的实现，参考项目是郑航（正方）的，**不能照抄**。须由用户先抓取真实页面。

| ID | 任务 | 功能 | 依赖 | 验收 |
|---|---|---|---|---|
| T-U1 🧑 | 用户在浏览器登录教务，手动保存页面 HTML（考试、成绩、个人信息、培养方案、选课、评教、免听、免修，及对应「学期选择」页）到 `samples/private/`；附每页 URL 与表单参数（DevTools 复制） | — | — | 每类至少 1 份；学校不开放的功能标注「无」，对应子任务取消 |
| T-U2 | 脱敏工具 `scripts/sanitize.py` 与脱敏样本入库 `contract/fixtures/`；写 `docs/SCHOOL-ENDPOINTS.md`（接口路径、参数、坑） | — | T-U1 | 脱敏后无学号/姓名/手机号（脚本+人工复核） |
| T-60 | 考试安排：Python 解析器+golden → JS 解析器+对照；按学期查询；「已结束/待定」判断 | D1 | T-U2 T-25 | 对照测试全绿 |
| T-61 | 成绩：同上 | D2 | T-U2 T-25 | 同上 |
| T-62 | 个人信息、培养方案、选课、评教、免听、免修：**逐页只读**，每页一个子任务 T-62a…f，可并行；评教/选课页只展示，不提供提交入口 | D4 | T-U2 T-25 | 每页：解析对照测试 + 界面展示；代码中不存在任何 POST 提交类接口 |

### M7 学习通与后台（≈9）
| ID | 任务 | 功能 | 依赖 | 验收 |
|---|---|---|---|---|
| T-70 | 学习通登录与作业待办（只读）：**手机号+密码登录**（用户确认），需要时支持**验证码登录**（短信验证码由用户在 App 内手动输入，agent/脚本不得代发短信）；参考 `hangyuantong/chaoxing.py` 与 `web/native.js` 的相应部分，**先写协议笔记 `docs/CHAOXING.md` 再实现**；账号独立凭据存 CredStore | F1 | T-32 T-24 | mock 学习通通过（含密码登录、触发验证码两种场景）；红线（§4.1-6）有静态检查脚本守住 |
| T-71 | 课表叠加：作业截止刻度、考试圆点 | F3 | T-70 T-60 T-40 | 同一天有作业/考试时标记正确，数据晚到时自动刷新 |
| T-72 | 后台自动查询：`JobScheduler`（非前台服务）定时刷新课表/考试/作业；用户可开关；**默认关闭**；遇风控整轮作废、不报「部分成功」；最小间隔 ≥6 小时 | F4 | T-70 T-50 | 开启后按周期触发（`adb shell dumpsys jobscheduler` 可见）；被拦截场景不产生错误通知 |

### M8 运维与分发（≈8）
| ID | 任务 | 功能 | 依赖 | 验收 |
|---|---|---|---|---|
| T-80 | 本地桥 `bridge/`：Python 本地 HTTP 服务，契约与 `NativeApi` 同构；随机口令；监听局域网；凭据本机加密（Windows DPAPI；其它系统不保存并提示）；打印访问地址与二维码 | G1 | T-24 T-12 | 手机浏览器访问同一前端，登录/看课表可用；无口令请求被拒 |
| T-81 | 检查更新：`version.json`（version、code、sha256、apk、notes）；下载后**先校验 sha256**，通过才唤起安装；`ApkProvider`（content://）；权限 `REQUEST_INSTALL_PACKAGES` | G2 | T-35 | 哈希不符拒绝安装；成功路径真机验证 |
| T-82 | 关于页热更新联系方式 `about.json`：仅 https + 域名白名单；留空则整块隐藏 | G3 | T-81 | 非白名单域名被拒 |
| T-83 | 自托管边界守卫（G7）：`scripts/check_source_untouched.py`——核对 `D:\My class` 的 HEAD 与工作区状态未变 | G7 | T-01 | 验收时通过；任何变更则失败 |

### M9 验收与发布（≈5）
| ID | 任务 | 依赖 | 验收 |
|---|---|---|---|
| T-90 | 全量回归：Python 单测、Node 单测、跨语言对照、mock 端到端、小组件/提醒真机清单 | 全部 | 报告入 `docs/TEST-REPORT.md` |
| T-91 | 隐私与合规审计：secret 扫描、全历史检索学号/IP/姓名、权限清单与 manifest 复核、依赖许可汇总；`PRIVACY.md`（凭据不出本机，说明所有网络请求去向）、免责声明（非官方、仅限本人账号） | T-90 | 零命中；清单逐项勾选 |
| T-92 | 文档：README（30 秒看懂→安装→原理→排错）、`docs/ARCHITECTURE.md`、`SECURITY.md`、`CONTRIBUTING.md`、`RELEASE-NOTES.md` | T-90 | 新人按文档 30 分钟内构建出 APK |
| T-93 🧑 | 发布签名密钥由用户生成并**自己保管**（不入库、不给 agent）；打正式包；两位同学真机验收「安装→登录→看课表→断网查看→退出」 | T-91 T-92 | 两位同学通过 |

## 6. 依赖与并行

```
T-00 ─┐
T-01 ─┴─ T-02 ─ T-03 ─ T-04(用户)           ← 决策门：不成立则止步，仅做 T-80 本地桥
T-01 ─ T-10 ─ T-11 ─ T-12 ─ T-21 ─ T-24 ─ T-25
T-03 ─ T-20 ─ T-22 ─ T-23 ─┘
T-02 ─ T-30 ─ T-31/T-32/T-33 ─ T-34 ─ T-35 ─ M4 ─ M5
T-U1(用户，任何时候可开始) ─ T-U2 ─ T-60/T-61/T-62 ─ T-51/T-71
T-70 ─ T-71/T-72        T-80/T-81/T-82 在 T-24/T-35 后可并行
```

可并行的三条泳道：**{M1→M2 数据层}**、**{M3 原生壳}**、**{T-U1 用户抓样本}**，互不阻塞。

## 7. 复核清单（协调者每次合并前逐项看）

- [ ] 改动只在新仓库；`check_source_untouched` 通过
- [ ] 没有真实学号/密码/姓名/IP/令牌；fixture 已脱敏
- [ ] 没有引入 `hobson.*` 等参考项目外部地址；没有外链/CDN
- [ ] 周次下标与节次索引有回归测试，且对照测试在 CI 中
- [ ] 原生桥异步；限速 ≥3 秒；验证码失败有上限
- [ ] 无只读红线之外的写操作（POST 提交评教/选课、学习通签到/答题等）
- [ ] manifest 权限没有多于任务所需
- [ ] 报告里测试结果为原文，失败未被隐瞒

## 8. 风险与决策门

| 风险 | 对策 |
|---|---|
| 真机上跨 https/http 的 Cookie 不成立（T-04） | 止步于本地桥（G1），App 方案暂停 |
| D/F 模块接口未知、页面结构与参考项目完全不同 | 先 T-U1 取样；某页学校不开放则取消该子任务；不盲猜接口 |
| 学习通 SNUT 的登录方式（手机号/单位账号/短信）未知 | T-70 先写协议笔记，由用户确认登录方式后再实现；若需短信验证码，仅支持 App 内手动输入 |
| 风控/封号 | 默认限速；后台查询默认关；整轮作废；不做任何写操作 |
| Android 构建/签名卡壳 | T-02 超 2 天未通则改用 Gradle，并在报告里说明 |
| 范围蔓延 | 以 §2 为准；新增需求先改计划书 |

## 9. 已确认决策（2026-11-23）

1. **作息时间：保留为内部数据**（先取消、后恢复）。用户后续上传作息表图片，由 agent 转录并经用户确认（T-45）。
2. **F4 后台自动查询**：同意，默认关闭、间隔 ≥6 小时。
3. **学习通**：手机号+密码登录；需要时加验证码登录（App 内手动输入）。
4. 包名 `com.kege.snut`、应用名「课格」、目录 `D:\My class APP\kege-android`：沿用。
5. 开源托管：GitHub。
6. 2026-11-25：用户确认 `periods.json` 中南、北校区的教学节次时刻准确；起床、早操、早餐和第 11 节日常作息不参与课程计算。

**仍待用户动手**：T-00（装 JDK/SDK）、T-04（真机联调）、T-U1（抓真实页面样本）、T-93（签名密钥与验收）。T-45 作息表已于 2026-11-25 由用户确认南、北校区教学时刻准确；日常作息不参与课程计算。

## 10. 建议的第一批任务（可同时派发）

- Agent A：T-01 → T-10 → T-11 → T-12（骨架、契约、mock、金标准）
- Agent B：T-02 → T-03（等你完成 T-00 后）
- 你：T-00 装环境；有空时做 T-U1 抓样本
