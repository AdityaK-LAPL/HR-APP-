import { Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { QueryBoundary } from '@/components/data/QueryBoundary'
import { Button } from '@/components/ui/Button'
import { Section } from '@/components/ui/PageHeader'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useCompanyToday } from '@/features/config/useCompanyToday'
import { usePeople } from '@/features/people/usePeople'
import { formatDate } from '@/lib/dates'
import { PRIORITY, TASK_STATUS } from '@/lib/labels'
import { BulkTaskDialog, type TaskLink } from './BulkTaskDialog'
import { groupRows, isOverdue } from './logic'
import { useTasks, type Task, type TaskStatus } from './queries'

const ORDER: TaskStatus[] = ['not_started', 'in_progress', 'blocked', 'completed', 'cancelled']

/**
 * The tasks of one project or service call, in a section per status. Managers and the Owner can add
 * several tasks at once from here (each with its own people); employees see their own tasks.
 */
export function LinkedTasksPanel({ link, canAdd }: { link: TaskLink; canAdd: boolean }) {
  const today = useCompanyToday()
  const [adding, setAdding] = useState(false)
  const query = useTasks(
    link.kind === 'project' ? { project_id: link.id, page: 1, page_size: 100 } : { service_call_id: link.id, page: 1, page_size: 100 },
  )
  const rows = useMemo(() => query.data?.items ?? [], [query.data])
  const { nameOf } = usePeople(rows.map((task) => task.assigned_to))

  return (
    <Section
      title="Tasks"
      action={
        canAdd ? (
          <Button size="sm" icon={<Plus size={16} />} onClick={() => setAdding(true)}>
            Add tasks
          </Button>
        ) : undefined
      }
    >
      <QueryBoundary
        query={query}
        isEmpty={(data) => data.items.length === 0}
        empty={<p>{canAdd ? `No tasks yet. Use “Add tasks” to add several at once, each for its own people.` : 'No tasks for you here yet.'}</p>}
      >
        {(data) => (
          <div className="stack">
            {ORDER.map((status) => {
              const groups = groupRows(data.items.filter((task) => task.status === status))
              return (
                <section key={status} aria-label={`${TASK_STATUS[status].label} tasks`}>
                  <h3 style={{ fontSize: 15, marginBottom: 6 }}>
                    {TASK_STATUS[status].label} <span className="field-hint">({groups.length})</span>
                  </h3>
                  {groups.length === 0 ? (
                    <p className="field-hint">None.</p>
                  ) : (
                    <ul style={{ listStyle: 'none' }} className="stack">
                      {groups.map((group) => {
                        const first = group[0] as Task
                        const people = group.map((task) => (task.assigned_to ? nameOf(task.assigned_to, '…') : null)).filter(Boolean)
                        return (
                          <li key={first.task_group_id ?? first.id} className="glass-card" style={{ padding: 12 }}>
                            <div className="page-header-row">
                              <div>
                                <Link className="inline-link" to={`/tasks/${first.id}`}>
                                  {first.title}
                                </Link>
                                <div className="meta-line">
                                  <span>{people.length > 0 ? people.join(', ') : 'Unassigned'}</span>
                                  {first.due_date && <span>due {formatDate(first.due_date)}</span>}
                                </div>
                              </div>
                              <span>
                                <StatusBadge table={PRIORITY} value={first.priority} />
                                {group.some((task) => isOverdue(task, today)) && (
                                  <>
                                    {' '}
                                    <span className="badge badge-danger">Overdue</span>
                                  </>
                                )}
                              </span>
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </section>
              )
            })}
          </div>
        )}
      </QueryBoundary>
      {canAdd && <BulkTaskDialog open={adding} onClose={() => setAdding(false)} link={link} />}
    </Section>
  )
}
