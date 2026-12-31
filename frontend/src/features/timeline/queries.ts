import { useQuery } from '@tanstack/react-query'
import { api } from '@/api/client'
import type { Schema } from '@/api/types'
import { companyDateOf } from '@/lib/dates'

type Timeline = Schema<'TimelineResponse'>
type TimelineEvent = Timeline['events'][number]

export function useTimeline(kind: 'project' | 'service', id: string) {
  const path = kind === 'project' ? `/projects/${id}/timeline` : `/service-calls/${id}/timeline`
  return useQuery({
    queryKey: ['timeline', kind, id],
    queryFn: ({ signal }) => api.get<Timeline>(path, { signal }),
    staleTime: 30_000,
  })
}


/** Group events under their company-time date, newest day first (the API already sorts newest first). */
export function groupByDay(events: readonly TimelineEvent[]): { day: string; events: TimelineEvent[] }[] {
  const days: { day: string; events: TimelineEvent[] }[] = []
  for (const event of events) {
    const day = companyDateOf(event.at)
    const last = days[days.length - 1]
    if (last?.day === day) last.events.push(event)
    else days.push({ day, events: [event] })
  }
  return days
}

