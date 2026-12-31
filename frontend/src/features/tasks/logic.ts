import type { Task } from './queries'

/** Presentation-only: a task whose due date has passed and which is not finished. */
export function isOverdue(task: Pick<Task, 'due_date' | 'status'>, today: string): boolean {
  return Boolean(task.due_date) && task.due_date! < today && task.status !== 'completed' && task.status !== 'cancelled'
}

/** One card per task: people given a task together (same group) share a card. */
export function groupRows(tasks: readonly Task[]): Task[][] {
  const groups = new Map<string, Task[]>()
  for (const task of tasks) {
    const key = task.task_group_id ?? task.id
    groups.set(key, [...(groups.get(key) ?? []), task])
  }
  return [...groups.values()]
}
