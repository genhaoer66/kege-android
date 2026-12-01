# 考试快照（自管 VPS）

仅供本人或明确有权查看这份考试快照的使用者。已有 VPS 登录口令签发的所有有效令牌都可读取同一份快照；**不要挂载到多人共享访问口令的服务**。上游教务 HTTP 不加密：仅在你认可该风险的网络上运行抓取，App 仍只连接 VPS 的 HTTPS。

1. 部署 `vps/` 与同级 `core_py/` 到 VPS 的私有目录，用现有 FastAPI 服务的 Python 环境安装 `requests`（抓取）和 `fastapi`（路由）。授予抓取进程写 `vps/data/` 的权限，路由进程只需读取权限。不要让反代或任何静态文件服务器直接暴露该目录。
2. 将配置放在 VPS 私有 `.env`（`chmod 600`），不提交，也不复制到 App。抓取任务只读取 `EXAMS_SCHOOL_ORIGIN`（教务 origin，不带 `/eams`）与 `EXAMS_SESSION_COOKIE`（手工登录后得到的 EAMS `JSESSIONID` 值，仅此值）。与旧脚本优先复用已登录会话的方式一致；本抓取不提交密码、不处理验证码、不自动续期。失效时由用户手工登录后更新 `.env`，不要把 Cookie 写到命令行参数或日志。
3. 在部署根目录安排每日抓取，例如 crontab（此示例假设 `.env` 用 shell 兼容格式，且 Python 虚拟环境为 `.venv`）：

   ```cron
   20 5 * * * cd /srv/kege && umask 077 && flock -n /srv/kege/.exam-fetch.lock sh -c 'set -a; . ./.env && exec .venv/bin/python -m vps.fetch_exams'
   ```

   先由部署者手动用同样的命令验收。请求只在当前学期执行，起始间隔至少 3 秒，超时设置 60 秒；无重试。遇鉴权、限速、结构未知或任一批次失败，保留上一份完整快照。监控退出状态与 `updated_at`，不要记录响应体、Cookie、考试内容或批次标识。路由与抓取使用不同服务账户时，给只读账户通过私有工作组或 ACL 授权（临时文件和结果默认私有）。
4. 将 `WEB_PASSWORD` 通过 VPS 的私有环境配置注入 FastAPI 进程，值与已有 `/api/login` 签发令牌所用共享口令一致。将此路由挂到已有 FastAPI 应用（若不能编辑旧应用文件，可另建部署入口导入其 `app`）：

   ```python
   from vps.webapp_exams import create_router

   app.include_router(create_router())  # app 是已有 FastAPI 实例
   ```

   反代只通过 HTTPS 暴露 API，禁止共享缓存、禁止记录 Authorization 和响应体。无快照时有效 Bearer 返回 `503 {"code":"no_data"}`；致命的读取或结构错误返回 502。已有登录/课表路由不需要修改。
