// Bundle the real picker with synthetic records. The HTML works directly from disk.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'tsdown'

const scratch = await mkdtemp(join(tmpdir(), 'saas-preview-'))
try {
  await build({
    config: false, entry: { preview: 'tests/fixtures/preview.tsx' }, outDir: scratch, platform: 'browser',
    format: 'esm', minify: true, define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    deps: { alwaysBundle: [/./] }, outputOptions: { codeSplitting: false, entryFileNames: 'preview.js' },
  })
  const js = await readFile(join(scratch, 'preview.js'), 'utf8')
  const dir = resolve('../../dist')
  await mkdir(dir, { recursive: true })
  const path = join(dir, 'saas-preview.html')
  await writeFile(path, `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline'">
<title>SaaS 工作台 · 离线体验</title><body><div id="root"></div><script type="module">${js.replaceAll(/<\/script/gi, '<\\/script')}</script></body></html>`)
  console.log(path)
} finally {
  await rm(scratch, { recursive: true, force: true })
}
