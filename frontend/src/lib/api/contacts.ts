import { apiRequest } from './client'
import type { ContactUser } from '../../types/user'

export function listContacts() {
  return apiRequest<ContactUser[]>('/conversations/contacts')
}