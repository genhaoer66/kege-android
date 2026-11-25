# 测试报告（截至 2026-11-25，含 T-44 日历导出）

## 范围

本报告记录当前工作树可重现的本地检查，不是正式发布验收、真实教务协议验收或安全认证。自动化网络测试仅使用本机 fixture；Android 模拟器结果与实体机结果分开记录。本批次没有请求真实学校接口、使用真实凭据或运行真实学校系统。

## 环境与构建产物

- Windows；Python 3.8.6；Node.js 24.18.0；Temurin JDK 17.0.21；Android SDK Platform 34 / Build Tools 34.0.0。
- Android Emulator `emulator-5558`，API 34；本轮将离线预览安装到一台实体 Android 14 手机并完成 UI 冒烟，未改动模拟器。
- 离线预览 APK：`dist/kege-preview.apk`，SHA-256 `B15B0A94AB51F29B1309D4005AF29E6810378A1D2D58EB92FE68AA968FDB6C6A`（2026-11-25 由最新源码重建）。
- 网络 mock APK：`dist/kege-network.apk`，SHA-256 `FE169B242AC0753BC57A28CE509F2C37315F7F344619A7041BA81412417A144C`。
- 两个 APK 都是调试签名测试包；网络包只用于本机 mock/fixture，不用于真实账号或生产。构建输出含 Java deprecated API 和 ZIP header 警告，但构建器边界校验成功。

## 任务批次 2 结果

| 检查 | 结果 | 说明 |
|---|---|---|
| `node --check web/app.js`、`web/native/api.js`、`web/data/timetable.js` | PASS | 语法检查通过；同时修正了周表作息异步回调的循环变量捕获 |
| 定向 Node 回归（计划清单） | PASS | `50 pass / 0 fail` |
| `python scripts/check_periods.py` | PASS | `2 campuses, 5 big periods mapped to units 1-10, unit 11 pending` |
| `python -m unittest tests.test_periods tests.test_preview tests.test_network_builder -v` | PASS | `Ran 13 tests ... OK` |
| `python -m unittest discover -s tests -p test_timetable_http.py -v` | PASS | `Ran 4 tests ... OK`，本机回环 fixture |
| `python scripts/check_native_bridge.py` | PASS | JDK 17 / Android API 34 隔离 javac 编译 |
| `python scripts/build_network_apk.py --variant mock` | PASS | 签名、资源及权限边界通过 |
| `python scripts/build_apk.py --clean` | PASS | 离线包签名、零权限和资源边界通过 |
| `python scripts/check_source_untouched.py` | PASS | My class `1e6f890`、hangyuantong `2c3b7b1` 基线匹配；有全局 Git ignore 权限警告 |
| `python scripts/check_offline.py` | **FAIL（环境依赖）** | 退出码 1；golden/作息校验通过，Python 24 项中 2 项因缺少 `bs4` 导入错误，未联网安装；完整原文在 `docs/PROGRESS.md` 本批次记录 |
| `git diff --check` | PASS | 无 whitespace error；Git 仅提示部分旧文件的 LF/CRLF 转换 |

## 契约与范围边界

- `contract/API.md` 已逐条核对计划范围内 15 个路径；已实现路径与依赖脱敏样本的拟定路径分开标注。
- `web/native/api.js`、离线预览和前端本地适配对未实现查询统一返回 HTTP 501、`not_implemented`；没有新增学校接口。
- A3/A4/A6/A7 只使用本地课表快照：周视图左右滑动、周一至周日固定列及日期、周次计算、每学期缓存隔离和本机学期起始日设置均有定向测试或静态回归。

## T-04、T-45 与未覆盖范围

- T-45 分类范围已由用户确认：起床、早操、早餐及原图第 11 行熄灯属于日常作息，课程仅计算第 1–10 节。准确时刻仍待用户逐行核对；不得将分类确认等同于时刻确认或真实课程验收。
- 用户本人先前报告 T-04 手动认证成功；既有 ADB 复查只看到空白登录表单，未读取输入、课表、Cookie 或日志，也未发请求，因此不作为新的成功证据。
- T-02 实体机离线预览安装与 UI 冒烟已部分完成；完整离线/飞行模式验收仍未完成。真实课表同步、生产 TLS/HTTP 风险处理、正式签名、多设备发布验收、小组件/提醒/后台任务也未完成。
- T-U1 仍需用户提供脱敏教务页面和参数样本；在此之前不猜测或实现学校查询接口。仓库已有提交，但完整历史 PII/供应链/独立安全审计仍未完成。

## 复现

```powershell
python scripts/check_offline.py
python scripts/check_source_untouched.py
$env:JAVA_HOME = 'D:\AndroidDev\jdk-17'
$env:ANDROID_HOME = 'D:\AndroidDev\sdk'
python scripts/check_native_bridge.py
python scripts/build_network_apk.py --variant mock
python scripts/build_apk.py --clean
```

## 2026-11-25：T-47 探针脚本与本地 mock 覆盖

- 新增的探针未运行；不构成学校系统验证或课表验收。私有原始目录由根 `.gitignore` 覆盖，真实样本尚不存在。
- 定向探针测试：14 项通过，覆盖环境变量不泄露、最小间隔、请求上限、非只读 POST 拒绝、限流立即停止、验证码停止、课程 POST 表单约束、脱敏保真和 Python/JS 差异报告；仅使用 mock/合成课表。
- `scripts/check_offline.py` 增加真实脱敏样本对照；样本缺失时跳过并提示。完整检查在 38 项 Python 测试中有 2 项因缺少 `bs4` 失败，其余 36 项通过；未联网安装依赖。

### T-47 环境复测（2026-11-25）

- `python scripts/check_offline.py`：退出码 0；Python 41 项通过、Node 50 项通过。此结果是当前环境的新复测，不抹去此前因缺少 `bs4` 的失败记录。
- `python scripts/check_source_untouched.py`：退出码 0；两个只读项目的基线均匹配。
- 当前无脱敏真实样本，仅跳过本地样本对照；未运行探针或连接真实学校系统。

### T-47 手动验证码补全（2026-11-25）

- 探针手动 CAPTCHA 定向测试：18 项通过（合成数据）。图片保存路径、认证 POST 的严格字段校验、三次人工输入上限与失败停止均有覆盖。未运行真实探针。
- `python scripts/check_offline.py`：退出码 0；Python 45 项通过，Node 50 项通过；真实样本不存在时按设计跳过本地对照。
- `python scripts/check_source_untouched.py`：退出码 0；My class 与 hangyuantong 基线匹配。

## 2026-11-25：T-80/G1 局域网本地桥实现

- 新增：Python `bridge/` 服务端/API/配置/transport/Storage 与共享前端 token 适配；登录和课表解析复用现有 `core_py`，无新增学校端点。
- 访问控制：启动随机 256-bit Bearer；二维码 URL 口令位于 fragment 并在浏览器入口清除；所有 API 认证，无 CORS/访问日志，静态资源严格白名单。上游配置显式且只允许计划书固定 host/path，关闭代理与重试、最短 3 秒。
- 凭据：用户明确勾选后 Windows 当前用户 DPAPI 加密，其他 OS 不保存；Cookie 只在进程内存。快照/设置留本机，退出清本机数据但不代表撤销服务器端会话。未读取或复用对话凭据。
- 风险：按计划使用局域网 HTTP，口令与登录字段没有 TLS；同网段流量可能被观察。仅限可信局域网，不可公网暴露。未有独立渗透测试。
- `tests/test_bridge_local.py` 14 项通过；包括 Windows DPAPI 合成测试、本地 mock CAS/EAMS 客户端和快照、验证码、设置、访问口令测试。`tests/local_bridge_client.test.js` 4 项通过。
- 完整 `python scripts/check_offline.py`：Python 59/59、Node 54/54，退出 0；`python scripts/check_source_untouched.py` 退出 0；`git diff --check` 无 whitespace error。
- 没有运行 `python -m bridge.main`、未连接真实教务或学习通、未做真实设备扫码。二维码/手机端验收仍待用户；真实系统凭据与交互均不由 Codex执行。

## 2026-11-25 T-45 课程范围修正复测

- 原图 11 行作息与 10 个教学节次已分离；日常行不进入课程解析、课程展示或课程提醒数据。
- `python scripts/check_offline.py`：PASS，Python 60/60、Node 54/54；脱敏真实样本不存在，按设计跳过样本对照。
- `python scripts/check_source_untouched.py`：PASS，My class `1e6f890` 与 hangyuantong `2c3b7b1` 基线匹配。
- `python scripts/check_privacy.py`：PASS，扫描当前树 134 个文件；未扫描 Git 历史，不能据此宣称 T-91 完成。
- 作息时刻逐行核对仍待用户处理；未访问真实学校系统或使用真实凭据。

## 2026-11-25：T-02 实体 Android 离线预览冒烟测试

- 最新离线预览 APK 重建和构建边界检查通过：包名 `com.kege.snut`、版本 `0.1.0-preview`、零权限、资源符合 allowlist；SHA-256 `8991A828CEE016F04163702DF9524D4FC66A9A24C3A9981E72104D72E6CA04BF`。ADB 从实体设备拉取已安装 APK 后，哈希与本地产物一致。
- 实机交互：今日页、整周视图（教学第 1–10 节）、课程详情、横向滑动至周末/切换周、设置对话框取消、强制停止后冷启动均通过；前台活动为 `com.kege.snut/.MainActivity`，最近日志未发现应用 fatal exception。可见数据为明确标注的虚构离线样例。
- 飞行模式未启用，未切换设备网络；没有进行真实登录或学校系统访问。此次只是 UI smoke，不代表完整 T-02 验收或发布验证。
## 2026-11-25：T-47 安全失败诊断增强

- 用户报告一次本人运行：出现验证码图片提示后，输出通用失败、退出码 1；失败阶段未知，不能据此判断验证码错、登录成功或限流，也没有真实课表成功证据。Codex 未重跑探针或读取原始/私有样本。
- CLI 现将认证、网络、课表/解析、安全边界及阶段内处理失败映射为固定无敏感类别提示；不打印异常正文或服务端响应。
- 定向测试 20 项通过；`python scripts/check_offline.py` Python 62/62、Node 54/54 通过；源项目边界检查通过。全部为本地合成/mock 验证。


## 2026-11-25：T-47 安全拦截原因细化

- 用户报告其本人运行上版探针，在验证码步骤后出现安全边界拦截、退出码 9；未获得真实课表成功结果。Codex 未重跑或读取真实响应/验证码/私有目录；该输出本身不能判定登录状态，也不能证明后续是否已发出请求。
- 探针现在仅输出固定的安全拒绝类别与粗阶段（认证/课表），不泄露目标 URL、表单字段值、服务端响应或异常正文；原请求 allowlist 和只读限制没有放宽。
- `python -m unittest tests.test_real_probe -v`：24 项通过（合成数据）；`python scripts/check_offline.py`：Python 66 项、Node 54 项通过；`python scripts/check_source_untouched.py`：通过；`python -m py_compile scripts/real_probe.py tests/test_real_probe.py`、`git diff --check`：通过。
- 仍待用户决定是否自行运行更新后的诊断版；没有真实系统验收或脱敏真实课表样本。


## 2026-11-25：T-44 日历导出

- 用户已确认作息表南、北校区教学时刻准确；日常作息（含原图第 11 行）不计入课程。
- Node 定向：`node --test tests/calendar_export.test.js tests/api_frontend_contract.test.js`，6/6 通过。
- Python 定向：`python -m unittest tests.test_calendar_share tests.test_bridge_local tests.test_network_builder -v`，20 项通过。
- `python scripts/build_apk.py --clean`：在设置项目 JDK/SDK 环境变量后成功；签名、零权限及资源 allowlist 通过。
- `python scripts/build_network_apk.py --variant mock`：在 PATH 加入本机 Git OpenSSL 后成功；签名、mock 主机及资源/权限边界通过。没有安装或运行网络包。
- 构建工具仍显示 deprecated API 与 ZIP header 警告；没有阻断签名验证或边界检查。没有真实系统访问、账号登录或实体机分享验收。


### T-44 最终本地验证补充

- `python scripts/check_offline.py`：退出码 0；Python `Ran 70 tests ... OK`，Node `59 pass / 0 fail`。
- `python scripts/check_source_untouched.py`：退出码 0；两个只读项目基线匹配。
- `python scripts/check_privacy.py`：当前树 138 个文本类文件通过；发现的既有测试候选确认来自合成探针输入，改用显式 `fixture-` 前缀后复扫通过。Git 历史未扫描，不能据此宣称 T-91 完成。
- `python scripts/check_native_bridge.py`：`PASS isolated NativeBridge javac/API 34 compile`。
- APK：离线预览 SHA-256 `610E73B1DF17396AC5A028BA9853802A5606378C0BAFD31427480D70059C9344`；本地网络 mock SHA-256 `71F708D9F91848FE63C906ACEB85132EFFCA0D4C1C9E41C7A705BF8D178CDE03`。均完成签名与构建边界校验；构建输出有 deprecated API 与 ZIP header 警告。
- `emulator-5558` 更新安装预览 APK 后打开今日页，点击“导出日历”，Android 系统分享面板成功出现。临时对模拟器启用 ADB root 检查应用私有缓存生成的 `.ics`，并恢复为普通 ADB；文件 4,814 字节、13 个事件，首事件 `2026-11-23 08:00–09:50`（Asia/Shanghai），第 3/4 周日期及周次偏移通过断言，日常作息未导出。没有选择接收应用、发送或导入日历，因此真实日历 importer 验收仍未完成。没有触碰实体手机或真实账号。


## 2026-11-25：实体 Android 14 的 T-44 分享面板验证

- 测试对象：用户连接的实体 Android 14 手机；本轮未使用电脑模拟器。离线预览 APK 为 `dist/kege-preview.apk`，版本 `0.1.0-preview`，安装后从设备拉回的 APK 与本地产物 SHA-256 均为 `610E73B1DF17396AC5A028BA9853802A5606378C0BAFD31427480D70059C9344`。
- 安装：vivo 的外部来源确认页在点击“继续安装”后消失；改用 ADB 推送 APK 并执行 `pm install -r -d`，返回 `Success`，包随后可解析并启动 `com.kege.snut/.MainActivity`。
- UI：等待 WebView 加载后可见虚构课表的今日/整周视图；页脚的“导出日历 (.ics)”按钮可点击。
- 分享：点击导出后，实体系统 `com.android.intentresolver/.ChooserActivity` 成功出现；分享卡片显示 `kege-timetable.ics`，系统 Intent 为 `ACTION_SEND` / `text/calendar`。没有选择任何接收应用，没有发送或导入文件。
- 结论：实体机分享面板链路 PASS；日历应用实际 importer 未验证，因此不能把 T-44 的最终导入验收标为完成。没有真实学校访问、真实登录或凭据操作。


## 2026-11-25：T-44 vivo 日历导入预览

- 仅用连接的实体 Android 14 手机；更新通过 `adb install -r --no-streaming` 返回 `Success`，已安装 APK 哈希与最新离线产物一致。
- “导出日历 (.ics) → 用日历应用打开 → 日历”：vivo 自带日历成功读取 `content://` 中的样例文件并列出多条待导入事件。工程制图第 1、3、4 周落在 2026-11-23、2026-12-07、2026-12-14，均为 08:00–09:50（北京时间）。未点击保存或导入按钮，未写入个人日历。
- “分享 .ics 文件”打开系统分享面板，预览显示 `kege-timetable.ics`；未选择分享接收方。两条路径均不申请日历权限。
- 最终离线回归 Python 70/70、Node 59/59；源项目边界及当前树隐私扫描通过。网络 mock 更新版只构建并检查签名、资源和权限边界，未安装。未做断网冷启动和真实系统访问。


### T-44 保存验收：用户本人确认

- 用户在实体手机上完成保存后查找，明确报告可找到样例课程、验收成功。此结果补齐此前只检查导入预览的最后一步；实际日历写入由用户本人完成。

## 2026-11-25：T-50 课前提醒

- 离线回归：Python 73/73、Node 60/60 通过；涵盖 Java 排程的周次、节次偏移、非教学节次、同大节去重、不同大节以及下一场；Android 包权限、桥路由与退出清理路径有回归检查。真实脱敏样本仍缺失，相关对照按设计跳过。
- 提醒测试、普通预览和网络 mock APK 均构建并通过签名和构建边界检查（构建有既有 deprecated API / ZIP header 警告）；隔离原生桥编译通过。本轮未运行模拟器或安装网络 mock。
- vivo 实体 Android 14 通过 ADB 非流式更新安装测试包 `com.kege.snut.reminderdemo`；已安装 APK 和本地产物 SHA-256 均为 `94A977B1E19C213A673139E737B2B5139B9FFC2781AB5EBFD09BCD219A022B06`。Web 设置入口打开原生提醒页，默认关闭、提前 15 分钟；临时切换开关显示通知与精确闹钟两项授权入口，未保存、未安排提醒，之后恢复关闭。
- 实体机定时通知及重启恢复尚未验证。没有替用户授权、调整设备时钟或重启；没有真实学校访问、真实凭据使用或断网冷启动验证。
- 源项目与参考项目的只读基线均匹配；当前树隐私扫描通过（147 个文本类文件），未覆盖 Git 历史。

### T-50 真机通知触发补测（2026-11-25）

- 实体 vivo Android 14，用户已自行授权通知、精确闹钟并开启提醒。临时 APK 从原包派生，验签及权限清单一致，除离线课表、作息两个样例资源外，APK 中的代码和其他内容逐项一致。
- ADB 确认 `RTC_WAKEUP` 的零窗口精确闹钟计划于 20:42（北京时间）。到点后确认 Android 的活动通知属于提醒测试包和课前提醒频道，标题、课程名、教室和 20:57 上课时间与虚构样例一致；用户本人确认看到该通知。未记录到独立的系统通知投递毫秒时间戳，不据此声称毫秒级准点或验证提示音。
- 原 APK 已重新安装与校验，通知和精确闹钟权限不变，原样例的 11 月 30 日 14:15 精确闹钟已恢复。未改手机时间、未重启；未使用电脑模拟器或访问真实学校系统。重启恢复仍未测试。

### T-50 范围调整（2026-11-25）

- 用户决定跳过开机自动排程。两个提醒构建不再声明开机广播权限、注册开机动作或处理开机事件；权限白名单与清单回归一并更新。旧记录中的“重启恢复尚未验证”不再是当前验收项。用户先前确认见到的样例定时通知仍然有效。
- 本轮普通预览、提醒测试、网络 mock 构建验签及权限边界检查均通过；离线回归 Python 73/73、Node 60/60；源项目基线及当前树隐私扫描通过。未向手机安装更新，也未重复重启测试。


## T-60 考试表跨语言解析（2026-11-25）

- `python scripts/check_offline.py` 通过：Python 76 项、Node 64 项，虚构考试表与 Python golden 一致。覆盖北京时间结束边界、待安排、空表、脚本/旁表忽略与异常输入拒绝。
- 用户提供的本地考试内容框架在内存进行 Python/JavaScript 逐字段比较，结果一致；未保存或回显样本数据，未执行页面脚本和访问学校。源项目基线与当前树隐私扫描通过（不含 Git 历史）。未做应用联网/真机考试验收，`/api/exams` 仍未实现。

### T-60 浏览器筛选补证（2026-11-25）

- 单次获准观察已登录 Edge 的官方考试安排页。学期在点「切换学期」后查询；批次变更自动查询。两次请求均对同一相对路径发出只读 POST 并返回 HTTP 200；对照证实前者改变学期字段、后者仅改变批次字段。只保留脱敏 [方法、路径与字段名](SCHOOL-ENDPOINTS.md)，未验证 Android、课格联网、无结果语义或任何登录流程。

### T-60 考试安排离线预览（2026-11-25）

- 离线回归通过：Python 77/77、Node 主套件 68/68。覆盖学期与批次组合、无结果／读取失败、筛选校验、过期响应隔离。源项目／参考项目基线、当前树隐私扫描和 `git diff --check` 通过；未扫描 Git 历史。
- 本机 Edge 独立临时配置，仅访问回环地址：桌面、320/390px 深色窄屏无横向溢出、日期无折行，下拉控件不低于 44px；用 Tab 触发可见焦点，用 Esc 返回课表。刻意模拟样例资源 HTTP 503，错误态区别于无考试，恢复资源后重试成功。截图仅为虚构样例，不提交。
- 普通预览、提醒测试与网络 mock APK 均已构建、验签并通过资源及权限边界检查。网络 mock 首次构建因未找到 `openssl` 失败，指定 `OPENSSL` 为 Git 随附可执行文件后通过；没有安装网络 mock。普通预览，无 `INTERNET` 权限。
- ADB 非流式更新实体 vivo Android 14；已安装普通 APK 与本地产物 SHA-256 相同：`485D6C18CAB3BD8F504F06B062D3567834106369DE3EF425BD1A7E71C3DD208A`。核对当前样例期末 3 项（已排定、待安排、已结束）、当前重修 1 项、历史期末 1 项、历史重修无安排；来回切换不串数据，实体机返回键回到课表，再打开保留筛选。首轮发现学期选择文字截断、日期折行，修正后在实体机复核。
- 未运行模拟器、未做冷启动断网验证，未访问真实学校。联网查询仍返回 `501 not_implemented`，不启用考试提醒；本次通过仅适用于离线预览。

### T-60 本机补充与只读入口复核（2026-11-25）

- 本机 Edge 独立配置只访问回环，桌面亮色及 320/390px 深色截图已检查。自动验证键盘取消及焦点回归、表单字段和操作大小、无输入和逆序时间拒绝、保存与重载、编辑、移除、筛选不串，补充内容按纯文本渲染，原待安排状态未改。初次布局脚本把常规滚动条宽度当横向溢出，修正测量后通过。
- 离线回归通过：Python 78/78、Node 主套件 73/73；覆盖本机存储失败、同名条目避免误绑定、筛选组合隔离和原始类别保留。源项目与参考项目基线和当前树隐私检查通过，未扫描 Git 历史。普通 APK 构建、签名及离线权限边界通过；ADB 实体机安装被系统中止（`INSTALL_FAILED_ABORTED: User rejected permissions`），并校验为旧包；新版尚未完成 Android WebView 真机功能验收。
- 用户刷新后的已登录 Edge 仅作教务页面只读入口／批次结构复核，不属于课格的联网验收；没有重放、自动真实请求或留存真实考试内容。没有观察到真实的空结果，不能把认证失败当成空结果。

### T-60 本机考试补充实体机验收（2026-11-25）

- USB ADB `install --no-streaming -r` 通过；实体机普通 APK SHA-256 为 `43E79ECB7CFE848F2193F24796B347B026CA86CD33E5FAE672CF4354CE3861BC`，与已验签本地产物一致。
- Android WebView 中通过系统选择器填写日期、开始时间及测试地点（结束时间留空），保存后个人补充与原待安排状态分开显示。验证重新启动应用后仍保留，Android 返回键取消当前编辑且保留已保存内容，修改地点和移除成功；移除仅影响本次测试条目。首次检查重启按钮时页面尚未渲染，待页面可用后通过。
- 未使用模拟器、未切换网络进行断网冷启动，也未运行真实教务查询。

### T-60 只读查询回环联调（2026-11-25）

- 新增 `tests/exam_sync_mock.test.js`，Node HTTP 服务只绑定 IPv4 回环；查询只转发页面提供的虚构学期、批次和项目值。覆盖四种筛选、不同类别保留、已知空表、未知结构或范围不符、认证表单和跳转、限流、拒绝访问及退出后的旧请求。模拟不会跟随跳转、自动恢复登录或读存储中的凭据。
- `check_offline.py` 通过：Python 78/78、Node 主套件 81/81。源与参考项目基线、当前树隐私和 diff 检查通过；历史内容未扫。网络 mock APK 构建、验签、权限边界和资产检查通过，确认不含考试模拟适配或预览样例。
- 已登录 Edge 只读核对学期面板的折叠结构；没有证据支持真实空表、真实响应范围核验或完整动态学期映射。没有向手机刷模拟包、使用模拟器或通过 App 访问真实学校。
