"""Task business logic. See docs/api-contract.md section 4.

Field-level history (who changed what) is recorded in `task_history` for
every mutating update, on top of the coarser `audit_logs` entries for
creation/reassignment/status-change that context.md section 24 calls out
specifically.
"""

import uuid
from datetime import date

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AuthorizationError, NotFoundError, ValidationFailedError
from app.models.project import Project
from app.models.task import Task, TaskHistory
from app.schemas.principal import CurrentUser
from app.schemas.task import TaskBulkItem, TaskCreateRequest, TaskUpdateRequest
from app.services import project_service, service_call_service
from app.services.audit_service import record_audit_log
from app.services.permission_service import (
    can_view_user,
    has_permission,
    in_scope,
    visible_user_ids,
)
from app.services.user_lookup import UserStub, get_user_stub

TRACKED_FIELDS = (
    "title",
    "description",
    "project_id",
    "service_call_id",
    "assigned_to",
    "priority",
    "status",
    "task_date",
    "due_date",
)


async def _get_active_user(db: AsyncSession, user_id: uuid.UUID) -> UserStub:
    user = await get_user_stub(db, user_id)
    if user is None or not user.is_active:
        raise ValidationFailedError("assigned_to does not reference an active user.")
    return user


async def _can_assign(db: AsyncSession, actor: CurrentUser, target_user: UserStub) -> bool:
    if actor.role == "owner":
        return True
    if target_user.id == actor.id:
        return True
    if await in_scope(db, actor, target_user.id):
        return True
    if actor.role == "manager" and target_user.role == "manager":
        return await has_permission(
            db, actor, "assign_tasks_to_manager", scope_type="user", scope_id=target_user.id
        )
    return False


async def _verify_project(db: AsyncSession, project_id: uuid.UUID) -> None:
    project = (
        await db.execute(select(Project).where(Project.id == project_id))
    ).scalar_one_or_none()
    if project is None or not project.is_active:
        raise ValidationFailedError("project_id does not reference an active project.")


async def _verify_service_call(
    db: AsyncSession, actor: CurrentUser, service_call_id: uuid.UUID
) -> None:
    try:
        call = await service_call_service.fetch_call(db, service_call_id)
    except NotFoundError:
        raise ValidationFailedError("service_call_id does not reference a service call.") from None
    if not await service_call_service.can_assign_to_call(db, actor, call):
        raise AuthorizationError("You do not have permission to add tasks to this service call.")


async def _link_people(
    db: AsyncSession,
    actor: CurrentUser,
    project_id: uuid.UUID | None,
    service_call_id: uuid.UUID | None,
    people: list[uuid.UUID],
) -> None:
    """Assign once: giving someone a project / service call task also makes them part of it."""
    if not people:
        return
    if project_id is not None:
        await project_service.ensure_members(
            db, actor=actor, project_id=project_id, user_ids=people
        )
    if service_call_id is not None:
        call = await service_call_service.fetch_call(db, service_call_id)
        await service_call_service.ensure_assigned(db, actor=actor, call=call, employee_ids=people)


async def _can_manage(db: AsyncSession, actor: CurrentUser, task: Task) -> bool:
    """Owner; the manager who gave the task; a manager above the assignee (or, while nobody is
    assigned yet, above the manager who listed it)."""
    if actor.role == "owner":
        return True
    if actor.role != "manager":
        return False
    if task.assigned_by == actor.id:
        return True
    return await in_scope(db, actor, task.assigned_to or task.assigned_by)


async def _create_rows(
    db: AsyncSession,
    *,
    actor: CurrentUser,
    item: TaskBulkItem,
    project_ok: set[uuid.UUID],
    service_ok: set[uuid.UUID],
) -> list[Task]:
    """One task for any number of employees: one row each (sharing a group id when several), or a
    single unassigned row when nobody is named yet."""
    if actor.role == "employee":
        raise AuthorizationError("Employees cannot create tasks.")

    if item.project_id is not None and item.project_id not in project_ok:
        await _verify_project(db, item.project_id)
        project_ok.add(item.project_id)

    if item.service_call_id is not None and item.service_call_id not in service_ok:
        await _verify_service_call(db, actor, item.service_call_id)
        service_ok.add(item.service_call_id)

    assignees: list[uuid.UUID | None] = []
    for user_id in item.assignee_ids:
        user = await _get_active_user(db, user_id)
        if not await _can_assign(db, actor, user):
            raise AuthorizationError(
                "You do not have permission to assign a task to one of the people chosen."
            )
        assignees.append(user_id)
    if not assignees:
        assignees = [None]

    group_id = uuid.uuid4() if len(assignees) > 1 else None
    rows: list[Task] = []
    for assignee in assignees:
        task = Task(
            title=item.title,
            description=item.description,
            project_id=item.project_id,
            service_call_id=item.service_call_id,
            assigned_to=assignee,
            task_group_id=group_id,
            assigned_by=actor.id,
            priority=item.priority,
            task_date=item.task_date,
            due_date=item.due_date,
        )
        db.add(task)
        rows.append(task)
    await db.flush()
    await _link_people(
        db, actor, item.project_id, item.service_call_id, [a for a in assignees if a is not None]
    )

    for task in rows:
        await record_audit_log(
            db,
            actor_user_id=actor.id,
            action="task.created",
            entity_type="task",
            entity_id=task.id,
            new_value={
                "title": task.title,
                "assigned_to": str(task.assigned_to) if task.assigned_to else None,
                "priority": task.priority,
            },
        )
    await db.flush()
    return rows


async def create_task(db: AsyncSession, *, actor: CurrentUser, payload: TaskCreateRequest) -> Task:
    item = TaskBulkItem(
        title=payload.title,
        description=payload.description,
        project_id=payload.project_id,
        service_call_id=payload.service_call_id,
        assignee_ids=[payload.assigned_to] if payload.assigned_to else [],
        priority=payload.priority,
        task_date=payload.task_date,
        due_date=payload.due_date,
    )
    rows = await _create_rows(db, actor=actor, item=item, project_ok=set(), service_ok=set())
    return rows[0]


async def create_tasks_bulk(
    db: AsyncSession, *, actor: CurrentUser, items: list[TaskBulkItem]
) -> list[Task]:
    """Several tasks at once, all or nothing (the request is one transaction)."""
    project_ok: set[uuid.UUID] = set()
    service_ok: set[uuid.UUID] = set()
    created: list[Task] = []
    for item in items:
        created.extend(
            await _create_rows(
                db, actor=actor, item=item, project_ok=project_ok, service_ok=service_ok
            )
        )
    return created


async def assign_task(
    db: AsyncSession, *, actor: CurrentUser, task_id: uuid.UUID, assignee_ids: list[uuid.UUID]
) -> list[Task]:
    """Give a task to employees. An unassigned task is taken by the first person (the rest get
    their own copy in the same group); on an assigned task the people not already on it are
    added. Returns the task's rows that were created or filled in."""
    task = (await db.execute(select(Task).where(Task.id == task_id))).scalar_one_or_none()
    if task is None:
        raise NotFoundError("Task not found.")
    if not await _can_manage(db, actor, task):
        raise AuthorizationError("You do not have permission to assign this task.")

    group_id = task.task_group_id
    already: set[uuid.UUID] = {task.assigned_to} if task.assigned_to else set()
    if group_id is not None:
        siblings = (
            await db.execute(select(Task.assigned_to).where(Task.task_group_id == group_id))
        ).all()
        already.update(row[0] for row in siblings if row[0] is not None)

    new_people: list[uuid.UUID] = []
    for user_id in assignee_ids:
        if user_id in already or user_id in new_people:
            continue
        user = await _get_active_user(db, user_id)
        if not await _can_assign(db, actor, user):
            raise AuthorizationError(
                "You do not have permission to assign a task to one of the people chosen."
            )
        new_people.append(user_id)
    if not new_people:
        raise ValidationFailedError("Everyone chosen is already on this task.")

    touched: list[Task] = []
    people = list(new_people)
    if task.assigned_to is None:
        first = people.pop(0)
        task.assigned_to = first
        db.add(TaskHistory(task_id=task.id, changed_by=actor.id, field_changed="assigned_to",
                           old_value=None, new_value=str(first)))  # fmt: skip
        touched.append(task)
    if len(already) + len(new_people) > 1:  # it is now shared: tie the rows together
        group_id = group_id or uuid.uuid4()
        task.task_group_id = group_id
    for user_id in people:
        copy = Task(
            title=task.title,
            description=task.description,
            project_id=task.project_id,
            service_call_id=task.service_call_id,
            assigned_to=user_id,
            task_group_id=group_id,
            assigned_by=task.assigned_by,
            priority=task.priority,
            task_date=task.task_date,
            due_date=task.due_date,
        )
        db.add(copy)
        touched.append(copy)
    await db.flush()
    await _link_people(db, actor, task.project_id, task.service_call_id, new_people)
    for row in touched:
        await record_audit_log(
            db,
            actor_user_id=actor.id,
            action="task.assigned",
            entity_type="task",
            entity_id=row.id,
            new_value={"assigned_to": str(row.assigned_to), "title": row.title},
        )
    await db.flush()
    return touched


def _task_visible(actor: CurrentUser, task: Task) -> bool:
    return actor.role == "owner" or task.assigned_to == actor.id or task.assigned_by == actor.id


async def get_task(db: AsyncSession, *, actor: CurrentUser, task_id: uuid.UUID) -> Task:
    task = (await db.execute(select(Task).where(Task.id == task_id))).scalar_one_or_none()
    if task is None:
        raise NotFoundError("Task not found.")
    if _task_visible(actor, task):
        return task
    if task.assigned_to is None:
        # unassigned: only the manager who listed it and the managers above them (RLS agrees)
        if actor.role == "manager" and await in_scope(db, actor, task.assigned_by):
            return task
        raise AuthorizationError("You do not have permission to view this task.")
    if not await can_view_user(db, actor, task.assigned_to, "reports"):
        raise AuthorizationError("You do not have permission to view this task.")
    return task


async def list_tasks(
    db: AsyncSession,
    *,
    actor: CurrentUser,
    assigned_to: uuid.UUID | None,
    project_id: uuid.UUID | None,
    status: str | None,
    task_date: date | None,
    page: int,
    page_size: int,
    unassigned: bool | None = None,
    group_id: uuid.UUID | None = None,
    service_call_id: uuid.UUID | None = None,
) -> tuple[list[Task], int]:
    stmt = select(Task)

    if actor.role == "manager":
        # (row-level security narrows unassigned tasks to the manager who listed them and those
        # above; this only keeps the query from excluding them first)
        stmt = stmt.where(
            Task.assigned_to.in_(visible_user_ids("reports"))
            | (Task.assigned_by == actor.id)
            | (Task.assigned_to.is_(None) & Task.assigned_by.in_(visible_user_ids("reports")))
        )
    elif actor.role != "owner":
        stmt = stmt.where(Task.assigned_to == actor.id)

    if assigned_to is not None:
        stmt = stmt.where(Task.assigned_to == assigned_to)
    if unassigned is True:
        stmt = stmt.where(Task.assigned_to.is_(None))
    elif unassigned is False:
        stmt = stmt.where(Task.assigned_to.is_not(None))
    if group_id is not None:
        stmt = stmt.where(Task.task_group_id == group_id)
    if service_call_id is not None:
        stmt = stmt.where(Task.service_call_id == service_call_id)
    if project_id is not None:
        stmt = stmt.where(Task.project_id == project_id)
    if status is not None:
        stmt = stmt.where(Task.status == status)
    if task_date is not None:
        stmt = stmt.where(Task.task_date == task_date)

    total = (await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar_one()
    stmt = stmt.order_by(Task.task_date.desc().nullslast(), Task.created_at.desc())
    stmt = stmt.offset((page - 1) * page_size).limit(page_size)
    tasks = (await db.execute(stmt)).scalars().all()
    return list(tasks), total


def _apply_changes(
    task: Task, payload: TaskUpdateRequest
) -> list[tuple[str, str | None, str | None]]:
    """Set the plain fields the payload names; returns (field, old, new) for those that changed."""
    changes: list[tuple[str, str | None, str | None]] = []
    for field in ("title", "description", "priority", "status", "task_date", "due_date"):
        new_value = getattr(payload, field)
        if new_value is not None:
            old_value = getattr(task, field)
            if old_value != new_value:
                old_str = str(old_value) if old_value is not None else None
                changes.append((field, old_str, str(new_value)))
                setattr(task, field, new_value)
    return changes


async def _record_changes(
    db: AsyncSession,
    actor: CurrentUser,
    task: Task,
    changes: list[tuple[str, str | None, str | None]],
) -> None:
    for field_changed, old_value, new_value in changes:
        db.add(
            TaskHistory(
                task_id=task.id,
                changed_by=actor.id,
                field_changed=field_changed,
                old_value=old_value,
                new_value=new_value,
            )
        )
    if any(field == "assigned_to" for field, _, _ in changes):
        await record_audit_log(
            db,
            actor_user_id=actor.id,
            action="task.reassigned",
            entity_type="task",
            entity_id=task.id,
            new_value={"assigned_to": str(task.assigned_to)},
        )
    if any(field == "status" for field, _, _ in changes):
        await record_audit_log(
            db,
            actor_user_id=actor.id,
            action="task.status_changed",
            entity_type="task",
            entity_id=task.id,
            new_value={"status": task.status},
        )


async def update_task(
    db: AsyncSession, *, actor: CurrentUser, task_id: uuid.UUID, payload: TaskUpdateRequest
) -> Task:
    task = (await db.execute(select(Task).where(Task.id == task_id))).scalar_one_or_none()
    if task is None:
        raise NotFoundError("Task not found.")

    can_manage = await _can_manage(db, actor, task)
    is_assignee = task.assigned_to == actor.id

    if not can_manage and not is_assignee:
        raise AuthorizationError("You do not have permission to modify this task.")

    if not can_manage:
        other_fields_set = any(
            getattr(payload, field) is not None for field in TRACKED_FIELDS if field != "status"
        )
        if other_fields_set:
            raise AuthorizationError("You may only update the status of a task assigned to you.")
        if payload.apply_to_group:
            raise AuthorizationError("Only a manager can change a task for everyone on it.")

    changes: list[tuple[str, str | None, str | None]] = []

    if payload.assigned_to is not None and payload.assigned_to != task.assigned_to:
        new_assignee = await _get_active_user(db, payload.assigned_to)
        if not await _can_assign(db, actor, new_assignee):
            raise AuthorizationError("You do not have permission to assign a task to this user.")
        old_assignee = str(task.assigned_to) if task.assigned_to else None
        changes.append(("assigned_to", old_assignee, str(payload.assigned_to)))
        task.assigned_to = payload.assigned_to

    if payload.project_id is not None and payload.project_id != task.project_id:
        await _verify_project(db, payload.project_id)
        old_project_id = str(task.project_id) if task.project_id else None
        changes.append(("project_id", old_project_id, str(payload.project_id)))
        task.project_id = payload.project_id
        if task.service_call_id is not None:  # a task belongs to one or the other
            changes.append(("service_call_id", str(task.service_call_id), None))
            task.service_call_id = None

    if payload.service_call_id is not None and payload.service_call_id != task.service_call_id:
        await _verify_service_call(db, actor, payload.service_call_id)
        old_call = str(task.service_call_id) if task.service_call_id else None
        changes.append(("service_call_id", old_call, str(payload.service_call_id)))
        task.service_call_id = payload.service_call_id
        if task.project_id is not None:
            changes.append(("project_id", str(task.project_id), None))
            task.project_id = None

    changes.extend(_apply_changes(task, payload))
    await db.flush()
    await _record_changes(db, actor, task, changes)
    if task.assigned_to is not None and any(
        field in ("assigned_to", "project_id", "service_call_id") for field, _, _ in changes
    ):
        await _link_people(db, actor, task.project_id, task.service_call_id, [task.assigned_to])

    if payload.apply_to_group and task.task_group_id is not None:
        # the same plain-field change for the others given this task together (only those the
        # caller manages; rows they cannot see are not reachable anyway)
        group_payload = payload.model_copy(update={"assigned_to": None, "project_id": None})
        siblings = (
            (
                await db.execute(
                    select(Task).where(Task.task_group_id == task.task_group_id, Task.id != task.id)
                )
            )
            .scalars()
            .all()
        )
        for sibling in siblings:
            if not await _can_manage(db, actor, sibling):
                continue
            sibling_changes = _apply_changes(sibling, group_payload)
            if payload.project_id is not None and payload.project_id != sibling.project_id:
                sibling_changes.append(
                    ("project_id", str(sibling.project_id) if sibling.project_id else None,
                     str(payload.project_id))
                )  # fmt: skip
                sibling.project_id = payload.project_id
            await db.flush()
            await _record_changes(db, actor, sibling, sibling_changes)

    await db.flush()
    return task


async def get_task_history(
    db: AsyncSession, *, actor: CurrentUser, task_id: uuid.UUID
) -> list[TaskHistory]:
    await get_task(db, actor=actor, task_id=task_id)
    stmt = (
        select(TaskHistory).where(TaskHistory.task_id == task_id).order_by(TaskHistory.changed_at)
    )
    return list((await db.execute(stmt)).scalars().all())
