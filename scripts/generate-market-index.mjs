/**
 * Generate a DSH Format-1 Plugin Market Index (`dsh-market-index.json`) from `marketplace.json`
 * and plugin manifests, validated directly by `@deepseek-ai/dsh-plugin-market-index`.
 */
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
export const DEFAULT_INDEX_URL = 'https://raw.githubusercontent.com/shamcleren/dsh-plugins/main/dsh-market-index.json'
const REPO_URL = 'https://github.com/shamcleren/dsh-plugins'
const NPM_PUBLISHED_PACKAGES = new Set(['@shamcleren/dsh-security-scan'])

const PLUGIN_CATALOG_META = {
  im: {
    category: 'channels',
    rank: 1,
    labels: ['flagship', 'remote-ready'],
    title: { en: 'IM Workbench (WeChat & WeCom)', zh: 'IM 工作台（微信与企业微信）' },
    description: {
      en: 'Unified personal WeChat and WeCom AI Bot channels with shared sessions, remote approvals, and cross-platform im_notify delivery.',
      zh: '统一管理个人微信与企业微信机器人，支持多会话路由、远程审批、跨平台主动通知与远程主机部署。',
    },
    keywords: ['im', 'wechat', 'wecom', 'channel', 'bot', 'notifications', 'remote'],
  },
  'security-scan': {
    category: 'security',
    rank: 2,
    labels: ['flagship', 'remote-ready', 'npm'],
    title: { en: 'Code Security Scan', zh: '代码安全扫描工作台' },
    description: {
      en: 'Local SAST (Semgrep), Gitleaks secrets, OSV dependencies, read-only HTTP baseline, evidence-backed AI audit, repair-rescan loop, and optional IM alerts.',
      zh: '免模型 Token 静态规则、密钥与 OSV 依赖扫描、只读运行时基线、证据化 AI 审计、分支修复复扫闭环与可选 IM 推送。',
    },
    keywords: ['security', 'sast', 'semgrep', 'gitleaks', 'osv', 'devsecops', 'audit', 'sarif'],
  },
  'live-web': {
    category: 'browser',
    rank: 3,
    labels: ['flagship'],
    title: { en: 'Live Web', zh: '实时网页（Live Web）' },
    description: {
      en: 'Open any live HTTPS website right inside chat as an interactive data-bound UI—no MCP or pre-config needed. Handles login takeover and per-action write approval inline.',
      zh: '在对话里直接打开任意实时 HTTPS 网页并渲染开放式数据绑定交互界面，无需 MCP 或预配站点；登录接管与写操作审批自然融入当前会话。',
    },
    keywords: ['browser', 'live-web', 'web', 'genui', 'filter', 'compare', 'cdp', 'hitl', 'approval', 'automation'],
  },
  'github-workspace': {
    category: 'workspace',
    rank: 4,
    labels: ['remote-ready'],
    title: { en: 'GitHub Workspace', zh: 'GitHub 项目工作区' },
    description: {
      en: 'Auto-managed GitHub CLI, org repository browsing, git-crypt encrypted repo unlocking, diff-preview commits, and per-project auto-sync.',
      zh: '自动准备 GitHub CLI、按组织接入仓库、git-crypt 加密解锁、差异预览提交与按项目自动同步。',
    },
    keywords: ['github', 'git', 'git-crypt', 'workspace', 'sync'],
  },
  'web-search': {
    category: 'productivity',
    rank: 5,
    labels: ['remote-ready'],
    title: { en: 'Free Web Search (Exa MCP)', zh: '免费联网搜索（Exa MCP）' },
    description: {
      en: 'Zero-config public web search and page reading over Exa hosted MCP without an API key, with configurable endpoint and reconnect policy.',
      zh: '免 API Key 接入 Exa 托管 MCP 提供联网搜索与正文读取，支持自定义端点与高可用重连策略。',
    },
    keywords: ['search', 'exa', 'mcp', 'web', 'research'],
  },
  'wecom-tools': {
    category: 'productivity',
    rank: 6,
    labels: [],
    title: { en: 'WeCom Office Tools', zh: '企业微信办公工具' },
    description: {
      en: 'Bundled WeCom Unified Skill for docs, smart sheets, calendars, meetings, todos, drive, email, and team chat summaries.',
      zh: '提供企业微信文档、智能表格、日程、会议、待办、微盘与群聊摘要的独立办公 Skill 能力包。',
    },
    keywords: ['wecom', 'office', 'docs', 'calendar', 'skill'],
  },
  'trusted-marketplace': {
    category: 'workspace',
    rank: 7,
    labels: ['remote-ready'],
    title: { en: 'Git Repository Marketplace', zh: 'Git 仓库签名目录市场' },
    description: {
      en: 'Digest-verified single-source plugin catalog supporting public GitHub repositories and optional self-hosted GitLab OAuth origins.',
      zh: '支持 GitHub 公开仓库与可选自建 GitLab OAuth 源的强摘要校验插件目录管理页。',
    },
    keywords: ['marketplace', 'catalog', 'github', 'gitlab', 'sha256'],
  },
  'dsh-pet': {
    category: 'productivity',
    rank: 8,
    labels: ['macos'],
    title: { en: 'Desktop Pet', zh: 'macOS 桌面悬浮宠物' },
    description: {
      en: 'macOS floating desktop companion mapping live DSH session states to animations and clickable task cards, with custom pet pack import.',
      zh: '将 DSH 会话状态映射为桌面悬浮动画与可跳转任务卡，内置轻量起始宠物并支持导入自定义宠物包。',
    },
    keywords: ['pet', 'macos', 'status', 'desktop', 'companion'],
  },
  'desktop-share': {
    category: 'productivity',
    rank: 9,
    labels: ['macos'],
    title: { en: 'Desktop Share', zh: 'macOS 系统分享导入' },
    description: {
      en: 'Imports macOS Share Extension and WeChat-forwarded files directly into the active DSH conversation draft (requires optional macOS shell).',
      zh: '接收 macOS 分享扩展与微信转发文件并加入当前对话草稿（需配合可选 macOS 原生增强壳）。',
    },
    keywords: ['macos', 'share', 'wechat', 'draft', 'files'],
  },
}

async function loadMarketValidator(repo) {
  const require = createRequire(join(repo, 'runtime/package.json'))
  const modPath = require.resolve('@deepseek-ai/dsh-plugin-market-index')
  return await import(pathToFileURL(modPath).href)
}

function readGitInfo(repo) {
  const commit = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const timestamp = Number(execFileSync('git', ['-C', repo, 'show', '-s', '--format=%ct', 'HEAD'], { encoding: 'utf8' }).trim())
  return { commit, timestamp }
}

async function pluginDirectoriesByPackage(repo) {
  const map = new Map()
  for (const entry of await readdir(join(repo, 'plugins'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const manifest = JSON.parse(await readFile(join(repo, 'plugins', entry.name, 'package.json'), 'utf8'))
    map.set(manifest.name, { dir: entry.name, manifest })
  }
  return map
}

/**
 * Build and validate a DSH Format-1 plugin market index document.
 * @param {{ repo?: string, commit?: string, publishTimestamp?: number, indexUrl?: string, npmPackages?: Set<string> }} [options]
 */
export async function buildMarketIndex({
  repo = repoRoot,
  commit,
  publishTimestamp,
  indexUrl = DEFAULT_INDEX_URL,
  npmPackages = NPM_PUBLISHED_PACKAGES,
} = {}) {
  const catalog = JSON.parse(await readFile(join(repo, 'marketplace.json'), 'utf8'))
  const dirs = await pluginDirectoriesByPackage(repo)
  const git = (commit && Number.isInteger(publishTimestamp)) ? { commit, timestamp: publishTimestamp } : readGitInfo(repo)
  const effectiveCommit = commit ?? git.commit
  const effectiveTimestamp = publishTimestamp ?? git.timestamp

  const plugins = catalog.plugins.map((entry, idx) => {
    const info = dirs.get(entry.package)
    if (!info) throw new Error('Missing source directory for catalog package: ' + entry.package)
    const meta = PLUGIN_CATALOG_META[entry.id] ?? {
      category: 'productivity',
      rank: 50 + idx,
      labels: [],
      title: { en: entry.name, zh: entry.name },
      description: { en: info.manifest.description ?? entry.description, zh: entry.description },
      keywords: info.manifest.keywords ?? [],
    }
    const isNpm = npmPackages.has(entry.package)
    const source = isNpm
      ? { type: 'npm' }
      : { type: 'git', url: REPO_URL, commit: effectiveCommit, path: 'plugins/' + info.dir }
    const homepage = typeof info.manifest.homepage === 'string' && info.manifest.homepage.startsWith('https://github.com/')
      ? info.manifest.homepage
      : REPO_URL + '/tree/main/plugins/' + info.dir + '#readme'

    return {
      name: entry.package,
      title: meta.title,
      description: meta.description,
      author: 'shamcleren',
      homepage,
      repository: { url: REPO_URL, directory: 'plugins/' + info.dir },
      metadata: {
        category: meta.category,
        keywords: meta.keywords,
        labels: meta.labels,
        sortKeys: { recommended: meta.rank },
      },
      versions: [
        {
          version: entry.version,
          publishTimestamp: effectiveTimestamp,
          source,
          engines: { dsh: entry.dshVersion },
        },
      ],
    }
  }).sort((a, b) => (a.metadata.sortKeys.recommended ?? 99) - (b.metadata.sortKeys.recommended ?? 99))

  const document = {
    format: 1,
    title: {
      en: 'DSH Workbench Suite',
      zh: 'DSH 旗舰工作台插件套件',
    },
    description: {
      en: 'Curated DeepSeek Harness workbench plugins: unified WeChat/WeCom IM, local+AI code security audit, session-native Live Web interactive browser, and GitHub encrypted workspace.',
      zh: 'DeepSeek Harness 旗舰场景插件套件：统一微信/企微 IM、代码安全审计修复闭环、会话原生实时网页（Live Web）与 GitHub 加密工作区。',
    },
    metadata: {
      categories: {
        channels: { title: { en: 'Messaging & Channels', zh: '消息与渠道' } },
        security: { title: { en: 'Security & Audit', zh: '安全审计' } },
        browser: { title: { en: 'Live Web & Browser', zh: '实时网页与浏览器' } },
        workspace: { title: { en: 'Workspace & Git', zh: '工作区与代码' } },
        productivity: { title: { en: 'Productivity & Desktop', zh: '办公与桌面' } },
      },
      labels: {
        flagship: { title: { en: 'Flagship', zh: '核心旗舰' } },
        'remote-ready': { title: { en: 'Remote Ready', zh: '支持远程部署' } },
        macos: { title: { en: 'macOS', zh: 'macOS' } },
        npm: { title: { en: 'npm Direct', zh: 'npm 直装' } },
        experimental: { title: { en: 'Experimental', zh: '实验性' } },
      },
      sortKeys: {
        recommended: { title: { en: 'Recommended', zh: '推荐排序' }, order: 'asc' },
      },
    },
    plugins,
  }

  const { parseMarketIndex } = await loadMarketValidator(repo)
  const validated = parseMarketIndex(document, indexUrl)
  return validated
}

async function main() {
  const args = process.argv.slice(2)
  const checkOnly = args.includes('--check')
  const outFlag = args.find(arg => arg.startsWith('--out='))
  const outPath = resolve(repoRoot, outFlag ? outFlag.slice('--out='.length) : 'dsh-market-index.json')
  const doc = await buildMarketIndex({ repo: repoRoot })
  const text = JSON.stringify(doc, null, 2) + '\n'
  if (checkOnly) {
    const existing = await readFile(outPath, 'utf8')
    const parsedExisting = JSON.parse(existing)
    const { parseMarketIndex } = await loadMarketValidator(repoRoot)
    parseMarketIndex(parsedExisting, DEFAULT_INDEX_URL)
    if (parsedExisting.plugins.length !== doc.plugins.length) {
      throw new Error('dsh-market-index.json plugin count is out of sync with marketplace.json; run pnpm run market-index')
    }
    for (const expected of doc.plugins) {
      const actual = parsedExisting.plugins.find(p => p.name === expected.name)
      if (!actual || actual.versions[0]?.version !== expected.versions[0]?.version || actual.versions[0]?.engines?.dsh !== expected.versions[0]?.engines?.dsh) {
        throw new Error('dsh-market-index.json is out of sync for ' + expected.name + '; run pnpm run market-index')
      }
    }
    console.log('dsh-market-index.json is valid and aligned with marketplace.json (' + doc.plugins.length + ' plugins)')
    return
  }
  await writeFile(outPath, text, 'utf8')
  console.log('Generated ' + outPath + ' (' + doc.plugins.length + ' plugins, validated by @deepseek-ai/dsh-plugin-market-index)')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { await main() }
  catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1 }
}
