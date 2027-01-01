import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useToast } from '@/components/feedback/toastContext'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Input } from '@/components/ui/Input'
import { PeoplePicker } from '@/components/ui/PeoplePicker'
import { Select } from '@/components/ui/fields'
import { useCompanyToday } from '@/features/config/useCompanyToday'
import { useProjects } from '@/features/projects/queries'
import { useServiceCalls } from '@/features/service/queries'
import { useAssignableUsers } from '@/features/team/queries'
import { ApiError } from '@/api/errors'
import { PRIORITY, optionsOf } from '@/lib/labels'
import { useCreateTasksBulk, type Task, type TaskBulkItem } from './queries'

/** What the tasks belong to when the dialog is opened from a project or a service call. */
export interface TaskLink {
  kind: 'project' | 'service'
  id: string
  label: string
}

interface Row {
  key: number
  /** '' = no project or service call; 'p:<id>' / 's:<id>' */
  link: string
  title: string
  due_date: string
  priority: Task['priority']
  assignees: string[]
}

let nextKey = 1
const blankRow = (assignees: string[] = [], link = ''): Row => ({ key: nextKey++, link, title: '', due_date: '', priority: 'medium', assignees })

const MAX_ROWS = 50

/**
 * Add one task or a whole list in one go. Each task can go to any number of people - or to nobody
 * yet ("unassigned": it waits in the Unassigned tasks list until someone is chosen). Everything is
 * saved together or not at all. Mounted only while open so each opening starts fresh.
 */
export function BulkTaskDialog({
  open,
  onClose,
  defaultAssignee,
  link,
}: {
  open: boolean
  onClose: () => void
  defaultAssignee?: string | undefined
  /** Fix what the tasks belong to (opened from a project or service call page); otherwise each task can pick its own. */
  link?: TaskLink | undefined
}) {
  return (
    <Dialog open={open} onClose={onClose} title={link ? `Add tasks to ${link.label}` : 'Add tasks'}>
      <BulkForm onClose={onClose} defaultAssignee={defaultAssignee} link={link} />
    </Dialog>
  )
}

function BulkForm({
  onClose,
  defaultAssignee,
  link,
}: {
  onClose: () => void
  defaultAssignee: string | undefined
  link: TaskLink | undefined
}) {
  const toast = useToast()
  const today = useCompanyToday()
  const create = useCreateTasksBulk()
  const assignable = useAssignableUsers()
  const projects = useProjects({ page: 1, page_size: 100 }, !link)
  const calls = useServiceCalls({ page: 1, page_size: 100 }, !link)
  const fixed = link ? `${link.kind === 'project' ? 'p' : 's'}:${link.id}` : ''
  const initialAssignees = defaultAssignee ? [defaultAssignee] : []
  const [rows, setRows] = useState<Row[]>(() => [blankRow(initialAssignees, fixed)])
  const [taskDate, setTaskDate] = useState(today)
  const linkOptions = [
    ...(projects.data?.items ?? []).filter((item) => item.is_active).map((item) => ({ value: `p:${item.id}`, label: `Project: ${item.name}` })),
    ...(calls.data?.items ?? [])
      .filter((item) => item.status !== 'closed' && item.status !== 'cancelled')
      .map((item) => ({ value: `s:${item.id}`, label: `Service call: ${item.service_call_code} - ${item.issue_reported.slice(0, 40)}` })),
  ]
  const [errors, setErrors] = useState<Record<number, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  const patch = (key: number, change: Partial<Row>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)))
  const nameOf = (id: string) => assignable.options.find((option) => option.value === id)?.label.split(' · ')[0] ?? 'someone'

  const submit = () => {
    setFormError(null)
    const found: Record<number, string> = {}
    for (const row of rows) {
      if (!row.title.trim()) found[row.key] = 'Give this task a title.'
      else if (row.due_date && taskDate && row.due_date < taskDate) found[row.key] = 'The due date cannot be before the task date.'
    }
    setErrors(found)
    if (Object.keys(found).length > 0) return

    const body: TaskBulkItem[] = rows.map((row) => ({
      title: row.title.trim(),
      project_id: row.link.startsWith('p:') ? row.link.slice(2) : null,
      service_call_id: row.link.startsWith('s:') ? row.link.slice(2) : null,
      assignee_ids: row.assignees,
      priority: row.priority,
      task_date: taskDate || null,
      due_date: row.due_date || null,
    }))
    create.mutate(body, {
      onSuccess: (result) => {
        const unassigned = result.items.filter((task) => !task.assigned_to).length
        toast.success(
          `${rows.length} ${rows.length === 1 ? 'task' : 'tasks'} added` + (unassigned > 0 ? ` (${unassigned} unassigned - find ${unassigned === 1 ? 'it' : 'them'} under Unassigned tasks).` : '.'),
        )
        onClose()
      },
      onError: (error) => setFormError(error instanceof ApiError ? error.message : 'Could not save the tasks. Nothing was added.'),
    })
  }

  return (
    <div className="stack">
      {formError && <Alert tone="error">{formError}</Alert>}
      <p style={{ fontSize: 13 }}>
        Add as many tasks as you like, then save them all at once. Choose people for a task, or leave it unassigned and decide later.
      </p>
      <div className="form-grid two">
        <Input label="Task date (for all these tasks)" type="date" value={taskDate} onChange={(event) => setTaskDate(event.target.value)} />
      </div>

      <ol className="bulk-rows" aria-label="Tasks to add">
        {rows.map((row, index) => (
          <li key={row.key} className="bulk-row glass-card">
            <div className="bulk-row-head">
              <strong>Task {index + 1}</strong>
              {rows.length > 1 && (
                <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))} aria-label={`Remove task ${index + 1}`}>
                  Remove
                </Button>
              )}
            </div>
            <Input
              label="Title"
              required
              value={row.title}
              maxLength={200}
              error={errors[row.key]}
              onChange={(event) => patch(row.key, { title: event.target.value })}
            />
            {!link && (
              <Select
                label="Belongs to"
                placeholder="Nothing in particular"
                hint="A project or service call, if this task is part of one. Its people are added to it automatically."
                value={row.link}
                options={linkOptions}
                onChange={(event) => patch(row.key, { link: event.target.value })}
              />
            )}
            <div className="form-grid two">
              <Input label="Due date" type="date" value={row.due_date} onChange={(event) => patch(row.key, { due_date: event.target.value })} />
              <Select label="Priority" options={optionsOf(PRIORITY)} value={row.priority} onChange={(event) => patch(row.key, { priority: event.target.value as Task['priority'] })} />
            </div>
            <details className="bulk-people" open={row.assignees.length > 0 && index === 0}>
              <summary>
                {row.assignees.length === 0 ? 'Assign to: nobody yet (unassigned)' : `Assign to: ${row.assignees.map(nameOf).join(', ')}`}
              </summary>
              <PeoplePicker
                label={`People for task ${index + 1}`}
                options={assignable.options}
                value={row.assignees}
                onChange={(assignees) => patch(row.key, { assignees })}
                isLoading={assignable.isLoading}
                hint="Each person gets the task in their own list."
              />
            </details>
          </li>
        ))}
      </ol>
      <div>
        <Button variant="outline" icon={<Plus size={16} />} disabled={rows.length >= MAX_ROWS} onClick={() => setRows((current) => [...current, blankRow(initialAssignees, fixed)])}>
          Add another task
        </Button>
      </div>
      <div className="form-actions">
        <Button variant="outline" onClick={onClose} disabled={create.isPending}>
          Cancel
        </Button>
        <Button loading={create.isPending} onClick={submit}>
          {rows.length === 1 ? 'Save task' : `Save ${rows.length} tasks`}
        </Button>
      </div>
    </div>
  )
}
