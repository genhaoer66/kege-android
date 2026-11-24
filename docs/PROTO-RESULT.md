# T-03 原型验证记录

## AES-CBC/PKCS7：通过

`node --test proto/aes_vectors.test.js`：`tests 6`、`pass 6`、`fail 0`。

Node WebCrypto 与 Python PyCryptodome 使用相同的虚构密钥、IV 和明文字节，逐字节比对密文。测试覆盖 0、1、15、16、17 字节和带 UTF-8 字符及 64 字节前缀的长输入，检查了整块明文仍需额外填充一块。此结果不等于 Android WebView 或登录流程通过。

## Android 本地网络：模拟器验收通过（2026-11-24）

独立包 `dist/kege-network-probe.apk` 已在 Android 14 / API 34 模拟器运行。该包不是预览 APK 或正式应用，只有 `INTERNET` 权限；临时 CA 只打包进探针，服务器证书 SAN 为模拟器主机别名 `10.0.2.2`。CA、私钥只存在于 `.gitignore` 覆盖的 `build/network-probe/certs/`，未安装到系统证书库。回环 HTTP/HTTPS 服务只绑定主机 `127.0.0.1`，退出后停止。

命令：

```powershell
$env:JAVA_HOME='D:\AndroidDev\jdk-17'
$env:ANDROID_HOME='D:\AndroidDev\sdk'
python scripts/build_network_probe.py --openssl 'C:\Program Files\Git\usr\bin\openssl.exe'
python scripts/check_android_probe.py emulator-5558
```

结果原文：`PASS Android NativeBridge HTTP/TLS callback, redirect, Cookie policy and persistent storage probe`。已覆盖异步 NativeBridge 回调、TLS 证书校验、HTTPS 302 跳转至仅开放明文的本地 mock、重定向 Cookie 安全属性、Cookie 域/路径范围、HTTPS Cookie 重用、进程强停后重启恢复 Keystore 凭据/加密 Cookie/课表快照、退出清理。明文策略只在探针包；正式离线 APK 不包含网络配置。

此结果是本地合成测试，不代表真实学校环境成立，也没有执行或授权真实登录。探针 SHA-256 以当前构建文件为准（忽略目录，不纳入版本控制）。

## Android 离线预览隔离复验

重建后 `dist/kege-preview.apk` 签名验证为 `Verifies`；`aapt2 dump permissions` 只显示 `package: com.kege.snut`，最低 API 29、目标 API 34。构建门禁输出 `PASS offline APK boundary: expected package, zero permissions, exact preview assets`。API 34 模拟器输出：`PASS API 34 airplane-mode cold launch: preview labels and two sample courses`。ZIP 只含固定预览资源白名单，不含 `res/xml/`、权限或网络探针内容。此 APK 仍是仅供离线预览的虚构数据包。

## 仍未验收

- 真正的 Android 10+ 实体机尚未验收；当前可见实体设备为 Android 9 / API 28，低于 `minSdkVersion=29`，没有尝试安装。
- T-04 用户本人网络决策门未完成；本机 mock 不能替代用户在自有兼容设备上观察真实环境，agent 不接触真实学校系统或凭据。
- 学期记录、开学日期和上游字段仍需用户提供符合要求的脱敏样本；没有真实校方登录/抓取结论。

## 主机回环协议模拟：通过（2026-11-24）

`proto/loopback.py` 使用随机回环端口或手工指定的端口，在本机提供 HTTPS 与 HTTP 测试端点。`proto/check_loopback.py` 每次生成短期测试证书和临时私钥，结束后自动清理。TLS 验证保留，不使用真实学校域名、凭据或 Cookie。

复现：`python proto/check_loopback.py --openssl "C:\Program Files\Git\usr\bin\openssl.exe"`，退出码 0，输出：

```text
PASS unknown certificate rejected
PASS mismatched TLS hostname rejected
PASS HTTPS redirect reaches HTTP without cross-host cookies
PASS Secure cookies omitted on HTTP even with the same hostname
PASS HTTPS cookie reuse and path scoping
```

普通的仅主机 Cookie 作为正向对照：同一主机走 HTTP 时可以接收，不同主机收不到。此结果只证明 Python 客户端与本地模拟端点配合正常，不替代 Android Cookie 行为、Android 明文策略或真实教务验证。

## 回归

- `python scripts/generate_golden.py --check`：`Preview golden matches Python parser`。
- `python -m unittest discover -s tests -v`：`Ran 3 tests`、`OK`。
- 未访问学校系统。

## 网络交互壳与用户 T-04 测试包（2026-11-24）

`dist/kege-network.apk` 是仅连接本机回环 mock 的联调包，已经在 API 34 模拟器跑通人工验证码、认证服务 HTTPS、302 到本机 EAMS HTTP、EAMS Cookie 和虚构课表读取；强停重启后显示脱机缓存标记。APK SHA-256：`2786B755EF6C28E4605ADDE4EE7B8F44002A5221BD2EC43FBEBEEF846495B3A`。端到端使用的账号、密码和验证码均为一次性虚构值。该结果不表示真实学校服务器已验证。

另构建 `dist/kege-t04-test.apk`（SHA-256：`B135DAABA56D3BF419C821D8B4712EBB702EFCB5387FD6772FA69BFC61939D3A`）交由用户手动验证。独立包仅声明 INTERNET；明文策略限 EAMS 域名；T-04 专用 HTML 不加载课表应用脚本；无 NativeStorage 接口，仅在用户点击登录后发起认证流程，成功后清理内存 Cookie。模拟器只安装、冷启动并观察首屏，没有提交登录，也没有访问真实主机。

真实 T-04 仍未验收，需用户在 Android 10+ 实体设备按 [操作说明](T04-真机联调操作.md) 自愿测试；不要发送账号、密码、验证码或含敏感字段的截图。收到脱敏的“成立/不成立”结果后再依计划决定后续路线。
