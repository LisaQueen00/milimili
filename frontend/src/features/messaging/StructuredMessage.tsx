import { Component, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type PropsWithChildren, type RefObject } from 'react'
import { A2uiSurface } from '@a2ui/react'
import type { Message } from '../../types/message'
import { RichText } from '../../lib/a2ui/RichText'
import { attach } from '../../lib/a2ui/session'
import '../../lib/a2ui/content.css'

class Boundary extends Component<PropsWithChildren<{ fallback: string }>, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

// A2uiLitTabs exposes activeIndex and the resolved component node.
type TabsElement = HTMLElement & { activeIndex: number; node?: { componentId: string } }
type ViewState = { revision?: number; tabs: Map<string, number> }

function animateTabs(root: HTMLElement) {
  let frame = 0
  let motion: Animation | undefined
  function stop() {
    cancelAnimationFrame(frame)
    motion?.cancel()
  }
  function switchTab(event: MouseEvent) {
    const tab = event.target instanceof Element && event.target.closest('[role="tab"]')
    if (!tab || tab.getAttribute('aria-selected') !== 'false') return
    const panel = tab.closest('.a2ui-tabs')?.querySelector<HTMLElement>('[role="tabpanel"]')
    if (!panel) return
    const from = panel.getBoundingClientRect().height
    stop()
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // Lit commits the selected child after the click, before the next paint.
    frame = requestAnimationFrame(() => {
      if (!panel.isConnected || tab.getAttribute('aria-selected') !== 'true') return
      const to = panel.getBoundingClientRect().height
      if (!from || !to) return
      motion = panel.animate([
        { height: from + 'px', overflow: 'clip', opacity: .82 },
        { height: to + 'px', overflow: 'clip', opacity: 1 },
      ], { duration: 170, easing: 'ease-out' })
      motion.onfinish = () => { motion = undefined }
    })
  }
  root.addEventListener('click', switchTab, true)
  return () => {
    stop()
    root.removeEventListener('click', switchTab, true)
  }
}

function visitTabs(el: HTMLElement, visit: (key: string, tabs: TabsElement) => void) {
  for (const tabs of el.querySelectorAll<TabsElement>('a2ui-tabs')) {
    const surface = tabs.closest<HTMLElement>('[data-mail-surface]')?.dataset.mailSurface
    if (surface && tabs.node) visit(JSON.stringify([surface, tabs.node.componentId]), tabs)
  }
}

function Surfaces({ message, view }: { message: Message; view: RefObject<ViewState> }) {
  const surfaces = useRef<HTMLDivElement>(null)
  // The keyed parent replaces this session only when confirmed content changes.
  const [initial] = useState(message)
  const [session, setSession] = useState<ReturnType<typeof attach>>()
  const [status, setStatus] = useState('')
  const [expired, setExpired] = useState(() => Date.parse(initial.expires_at ?? '') <= Date.now())
  useEffect(() => {
    let mounted = true
    const instance = attach(initial, setStatus)
    instance.restore().then(() => {
      if (mounted) setSession(instance)
    }).catch(() => {
      if (mounted) {
        if (surfaces.current?.parentElement) surfaces.current.parentElement.style.minHeight = ''
        setStatus('无法恢复草稿')
      }
    })
    const timer = window.setInterval(() => {
      if (Date.parse(initial.expires_at ?? '') <= Date.now()) setExpired(true)
    }, 10000)
    return () => {
      mounted = false
      window.clearInterval(timer)
      instance.dispose()
    }
  }, [initial])
  useLayoutEffect(() => {
    if (!session) return
    const el = surfaces.current!
    const disconnect = animateTabs(el)
    const saved = view.current
    if (saved.revision !== initial.revision) saved.tabs.clear()
    // Lit may insert the tabs after the first animation frame. Restore each
    // selection once, including children revealed by a parent tab.
    let frame = 0
    const observer = new MutationObserver(restoreView)
    function restoreView() {
      cancelAnimationFrame(frame)
      if (saved.tabs.size) {
        visitTabs(el, (key, tabs) => {
          const index = saved.tabs.get(key)
          if (index === undefined) return
          saved.tabs.delete(key)
          tabs.activeIndex = index
        })
      }
      if (saved.tabs.size) return
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          observer.disconnect()
          el.parentElement!.style.minHeight = ''
        })
      })
    }
    observer.observe(el, { childList: true, subtree: true })
    restoreView()
    return () => {
      observer.disconnect()
      disconnect()
      cancelAnimationFrame(frame)
    }
  }, [initial, session, view])

  const action = message.lastAction ?? message.latestResponse
  const feedback = action && message.responses?.[action]?.feedback
  const stopped = message.closed || expired
  return <>
    <div ref={surfaces} className="mail-surfaces" inert={stopped || message.waiting}>
      {session && !session.processor.getSurfaces().size && <span>{message.content}</span>}
      {session && Array.from(session.processor.getSurfaces().values(), surface =>
        <div key={surface.id} data-mail-surface={surface.id}><A2uiSurface surface={surface} /></div>)}
    </div>
    <small className="mail-caption" role="status">
      {stopped ? '交互已结束' : message.waiting ? '等待完整更新' :
        feedback ? feedback.text : status || (message.lastAction ? '已提交，等待反馈' : '')}
    </small>
  </>
}

export default function StructuredMessage({ message }: { message: Message }) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<ViewState>({ tabs: new Map() })
  const [visible, setVisible] = useState(false)
  const onVisibility = useEffectEvent((entry: IntersectionObserverEntry) => {
    const el = host.current
    if (!el) return
    if (!entry.isIntersecting) {
      el.style.minHeight = entry.boundingClientRect.height + 'px'
      if (el.querySelector('a2ui-tabs')) {
        view.current.revision = message.revision
        visitTabs(el, (key, tabs) => view.current.tabs.set(key, tabs.activeIndex))
      }
    } else if (!message.ui || message.ui.degraded) {
      el.style.minHeight = ''
    }
    setVisible(entry.isIntersecting)
  })
  useEffect(() => {
    const el = host.current!
    const observer = new IntersectionObserver(entries => {
      onVisibility(entries[entries.length - 1])
    }, { rootMargin: '400px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const confirmed = message.lastAction && message.responses?.[message.lastAction]?.feedback.status === 'accepted'
    ? message.lastAction : undefined
  return <div className="a2ui-container" ref={host}>
    <Boundary key={message.revision} fallback={message.content}>
      {visible && message.type === 'rich_text' ? <RichText text={message.content} />
        : visible && message.ui && !message.ui.degraded
          ? <Surfaces key={confirmed} message={message} view={view} /> : <span>{message.content}</span>}
    </Boundary>
  </div>
}
