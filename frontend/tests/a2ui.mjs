import { start } from './producer.mjs'
import { boundaries } from './boundaries.mjs'
import { thread } from './thread.mjs'
import { recovery } from './recovery.mjs'
import { checkCatalog, form } from './catalog.mjs'
import process from 'node:process'
import assert from 'node:assert/strict'

const standalone = process.argv.includes('--catalog')
let raw = ''
if (standalone) raw = JSON.stringify({port:0,base:'http://127.0.0.1'})
else for await (const part of process.stdin) raw += part
const { base, port, users, cid, key } = JSON.parse(raw)
const { vite, browser, client } = await start({ base,port,cid,onError: e=>{
  errors++
  console.error('pageerror',phase,e.name)
}})
async function until(page, predicate, args) {
  for(let i=0;i<120;i++){
    if(await page.evaluate(predicate,args)) return
    await new Promise(resolve=>setTimeout(resolve,100))
  }
  throw Error('Timeout waiting for IndexedDB')
}
let errors=0
let phase = 'boot'
try {
  if (standalone) {
    phase='catalog'
    const page=await browser.newPage()
    page.on('pageerror',e=>{ errors++; console.error('pageerror',e.name) })
    page.setDefaultTimeout(7000)
    await page.goto(vite.resolvedUrls.local[0]+'lab')
    await page.evaluate(async()=>{
      const {createRoot,createElement}=await import('/tests/render.mjs')
      const {default:Structured}=await import('/src/features/messaging/StructuredMessage.tsx')
      const {normalize}=await import('/src/lib/a2ui/runtime.ts')
      const root=createRoot(document.querySelector('#root'))
      window.lab={root,send:m=>{
        root.render(createElement(Structured,{message:{...m,ui:normalize(m.ui)}}))
        return {ok:true}
      }}
    })
    await checkCatalog(page,page)
    phase='thread'
    await thread(page)
  } else {
  const a=await client(users[0])
  let b=await client(users[1])
  phase='static'
  const ui={version:'1.0',messages:['first','second'].flatMap(surfaceId=>[
    {version:'1.0',createSurface:{surfaceId,catalogId:'urn:milimili:catalog:1'}},
    {version:'1.0',updateComponents:{surfaceId,components:[{id:'root',component:'Text',text:'fixture'}]}}
  ])}
  for(let i=0;i<2;i++){
    const result=await a.evaluate(ui=>window.lab.send({type:'a2ui',content:'summary',ui}),ui)
    assert(result.ok)
  }
  await b.getByText('fixture',{exact:true}).nth(3).waitFor()
  b=await client(users[1],b)
  await b.getByText('fixture',{exact:true}).nth(3).waitFor()
  const ok=await b.evaluate(async()=> (await window.lab.db.messages.count())===2)
  assert(ok)
  for(const body of [{type:'text',content:'legacy'}, {type:'a2ui',content:'fallback',ui:{...ui,version:'future'}}]){
    assert((await a.evaluate(body=>window.lab.send(body),body)).ok)
  }
  phase='mixed'
  await b.getByText('legacy',{exact:true}).waitFor()
  await b.getByText('fallback',{exact:true}).waitFor()
  assert(await b.evaluate(async()=> (await window.lab.db.messages.count())===4))
  console.log('PASS A01 A02 A03 A04 static encrypted delivery, ACK and restore')
  phase='catalog'
  const c=await client(users[2])
  const result=await checkCatalog(a,b)
  const beforeReload=await b.evaluate(()=>window.lab.events)
  phase='draft'
  await until(b,async()=>await window.lab.db.surfaceDrafts.count()>0)
  b=await client(users[1],b)
  await b.getByRole('textbox').first().waitFor()
  assert(await b.getByRole('textbox').first().evaluate(el=>el.value==='draft'))
  await b.evaluate(events=>window.lab.events.push(...events),beforeReload)
  phase='action'
  const id=result.message_id
  const send=(page,body)=>page.evaluate(body=>window.lab.send(body),{
    content:'update',type:'a2ui',target_message_id:id,...body,
  })
  const root=(page)=>page.evaluate(id=>window.lab.db.messages.get(id),id)
  const revision=(page,n)=>until(page,async ([id,n])=>
    (await window.lab.db.messages.get(id))?.revision===n,[id,n])
  await b.getByText('Send',{exact:true}).click()
  await a.waitForFunction(()=>window.lab.events.some(e=>e.action))
  const source=await a.evaluate(()=>window.lab.events.find(e=>e.action))
  assert(source.action.values.note==='draft')
  await until(b,async id=>(await window.lab.db.messages.get(id))?.lastAction,id)
  await b.getByText('Send',{exact:true}).click()
  phase='updates'
  const update={operation:'message.update',revision:1,mode:'delta',ui:{
    version:'1.0',messages:[{version:'1.0',updateDataModel:{surfaceId:'form',path:'/qty',value:5}}],
  }}
  assert(!(await send(c,update)).ok)
  const first=await send(a,update)
  assert(first.ok && first.expires_at===result.expires_at)
  await revision(b,1)
  await revision(c,1)
  const feedback={operation:'message.feedback',source_action_id:source.id,revision:1,
    feedback:{status:'accepted',text:'received'}}
  assert(!(await send(c,feedback)).ok)
  assert(!(await send(a,{...feedback,source_action_id:id})).ok)
  assert((await send(a,feedback)).ok)
  await b.getByText('received',{exact:true}).waitFor()
  await b.getByRole('textbox').first().waitFor()
  assert(await b.getByRole('textbox').first().evaluate(el=>el.value===''))
  assert(await b.getByRole('checkbox').first().isChecked())
  assert(await b.evaluate(async id=>{
    const draft=await window.lab.db.surfaceDrafts.get([id,'form'])
    return draft?.values[JSON.stringify(['ok','CheckBox','/ok'])]?.value===true &&
      !draft.values[JSON.stringify(['note','TextField','/note'])]
  },id))
  assert((await send(a,{...update,revision:2})).ok)
  await revision(b,2)
  await revision(c,2)
  assert(!(await root(c)).responses)
  assert(await b.evaluate(async()=>await window.lab.db.messages.count()===5))
  assert(await a.evaluate(()=>window.lab.events.filter(e=>e.action).length===1))
  phase='offline'
  const other=await client(users[3])
  const author=await client(users[4])
  await revision(other,2)
  await revision(author,2)
  await until(other,async ([id,aid])=>
    (await window.lab.db.messages.get(id))?.responses?.[aid]?.revision===1,[id,source.id])
  await until(author,async ([id,aid])=>
    !!(await window.lab.db.messages.get(id))?.actions?.[aid],[id,source.id])
  const state=await author.evaluate(async id=>{
    const rows=await window.lab.db.messages.toArray()
    const item=rows.find(row=>row.id===id)
    return [rows.length,!!item,item?.revision,!!item?.actions,!!item?.responses]
  },id)
  assert.deepEqual(state,[5,true,2,true,false])
  await client(users[3],other)
  await revision(other,2)
  phase='rejoin'
  const members=base+'/conversations/groups/'+cid+'/members'
  const headers={Authorization:'Bearer '+users[0].token,'Content-Type':'application/json'}
  assert((await fetch(members+'/'+users[2].id,{method:'DELETE',headers})).ok)
  assert((await fetch(members,{method:'POST',headers,body:JSON.stringify({target_user_id:users[2].id})})).ok)
  assert(!(await send(c,{operation:'message.action',revision:2,action:source.action})).ok)
  assert(!(await send(a,{...update,revision:4})).ok)
  assert((await send(a,{...update,revision:3,mode:'snapshot',ui:form,closed:true})).ok)
  await revision(b,3)
  await revision(author,3)
  await revision(other,3)
  assert((await root(c)).revision===2)
  console.log('PASS offline recipient & author devices, refresh, membership replacement')
  assert(!(await send(b,{operation:'message.action',revision:3,action:source.action})).ok)
  phase='recovery'
  await recovery(b,id)
  phase='limits'
  await boundaries(a,b,key,until)
  console.log('PASS encrypted actions, draft restore, independent feedback and public revisions, close')
  }
  assert.equal(errors,0)
} catch(error) {
  console.error('FAIL', phase, error.name,error.message.match(/reading '[a-zA-Z]+'|SyntaxError|Target closed|Timeout|Execution context/)?.[0], error.message.match(/(?:Timeout|Error|failed|ZodError|expected|无效|非法)\w*/)?.[0], error.stack?.split('\n').filter(l=>l.includes('.mjs:')).at(0))
  process.exitCode=1
} finally {
  await browser.close()
  await vite.close()
}
