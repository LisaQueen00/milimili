export type JsonObject = Record<string, unknown>

export interface StructuredContent {
  version: string
  messages: JsonObject[]
  degraded?: boolean
}

export interface Route {
  resource_ids?: string[]
  operation?: 'message.create' | 'message.update' | 'message.action' | 'message.feedback'
  target_message_id?: string
  revision?: number
  source_action_id?: string
  closed?: boolean
}

export interface OperationBody {
  mode?: 'delta' | 'snapshot'
  action?: { surface: string; component: string; name: string; values: JsonObject }
  feedback?: { status: 'pending' | 'accepted' | 'rejected'; text: string }
}
