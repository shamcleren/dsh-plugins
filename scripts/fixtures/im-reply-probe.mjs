/** Exercise the packed reply observer against the isolated official Host journal. */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function verifyImReply(ctx, profile, home) {
  const lib = join(profile, 'node_modules/@shamcleren/dsh-im/lib')
  const { createHostApi } = await import(pathToFileURL(join(lib, 'core/host-api.js')).href)
  const { WeChatConversationRouter } = await import(pathToFileURL(join(lib, 'adapters/wechat/router.js')).href)
  const { sendMessage, sendTyping } = await import(pathToFileURL(join(lib, 'adapters/wechat/api.js')).href)
  const { ConversationBindings } = await import(pathToFileURL(join(lib, 'adapters/wechat/bindings.js')).href)
  const { conversationKeyFor } = await import(pathToFileURL(join(lib, 'adapters/wechat/inbound.js')).href)
  const bindingFile = join(home, 'fixture-wechat-bindings.json')
  const bindings = await ConversationBindings.open(bindingFile)
  const sessionId = 'session-wechat-journal-smoke'
  const sourceReply = '## Plan\n\n- Alpha\n- Beta\n\n| Item | Status |\n| --- | --- |\n| x | done |'
  const displayedReply = '【Plan】\n- Alpha\n- Beta\n- Item：x；Status：done'
  const session = ctx.sessions.create(sessionId, { meta: { cwd: home } })
  const { createPresentedFileReader } = await import(pathToFileURL(join(lib, 'adapters/wechat/files.js')).href)
  const readPresentedFile = createPresentedFileReader(ctx)
  const jpg = join(home, 'probe.jpg'), imageBytes = Buffer.from('ffd8ffe000104a464946', 'hex')
  await writeFile(jpg, imageBytes)
  const deliveredImages = []
  // Deliberately exclude channel mux notifications. The official controller's
  // follower must recover both its opening snapshot and subsequent appends.
  const api = createHostApi(ctx, () => false)
  const ok = (rpcId, value) => ({ rpcId, result: { ok: true, value } })
  let finishModel
  const refreshed = new Promise(resolve => { finishModel = resolve })
  let modelTask, stopping = false
  api.sessions.create = async request => ok(request.rpcId, { sessionId })
  api.sessions.prompt = async request => {
    // Replace only model execution; Session validation, inspection, paging and
    // following use the running official Host and the installed catalog package.
    session.append('turn/start', { turn: 1 })
    session.append('step/start', { turn: 1, step: 1 })
    session.append('user/message', {
      id: 'fixture-user', role: 'user', source: { kind: 'user', rpcId: request.rpcId },
      content: [{ type: 'text', text: 'fixture prompt' }],
    }, { surfaceOp: 'append' })
    // Finish only after the actual HTTP sender renews typing, not after a fixed sleep.
    modelTask = refreshed.then(() => {
      if (stopping) return
      session.append('assistant/message', {
        turn: 1, step: 1, stream: [],
        message: { id: 'fixture-assistant', role: 'assistant',
          source: { kind: 'model', provider: 'fixture', model: 'fixture' },
          content: [{ type: 'text', text: sourceReply }] },
      }, { surfaceOp: 'append' })
      session.append('deliverables/presented', { turn: 1, callId: 'present-probe', files: [{ path: jpg }] })
      session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    })
    return ok(request.rpcId, { accepted: true })
  }
  let finish
  const replied = new Promise(resolve => { finish = resolve })
  let cancelTyping
  const typingCancelled = new Promise(resolve => { cancelTyping = resolve })
  const replies = []
  const typingStates = []
  const ilink = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString())
    response.writeHead(200, { 'content-type': 'application/json' })
    if (request.url === '/ilink/bot/getconfig') response.end('{"typing_ticket":"fixture-ticket"}')
    else if (request.url === '/ilink/bot/sendtyping') {
      typingStates.push(body.status)
      response.end('{"ret":0}')
      if (typingStates.filter(status => status === 1).length >= 2) finishModel()
      if (body.status === 2) cancelTyping()
    } else response.end('{"message_id":9223372036854775807}')
  })
  await new Promise(resolve => ilink.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${ilink.address().port}`
  const router = new WeChatConversationRouter(api, {
    async sendText(userId, text, token) {
      await sendMessage({ baseUrl, token: 'fixture-token', userId, contextToken: token,
        item: { type: 1, text_item: { text } } })
      replies.push({ userId, text, token })
      finish()
    },
    async sendImage(_userId, bytes) { assert.deepEqual(bytes, imageBytes); deliveredImages.push(bytes) },
    async sendFile() { throw Error('JPEG misrouted as file') },
    async sendVideo() {},
    typing: (userId, status, contextToken, signal) => sendTyping({ baseUrl, token: 'fixture-token', userId, status, contextToken, signal }),
  }, ctx.logger('im-reply-smoke'), {
    adminUsers: ['fixture-peer'], thinkingText: 'fixture thinking', turnTimeoutMs: 1_000,
    mediaMaxBytes: 1024, sendTyping: true,
  }, {
    bindings, readPresentedFile,
    defaultWorkspace: { workspaceId: 'fixture-workspace', path: home, title: 'Fixture', sessionIds: [] },
  })
  let timer
  try {
    router.start()
    await router.accept({ accountId: 'fixture-account', messageId: 'fixture-message', userId: 'fixture-peer',
      contextToken: 'fixture-context', content: [{ type: 'text', text: 'fixture prompt' }] })
    await Promise.race([Promise.all([replied, typingCancelled]), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Packaged IM reply observer did not settle')), 20_000)
    })])
    assert.deepEqual(replies, [
      { userId: 'fixture-peer', text: displayedReply, token: 'fixture-context' },
    ])
    assert.deepEqual(typingStates, [1, 1, 2])
    assert.equal(deliveredImages.length, 1)
    // Titles, roster reads and history reopening use the packed implementation
    // and real Host services; no model call is needed for navigation.
    const peer = { accountId: 'fixture-account', userId: 'fixture-peer', contextToken: 'fixture-context' }
    const key = conversationKeyFor(peer)
    const secondId = 'session-wechat-navigation-smoke'
    await ctx.sessions.flush(session)
    const firstWorkspace = await ctx.workspaceRegistry.create(home)
    await firstWorkspace.setTitle('Fixture original workspace')
    await firstWorkspace.attachSession(sessionId)
    const secondPath = join(home, 'second-workspace')
    await mkdir(secondPath, { recursive: true })
    const secondWorkspace = await ctx.workspaceRegistry.create(secondPath)
    await secondWorkspace.setTitle('Fixture second workspace')
    const second = ctx.sessions.create(secondId, { meta: { cwd: secondPath } })
    await ctx.sessions.flush(second)
    await secondWorkspace.attachSession(secondId)
    // The title service accepts these attached fixture Sessions directly. The
    // controller's rename would resume an Agent, which this model-free probe lacks.
    ctx.sessionTitle.rename(session, '【微信】Fixture original topic')
    ctx.sessionTitle.rename(second, '【微信】Fixture second topic')
    await ctx.sessions.flush(session)
    await ctx.sessions.flush(second)
    await bindings.set(key, secondId)
    await router.accept({ ...peer, messageId: 'fixture-list', content: [{ type: 'text', text: '/session' }] })
    assert.match(replies.at(-1).text, /\[1\] Fixture original topic · 工作区：Fixture original workspace/u)
    assert.match(replies.at(-1).text, /\[2\] Fixture second topic（当前） · 工作区：Fixture second workspace/u)
    assert.ok(!replies.at(-1).text.includes('【微信】'))
    await router.accept({ ...peer, messageId: 'fixture-workspaces', content: [{ type: 'text', text: '/workspace' }] })
    assert.match(replies.at(-1).text, /\n- Fixture original workspace/u)
    assert.match(replies.at(-1).text, /\n- Fixture second workspace（当前）/u)
    assert.doesNotMatch(replies.at(-1).text, /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/u)
    await router.accept({ ...peer, messageId: 'fixture-help', content: [{ type: 'text', text: '/help' }] })
    assert.match(replies.at(-1).text, /【会话与工作区】\n\n- \/session：/u)
    await secondWorkspace.setTitle('Fixture renamed workspace')
    await router.accept({ ...peer, messageId: 'fixture-renamed-workspace', content: [{ type: 'text', text: '/session' }] })
    assert.match(replies.at(-1).text, /\[2\] Fixture second topic（当前） · 工作区：Fixture renamed workspace/u)
    await router.accept({ ...peer, messageId: 'fixture-switch', content: [{ type: 'text', text: '/session 1' }] })
    assert.equal(bindings.current(key, ''), sessionId)
    const reopened = await ConversationBindings.open(bindingFile)
    assert.equal(reopened.current(key, ''), sessionId)
    assert.deepEqual(reopened.list(key, ''), [sessionId, secondId])
    return true
  } finally {
    clearTimeout(timer)
    stopping = true
    finishModel()
    await modelTask
    try { await router.stop() }
    finally { await new Promise(resolve => ilink.close(resolve)) }
  }
}
