# Design System — 课格 Kege

## 1. Visual Architecture

课格（Kege）采用 **8 套独立界面风格 × 3 档明暗模式（跟随系统 / 浅色 / 深色）** 解耦架构：

- **界面风格（`data-theme` on `<html>`，持久化 `kege.theme`）**：
  1. `colorgrid`（**色块日历 · 默认**）：透明背景顶栏、顶部 7 日小圆点日历条（`#day-strip`）、10 色确定性语义色板（`[data-tone="0"]`–`[data-tone="9"]`）覆盖今日/整周/考试、无边框柔和课程色块、带红点的现在时间线（`now-divider`）与 Material 3 胶囊激活态底栏（`.dock-pill`）。
  2. `drafting`（**工程图纸**）：晒图白 / 蓝图深色画布、下划线分段切换、右侧尺寸竖线课程表、荧光黄 `--marker`（`#FFD84D`）只标「正在上课 / 下一节 / 现在时间线 / 底栏当前页签」，保留真实 CAD 2×2 图签与 0px 锐利线框。
  3. `timetable`（**发车时刻表**）：站台方正切换条、40px 黑底琥珀倒计时发车牌（`--board`）+ 分隔下栏课程与黄色站台徽章、通栏带框时刻表与反白站台地点签、考试日期虚线检票存根分隔。
  4. `claude`（**Claude · 编辑部书卷排印**）：去卡片框线、全衬线引语主卡（上下黑线分隔）、无框细横线课程账簿与轮廓标签、下划线日历条、底栏圆点激活态。
  5. `codex`（**Codex · 精密工程终端**）：2px–4px 直角几何、实心按键帽日历条、带 `inset` 绿线与 L 形角标的终端日志卡、过去课程虚线退场、底栏顶部 2px 激光条。
  6. `deepseek`（**DeepSeek · 立体钴蓝毛玻璃**）：高透毛玻璃顶栏、钴蓝渐变高光主卡、弥散光影 18px 浮雕卡片、全圆角悬浮胶囊底栏。
  7. `matcha`（**抹茶 · 日式手帐黏土**）：非对称叶角（`22px 22px 22px 6px`）、纸感唇托阴影、课程内柔和鼠尾草时间胶囊托盘与圆角顶边底栏。
  8. `bauhaus`（**包豪斯 · 德绍几何海报**）：0px 锐利黑框 + `4px 4px 0` 硬偏移阴影、黑/朱红反色时间区块、无缝拼格日历条、实色包豪斯明黄底栏激活块。

- **明暗模式（`data-scheme="light|dark"` on `<html>`，用户偏好持久化 `kege.scheme`）**：
  - 默认 `system`（跟随系统 `prefers-color-scheme` 并实时监听变更），支持手动锁定 `light` 或 `dark`。
  - 同步更新 `<meta name="theme-color">` 为当前 `--bg` 计算值。

## 2. Core Tokens (WCAG AA Verified)

所有 16 组 `(theme, scheme)` 调色盘均定义在 [web/style.css](web/style.css) 顶部并由 [tests/theme_tokens.test.js](tests/theme_tokens.test.js) 强制校验对比度：
- `--text` / `--text-2` / `--text-3` 在 `--bg`、`--surface`、`--surface-2` 上 ≥ 4.5:1
- `--on-accent` 在 `--accent` 上 ≥ 4.5:1
- `--accent` 在 `--bg` 上 ≥ 3:1，在 `--surface` / `--surface-2` 上 ≥ 4.5:1
- `--focus` 在 `--bg` / `--surface` 上 ≥ 3:1

## 3. Typography & Hierarchy

- **UI 字体**：系统原生中文无衬线栈（PingFang SC / HarmonyOS Sans SC / MiSans / Noto Sans CJK SC / Source Han Sans SC）。
- **数字与时间**：`--font-num` 启用等宽数字 `font-variant-numeric: tabular-nums`，用于大号发车时钟、课程节次时间、下一节倒计时、7 日小圆点条、周次条、考试倒计时、成绩指标及入校天数/毕业倒计时。
- **字号阶梯**：`--fs-display` (`26px`) / `--fs-h2` (`20px`) / `--fs-h3` (`17px`) / `--fs-body` (`15px`) / `--fs-small` (`13px`) / `--fs-cap` / `--fs-xs` (`12px`) / `--fs-micro` (`11px`)。

## 4. Layout & Interactive Patterns

- **今日页**：顶部 `#day-strip` 7 日小圆点可点击切换星期；`#today-hero` 展示当前正在上或下一节课（含时钟、倒计时与教室）；`#today-list` 采用三栏结构（开始/结束时间 | 课程名、地点、教师 | 状态签）并嵌入 `now-divider`。
- **整周页**：顶部周次标题点击展开 `#week-picker` 五列周次网格矩阵（`1–N 周`），不与课表区左右滑动切换周次冲突；网格支持全周 7 列与高亮当日日期胶囊。
- **考试页**：按北京自然日计算 `今天考试 / 明天考试 / 还有 N 天` 倒计时徽章，并按 10 色确定性着点。
- **成绩页**：顶部 `#grade-summary` 本地实时按学分加权汇总「平均绩点」「总学分」与「课程门数」，并标明本地估算提示。
- **我的页（直连版）**：学籍头像、姓名、学号、入校第 N 天与距离毕业倒计时进度条、详细学籍网格；未完整同步时展示「去重新登录补全」引导。
- **无障碍与 CSP 约束**：全站无外部字体/CDN，无内联样式与内联脚本，所有交互控件最小触控尺寸 `44px × 44px`，全面支持 `prefers-reduced-motion: reduce` 与打印样式。
