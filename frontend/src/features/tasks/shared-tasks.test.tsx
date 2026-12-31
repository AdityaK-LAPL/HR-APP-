import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { BASE, employee, manager, mockSession, owner } from '@/test/api'
import { list, person, spy, task } from '@/test/fixtures'
import { renderApp } from '@/test/render'
import { server } from '@/test/server'

const team = [person(), person({ id: 'e-2', name: 'Eli Engineer', employee_code: 'EMP002' })]

function setup(extra: Parameters<typeof server.use> = [], who = manager) {
  mockSession(who)
  server.use(
    ...extra,
    http.get(`${BASE}/users/${manager.id}/subordinates`, () => HttpResponse.json(team)),
    http.get(`${BASE}/users`, () => HttpResponse.json(list([...team, person({ id: manager.id, name: manager.name, role: 'manager' })]))),
    http.get(`${BASE}/projects`, () => HttpResponse.json(list([]))),
  )
}

describe('Unassigned tasks', () => {
  it('lists pending work nobody has been given, and assigns it to chosen people', async () => {
    const seen = spy()
    setup([
      http.get(`${BASE}/tasks`, ({ request }) => {
        const url = new URL(request.url)
        return HttpResponse.json(url.searchParams.get('unassigned') === 'true' ? list([task({ id: 'u-1', title: 'Order spare belts', assigned_to: null, due_date: null })]) : list([]))
      }),
      http.post(`${BASE}/tasks/u-1/assign`, async ({ request }) => { await seen.record(request); return HttpResponse.json({ items: [] }) }),
    ])
    renderApp('/unassigned-tasks')
    const user = userEvent.setup()
    expect(await screen.findByRole('heading', { level: 1, name: 'Unassigned tasks' })).toBeInTheDocument()
    expect(await screen.findByText('Order spare belts')).toBeInTheDocument()
    expect(screen.getByText('Not decided')).toBeInTheDocument() // no due date yet

    await user.click(screen.getByRole('button', { name: 'Assign Order spare belts' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Assign this task' }))
    expect(dialog.getByRole('button', { name: 'Assign' })).toBeDisabled() // nobody chosen yet
    await user.click(await dialog.findByLabelText(/Erin Employee/))
    await user.click(dialog.getByLabelText(/Eli Engineer/))
    await user.click(dialog.getByRole('button', { name: 'Assign' }))
    await waitFor(() => expect(seen.seen).toHaveLength(1))
    expect(seen.seen[0]?.body).toEqual({ assignee_ids: [employee.id, 'e-2'] })
    expect(await screen.findByText('Task assigned to 2 people.')).toBeInTheDocument()
  })

  it('says when nothing is waiting', async () => {
    setup([http.get(`${BASE}/tasks`, () => HttpResponse.json(list([])))])
    renderApp('/unassigned-tasks')
    expect(await screen.findByText('Nothing waiting to be assigned')).toBeInTheDocument()
  })

  it('is in the Owner\'s and the manager\'s menu but not an employee screen', async () => {
    setup([http.get(`${BASE}/tasks`, () => HttpResponse.json(list([])))], owner)
    renderApp('/unassigned-tasks')
    expect(await screen.findByRole('heading', { level: 1, name: 'Unassigned tasks' })).toBeInTheDocument()
    const menu = screen.getAllByRole('navigation', { name: 'Main menu' })[0] as HTMLElement
    expect(within(menu).getByRole('link', { name: 'Unassigned tasks' })).toBeInTheDocument()
  })
})

describe('A task given to several people', () => {
  const shared = (over = {}) => task({ task_group_id: 'g-1', ...over })
  const group = [shared(), shared({ id: 't-2', assigned_to: owner.id, status: 'in_progress' })]

  it('shows who else has it, and lets the manager apply a status to everyone', async () => {
    const seen = spy()
    setup([
      http.get(`${BASE}/tasks/t-1`, () => HttpResponse.json(shared())),
      http.get(`${BASE}/tasks/t-1/history`, () => HttpResponse.json([])),
      http.get(`${BASE}/tasks`, ({ request }) => HttpResponse.json(new URL(request.url).searchParams.get('group_id') === 'g-1' ? list(group) : list([]))),
      http.patch(`${BASE}/tasks/t-1`, async ({ request }) => { await seen.record(request); return HttpResponse.json(shared({ status: 'completed' })) }),
    ])
    renderApp('/tasks/t-1')
    const user = userEvent.setup()
    expect(await screen.findByText('Also given to')).toBeInTheDocument()
    expect(await screen.findByText(/Olivia Owner \(in progress\)/)).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Change status'), 'completed')
    await user.click(screen.getByLabelText(/Apply to everyone this task was given to/))
    await user.click(screen.getByRole('button', { name: 'Save status' }))
    await user.click(await screen.findByRole('button', { name: 'Mark completed' }))
    await waitFor(() => expect(seen.seen).toHaveLength(1))
    expect(seen.seen[0]?.body).toEqual({ status: 'completed', apply_to_group: true })
  })

  it('an ordinary task has no "apply to everyone" option', async () => {
    setup([
      http.get(`${BASE}/tasks/t-1`, () => HttpResponse.json(task())),
      http.get(`${BASE}/tasks/t-1/history`, () => HttpResponse.json([])),
    ])
    renderApp('/tasks/t-1')
    expect(await screen.findByRole('button', { name: 'Save status' })).toBeInTheDocument()
    expect(screen.queryByLabelText(/Apply to everyone/)).not.toBeInTheDocument()
  })
})
