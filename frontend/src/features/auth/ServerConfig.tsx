import { useState } from 'react'
import { Button, Input } from '../../components/ui'
import {
  getServerUrl,
  normalizeServerUrl,
  setServerUrl,
} from '../../lib/config/server'

export function ServerConfig() {
  const [url, setUrl] = useState(getServerUrl)
  const [error, setError] = useState('')

  function apply() {
    try {
      const normalized = normalizeServerUrl(url)

      setServerUrl(normalized)
      window.location.reload()
    } catch {
      setError('请输入有效的 HTTP 或 HTTPS 服务器地址')
    }
  }

  return (
    <div className="space-y-2">
      <label
        htmlFor="server-url"
        className="text-sm font-medium"
      >
        服务器地址
      </label>

      <div className="flex gap-2">
        <Input
          id="server-url"
          type="url"
          placeholder="https://milimili.example.com"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value)
            setError('')
          }}
        />

        <Button
          type="button"
          disabled={url.trim() === getServerUrl()}
          onClick={apply}
        >
          应用
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
    </div>
  )
}