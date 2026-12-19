import { z } from 'zod'
import type { EncryptedEvent } from '../../types/message'

const integer = z.number().int().positive().safe()
export const limits = z.object({
  format_version: z.literal(1), chunk_size: integer.max(16 << 20),
  max_file_size: integer, max_resources_per_message: integer.max(16),
})
const uuid = z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/)
export const files = z.array(z.object({
  id: uuid, name: z.string().min(1).max(255).regex(/^[^/\\]+$/).refine(s => ![...s].some(c => c.charCodeAt(0) < 32)),
  mime: z.string().max(128).regex(/^[\w.+-]+\/[\w.+-]+$/),
  size: integer, chunk_size: integer.max(16 << 20), format_version: z.literal(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/), key: z.string().regex(/^[a-f0-9]{64}$/),
}).strict().refine(f => Math.ceil(f.size / f.chunk_size) < 2 ** 32)).min(1).max(16)

export type Attachment = z.infer<typeof files>[number]
export type LocalFile = Omit<Attachment,'key'|'id'|'chunk_size'|'format_version'>
export function validate(value: unknown, ids?: string[]) {
  const list = files.parse(value)
  if (!Array.isArray(ids) || ids.length !== list.length ||
    list.some((f,i) => f.id !== ids[i] || (i > 0 && ids[i-1] >= f.id))) throw Error('Invalid references')
  return list
}

export type Transfer = {
  id: string
  conversation: string
  direction: 'upload'|'download'
  batch?: string
  members?: string[]
  caption?: string
  created?: string
  state: 'draft'|'ready'|'messageAck'|'queued'|'moving'|'paused'|'publishing'|'ack'|'done'|'failed'|'expired'|'cancelled'
  file: LocalFile
  progress: number
  attempts: number
  retryAt: number
  error?: string
  remote?: string
  sealed?: EncryptedEvent
  message?: string
  publicationFailed?: boolean
}
export type Reference = {
  cleared?: boolean
  id: string
  message: string
  conversation: string
  sha256: string
}
