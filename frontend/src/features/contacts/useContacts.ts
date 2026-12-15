import { useEffect, useState } from 'react'
import { listContacts } from '../../lib/api/contacts'
import type { ContactUser } from '../../types/user'

export function useContacts() {
  const [contacts, setContacts] = useState<ContactUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let cancelled = false

    listContacts()
      .then((data) => {
        if (!cancelled) {
          setContacts(data)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('无法加载联系人，请稍后重试')
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [revision])

  function reload() {
    setLoading(true)
    setError('')
    setRevision((value) => value + 1)
  }

  return {
    contacts,
    loading,
    error,
    reload,
  }
}