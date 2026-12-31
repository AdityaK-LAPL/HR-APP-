import { Link, useParams } from 'react-router-dom'
import { QueryBoundary } from '@/components/data/QueryBoundary'
import { Alert } from '@/components/ui/Alert'
import { BackLink } from '@/components/ui/BackLink'
import { PageHeader, Section } from '@/components/ui/PageHeader'
import { AttachmentsPanel } from '@/features/attachments/AttachmentsPanel'
import { useAuth } from '@/features/auth/authContext'
import { usePeople } from '@/features/people/usePeople'
import { useProject } from '@/features/projects/queries'
import { formatDate, formatDateTime } from '@/lib/dates'
import { useEod } from './queries'

function Block({ title, text }: { title: string; text: string | null }) {
  if (!text) return null
  return (
    <Section title={title}>
      <p className="prose">{text}</p>
    </Section>
  )
}

export function EodDetailPage() {
  const { id = '' } = useParams()
  const query = useEod(id)
  const project = useProject(query.data?.project_id)
  const { user } = useAuth()
  const { nameOf } = usePeople([query.data?.user_id])
  return (
    <QueryBoundary query={query}>
      {(report) => (
        <section>
          <PageHeader
            back={<BackLink to="/eod">All reports</BackLink>}
            title={`EOD report · ${formatDate(report.report_date)}`}
            description={`${report.user_id === user?.id ? '' : `${nameOf(report.user_id, '…')} · `}Submitted ${formatDateTime(report.submitted_at)}${project.data ? ` · ${project.data.name}` : ''}`}
          />
          <Alert tone="info">
            Submitted reports are a permanent record and cannot be edited.
            {report.service_call_id && (
              <>
                {' '}
                This entry was written from a service report - <Link className="inline-link" to={`/service/${report.service_call_id}`}>open the service call</Link>.
              </>
            )}
          </Alert>
          <div style={{ height: 16 }} />
          <Block title="Work completed" text={report.work_completed} />
          <Block title="Work remaining" text={report.work_remaining} />
          <Block title="Issues or blockers" text={report.issues} />
          <Block title="Notes" text={report.notes} />
          <AttachmentsPanel entityType="eod_report" entityId={report.id} canUpload={report.user_id === user?.id} title="Report files" />
        </section>
      )}
    </QueryBoundary>
  )
}
