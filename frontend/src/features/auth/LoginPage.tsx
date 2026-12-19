import { useState, type FormEvent } from 'react'
import { MessagesSquare } from 'lucide-react'
import { Button, Input } from '../../components/ui'
import { login, type AuthUser } from '../../lib/api/auth'
import { ApiError } from '../../lib/api/client'
import { ServerConfig } from './ServerConfig'
import {
  CredentialStorageError,
} from '../../lib/auth/session'

interface LoginPageProps {
  onSuccess: (user: AuthUser) => void
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()

    if (pending || !username.trim() || !password) return

    setPending(true)
    setError('')

    try {
      const user = await login({
        username: username.trim(),
        password,
      })

      onSuccess(user)
    } catch (err) {
      if (err === 'keyring' || err instanceof CredentialStorageError) {
        setError('无法保存安全凭证，请检查系统凭证存储权限')
      } else if (err instanceof ApiError && err.detail === 'client_upgrade_required') {
        setError('请升级至支持客户端认证的版本')
      } else if (err instanceof ApiError && err.status === 401) {
        setError('用户名或密码不正确')
      } else if (err instanceof ApiError && err.status === 429) {
        setError('登录尝试过于频繁，请稍后再试')
      } else if (err instanceof ApiError && err.status === 403) {
        setError('登录请求被服务器拒绝')
      } else if (err instanceof ApiError) {
        setError(`服务器请求失败（HTTP ${err.status}）`)
      } else {
        setError('暂时无法登录，请检查网络连接后重试')
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background p-5 font-sans text-on-surface">
      <form
        onSubmit={submit}
        className="w-full max-w-sm space-y-5 rounded-xl bg-surface p-8 shadow-sm"
      >
        <div className="flex flex-col items-center gap-3 pb-3">
          <div className="grid size-16 place-items-center rounded-xl bg-primary text-on-primary">
            <MessagesSquare size={32} />
          </div>
          <h1 className="text-2xl font-semibold">milimili</h1>
          <p className="text-sm text-muted">欢迎回家</p>
        </div>

        <ServerConfig />

        <div className="space-y-2">
          <label htmlFor="username" className="text-sm font-medium">
            用户名
          </label>
          <Input
            id="username"
            placeholder="请输入用户名"
            autoComplete="username"
            value={username}
            maxLength={32}
            disabled={pending}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </div>

        <div className="space-y-2">
          <label htmlFor="password" className="text-sm font-medium">
            密码
          </label>
          <Input
            id="password"
            type="password"
            placeholder="请输入密码"
            autoComplete="current-password"
            value={password}
            disabled={pending}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>

        {error && (
          <p role="alert" className="text-sm text-error">
            {error}
          </p>
        )}

        <Button
          type="submit"
          className="w-full"
          disabled={pending || !username.trim() || !password}
        >
          {pending ? '正在登录…' : '登录'}
        </Button>
      </form>
    </div>
  )
}
