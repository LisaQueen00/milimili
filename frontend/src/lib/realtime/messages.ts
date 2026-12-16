import { emitWithAck } from './socket'

import type {
  SendMessagePayload,
  SendMessageResult,
  MessageAckPayload,
  MessageAckResult,
} from '../../types/message'

export async function sendMessage(
  payload: SendMessagePayload,
): Promise<SendMessageResult> {
  return emitWithAck<SendMessageResult>(
    'conversation:send',
    payload,
  )
}

export async function acknowledgeMessage(
  messageId: string,
): Promise<MessageAckResult> {
  const payload: MessageAckPayload = {
    message_id: messageId,
  }

  return emitWithAck<MessageAckResult>(
    'message:ack',
    payload,
  )
}