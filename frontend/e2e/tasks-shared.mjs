// Real-stack check of shared and unassigned tasks (stage 1 of the task-planning changes):
// API rules first (who sees what), then the real screens in a browser. Needs a database holding
// only the Owner (see README).
import { BASE, Matrix, PW, eventually, launch, seedCompany } from './lib.mjs'

const m = new Matrix()
const { apis, data } = await seedCompany()
const { OWN001: owner, MGRA, MGRB, EMPA1, EMPA2, EMPB1 } = apis
const { users } = data
const titlesOf = async (api, q = '') => ((await api.get(`/tasks?page_size=100${q}`)).body.items ?? []).map((t) => t.title).sort()

let shared
await m.check('Shared', 'MGRA', 'one task for two people is one row each, in a group', async () => {
  const r = await MGRA.post('/tasks/bulk', { tasks: [{ title: 'Shared install', assignee_ids: [users.EMPA1.id, users.EMPA2.id] }, { title: 'Pending order' }, { title: 'Pending booking' }] })
  if (r.status !== 201) return `FAIL ${r.status} ${JSON.stringify(r.body)}`
  shared = r.body.items.filter((t) => t.title === 'Shared install')
  return shared.length === 2 && shared[0].task_group_id === shared[1].task_group_id && !!shared[0].task_group_id
})
await m.check('Shared', 'EMPA2', 'each person sees their own copy only', async () => (await titlesOf(EMPA2)).includes('Shared install') && !(await titlesOf(EMPA2)).includes('Pending order'))
await m.check('Unassigned', 'MGRA', 'sees the unassigned tasks', async () => (await titlesOf(MGRA, '&unassigned=true')).join() === 'Pending booking,Pending order')
await m.check('Unassigned', 'OWN001', 'the Owner sees them', async () => (await titlesOf(owner, '&unassigned=true')).length === 2)
for (const [who, api] of [['MGRB', MGRB], ['EMPA1', EMPA1], ['EMPB1', EMPB1]]) {
  await m.check('Unassigned', who, 'cannot see them', async () => (await titlesOf(api, '&unassigned=true')).length === 0)
}
let pending
await m.check('Unassigned', 'MGRB', 'another branch cannot open or assign one', async () => {
  pending = (await MGRA.get('/tasks?unassigned=true')).body.items[0]
  const g = await MGRB.get(`/tasks/${pending.id}`)
  const a = await MGRB.post(`/tasks/${pending.id}/assign`, { assignee_ids: [users.EMPB1.id] })
  return [403, 404].includes(g.status) && [403, 404].includes(a.status) || `FAIL ${g.status}/${a.status}`
})
await m.check('Unassigned', 'MGRA', 'assign to two people; it leaves the unassigned list', async () => {
  const r = await MGRA.post(`/tasks/${pending.id}/assign`, { assignee_ids: [users.EMPA1.id, users.EMPA2.id] })
  return r.status === 200 && r.body.items.length === 2 && (await titlesOf(MGRA, '&unassigned=true')).length === 1 || `FAIL ${r.status}`
})
await m.check('Shared', 'MGRA', 'apply a status to everyone; an employee cannot', async () => {
  const forbidden = await EMPA1.patch(`/tasks/${shared.find((t) => t.assigned_to === users.EMPA1.id).id}`, { status: 'completed', apply_to_group: true })
  const ok = await MGRA.patch(`/tasks/${shared[0].id}`, { status: 'completed', apply_to_group: true })
  const other = (await MGRA.get(`/tasks/${shared[1].id}`)).body.status
  return forbidden.status === 403 && ok.status === 200 && other === 'completed' || `FAIL ${forbidden.status}/${ok.status}/${other}`
})
await m.check('Shared', 'MGRA', 'a bulk request with one refused person creates nothing', async () => {
  const before = (await titlesOf(MGRA)).length
  const r = await MGRA.post('/tasks/bulk', { tasks: [{ title: 'Ok one', assignee_ids: [users.EMPA1.id] }, { title: 'Bad one', assignee_ids: [users.EMPB1.id] }] })
  return r.status === 403 && (await titlesOf(MGRA)).length === before || `FAIL ${r.status}`
})

const browser = await launch()
const sign = async (code) => {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' }); ctx.setDefaultTimeout(45000)
  const p = await ctx.newPage()
  await p.goto(`${BASE}/login`); await p.locator('input[name="employee_code"]').fill(code); await p.locator('input[name="password"]').fill(PW(code))
  await p.getByRole('button', { name: 'Sign in' }).click(); await p.getByRole('navigation', { name: /Main menu|Tab bar/ }).first().waitFor({ state: 'attached' })
  return p
}
const text = (p) => p.locator('main').innerText()
{
  const p = await sign('MGRA')
  await m.check('Screens', 'MGRA', 'add a list of tasks in one dialog, some for people found by name/ID, one unassigned', async () => {
    await p.goto(`${BASE}/tasks`)
    await p.getByRole('button', { name: 'Add tasks' }).first().click()
    const d = p.getByRole('dialog', { name: 'Add tasks' })
    await d.getByLabel(/^Title/).fill('UI shared task')
    await d.getByText(/nobody yet \(unassigned\)/i).click()
    await d.getByLabel('Search people for People for task 1').fill('EMPA2')
    await d.getByLabel(/Abe Technician/).check()
    await d.getByLabel('Search people for People for task 1').fill('Ann')
    await d.getByLabel(/Ann Engineer/).check()
    await d.getByRole('button', { name: 'Add another task' }).click()
    await d.getByLabel(/^Title/).nth(1).fill('UI pending task')
    await d.getByRole('button', { name: 'Save 2 tasks' }).click()
    return eventually(async () => /2 tasks added \(1 unassigned/.test(await p.locator('body').innerText()))
  })
  await m.check('Screens', 'MGRA', 'the Unassigned tasks screen lists it and assigning moves it', async () => {
    await p.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: 'Unassigned tasks' }).click()
    await p.getByText('UI pending task').waitFor()
    await p.getByRole('button', { name: 'Assign UI pending task' }).click()
    const d = p.getByRole('dialog', { name: 'Assign this task' })
    await d.getByLabel(/Ann Engineer/).check()
    await d.getByRole('button', { name: 'Assign', exact: true }).click()
    return eventually(async () => !(await text(p)).includes('UI pending task'))
  })
  await p.context().close()
}
{
  const p = await sign('MGRB')
  await m.check('Screens', 'MGRB', 'another branch sees nothing unassigned', async () => {
    await p.goto(`${BASE}/unassigned-tasks`)
    return eventually(async () => /Nothing waiting to be assigned/.test(await text(p)))
  })
  await p.context().close()
}
{
  const p = await sign('EMPA1')
  await m.check('Screens', 'EMPA1', 'an employee gets their copy; no unassigned screen', async () => {
    await p.goto(`${BASE}/tasks`)
    const mine = await eventually(async () => (await text(p)).includes('UI shared task'))
    await p.goto(`${BASE}/unassigned-tasks`)
    return mine && (await eventually(async () => /not available/i.test(await text(p))))
  })
  await p.context().close()
}
await browser.close()
await Promise.all(Object.values(apis).map((a) => a.dispose()))
m.print('Shared and unassigned tasks - real stack')
process.exit(m.failed.length ? 1 : 0)
