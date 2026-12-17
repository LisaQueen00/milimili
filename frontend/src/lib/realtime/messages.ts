import { emitWithAck } from './socket'

import type {
  SendMessagePayload, Envelope, Outcome,
  SendMessageResult,
  MessageAckPayload,
  MessageAckResult,
} from '../../types/message'

export async function sendMessage(
  payload: SendMessagePayload, envelope: Envelope,
): Promise<SendMessageResult> {
  return emitWithAck<SendMessageResult>(
    'conversation:send',
    { conversation_id: payload.conversation_id, client_message_id: payload.client_message_id, envelope },
  )
}

export async function acknowledgeMessage(
  messageId: string, outcome: Outcome,
): Promise<MessageAckResult> {
  const payload: MessageAckPayload = {
    message_id: messageId, outcome,
  }

  return emitWithAck<MessageAckResult>(
    'message:ack',
    payload,
  )
}