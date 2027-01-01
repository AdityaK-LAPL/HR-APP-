import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { BASE, employee, manager, mockSession } from '@/test/api'
import { call, list, person, spy, task } from '@/test/fixtures'
import { renderApp } from '@/test/render'
import { server } from '@/test/server'

const team = [person(), person({ id: 'e-2', name: 'Eli Engineer', employee_code: 'EMP002' })]
const project = {
  id: 'p-1', name: 'Plant upgrade', description: null, owning_manager_id: manager.id, status: 'in_progress',
  start_date: null, expected_end_date: null, actual_end_date: null, is_active: true,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
}
const customer = { id: 'cust-1', customer_code: 'CU-7', name: 'Acme Forgings', address: null, notes: null, is_active: true, created_at: '', updated_at: '' }

function setup(extra: Parameters<typeof server.use> = []) {
  mockSession(manager)
  server.use(
    ...extra,
    http.get(`${BASE}/users/${manager.id}/subordinates`, () => HttpResponse.json(team)),
    http.get(`${BASE}/users`, () => HttpResponse.json(list([...team, person({ id: manager.id, name: manager.name, role: 'manager' })]))),
    http.get(`${BASE}/projects`, () => HttpResponse.json(list([project]))),
    http.get(`${BASE}/projects/p-1`, () => HttpResponse.json(project)),
    http.get(`${BASE}/projects/p-1/members`, () => HttpResponse.json([])),
    http.get(`${BASE}/service-calls`, () => HttpResponse.json(list([call()]))),
    http.get(`${BASE}/service-calls/c-1`, () => HttpResponse.json(call())),
    http.get(`${BASE}/service-calls/c-1/assignments`, () => HttpResponse.json([])),
    http.get(`${BASE}/service-calls/c-1/visits`, () => HttpResponse.json([])),
    http.get(`${BASE}/service-calls/c-1/reports`, () => HttpResponse.json([])),
    http.get(`${BASE}/customers/cust-1`, () => HttpResponse.json(customer)),
    http.get(`${BASE}/customers/cust-1/contacts`, () => HttpResponse.json([])),
    http.get(`${BASE}/machines/mach-1`, () => HttpResponse.json({ id: 'mach-1', machine_code: 'MC-88', customer_id: 'cust-1', model_name: null, serial_number: null, installation_date: null, purchase_info: null, warranty_info: null, location: null, status: 'active', is_active: true, created_at: '', updated_at: '' })),
  )
}

describe('Tasks on a project', () => {
  const rows = [
    task({ id: 't-1', title: 'Pour foundation', project_id: 'p-1', status: 'completed', assigned_to: employee.id }),
    task({ id: 't-2', title: 'Wire panel', project_id: 'p-1', status: 'in_progress', task_group_id: 'g-1', assigned_to: employee.id }),
    task({ id: 't-3', title: 'Wire panel', project_id: 'p-1', status: 'in_progress', task_group_id: 'g-1', assigned_to: 'e-2' }),
    task({ id: 't-4', title: 'Paint walls', project_id: 'p-1', status: 'blocked', assigned_to: employee.id, due_date: '2026-03-01' }),
  ]

  it('shows the project\'s tasks in a section per status, people given a task together on one card', async () => {
    setup([http.get(`${BASE}/tasks`, ({ request }) => HttpResponse.json(new URL(request.url).searchParams.get('project_id') === 'p-1' ? list(rows) : list([])))])
    renderApp('/projects/p-1')
    for (const name of ['Not started tasks', 'In progress tasks', 'Blocked tasks', 'Completed tasks', 'Cancelled tasks']) {
      expect(await screen.findByRole('region', { name })).toBeInTheDocument()
    }
    const progress = within(screen.getByRole('region', { name: 'In progress tasks' }))
    expect(progress.getAllByRole('link', { name: 'Wire panel' })).toHaveLength(1) // two people, one card
    expect(progress.getByText(/Erin Employee, .*|…, …/)).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Completed tasks' })).getByRole('link', { name: 'Pour foundation' })).toBeInTheDocument()
    const blocked = within(screen.getByRole('region', { name: 'Blocked tasks' }))
    expect(blocked.getByText('Overdue')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Not started tasks' })).getByText('None.')).toBeInTheDocument()
  })

  it('adds several tasks at once from the project, each with its own people', async () => {
    const seen = spy()
    setup([
      http.get(`${BASE}/tasks`, () => HttpResponse.json(list([]))),
      http.post(`${BASE}/tasks/bulk`, async ({ request }) => { await seen.record(request); return HttpResponse.json({ items: [] }, { status: 201 }) }),
    ])
    renderApp('/projects/p-1')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Add tasks' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add tasks to Plant upgrade' }))
    expect(dialog.queryByLabelText('Belongs to')).not.toBeInTheDocument() // fixed to this project

    await user.type(dialog.getByLabelText(/^title/i), 'Task one')
    await user.click(dialog.getByText(/nobody yet \(unassigned\)/i))
    await user.click(within(await dialog.findByRole('group', { name: 'People for task 1' })).getByLabelText(/Erin Employee/))
    await user.click(dialog.getByRole('button', { name: 'Add another task' }))
    await user.type(dialog.getAllByLabelText(/^title/i)[1] as HTMLElement, 'Task two')
    await user.click(dialog.getByText(/nobody yet \(unassigned\)/i))
    await user.click(within(dialog.getByRole('group', { name: 'People for task 2' })).getByLabelText(/Eli Engineer/))
    await user.click(dialog.getByRole('button', { name: 'Save 2 tasks' }))
    await waitFor(() => expect(seen.seen).toHaveLength(1))
    expect(seen.seen[0]?.body).toMatchObject({
      tasks: [
        { title: 'Task one', project_id: 'p-1', service_call_id: null, assignee_ids: [employee.id] },
        { title: 'Task two', project_id: 'p-1', service_call_id: null, assignee_ids: ['e-2'] },
      ],
    })
  })
})

describe('Tasks on a service call', () => {
  it('shows the call\'s tasks by status and adds tasks linked to the call', async () => {
    const seen = spy()
    setup([
      http.get(`${BASE}/tasks`, ({ request }) =>
        HttpResponse.json(new URL(request.url).searchParams.get('service_call_id') === 'c-1' ? list([task({ id: 't-9', title: 'Order bearings', service_call_id: 'c-1', status: 'not_started' })]) : list([])),
      ),
      http.post(`${BASE}/tasks/bulk`, async ({ request }) => { await seen.record(request); return HttpResponse.json({ items: [] }, { status: 201 }) }),
    ])
    renderApp('/service/c-1')
    expect(await within(await screen.findByRole('region', { name: 'Not started tasks' })).findByRole('link', { name: 'Order bearings' })).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getAllByRole('button', { name: 'Add tasks' })[0] as HTMLElement)
    const dialog = within(await screen.findByRole('dialog', { name: 'Add tasks to call SC-1042' }))
    await user.type(dialog.getByLabelText(/^title/i), 'Collect spare part')
    await user.click(dialog.getByRole('button', { name: 'Save task' }))
    await waitFor(() => expect(seen.seen).toHaveLength(1))
    expect(seen.seen[0]?.body).toMatchObject({ tasks: [{ title: 'Collect spare part', service_call_id: 'c-1', project_id: null }] })
  })
})

describe('Several different tasks for one person in one go', () => {
  it('lets each task belong to a project, a service call or nothing', async () => {
    const seen = spy()
    setup([
      http.get(`${BASE}/tasks`, () => HttpResponse.json(list([]))),
      http.post(`${BASE}/tasks/bulk`, async ({ request }) => { await seen.record(request); return HttpResponse.json({ items: [] }, { status: 201 }) }),
    ])
    renderApp('/tasks')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Add tasks' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add tasks' }))
    await user.type(dialog.getByLabelText(/^title/i), 'On the project')
    await user.selectOptions(dialog.getByLabelText('Belongs to'), 'p:p-1')
    await user.click(dialog.getByRole('button', { name: 'Add another task' }))
    await user.type(dialog.getAllByLabelText(/^title/i)[1] as HTMLElement, 'For the call')
    await user.selectOptions(dialog.getAllByLabelText('Belongs to')[1] as HTMLElement, 's:c-1')
    await user.click(dialog.getByRole('button', { name: 'Add another task' }))
    await user.type(dialog.getAllByLabelText(/^title/i)[2] as HTMLElement, 'Something else')
    await user.click(dialog.getByRole('button', { name: 'Save 3 tasks' }))
    await waitFor(() => expect(seen.seen).toHaveLength(1))
    expect(seen.seen[0]?.body).toMatchObject({
      tasks: [
        { title: 'On the project', project_id: 'p-1', service_call_id: null },
        { title: 'For the call', project_id: null, service_call_id: 'c-1' },
        { title: 'Something else', project_id: null, service_call_id: null },
      ],
    })
  })
})
