import type { OperationBody, Route } from './content'
export interface Message extends Route, OperationBody {
  expires_at?: string
  waiting?: boolean
  responses?: Record<string, { revision: number; feedback: NonNullable<OperationBody['feedback']> }>
  actions?: Record<string, { sender: string; revision: number; action: NonNullable<OperationBody['action']> }>
  lastAction?: string
  lastSubmission?: string
  latestResponse?: string
  responseSequence?: number
  invalid?: boolean
  reliable?: boolean
  id: string
  client_message_id: string
  conversation_id: string
  sender_id: string
  sequence: number | null
  type: 'text' | 'rich_text' | 'a2ui'
  ui?: import('./content').StructuredContent
  content: string
  created_at: string
}

export interface SendMessagePayload extends Route, OperationBody {
  client_message_id: string
  conversation_id: string
  type: 'text' | 'rich_text' | 'a2ui'
  ui?: import('./content').StructuredContent
  content: string
}

export type SendMessageResult =
  | {
      ok: true
      duplicate: boolean
      message_id: string
      created_at: string
      expires_at: string
      sequence: number
    }
  | {
      ok: false
      error: string
    }

export interface MessageAckPayload {
  outcome: Outcome
  message_id: string
}

export type MessageAckResult =
  | {
      ok: true
      duplicate: boolean
    }
  | {
      ok: false
      error: string
    }

export interface MessageDeliveredEvent {
  message_id: string
  conversation_id: string
  recipient_id: string
  delivered_at: string
}

export type SendStatus =
  | 'sending'
  | 'accepted'
  | 'failed'
  | 'unknown'

export interface OutgoingMessage {
  envelope?: Envelope
  retryAt?: number
  attempts?: number
  payload: SendMessagePayload
  status: SendStatus
  created_at: string
  message_id?: string
  error?: string
}

export type DeliveryStore = Record<
  string,
  Record<string, MessageDeliveredEvent>
>

export interface Envelope {
  protocol_version: 1 | 2 | 3 | 4
  key_id: string
  nonce: string
  ciphertext: string
}

export type EncryptedEvent = Omit<Message, 'type' | 'content'> & {
  envelope: Envelope
  expires_at: string
}

export type Outcome = 'saved' | 'discarded_by_local_policy'
  | 'discarded_by_history_policy' | 'rejected_invalid_content'
