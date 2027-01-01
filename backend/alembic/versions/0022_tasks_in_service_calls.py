"""Tasks inside service calls.

`tasks.service_call_id` links a task to a service call the way `project_id` links it to a project
(a task belongs to at most one of the two). No policy changes: a task is still visible through
its assignee (or, while unassigned, its lister), whatever it is linked to.

Revision ID: 0022
Revises: 0021
"""

from alembic import op

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE tasks ADD COLUMN service_call_id uuid REFERENCES service_calls(id) "
        "ON DELETE RESTRICT"
    )
    op.execute(
        "CREATE INDEX ix_tasks_service_call_id ON tasks (service_call_id) "
        "WHERE service_call_id IS NOT NULL"
    )
    op.execute(
        "ALTER TABLE tasks ADD CONSTRAINT ck_tasks_one_link "
        "CHECK (project_id IS NULL OR service_call_id IS NULL)"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE tasks DROP CONSTRAINT ck_tasks_one_link")
    op.execute("DROP INDEX ix_tasks_service_call_id")
    op.execute("ALTER TABLE tasks DROP COLUMN service_call_id")
