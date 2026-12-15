import { socket } from './socket'
import type {
  SendMessagePayload,
  SendMessageResult,
  MessageAckPayload,
  MessageAckResult,
} from '../../types/message'

export async function sendMessage(
  payload: SendMessagePayload,
): Promise<SendMessageResult> {
  if (!socket.connected) {
    throw new Error('Socket is not connected')
  }

  return socket
    .timeout(10000)
    .emitWithAck('conversation:send', payload)
}

export async function acknowledgeMessage(
  messageId: string,
): Promise<MessageAckResult> {
  if (!socket.connected) {
    throw new Error('Socket is not connected')
  }

  const payload: MessageAckPayload = {
    message_id: messageId,
  }

  return socket
    .timeout(10000)
    .emitWithAck('message:ack', payload)
}
