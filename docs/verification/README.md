# 验证记录索引

本目录只保留各组件与当前锁定运行时（DSH `0.2.1-rc.5`）相关的有效验收记录；已由后续版本替代的历史小版本记录统一归档在 [archive/](archive/)。

## 运行时与桌面壳

- [dsh-0.2.1-compatibility.md](dsh-0.2.1-compatibility.md) — DSH 0.2.1 升级与全量插件兼容基线
- [dsh-0.2.1-rc.5-im.md](dsh-0.2.1-rc.5-im.md) — DSH 0.2.1-rc.5 下统一 IM 插件专项验证
- [dsh-0.2.1-rc.5-other-plugins.md](dsh-0.2.1-rc.5-other-plugins.md) — DSH 0.2.1-rc.5 下其余插件验证
- [official-desktop-0.1.7.md](official-desktop-0.1.7.md) — 官方桌面壳集成兼容验证

## 插件当前验收记录

| 组件 | 当前有效记录 |
| --- | --- |
| `security-scan` | [security-scan-0.18.0.md](security-scan-0.18.0.md) · [security-bulk-selection.md](security-bulk-selection.md) · [security-pr-delivery.md](security-pr-delivery.md) |
| `im` | [unified-im-0.1.0.md](unified-im-0.1.0.md) · [wechat-present-scope-0.1.16.md](wechat-present-scope-0.1.16.md) · [wechat-proactive-0.6.0.md](wechat-proactive-0.6.0.md) · [wecom-0.7.2-default-model.md](wecom-0.7.2-default-model.md) |
| `marketplace` | [marketplace-host-profile.md](marketplace-host-profile.md) · [marketplace-oauth-0.3.0.md](marketplace-oauth-0.3.0.md) |
| `github-workspace` | [github-workspace-0.3.6.md](github-workspace-0.3.6.md) |
| `saas-browser-workspace` | [saas-browser-workspace-0.4.2.md](saas-browser-workspace-0.4.2.md) · [saas-browser-workspace-review-2026-11-23.md](saas-browser-workspace-review-2026-11-23.md) · [saas-browser-workspace-0.3.0.md](saas-browser-workspace-0.3.0.md) · [saas-browser-workspace-0.2.0.md](saas-browser-workspace-0.2.0.md) |

## 历史归档

早期的 DSH `0.1.x` 兼容性记录、`security-scan` `0.1.0`–`0.17.1` 迭代记录以及早期独立 `wechat` 插件验证记录见 [archive/](archive/)。

这里也保留了统一 IM 早期微信回复、输入状态和媒体交付的验证记录，以及 [GitHub Workspace 0.3.7](archive/github-workspace-0.3.7.md) 的加密恢复复验。
