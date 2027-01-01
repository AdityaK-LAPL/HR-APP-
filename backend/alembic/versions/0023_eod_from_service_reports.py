"""EOD entries that come from a service report.

Submitting a service report now also writes the employee's EOD entry for that day, so the work is
written once. `eod_reports.service_report_id` (unique: one EOD entry per report) says where the entry
came from; `eod_reports.service_call_id` ties an EOD entry to a service call (so the call's timeline
can show it). Existing rows are untouched (both columns NULL). No policy changes.

Revision ID: 0023
Revises: 0022
"""

from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE eod_reports ADD COLUMN service_call_id uuid REFERENCES service_calls(id) "
        "ON DELETE RESTRICT"
    )
    op.execute(
        "ALTER TABLE eod_reports ADD COLUMN service_report_id uuid REFERENCES service_reports(id) "
        "ON DELETE RESTRICT"
    )
    op.execute(
        "CREATE UNIQUE INDEX uq_eod_reports_service_report ON eod_reports (service_report_id) "
        "WHERE service_report_id IS NOT NULL"
    )
    op.execute(
        "CREATE INDEX ix_eod_reports_service_call_id ON eod_reports (service_call_id) "
        "WHERE service_call_id IS NOT NULL"
    )
    op.execute("CREATE INDEX ix_eod_reports_task_id ON eod_reports (task_id) WHERE task_id IS NOT NULL")


def downgrade() -> None:
    op.execute("DROP INDEX ix_eod_reports_task_id")
    op.execute("DROP INDEX ix_eod_reports_service_call_id")
    op.execute("DROP INDEX uq_eod_reports_service_report")
    op.execute("ALTER TABLE eod_reports DROP COLUMN service_report_id")
    op.execute("ALTER TABLE eod_reports DROP COLUMN service_call_id")
