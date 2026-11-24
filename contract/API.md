# 课格客户端接口契约

本契约是 Web 与 Android 共用的应用层协议，不是学校接口。当前只有 `GET /api/timetable` 的离线样例可用。下文标为拟定的行为不代表已经实现或校方已支持。

## 已实现：GET /api/timetable

无参数。HTTP 200 返回同一份内置 JSON（浏览器本地预览与 Android 包）；前端不区分运行环境。

| 字段 | 类型和约束 |
|---|---|
| `demo` | 布尔值，内置样例固定为 `true` |
| `semester_start` | `YYYY-MM-DD`，学期第 1 周的周一；样例日期不是校历 |
| `server_today` | `YYYY-MM-DD`，样例使用固定日期 |
| `current_week` | 从 1 开始的教学周 |
| `unit_count` | 正整数，每日节次数 |
| `courses` | 数组，每项仅含 `name`、`teachers`、`room`、`day`、`units`、`weeks` |

`name`、`teachers`、`room` 是字符串，后两项可为空。`day` 是整数，0 为周一、6 为周日；`units` 是从 0 开始的索引；`weeks` 是从 1 开始的教学周，不对位图索引加 1。没有常规课时允许返回空数组，不由此推断假期或学期起始日。样例不包含作息时刻、学生标识或课程内部编号。

## 拟定：会话与课表

成功返回 HTTP 200 与 UTF-8 JSON。GET 不带请求体，POST 使用 JSON 对象；无参数的 POST 可发送 `{}`。原生实现须保留等价的状态和值，不回传上游 Cookie、原始页面、堆栈或明文凭据。

| 接口 | 请求 | 成功响应 | 特有错误码 |
|---|---|---|---|
| `GET /api/health` | 无 | `{ok: true, mode: "preview" 或 "local"}`；只检查本机 | 无 |
| `POST /api/login` | 初次 `{username: string, password: string}`；续交 `{challengeId: string, captcha: string}` | 见下文 | `AUTH_REJECTED`、`CAPTCHA_EXPIRED`、`CAPTCHA_REJECTED`、`CAPTCHA_LIMIT` |
| `POST /api/logout` | 无 | `{ok: true}`，仅在本机账号、会话、缓存与关联提醒清理完毕后返回；无会话时仍可成功 | `LOCAL_IO` |
| `GET /api/semesters` | 无 | `{semesters: [{id: string, label: string}], currentId: string 或 null}`；不透明 ID 可用于选学期 | `AUTH_REQUIRED` |
| `GET /api/timetable` | `semesterId` 可选，省略表示当前学期 | 延续离线字段；真实快照 `demo: false`，增加 `semesterId: string`、`updatedAt: RFC 3339 时间戳`、`stale: boolean`。缺经确认的学期起始日时，`semester_start`、`current_week` 为 `null` | `AUTH_REQUIRED`、`NO_SNAPSHOT` |

验证码由本人输入。登录结果分为 `{needCaptcha: false, authenticated: true}` 和 `{needCaptcha: true, challengeId: string, imageDataUrl: string}`；后者不是成功登录。图片仅接受应用生成的 PNG/JPEG 数据 URL，不传上游图片地址。挑战 ID 由本机生成并绑定当前会话；续交不重复携带用户名或密码。错误且仍可续交时返回 `CAPTCHA_REJECTED`，附下一次挑战的同名字段；失败满 3 次使挑战失效并停止，不自动重试。

断网时，有已校验快照则返回它并标 `stale: true`，保留原 `updatedAt`；没有快照才返回 `NO_SNAPSHOT`。上游拒绝、限流、解析失败都不覆盖原有快照；只有确认上游返回有效空课表才返回空课程数组。离线预览保持原接口和样例字段，不宣称支持真实学期查询。

## 拟定：查询与设置

以下只定义应用层最小外壳。教务条目字段待脱敏样本确认后再扩展；没有运行时实现时不能用空数组冒充成功。

| 接口 | 请求 | 成功响应 | 特有错误码 |
|---|---|---|---|
| `GET /api/exams`、`GET /api/grades` | 必填查询参数 `semesterId: string` | `{semesterId: string, columns: string[], rows: string[][]}` | `AUTH_REQUIRED`、`UNSUPPORTED` |
| `GET /api/profile`、`GET /api/plan` | 无 | `{sections: [{title: string, fields: [{label: string, value: string}]}]}` | `AUTH_REQUIRED`、`UNSUPPORTED` |
| `GET /api/elect`、`GET /api/evaluate`、`GET /api/free_listen`、`GET /api/exemption` | `semesterId` 可选，省略表示当前学期 | `{semesterId: string, columns: string[], rows: string[][]}`；只读，无提交入口 | `AUTH_REQUIRED`、`UNSUPPORTED` |
| `GET /api/todo` | 无 | `{items: [{id: string, title: string, course: string, dueAt: RFC 3339 时间戳或 null}]}`；只读待办 | `AUTH_REQUIRED`、`UNSUPPORTED` |
| `GET /api/settings` | 无 | `{backgroundRefresh: boolean, refreshIntervalHours: integer, campus: "south" 或 "north"}`；`campus` 默认 `south`（南校区） | `LOCAL_IO` |
| `POST /api/settings` | `{campus?: "south" 或 "north", backgroundRefresh?: boolean, refreshIntervalHours?: integer}`，至少提供一项；省略则保留原值 | 保存后的完整设置，仅修改本机 | `BAD_REQUEST`、`LOCAL_IO` |

表格每行与 `columns` 等长，单元格为纯文本；不返回原始 HTML、操作链接或第三方脚本。查询任务依赖未满足时使用 `UNSUPPORTED`，与有效的空查询结果区分。

## 已实现：本地作息表数据与校区设置

`web/data/periods.json` 是由用户提供的《陕西理工大学作息时间表》图片转录的本地数据，不请求学校系统。顶层 `unitCount` 为 11，`campuses` 固定含两个键：`south`（南校区，夏季作息）与 `north`（北校区，冬季作息）。每个校区的 `periods` 按 `section` 1 到 11 连续排列，顶层 `start`/`end` 使用该校区采用季节的时刻，并用 `seasonTimes.summer` / `seasonTimes.winter` 完整保留原图两列。第 6 节保留“午餐、午休”，第 9、10、11 节保留晚间节次。第 11 节“熄灯”在图片中只有起始时刻，因此两季 `end` 均为 `null`，不补猜结束时刻；`season`、`seasonTimes` 和 `note` 如实保留图片中的夏冬差异及南校区统一按夏季、北校区统一按冬季的说明。

设置中的 `campus` 只保存稳定键 `south`/`north`，界面显示“南校区”/“北校区”。默认值为图片中先出现的南校区。Web 与 Android 都通过统一的 `api(path, body, method)` 调用 `/api/settings`，不得按 `isApp` 分叉。后续 C1/A8/C3 使用 `web/data/periods.js` 的 `getPeriod(campus, section)` 查询函数；浏览器端按需读取同目录 JSON，Node/测试端直接读取本地 JSON。
## 拟定：错误协议

失败响应体为 `{code: string, error: string}`。界面按 `code` 分支，`error` 仅供展示。下表中前五组可用于所有拟定接口，其余按接口表使用。

| HTTP | `code` | 含义及处理 |
|---|---|---|
| 400 | `BAD_REQUEST` | 参数缺失、格式错误、未认可的参数或设置不合法 |
| 429 | `RATE_LIMITED` | 放弃整轮；若有 `retryAfterSeconds: integer`，它是允许再试的最短等待时间 |
| 502 | `UPSTREAM_FAILED`、`INVALID_UPSTREAM_DATA` | 上游请求失败或返回不合约数据，保留旧快照 |
| 503 | `OFFLINE` | 无法联网上游；可用快照时按课表规则降级 |
| 504 | `UPSTREAM_TIMEOUT` | 上游超时，不因超时清理已有快照 |
| 401 | `AUTH_REQUIRED`、`AUTH_REJECTED` | 需要登录或登录未获确认 |
| 409 | `CAPTCHA_EXPIRED`、`CAPTCHA_REJECTED`、`CAPTCHA_LIMIT` | 按上述验证码状态处理 |
| 404 | `NO_SNAPSHOT` | 断网且没有已校验快照 |
| 501 | `UNSUPPORTED` | 当前实现或数据源不提供该查询 |
| 500 | `LOCAL_IO` | 本机存储读写或清理失败 |
