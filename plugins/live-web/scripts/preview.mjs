// Bundle the real Live Web Open Data-Bound GenUI + session dock with synthetic data. Works directly from disk.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'tsdown'
import config from '../tsdown.client.config.ts'

const scratch = await mkdtemp(join(tmpdir(), 'live-web-preview-'))
try {
  await build({
    ...config,
    plugins: [...config.plugins, {
      name: 'unused-host-code-renderers',
      resolveId(id) { if (id === '@deepseek-ai/dsh-client-ui-primitives') return '\0host-code-renderers.js' },
      load(id) { if (id === '\0host-code-renderers.js') return 'const unsupported=()=>{throw new Error("Host-only primitive unused in preview")};export {unsupported as CodeBlock,unsupported as DiffBlock,unsupported as JsonTree,unsupported as writeClipboard};' },
    }],
    config: false, entry: { preview: 'tests/fixtures/preview.tsx' }, outDir: scratch, platform: 'browser',
    format: 'esm', minify: true, define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    deps: { alwaysBundle: [/./] }, outputOptions: { codeSplitting: false, entryFileNames: 'preview.js' },
  })
  const js = await readFile(join(scratch, 'preview.js'), 'utf8')
  const dir = resolve('../../dist')
  await mkdir(dir, { recursive: true })
  const path = join(dir, 'live-web-preview.html')
  await writeFile(path, `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline'">
<title>实时网页 · Live Web 离线交互体验</title><body><div id="root"></div><script type="module">${js.replaceAll(/<\/script/gi, '<\\/script')}</script></body></html>`)
  console.log(path)
} finally {
  await rm(scratch, { recursive: true, force: true })
}
