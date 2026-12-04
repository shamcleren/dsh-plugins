export const zh = {
  tab: 'Git 仓库市场', source: '可信来源', connected: '已连接', disconnected: '未配置（可选）', configure: '来源设置', refresh: '刷新目录',
  optionalSource: 'Git 仓库市场为可选功能。你可以继续使用 DSH 和其他已安装的市场；需要从 Git 仓库安装插件时再打开“来源设置”。',
  installed: '已安装', available: '目录插件', compatible: '兼容', updates: '可更新', search: '搜索名称、包名或描述', all: '全部',
  install: '安装', updateInstructions: '升级说明', updateOffline: '本仓库安装的升级方式：退出 DSH，在仓库执行 dhp update，然后重新打开。自定义目录请使用相同的 --dir；其他安装方式请按其说明升级。', remove: '卸载', removing: '正在卸载…', working: '处理中…',
  installedTag: '已安装', incompatible: '此目录版本不兼容当前 DSH', empty: '没有符合条件的插件。', emptyInstalled: '当前 profile 没有安装目录中的插件。',
  changesApplied: '变更已生效。',
  restartPending: '变更已经写入 profile；完成本轮操作后统一重启即可生效。', restartNow: '立即重启', restartSent: '已请求原生 Host 重启。',
  error: '操作失败', retry: '重试', sourceSummary: '单一可信仓库 · 摘要校验 · 遵循宿主脚本权限', repositoryUrl: '仓库地址', sourceHint: '填写完整的 GitHub 公开仓库地址，或当前 Host 已配置的工蜂仓库地址。工蜂通过 OAuth 连接；GitHub 不需要授权。',
  sourceInvalid: '请填写完整的 HTTPS 仓库首页地址，不要包含分支、文件路径或查询参数。',
  sourceUntrusted: '该域名尚未配置为可信工蜂来源。请使用 GitHub，或在此插件配置中设置 gongfengBaseUrl 后再连接。',
  githubRateLimit: 'GitHub 访问限流，公开文件读取也暂不可用，请稍后重试。',
  githubNotPublic: '仓库或插件目录无法公开读取。请确认完整仓库地址正确，且仓库中存在 marketplace.json。',
  githubUnavailable: '无法连接 GitHub，请检查网络连接后重试。',
  oauthLogin: 'OAuth 登录并连接', oauthRelogin: '重新授权', openAuthorization: '打开授权页面',
  oauthConnected: '仓库已连接，插件目录已刷新。', oauthExpired: 'OAuth 授权等待超时，请重试。', save: '保存来源',
  confirmRemove: '确认从当前 profile 卸载该插件？', catalogCount: '目录总数', updateCount: '可更新', installedCount: '已安装',
} as const

export type LocaleKey = keyof typeof zh

export const en: Record<LocaleKey, string> = {
  tab: 'Git repository marketplace', source: 'Trusted source', connected: 'Connected', disconnected: 'Not configured (optional)', configure: 'Source settings', refresh: 'Refresh catalog',
  optionalSource: 'The Git repository marketplace is optional. You can keep using DSH and other installed marketplaces; open Source settings when you want plugins from a Git repository.',
  installed: 'Installed', available: 'Catalog', compatible: 'Compatible', updates: 'Updates', search: 'Search name, package, or description', all: 'All',
  install: 'Install', updateInstructions: 'Upgrade instructions', updateOffline: 'For a repository-managed installation, exit DSH, run dhp update in the repository, then reopen. Use the same --dir for a custom directory. Follow the upgrade instructions for other installations.', remove: 'Uninstall', removing: 'Uninstalling…', working: 'Working…',
  installedTag: 'Installed', incompatible: 'This catalog release is incompatible with the current DSH', empty: 'No plugins match the current filters.', emptyInstalled: 'The current profile has no catalog plugins installed.',
  changesApplied: 'Changes applied.',
  restartPending: 'Changes are saved to the profile; finish this batch and restart once to apply them.', restartNow: 'Restart now', restartSent: 'Native Host restart requested.',
  error: 'Operation failed', retry: 'Retry', sourceSummary: 'Single trusted repository · digest verification · Host script permissions', repositoryUrl: 'Repository URL', sourceHint: 'Enter a complete public GitHub repository URL or a Gongfeng repository on this Host’s configured origin. Gongfeng uses OAuth; GitHub needs no authorization.',
  sourceInvalid: 'Enter a complete HTTPS repository home URL without a branch, file path, or query.',
  sourceUntrusted: 'This origin is not configured as a trusted Gongfeng source. Use GitHub or set gongfengBaseUrl in this plugin’s configuration before connecting.',
  githubRateLimit: 'GitHub is rate limited and public file access is also unavailable. Retry later.',
  githubNotPublic: 'The repository or catalog is not publicly readable. Check the full repository URL and its marketplace.json file.',
  githubUnavailable: 'Could not connect to GitHub. Check the network and retry.',
  oauthLogin: 'Connect with OAuth', oauthRelogin: 'Authorize again', openAuthorization: 'Open authorization page',
  oauthConnected: 'Repository connected and catalog refreshed.', oauthExpired: 'OAuth authorization timed out; try again.', save: 'Save source',
  confirmRemove: 'Uninstall this plugin from the current profile?', catalogCount: 'Catalog', updateCount: 'Updates', installedCount: 'Installed',
}
