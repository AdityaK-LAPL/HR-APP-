import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import type { Schema } from '@/api/types'
import { QueryBoundary } from '@/components/data/QueryBoundary'
import { Section } from '@/components/ui/PageHeader'
import { useAuth } from '@/features/auth/authContext'
import { usePeople } from '@/features/people/usePeople'
import { formatDate, formatTime } from '@/lib/dates'
import { PRIORITY, TASK_STATUS } from '@/lib/labels'
import { groupByDay, useTimeline } from './queries'

type TimelineEvent = Schema<'TimelineResponse'>['events'][number]

const FIELD_LABEL: Record<string, string> = {
  status: 'status',
  priority: 'priority',
  title: 'title',
  description: 'description',
  due_date: 'due date',
  task_date: 'task date',
  assigned_to: 'assignee',
  project_id: 'project',
  service_call_id: 'service call',
}

/**
 * The project's or service call's story by date: tasks added and changed, who they went to, EOD
 * entries, visits and reports. Managers see what the API lets them see and are told when more
 * exists out of sight (counts only).
 */
export function TimelinePanel({ kind, id }: { kind: 'project' | 'service'; id: string }) {
  const { user } = useAuth()
  const query = useTimeline(kind, id)
  const events = useMemo(() => query.data?.events ?? [], [query.data])
  const ids = useMemo(
    () =>
      events.flatMap((event) => [
        event.user_id,
        ...event.people,
        ...(event.field === 'assigned_to' ? [event.old_value, event.new_value] : []),
      ]),
    [events],
  )
  const { nameOf } = usePeople(ids)
  const who = (userId: string | null | undefined) => (userId === user?.id ? 'You' : nameOf(userId, 'Someone'))
  const hidden = (query.data?.hidden_tasks ?? 0) + (query.data?.hidden_eods ?? 0)

  const describe = (event: TimelineEvent) => {
    const task = event.task_title ? (
      <>
        {' '}
        “<Link className="inline-link" to={`/tasks/${event.task_id}`}>{event.task_title}</Link>”
      </>
    ) : null
    switch (event.kind) {
      case 'task_created':
        return (
          <>
            {who(event.user_id)} added task{task}
            {event.people.length > 0 ? ` for ${event.people.map((p) => nameOf(p, 'someone')).join(', ')}` : ' (unassigned)'}
          </>
        )
      case 'task_change': {
        const field = FIELD_LABEL[event.field ?? ''] ?? event.field
        const show = (value: string | null | undefined) => {
          if (value === null || value === undefined) return 'nothing'
          if (event.field === 'status') return TASK_STATUS[value as keyof typeof TASK_STATUS]?.label ?? value
          if (event.field === 'priority') return PRIORITY[value as keyof typeof PRIORITY]?.label ?? value
          if (event.field === 'assigned_to') return nameOf(value, 'someone')
          if (event.field === 'due_date' || event.field === 'task_date') return formatDate(value)
          return value.length > 60 ? `${value.slice(0, 60)}…` : value
        }
        return (
          <>
            {who(event.user_id)} changed the {field} of task{task} from {show(event.old_value)} to {show(event.new_value)}
          </>
        )
      }
      case 'eod':
        return (
          <>
            {who(event.user_id)} wrote an EOD entry{task}: <Link className="inline-link" to={`/eod/${event.entity_id}`}>{event.text}</Link>
          </>
        )
      case 'visit':
        return (
          <>
            {who(event.user_id)} recorded a visit: {event.text}
          </>
        )
      case 'service_report':
        return (
          <>
            {who(event.user_id)} submitted a service report: {event.text}
          </>
        )
      case 'report_reviewed':
        return <>{who(event.user_id)} reviewed a service report</>
      case 'assigned':
        return (
          <>
            {who(event.user_id)} {event.text.toLowerCase()}
          </>
        )
      case 'unassigned':
        return (
          <>
            {who(event.user_id)} was {event.text.toLowerCase()}
          </>
        )
      default:
        return <>{event.text}</>
    }
  }

  return (
    <Section title="Timeline">
      <QueryBoundary query={query} isEmpty={(data) => data.events.length === 0} empty={<p>Nothing has happened here yet.</p>}>
        {(data) => (
          <>
            {user?.role !== 'employee' && hidden > 0 && (
              <p className="banner banner-offline" role="status" style={{ marginBottom: 12 }}>
                Some entries are not shown: {data.hidden_tasks > 0 && `${data.hidden_tasks} ${data.hidden_tasks === 1 ? 'task' : 'tasks'}`}
                {data.hidden_tasks > 0 && data.hidden_eods > 0 && ' and '}
                {data.hidden_eods > 0 && `${data.hidden_eods} EOD ${data.hidden_eods === 1 ? 'entry' : 'entries'}`} here belong to people outside your view.
              </p>
            )}
            {groupByDay(data.events).map(({ day, events: dayEvents }) => (
              <div key={day} style={{ marginBottom: 14 }}>
                <h3 style={{ fontSize: 14, marginBottom: 6 }}>{formatDate(day)}</h3>
                <ol className="timeline">
                  {dayEvents.map((event, index) => (
                    <li key={`${event.kind}-${event.entity_id ?? event.task_id ?? ''}-${event.at}-${index}`}>
                      <time dateTime={event.at}>{formatTime(event.at)}</time>
                      {describe(event)}
                    </li>
                  ))}
                </ol>
              </div>
            ))}
            {data.truncated && <p className="field-hint">Only the newest entries are shown.</p>}
          </>
        )}
      </QueryBoundary>
    </Section>
  )
}
