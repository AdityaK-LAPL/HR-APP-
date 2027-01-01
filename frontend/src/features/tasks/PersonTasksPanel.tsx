import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { QueryBoundary } from '@/components/data/QueryBoundary'
import { Button } from '@/components/ui/Button'
import { Section } from '@/components/ui/PageHeader'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useCompanyToday } from '@/features/config/useCompanyToday'
import { formatDate } from '@/lib/dates'
import { PRIORITY, TASK_STATUS } from '@/lib/labels'
import { isOverdue, sectionsOf, type TaskSectionKey } from './logic'
import { useTasks, type Task } from './queries'

const SHOWN = 8
const TITLES: Record<TaskSectionKey, string> = {
  overdue: 'Overdue',
  not_started: TASK_STATUS.not_started.label,
  in_progress: TASK_STATUS.in_progress.label,
  blocked: TASK_STATUS.blocked.label,
  completed: TASK_STATUS.completed.label,
  cancelled: TASK_STATUS.cancelled.label,
}

function TaskRow({ task, today }: { task: Task; today: string }) {
  return (
    <li className="meta-line" style={{ justifyContent: 'space-between' }}>
      <Link to={`/tasks/${task.id}`}>{task.title}</Link>
      <span>
        {task.due_date && (
          <span className={isOverdue(task, today) ? 'badge badge-danger' : 'field-hint'}>due {formatDate(task.due_date)}</span>
        )}{' '}
        <StatusBadge table={PRIORITY} value={task.priority} />
      </span>
    </li>
  )
}

/**
 * Everything one person is working on, in sections: Overdue first (late and not finished), then
 * Not started, In progress, Blocked, Completed and Cancelled. A task appears once: a late task is
 * under Overdue, not under its status as well.
 */
export function PersonTasksPanel({ personId }: { personId: string }) {
  const today = useCompanyToday()
  const query = useTasks({ assigned_to: personId, page: 1, page_size: 100 })
  const [expanded, setExpanded] = useState<Partial<Record<TaskSectionKey, boolean>>>({})
  const sections = useMemo(() => sectionsOf(query.data?.items ?? [], today), [query.data, today])

  return (
    <Section title="Tasks" action={<Link to={`/tasks?assignee=${personId}`}>View all</Link>}>
      <QueryBoundary query={query} isEmpty={(data) => data.items.length === 0} empty={<p>No tasks.</p>}>
        {(data) => (
          <div className="stack">
            {sections.map(({ key, tasks }) => (
              <section key={key} aria-label={`${TITLES[key]} tasks`}>
                <h3 style={{ fontSize: 15, marginBottom: 6 }}>
                  {TITLES[key]} <span className="field-hint">({tasks.length})</span>
                </h3>
                {tasks.length === 0 ? (
                  <p className="field-hint">None.</p>
                ) : (
                  <>
                    <ul style={{ listStyle: 'none' }} className="stack">
                      {(expanded[key] ? tasks : tasks.slice(0, SHOWN)).map((task) => (
                        <TaskRow key={task.id} task={task} today={today} />
                      ))}
                    </ul>
                    {tasks.length > SHOWN && (
                      <Button size="sm" variant="ghost" needsConnection={false} onClick={() => setExpanded((current) => ({ ...current, [key]: !current[key] }))}>
                        {expanded[key] ? 'Show fewer' : `Show all ${tasks.length}`}
                      </Button>
                    )}
                  </>
                )}
              </section>
            ))}
            {data.total > data.items.length && <p className="field-hint">Showing the latest {data.items.length} of {data.total} tasks.</p>}
          </div>
        )}
      </QueryBoundary>
    </Section>
  )
}
