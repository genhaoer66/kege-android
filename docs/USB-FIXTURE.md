# USB 真机同步测试

这是独立测试包 `com.kege.snut.usbfixture`，不是发布版，不访问学校系统。它只允许连接通过 USB 映射的本机 HTTPS 模拟服务，使用内置虚构账号；没有账号或密码输入框。不覆盖离线预览，只有 `INTERNET` 权限，不信任系统或用户证书访问模拟服务，也不启用明文。

## 运行

1. 配置项目 README 所列 JDK、Android SDK 及 `adb`，并让 `openssl` 在 PATH 中（或设置 `OPENSSL`）。运行 `python scripts/build_network_apk.py --variant usb`，生成 `dist/kege-usb-fixture.apk`。APK 与本轮生成的本机测试证书配对，重建后须用同一轮 APK 与服务，不要上传本机证书私钥。
2. 只连接并解锁一台 USB Android 手机，运行 `adb -d install -r --no-streaming dist/kege-usb-fixture.apk`。如果手机要求确认安装，由本人在手机上确认，不关闭系统验证。
3. 在项目目录运行 `python scripts/run_usb_fixture.py`，它只选择 USB 设备，绑定电脑回环 HTTPS 服务并建立两个 ADB 反向映射，随后打开测试 App。已有映射不覆盖；退出只清理本轮建立的映射。

## 验收

- **首次读取**：点「登录并读取课表」，进入「整周」查看虚构课程及更新时间。终端输入 `status`，可核对课表查询计数增加。
- **主动同步**：等到下一分钟，点「同步测试课表」。期望查询计数增加，更新时间改变；如果仍是上次缓存，不计为成功。
- **失败保留**：在终端输入 `off`，让模拟服务返回 `503`；再点「同步测试课表」。期望出现「正在显示本机缓存」，课程仍在、更新时间不变。输入 `on` 恢复服务；输入 `quit` 停止服务并移除映射。

以上只验证 Android 同步和缓存，不代表真实教务端点可用，也不需要重跑真实探针。
