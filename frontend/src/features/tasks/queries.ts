import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { Schema } from '@/api/types'

export type Task = Schema<'TaskResponse'>
export type TaskStatus = Task['status']
export type TaskHistoryEntry = Schema<'TaskHistoryEntry'>
type TaskList = Schema<'TaskListResponse'>

export type TaskInput = Schema<'TaskCreateRequest'>
export type TaskPatch = Schema<'TaskUpdateRequest'>
export type TaskBulkItem = Schema<'TaskBulkItem'>

export interface TaskFilters {
  status?: string
  task_date?: string
  assigned_to?: string
  project_id?: string
  unassigned?: boolean
  group_id?: string
  service_call_id?: string
  page: number
  page_size: number
}

export const taskKeys = {
  all: ['tasks'] as const,
  list: (filters: TaskFilters) => ['tasks', 'list', filters] as const,
  detail: (id: string) => ['tasks', 'detail', id] as const,
  history: (id: string) => ['tasks', 'history', id] as const,
}

export function useTasks(filters: TaskFilters, enabled = true) {
  return useQuery({
    enabled,
    queryKey: taskKeys.list(filters),
    queryFn: ({ signal }) =>
      api.get<TaskList>('/tasks', {
        query: { ...filters },
        signal,
      }),
    placeholderData: keepPreviousData,
  })
}

export function useTask(id: string) {
  return useQuery({
    queryKey: taskKeys.detail(id),
    queryFn: ({ signal }) => api.get<Task>(`/tasks/${id}`, { signal }),
  })
}

export function useTaskHistory(id: string) {
  return useQuery({
    queryKey: taskKeys.history(id),
    queryFn: ({ signal }) => api.get<TaskHistoryEntry[]>(`/tasks/${id}/history`, { signal }),
  })
}

/** An employee may change only `status` on their own tasks (the server enforces it). */
export function useUpdateTaskStatus() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, status, applyToGroup }: { id: string; status: TaskStatus; applyToGroup?: boolean }) =>
      api.patch<Task>(`/tasks/${id}`, { status, ...(applyToGroup ? { apply_to_group: true } : {}) }),
    onSuccess: (task) => {
      queryClient.setQueryData(taskKeys.detail(task.id), task)
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
    },
  })
}

/** Managers: create and assign a task (the server checks who the assignee may be). */
export function useCreateTask() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: TaskInput) => api.post<Task>('/tasks', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      void queryClient.invalidateQueries({ queryKey: ['reports'] })
    },
  })
}

/**
 * Managers: edit and/or reassign. The API treats an omitted field as "unchanged" - a field
 * cannot be cleared once set - so callers send only what they changed.
 */
export function useUpdateTask() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: TaskPatch }) => api.patch<Task>(`/tasks/${id}`, patch),
    onSuccess: (task) => {
      queryClient.setQueryData(taskKeys.detail(task.id), task)
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      void queryClient.invalidateQueries({ queryKey: ['reports'] })
    },
  })
}

function useRefreshTasks() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: taskKeys.all })
    void queryClient.invalidateQueries({ queryKey: ['reports'] })
  }
}

/** Managers: several tasks at once, each for any number of people (none = unassigned). All or nothing. */
export function useCreateTasksBulk() {
  const refresh = useRefreshTasks()
  return useMutation({
    mutationFn: (tasks: TaskBulkItem[]) => api.post<Schema<'TaskBulkResponse'>>('/tasks/bulk', { tasks }),
    onSuccess: refresh,
  })
}

/** Give an unassigned task to people, or add people to a task that already has some. */
export function useAssignTask() {
  const refresh = useRefreshTasks()
  return useMutation({
    mutationFn: ({ id, assigneeIds }: { id: string; assigneeIds: string[] }) =>
      api.post<Schema<'TaskBulkResponse'>>(`/tasks/${id}/assign`, { assignee_ids: assigneeIds }),
    onSuccess: refresh,
  })
}
