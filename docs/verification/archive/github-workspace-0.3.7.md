# GitHub Workspace 0.3.7 验证

日期：2026-11-12。环境：macOS arm64，开发 Node.js 26.7.0；安装版自带 Node.js 24.19.0、官方 DSH `0.2.1-rc.5`。

## 修复与回归

`0.3.6` 排障复验发现的解锁失败已确定为 Git 索引文件状态缓存命中密文：普通 checkout 可以跳过 smudge，导致工作文件仍为密文。隔离夹具固定密文时间戳并使索引缓存与其匹配后，原实现稳定报 `encryptionUnlock`；新实现使用独立单文件索引与 `checkout-index --force` 完成恢复，不改真实索引。恢复前再次校验路径、文件类型及密文哈希。

回归验证保留其他文件的明文编辑和已暂存内容，逐字节比较真实索引；已变化的密文和恢复准备期间发生的编辑均拒绝覆盖。夹具使用临时密钥、独立 HOME 与本地 bare 远端。

服务集成场景包含建仓、克隆、密钥生成及多次 Git 命令，改用该测试文件专属的 30 秒预算。取消信号传递给服务请求和子进程；夹具初始化、请求、子进程均由同一资源所有者等待结束，再关闭服务及回收目录。新增生命周期回归通过真实子进程退出标记验证清理顺序，并覆盖排队任务在取消后不再进入、某个清理失败时继续执行其余清理。没有增加重试或降低业务断言。

## 已通过

```sh
node node_modules/typescript/bin/tsc -p plugins/github-workspace/tsconfig.json --noEmit
node node_modules/typescript/bin/tsc -p plugins/github-workspace/tsconfig.client.json --noEmit
node node_modules/vitest/vitest.mjs run --root plugins/github-workspace --reporter=verbose
node scripts/release-plugin.mjs github-workspace
node --test scripts/tests/github-workspace-release.test.mjs scripts/tests/catalog-compatibility.test.mjs
node scripts/smoke-runtime.mjs --desktop-app='dist/DeepSeek Harness.app' --startup-only
git diff --check
```

- 源码完整套件：6 文件、54 项通过，正常文件并行，72.86 秒。
- 发布包完整套件：6 文件、54 项通过，安装版 Node 24 串行执行，74.65 秒。使用校验后 tarball 的 `lib/service.js` 与 `lib/types.js`，通过 `DSH_GITHUB_WORKSPACE_TEST_PACKAGE` 显式选择解包目录；仅测试夹具的依赖链接位于独立临时目录，结束后删除。包括真实 Git、git-crypt 和隔离 GPG 密钥场景。
- 两项目录/发布检查通过，包含源码摘要、包身份、导出与客户端挂载。
- macOS 安装版真实启动入口通过：新 catalog 安装到隔离 Web profile 后启动官方 Host，GitHub Workspace 的认证 RPC 成功，匿名及跨源请求被拒绝。

## 目录包

- 包：`@shamcleren/dsh-github-workspace@0.3.7`
- 路径：`artifacts/shamcleren-dsh-github-workspace-0.3.7.tgz`
- 大小：77042 字节
- SHA-256：`61ffbe4b1e51fea4bdaba1e3b05f92f2470720832d8de808e5d006eb68546af3`
- 兼容范围保持官方 DSH `0.2.1-rc.5`。

本次新加密恢复分支在隔离真实 Git 夹具中验收，没有通过破坏用户项目的工作文件来触发；没有进行额外的真实 GitHub 提交或推送，也不声明验证了其他平台。

## 现有安装复验

沿用用户已授权的停止、catalog 升级、启动流程，升级前只读取两个已绑定微信会话的事件类型，确认最后一轮均已结束。已将现有 GitHub Workspace 从 `0.3.6` 升级到 `0.3.7` 并启动 DSH；发布包内 26 个文件与实际安装逐字节一致。IM 保持 `0.1.8`，marketplace 保持 `0.4.14`。

启动日志已更新，重启后的本机 Web 入口对未认证请求返回 `401`。目标项目原有自动同步设置仍为启用、每 5 分钟，未记录同步错误；本轮没有手动触发该项目新的提交或推送。
