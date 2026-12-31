import { screen, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { BASE, employee, manager, mockSession } from '@/test/api'
import { call, list, person } from '@/test/fixtures'
import { renderApp } from '@/test/render'
import { server } from '@/test/server'
import { groupByDay } from './queries'

const project = {
  id: 'p-1', name: 'Plant upgrade', description: null, owning_manager_id: manager.id, status: 'in_progress',
  start_date: null, expected_end_date: null, actual_end_date: null, is_active: true,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
}
const ev = (over = {}) => ({ at: '2026-03-05T05:00:00Z', kind: 'task_created', user_id: manager.id, text: 'Task added', task_id: 't-1', task_title: 'Wire panel', entity_id: null, field: null, old_value: null, new_value: null, people: [employee.id], ...over })

function setup(timeline: object, who = manager) {
  mockSession(who)
  server.use(
    http.get(`${BASE}/projects/p-1`, () => HttpResponse.json(project)),
    http.get(`${BASE}/projects/p-1/members`, () => HttpResponse.json([])),
    http.get(`${BASE}/projects/p-1/timeline`, () => HttpResponse.json(timeline)),
    http.get(`${BASE}/tasks`, () => HttpResponse.json(list([]))),
    http.get(`${BASE}/users/${manager.id}/subordinates`, () => HttpResponse.json([person()])),
    http.get(`${BASE}/users`, () => HttpResponse.json(list([person()]))),
  )
}

describe('groupByDay', () => {
  it('groups events under their company-time date, keeping the order given', () => {
    const days = groupByDay([ev({ at: '2026-03-05T20:00:00Z' }), ev({ at: '2026-03-05T05:00:00Z' }), ev({ at: '2026-03-04T05:00:00Z' })] as never)
    // 20:00 UTC on the 5th is already the 6th in India (UTC+5:30)
    expect(days.map((d) => [d.day, d.events.length])).toEqual([['2026-03-06', 1], ['2026-03-05', 1], ['2026-03-04', 1]])
  })
})

describe('Project timeline', () => {
  it('tells the story by date: tasks, who they went to, status changes and EOD entries', async () => {
    setup({
      events: [
        ev({ at: '2026-03-06T06:00:00Z', kind: 'eod', user_id: employee.id, text: 'Wired the panel', entity_id: 'e-1', people: [] }),
        ev({ at: '2026-03-05T09:00:00Z', kind: 'task_change', user_id: employee.id, field: 'status', old_value: 'not_started', new_value: 'in_progress', people: [] }),
        ev(),
      ],
      truncated: false, hidden_tasks: 0, hidden_eods: 0,
    })
    renderApp('/projects/p-1')
    const section = within((await screen.findByRole('heading', { name: 'Timeline' })).closest('section') as HTMLElement)
    expect(await section.findByText(/added task/)).toBeInTheDocument()
    expect(section.getByText(/from Not started to In progress/)).toBeInTheDocument()
    expect(section.getByRole('link', { name: 'Wired the panel' })).toHaveAttribute('href', '/eod/e-1')
    expect(section.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toHaveLength(2) // two days
    expect(section.queryByText(/Some entries are not shown/)).not.toBeInTheDocument()
  })

  it('says when more belongs here than the manager can see', async () => {
    setup({ events: [ev()], truncated: false, hidden_tasks: 2, hidden_eods: 1 })
    renderApp('/projects/p-1')
    expect(await screen.findByText(/Some entries are not shown: 2 tasks and 1 EOD entry here belong to people outside your view/)).toBeInTheDocument()
  })

  it('has a calm empty state', async () => {
    setup({ events: [], truncated: false, hidden_tasks: 0, hidden_eods: 0 })
    renderApp('/projects/p-1')
    expect(await screen.findByText('Nothing has happened here yet.')).toBeInTheDocument()
  })
})

describe('Service call timeline', () => {
  it('is on the service call page', async () => {
    mockSession(manager)
    server.use(
      http.get(`${BASE}/service-calls/c-1`, () => HttpResponse.json(call())),
      http.get(`${BASE}/service-calls/c-1/assignments`, () => HttpResponse.json([])),
      http.get(`${BASE}/service-calls/c-1/visits`, () => HttpResponse.json([])),
      http.get(`${BASE}/service-calls/c-1/reports`, () => HttpResponse.json([])),
      http.get(`${BASE}/service-calls/c-1/timeline`, () => HttpResponse.json({ events: [ev({ kind: 'service_report', user_id: employee.id, text: 'Replaced bearings', task_id: null, task_title: null, people: [] })], truncated: false, hidden_tasks: 0, hidden_eods: 0 })),
      http.get(`${BASE}/tasks`, () => HttpResponse.json(list([]))),
      http.get(`${BASE}/customers/cust-1`, () => HttpResponse.json({ id: 'cust-1', customer_code: 'CU-7', name: 'Acme', address: null, notes: null, is_active: true, created_at: '', updated_at: '' })),
      http.get(`${BASE}/customers/cust-1/contacts`, () => HttpResponse.json([])),
      http.get(`${BASE}/machines/mach-1`, () => HttpResponse.json({ id: 'mach-1', machine_code: 'MC-88', customer_id: 'cust-1', model_name: null, serial_number: null, installation_date: null, purchase_info: null, warranty_info: null, location: null, status: 'active', is_active: true, created_at: '', updated_at: '' })),
    )
    renderApp('/service/c-1')
    expect(await screen.findByText(/submitted a service report: Replaced bearings/)).toBeInTheDocument()
  })
})
