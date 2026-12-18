import assert from 'node:assert/strict'
import { createCipheriv, randomBytes } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { form } from './catalog.mjs'

export async function boundaries(a,b,key,until) {
  const sizes=await a.evaluate(async ui=>{
    const {pack,unpack,checkProtocol}=await import('/src/lib/crypto/compression.ts')
    const {encrypt,decrypt,clientId}=await import('/src/lib/crypto/envelope.ts')
    const {user,cid}=window.lab
    const check=ok=>{if(!ok)throw Error('compression invariant')}
    const rejects=async fn=>{
      try {await fn()} catch {return}
      throw Error('invalid input accepted')
    }
    await rejects(()=>checkProtocol(2))
    const noise=crypto.getRandomValues(new Uint8Array(1024))
    check(await pack(noise)===noise)
    const small=new Uint8Array(511)
    check(await pack(small)===small)
    const data=new Uint8Array(512)
    const packed=await pack(data)
    check(packed!==data && packed[1]===2 && packed[2]===0)
    for(const [i,v] of [[0,2],[1,121],[1,1],[2,1],[5,0]]){
      const bad=packed.slice()
      bad[i]=v
      await rejects(()=>unpack(bad.buffer))
    }
    for(const bad of [packed.slice(0,-1),Uint8Array.of(...packed,1),Uint8Array.of(...packed,...packed.slice(3))]){
      await rejects(()=>unpack(bad.buffer))
    }
    const native=window.CompressionStream
    const result=[]
    for(const [type,content] of [['text','short'],['text','家庭消息'.repeat(512)],['rich_text','## Title\n\n'.repeat(100)],['a2ui','form']]){
      const p={conversation_id:cid,client_message_id:clientId(),type,content,ui:type==='a2ui'?ui:undefined}
      const envelope=await encrypt(user.id,p)
      check(envelope.protocol_version===(content==='short'?2:3))
      let old
      try {
        window.CompressionStream=undefined
        old=await encrypt(user.id,p)
        window.CompressionStream=class {constructor(){throw Error('unsupported')}}
        check((await encrypt(user.id,p)).protocol_version===2)
      } finally {window.CompressionStream=native}
      for(const e of [old,envelope]){
        const decoded=await decrypt(user.id,{...p,sender_id:user.id,envelope:e})
        check(decoded.content===content && !decoded.ui?.degraded)
      }
      await rejects(()=>decrypt(user.id,{...p,sender_id:user.id,envelope:{...envelope,protocol_version:envelope.protocol_version===3?2:3}}))
      result.push([type,JSON.stringify(old).length,JSON.stringify(envelope).length])
    }
    return result
  },form)
  console.log('PASS gzip sizes',JSON.stringify(sizes))
  const limit=await a.evaluate(async()=>{
    const { clientId, encrypt, decrypt }=await import('/src/lib/crypto/envelope.ts')
    const {user,cid,send}=window.lab
    const body={type:'a2ui',content:'limit',ui:{version:'1.0',messages:[
      {version:'1.0',createSurface:{surfaceId:'bound',catalogId:'urn:milimili:catalog:1'}},
      {version:'1.0',updateComponents:{surfaceId:'bound',components:[
        {id:'root',component:'Column',children:['a','b','c','d']},
        ...['a','b','c','d'].map(id=>({id,component:'CodeBlock',text:'x'.repeat(7400)})),
      ]}},
    ]}}
    const size=new TextEncoder().encode(JSON.stringify({version:1,operation:'message.create',...body})).length
    body.content+='x'.repeat(30720-size)
    const payload={conversation_id:cid,client_message_id:clientId(),...body}
    const envelope=await encrypt(user.id,payload)
    try {
      await encrypt(user.id,{...payload,content:payload.content+'x'})
      return false
    } catch(error) {
      if(error.message!=='内容过大')return false
    }
    for(const tamper of [{revision:1},{closed:true},{source_action_id:crypto.randomUUID()},
      {target_message_id:crypto.randomUUID()},{operation:'message.action'}]){
      try {await decrypt(user.id,{...payload,sender_id:user.id,envelope,...tamper});return false}
      catch(error){if(error.name!=='OperationError')return false}
    }
    const result=await send(body)
    return result.ok && result.message_id
  })
  assert(limit)
  await until(b,async id=>{
    const message=await window.lab.db.messages.get(id)
    return message?.ui && !message.ui.degraded
  },limit)
  const route=await a.evaluate(async()=>{
    const {clientId}=await import('/src/lib/crypto/envelope.ts')
    return {cid:window.lab.cid,sender:window.lab.user.id,mid:clientId()}
  })
  const iv=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',Buffer.from(key.key,'base64'),iv)
  cipher.setAAD(Buffer.from(JSON.stringify([2,key.key_id,route.cid,route.mid,route.sender,
    'message.create',null,0,null,false])))
  const envelope={protocol_version:2,key_id:key.key_id,nonce:iv.toString('base64'),
    ciphertext:Buffer.concat([cipher.update('{'),cipher.final(),cipher.getAuthTag()]).toString('base64')}
  const invalid=await a.evaluate(async ({envelope,route})=>{
    const {sendMessage}=await import('/src/lib/realtime/messages.ts')
    return sendMessage({conversation_id:route.cid,client_message_id:route.mid},envelope)
  },{route,envelope})
  assert(invalid.ok)
  await until(b,async id=>(await window.lab.db.processed.get(id))?.outcome==='rejected_invalid_content',
    invalid.message_id)
  assert(await b.evaluate(async id=>!(await window.lab.db.messages.get(id)),invalid.message_id))
  console.log('PASS 30720-byte encrypted body, 30721 rejection, AAD route tamper, invalid JSON terminal outcome')
}
