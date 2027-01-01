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

export type TaskSectionKey = 'overdue' | Task['status']

const SECTION_ORDER: readonly TaskSectionKey[] = ['overdue', 'not_started', 'in_progress', 'blocked', 'completed', 'cancelled']

/** A person's tasks in sections, Overdue first; each task is in exactly one section. */
export function sectionsOf(tasks: readonly Task[], today: string): { key: TaskSectionKey; tasks: Task[] }[] {
  const by = new Map<TaskSectionKey, Task[]>(SECTION_ORDER.map((key) => [key, []]))
  for (const task of tasks) by.get(isOverdue(task, today) ? 'overdue' : task.status)?.push(task)
  return SECTION_ORDER.map((key) => ({ key, tasks: by.get(key) ?? [] }))
}
