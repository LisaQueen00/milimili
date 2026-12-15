import {
  useEffect,
  useRef,
  useState,
  type SetStateAction,
} from 'react'
import { MilimiliDatabase } from './database'
import {
  loadPreference,
  savePreference,
} from './preferences'

export function useLocalPreference<T>(
  userId: string,
  key: string,
  initialValue: T,
) {
  const initial = useRef(initialValue)
  const current = useRef(initialValue)
  const changed = useRef(false)

  const [value, setValue] = useState(initialValue)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const db = new MilimiliDatabase(userId)
    let cancelled = false

    void loadPreference(db, key, initial.current)
      .then((stored) => {
        if (cancelled) return

        if (!changed.current) {
          current.current = stored
          setValue(stored)
        }

        setReady(true)
      })
      .catch((error: unknown) => {
        if (cancelled) return

        console.error('Preference load failed:', error)
        setError('无法读取本地配置')
      })

    return () => {
      cancelled = true
      db.close()
    }
  }, [userId, key])

  useEffect(() => {
    if (!ready) return

    const db = new MilimiliDatabase(userId)
    let cancelled = false

    void savePreference(db, key, value)
      .catch((error: unknown) => {
        if (cancelled) return

        console.error('Preference save failed:', error)
        setError('无法保存本地配置')
      })
      .finally(() => db.close())

    return () => {
      cancelled = true
    }
  }, [userId, key, value, ready])

  function update(action: SetStateAction<T>) {
    changed.current = true

    const next =
      typeof action === 'function'
        ? (action as (previous: T) => T)(current.current)
        : action

    current.current = next
    setValue(next)
  }

  return [value, update, { ready, error }] as const
}
