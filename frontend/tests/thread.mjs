import assert from 'node:assert/strict'
import { form } from './catalog.mjs'

export async function thread(page) {
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  async function measure(){
    await cdp.send('HeapProfiler.collectGarbage')
    const {metrics}=await cdp.send('Performance.getMetrics')
    const get=name=>metrics.find(m=>m.name===name).value
    return [Math.round(get('JSHeapUsedSize')/1024),get('Nodes'),Math.round(get('TaskDuration')*1000)]
  }
  const start=await measure()
  await page.evaluate(async form=>{
    const { Thread }=await import('/src/features/messaging/Thread.tsx')
    const { toMessageViews }=await import('/src/features/messaging/messageView.ts')
    const { totalUnread }=await import('/src/features/messaging/unread.ts')
    if(totalUnread({first:1,second:3},{second:true})!==1) throw Error('mute')
    const { createElement, StrictMode }=await import('/tests/render.mjs')
    await import('/src/index.css')
    document.querySelector('#root').style.cssText='display:flex;flex-direction:column;height:100dvh'
    const records=Array.from({length:70},(_,i)=>({
      id:String(i),client_message_id:String(i),sender_id:'peer',conversation_id:'first',
      created_at:new Date().toISOString(),type:'text',content:'row '+i,sequence:i+1,
    }))
    Object.assign(records[0],{type:'rich_text',content:'**target**'})
    Object.assign(records[69],{type:'a2ui',content:'card',ui:form})
    window.renderThread=(first,revision=0)=>{
      const list=first?records:[]
      records[69].revision=revision
      const chat={id:first?'first':'second',members:[],avatarId:'peer',type:'direct',displayName:'Test'}
      const messages=toMessageViews(chat.id,'user',list,{},{})
      window.lab.root.render(createElement(StrictMode,null,createElement(Thread,{
        key:chat.id,chat,messages,draft:{text:''},connected:true,
      })))
    }
    window.renderThread(true)
  },form)
  const stream=page.locator('.overflow-y-auto').first()
  await page.locator('.mail-plot svg').nth(1).waitFor()
  assert(await stream.evaluate(e=>e.scrollHeight>e.clientHeight))
  await stream.evaluate(e=>e.scrollTop=0)
  await page.locator('.mail-plot').first().waitFor({state:'detached'})
  await page.getByText('target',{exact:true}).waitFor()
  await page.evaluate(()=>window.renderThread(true,1))
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  assert(await stream.evaluate(e=>e.scrollTop<48))
  await page.getByTitle('搜索聊天记录').click()
  await page.getByPlaceholder('搜索聊天记录').fill('card')
  await page.getByText('1/1',{exact:true}).waitFor()
  await page.locator('.mail-plot svg').nth(1).waitFor()
  const shown=await measure()
  for(let i=0;i<3;i++){
    await page.evaluate(()=>window.renderThread(false))
    await page.getByText('暂无消息').waitFor()
    assert.equal(await page.locator('.mail-plot').count(),0)
    await page.evaluate(()=>window.renderThread(true))
    await page.locator('.mail-plot svg').nth(1).waitFor()
  }
  await page.evaluate(()=>window.lab.root.unmount())
  const end=await measure()
  console.log('PASS Thread scroll, search, switch, unmount, muted unread. Heap KiB / nodes / task ms',
    [start,shown,end].map(v=>v.join('/')).join(' '))
  await cdp.detach()
  const { sample }=await import('./manual-a2ui.mjs')
  for (const width of [1024,390]) await scrollHistory(page,width,sample)
}

export async function scrollHistory(page,width,sample,receive) {
  await page.setViewportSize({width,height:950})
  await page.evaluate(async()=>{
    const { Thread }=await import('/src/features/messaging/Thread.tsx')
    const { AppShell }=await import('/src/app/AppShell.tsx')
    const { normalize,patch }=await import('/src/lib/a2ui/runtime.ts')
    const { createElement:h,createRoot }=await import('/tests/render.mjs')
    await import('/src/index.css')
    const root=createRoot(document.querySelector('#root'))
    const chat={id:'home',members:[{user_id:'demo',display_name:'家庭助手'}],avatarId:'demo',type:'group',displayName:'家庭空间'}
    const messages=[]
    function render(){
      root.render(h(AppShell,{theme:'blue',sidebarWidth:308,mobileOpen:true},
        h(Thread,{messages:[...messages],chat,draft:{text:''},connected:true})))
    }
    window.historyTest={
      add({key,ui,record}){
        messages.push({key,senderId:'demo',content:record?.content ?? 'row '+key,createdAt:'2026-12-17T18:32:00Z',
          record:record ?? (ui?{id:key,type:'a2ui',ui:normalize(ui)}:undefined)})
        render()
      },
      update(record){
        const row=messages.find(m=>m.key==='08')
        row.record=record ?? {...row.record,revision:1,ui:patch(row.record.ui,{version:'1.0',messages:[
          {version:'1.0',updateDataModel:{surfaceId:'form',path:'/progress',value:'公共状态更新'}},
        ]},false)}
        render()
      },
      close(){root.unmount()},
    }
  })
  const stream=page.locator('main .overflow-y-auto').first()
  const gap=()=>stream.evaluate(e=>e.scrollHeight-e.scrollTop-e.clientHeight)
  const top=()=>stream.evaluate(e=>e.scrollTop)
  const settle=()=>page.evaluate(()=>new Promise(resolve=>{
    let frames=5
    function frame(){if(--frames) requestAnimationFrame(frame); else resolve()}
    requestAnimationFrame(frame)
  }))
  async function wheel(delta){
    await stream.hover()
    await page.mouse.wheel(0,delta)
    await settle()
  }
  async function add(key,ui){
    const record=await receive?.(key,ui)
    await page.evaluate(args=>window.historyTest.add(args),{key,ui,record})
    await page.locator('[data-message-key="'+key+'"]').waitFor()
    await settle()
  }
  for(const key of ['41','43','44','42','08']) await add(key,sample(key))
  await page.getByRole('tab',{name:'概览'}).waitFor()
  await settle()
  assert(Math.abs(await gap())<=1,'async append did not follow')
  await tabScroll(page,stream,wheel,gap,Boolean(receive))
  await page.setViewportSize({width,height:950})
  await wheel(4000)
  // Put the preceding form just outside the clip edge, independent of font metrics.
  const distance=await stream.evaluate(e=>e.getBoundingClientRect().top-
    e.querySelector('[data-message-key="44"] .a2ui-container').getBoundingClientRect().bottom)
  await page.setViewportSize({width,height:Math.round(950+distance-5)})
  await wheel(4000)
  assert(Math.abs(await gap())<=1)
  for(let i=1;i<=6;i++){
    await wheel(-10)
    assert(await gap()>=i*10-2,'small wheel movement was pulled back at '+width)
  }
  await wheel(4000)
  await page.getByRole('tab',{name:'数据'}).click()
  await page.locator('[data-message-key="08"] .mail-plot svg').nth(1).waitFor()
  await wheel(4000)
  await wheel(-12)
  assert(await gap()>=11,'cannot leave bottom after switching tabs')
  const reading=await top()
  await add('new')
  assert(Math.abs(await top()-reading)<=1,'append interrupted history')
  await wheel(-320)
  const beforeUpdate=await top()
  const updated=await receive?.('delta')
  await page.evaluate(record=>window.historyTest.update(record),updated)
  await page.getByText(/^公共状态更新/).waitFor()
  await settle()
  assert(Math.abs(await top()-beforeUpdate)<=1,'update interrupted history')
  await wheel(4000)
  await add('bottom')
  assert(Math.abs(await gap())<=1,'bottom follow lost')
  const plot=page.locator('[data-message-key="43"] .mail-plot svg')
  for(let i=0;i<2;i++){
    await wheel(-4000)
    await plot.waitFor()
    await wheel(4000)
    await plot.waitFor({state:'detached'})
    assert(Math.abs(await gap())<=1)
  }
  await page.evaluate(()=>window.historyTest.close())
  console.log('PASS wheel, tabs, append, delta, follow and chart remount',width)
}

async function tabScroll(page,stream,wheel,gap,authenticated) {
  const card=page.locator('[data-message-key="08"]')
  const form=page.locator('[data-message-key="44"] .a2ui-container')
  const width=page.viewportSize().width
  const panel=card.getByRole('tabpanel')
  async function finish(){
    await panel.evaluate(async el=>{
      await new Promise(resolve=>requestAnimationFrame(resolve))
      await Promise.all(el.getAnimations().map(a=>a.finished))
    })
  }
  const select=name=>card.getByRole('tab',{name}).click()
  const original=await panel.evaluate(el=>el.offsetHeight)
  await select('填写')
  await wheel(-24)
  await finish()
  assert(await gap()>10)
  await select('数据')
  await select('填写')
  await select('概览')
  await finish()
  assert.equal(await panel.evaluate(el=>el.offsetHeight),original)
  await page.emulateMedia({reducedMotion:'reduce'})
  await select('填写')
  assert.equal(await panel.evaluate(el=>el.getAnimations().length),0)
  await select('概览')
  await page.emulateMedia({reducedMotion:'no-preference'})
  await wheel(4000)
  await page.evaluate(async()=>{
    const { MessageProcessor }=await import('/tests/render.mjs')
    const dispose=MessageProcessor.prototype.dispose
    window.historyTest.disposals=0
    MessageProcessor.prototype.dispose=function(){
      const gallery=this.getSurfaces().get('form')?.componentsModel.has('overview')
      dispose.call(this)
      if(gallery) window.historyTest.disposals++
    }
    window.historyTest.restoreDispose=()=>{MessageProcessor.prototype.dispose=dispose}
  })
  for(const name of ['概览','填写','数据']){
    await card.getByRole('tab',{name}).click()
    if(name==='数据') await card.locator('.mail-plot svg').nth(1).waitFor()
    await finish()
    await wheel(4000)
    const distance=await stream.evaluate(e=>e.getBoundingClientRect().top-
      e.querySelector('[data-message-key="44"] .a2ui-container').getBoundingClientRect().bottom)
    const edge=Math.round(page.viewportSize().height+distance)
    for(const offset of [5,12,19]){
      await page.setViewportSize({width,height:edge-offset})
      await wheel(4000)
      const height=await form.evaluate(e=>e.getBoundingClientRect().height)
      for(let i=1;i<=6;i++){
        await wheel(-10)
        assert(Math.abs(await gap()-i*10)<=2,'wheel drift '+name+' '+offset)
      }
      assert(Math.abs(await form.evaluate(e=>e.getBoundingClientRect().height)-height)<1)
    }
    if(name==='填写' && authenticated){
      await card.getByRole('textbox',{name:'备注'}).fill('draft')
      await page.waitForFunction(async()=>{
        const record=await window.lab.db.surfaceDrafts.toArray()
        return record.some(d=>Object.values(d.values).some(v=>v.value==='draft'))
      })
    }
    const disposals=await page.evaluate(()=>window.historyTest.disposals)
    await wheel(-4000)
    await card.locator('a2ui-tabs').waitFor({state:'detached'})
    assert(await page.evaluate(()=>window.historyTest.disposals)>disposals,'gallery runtime still active')
    await wheel(4000)
    await card.locator('a2ui-tabs').waitFor()
    assert.equal((await card.getByRole('tab',{selected:true}).textContent()).trim(),name)
    if(name==='填写' && authenticated) assert.equal(await card.getByRole('textbox',{name:'备注'}).inputValue(),'draft')
    console.log('PASS tab',name,width,edge)
  }
  await page.evaluate(()=>window.historyTest.restoreDispose())
  await card.getByRole('tab',{name:'概览'}).click()
  await finish()
}
