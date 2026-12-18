import { activeAccount, clientId, encrypt } from '../crypto/envelope'
import { MilimiliDatabase } from '../storage/database'
import { transmit } from '../storage/transmit'
import { bytes, open, operationBody } from './runtime'
import type { Message, SendMessagePayload } from '../../types/message'

export function attach(message: Message, status: (text: string) => void) {
  const account = activeAccount()
  const processor = open(message.ui!)
  const db = account && account !== message.sender_id ? new MilimiliDatabase(account) : undefined
  const subscriptions: { unsubscribe(): void }[] = []
  let disposed = false
  let busy = false
  const active = () => !disposed && activeAccount() === account
  const expired = () => Date.parse(message.expires_at ?? '') <= Date.now()

  async function submit(action: SendMessagePayload['action']) {
    if (!db || !account || !active() || busy || account === message.sender_id) return
    if (expired() || message.closed || message.waiting) return status('当前无法交互')
    busy = true
    try {
      const checked = operationBody('message.action', { action })
      if (checked.action?.name === 'submit' && Object.values(checked.action.values).some(
        value => typeof value === 'string' ? !value.trim() : Array.isArray(value) && !value.length,
      )) return status('请填写提交字段')
      const payload: SendMessagePayload = {
        client_message_id: clientId(), conversation_id: message.conversation_id,
        operation: 'message.action', target_message_id: message.id, revision: message.revision ?? 0,
        type: 'a2ui', content: '交互请求', action,
      }
      const item = {
        payload, envelope: await encrypt(account, payload),
        status: 'sending' as const, created_at: new Date().toISOString(),
      }
      if (!active()) return
      const queued = await db.transaction('rw', [db.messages, db.outgoing, db.surfaceDrafts], async () => {
        const saved = await db.messages.get(message.id)
        if (!saved || saved.closed || saved.waiting || (saved.revision ?? 0) !== payload.revision ||
            expired() || !active()) return false
        if (saved.lastAction && !saved.responses?.[saved.lastAction]?.feedback.status) return false
        if (saved.lastAction && saved.responses?.[saved.lastAction]?.feedback.status === 'pending') return false
        if (await db.outgoing.filter(m => m.payload.target_message_id === message.id &&
          m.payload.operation === 'message.action' && m.status !== 'failed').first()) return false
        if (action) {
          const key: [string, string] = [message.id, action.surface]
          const draft = await db.surfaceDrafts.get(key)
          const button = processor.getSurface(action.surface)?.componentsModel.get(action.component)
          const definition = button?.properties.action as {
            event?: { context?: Record<string, unknown> }
          } | undefined
          const bindings = Object.entries(definition?.event?.context ?? {})
          const submittedFields = Object.entries(draft?.values ?? {}).filter(([field, entry]) => {
            const [, , path] = JSON.parse(field)
            return bindings.some(([name, binding]) =>
              (binding as { '@path'?: string } | null)?.['@path'] === path &&
              JSON.stringify(action.values[name]) === JSON.stringify((entry as { value: unknown }).value))
          }).map(([field]) => field)
          if (submittedFields.length) {
            await db.surfaceDrafts.update(key, { submitted: payload.client_message_id, submittedFields })
          }
        }
        await db.outgoing.add(item)
        return true
      })
      if (!queued) return
      status('等待发送')
      await transmit(db, account, item, active)
      if (active()) {
        const result = await db.outgoing.get(payload.client_message_id)
        status(result?.status === 'failed' ? '提交未获接受' : result ? '等待重试' : '')
      }
    } catch {
      if (active()) status('无法确认提交状态')
    } finally {
      busy = false
    }
  }

  async function restore() {
    if (!db || message.closed || expired()) return
    for (const surface of processor.getSurfaces().values()) {
      const saved = await db.surfaceDrafts.get([message.id, surface.id])
      if (!active()) return
      for (const c of surface.componentsModel.values) {
        if (!['TextField', 'CheckBox', 'ChoicePicker', 'Slider', 'DateTimeInput'].includes(c.type)) continue
        const path = (c.properties.value as { '@path'?: string })?.['@path']
        if (!path) continue
        const field = JSON.stringify([c.id, c.type, path])
        const original = surface.dataModel.get(path)
        const draft = saved?.values[field] as { value: unknown; base: unknown } | undefined
        if (draft && typeof draft.value === typeof original && Array.isArray(draft.value) === Array.isArray(original)) {
          if (JSON.stringify(original) !== JSON.stringify(draft.base)) status('内容已更新，保留本机草稿')
          surface.dataModel.set(path, draft.value)
        }
        subscriptions.push(surface.dataModel.subscribe(path, value => {
          if (!active() || expired()) return
          const change = structuredClone({ value, base: original })
          void db.transaction('rw', db.surfaceDrafts, db.messages, async () => {
            const current = await db.messages.get(message.id)
            if (!current || current.closed || !active() || current.revision !== message.revision) return
            // Merge one edit with the latest persisted fields, including edits from other tabs.
            const latest = await db.surfaceDrafts.get([message.id, surface.id])
            const values = { ...latest?.values, [field]: change }
            if (bytes(values) > 8192) return status('草稿过大，未保存')
            await db.surfaceDrafts.put({
              submitted: latest?.submitted,
              submittedFields: latest?.submittedFields?.filter(key => key !== field),
              message_id: message.id, surface_id: surface.id, conversation_id: message.conversation_id,
              values, updated_at: Date.now(),
            })
          }).catch(() => { if (active()) status('草稿保存失败') })
        }))
      }
      subscriptions.push(surface.onAction.subscribe(event => void submit({
        surface: event.surfaceId, component: event.sourceComponentId,
        name: event.name, values: event.context ?? {},
      })))
    }
  }
  return {
    processor, restore,
    dispose() {
      disposed = true
      subscriptions.forEach(sub => sub.unsubscribe())
      processor.dispose()
      db?.close()
    },
  }
}
