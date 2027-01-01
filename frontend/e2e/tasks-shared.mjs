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

// ---- stage 2: tasks in projects and service calls, assign once
let projectId, callId
await m.check('Linked', 'MGRA', 'a project task makes the person a member without a second step', async () => {
  projectId = (await MGRA.post('/projects', { name: 'Linked project' })).body.id
  const r = await MGRA.post('/tasks/bulk', { tasks: [{ title: 'Project job', project_id: projectId, assignee_ids: [users.EMPA1.id, users.EMPA2.id] }] })
  const members = (await MGRA.get(`/projects/${projectId}/members`)).body.map((x) => x.user_id).sort()
  const open = await EMPA2.get(`/projects/${projectId}`)
  return r.status === 201 && members.join() === [users.EMPA1.id, users.EMPA2.id].sort().join() && open.status === 200 || `FAIL ${r.status}/${members.length}/${open.status}`
})
await m.check('Linked', 'MGRA', 'a service call task assigns the person to the call', async () => {
  const cust = (await MGRA.post('/customers', { customer_code: 'LK-1', name: 'Linked Co' })).body
  const mach = (await MGRA.post('/machines', { customer_id: cust.id, machine_code: 'LK-M1' })).body
  callId = (await MGRA.post('/service-calls', { service_call_code: 'LK-SC1', customer_id: cust.id, machine_id: mach.id, contacted_at: new Date().toISOString(), contact_method: 'phone', issue_reported: 'Noise', service_type: 'field_visit' })).body.id
  const r = await MGRA.post('/tasks/bulk', { tasks: [{ title: 'Call job', service_call_id: callId, assignee_ids: [users.EMPA1.id] }] })
  const assigned = (await MGRA.get(`/service-calls/${callId}/assignments`)).body.filter((a) => a.is_active).map((a) => a.employee_id)
  return r.status === 201 && assigned.join() === users.EMPA1.id && (await EMPA1.get(`/service-calls/${callId}`)).status === 200 || `FAIL ${r.status}/${assigned}`
})
await m.check('Linked', 'MGRB', 'another branch cannot put a task on the call', async () => [403, 404, 422].includes((await MGRB.post('/tasks/bulk', { tasks: [{ title: 'Sneaky', service_call_id: callId }] })).status))
await m.check('Linked', 'MGRA', 'a task cannot belong to a project and a call', async () => (await MGRA.post('/tasks/bulk', { tasks: [{ title: 'Both', project_id: projectId, service_call_id: callId }] })).status === 422)

// ---- stage 3: service report -> EOD, timelines
await m.check('Timeline', 'EMPA1', 'a service report also writes the EOD entry, once', async () => {
  const r = await EMPA1.post(`/service-calls/${callId}/report`, { work_performed: 'Replaced bearings', result: 'Vibration gone', pending_work: 'Re-check' })
  const eods = (await EMPA1.get('/eod')).body.items.filter((e) => e.service_call_id === callId)
  return r.status === 201 && eods.length === 1 && eods[0].service_report_id === r.body.id && /Replaced bearings/.test(eods[0].work_completed) || `FAIL ${r.status}/${eods.length}`
})
await m.check('Timeline', 'MGRA', 'the service call timeline lists the report, EOD entry and task', async () => {
  const t = (await MGRA.get(`/service-calls/${callId}/timeline`)).body
  const kinds = new Set(t.events.map((e) => e.kind))
  return ['created', 'assigned', 'service_report', 'eod', 'task_created'].every((k) => kinds.has(k)) || `FAIL ${[...kinds]}`
})
await m.check('Timeline', 'MGRA', 'the project timeline lists its tasks', async () => {
  const t = (await MGRA.get(`/projects/${projectId}/timeline`)).body
  return t.events.some((e) => e.kind === 'task_created' && e.task_title === 'Project job') && t.hidden_tasks === 0 || `FAIL ${JSON.stringify(t).slice(0, 200)}`
})
await m.check('Timeline', 'MGRB', 'another branch cannot read either timeline', async () => {
  const a = await MGRB.get(`/projects/${projectId}/timeline`)
  const b = await MGRB.get(`/service-calls/${callId}/timeline`)
  return [403, 404].includes(a.status) && [403, 404].includes(b.status) || `FAIL ${a.status}/${b.status}`
})
await m.check('Timeline', 'OWN001', 'hidden counts show for a manager and not for the Owner', async () => {
  await owner.post('/tasks/bulk', { tasks: [{ title: 'Branch B job', project_id: projectId, assignee_ids: [users.EMPB1.id] }] })
  const mine = (await MGRA.get(`/projects/${projectId}/timeline`)).body
  const all = (await owner.get(`/projects/${projectId}/timeline`)).body
  return mine.hidden_tasks === 1 && !JSON.stringify(mine).includes('Branch B job') && all.hidden_tasks === 0 || `FAIL ${mine.hidden_tasks}/${all.hidden_tasks}`
})

// ---- stage 4: profile sections with Overdue first
await m.check('Profile', 'MGRA', 'an overdue task is listed once, under Overdue', async () => {
  const r = await MGRA.post('/tasks/bulk', { tasks: [{ title: 'Late one', assignee_ids: [users.EMPA1.id], task_date: '2026-01-05', due_date: '2026-01-10' }] })
  return r.status === 201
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
  const p = await sign('OWN001')
  await m.check('Screens', 'OWN001', 'the Owner can search the long people list by name and by ID', async () => {
    await p.goto(`${BASE}/tasks`)
    const search = p.getByLabel('Search Assigned to')
    await search.waitFor()
    const select = p.getByLabel('Assigned to', { exact: true })
    await search.fill('abe')
    const byName = await select.locator('option').allInnerTexts()
    await search.fill('EMPB1')
    const byId = await select.locator('option').allInnerTexts()
    return byName.some((t) => /Abe Technician/.test(t)) && !byName.some((t) => /Ben Engineer/.test(t)) && byId.some((t) => /Ben Engineer/.test(t)) && !byId.some((t) => /Abe/.test(t)) || `FAIL ${byName}|${byId}`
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
{
  const p = await sign('MGRA')
  await m.check('Screens', 'MGRA', 'the project page shows its tasks by status and adds several at once', async () => {
    await p.goto(`${BASE}/projects/${projectId}`)
    await p.getByRole('region', { name: 'In progress tasks' }).waitFor().catch(() => {})
    await p.getByRole('region', { name: 'Not started tasks' }).getByRole('link', { name: 'Project job' }).first().waitFor()
    await p.getByRole('button', { name: 'Add tasks' }).click()
    const d = p.getByRole('dialog', { name: /Add tasks to Linked project/ })
    await d.getByLabel(/^Title/).fill('UI project task A')
    await d.getByRole('button', { name: 'Add another task' }).click()
    await d.getByLabel(/^Title/).nth(1).fill('UI project task B')
    await d.getByRole('button', { name: 'Save 2 tasks' }).click()
    return eventually(async () => (await text(p)).includes('UI project task A') && (await text(p)).includes('UI project task B'))
  })
  await m.check('Screens', 'MGRA', 'the project and service call pages show a timeline', async () => {
    await p.goto(`${BASE}/projects/${projectId}`)
    await p.getByRole('heading', { name: 'Timeline' }).waitFor()
    const ok1 = await eventually(async () => /added task/.test(await text(p)) && /Some entries are not shown: 1 task/.test(await text(p)))
    await p.goto(`${BASE}/service/${callId}`)
    await p.getByRole('heading', { name: 'Timeline' }).waitFor()
    const ok2 = await eventually(async () => /submitted a service report: Replaced bearings/.test(await text(p)))
    return ok1 && ok2 || `FAIL ${ok1}/${ok2}`
  })
  await m.check('Screens', 'MGRA', "a person's page lists tasks in sections, Overdue first", async () => {
    await p.goto(`${BASE}/users/${users.EMPA1.id}`)
    await p.getByRole('region', { name: 'Overdue tasks' }).getByRole('link', { name: 'Late one' }).waitFor()
    const labels = await p.getByRole('region', { name: /tasks$/ }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
    const inProgress = await p.getByRole('region', { name: 'In progress tasks' }).getByRole('link', { name: 'Late one' }).count()
    return labels[0] === 'Overdue tasks' && labels.length === 6 && inProgress === 0 || `FAIL ${labels}`
  })
  await m.check('Screens', 'MGRA', 'the service call page shows its tasks', async () => {
    await p.goto(`${BASE}/service/${callId}`)
    await p.getByRole('region', { name: 'Not started tasks' }).getByRole('link', { name: 'Call job' }).waitFor()
    return true
  })
  await p.context().close()
}
await browser.close()
await Promise.all(Object.values(apis).map((a) => a.dispose()))
m.print('Shared and unassigned tasks - real stack')
process.exit(m.failed.length ? 1 : 0)
