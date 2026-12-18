import { MessageProcessor } from '@a2ui/web_core'
import { z } from 'zod'
import type { JsonObject, StructuredContent } from '../../types/content'
import { catalog, catalogId } from './catalog'

export const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
const path = z.string().regex(/^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+){0,7})?$/)
const record = z.record(z.unknown())
const actionName = z.enum(['submit', 'select', 'confirm', 'cancel'])
const action = z.object({ event: z.object({
  name: actionName, context: record.optional(),
}).strict() }).strict()
const base = z.object({ surfaceId: id })
const command = z.object({ version: z.literal('1.0') }).strict()
const packet = z.union([
  command.extend({ createSurface: base.extend({ catalogId: z.literal(catalogId) }).strict() }),
  command.extend({ deleteSurface: base.strict() }),
  command.extend({ updateComponents: base.extend({ components: z.array(record).min(1).max(128) }).strict() }),
  command.extend({ updateDataModel: base.extend({ path, value: z.unknown() }).strict() }),
])

function inspect(value: unknown, depth = 0) {
  if (depth > 20) throw Error('内容嵌套超限')
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key) ||
      (key.startsWith('@') && key !== '@path')) throw Error('不支持的指令')
    if (key === '@path' || key === 'path') {
      if (path.parse(child).split('/').some(k => k in Object.prototype)) throw Error('非法路径')
    }
    inspect(child, depth + 1)
  }
}

export function apply(p: MessageProcessor, messages: JsonObject[]) {
  if (messages.length > 64) throw Error('指令数超限')
  inspect(messages)
  for (const item of messages) {
    const msg = packet.parse(item)
    if ('updateComponents' in msg) {
      for (const c of msg.updateComponents.components) {
        const { id: key, component, ...props } = c
        id.parse(key)
        const api = catalog.components.get(z.string().parse(component))
        if (!api) throw Error('未知组件')
        api.schema.parse(props)
        if (component === 'TextField' && props.variant === 'obscured') throw Error('禁止凭证输入')
        if (component === 'ChoicePicker' && (!Array.isArray(props.options) || props.options.length > 64)) {
          throw Error('选项无效')
        }
        if (component === 'Button') action.parse(props.action)
        if (component === 'Table' && (props.rows as string[][]).some(
          row => row.length !== (props.headers as string[]).length)) throw Error('表格列数无效')
        if (component === 'Slider' && (Number(props.steps ?? 1) > 256 ||
            Number(props.max) <= Number(props.min ?? 0))) throw Error('滑块范围无效')
        if (component === 'Diagram') {
          const nodes = props.nodes as string[]
          if ((props.edges as number[][]).some(edge => edge.some(i => i >= nodes.length))) throw Error('节点无效')
        }
        if (component === 'Chart' && (props.labels as string[]).length !== (props.values as number[]).length) {
          throw Error('图表数据无效')
        }
        if (c.children && !Array.isArray(c.children)) throw Error('不支持动态子树')
      }
    }
    if ('createSurface' in msg && (p.getSurface(msg.createSurface.surfaceId) || p.getSurfaces().size >= 4)) {
      throw Error('无效界面')
    }
    p.processMessages(msg as Parameters<typeof p.processMessages>[0])
  }
}

export function open(ui: StructuredContent) {
  if (ui.version !== '1.0' || ui.degraded || !Array.isArray(ui.messages)) throw Error('不支持的内容')
  const p = new MessageProcessor([catalog])
  try {
    apply(p, ui.messages)
    return p
  } catch (error) {
    p.dispose()
    throw error
  }
}

export function snapshot(p: MessageProcessor): StructuredContent {
  const messages: JsonObject[] = []
  let count = 0
  let plots = 0
  for (const [surfaceId, s] of p.getSurfaces()) {
    const model = s.componentsModel
    count += model.size
    if (count > 128 || model.validateReferences().length) throw Error('引用无效')
    const seen = new Set<string>()
    function visit(key: string, depth: number, modal = false) {
      const type = model.get(key)?.type
      if (modal && type === 'Modal') throw Error('不支持嵌套弹窗')
      if ((type === 'Chart' || type === 'Diagram') && ++plots > 4) throw Error('图表数量超限')
      if (depth > 12 || seen.has(key) || !model.has(key)) throw Error('结构无效')
      seen.add(key)
      for (const child of model.getChildIds(key)) visit(child, depth + 1, modal || type === 'Modal')
    }
    visit(s.rootId, 1)
    for (const c of model.values) {
      if (c.type === 'Modal' && model.get(String(c.properties.trigger))?.type !== 'Text') {
        throw Error('弹窗触发器无效')
      }
    }
    const components = Array.from(model.values, c => ({ ...c.properties, id: c.id, component: c.type }))
      .filter(c => seen.has(c.id))
    messages.push(
      { version: '1.0', createSurface: { surfaceId, catalogId } },
      { version: '1.0', updateDataModel: { surfaceId, path: '/', value: s.dataModel.get('/') ?? {} } },
      { version: '1.0', updateComponents: { surfaceId, components } },
    )
  }
  const ui = { version: '1.0', messages }
  if (bytes(ui) > 30 * 1024) throw Error('快照超限')
  return structuredClone(ui)
}

export function normalize(ui: StructuredContent) {
  const p = open(ui)
  try {
    if (!p.getSurfaces().size) throw Error('缺少界面')
    return snapshot(p)
  } finally {
    p.dispose()
  }
}

const intent = z.object({
  surface: id, component: id, name: actionName,
  values: z.record(id, z.union([
    z.string().max(4096), z.boolean(), z.number().finite(), z.array(z.string().max(256)).max(64),
  ])),
}).strict()
const feedback = z.object({
  status: z.enum(['pending', 'accepted', 'rejected']), text: z.string().trim().min(1).max(512),
}).strict()

export function operationBody(operation: string | undefined, body: JsonObject) {
  inspect(body)
  const type = 'a2ui' as const
  if (operation === 'message.action') {
    if (bytes(body.action) > 8192) throw Error('动作超限')
    return { type, action: intent.parse(body.action) }
  }
  if (operation === 'message.feedback') return { type, feedback: feedback.parse(body.feedback) }
  const mode = z.enum(['delta', 'snapshot']).parse(body.mode)
  const ui = z.object({ version: z.literal('1.0'), messages: z.array(record).max(64) }).strict().parse(body.ui)
  return { type, mode, ui }
}

export function patch(original: StructuredContent, change: StructuredContent, replace: boolean) {
  if (!change.messages.length) throw Error('缺少更新指令')
  const p = open(replace ? change : structuredClone(original))
  try {
    if (!replace) apply(p, change.messages)
    return snapshot(p)
  } finally {
    p.dispose()
  }
}
