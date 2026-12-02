# GitHub 安装包分发流程

仓库继续保持私有。GitHub Actions 的 **Stage offline Android preview** 只在 `main` 上手动运行，构建无网络权限、只含虚构数据的预览。它没有发行写入权限，也不读取或生成签名密钥。构建服务不接触真实教务数据。

## 现在可做：准备离线预览

1. 在私有仓库的 **Actions → Stage offline Android preview → Run workflow** 选择 `main`。等待任务通过，下载该次运行的 `kege-offline-preview-unsigned-<commit>` artifact；解压到本机可信目录。也可按 README 在可信本机构建，使用 `python scripts/build_apk.py --unsigned-preview`。
2. 对照运行页面提交与 `SOURCE-COMMIT.txt`（本机构建则记录当前提交），并用 `Get-FileHash -Algorithm SHA256 -LiteralPath .\kege-preview-unsigned.apk` 核对下载文件与 `SHA256SUMS.txt`。该校验可发现下载不一致，不能取代对构建提交和签名证书的确认。
3. **未签名 APK 不能安装，不能上传到 Releases 当下载包。** 需要分发离线预览时，由所有者在可信电脑上用自己的预览签名密钥离线签名；密钥和密码不得发给协作者或上传 GitHub Secrets。以下路径在已安装 Build Tools 34.0.0 的 PowerShell 中运行，`$keystore` 和 `$alias` 由所有者在本机设置，密码由工具交互询问：

   ```powershell
   $signer = Join-Path $env:ANDROID_HOME 'build-tools\34.0.0\apksigner.bat'
   & $signer sign --ks $keystore --ks-key-alias $alias --out .\kege-preview.apk .\kege-preview-unsigned.apk
   if ($LASTEXITCODE -ne 0) { throw 'APK 签名失败，停止分发' }
   & $signer verify --verbose --print-certs .\kege-preview.apk
   if ($LASTEXITCODE -ne 0) { throw 'APK 验签失败，停止分发' }
   Get-FileHash -Algorithm SHA256 -LiteralPath .\kege-preview.apk
   ```

4. USB 实体机验收该签名的安装和启动后，所有者再到私有仓库 **Releases → Draft a new release**，以已构建的提交为目标，上传**签名后**的 APK 和它的新 SHA-256，标记为 **Pre-release／离线预览**，明确只含虚构课表、不能登录或同步。预览使用的签名需固定，后续更新要核对签名证书指纹并递增 `versionCode`；不同签名不能覆盖同包名的现有安装，不要自动卸载或清除数据。

## 正式版发布门槛

本流程不构建、不发布教务联网原型。正式版需要先通过计划中的 T-91／T-92／T-93 及真实联网验收，解决 EAMS HTTP 风险，再确定发行变体、版本号与长期签名方案。不要把本机调试签名、模拟环境 CA 或预览数据包当作正式安装包。不推送 tag、不自动创建 Release、不变更仓库可见性。

## v1.0 直连版发布（2026-12-02，按所有者明确要求）

所有者明确要求发布 v1.0，因此对上文“不推送 tag、不自动创建 Release”做一次例外：

- 发布物是 `kege-direct-v1.0.apk`（`python scripts/build_network_apk.py --variant direct` 构建，包名 `com.kege.snut.direct`，`versionName` 1.0、`versionCode` 2），随附 SHA-256。
- 仍使用本机调试签名 `build/direct-debug.jks`（不入库），以保证已装机的同学可以覆盖安装；它不是正式签名，Release 说明中已写明。
- 仓库保持私有，可见性不变；下载者需是协作者。
- 上文“正式版发布门槛”中的 T-91／T-92／T-93、EAMS HTTP 风险、长期签名方案仍未完成，本次发布不代表这些已解决。
