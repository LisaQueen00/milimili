import type { ContactUser } from '../../types/user'

export function matchesContact(
  contact: ContactUser,
  query: string,
) {
  const keyword = query.trim().toLowerCase()

  return (
    contact.display_name.toLowerCase().includes(keyword) ||
    contact.username.toLowerCase().includes(keyword)
  )
}