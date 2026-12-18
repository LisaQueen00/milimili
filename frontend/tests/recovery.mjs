import assert from 'node:assert/strict'

export async function recovery(page, id) {
  const checks = await page.evaluate(async id => {
    const { db, persist, user, events } = window.lab
    const { clearConversationHistory } = await import('/src/lib/storage/history.ts')
    const original = events.find(e => e.id === id)
    const delta = events.find(e => e.target_message_id === id && e.operation === 'message.update')
    const feedback = events.find(e => e.source_action_id)
    const fresh = () => crypto.randomUUID()
    const root = { ...original, id: fresh() }
    const next = { ...delta, id: fresh(), target_message_id: root.id }
    const later = { ...next, id: fresh(), revision: 2, ui: { version:'1.0', messages: [
      { version:'1.0', updateComponents: { surfaceId:'form', components:[
        { id:'item', component:'Column', children:['new'] },
        { id:'new', component:'Text', text:'new' },
      ] } },
    ] } }
    const updates = await import('/src/lib/storage/updates.ts')
    const receive = event => persist(db,user.id,event,false,updates)
    const read = () => db.messages.get(root.id)
    const results = []
    results.push(!(await receive(later)).notify && !(await read()))
    await receive(root)
    results.push((await read()).waiting)
    const unread = JSON.stringify(await db.preferences.get('unread'))
    await receive(next)
    const updated = await read()
    results.push(updated.revision === 2 && !updated.waiting &&
      updated.ui.messages.some(m=>m.updateComponents?.components.some(c=>c.id==='new')))
    await receive(next)
    results.push((await read()).revision === 2 && JSON.stringify(await db.preferences.get('unread'))===unread)
    const privateResult={...feedback,target_message_id:root.id,id:fresh(),revision:2}
    await receive(privateResult)
    await receive(privateResult)
    await receive({...privateResult,id:fresh(),revision:1})
    results.push((await read()).responses[feedback.source_action_id].revision===2)
    await receive({...later,revision:4,id:fresh()})
    await receive({...next,mode:'snapshot',ui:original.ui,revision:5,id:fresh()})
    results.push((await read()).revision===5 && !(await read()).waiting && !await db.pendingUpdates.count())
    const broken = {...next,id:fresh(),revision:6,ui:{version:'1.0',messages:[
      ...next.ui.messages,{version:'1.0',updateComponents:{surfaceId:'form',
        components:[{id:'root',component:'Unknown'}]}},
    ]}}
    const before = JSON.stringify((await read()).ui)
    const rejection = await receive(broken)
    const retained = await read()
    results.push(rejection.outcome==='rejected_invalid_content' && retained.waiting &&
      retained.revision===5 && JSON.stringify(retained.ui)===before &&
      (await receive(broken)).outcome===rejection.outcome)
    const failed = {...next,id:fresh(),revision:6}
    try {
      await db.transaction('rw',db.tables,async()=>{
        await receive(failed)
        throw Error('rollback')
      })
    } catch {
      results.push(!(await db.processed.get(failed.id)) && (await read()).revision===5)
    }
    await clearConversationHistory(db,root.conversation_id)
    results.push((await receive(failed)).outcome==='discarded_by_history_policy' &&
      !await db.messages.count() && !await db.pendingUpdates.count() && !await db.surfaceDrafts.count())
    return results
  },id)
  if (!checks.every(Boolean)) console.error('FAIL recovery checks',checks.map(Number).join(''))
  assert.deepEqual(checks,Array(9).fill(true))
  console.log('PASS reordered updates, early update, gap repair, private replay, rollback and history policy')
}
