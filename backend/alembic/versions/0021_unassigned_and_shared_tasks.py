"""Unassigned tasks and tasks shared by several employees.

* `tasks.assigned_to` may now be NULL: a task a manager has listed but not given to anyone yet.
  Until someone is assigned it is visible to (and changeable by) only the manager who created it,
  the managers above that manager in the reporting line, and the Owner - never to the other
  branches. The four task policies below say exactly that; every other branch of the policies is
  unchanged.
* `tasks.task_group_id` ties together the per-person rows of a task given to several employees at
  once (each person keeps their own status; the manager can apply a change to the whole group).

Downgrade needs every task to have an assignee again (assign or cancel the unassigned ones first).

Revision ID: 0021
Revises: 0020
"""

from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None

OWNER = "current_app_user_role() = ANY (ARRAY['system'::text, 'owner'::text])"
IN_SCOPE = (
    "(current_app_user_role() = ANY (ARRAY['owner'::text, 'system'::text])) "
    "OR (assigned_to = current_app_user_id()) "
    "OR (assigned_to IN (SELECT scope_c.descendant_id FROM manager_hierarchy_closure scope_c "
    "WHERE scope_c.ancestor_id = current_app_user_id()))"
)
MANAGER_ASSIGN = (
    "(current_app_user_role() = 'manager'::text) AND "
    "current_app_can_access('assign_tasks_to_manager'::text, 'user'::text, assigned_to)"
)
# An unassigned task: its creator, or any manager above its creator (not a visibility grant).
UNASSIGNED = (
    "(assigned_to IS NULL AND (assigned_by = current_app_user_id() OR assigned_by IN "
    "(SELECT u_c.descendant_id FROM manager_hierarchy_closure u_c "
    "WHERE u_c.ancestor_id = current_app_user_id())))"
)
UNASSIGNED_T = UNASSIGNED.replace("assigned_to", "t.assigned_to").replace(
    "assigned_by", "t.assigned_by"
)


def _policies(with_unassigned: bool) -> None:
    extra = f" OR {UNASSIGNED}" if with_unassigned else ""
    extra_t = f" OR {UNASSIGNED_T}" if with_unassigned else ""
    for name in ("tasks_insert", "tasks_select", "tasks_update"):
        op.execute(f"DROP POLICY {name} ON tasks")
    op.execute("DROP POLICY task_history_select ON task_history")

    op.execute(
        f"CREATE POLICY tasks_insert ON tasks FOR INSERT WITH CHECK ("
        f"({OWNER}) OR (assigned_to = current_app_user_id()) OR ({IN_SCOPE}) "
        f"OR ({MANAGER_ASSIGN}){extra})"
    )
    op.execute(
        f"CREATE POLICY tasks_select ON tasks FOR SELECT USING ("
        f"({OWNER}) OR (assigned_to = current_app_user_id()) "
        f"OR (assigned_by = current_app_user_id()) "
        f"OR (assigned_to IN (SELECT app_visible_user_ids('reports'::text))){extra})"
    )
    op.execute(
        f"CREATE POLICY tasks_update ON tasks FOR UPDATE USING ("
        f"({OWNER}) OR (assigned_to = current_app_user_id()) "
        f"OR (assigned_by = current_app_user_id()) OR ({IN_SCOPE}){extra}) WITH CHECK ("
        f"({OWNER}) OR (assigned_to = current_app_user_id()) OR ({IN_SCOPE}) "
        f"OR ({MANAGER_ASSIGN}){extra})"
    )
    op.execute(
        f"CREATE POLICY task_history_select ON task_history FOR SELECT USING ("
        f"({OWNER}) OR EXISTS (SELECT 1 FROM tasks t WHERE t.id = task_history.task_id AND ("
        f"(t.assigned_to = current_app_user_id()) OR (t.assigned_by = current_app_user_id()) "
        f"OR (t.assigned_to IN (SELECT app_visible_user_ids('reports'::text))){extra_t})))"
    )


def upgrade() -> None:
    op.execute("ALTER TABLE tasks ALTER COLUMN assigned_to DROP NOT NULL")
    op.execute("ALTER TABLE tasks ADD COLUMN task_group_id uuid")
    op.execute(
        "CREATE INDEX ix_tasks_task_group_id ON tasks (task_group_id) "
        "WHERE task_group_id IS NOT NULL"
    )
    # Pending-work lookups ("tasks nobody has been given yet").
    op.execute("CREATE INDEX ix_tasks_unassigned ON tasks (assigned_by) WHERE assigned_to IS NULL")
    _policies(with_unassigned=True)


def downgrade() -> None:
    _policies(with_unassigned=False)
    op.execute("DROP INDEX ix_tasks_unassigned")
    op.execute("DROP INDEX ix_tasks_task_group_id")
    op.execute("ALTER TABLE tasks DROP COLUMN task_group_id")
    op.execute("ALTER TABLE tasks ALTER COLUMN assigned_to SET NOT NULL")
