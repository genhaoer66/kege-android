# 课格客户端接口契约

本文件描述 Web 与 Android 共用的**应用层**协议，不是学校接口。各路径是否由网络桥或离线预览适配承载，以表中行为为准；依赖外部页面样本的真实查询暂不实现。当前已评审计划书中的查询与设置路径，并补充本机日历导出入口；应用层与教务请求相互独立；已观察到的上游请求结构单独记录在 [教务只读端点证据](../docs/SCHOOL-ENDPOINTS.md)。

## 1. 路径范围评审（T-10/T-24）

状态只取“已实现”“拟定”“不做”。“拟定”表示计划书范围内但没有接入运行时；运行时不能用空数组伪装成功，统一返回 `501 {code: "not_implemented", error: string}`。

| 路径 | 状态 | 依据与当前运行时行为 |
|---|---|---|
| `GET /api/health` | 已实现 | 只检查本机桥，返回 `{ok:true, mode:"local"}`。 |
| `POST /api/login` | 已实现 | 网络构建由注入的认证/教务 host 与 transport 承载现有登录、验证码续交和凭据持久化；离线预览不提供学校认证。 |
| `POST /api/logout` | 已实现 | NativeApi 清理本机凭据、Cookie、按学期课表缓存和设置后才返回成功；纯离线样例不提供账户会话。 |
| `GET /api/semesters` | 已实现 | 只列本机已经同步并按 `semesterId` 分存的快照；没有本地数据时返回空列表，不请求学校学期接口。 |
| `GET /api/timetable` | 已实现 | 离线预览返回固定样例；网络桥按注入的当前学期 ID 获取并保存快照。带 `semesterId` 且 `cached=1`，或指定非当前 ID 时，只读该学期本机缓存。前端切换学期时使用此缓存路径。 |
| `GET /api/exams` | VPS 只读快照（当前学期） | 仅 VPS 变体走 HTTPS；普通离线预览使用独立的本地适配，其他未注入测试的联网桥仍返回 `501`。 |
| `GET /api/grades` | 拟定 | 计划书 D2；App 离线预览读取独立的虚构资产并在本地筛选学期；联网接口当前返回 `not_implemented`。 |
| `GET /api/profile` | 拟定 | 计划书 D4 个人信息；等待脱敏页面样本，当前返回 `not_implemented`。 |
| `GET /api/plan` | 不实施 | 用户取消 T-62b 培养方案；为兼容现有占位，仍返回 `not_implemented`（501）。 |
| `GET /api/elect` | 不实施 | 用户取消 T-62c 选课结果；保留原占位，仍返回 `not_implemented`（501）。 |
| `GET /api/evaluate` | 拟定 | 计划书 D4 评教只读展示；没有样本且无提交入口，当前返回 `not_implemented`。 |
| `GET /api/free_listen` | 拟定 | 计划书 D4 免听只读展示；等待样本，当前返回 `not_implemented`。 |
| `GET /api/exemption` | 拟定 | 计划书 D4 免修只读展示；等待样本，当前返回 `not_implemented`。 |
| `GET /api/todo` | 拟定 | 计划书 F1 学习通待办只读；协议样本未具备，当前返回 `not_implemented`。 |
| `GET/POST /api/settings` | 已实现 | 只读写本机校区、后台刷新约束、已同步学期起始日和当前本地学期选择。 |
| `POST /api/calendar/export` | 已实现（本地客户端能力） | 仅接收本机生成的 iCalendar 文本并交给 Android 以 `content://` 打开或分享，或在浏览器下载；不进入学校接口、NativeApi 或本地桥网络请求。 |
| `GET/POST /api/reminders/settings` | 已实现（本地客户端能力） | 查询原生提醒设置是否存在，或打开原生设置页；不读取课表或修改权限，不发 HTTP 请求。 |

原计划路径均对应 T-10 契约范围或 A7 本机学期缓存。培养方案、选课结果后由用户取消，对应占位保留为 501，不再实施。日历导出是只在客户端处理的本地能力，不能借此发起学校请求。计划书 §2 未列入的学校写操作、选课提交、评教提交、签到、刷课、答题和交作业均为**不做**，没有对应 API 路径。

## 2. 已实现路径

### `GET /api/health`

G1 HTTP 服务要求 `Authorization: Bearer <随机口令>`；缺少/错误口令返回 `403 BRIDGE_AUTH_REQUIRED`。健康检查也受保护。

```json
{"ok": true, "mode": "local"}
```

### `POST /api/login`

初次请求 `{username:string,password:string,remember?:boolean}`；`remember` 仅由 G1 Windows 页面在用户勾选时发送，凭据使用 DPAPI 保存；其它平台忽略且不持久化。验证码续交请求 `{challengeId:string,captcha:string}`。验证码由本人输入；成功为 `{needCaptcha:false,authenticated:true,credentialsSaved:boolean,credentialStorage:"dpapi"|"memory_only"}`，挑战为 `{needCaptcha:true,challengeId,imageDataUrl}`。密码不会出现在响应或日志中。

### `POST /api/logout`

无参数（可发送 `{}`），返回 `{"ok":true}`。本机清理不完整返回 `500 LOCAL_IO`，不宣称退出成功。

### `GET /api/semesters`

返回本机缓存目录生成的：

```json
{"semesters":[{"id":"string","label":"string"}],"currentId":"string或null"}
```

`id` 只能来自已同步快照的 `semesterId`/`semester_id` 字段；`label` 优先使用快照的 `semesterLabel`/`semester_label`，缺少时仅显示同一快照中的不透明 ID，不猜测学校接口或学期名称。

### `GET /api/timetable`

无查询参数时，网络桥使用构造时注入的当前学期 ID；前端设置中若选择另一已同步学期，则另行请求 `?semesterId=...&cached=1`。离线预览返回 `contract/golden/preview.json`；真实快照字段为：

| 字段 | 约束 |
|---|---|
| `demo` | 布尔值；预览固定为 `true`，网络快照为 `false` |
| `semesterId` | 网络快照的本地分区键；不回传学校 Cookie 或原始页面 |
| `semester_start` | `YYYY-MM-DD` 或 `null`；没有经确认的校方起始日时为 `null` |
| `server_today` | `YYYY-MM-DD` |
| `current_week` | 教学周整数或 `null`；不对课表位图下标加 1 |
| `unit_count` | 正整数 |
| `courses` | 每项仅含 `name`、`teachers`、`room`、`day`、`units`、`weeks` |
| `stale` | 是否为本机旧快照 |
| `updatedAt`/`updated_at` | RFC 3339 时间戳 |

`day` 为 0 基周一至 6 基周日；`units` 为 0 基节次索引；`weeks` 为学校位图的实际教学周号，位图第 0 位占位，不在解析时加 1。带 `?semesterId=某本地ID&cached=1` 时只读该学期快照；未知学期返回 `404 NO_SNAPSHOT`，绝不把 ID 发给上游。

### `POST /api/calendar/export`（本机客户端能力）

调用方传 `{ics: string}`。共享前端在校验大小及 VCALENDAR 边界后直接调用 Android `KegeCalendarShare`，在 Android 选择“用日历应用打开”（`ACTION_VIEW`）或“分享 .ics 文件”（`ACTION_SEND`），两者均通过私有 `CalendarShareProvider` 提供临时只读 `content://` URI；普通浏览器下载 `.ics` 文件。该路径不进入 `NativeApi`、本地桥或学校网络 transport，不需要日历读写权限。导出事件只根据本机课表快照、已设置的学期周一和校区作息生成，时区为 `Asia/Shanghai`。

### `GET/POST /api/settings`

默认响应：

```json
{
  "backgroundRefresh": false,
  "refreshIntervalHours": 6,
  "campus": "south",
  "semesterStarts": {},
  "selectedSemesterId": null
}
```

POST 至少提供一个字段。`campus` 只能是 `south`（南校区）或 `north`（北校区）；后台刷新间隔不得小于 6 小时；网络桥的 `semesterStarts` 只接受本机已有学期 ID 到“第 1 周周一”的映射，日期必须是周一的 `YYYY-MM-DD`；`selectedSemesterId` 只能指向本机已有快照或为 `null`。离线演示在无快照时仅允许为内置演示课表保存本机起始日，不创建学期条目。设置只写本机。

### `GET/POST /api/reminders/settings`（本机客户端能力）

共享前端在 `api()` 内截获，不发往 HTTP、本地桥、学校接口或 `NativeApi`。`GET` 返回 `200 {available: boolean}`。`POST` 无请求参数；在支持的 Android 构建中调用 `KegeReminderSettings.open()`，返回 `200 {opened: true}` 表示打开请求已交给原生端，不代表权限已授予、提醒已启用或已排程。没有此能力时 `POST` 返回 `501 not_implemented`，桥调用抛错时返回 `500 LOCAL_IO`。具体权限、开关及提前分钟数由用户在原生界面配置。

### 考试安排（仅离线客户端预览）

普通预览 APK 和本机 Web 预览使用随包提供的虚构数据。考试页面单独调用本地适配，以下路径是应用内部标识，不发送 HTTP API 或教务请求：

- `GET /api/exams/options`：返回 `{demo: true, currentId, semesters: [{id,label}]}`；学期 ID 为 `demo-` 开头的虚构值。
- `GET /api/exams?semesterId=…&examBatch=…`：两项均必填，返回 `{demo: true, semesterId, examBatch, columns, rows}`；按所选组合解析对应考试表，不混用或回退。`rows: []` 只表示此组合没有考试；无效筛选、未知学期或读取失败分别由本地适配返回 400、404 或 502，不显示为空结果。
- “已结束”按北京时间判断；页面显式标注虚构样例。联网构建及本地桥不带虚构考试数据，考试入口默认隐藏，不启用考试提醒。
- 对虚构列表中时间或地点缺失的单条考试，可另存本机补充；填写时间时需提供日期和开始时分，结束时分可选，地点可单独填写。补充按离线学期、批次及唯一考试项隔离，可编辑或移除；不改原行、不上传、不参与提醒。尚未为真实账号启用本机补充。

## 3. 拟定路径的最小外壳

以下路径只在等待脱敏页面样本后扩展字段，当前不实现学校请求：

- 考试筛选有两处独立控件；真实浏览器仅观测到查询表单的请求结构，见 [教务只读端点证据](../docs/SCHOOL-ENDPOINTS.md)。课格的字段名、枚举值及课表的学期 ID 均不是考试请求所用数据的依据；上游批次与返回行的考试类别是两个字段，可不同。尚未实现真实动态选项映射、教务请求或真实结果展示。
- `/api/grades`：计划使用应用层 `semesterId`，响应 `{semesterId,columns,rows}`；与考试筛选及批次无关。离线成绩解析只返回 `{semester,name,kind,credits,overall,final,gpa}`，`semester` 是页面显示学年学期，不是查询 ID。数值列保留原样文本，空白成绩为 `null`，不输出课程代码和课程序号、不合并同名记录、不换算成绩或绩点。只接受已知表头；结构错误不能视为没有成绩。离线预览的学期标签与样例资产不进入联网构建或本地桥，不用于真实查询。
- 考试离线解析仅接收已知内容框架的 HTML 文本，不处理登录或外层页面。两端以 `contract/golden/exams_synthetic.json` 对照：`pending` 为页面显示「时间未安排」，`scheduled` 有有效日期和时段，提供明确时点且考试结束时间已过才为 `finished`。`source_status` 保留页面状态文本（如「正常」），不是考试成绩或通过标记。不输出课程序号、座位和备注。
- `/api/profile`：计划响应 `{sections:[{title,fields:[{label,value}]}]}`。
- `/api/evaluate`、`/api/free_listen`、`/api/exemption`：可选 `semesterId`，只读表格响应 `{semesterId,columns,rows}`，绝不提供提交入口。
- `/api/todo`：计划响应 `{items:[{id,title,course,dueAt}]}`，只读。

### VPS 考试快照 `GET /api/exams`

只读当前学期，无查询参数；所有动态批次一次返回，不要求 `examBatch`。App 在本地选择批次，不将教务筛选字段送给 VPS。示意形状（批次名为虚构值）：

```json
{"updated_at":"2030-01-01T00:00:00+00:00","updated_ts":1893456000,"batches":[{"label":"示例批次","rows":[]}]}
```

- `updated_at` 为带时区的 ISO 8601 快照时间，`updated_ts` 为对应 Unix 秒；`batches` 至少有一个条目，`label` 为显示名，`rows` 可为空，仅表示该批次的已识别结果表没有考试行。
- 行字段仅为 `name/kind/date/start/end/room/status`。日期为 `YYYY-MM-DD`，时段为北京时间 `HH:mm`；`pending` 的日期、时间、地点均为 `null`，`scheduled`/`finished` 的地点也可为 `null`；状态按快照时间判定。不得泄露上游标识、座位、备注或考试情况。
- 与已有 VPS 登录兼容的 Bearer（HMAC-SHA256，签发日起有效 30 个自然日），`200` 带 `Cache-Control: private, max-age=300`。令牌无效返回 `401 {"code":"auth_required"}`；快照文件缺失返回 `503 {"code":"no_data"}`；文件损坏返回 `502 {"code":"invalid_snapshot"}`。
- App 独立保存最后一份合法考试快照。VPS 暂不可用时标注本机缓存；令牌失效要求重新输入访问口令，无法识别的数据单独提示，不覆盖已有缓存。退出清除缓存。

### T-60 回环模拟接口（仅测试注入）

先读 `GET /api/exams/options`，返回 `{mock: true, currentId, semesters: [{id,label}]}`。再调 `GET /api/exams?semesterId=…&examBatch=…`，返回 `{mock: true, semesterId, examBatch, columns, rows}`。选项中的 `mock-term-…` 是本轮查询别名；仅使用模拟页面提供的上游字段发 POST，不接受调用方传入原始学期／项目／批次值，返回的选择范围必须核对一致。

- 同一范围有明确已知表头但无考试行才返回 `200` 和 `rows: []`；页面格式、范围或未识别重定向错误返回 `502`，明确会话失效返回 `401`（不自动登录），拒绝访问返回 `403`，限流返回 `429` 并作废本轮，被新范围取代或在退出时仍在进行的旧查询返回 `409`。
- 模拟页面选项的读取方式和结果范围回显是测试协议，不代表真实教务页面的格式。模拟适配只允许本机回环，未装入任何 APK；非 VPS 且未注入测试适配器的 `NativeApi` 保持 `501`，不显示联网考试入口。

### 未实现接口统一错误

```json
{"code":"not_implemented","error":"此接口当前未实现"}
```

HTTP 状态为 501；不返回空数组冒充查询成功。

## 4. 错误协议

| HTTP | `code` | 含义 |
|---|---|---|
| 400 | `BAD_REQUEST` | 参数缺失、格式错误或本机设置不合法 |
| 401 | `AUTH_REQUIRED`、`AUTH_REJECTED` | 需要登录或登录未确认 |
| 409 | `CAPTCHA_EXPIRED`、`CAPTCHA_REJECTED`、`CAPTCHA_LIMIT` | 验证码状态 |
| 404 | `NO_SNAPSHOT`、`NOT_FOUND` | 没有指定学期缓存或路径不存在 |
| 429 | `RATE_LIMITED` | 整轮放弃并按最短等待时间退避 |
| 501 | `not_implemented` | 契约路径尚未实现 |
| 502 | `UPSTREAM_FAILED`、`INVALID_UPSTREAM_DATA` | 上游失败或返回不合约数据，保留旧缓存 |
| 503 | `OFFLINE` | 无法联网；有快照时按课表规则降级 |
| 504 | `UPSTREAM_TIMEOUT` | 上游超时，不清理旧缓存 |
| 500 | `LOCAL_IO` | 本机存储读写或清理失败 |

## 5. 本地作息表数据（A5 内部数据）

`web/data/periods.json` 保存已提供图片的原图行、可核对的大节映射和对应教学节次投影，不请求学校系统；时刻逐行确认仍待用户完成：

- `south` 为南校区，固定采用夏季；`north` 为北校区，固定采用冬季；两校区备注原样保留在 `note`。
- `scheduleRowCount` 记录原图 11 行；`unitCount` 记录 10 个教学节次，两者分开计数。
- `scheduleRows.row` 是原图行号，不是教学节次。起床、早操、早餐、午餐/午休、晚餐及第 11 行熄灯均标为 `daily_routine`，不参与课程计算或提醒；五个教学大节所在行标为 `teaching_big_period`。
- `bigPeriods` 只有五个教学大节：大节 1 的 `units:[0,1]` 对应第 1–2 节，大节 2 对应第 3–4 节，大节 3 对应第 5–6 节，大节 4 对应第 7–8 节，大节 5 对应第 9–10 节；`units` 与课表字段一致，使用 0 基索引。
- `periods` 是教学节次投影，含 0 基 `unit`、1 基展示 `section`、`majorSection`、选定季节 `start/end` 和原始双季 `seasonTimes`；前 10 节的时刻必须与所属大节一致。
- `web/data/periods.js` 的 `getPeriod(campus, unit)` 接受与 `courses[].units` 一致的 0 基 `unit`，返回 `{unit,section,bigPeriod,label,start,end}`；同一大节的两节返回同一对大节起止时刻，不拆分、不推算。
- `unitCount` 固定为 10。`getPeriod(campus, unit)` 对 0 基 `unit:0..9` 返回教学时刻；`unit:10`（第 11 节）和其他越界值返回 `null`。熄灯时点不作为课程时刻。

校验会独立检查 11 行原图及类别、`unitCount=10`、夏冬两季时刻和五个教学大节映射。

## 6. 课表前端约定（A3/A4/A6/A7）

- 周表固定渲染周一至周日 7 列；每天表头显示日期，周六、周日不因窄屏被删除，而是在横向容器中滚动查看。
- 周视图支持上一周/下一周按钮、键盘方向键和左右触摸滑动；触摸只在横向位移达到阈值且不是屏幕边缘手势时翻周。
- `web/data/timetable.js` 的 `weekOf(date, semesterStart)` 使用 `floor((date-start)/7)+1`；第 1 周内日期仍为 1，下一周周一为 2，不对位图下标额外加 1。起始日必须是周一；起始日前日期返回 `null`。
- 设置页允许保存每个本机已知学期的起始日，并明确提示“以校方调课通知为准，不要用空白周反推”。
- 学期缓存键由 `semesterId` 编码生成；切换只能读取本机已有快照，未知学期不请求学校接口、不串用其他学期。无脱敏样本前，学期列表不调用或猜测学校接口。

### G1 HTTP 接入

本机桥把相同的 `{status,body}` 应用契约映射到同源 HTTP JSON。服务端只接受 `GET`、`POST` 和 `application/json`，所有 API 都必须提供启动时生成的 Bearer 口令；非 API 静态前端不需要此头。跨域访问不开放，未列出的写方法拒绝。访问口令由服务随机生成，不能作为浏览器持久化凭据。

### Android direct 变体：内嵌课表、考试与成绩合约

`com.kege.snut.direct` 不启动 HTTP API，也不连接 VPS 或本机桥。与学校的通信只发生在独立原生 `NativeBridge` 实现；WebView 只显示包内资源，不加载或执行学校页面。学号、密码仅在手机和学校 HTTPS 认证服务之间传输，没有第三方服务器。教务的票据回调、Cookie 和查询结果走明文 HTTP，可能被监听或篡改。

每次手动同步是独立轮次：全局请求间隔至少 3 秒、最多 16 个派发请求（含逐跳 SSO），响应体最大 2 MiB。认证只允许固定 HTTPS/443，教务只允许固定 HTTP/80 的 `/eams/` 精确只读路由。路径按首个 `;` 或 `%3b` 截断后匹配，拒绝能隐藏额外路径段的参数。除认证表单外，仅接受 `dataQuery.action`（`tagId=semesterBar<数字>Semester`、`dataType=semesterCalendar`、`empty=true`）和 `courseTableForStd!courseTable.action`（`ignoreHead=1`、`setting.kind=std`、`startWeek=`、非空 `semester.id`、纯数字 `ids`）两个精确 POST 表单；不允许重复或额外字段。

课表用既有解析器生成 `unit_count`、`courses`，附 `semesterId`、`semesterLabel`、`updatedAt`、`stale` 和 `demo:false`，由 `SnapshotStore` 按学期缓存。Direct 显示按星期排列的学期课表，不猜测开学日期。学期选择沿用桌面最近学年及月份策略，缺少有效学期时不猜 ID；缓存切换不触网。限流、无权限、未知跳转、不可识别的空表均不覆盖缓存；从磁盘读取显示「正在显示本机缓存」。验证码只在已识别的认证流程中由用户手工输入，最多三次；出现在教务页则停止。


Direct 的考试同步单独开启只读轮次，复用上一次同步课表留下的内存会话。当前学期先 GET `/eams/stdExamTable.action`，校验表单与日历学期并读出 `select[name="examBatch.id"]`；最多四批，逐一 GET `/eams/stdExamTable!examTable.action`。往期先重新验证学期列表，使用入口唯一显式选中的批次作切换表单参数；`POST /eams/stdExamTable.action` 仅接受 `semester.id`、`examBatch.id`、`project.id`。切换回页的学期必须一致，从回页重新读取批次，不沿用原批次。往期结果 GET 发数字批次与毫秒 `_`；原生 GET 白名单不变。只有已知表头及零记录才能确认空结果，未安排课程的旁表不是结果表。考试快照以学期 ID 的 SHA-256 分文件存储；当前选项通过本机索引读取上次校验的学期，旧版未绑定数字学期的考试快照不复用。缓存回读仅访问本机，显示缓存标记和更新时间。

本地 `api.exams()` 不发 HTTP，读取与 VPS 视图兼容的 `updated_at`、`updated_ts`、`batches` 和 `stale` 快照；各批次保留显示标签和规范化考试行，不缓存请求参数。全部批次验证通过后统一写入 `SnapshotStore` 的独立考试缓存；重新打开 App 时显示本机缓存与更新时间，筛选批次不触网。退出清除同时删除课表、考试、成绩快照和凭据。

2026-11-28：成绩独立开启只读轮次，复用课表留下的内存会话，不自动登录、不跟随跳转。默认无查询串 GET `/eams/teach/grade/course/person.action`；唯一有效的结果脚本请求与学期组件值须一致，隐藏 `semester.id` 可空，非空须一致。结果 GET `/eams/teach/grade/course/person!search.action`，只允许 `semesterId`（一至十位 ASCII 数字）、空 `projectType` 和可选数字 `_`（客户端携带毫秒时间戳）。

成绩与考试往期列表都使用 `POST /eams/dataQuery.action`，字段恰为 `tagId`、`dataType=semesterCalendar`、数字 `value`、`empty=false`；入口脚本证明 tag 和当前学期。只扫描已知 JS 对象字面量结构，最多四十条；不执行学校代码，不推算全局且不连续的学期编号，只列出早于当前学期的选项。同步时另发同一路径的 `entityId` 单字段表单（首次为空，也允许一至十位 ASCII 数字），项目值仅取响应唯一显式选中的数字 option。课表原有三字段 `empty=true` 查询仅在课表轮次有效。

成绩切换仍为 `POST /eams/teach/grade/course/person.action`，表单仅 `project.id`、`semester.id`。回页的表单、日历与结果调用须交叉校验并匹配目标才发成绩结果 GET。不发 `historyCourseGrade`。三类新增 POST 均无查询串，原生限定字段集合、拒绝重复项及转义、限制 256 字节并固定表单 Content-Type、对应入口 Referer 和 XMLHttpRequest 请求头。考试和成绩轮次相互隔离；列学期轮次各需两次请求，往期成绩同步五次，往期考试同步最多八次。三秒间隔与十六次单轮上限不变，不自动重新登录、不跟随跳转。

`gradeApi.grades(key)` 仅查选中缓存；默认沿用独立的 `current` 缓存，往期由 `SnapshotStore` 按学期标识的 SHA-256 分文件保存。无缓存返回 `null`；缓存回读返回含 `rows`、`updatedAt`、`stale` 的快照。真机观察到单张六列表仅有精确前六个表头、无数据行：返回 `GRADE_NOT_PUBLISHED`（诊断 `grade_not_published`），不写入缓存。九列零记录仍须有表头证据。权限错误、登录表单或重定向提示重新同步课表；限速、结构变化或写入失败保留旧缓存。诊断只用固定阶段与脱敏结构元数据，不输出参数或正文。
