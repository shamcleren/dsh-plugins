import type { Site, ExecutionRule } from './site.js'
import type { AgentRecord, PageDocument, PageBlock, PageField, TableRowAction } from './agent-contract.js'

/** Retained only through a Playwright handle in the owning frame. Nothing is installed on window. */
export function createPageTracker({ epoch, card }: { epoch: string; card: string }) {
  let dirty = false, serial = 0
  const ids = new WeakMap<Element, { key: string; owner: Element | null; signature: string }>()
  let wake: ((changed: boolean) => void) | undefined
  const mark = () => {
    dirty = true
    wake?.(true)
    wake = undefined
  }
  const observer = new MutationObserver(mark)
  const roots = new Set<Document | ShadowRoot>()
  const detach = () => {
    observer.disconnect()
    for (const root of roots) {
      root.removeEventListener('input', mark, true)
      root.removeEventListener('change', mark, true)
    }
    roots.clear()
  }
  return {
    disconnect() { detach(); wake?.(false); wake = undefined },
    changed() {
      if (observer.takeRecords().length) mark()
      return dirty
    },
    waitForChange() {
      if (dirty) return Promise.resolve(true)
      return new Promise<boolean>(resolve => { wake = resolve })
    },
    watch(next: Array<Document | ShadowRoot>) {
      detach()
      dirty = false
      for (const root of next) {
        roots.add(root)
        observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true })
        root.addEventListener('input', mark, true)
        root.addEventListener('change', mark, true)
      }
    },
    identify(el: Element) {
      // Virtualized lists can reuse the same node. Keep its row signature in the
      // frame and only send an opaque identity to the browser adapter.
      const owner = el.closest('tr,[role=row],li,article,[role=listitem],[data-row-key],[data-id]') ?? el.closest(card)
      const signature = JSON.stringify([location.href, el.getAttribute('href'), el.getAttribute('name'),
        el.id, el.getAttribute('type'), el.getAttribute('formaction'), el.getAttribute('data-id'),
        owner && [owner.id, owner.getAttribute('data-row-key'), owner.getAttribute('data-id'),
          owner.querySelector('a[href]')?.getAttribute('href'), owner.textContent?.slice(0, 4000)]])
      const previous = ids.get(el)
      if (previous?.owner === owner && previous.signature === signature) return previous.key
      const key = epoch + ':' + ++serial
      ids.set(el, { key, owner, signature })
      return key
    },
  }
}

/** Runs in the page's main frame. Read only DOM/ARIA, with shared masking and bounded output. */
export function observePage({ selectors, readLabels, rule, emptyText, masks, approvalEnabled, recordLimit, maxRecords, tracker, sessionMode = false }: {
  recordLimit: number
  maxRecords: number
  tracker: ReturnType<typeof createPageTracker>
  selectors: Site['selectors']; readLabels: string[]; rule: ExecutionRule | undefined; emptyText: string; masks: string[]; approvalEnabled: boolean; sessionMode?: boolean
}) {

      const visible = (el: Element) => {
        if (!el.getClientRects().length) return false
        for (let current: Element | null = el; current; current = current.parentElement) {
          if (current instanceof HTMLDetailsElement && !current.open && current !== el && !current.querySelector(':scope > summary')?.contains(el)) return false
          const style = getComputedStyle(current)
          if (current.hasAttribute('hidden') || current.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false
        }
        return true
      }
      const text = (el: Element | null, limit = 1000) => ((el instanceof HTMLElement ? el.innerText : el?.textContent) ?? '').trim().slice(0, limit)
      const sensitive = /password|secret|token|api.?key|验证码|密码|密钥/i
      const address = (el: Element): string => {
        const parts: string[] = []; let current: Element | null = el
        while (current && current !== document.documentElement) {
          const element: Element = current, parent: Element | null = element.parentElement
          if (!parent) {
            const rootNode = element.getRootNode()
            if (rootNode instanceof ShadowRoot) {
              const siblings = Array.from(rootNode.children).filter(e => e.tagName === element.tagName)
              parts.unshift(element.tagName.toLowerCase() + ':nth-of-type(' + (siblings.indexOf(element) + 1) + ')')
              return address(rootNode.host) + ' >> ' + parts.join('>')
            }
            break
          }
          const siblings = Array.from(parent.children).filter(e => e.tagName === element.tagName)
          parts.unshift(element.tagName.toLowerCase() + ':nth-of-type(' + (siblings.indexOf(element) + 1) + ')'); current = parent
        }
        return 'html>' + parts.join('>')
      }
      const masked = Array.from(document.querySelectorAll(masks.join(',') || ':not(*)'))
      const inMask = (el: Element) => {
        for (let cur: Element | null = el; cur; ) {
          if (masked.some(root => root === cur || root.contains(cur))) return true
          if (cur.parentElement) cur = cur.parentElement
          else {
            const rootNode = cur.getRootNode()
            cur = rootNode instanceof ShadowRoot ? rootNode.host : null
          }
        }
        return false
      }
      const editorSelector = '.monaco-editor,.cm-editor,.CodeMirror,[role=application]'
      const expandedShadowHosts = new Set<Element>()
      const searchRoots: Array<Document | ShadowRoot> = [document]
      if (sessionMode) {
        const collectShadowRoots = (root: Document | ShadowRoot, depth: number) => {
          if (depth > 3 || searchRoots.length >= 5) return
          for (const candidate of Array.from(root.querySelectorAll('*')).slice(0, 2000)) {
            if (searchRoots.length >= 5) break
            if (!candidate.shadowRoot || !visible(candidate) || inMask(candidate) || candidate.matches(editorSelector)) continue
            const rect = candidate.getBoundingClientRect()
            if (rect.width < 240 || rect.height < 160) continue
            expandedShadowHosts.add(candidate)
            searchRoots.push(candidate.shadowRoot)
            collectShadowRoots(candidate.shadowRoot, depth + 1)
          }
        }
        collectShadowRoots(document, 0)
      }
      tracker.watch(searchRoots)
      const queryAllRoots = (selector: string): Element[] => {
        const out: Element[] = []
        for (const root of searchRoots) out.push(...Array.from(root.querySelectorAll(selector)))
        return out
      }
      const scope = rule ? document.querySelector(rule.scope) : null
      const modalContainerSelector = 'dialog[open],[role=dialog],[aria-modal=true],[class*="dialog"],[class*="modal"],[class*="popup"],[class*="drawer"],[class*="popover"],[class*="changelog"]'
      const closeIconSelector = '[class*="dialog-close"],[class*="modal-close"],[class*="close-btn"],[class*="icon-close"],[aria-label*="关闭"],[aria-label*="Close"]'
      const allElements = queryAllRoots('input:not([type=hidden]),textarea,select,[contenteditable=true],button,[role=button],a,[role=tab],[role=switch],[role=checkbox],[role=radio],[role=combobox],[role=textbox],summary,[aria-expanded],[onclick],' + closeIconSelector).filter(visible)
      if (sessionMode && allElements.length < 160) {
        const seenEl = new Set<Element>(allElements)
        for (const candidate of queryAllRoots('[tabindex="0"],li').slice(0, 800)) {
          if (allElements.length >= 160) break
          if (seenEl.has(candidate) || !visible(candidate) || inMask(candidate)) continue
          if (candidate.matches('html,body,nav,main,header,footer')) continue
          if (getComputedStyle(candidate).cursor !== 'pointer') continue
          if (candidate.querySelector('a,button,[role=button],input,textarea,select')) continue
          const txt = text(candidate, 120)
          if (txt.length < 2 || txt.length > 100) continue
          seenEl.add(candidate)
          allElements.push(candidate)
        }
      }
      const labelledBy = (el: Element) => (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)).filter((node): node is HTMLElement => !!node && !inMask(node) && visible(node)).map(node => text(node, 200)).join(' ').trim()
      const nativeLabel = (el: Element) => {
        const label = (el as HTMLInputElement).labels?.[0]
        if (!label || inMask(label)) return ''
        const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT)
        let value = '', visited = 0
        for (let node = walker.nextNode(); node && value.length < 200 && visited++ < 100; node = walker.nextNode()) {
          const parent = node.parentElement
          if (parent && !inMask(parent) && !parent.closest('input,textarea,select,button,[contenteditable],script,style,[hidden],[aria-hidden=true]')) value += node.textContent ?? ''
        }
        return value.trim().slice(0, 200)
      }
      const labelOf = (el: Element) => {
        const direct = el.getAttribute('aria-label') || labelledBy(el) || el.getAttribute('aria-placeholder') || nativeLabel(el) || text(el, 200) || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name')
        if (direct) return direct
        if (el.matches(closeIconSelector) && el.closest(modalContainerSelector)) return '关闭弹窗'
        return el.tagName.toLowerCase()
      }
      const hiddenField = (el: Element) => inMask(el) || (el as HTMLInputElement).type === 'password' || sensitive.test(labelOf(el) + ' ' + el.getAttribute('name') + ' ' + el.id + ' ' + (el as HTMLInputElement).autocomplete)
      const redacted = new Set([...allElements.filter(hiddenField), ...masked])
      for (const term of queryAllRoots('dt')) if (sensitive.test(text(term, 200)) && term.nextElementSibling?.tagName === 'DD') redacted.add(term.nextElementSibling)
      const safeText = (root: Node, limit: number) => {
        let remaining = limit, visited = 0
        const collect = (node: Node): string => {
          if (remaining <= 0 || ++visited > 20000) return ''
          if (node instanceof Element && (redacted.has(node) || inMask(node) || node.matches('script,style,noscript,template') || !visible(node))) return ''
          if (node.nodeType === Node.TEXT_NODE) { const value = (node.textContent ?? '').slice(0, remaining); remaining -= value.length; return value }
          const children: Node[] = Array.from(node.childNodes)
          if (node instanceof Element && node.shadowRoot && expandedShadowHosts.has(node)) {
            children.push(...Array.from(node.shadowRoot.childNodes))
          }
          return children.map(collect).join(node instanceof Element && /^(DIV|P|SECTION|ARTICLE|LI|BR|H[1-6])$/.test(node.tagName) ? '\n' : '')
        }
        return collect(root).trim().slice(0, limit)
      }
      const fieldText = (el: Element | null, limit: number) => el && !inMask(el) ? safeText(el, limit) : ''
      const hasLoginInput = queryAllRoots('input[type=password]').some(visible)
      const sessionDenied = /保存|发布|删除|移除|销毁|注销|退出|支付|付款|购买|下单|转账|提交|发送|确认|审批|批准|拒绝|重置|清空|分享|权限|上传|下载|导出|导入|授权|解绑|\b(?:save|publish|delete|remove|destroy|logout|sign\s*out|pay\s*now|checkout|purchase|buy\s*now|place\s*order|transfer|submit|send|confirm|approve|reject|reset|clear|share|permission|upload|download|export|import|authorize|revoke)\b/i
      const searchHint = /search|find|filter|query|搜索|检索|查找|筛选/i
      const universalReadLabels = ['Next', 'Previous', 'Prev', 'More', 'Filter', 'Sort', 'Show', 'Open', 'All', 'Refresh', '下一页', '上一页', '筛选', '排序', '更多', '展开', '全部', '刷新']
      const modalDismissLabels = ['关闭', '关闭弹窗', 'Close', '知道了', '我知道了', '稍后再说', '跳过', '暂不', 'Dismiss', '×', '✕', 'X']
      const safeSameOriginHref = (node: Element | null): string | undefined => {
        if (!(node instanceof HTMLAnchorElement)) return undefined
        const rawHref = node.getAttribute('href')?.trim() ?? ''
        if (!rawHref || (rawHref.startsWith('#') && !rawHref.startsWith('#/')) || /^javascript:/i.test(rawHref) || node.hasAttribute('download')) return undefined
        try {
          const resolved = new URL(node.href)
          if (resolved.origin === location.origin && ['https:', 'http:'].includes(resolved.protocol) && !resolved.username && !resolved.password) return resolved.href
        } catch { /* ignore invalid href */ }
        return undefined
      }
      const elements = allElements.slice(0, 160)
      if (rule && scope) for (const el of scope.querySelectorAll(rule.submit)) if (visible(el) && !elements.includes(el)) elements.push(el)
      const controls = elements.map((el, index) => {
        const input = el as HTMLInputElement
        const hidden = hiddenField(el)
        const label = hidden ? '[hidden field]' : labelOf(el)
        const choice = input.type === 'radio' || input.type === 'checkbox'
        const value = hidden ? '[hidden]' : choice ? (input.checked ? label : '')
          : el instanceof HTMLSelectElement ? Array.from(el.selectedOptions).map(option => option.text).join(', ')
          : ('value' in el ? String(input.value).slice(0, 3000) : el.matches('[contenteditable=true]') ? text(el, 3000) : '')
        const labelContext = label + ' ' + (el.getAttribute('title') ?? '')
        const denied = (sessionMode ? sessionDenied : /保存|发布|删除|分享|权限|上传|下载|save|publish|delete|share|permission|upload|download/i).test(labelContext)
        const message = !!rule && !!scope?.contains(el) && el.matches(rule.input) && !hidden && !denied && !input.disabled && !input.readOnly
        const submit = !!rule && !!scope?.contains(el) && el.matches(rule.submit) && !hidden && !denied
        const isCompactTextarea = el.tagName === 'TEXTAREA' && (Number(el.getAttribute('rows') || '1') <= 2)
        const universalSearch = !!sessionMode && !hidden && !denied && !input.disabled && !input.readOnly
          && (el.matches('input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=password]),[role=searchbox]') || isCompactTextarea)
          && (input.type === 'search' || el.getAttribute('role') === 'searchbox' || !!el.closest('search,[role=search],[class*="search"]') || searchHint.test(label + ' ' + (el.getAttribute('placeholder') ?? '') + ' ' + (el.getAttribute('name') ?? '')))
        const search = (el.matches(selectors.search) && !hidden && !denied && !input.disabled && !input.readOnly) || universalSearch
        const nativeDisclosure = !hidden && !denied && el.tagName === 'SUMMARY' && el.parentElement?.tagName === 'DETAILS'
          && el.parentElement.querySelector(':scope > summary') === el
        const normalized = label.replace(/[\s\uE000-\uF8FF]/g, '')
        const inModal = !!el.closest(modalContainerSelector)
        const isModalDismiss = !!sessionMode && !hidden && !input.disabled && !denied
          && ((el.matches(closeIconSelector) && inModal) || (inModal && modalDismissLabels.includes(normalized)))
        const navigation = !hidden && !input.disabled && !denied && (
          (el.matches('button,a,[role=button],[role=tab]') && readLabels.includes(normalized))
          || isModalDismiss
          || (!!sessionMode && (
            !!safeSameOriginHref(el)
            || el.matches('[role=tab]')
            || (el.matches('button,a,[role=button]') && universalReadLabels.includes(normalized))
          ))
        )
        const approval: NonNullable<import('./agent-contract.js').Control['approval']> = []
        if (approvalEnabled && !hidden && !input.disabled && !el.closest('[inert],[aria-disabled=true]') && !submit) {
          const isPointerSpaItem = !!sessionMode && (el.matches('[tabindex="0"],li') && getComputedStyle(el).cursor === 'pointer')
          if (!navigation && !nativeDisclosure && (isPointerSpaItem || el.matches('button,a[href],[role=button],[role=tab],[role=switch],[role=checkbox],[role=radio],input[type=checkbox],input[type=radio],input[type=button],input[type=submit],input[type=reset],[aria-expanded],[onclick]'))) approval.push('click')
          if (!message && !search && !input.readOnly && el.matches('textarea,[contenteditable=true],input:not([type]),input[type=text],input[type=number],input[type=email],input[type=url],input[type=search],input[type=tel]')) approval.push('fill')
          if (el.matches('select:not([multiple])')) approval.push('select')
        }
        const options = approval.includes('select') ? Array.from((el as HTMLSelectElement).options)
          .filter(option => option.value.length <= 2000 && !option.disabled && !option.hidden && !option.closest('optgroup[disabled]') && !inMask(option))
          .slice(0, 40).map(option => ({ label: option.label.slice(0, 200), value: option.value })) : undefined
        const identity = tracker.identify(el)
        return { ref: 'e' + index, selector: address(el), identity, label, role: el.getAttribute('role') || el.tagName.toLowerCase(), value,
          canFill: message || search, canClick: navigation || nativeDisclosure, sensitive: hidden,
          ...(approval.length ? { approval } : {}), ...(options ? { options } : {}),
          purpose: message ? 'message' as const : submit ? 'submit' as const : search ? 'search' as const : nativeDisclosure ? 'disclosure' as const : navigation ? 'navigation' as const : 'readonly' as const }
      })
      const cards = Array.from(document.querySelectorAll(selectors.card)).filter(visible)
      // Temporary DOM keys are replaced with opaque session IDs before the snapshot leaves AgentBrowser.
      const rowKey = (el: Element) => el.getAttribute('data-row-key') || el.getAttribute('data-id') || ''
      let records: AgentRecord[] = cards.slice(0, recordLimit).map(card => ({ id: rowKey(card),
        name: fieldText(card.querySelector(selectors.name), 500), type: fieldText(card.querySelector(selectors.type), 200), version: fieldText(card.querySelector(selectors.version), 200),
        description: fieldText(card.querySelector(selectors.description), 2000), tags: Array.from(card.querySelectorAll(selectors.tags)).filter(visible).map(el => fieldText(el, 200)).slice(0, 20),
        actions: controls.filter((control, i) => card.contains(elements[i]!) && control.purpose === 'navigation').map(({ ref, label }) => ({ ref, label })),
      })).filter(row => row.name)
      let recordColumns: string[] | undefined
      let recordSource: 'selector' | 'table' | 'collection' | undefined = records.length ? 'selector' : undefined
      let autoTruncated = false
      let available = cards.length, mounted = cards.length
      let tableLoading = false, unknownTotal = false
      const mainRoot = document.querySelector('main,[role=main]') ?? document.body
      const contentRoots: Array<Document | Element | ShadowRoot> = [mainRoot, ...searchRoots.slice(1)]
      const queryContent = (selector: string): Element[] => {
        const out: Element[] = []
        for (const r of contentRoots) out.push(...Array.from(r.querySelectorAll(selector)))
        return out
      }
      // Helper for split-header / fixed-column enterprise tables (ElementUI, AntD, BK-MagicBox, etc.).
      const isFixedCloneTable = (el: Element): boolean => {
        const cls = (el.parentElement?.className ?? '') + ' ' + (el.parentElement?.parentElement?.className ?? '')
        return /(?:table-fixed|fixed-left|fixed-right|sticky-left|sticky-right)/i.test(cls)
      }
      const isHeaderOnlyWrapper = (el: Element): boolean => /(?:table-header|header-wrapper)/i.test(el.parentElement?.className ?? '')
      const splitTableWrapper = (el: Element): Element | null => {
        const parent = el.parentElement
        if (!parent) return null
        if (/(?:body-wrapper|table-body|scroll-body|table-content)/i.test(parent.className)) {
          return parent.parentElement
        }
        return null
      }
      const readSplitTable = (table: Element): { columns: string[]; bodyRows: Element[]; fixedBodyTables: Element[] } | undefined => {
        const allRows = Array.from(table.querySelectorAll('tr,[role=row]')).filter(row => visible(row) && row.closest('table,[role=table],[role=grid]') === table)
        if (!allRows.length) return undefined
        let columns: string[] = []
        const bodyRows: Element[] = []
        for (const row of allRows) {
          const cells = Array.from(row.querySelectorAll('th,td,[role=cell],[role=columnheader],[role=rowheader],[role=gridcell]')).filter(cell => visible(cell) && cell.closest('tr,[role=row]') === row)
          if (!cells.length) continue
          if (!bodyRows.length && !columns.length && cells.every(cell => cell.matches('th,[role=columnheader]'))) {
            columns = cells.slice(0, 16).map(cell => fieldText(cell, 120))
          } else {
            bodyRows.push(row)
          }
        }
        const wrapper = splitTableWrapper(table)
        const fixedBodyTables: Element[] = []
        if (wrapper) {
          const siblingTables = Array.from(wrapper.querySelectorAll('table')).filter(t => t !== table && visible(t) && !inMask(t))
          for (const sib of siblingTables) {
            if (isFixedCloneTable(sib) && !isHeaderOnlyWrapper(sib)) fixedBodyTables.push(sib)
            const headerRow = sib.querySelector('thead tr, tr')
            const ths = headerRow ? Array.from(headerRow.querySelectorAll('th,[role=columnheader]')).filter(c => c.closest('tr') === headerRow) : []
            if (ths.length) {
              for (let i = 0; i < Math.min(ths.length, 16); i++) {
                if (columns[i]) continue
                const label = fieldText(ths[i]!, 120).replace(/\s+/g, ' ').trim()
                if (label) columns[i] = label
              }
            }
          }
        }
        columns = Array.from({ length: columns.length }, (_, i) => columns[i] ?? '')
        if (!bodyRows.length && columns.length < 2) return undefined
        return { columns, bodyRows, fixedBodyTables }
      }
      if (!records.length && selectors.card === ':not(*)') {
        // Zero-selector strategy 1: extract primary structured data table into interactive records.
        const tables = queryContent('table,[role=table],[role=grid]').filter(el => visible(el) && !inMask(el) && !isFixedCloneTable(el) && !isHeaderOnlyWrapper(el))
        let bestTable: { el: Element; columns: string[]; bodyRows: Element[]; fixedBodyTables: Element[] } | undefined
        for (const table of tables) {
          const parsed = readSplitTable(table)
          if (!parsed) continue
          const colCount = Math.max(parsed.columns.length, parsed.bodyRows[0]?.querySelectorAll('td,[role=cell],[role=gridcell]').length ?? 0)
          if (colCount >= 2 && (!bestTable || parsed.bodyRows.length > bestTable.bodyRows.length)) {
            bestTable = { el: table, ...parsed }
          }
        }
        if (bestTable) {
          mounted = bestTable.bodyRows.length
          const declared = Number(bestTable.el.getAttribute('aria-rowcount'))
          // ARIA row counts include headers, but the record list contains only data rows.
          const hasHeader = bestTable.el.querySelector('tr,[role=row]')?.querySelector('th,[role=columnheader]') && bestTable.columns.length > 0
          available = Math.max(mounted, Number.isSafeInteger(declared) ? declared - (hasHeader ? 1 : 0) : 0)
          tableLoading = !!bestTable.el.closest('[aria-busy=true]')
          unknownTotal = declared === -1 || tableLoading
          if (available > recordLimit || unknownTotal) autoTruncated = true
          const fixedRowsByTable = bestTable.fixedBodyTables.map(ft =>
            Array.from(ft.querySelectorAll('tbody tr, tr')).filter(row => visible(row) && row.closest('table') === ft),
          )
          const rawRows: Array<{ values: string[]; rowEl: Element; fixedRowEls: Element[] }> = []
          for (let rIdx = 0; rIdx < Math.min(bestTable.bodyRows.length, recordLimit); rIdx++) {
            const rowEl = bestTable.bodyRows[rIdx]!
            const cells = Array.from(rowEl.querySelectorAll('th,td,[role=cell],[role=columnheader],[role=rowheader],[role=gridcell]'))
              .filter(cell => visible(cell) && cell.closest('tr,[role=row]') === rowEl).slice(0, 16)
            const fixedRowEls = fixedRowsByTable.map(rows => rows[rIdx]).filter((r): r is Element => !!r)
            const values = cells.map((cell, cIdx) => {
              let val = fieldText(cell, 400).replace(/\s+/g, ' ').trim()
              if (!val && fixedRowEls.length) {
                for (const fr of fixedRowEls) {
                  const fCells = Array.from(fr.querySelectorAll('th,td')).filter(c => c.closest('tr') === fr)
                  const fCell = fCells[cIdx]
                  if (fCell) {
                    const fVal = fieldText(fCell, 400).replace(/\s+/g, ' ').trim()
                    if (fVal) { val = fVal; break }
                  }
                }
              }
              return val
            })
            rawRows.push({ values, rowEl, fixedRowEls })
          }
          // Drop completely empty utility/checkbox columns and align column headers.
          const maxCols = Math.min(16, Math.max(bestTable.columns.length, ...rawRows.map(r => r.values.length)))
          const activeColIndices: number[] = []
          for (let i = 0; i < maxCols; i++) {
            const hasHeader = !!bestTable.columns[i]?.trim()
            const hasValue = rawRows.some(r => !!r.values[i]?.trim())
            if (hasValue || (hasHeader && activeColIndices.length < 12)) activeColIndices.push(i)
            if (activeColIndices.length >= 12) break
          }
          const cols = activeColIndices.map((colIdx, pos) => bestTable!.columns[colIdx]?.trim() || `Column ${pos + 1}`)
          const typeCol = cols.findIndex(col => /type|status|state|kind|category|priority|severity|类型|状态|分类|级别|优先级/i.test(col))
          const versionCol = cols.findIndex(col => /version|ver|release|版本/i.test(col))
          const tagsCol = cols.findIndex(col => /tags?|labels?|标签|流水线组|分组/i.test(col))
          const extracted: AgentRecord[] = []
          for (const { values: fullValues, rowEl, fixedRowEls } of rawRows) {
            const values = activeColIndices.map(colIdx => fullValues[colIdx] ?? '')
            const nameIdx = values.findIndex((val, i) => val && (i > 0 || !/^#?\d{1,4}$/.test(val) || !values[1]))
            const name = (values[nameIdx >= 0 ? nameIdx : 0] ?? '').slice(0, 500)
            if (!name) continue
            const meta: Record<string, string> = {}
            const descParts: string[] = []
            for (let i = 0; i < Math.min(values.length, cols.length, 8); i++) {
              const colName = cols[i] || `Column ${i + 1}`
              if (sensitive.test(colName)) continue
              const val = values[i] ?? ''
              if (!val) continue
              meta[colName] = val.slice(0, 300)
              if (i !== nameIdx && i !== typeCol && i !== versionCol && i !== tagsCol) descParts.push(`${colName}: ${val}`)
            }
            const rawTags = tagsCol >= 0 ? (values[tagsCol] ?? '').split(/[,，|·]+/).map(s => s.trim()).filter(Boolean).slice(0, 6) : []
            const rowContainers = [rowEl, ...fixedRowEls]
            const rowLinks = controls
              .filter((control, i) => (control.purpose === 'navigation' || (!!sessionMode && control.approval?.includes('click') && control.label === name))
                && rowContainers.some(container => container.contains(elements[i]!)))
              .slice(0, 3).map(({ ref, label }) => ({ ref, label }))
            const href = rowContainers.map(c => safeSameOriginHref(c.querySelector('a[href]'))).find(Boolean)
            extracted.push({
              id: rowKey(rowEl),
              name,
              type: typeCol >= 0 ? (values[typeCol] ?? '').slice(0, 200) : '',
              version: versionCol >= 0 ? (values[versionCol] ?? '').slice(0, 200) : '',
              description: descParts.join(' · ').slice(0, 500),
              tags: rawTags,
              actions: rowLinks,
              ...(Object.keys(meta).length ? { meta } : {}),
              ...(href ? { href } : {}),
            })
          }
          if (cols.length >= 2) {
            records = extracted
            recordColumns = cols.slice(0, 12)
            recordSource = 'table'
          }
        }
        // Zero-selector strategy 2: detect repeating semantic cards/articles/list items.
        if (!records.length && !recordSource) {
          const excluded = 'nav,header,footer,aside,[role=navigation],[role=banner],[role=contentinfo]'
          const containers = queryContent('section,div,ul,ol,[role=list],main').filter(el => visible(el) && !inMask(el) && !el.closest(excluded))
          let bestGroup: Element[] = []
          for (const container of containers.slice(0, 250)) {
            const children = Array.from(container.children).filter(child => visible(child) && !inMask(child) && !child.matches(excluded))
            if (children.length < 3) continue
            const byTag = new Map<string, Element[]>()
            for (const child of children) {
              if (!['ARTICLE', 'LI', 'DIV', 'SECTION'].includes(child.tagName)) continue
              const list = byTag.get(child.tagName) ?? []
              list.push(child)
              byTag.set(child.tagName, list)
            }
            for (const group of byTag.values()) {
              if (group.length < 3 || group.length <= bestGroup.length) continue
              const qualified = group.filter(item => {
                const heading = item.querySelector('h1,h2,h3,h4,a[href],strong,[class*="title"],[class*="name"]')
                const pointerTile = !!sessionMode && getComputedStyle(item).cursor === 'pointer'
                const hText = heading ? fieldText(heading, 200) : pointerTile ? (fieldText(item, 200).split(/\n+/)[0]?.trim() ?? '') : ''
                const body = fieldText(item, 1200)
                return hText.length >= 2 && hText.length <= 160 && body.length >= hText.length && body.length <= 2400
              })
              if (qualified.length >= 3 && qualified.length > bestGroup.length) bestGroup = qualified
            }
          }
          if (bestGroup.length >= 3) {
            available = mounted = bestGroup.length
            if (bestGroup.length > recordLimit) autoTruncated = true
            const seenNames = new Set<string>()
            const extracted: AgentRecord[] = []
            for (const item of bestGroup.slice(0, recordLimit)) {
              const titleEl = item.querySelector('h1,h2,h3,h4,a[href],strong,[class*="title"],[class*="name"]')
              const rawName = titleEl ? fieldText(titleEl, 300) : (fieldText(item, 300).split(/\n+/)[0]?.trim() ?? '')
              const name = rawName.replace(/\s+/g, ' ').trim()
              if (!name) continue
              seenNames.add(name)
              const chipEls = Array.from(item.querySelectorAll('[class*="badge"],[class*="tag"],[class*="chip"],[class*="pill"],[class*="status"],[class*="label"],small'))
                .filter(el => visible(el) && !inMask(el) && el !== titleEl && !el.contains(titleEl))
              const tags = [...new Set(chipEls.map(el => fieldText(el, 40)).filter(v => v && v.length <= 32 && v !== name))].slice(0, 6)
              const full = fieldText(item, 600)
              const description = full.replace(rawName, '').replace(/\s+/g, ' ').trim().slice(0, 400)
              const itemActions = controls
                .filter((control, i) => (control.purpose === 'navigation' || (!!sessionMode && control.approval?.includes('click') && elements[i] === item))
                  && (elements[i] === item || item.contains(elements[i]!)))
                .slice(0, 3).map(({ ref, label }) => ({ ref, label }))
              const href = safeSameOriginHref(item.querySelector('a[href]'))
              extracted.push({
                id: rowKey(item),
                name,
                type: tags[0] ?? '',
                version: '',
                description,
                tags: tags.slice(tags[0] ? 1 : 0),
                actions: itemActions,
                ...(href ? { href } : {}),
              })
            }
            if (extracted.length >= 3 && seenNames.size >= 2) {
              records = extracted
              recordSource = 'collection'
            }
          }
        }
      }
      function readDocument(): PageDocument {
        const root = Array.from(document.querySelectorAll('dialog[open],[role=dialog][aria-modal=true]')).filter(visible).at(-1) ?? document.querySelector('main,[role=main]') ?? document.body
        const blocks: PageBlock[] = [], gaps: PageDocument['gaps'] = []
        let remaining = 24000, truncated = false, heading = ''
        const covered = new Set<Element>()
        const fieldSelector = 'input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=image]),textarea,select,[contenteditable=true],[role=textbox],[role=combobox],[role=switch],[role=checkbox],[role=radio],[role=spinbutton]'
        const name = (el: Element) => {
          const explicit = el.getAttribute('aria-label') || labelledBy(el)
          if (explicit) return explicit.slice(0, 200)
          return nativeLabel(el) || el.getAttribute('title') || el.getAttribute('name') || ''
        }
        const take = (value: string, limit = 3000) => {
          const count = Math.min(remaining, limit)
          if (value.length > count) truncated = true
          const result = value.slice(0, count); remaining -= result.length
          return result
        }
        const read = (el: Element, limit = 3000) => take(fieldText(el, limit + 1), limit)
        const gap = (kind: PageDocument['gaps'][number]['kind'], label: string) => {
          if (gaps.some(item => item.kind === kind && item.label === label)) return
          if (gaps.length < 24) gaps.push({ kind, label: take(label, 200) }); else truncated = true
        }
        const titleOf = (el: Element) => {
          const group = el.closest('fieldset,section,article,form,[role=region],[role=group]')
          const title = group && group !== root ? name(group) || fieldText(group.querySelector(':scope > legend,:scope > h1,:scope > h2,:scope > h3,:scope > h4,:scope > header'), 200) : ''
          return title || heading
        }
        const addField = (title: string, field: PageField) => {
          const last = blocks.at(-1)
          if (last?.kind === 'fields' && last.title === title && last.fields.length < 24) last.fields.push(field)
          else blocks.push({ kind: 'fields', title, fields: [field] })
        }
        const docNodeSelector = 'h1,h2,h3,h4,h5,h6,p,blockquote,pre,table,[role=table],[role=grid],ul,ol,[role=list],dl,details,[aria-expanded=false],canvas,svg,iframe,img,[role=img],' + editorSelector + ',' + fieldSelector
        const nodes: Element[] = Array.from(root.querySelectorAll(docNodeSelector))
        for (const sr of searchRoots.slice(1)) {
          if (sr instanceof ShadowRoot && root.contains(sr.host)) nodes.push(...Array.from(sr.querySelectorAll(docNodeSelector)))
        }
        for (const el of nodes.slice(0, 2000)) {
          if (blocks.length >= 60 || remaining <= 0) { truncated = true; break }
          if (!visible(el) || inMask(el) || [...covered].some(parent => parent.contains(el))) continue
          // Framework editor DOM may contain only the rendered lines. Never claim it is the whole value.
          if (el.matches(editorSelector)) { gap('editor', name(el) || titleOf(el)); covered.add(el); continue }
          if (el.shadowRoot && !expandedShadowHosts.has(el)) { gap('embedded', name(el) || titleOf(el)); covered.add(el); continue }
          if (/^H[1-6]$/.test(el.tagName)) { heading = read(el, 200); continue }
          if (el.matches('iframe')) { gap('embedded', name(el)); continue }
          if (el.matches('canvas,svg,img,[role=img]')) {
            // Ignore small decorative icons. Charts and images remain available in the original page.
            const rect = el.getBoundingClientRect()
            if (rect.width >= 100 && rect.height >= 60) gap('graphic', name(el) || el.getAttribute('alt') || titleOf(el))
            covered.add(el); continue
          }
          if (el.matches('details:not([open]),[aria-expanded=false]') && !el.matches('[role=combobox]')) {
            gap('collapsed', name(el) || fieldText(el.querySelector('summary'), 200) || read(el, 200))
            if (el.tagName === 'DETAILS') covered.add(el)
            continue
          }
          if (el.matches(fieldSelector)) {
            // A composite widget owns its nested input; display one field, never its options as values.
            if (el.parentElement?.closest('[role=combobox],[role=textbox],[contenteditable=true]')) continue
            const input = el as HTMLInputElement, label = name(el)
            const hidden = hiddenField(el) || sensitive.test(label)
            const toggle = el.matches('input[type=checkbox],input[type=radio],[role=switch],[role=checkbox],[role=radio]')
            const kind: PageField['kind'] = toggle ? (input.type === 'radio' || el.getAttribute('role') === 'radio' ? 'choice' : 'toggle') : el.matches('select,[role=combobox]') ? 'choice' : el.matches('textarea,[contenteditable=true]') ? 'multiline' : input.type === 'number' || el.getAttribute('role') === 'spinbutton' ? 'number' : 'text'
            let state: PageField['state'] = 'unread', value = '', checked: PageField['checked']
            if (hidden) state = 'redacted'
            else if (toggle) {
              checked = el instanceof HTMLInputElement ? (input.indeterminate ? 'mixed' : input.checked ? 'on' : 'off') : el.getAttribute('aria-checked') === 'mixed' ? 'mixed' : el.getAttribute('aria-checked') === 'true' ? 'on' : el.getAttribute('aria-checked') === 'false' ? 'off' : undefined
              state = checked ? 'value' : 'unread'
            } else if (el instanceof HTMLSelectElement) { value = Array.from(el.selectedOptions).filter(option => option.value && !inMask(option)).map(option => option.label).join(', '); state = value ? 'value' : 'empty' }
            else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
              if (input.type !== 'file') { value = input.value; state = value ? 'value' : 'empty' }
            } else if (el.matches('[contenteditable=true]')) { value = fieldText(el, 3001); state = value ? 'value' : 'empty' }
            else {
              const selected = el.querySelector('[aria-selected=true]')
              value = el.getAttribute('aria-valuetext') || (selected ? fieldText(selected, 3001) : el.matches('[role=combobox]') && !el.querySelector('[role=option]') ? fieldText(el, 3001) : '')
              if (value && value !== el.getAttribute('data-placeholder') && value !== el.getAttribute('aria-placeholder')) state = 'value'
              else value = ''
            }
            addField(take(titleOf(el), 200), { label: hidden ? '' : take(label, 200), kind, state, value: take(value), ...(checked ? { checked } : {}) })
            if (state === 'unread') gap('unread', label || titleOf(el))
            covered.add(el); continue
          }
          if (el.matches('table,[role=table],[role=grid]')) {
            if (isFixedCloneTable(el) || isHeaderOnlyWrapper(el)) { covered.add(el); continue }
            const split = readSplitTable(el)
            const rows = split ? split.bodyRows : Array.from(el.querySelectorAll('tr,[role=row]')).filter(row => visible(row) && row.closest('table,[role=table],[role=grid]') === el)
            const rowLimit = split ? 20 : 21
            if (rows.length > rowLimit || el.querySelector('[rowspan]:not([rowspan="1"]),[colspan]:not([colspan="1"])') || Number(el.getAttribute('aria-rowcount')) > rows.length) gap('limit', name(el) || titleOf(el))
            let columns: string[] = split ? split.columns.slice(0, 12) : []; const values: string[][] = []; const rowActions: TableRowAction[] = []
            const fixedRowsByTable = split ? split.fixedBodyTables.map(ft => Array.from(ft.querySelectorAll('tbody tr, tr')).filter(row => visible(row) && row.closest('table') === ft)) : []
            for (let rIdx = 0; rIdx < Math.min(rows.length, rowLimit); rIdx++) {
              const row = rows[rIdx]!
              const cells = Array.from(row.querySelectorAll('th,td,[role=cell],[role=columnheader],[role=rowheader],[role=gridcell]')).filter(cell => visible(cell) && cell.closest('tr,[role=row]') === row)
              if (cells.length > 12) truncated = true
              const fixedRowEls = fixedRowsByTable.map(fRows => fRows[rIdx]).filter((r): r is Element => !!r)
              const content = cells.slice(0, 12).map((cell, cIdx) => {
                let textVal = read(cell, 500)
                if (!textVal && fixedRowEls.length) {
                  for (const fr of fixedRowEls) {
                    const fCell = Array.from(fr.querySelectorAll('th,td')).filter(c => c.closest('tr') === fr)[cIdx]
                    if (fCell) { const fv = read(fCell, 500); if (fv) { textVal = fv; break } }
                  }
                }
                return textVal
              })
              if (!split && !values.length && !columns.length && cells.length && cells.every(cell => cell.matches('th,[role=columnheader]'))) columns = content
              else if (content.length) {
                const rowIndex = values.length
                values.push(content)
                const containers = [row, ...fixedRowEls]
                for (let ci = 0; ci < controls.length; ci++) {
                  const control = controls[ci]!
                  if (control.purpose === 'navigation' && containers.some(c => c.contains(elements[ci]!))) {
                    rowActions.push({ row: rowIndex, ref: control.ref, label: control.label })
                    break
                  }
                }
              }
            }
            if (columns.length || values.length) {
              // Drop completely empty utility/checkbox columns (e.g., row selection checkboxes).
              const colMax = Math.max(columns.length, ...values.map(r => r.length))
              const kept: number[] = []
              for (let ci = 0; ci < colMax; ci++) {
                if ((columns[ci] ?? '').trim() || values.some(r => (r[ci] ?? '').trim())) kept.push(ci)
              }
              const cleanCols = columns.length ? kept.map(ci => columns[ci] ?? '') : []
              const cleanRows = kept.length ? values.map(r => kept.map(ci => r[ci] ?? '')) : values
              blocks.push({ kind: 'table', title: take(name(el) || fieldText(el.querySelector('caption'), 200) || titleOf(el), 200), columns: cleanCols, rows: cleanRows, ...(rowActions.length ? { rowActions } : {}) })
            }
            else gap('unread', name(el) || titleOf(el))
            covered.add(el); continue
          }
          if (el.matches('ul,ol,[role=list]')) {
            if (el.closest('nav,[role=navigation]')) continue
            const items = Array.from(el.querySelectorAll('li,[role=listitem]')).filter(item => visible(item) && item.closest('ul,ol,[role=list]') === el)
            if (items.length > 20) truncated = true
            const values = items.slice(0, 20).map(item => read(item, 1000)).filter(Boolean)
            if (values.length && !el.querySelector(fieldSelector)) blocks.push({ kind: 'list', title: take(name(el) || titleOf(el), 200), items: values })
            // Interactive lists are read as fields instead of flattening and duplicating them.
            if (!el.querySelector(fieldSelector)) covered.add(el)
            continue
          }
          if (el.matches('dl')) {
            for (const term of Array.from(el.querySelectorAll('dt')).slice(0, 24)) {
              const value = term.nextElementSibling
              if (visible(term) && value?.tagName === 'DD' && visible(value)) {
                const label = fieldText(term, 200), hidden = sensitive.test(label) || inMask(value)
                const content = hidden ? '' : read(value)
                addField(take(titleOf(el), 200), { label: hidden ? '' : label, kind: 'text', state: hidden ? 'redacted' : content ? 'value' : 'empty', value: content })
              }
            }
            covered.add(el); continue
          }
          if (el.matches('p,blockquote,pre') && !el.closest('nav,[role=navigation],label') && !el.querySelector(fieldSelector)) {
            const content = read(el, 3000)
            if (content) blocks.push({ kind: 'text', title: take(titleOf(el), 200), text: content })
            covered.add(el)
          }
        }
        if (nodes.length > 2000) truncated = true
        // Custom elements with inaccessible semantics and pages with only generic divs use the image fallback.
        if (Array.from(root.querySelectorAll('*')).slice(0, 3000).some(el => el.shadowRoot && !expandedShadowHosts.has(el) && visible(el) && !inMask(el))) gap('embedded', '')
        const unclassified = Array.from(root.querySelectorAll('div,span')).slice(0, 3000).find(el => !el.children.length && visible(el) && !inMask(el)
          && !el.closest('nav,header,footer,label,button,a,[role=button],[role=tab],[role=navigation],[aria-labelledby]')
          && ![...covered].some(parent => parent.contains(el)) && fieldText(el, 100).length > 2)
        if (!blocks.length || unclassified) gap('unstructured', unclassified ? titleOf(unclassified) : '')
        if (truncated) gap('limit', '')
        return { blocks, gaps, truncated }
      }
      const raw = safeText(document.querySelector('main,[role=main]') ?? document.body, 16000)
      const resultRoot = document.querySelector(selectors.results)
      const recordsState = tableLoading ? 'loading' as const : records.length ? 'ready' as const : recordSource === 'table' && !available && !unknownTotal ? 'empty' as const : resultRoot && visible(resultRoot) ? (text(resultRoot, 16000).includes(emptyText) ? 'empty' as const : 'loading' as const) : 'unavailable' as const
      return {
        title: document.title.slice(0, 300), text: raw, controls, records,
        ...(recordColumns?.length ? { columns: recordColumns } : {}),
        ...(recordSource ? { recordSource } : {}),
        ...(recordSource || cards.length ? { coverage: { available, ...(unknownTotal ? { unknownTotal } : {}), more: mounted > recordLimit && recordLimit < maxRecords, partial: autoTruncated || records.length < available } } : {}),
        recordsState, document: readDocument(), truncated: cards.length > recordLimit || autoTruncated || raw.length >= 16000,
        hasLoginInput,
      }

}
