import { useState } from 'react'
import { ApiError } from '@/api/errors'
import { useToast } from '@/components/feedback/toastContext'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { PeoplePicker } from '@/components/ui/PeoplePicker'
import { useAssignableUsers } from '@/features/team/queries'
import { useAssignTask, type Task } from './queries'

/**
 * Give a task to one or more people. On an unassigned task the first person takes it and the rest
 * get their own copy (each keeps their own status); on an assigned task the people chosen are added.
 */
export function AssignTaskDialog({ task, open, onClose, alreadyOn = [] }: { task: Task; open: boolean; onClose: () => void; alreadyOn?: readonly string[] }) {
  return (
    <Dialog open={open} onClose={onClose} title={task.assigned_to ? 'Assign more people' : 'Assign this task'}>
      <AssignForm task={task} onClose={onClose} alreadyOn={alreadyOn} />
    </Dialog>
  )
}

function AssignForm({ task, onClose, alreadyOn }: { task: Task; onClose: () => void; alreadyOn: readonly string[] }) {
  const toast = useToast()
  const assign = useAssignTask()
  const assignable = useAssignableUsers()
  const [chosen, setChosen] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const taken = new Set([...alreadyOn, ...(task.assigned_to ? [task.assigned_to] : [])])
  const options = assignable.options.filter((option) => !taken.has(option.value))

  return (
    <div className="stack">
      {error && <Alert tone="error">{error}</Alert>}
      <p>
        “{task.title}” — choose who it is for. Each person gets it in their own task list{task.assigned_to ? ', next to the people already on it' : ''}.
      </p>
      <PeoplePicker label="People" options={options} value={chosen} onChange={setChosen} isLoading={assignable.isLoading} emptyText="Nobody else to add." />
      <div className="form-actions">
        <Button variant="outline" onClick={onClose} disabled={assign.isPending}>
          Cancel
        </Button>
        <Button
          disabled={chosen.length === 0}
          loading={assign.isPending}
          onClick={() => {
            setError(null)
            assign.mutate(
              { id: task.id, assigneeIds: chosen },
              {
                onSuccess: () => {
                  toast.success(chosen.length === 1 ? 'Task assigned.' : `Task assigned to ${chosen.length} people.`)
                  onClose()
                },
                onError: (e) => setError(e instanceof ApiError ? e.message : 'Could not assign the task.'),
              },
            )
          }}
        >
          Assign
        </Button>
      </div>
    </div>
  )
}
