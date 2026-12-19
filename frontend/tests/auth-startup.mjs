import assert from 'node:assert/strict'
import { start } from './producer.mjs'

const { browser, vite } = await start({ base: 'http://127.0.0.1:8000', port: 0 })
try {
  for (const mode of ['missing', 'expired', 'valid', 'offline', 'key401', 'deleteFailed']) {
    const page = await browser.newPage()
    page.setDefaultTimeout(4000)
    await page.goto(vite.resolvedUrls.local[0] + 'lab')
    await page.evaluate(async mode => {
      window.isTauri = true
      window.calls = []
      const token = crypto.randomUUID()
      let url
      let sent
      window.__TAURI_INTERNALS__ = {
        async invoke(cmd, args, opts) {
          if (cmd === 'credential_load') return mode === 'missing' ? null : token
          if (cmd === 'credential_delete') {
            if (mode === 'deleteFailed') throw Error('denied')
            return
          }
          if (cmd === 'plugin:http|fetch') {
            const config = JSON.parse(decodeURIComponent(opts.headers['client-config']))
            url = config.url
            window.calls.push(new Headers(config.headers).get('Authorization') === 'Bearer ' + token
              ? new URL(url).pathname : 'bad header')
            if (mode === 'offline' && window.calls.length === 1) throw Error('offline')
            return 1
          }
          if (cmd === 'plugin:http|fetch_send') {
            sent = false
            const expired = ['expired', 'deleteFailed', 'offline'].includes(mode) ||
              (mode === 'valid' && window.calls.length > 2) ||
              (mode === 'key401' && url.endsWith('/chat-key'))
            return { status: expired ? 401 : 200, statusText: '', headers: [], url, rid: 2 }
          }
          if (cmd === 'plugin:http|fetch_read_body') {
            if (sent) return new Uint8Array([1])
            sent = true
            const body = url.endsWith('/me') ? { id: 'demo' } :
              { socket_protocol: 3, user_id: 'demo', key_id: 'test', key: btoa('a'.repeat(32)) }
            return new Uint8Array([...new TextEncoder().encode(JSON.stringify(body)), 0])
          }
          window.calls.push(cmd)
          if (cmd === 'realtime_disconnect') return
          throw Error('unexpected IPC')
        },
      }
      const { createRoot, createElement: h, StrictMode } = await import('/tests/render.mjs')
      const { AuthGate } = await import('/src/features/auth/AuthGate.tsx')
      createRoot(document.querySelector('#root')).render(
        h(StrictMode, null, h(AuthGate, null, () => 'authenticated')),
      )
    }, mode)
    await page.locator('input[type=password], button, #root:text-is("authenticated")').first().waitFor()
    const state = await page.evaluate(() => ({
      calls: window.calls, login: !!document.querySelector('input[type=password]'),
      authenticated: document.body.innerText.includes('authenticated'),
    }))
    console.log(mode, state)
    assert.equal(state.login, !['valid', 'offline'].includes(mode))
    assert.equal(state.authenticated, mode === 'valid')
    assert.deepEqual(state.calls, mode === 'missing' ? [] :
      ['valid', 'key401'].includes(mode) ? ['/auth/me', '/auth/chat-key'] : ['/auth/me'])
    if (mode === 'offline') await page.getByRole('button', { name: '重试' }).click()
    if (mode === 'valid') await page.evaluate(() => {
      for (let i = 0; i < 5; i++) window.dispatchEvent(new Event('focus'))
    })
    await page.locator('input[type=password]').waitFor()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.waitForTimeout(200)
    assert.deepEqual(await page.evaluate(() => window.calls),
      mode === 'valid' ? [...state.calls, '/auth/me', 'realtime_disconnect'] :
        mode === 'offline' ? [...state.calls, '/auth/me'] : state.calls)
    await page.close()
  }
} finally {
  await browser.close()
  await vite.close()
}
