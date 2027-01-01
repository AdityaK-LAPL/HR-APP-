import { Pencil, UserPlus, UserRoundCog } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError } from '@/api/errors'
import { QueryBoundary } from '@/components/data/QueryBoundary'
import { useToast } from '@/components/feedback/toastContext'
import { Alert } from '@/components/ui/Alert'
import { BackLink } from '@/components/ui/BackLink'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { PageHeader, Section } from '@/components/ui/PageHeader'
import { Select } from '@/components/ui/fields'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { AttachmentsPanel } from '@/features/attachments/AttachmentsPanel'
import { useAuth } from '@/features/auth/authContext'
import { useCompanyToday } from '@/features/config/useCompanyToday'
import { usePeople } from '@/features/people/usePeople'
import { useProject } from '@/features/projects/queries'
import { useSubtree } from '@/features/team/queries'
import { formatDate, formatDateTime } from '@/lib/dates'
import { PRIORITY, TASK_STATUS, optionsOf } from '@/lib/labels'
import { AssignTaskDialog } from './AssignTaskDialog'
import { isOverdue } from './logic'
import { ReassignDialog } from './ReassignDialog'
import { TaskFormDialog } from './TaskFormDialog'
import { useTask, useTaskHistory, useTasks, useUpdateTaskStatus, type Task, type TaskStatus } from './queries'

const FIELD_LABELS: Record<string, string> = {
  status: 'Status',
  priority: 'Priority',
  assigned_to: 'Assignee',
  title: 'Title',
  description: 'Description',
  due_date: 'Due date',
  task_date: 'Task date',
  project_id: 'Project',
}

function StatusControl({ task, canManage, sharedWith }: { task: Task; canManage: boolean; sharedWith: number }) {
  const toast = useToast()
  const update = useUpdateTaskStatus()
  const [selected, setSelected] = useState<TaskStatus>(task.status)
  const [confirming, setConfirming] = useState(false)
  const [everyone, setEveryone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dirty = selected !== task.status
  // Finishing or cancelling work is hard to undo mentally, so ask first.
  const needsConfirm = selected === 'completed' || selected === 'cancelled'

  const save = () => {
    setError(null)
    update.mutate(
      { id: task.id, status: selected, applyToGroup: everyone },
      {
        onSuccess: () => {
          toast.success(`Status changed to “${TASK_STATUS[selected].label}”.`)
          setConfirming(false)
        },
        onError: (e) => {
          setConfirming(false)
          setError(e instanceof ApiError ? e.message : 'Could not update the status.')
        },
      },
    )
  }

  return (
    <div className="stack">
      {error && <Alert tone="error">{error}</Alert>}
      <div className="toolbar" style={{ marginBottom: 0 }}>
        <Select
          label="Change status"
          value={selected}
          onChange={(event) => setSelected(event.target.value as TaskStatus)}
          options={optionsOf(TASK_STATUS)}
        />
        <Button
          disabled={!dirty}
          loading={update.isPending && !confirming}
          onClick={() => (needsConfirm ? setConfirming(true) : save())}
        >
          Save status
        </Button>
      </div>
      {canManage && sharedWith > 0 && (
        <label className="check">
          <input type="checkbox" checked={everyone} onChange={(event) => setEveryone(event.target.checked)} />
          <span>
            Apply to everyone this task was given to
            <small>{sharedWith} other {sharedWith === 1 ? 'person has' : 'people have'} their own copy. Their status changes too.</small>
          </span>
        </label>
      )}
      <ConfirmDialog
        open={confirming}
        title={selected === 'completed' ? 'Mark task as completed?' : 'Cancel this task?'}
        message={`“${task.title}” will be marked ${TASK_STATUS[selected].label.toLowerCase()}. You can change the status again later.`}
        confirmLabel={selected === 'completed' ? 'Mark completed' : 'Cancel task'}
        tone={selected === 'cancelled' ? 'danger' : 'default'}
        busy={update.isPending}
        onCancel={() => setConfirming(false)}
        onConfirm={save}
      />
    </div>
  )
}

function History({ taskId }: { taskId: string }) {
  const query = useTaskHistory(taskId)
  const { nameOf } = usePeople((query.data ?? []).map((entry) => entry.changed_by))
  return (
    <Section title="History">
      <QueryBoundary query={query} isEmpty={(rows) => rows.length === 0} empty={<p>No changes recorded.</p>}>
        {(rows) => (
          <ol className="timeline">
            {rows.map((entry) => (
              <li key={entry.id}>
                <time dateTime={entry.changed_at}>{formatDateTime(entry.changed_at)}</time>
                <strong>{nameOf(entry.changed_by, '…')}</strong> changed{' '}
                {FIELD_LABELS[entry.field_changed] ?? entry.field_changed}
                {entry.old_value !== null || entry.new_value !== null ? (
                  <>
                    {' '}
                    from <em>{entry.old_value ?? 'empty'}</em> to <em>{entry.new_value ?? 'empty'}</em>
                  </>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </QueryBoundary>
    </Section>
  )
}

export function TaskDetailPage() {
  const { id = '' } = useParams()
  const today = useCompanyToday()
  const task = useTask(id)
  const project = useProject(task.data?.project_id)
  const { user } = useAuth()
  const subtree = useSubtree()
  const [editing, setEditing] = useState(false)
  const [reassigning, setReassigning] = useState(false)
  const [assigningMore, setAssigningMore] = useState(false)
  const group = useTasks({ group_id: task.data?.task_group_id ?? '', page: 1, page_size: 100 }, Boolean(task.data?.task_group_id))
  const others = (group.data?.items ?? []).filter((row) => row.id !== id)
  const { nameOf } = usePeople([task.data?.assigned_by, task.data?.assigned_to, ...others.map((row) => row.assigned_to)])

  return (
    <QueryBoundary query={task}>
      {(data) => {
        // Facts on the record decide which controls to offer; the server enforces them again.
        const isAssignee = data.assigned_to === user?.id
        const canManage =
          user?.role === 'owner' ||
          (user?.role === 'manager' && (data.assigned_by === user.id || isAssignee || subtree.ids.has(data.assigned_to ?? data.assigned_by)))
        return (
        <section>
          <PageHeader
            back={<BackLink to="/tasks">{user?.role === 'employee' ? 'All tasks' : user?.role === 'owner' ? 'Company tasks' : 'Team tasks'}</BackLink>}
            title={data.title}
            description={data.description ?? undefined}
            actions={
              canManage ? (
                <>
                  <Button variant="outline" icon={<UserPlus size={16} />} onClick={() => setAssigningMore(true)}>
                    {data.assigned_to ? 'Assign more people' : 'Assign'}
                  </Button>
                  {data.assigned_to && (
                    <Button variant="outline" icon={<UserRoundCog size={16} />} onClick={() => setReassigning(true)}>
                      Reassign
                    </Button>
                  )}
                  <Button variant="outline" icon={<Pencil size={16} />} onClick={() => setEditing(true)}>
                    Edit task
                  </Button>
                </>
              ) : undefined
            }
          />
          <Section title="Details">
            <dl className="facts">
              <dt>Status</dt>
              <dd>
                <StatusBadge table={TASK_STATUS} value={data.status} />
              </dd>
              <dt>Priority</dt>
              <dd>
                <StatusBadge table={PRIORITY} value={data.priority} />
              </dd>
              <dt>Task date</dt>
              <dd>{formatDate(data.task_date) || '—'}</dd>
              <dt>Due</dt>
              <dd>
                {formatDate(data.due_date) || '—'}
                {isOverdue(data, today) && (
                  <>
                    {' '}
                    <span className="badge badge-danger">Overdue</span>
                  </>
                )}
              </dd>
              {!isAssignee && (
                <>
                  <dt>Assigned to</dt>
                  <dd>
                    {!data.assigned_to ? (
                      <span className="badge badge-warning">Unassigned</span>
                    ) : subtree.ids.has(data.assigned_to) || user?.role === 'owner' ? (
                      <Link to={`/users/${data.assigned_to}`}>{nameOf(data.assigned_to, '…')}</Link>
                    ) : (
                      nameOf(data.assigned_to, '…')
                    )}
                  </dd>
                </>
              )}
              {others.length > 0 && (
                <>
                  <dt>Also given to</dt>
                  <dd>
                    {others.map((row, index) => (
                      <span key={row.id}>
                        {index > 0 && ', '}
                        {row.assigned_to ? nameOf(row.assigned_to, '…') : 'nobody'} ({TASK_STATUS[row.status].label.toLowerCase()})
                      </span>
                    ))}
                  </dd>
                </>
              )}
              <dt>Assigned by</dt>
              <dd>{data.assigned_by === user?.id ? 'You' : nameOf(data.assigned_by, '…')}</dd>
              <dt>Project</dt>
              <dd>
                {!data.project_id ? (
                  'None'
                ) : project.data ? (
                  <Link to={`/projects/${project.data.id}`}>{project.data.name}</Link>
                ) : project.isPending ? (
                  '…'
                ) : (
                  'Not listed in your projects'
                )}
              </dd>
              <dt>Last updated</dt>
              <dd>{formatDateTime(data.updated_at)}</dd>
            </dl>
          </Section>
          {(canManage || isAssignee) && (
            <Section title="Update">
              <StatusControl key={`${data.id}-${data.status}`} task={data} canManage={canManage} sharedWith={others.length} />
            </Section>
          )}
          <History taskId={data.id} />
          <AttachmentsPanel entityType="task" entityId={data.id} canUpload={canManage || isAssignee} title="Task files" />
          {canManage && (
            <>
              <TaskFormDialog open={editing} onClose={() => setEditing(false)} task={data} />
              <ReassignDialog task={data} open={reassigning} onClose={() => setReassigning(false)} />
              <AssignTaskDialog task={data} open={assigningMore} onClose={() => setAssigningMore(false)} alreadyOn={others.flatMap((row) => (row.assigned_to ? [row.assigned_to] : []))} />
            </>
          )}
        </section>
        )
      }}
    </QueryBoundary>
  )
}
