import { getDeviceName, isMobileDevice } from './deviceInfo'
import { useEffect, useState } from 'react'
import { Monitor, Smartphone, RefreshCw } from 'lucide-react'
import { Button, IconButton } from '../../components/ui'
import {
  listSessions,
  revokeSession,
  type SessionInfo,
} from '../../lib/api/auth'

function formatTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', {
    hour12: false,
  })
}

export function DeviceSessions() {
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revoking, setRevoking] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        const items = await listSessions()

        if (!cancelled) {
          setSessions(items)
          setError('')
        }
      } catch {
        if (!cancelled) {
          setError('无法获取登录设备列表')
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    void load()

    return () => {
      cancelled = true
    }
  }, [revision])

  function reload() {
    setLoading(true)
    setError('')
    setRevision((value) => value + 1)
  }

  async function revoke(session: SessionInfo) {
    if (revoking || session.is_current) return

    if (!window.confirm('确定撤销此设备的登录权限吗？')) {
      return
    }

    setRevoking(session.id)
    setError('')

    try {
      await revokeSession(session.id)

      setSessions((previous) =>
        previous.filter((item) => item.id !== session.id),
      )

      reload()
    } catch {
      setError('无法撤销该设备，请稍后重试')
    } finally {
      setRevoking(null)
    }
  }

  const ordered = [...sessions].sort(
    (a, b) => Number(b.is_current) - Number(a.is_current),
  )

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted">
          有效登录会话 · {sessions.length}
        </p>

        <IconButton
          title="刷新设备列表"
          disabled={loading || revoking !== null}
          onClick={reload}
        >
          <RefreshCw />
        </IconButton>
      </div>

      {loading && (
        <p className="text-sm text-muted">
          正在获取登录设备…
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}

      {ordered.map((session) => {
        const Icon = isMobileDevice(session)
          ? Smartphone
          : Monitor

        return (
          <div
            key={session.id}
            className="space-y-3 rounded-xl bg-surface-variant p-5"
          >
            <div className="flex items-center gap-3">
              <Icon className="size-6 shrink-0 text-accent" />

              <div className="min-w-0 flex-1">
                <h3 className="font-semibold">
                  {getDeviceName(session)}
                </h3>

                {session.is_current && (
                  <p className="mt-1 text-xs text-accent">
                    当前登录
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-1 text-sm text-muted">
              <p>登录时间：{formatTime(session.created_at)}</p>
              <p>最近活跃：{formatTime(session.last_active_at)}</p>
              <p>有效期至：{formatTime(session.expires_at)}</p>
            </div>

            {!session.is_current && (
              <Button
                variant="ghost"
                className="text-error"
                disabled={loading || revoking !== null}
                onClick={() => void revoke(session)}
              >
                {revoking === session.id
                  ? '正在撤销…'
                  : '撤销登录'}
              </Button>
            )}
          </div>
        )
      })}

      {!loading && !error && !sessions.length && (
        <p className="py-5 text-center text-sm text-muted">
          暂无登录记录
        </p>
      )}

      <p className="text-xs text-muted">
        撤销其他设备的登录权限不会删除该设备保存的本地聊天记录。
      </p>
    </div>
  )
}
