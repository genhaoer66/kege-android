# 课格 Kege

[![Version](https://img.shields.io/github/v/tag/genhaoer66/kege-android?sort=semver&label=version&style=flat-square&color=2563EB)](https://github.com/genhaoer66/kege-android/releases)
![Android](https://img.shields.io/badge/Android-10%2B%20(API%2029%2B)-3DDC84?style=flat-square&logo=android&logoColor=white)
[![APK Size](https://img.shields.io/badge/APK-~190%20KB-0F766E?style=flat-square)](https://kege.060131.xyz/)
[![License](https://img.shields.io/github/license/genhaoer66/kege-android?style=flat-square&color=475569)](LICENSE)
[![Last Commit](https://img.shields.io/github/last-commit/genhaoer66/kege-android?style=flat-square&color=0284C7)](https://github.com/genhaoer66/kege-android/commits/main)
[![Stars](https://img.shields.io/github/stars/genhaoer66/kege-android?style=flat-square&color=D97706)](https://github.com/genhaoer66/kege-android/stargazers)

**专为陕西理工大学打造的轻量化个人课表、考场与成绩 Android 客户端。**  
学号密码直连教务、只读不改写、纯净无广告，所有数据仅保存在手机本地。

🔗 **应用官网与下载**：[`https://kege.060131.xyz/`](https://kege.060131.xyz/) · 📦 **最新版发布**：[`v1.3.5 Releases`](https://github.com/genhaoer66/kege-android/releases/tag/v1.3.5)

---

## ✨ 核心亮点

- **秒开直达，离线随时查**：今日课程重点高亮、整周网格排课清晰一览，本地独立缓存，无网也可翻阅课表与往期成绩。
- **考场与成绩全覆盖**：自动汇总考试时间与地点，支持历史学期考试选择与后台预缓存；支持按学期切换查询成绩，遇到学校要求“先评教后查分”时主动提示并回退到最近可用学期。
- **一步导出系统日历**：课表右上角「⋮」一键导出标准 `.ics` 日程文件并调用系统分享，配合手机日历课前提醒。
- **8 套精选视觉风格**：提供 **蓝图**（默认）、**Claude**、**Codex**、**DeepSeek**、**抹茶**、**包豪斯**、**暗房**、**极光**，各自配套字体、圆角、阴影与背景纹理。
- **免重新装包的在线资源热更新**：应用内支持 HTTPS 大版本覆盖升级；`v1.2` 起新增基于 `SHA-256` 校验与路径白名单的 `WebBundle` 增量热更新，后续调整样式与页面可直接在线拉取刷新。

---

## 📲 安装与升级

- **首次安装**：前往 [**应用官网**](https://kege.060131.xyz/) 或 [**GitHub Releases**](https://github.com/genhaoer66/kege-android/releases/tag/v1.3.5) 下载 `kege-v1.3.5.apk`（支持 Android 10 / API 29 及以上）。
- **版本升级**：已安装 `v1.1+` 的用户，直接在 App 内进入 **「我的 → 关于与隐私 → 检查更新」**（旧版在「设置 → 关于与隐私」）即可一键校验并原位升级，本地课表、成绩与配置均完整保留。

> 登录时应用会在后台静默预取验证码，不发送账号密码；由于学校限流，每台主机保持安全请求间隔，遇到限流提示会自动停止保护账号。

---

## 🔒 安全与隐私边界

1. **零第三方服务器中转**：账号与课程/成绩仅在手机直连学校系统读取并存放在应用私有目录，无广告、无分析埋点、无公共 CDN；仅登录页面启用防截屏保护（`FLAG_SECURE`），日常课表等页面可正常截屏分享。
2. **仅限本机存储与可信清理**：仅勾选「记住登录信息」时使用 Android Keystore 加密凭据；在「我的 → 账号与同步」点 **退出登录并清除** 会删空全部缓存与凭据。
3. **已知网络限制与签名说明**：
   - 学校认证中心使用 HTTPS，但教务读取段 `jwgl.snut.edu.cn` 因学校服务现状仅提供明文 HTTP，建议仅在校园网或个人移动流量下同步，避免使用陌生公共 Wi-Fi；
   - 当前发行包采用本机固定调试签名以保障无缝覆盖升级。更多细节见 [PRIVACY.md](PRIVACY.md) 与 [SECURITY.md](SECURITY.md)。

---

## 🛠️ 本地构建与测试

需要 Python 3、Node.js、JDK 17、Android SDK Platform 34 及 Build Tools 34.0.0：

```powershell
# 1. 构建直连正式安装包（可选配置 HTTPS 更新清单地址）
$env:KEGE_UPDATE_URL = 'https://060131.xyz/static/updates/version.json'
python scripts/build_network_apk.py --variant direct

# 2. 生成在线 WebBundle 资源包（rev 随更新递增）
python scripts/build_web_bundle.py --out dist/web_bundle --rev 2 --min-app-code 5 --base-url https://060131.xyz/static/updates

# 3. 离线全套单元测试 & 当前树隐私扫描
python scripts/check_offline.py
python scripts/check_privacy.py
```

<details>
<summary>📂 仓库目录、其余测试构建变体与架构文档</summary>

- **工程结构**：`web/`（界面与 `web/native/` 直连会话/解析逻辑）、`android/direct_app/`（主应用包名 `com.kege` 与 `WebBundle` 原生容器）、`core_py/`（Python 对照解析器）、`contract/`（契约与虚构 Golden 样例）、`scripts/`（构建与扫描脚本）、`tests/`（Python 与 Node 自动化测试）。
- **其他开发验证变体**（独立包名，互不覆盖）：`python scripts/build_apk.py --clean`（离线虚构预览，无网络权限）、`--variant vps`（自建服务器单人快照）、`--variant usb` / `mock` / `t04`（本地调试与探针变体）。
- **延伸文档**：[版本更新日志](RELEASE-NOTES.md) · [进度与真机状态](docs/PROGRESS.md) · [系统架构](docs/ARCHITECTURE.md) · [贡献规范](CONTRIBUTING.md)

</details>

---

**开源许可**：[MIT License](LICENSE) · 第三方声明见 [NOTICE](NOTICE)
