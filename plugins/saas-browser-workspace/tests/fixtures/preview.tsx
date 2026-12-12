import { createRoot } from 'react-dom/client'
import { useState, useSyncExternalStore } from 'react'
import { AgentState, type AgentRemote } from '../../src/agent-contract.js'
import { agentZh } from '../../src/agent-locales.js'
import { agentStyles } from '../../src/client/agent-styles.js'
import { QueryResults } from '../../src/client/QueryResults.js'
import { Icon } from '../../src/client/Icon.js'
import { createWorkspaceStore } from '../../src/client/workspace-store.js'

const tickets = [
  ['支付回调偶发超时', '故障', '收银台在晚高峰出现重复回调，部分订单状态更新延迟。', 'P1', '支付'],
  ['订单导出增加退款状态', '需求', '财务对账需要区分部分退款和全额退款。', 'P2', '订单'],
  ['结算页优惠金额显示异常', '故障', '组合优惠券抵扣后，移动端仍显示原价。', 'P1', '支付'],
  ['补齐退款通知的重试记录', '任务', '在订单时间线中展示每次重试的时间和结果。', 'P2', '订单'],
  ['账单支持按门店汇总', '需求', '店长希望每周查看各门店的交易总额和退款额。', 'P2', '支付'],
  ['清理过期的配送模板', '任务', '整理旧模板与配送区域的关系，交给运营复核。', 'P3', '配送'],
] as const
const listing = {
  id: '00000000-0000-4000-8000-000000000002', url: 'https://desk.example.test/issues', title: '工单中心',
  capturedAt: new Date().toISOString(), recordsState: 'ready' as const, text: '', controls: [], truncated: false,
  records: tickets.map(([name, type, description, ...tags], index) => ({
    id: 'r' + index, name, type, description, tags, version: '', actions: [],
  })),
}
const state = AgentState.parse({ sessionId: 'preview', configured: true, siteName: listing.title, phase: 'ready',
  operation: '', title: listing.title, browserReady: false, revision: 1, listing })
const unsupported = async () => { throw new Error('offline-preview') }
const remote: AgentRemote = {
  state: async () => structuredClone(state),
  async call(method, payload) {
    if (method !== 'select' || !payload || typeof payload !== 'object' || !('recordId' in payload)) return unsupported()
    state.selected = listing.records.find(row => row.id === payload.recordId)
    state.selectedId = state.selected?.id
    state.revision++
  },
  live: unsupported, frame: unsupported,
}
const store = createWorkspaceStore(remote, state.sessionId)

function Preview() {
  const [dark, setDark] = useState(false)
  const { state: current, filters } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const steps = [
    { label: '试着点一下「支付」标签', done: !!(filters?.tags.length || filters?.type || filters?.query) },
    { label: '挑两条工单，分别点「对比」', done: filters?.compare.length === 2 },
    { label: '选一条，让 Agent 查看', done: !!current?.selected },
  ]
  return <main data-dark={dark}>
    <div className="demo">
      <header>
        <strong><Icon name="browser" size={22} />DSH Workbench <span>/</span> SaaS 工作台</strong>
        <button onClick={() => setDark(!dark)}>{dark ? '浅色' : '深色'}</button>
      </header>
      <div className="stage">
        <section className="intro">
          <div className="kicker"><i /> 离线交互示例</div>
          <h1>在对话里，<br />挑出<span>那条工单</span>。</h1>
          <p>把查询交给 Agent。你可以一边缩小范围，一边对照候选记录，选好后再继续。</p>
          <ol>{steps.map(({ label, done }, index) => <li key={label} data-done={done}>
            <b>{done ? <Icon name="check" /> : index + 1}</b>{label}
          </li>)}</ol>
          <div className="note">使用虚构数据，不访问真实站点，不调用模型。</div>
        </section>
        <div className="conversation">
          <p className="question">帮我列出待处理的工单，等我选一条再查详情。</p>
          <section className="saas-agent saas-chat">
            <header className="saas-masthead">
              <span className="saas-brand"><Icon name="browser" size={22} /></span>
              <div><h2>{listing.title}</h2></div><small>示例数据</small>
            </header>
            <QueryResults store={store} observation={listing} t={key => agentZh[key]} compact />
          </section>
          <div role="status">{current?.selected && <p className="reply">已选「{current.selected.name}」。正式使用时，Agent 会在原会话中查看这条工单。</p>}</div>
        </div>
      </div>
    </div>
  </main>
}

const style = document.createElement('style')
style.textContent = agentStyles + `
body{margin:0;font:14px/1.6 system-ui,sans-serif}
main{--accent:#3059de;--muted:#51617a;--paper:#f6f8fc;min-height:100vh;color:#15213d;background:radial-gradient(ellipse at 76% 10%,#5377ff12,transparent 65%),var(--paper);box-sizing:border-box;padding:0 clamp(18px,5vw,78px) 40px}
main[data-dark=true]{--background:#20232b;--foreground:#f4f6fd;--accent:#8daaff;--muted:#b8c3db;--paper:#13151d;--dsw-alias-link:#88a6ff;color:var(--foreground)}
.demo{max-width:1140px;margin:auto}
.demo>header,.demo>header strong,.intro li,.kicker{display:flex;align-items:center;gap:10px}
.demo>header{justify-content:space-between;padding:22px 0;border-bottom:1px solid #8591a434}
.demo>header svg,.intro h1 span,.kicker{color:var(--accent)}
.demo>header span{opacity:.28;font-weight:400}
.demo>header button{background:none;border:1px solid #8591a44d;color:inherit;border-radius:8px;padding:6px 12px;cursor:pointer}
.stage{display:grid;grid-template-columns: minmax(310px,.94fr) minmax(0,1.65fr);gap:6%;padding-top:40px}
.intro{padding-top:clamp(30px,6vw,88px)}
.kicker{font-size:13px;font-weight:600;letter-spacing:.08em}
.kicker i{height:7px;width:7px;border-radius:100%;background:currentColor;box-shadow:0 0 0 4px #5274fb1c}
.intro h1{font-size:clamp(40px,4.4vw,58px);line-height:1.24;letter-spacing:-.055em;margin:20px 0}
.intro>p{max-width:340px;color:var(--muted);font-size:16px;line-height:1.84}
.intro ol{padding:0;margin:32px 0}
.intro li{margin:14px 0;font-weight:530;gap:12px}
.intro b{display:grid;place-items:center;border-radius:50%;color:var(--muted);border:1px solid #8591a44d;width:24px;height:24px;font-size:12px}
.intro li[data-done=true] b{color:white;background:var(--accent);border-color:transparent}
main[data-dark=true] .intro li[data-done=true] b{color:#101939}
.note{font-size:12px;color:var(--muted)}
.conversation{min-width:0}
.question,.reply{margin:0 0 18px auto;width:fit-content;background:#5475ef19;border-radius:16px 16px 3px 16px;padding:11px 16px}
.reply{margin:16px auto 0 0;border-radius:16px 16px 16px 3px}
.demo .saas-chat{padding:clamp(14px,2vw,22px);box-shadow:0 12px 38px #1a34630a,0 3px 6px #1a346305}
@media(max-width:890px){
  .demo{max-width:680px}
  .stage{display:block;padding-top:18px}
  .intro{padding:0 0 16px}
  .intro h1{font-size:clamp(20px,5vw,30px);margin:6px 0}
  .intro h1 br,.intro ol,.intro>p,.kicker{display:none}
  .demo>header{padding:15px 0}
}
@media(max-width:430px){
  main{padding-inline:12px}
  .demo>header strong{gap:6px;font-size:12px}
  .demo>header button{padding:5px 9px}
  .question{font-size:13px}
}
`
document.head.append(style)
createRoot(document.getElementById('root')!).render(<Preview />)
