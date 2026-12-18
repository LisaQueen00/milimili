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
  const { conversation_id, client_message_id, operation, target_message_id,
    revision, source_action_id, closed } = payload
  return emitWithAck<SendMessageResult>(
    'conversation:send',
    { conversation_id, client_message_id, operation, target_message_id,
      revision, source_action_id, closed, resource_ids: payload.resource_ids, envelope },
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
