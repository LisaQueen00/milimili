import assert from 'node:assert/strict'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { start } from './producer.mjs'
import { form } from './catalog.mjs'

const pool = form.messages[2].updateComponents.components
const singles = [...new Map(pool.map(item => [item.component, item.id])).entries()]
const groups = {
  '01': ['row','list','rule','tabs','modal'],
  '02': ['note','ok','pick','qty','date','submit'],
  '03': ['md','code'], '04': ['math'], '05': ['table','chart'], '06': ['diagram'],
  '07': ['tabs','modal'], '08': ['overview','tabs'],
  '41': ['server','usage','run'], '42': ['task','progress','run'],
  '43': ['analysis','usage','chart','conclusion'], '44': ['shopping','note','date','ok','submit'],
  '45': ['run'],
}

export function sample(kind, single) {
  const components = structuredClone(pool)
  const button = components.find(c => c.id === 'submit')
  const set = (id,props) => Object.assign(components.find(c => c.id === id),props)
  button.variant = 'primary'
  set('date',{label:'计划日期'})
  set('qty',{label:'数量'})
  set('chart',{labels:['第 1 周','第 2 周','上周','本周'],values:[12,17,24,18]})
  set('md',{text:'### 检查结果\n\n- 存储正常\n- 网络正常'})
  set('code',{text:'status = "ready"'})
  if (kind === '44') {
    button.action.event.context = {note:{'@path':'/note'},ok:{'@path':'/ok'},date:{'@path':'/date'}}
    set('note',{label:'物品与数量'})
    set('date',{label:'期望采购日期'})
    set('ok',{label:'需要配送'})
    set('label',{text:'提交采购清单'})
  }
  if (kind === '08') {
    set('tabs',{tabs:[{title:'概览',child:'panel'},{title:'填写',child:'fields'},{title:'数据',child:'stats'}]})
    set('row',{children:['icon','item']})
    set('item',{text:'家庭空间'})
    set('list',{children:['summary','detailText']})
    set('open',{text:'查看说明'})
    set('details',{text:'所有数据均为模拟值。切换到填写页可测试提交与反馈。'})
    set('note',{label:'备注'})
    set('ok',{label:'接收完成提醒'})
    set('pick',{label:'优先级',displayStyle:'chips',options:[{label:'常规',value:'a'},{label:'优先',value:'b'}]})
    set('label',{text:'提交示例'})
    set('math',{text:'18 / 24 = 75\\%'})
    set('table',{headers:['周期','新增容量'],rows:[['上周','24 GB'],['本周','18 GB']]})
    set('diagram',{nodes:['相册','存储','备份'],edges:[[0,1],[1,2]]})
  }
  components.push(
    {id:'overview',component:'Markdown',text:'## 组件体验馆'},
    {id:'panel',component:'Card',child:'intro'},
    {id:'intro',component:'Column',children:['row','list','rule','md','code','modal']},
    {id:'summary',component:'Text',text:'2 台设备在线'},
    {id:'detailText',component:'Text',variant:'caption',text:'最近检查 · 09:30'},
    {id:'fields',component:'Column',children:['note','ok','pick','qty','date','submit']},
    {id:'stats',component:'Column',children:['table','math','chart','diagram']},
    {id:'server',component:'Markdown',text:'## 家庭服务器\n\n**全部在线** · 2 台设备 · 模拟环境'},
    {id:'usage',component:'Table',headers:['设备','已用','容量'],rows:[['NAS','3 TB','8 TB'],['备份盘','2 TB','4 TB']]},
    {id:'task',component:'Markdown',text:'## 家庭相册备份\n\n相册 → 备份盘 · 模拟任务'},
    {id:'progress',component:'Text',text:{'@path':'/progress'}},
    {id:'run',component:'Button',variant:'primary',child:'runLabel',action:{event:{name:'confirm',context:{demo:true}}}},
    {id:'runLabel',component:'Text',text:kind==='41'?'模拟健康检查':kind==='42'?'模拟执行备份':'模拟执行'},
    {id:'analysis',component:'Markdown',text:'## 家庭存储周报\n\n**本周新增 18 GB** · 较上周减少 25%'},
    {id:'conclusion',component:'Text',variant:'caption',text:'近四周新增容量（GB） · 合计 71 GB'},
    {id:'shopping',component:'Markdown',text:'## 家庭采购清单\n\n请填写物品和数量，例如「牛奶 2 盒」。'},
  )
  const chosen = new Map()
  function include(id) {
    if (chosen.has(id)) return
    const c = components.find(item => item.id === id)
    chosen.set(id,c)
    for (const key of [...(c.children ?? []),c.child,c.trigger,c.content,...(c.tabs ?? []).map(t=>t.child)]) {
      if (key) include(key)
    }
  }
  const children = single ? [single] : groups[kind]
  const layout = children.includes('progress') ? children : [...children,'progress']
  layout.forEach(include)
  // The outer column and status are common update targets across all examples.
  const tree = [...chosen.values()]
  if (chosen.has('root')) tree.find(c=>c.id==='root').id='panel'
  const ui = structuredClone(form)
  ui.messages[1].updateDataModel.value.progress=kind==='42'?'进度 0%':''
  ui.messages[2].updateComponents.components = [
    {id:'root',component:'Column',children:layout.map(id=>id==='root'?'panel':id)},
    ...tree,
  ]
  return ui
}

const packet = (name, values) => ({version:'1.0',[name]:{surfaceId:'form',...values}})
function update(code, message, percent=50) {
  const revision = (message.revision ?? 0)+1
  const data = packet('updateDataModel',{path:'/progress',value:'进度 '+percent+'%'})
  let messages = [data]
  if (code==='12') {
    const model=message.ui.messages.find(m=>m.updateDataModel?.surfaceId==='form')?.updateDataModel.value
    messages=[packet('updateComponents',{components:[
      {id:'progress',component:'Row',children:['badge','detail']},
      {id:'badge',component:'Icon',name:'info'},
      {id:'detail',component:'Text',text:{'@path':'/progress'}},
    ]})]
    if(!model?.progress) messages.push(packet('updateDataModel',{path:'/progress',value:'已更新布局'}))
  }
  if (code==='24'||code==='14') messages=[packet('updateDataModel',{
    path:'/progress',value:code==='14'?'任务已结束':'公共状态更新 #'+revision,
  })]
  if (code==='13') messages=[...message.ui.messages,data]
  return {operation:'message.update',target_message_id:message.id,revision,
    mode:code==='13'?'snapshot':'delta',closed:code==='14',ui:{version:'1.0',messages}}
}

function feedback(message, action, success) {
  return {operation:'message.feedback',target_message_id:message.id,source_action_id:action,
    revision:1+(message.responses?.[action]?.revision ?? 0),
    feedback:{status:success?'accepted':'rejected',text:success?'模拟处理成功':'模拟处理失败'}}
}

async function send(page,cid,body) {
  const result = await page.evaluate(payload=>window.lab.send(payload),
    body && {conversation_id:cid,type:'a2ui',content:'验收样本',...body})
  if (!result.ok) throw Error('Rejected')
  return result.message_id
}

async function read(page,id) {
  return page.evaluate(id=>window.lab.db.messages.get(id),id)
}

async function waitFor(page,predicate,arg) {
  for(let i=0;i<500;i++){
    const result=await page.evaluate(predicate,arg)
    if(result) return result
    await sleep(20)
  }
  throw Error('Timeout')
}

async function metrics(page) {
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  return async id=>{
    await cdp.send('HeapProfiler.collectGarbage')
    const {metrics}=await cdp.send('Performance.getMetrics')
    const value=name=>metrics.find(m=>m.name===name).value
    const record=await page.evaluate(async id=>{
      const row=await window.lab.db.messages.get(id)
      const times=window.lab.timings.slice().sort((a,b)=>a-b)
      return {actions:Object.keys(row.actions??{}).length,responses:Object.keys(row.responses??{}).length,
        bytes:new TextEncoder().encode(JSON.stringify(row)).length,
        persistP95:Number((times[Math.ceil(times.length*.95)-1]??0).toFixed(2))}
    },id)
    return {...record,heapKiB:Math.round(value('JSHeapUsedSize')/1024),
      nodes:value('Nodes'),taskMs:Math.round(value('TaskDuration')*1000)}
  }
}

async function measure(a,b,cid,rounds) {
  const id=await send(a,cid,{ui:sample('45')})
  const button=b.getByText('模拟执行',{exact:true})
  await button.waitFor()
  const producer=await metrics(a), recipient=await metrics(b)
  const times=[]
  for(let n=0;n<=rounds;n++){
    if(n){
      const start=performance.now()
      await button.click()
      const action=await waitFor(a,async ([id,n])=>{
        const actions=Object.keys((await window.lab.db.messages.get(id)).actions??{})
        return actions.length===n && actions.at(-1)
      },[id,n])
      const reply=feedback({id},action,true)
      reply.feedback.text+=' '+String(n).padStart(3,'0')
      await send(a,cid,reply)
      await waitFor(b,async ([id,action])=>{
        const row=await window.lab.db.messages.get(id)
        return row.lastAction===action && row.responses?.[action]?.feedback.status==='accepted'
      },[id,action])
      await b.getByText(reply.feedback.text,{exact:true}).waitFor()
      await button.waitFor()
      await b.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      times.push(performance.now()-start)
    }
    if([0,1,10,30,50,100,rounds].includes(n)){
      const left=await producer(id),right=await recipient(id)
      assert.equal(left.actions,n)
      assert.equal(right.responses,n)
      const sorted=times.slice().sort((x,y)=>x-y)
      console.log('METRIC',n,JSON.stringify({left,right,
        roundP95:Math.round(sorted[Math.ceil(n*.95)-1]??0)}))
    }
  }
  return id
}
function multi() {
  const second=sample('05').messages.map(entry=>{
    const name=Object.keys(entry).find(k=>k!=='version')
    entry[name].surfaceId='second'
    return entry
  })
  return {version:'1.0',messages:[...sample('02').messages,...second]}
}

function fallback() {
  return {version:'1.0',messages:[form.messages[0],packet('updateComponents',{
    components:[{id:'root',component:'Unsupported'}],
  })]}
}

const commands=`
C 选择会话   M 选择消息   21 查看并选择动作   R 重试未确认发送   00 退出
01 基础布局  02 表单  03 Markdown/代码  04 数学  05 表格/图表  06 关系图
07 Tabs/Modal  08 全组件分区  09 单组件  32 多 Surface  33 降级  34 混合历史
11 数据进度  12 结构更新  13 完整快照  14 结束交互  24 公共状态  31 连续更新
22 私人成功  23 私人失败  41 服务器面板  42 相册备份  43 存储周报  44 采购表单  45 连续交互卡`

async function menu(a,prompt,strict=false) {
  let cid,id,action,pending
  const created=new Map()
  const versions=new Map()
  async function choose(items){
    if(!items.length) throw Error('Empty')
    items.forEach(([label],i)=>console.log(i+1,label))
    const answer=await prompt('编号（00 退出）> ')
    if(answer==='00') throw Error('Exit')
    const selected=items[Number(answer)-1]
    if(!selected) throw Error('Selection')
    return selected[1]
  }
  async function publish(body,label){
    if(body) pending={body,label}
    const job=pending
    if(!job) throw Error('Empty')
    const mid=await send(a,cid,body)
    pending=undefined
    if(job.body.ui && !job.body.operation && job.label!=='33'){
      id=mid
      action=undefined
      created.set(id,{cid,label:job.label})
    }
    if(job.body.source_action_id) versions.set(job.body.source_action_id,job.body.revision)
    console.log('已接受',mid)
  }
  console.log(commands)
  while(true){
    try {
      const code=cid?(await prompt(`会话 ${cid.slice(0,8)} 消息 ${id?.slice(0,8)??'-'} 动作 ${action?.slice(0,8)??'-'} > `)).toUpperCase():'C'
      if(code==='00'){
        if(pending && await prompt('发送结果未确认，退出会丢失重试上下文。输入 EXIT 确认 > ')!=='EXIT') continue
        break
      }
      if(code==='R'){await publish(null);continue}
      if(pending){console.log('请先用 R 重试原信封');continue}
      if(code==='C'){
        const list=await rooms(a)
        if(!list.length){console.log('请先为专用账号建立测试会话');return}
        cid=await choose(list.map(r=>[r.type+' '+(r.name??'').replace(/[\p{C}]/gu,'').slice(0,48)+' '+r.id,r.id]))
        id=action=undefined
      } else if(code==='M'){
        id=await choose([...created].filter(([,m])=>m.cid===cid).map(([key,m])=>[m.label+' '+key,key]))
        action=undefined
      } else if(code==='09'){
        const single=await choose(singles)
        await publish({ui:sample(null,single)},single)
      } else if(groups[code]) await publish({ui:sample(code)},code)
      else if(code==='32') await publish({ui:multi()},code)
      else if(code==='33') await publish({ui:fallback()},code)
      else if(code==='34'){
        await publish({type:'text',content:'模拟任务开始'},code)
        await publish({type:'rich_text',content:'**模拟结果** · 已完成'},code)
        await publish({ui:sample('43')},'43')
      } else if(['11','12','13','14','24','31','21','22','23'].includes(code)){
        if(!id) throw Error('Selection')
        const message=await read(a,id)
        if(message.closed || Date.parse(message.expires_at)<=Date.now()){
          console.log('交互已结束');continue
        }
        if(code==='21'){
          action=await choose(Object.entries(message.actions??{}).map(([key,v])=>[
            key+' 账号 '+v.sender+' 公共版本 '+v.revision+' 反馈版本 '+(versions.get(key)??0),key,
          ]))
        } else if(code==='22'||code==='23'){
          if(!message.actions?.[action]) throw Error('Selection')
          const body=feedback(message,action,code==='22')
          body.revision=(versions.get(action)??0)+1
          await publish(body,code)
        } else if(code==='31'){
          const n=Number(await prompt('接收端断网后输入更新次数 1–30 > '))
          assert(Number.isInteger(n)&&n>=1&&n<=30)
          for(let i=1;i<=n;i++) await publish(update('11',await read(a,id),Math.round(100*i/n)),code)
        } else {
          const percent=['11','13'].includes(code)?Number(await prompt('进度 0–100 > ')):50
          assert(Number.isInteger(percent)&&percent>=0&&percent<=100)
          await publish(update(code,message,percent),code)
        }
      } else console.log(commands)
    } catch(error) {
      if(strict) throw error
      if(error.message==='Exit'||error.code==='ERR_USE_AFTER_CLOSE'||error.name==='AbortError') return
      if(error.message==='Empty'){console.log('暂无可选记录');continue}
      if(error.message==='Rejected') pending=undefined
      console.warn(pending?'结果未确认，请检查网络后用 R 重试':'未执行或被拒绝，请核对选择、会话和操作资格')
    }
  }
}

async function rooms(page) {
  return page.evaluate(async()=>{
    const api=await import('/src/lib/api/conversations.ts')
    return (await api.listConversations()).filter(r=>r.status==='active')
  })
}

async function isolated(lab,config) {
  const {cid,users,rounds}=config
  const a=await lab.client(users[0],null,'producer')
  const b=await lab.client(users[1],null,'recipient')
  assert((await rooms(a)).some(r=>r.id===cid))
  for(const ui of [...singles.map(([,id])=>sample(null,id)),...Object.keys(groups).map(k=>sample(k))]){
    await a.evaluate(async ui=>{
      const {normalize}=await import('/src/lib/a2ui/runtime.ts')
      normalize(ui)
    },ui)
  }
  console.log('PASS login, conversation, samples',singles.length)
  const id=await measure(a,b,cid,rounds)
  const action=Object.keys((await read(a,id)).actions)[0]
  await send(a,cid,{...feedback({id},action,false),revision:2})
  await waitFor(b,async ([id,key])=>
    (await window.lab.db.messages.get(id)).responses[key]?.revision===2,[id,action])
  if(rounds>1){
    const last=Object.keys((await read(a,id)).actions).at(-1)
    await send(a,cid,{...feedback({id},last,false),revision:2})
  }
  await b.getByText('模拟处理失败',{exact:true}).waitFor()
  for(const code of ['11','12','13','24','14']){
    const body=update(code,await read(a,id))
    await send(a,cid,body)
    await waitFor(b,async ([id,n])=>(await window.lab.db.messages.get(id)).revision===n,[id,body.revision])
  }
  assert((await read(b,id)).closed)
  console.log('PASS interactive producer updates and feedback')
  const script=['1','45','M','1','21','1','22','23','11','25','12','13','75','24','31','2','14','09','1','32','33','34','00']
  await menu(a,async()=>{
    const next=script.shift()
    assert(next)
    if(next==='31') await b.evaluate(()=>window.lab.socket.disconnect())
    if(next==='21'){
      await waitFor(b,async()=>await window.lab.db.messages.count()===2)
      await b.locator('.a2ui-container').filter({hasNotText:'交互已结束'}).getByText('模拟执行',{exact:true}).click()
      await waitFor(a,async id=>(await window.lab.db.messages.toArray()).some(
        m=>m.id!==id && Object.keys(m.actions??{}).length),id)
    }
    return next
  },true)
  await b.evaluate(()=>{window.lab.socket.connect()})
  await waitFor(b,async()=>{
    const rows=await window.lab.db.messages.toArray()
    return rows.length===8 && rows.filter(m=>m.closed).length===2
  })
  await lab.client(users[1],b,'recipient')
  await b.getByText('交互已结束',{exact:true}).nth(1).waitFor()
  const ok=await b.evaluate(async()=>{
    const rows=await window.lab.db.messages.toArray()
    return rows.filter(m=>m.closed).length===2 && rows.some(m=>m.ui?.degraded) &&
      rows.some(m=>m.ui?.messages.filter(p=>p.createSurface).length===2)
  })
  assert(ok)
  console.log('PASS scripted manual menu, selection, offline replay and reload, multi, fallback and mixed history')

  // Keep the receiving account active so Thread restores real local drafts.
  const { scrollHistory }=await import('./thread.mjs')
  await b.evaluate(()=>{window.lab.show=()=>{};window.lab.root.unmount()})
  let target
  await scrollHistory(b,1024,sample,async(key,ui)=>{
    if(key==='delta'){
      const body=update('24',await read(a,target))
      await send(a,cid,body)
      await waitFor(b,async ([id,n])=>(await window.lab.db.messages.get(id))?.revision===n,[target,body.revision])
      return read(b,target)
    }
    const id=await send(a,cid,ui?{ui}:{type:'text',content:'模拟消息'})
    if(key==='08') target=id
    return waitFor(b,id=>window.lab.db.messages.get(id),id)
  })
}

async function main() {
  let input, muted=false, lab, errors=0
  const isolatedRun=process.argv[2]==='--isolated'
  const prompt=async label=>(await input.question(label)).trim()
  try {
    let config
    if(isolatedRun){
      let raw=''
      for await(const chunk of process.stdin) raw+=chunk
      config=JSON.parse(raw)
      assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(config.base))
      assert(Number.isInteger(config.rounds)&&config.rounds>=1&&config.rounds<=200)
    } else {
      assert(process.stdin.isTTY && process.stdout.isTTY)
      const output=new Writable({write(chunk,encoding,done){
        if(!muted) process.stdout.write(chunk)
        done()
      }})
      input=createInterface({input:process.stdin,output,terminal:true,historySize:0})
      input.on('SIGINT',()=>input.close())
      const url=new URL(await prompt('测试 Server 根地址 > '))
      assert(!url.username&&!url.password&&!url.search&&!url.hash&&url.pathname==='/')
      assert(url.protocol==='https:' || (url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))
      const port=Number(process.env.M64_WEB_PORT||5174)
      assert(Number.isInteger(port)&&port>0&&port<65536)
      config={base:url.origin,port}
    }
    lab=await start({...config,onError:()=>{errors++;console.error('浏览器错误，请检查测试连接')}})
    if(isolatedRun){
      await isolated(lab,config)
      assert.equal(errors,0)
      return
    }
    const username=await prompt('专用测试账号 > ')
    process.stdout.write('密码（隐藏输入）> ')
    muted=true
    const password=await input.question('')
    muted=false
    console.log()
    const a=await lab.client({username,password},null,'producer')
    await menu(a,prompt)
  } finally {
    input?.close()
    if(lab){
      if(!isolatedRun) for(const context of lab.browser.contexts()){
        for(const page of context.pages()) await page.evaluate(async()=>{
          if(window.lab) {
            window.lab.socket.disconnect()
            const {logout}=await import('/src/lib/api/auth.ts')
            await logout()
          }
        }).catch(()=>console.warn('未能确认退出，请核对测试账号会话'))
      }
      await lab.browser.close()
      await lab.vite.close()
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error=>{
  console.error('FAIL',error.name,error.stack?.match(/(?:manual-a2ui|producer)\.mjs:\d+/)?.[0]??'startup')
  process.exitCode=1
})
