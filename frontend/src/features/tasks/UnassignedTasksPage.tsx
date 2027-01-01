import { ListTodo, Plus, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { QueryBoundary } from '@/components/data/QueryBoundary'
import { Pagination } from '@/components/data/Pagination'
import { RecordList, type Column } from '@/components/data/RecordList'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useAuth } from '@/features/auth/authContext'
import { useCompanyToday } from '@/features/config/useCompanyToday'
import { usePeople } from '@/features/people/usePeople'
import { useProjects } from '@/features/projects/queries'
import { formatDate } from '@/lib/dates'
import { PRIORITY } from '@/lib/labels'
import { pageNumber, useUrlParams } from '@/lib/useUrlParams'
import { AssignTaskDialog } from './AssignTaskDialog'
import { BulkTaskDialog } from './BulkTaskDialog'
import { isOverdue } from './logic'
import { useTasks, type Task } from './queries'

const PAGE_SIZE = 20

/**
 * Work that has been listed but not given to anyone yet. Only the manager who listed a task, the
 * managers above them and the Owner can see it here; once people are chosen it moves to the
 * normal task lists (and into those people's own lists).
 */
export function UnassignedTasksPage() {
  const { user } = useAuth()
  const today = useCompanyToday()
  const [params, setParams] = useUrlParams({ page: '1' })
  const page = pageNumber(params.page)
  const [adding, setAdding] = useState(false)
  const [assigning, setAssigning] = useState<Task | null>(null)
  const query = useTasks({ unassigned: true, page, page_size: PAGE_SIZE })
  const projects = useProjects({ page: 1, page_size: 100 })
  const { nameOf } = usePeople((query.data?.items ?? []).map((task) => task.assigned_by))
  const projectName = (id: string | null) => (id ? (projects.data?.items.find((project) => project.id === id)?.name ?? '…') : '—')

  const columns: Column<Task>[] = [
    { key: 'title', header: 'Task', primary: true, cell: (t) => t.title },
    { key: 'project', header: 'Project', hideOnPhone: true, cell: (t) => projectName(t.project_id) },
    { key: 'priority', header: 'Priority', cell: (t) => <StatusBadge table={PRIORITY} value={t.priority} /> },
    {
      key: 'due',
      header: 'Due',
      cell: (t) => (
        <>
          {formatDate(t.due_date) || 'Not decided'}
          {isOverdue(t, today) && (
            <>
              {' '}
              <span className="badge badge-danger">Overdue</span>
            </>
          )}
        </>
      ),
    },
    { key: 'by', header: 'Listed by', hideOnPhone: true, cell: (t) => (t.assigned_by === user?.id ? 'You' : nameOf(t.assigned_by, '…')) },
    {
      key: 'assign',
      header: 'Assign',
      cell: (t) => (
        <Button size="sm" variant="outline" icon={<UserPlus size={14} />} onClick={() => setAssigning(t)} aria-label={`Assign ${t.title}`}>
          Assign
        </Button>
      ),
    },
  ]

  return (
    <section>
      <PageHeader
        title="Unassigned tasks"
        description="Pending work nobody has been given yet. Add a whole list now and choose people later; each task moves to the people you pick."
        actions={
          <Button icon={<Plus size={18} />} onClick={() => setAdding(true)}>
            Add tasks
          </Button>
        }
      />
      <QueryBoundary
        query={query}
        isEmpty={(data) => data.items.length === 0}
        empty={
          <EmptyState
            icon={<ListTodo size={24} />}
            title="Nothing waiting to be assigned"
            description="Add tasks you know are pending but cannot give to anyone yet. Leave the people (and dates) open and come back later."
            action={
              <Button icon={<Plus size={18} />} onClick={() => setAdding(true)}>
                Add tasks
              </Button>
            }
          />
        }
      >
        {(data) => (
          <>
            <RecordList rows={data.items} columns={columns} rowKey={(t) => t.id} rowHref={(t) => `/tasks/${t.id}`} caption="Unassigned tasks" />
            <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onPage={(next) => setParams({ page: String(next) })} />
          </>
        )}
      </QueryBoundary>
      <BulkTaskDialog open={adding} onClose={() => setAdding(false)} />
      {assigning && <AssignTaskDialog task={assigning} open onClose={() => setAssigning(null)} />}
    </section>
  )
}
