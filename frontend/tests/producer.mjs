import tailwindcss from '@tailwindcss/vite'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import process from 'node:process'

export async function start({base,port,cid, onError, resources=false}) {
  const vite = await createServer({
    configFile: false, envFile: false, logLevel: 'silent',
    optimizeDeps: { include: ['react-dom/client','lucide-react','@a2ui/react','@a2ui/web_core','@a2ui/web_core/catalogs/basic/v1','socket.io-client','dexie','zod','katex','react-markdown','echarts/core','echarts/charts','echarts/components','echarts/renderers'] },
    define: {
      'import.meta.env.VITE_RESOURCES': JSON.stringify(resources ? '1' : ''),
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify(base),
    },
    server: { host: '127.0.0.1', port: Number(port), strictPort: true, hmr: false },
    plugins: [tailwindcss(), { name: 'probe', configureServer(server) {
      server.middlewares.use('/lab', (_, res) => {
        res.setHeader('Content-Type','text/html')
        res.end('<!doctype html><div id="root"></div>')
      })
    }}],
  })
  await vite.listen()
  const browser = await chromium.launch({executablePath: process.env.M64_CHROME}).catch(async error=>{
    await vite.close()
    throw error
  })
  async function client(user, existing, tool) {
    const p = existing ?? await browser.newPage()
    p.setDefaultTimeout(10000)
    if (!existing) p.on('pageerror', onError)
    await p.goto('http://127.0.0.1:' + port + '/lab')
    await p.evaluate(async ({user, cid, tool}) => {
      const { setSessionToken } = await import('/src/lib/auth/session.ts')
      if (user.token) await setSessionToken(user.token)
      else {
        const { login } = await import('/src/lib/api/auth.ts')
        user = await login(user)
      }
      const { encrypt, decrypt, prepareKey, clientId } = await import('/src/lib/crypto/envelope.ts')
      await prepareKey(user.id, new AbortController().signal)
      const { socket } = await import('/src/lib/realtime/socket.ts')
      const { sendMessage, acknowledgeMessage } = await import('/src/lib/realtime/messages.ts')
      const { MilimiliDatabase } = await import('/src/lib/storage/database.ts')
      const { persist } = await import('/src/lib/storage/inbox.ts')
      const { createRoot } = await import('/tests/render.mjs')
      const { createElement } = await import('/tests/render.mjs')
      const { default: Structured } = await import('/src/features/messaging/StructuredMessage.tsx')
      const db = new MilimiliDatabase(user.id)
      const root = createRoot(document.querySelector('#root'))
      const show = async () => root.render((await db.messages.toArray()).map(message =>
        createElement(Structured,{key:message.id,message})))
      const timings = []
      async function save(message, event) {
        const start = performance.now()
        const result = await persist(db,user.id,message,false,undefined,event)
        if (tool && message.target_message_id) timings.push(performance.now()-start)
        return result
      }
      let pending
      window.lab = {db,persist,show,root,user,cid,socket,events:[],timings,send:async body=>{
        if (body) {
          if (pending) throw Error('Unresolved send')
          const payload={client_message_id:clientId(),conversation_id:cid,...body}
          pending={payload,envelope:await encrypt(user.id,payload)}
        }
        if (!pending) throw Error('No pending send')
        const {payload,envelope}=pending
        for(let attempt=0;attempt<4;attempt++){
          const result=await sendMessage(payload,envelope)
          if(result.ok){
            await persist(db,user.id,{...payload,id:result.message_id,sender_id:user.id,
              created_at:result.created_at,expires_at:result.expires_at,sequence:result.sequence},true)
            if (!tool) await show()
          }
          if(result.ok || !['pending','unknown','capacity','unauthorized'].includes(result.error)){
            pending=undefined
            return result
          }
          await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)))
        }
        throw Error('publish pending')

      }}
      socket.on('conversation:event', async e=>{
        const m = await decrypt(user.id,e)
        const {outcome}=await save(m,e)
        const ack=await acknowledgeMessage(m.id,outcome)
        if(!ack.ok)throw Error('ACK')
        if (m.attachments) {
          const { releaseDownloads } = await import('/src/lib/resources/tasks.ts')
          await releaseDownloads(db, m.id)
        }
        if (!tool) window.lab.events.push(m)
        if (tool !== 'producer') await window.lab.show()
      })
      await show()
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error('Connection timeout')),15000)
        socket.once('connect',()=>clearTimeout(timeout))
        socket.once('connect',resolve)
        socket.once('connect_error',reject)
        socket.connect()
      })
    },{user,cid,tool})
    return p
  }
  return {vite,browser,client}
}
