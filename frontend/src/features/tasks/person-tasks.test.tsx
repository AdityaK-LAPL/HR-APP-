import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Select } from '@/components/ui/fields'
import { BASE, manager, mockSession, owner } from '@/test/api'
import { list, person, task } from '@/test/fixtures'
import { renderApp } from '@/test/render'
import { server } from '@/test/server'
import { sectionsOf } from './logic'

const erin = person()
const T = (over = {}) => task({ assigned_to: erin.id, ...over })

describe('sectionsOf', () => {
  it('puts late unfinished tasks under Overdue only, and everything else under its status', () => {
    const tasks = [
      T({ id: 'a', status: 'in_progress', due_date: '2026-03-01' }), // late
      T({ id: 'b', status: 'blocked', due_date: '2026-03-01' }), // late
      T({ id: 'c', status: 'completed', due_date: '2026-03-01' }), // finished: not overdue
      T({ id: 'd', status: 'in_progress', due_date: '2026-03-09' }),
      T({ id: 'e', status: 'not_started', due_date: null }),
      T({ id: 'f', status: 'cancelled', due_date: '2026-02-01' }),
    ]
    const sections = sectionsOf(tasks, '2026-03-05')
    expect(sections.map((s) => s.key)).toEqual(['overdue', 'not_started', 'in_progress', 'blocked', 'completed', 'cancelled'])
    const ids = Object.fromEntries(sections.map((s) => [s.key, s.tasks.map((t) => t.id)]))
    expect(ids).toEqual({ overdue: ['a', 'b'], not_started: ['e'], in_progress: ['d'], blocked: [], completed: ['c'], cancelled: ['f'] })
  })
})

describe("A person's page: tasks in sections", () => {
  it('shows Overdue above the status sections', async () => {
    mockSession(manager)
    server.use(
      http.get(`${BASE}/users/${manager.id}/subordinates`, () => HttpResponse.json([erin])),
      http.get(`${BASE}/users`, () => HttpResponse.json(list([erin]))),
      http.get(`${BASE}/users/${erin.id}`, () => HttpResponse.json(erin)),
      http.get(`${BASE}/tasks`, () =>
        HttpResponse.json(list([T({ id: 'a', title: 'Late job', status: 'in_progress', due_date: '2026-03-01' }), T({ id: 'b', title: 'Fresh job', status: 'not_started', due_date: '2026-03-20' }), T({ id: 'c', title: 'Done job', status: 'completed' })])),
      ),
    )
    renderApp(`/users/${erin.id}`)
    const regions = await screen.findAllByRole('region', { name: /tasks$/ })
    expect(regions.map((r) => r.getAttribute('aria-label'))).toEqual(['Overdue tasks', 'Not started tasks', 'In progress tasks', 'Blocked tasks', 'Completed tasks', 'Cancelled tasks'])
    expect(within(screen.getByRole('region', { name: 'Overdue tasks' })).getByRole('link', { name: 'Late job' })).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'In progress tasks' })).queryByRole('link', { name: 'Late job' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Completed tasks' })).getByRole('link', { name: 'Done job' })).toBeInTheDocument()
    expect(owner.id).toBeTruthy()
  })
})

function Demo({ onChange }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState('')
  const options = ['Ann Engineer', 'Abe Technician', 'Ben Operator', 'Cara Clerk', 'Dev Driver', 'Eli Engineer', 'Fay Fitter'].map((name, i) => ({ value: `u${i}`, label: name, search: `EMP00${i}` }))
  return (
    <Select
      label="Person"
      value={value}
      placeholder="Everyone"
      options={options}
      onChange={(event) => {
        setValue(event.target.value)
        onChange?.(event.target.value)
      }}
    />
  )
}

describe('A long list of people is searchable', () => {
  it('narrows by name or by employee ID, and keeps the chosen person listed', async () => {
    render(<Demo />)
    const user = userEvent.setup()
    const search = screen.getByLabelText('Search Person')
    expect(screen.getAllByRole('option')).toHaveLength(8) // placeholder + 7
    await user.type(search, 'engineer')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Everyone', 'Ann Engineer', 'Eli Engineer'])
  })

  it('finds by employee ID and says when nobody matches', async () => {
    render(<Demo />)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Search Person'), 'EMP003')
    expect(screen.getByRole('option', { name: 'Cara Clerk' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Ann Engineer' })).not.toBeInTheDocument()
    await user.clear(screen.getByLabelText('Search Person'))
    await user.type(screen.getByLabelText('Search Person'), 'zzz')
    expect(screen.getByText(/Nobody matches/)).toBeInTheDocument()
  })

  it('keeps the person already chosen in the list while searching for someone else', async () => {
    render(<Demo />)
    const user = userEvent.setup()
    await user.selectOptions(screen.getByRole('combobox', { name: 'Person' }), 'u2')
    await user.type(screen.getByLabelText('Search Person'), 'fay')
    const names = screen.getAllByRole('option').map((o) => o.textContent)
    expect(names).toEqual(expect.arrayContaining(['Ben Operator', 'Fay Fitter']))
    expect(screen.getByRole('combobox', { name: 'Person' })).toHaveValue('u2')
  })

  it('has no search box for a short list', () => {
    render(<Select label="Person" options={[{ value: 'a', label: 'Ann', search: 'E1' }]} />)
    expect(screen.queryByLabelText('Search Person')).not.toBeInTheDocument()
  })
})
