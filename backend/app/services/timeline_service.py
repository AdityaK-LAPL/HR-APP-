"""The dated story of a project or a service call: tasks created and changed, who they went to,
the EOD entries written about them, visits, service reports.

Everything is read under the caller's own row-level security, so a manager sees only the people
and entries they could see anywhere else. Entries they cannot see are not hidden silently: the
response says how many tasks and EOD entries belong here but are out of sight (counts only).
"""

import uuid
from collections import defaultdict
from datetime import UTC, datetime

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AuthorizationError
from app.db.session import set_rls_context
from app.models.eod import EodReport
from app.models.project import Project, ProjectMember
from app.models.service import ServiceAssignment, ServiceReport, ServiceVisit
from app.models.task import Task, TaskHistory
from app.schemas.principal import CurrentUser
from app.schemas.timeline import TimelineEvent, TimelineResponse
from app.services import project_service, service_call_service

LIMIT = 400


def _at(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _task_events(tasks: list[Task], history: list[TaskHistory]) -> list[TimelineEvent]:
    events: list[TimelineEvent] = []
    by_group: dict[uuid.UUID, list[Task]] = defaultdict(list)
    for task in tasks:
        by_group[task.task_group_id or task.id].append(task)
    for rows in by_group.values():
        first = rows[0]
        people = [t.assigned_to for t in rows if t.assigned_to]
        events.append(
            TimelineEvent(
                at=_at(min(t.created_at for t in rows)),
                kind="task_created",
                user_id=first.assigned_by,
                text="Task added",
                task_id=first.id,
                task_title=first.title,
                people=people,
            )
        )
    titles = {t.id: t.title for t in tasks}
    for entry in history:
        events.append(
            TimelineEvent(
                at=_at(entry.changed_at),
                kind="task_change",
                user_id=entry.changed_by,
                text="Task changed",
                task_id=entry.task_id,
                task_title=titles.get(entry.task_id),
                field=entry.field_changed,
                old_value=entry.old_value,
                new_value=entry.new_value,
            )
        )
    return events


def _eod_events(eods: list[EodReport], titles: dict[uuid.UUID, str]) -> list[TimelineEvent]:
    return [
        TimelineEvent(
            at=_at(e.submitted_at),
            kind="eod",
            user_id=e.user_id,
            text=(e.work_completed or e.notes or "EOD report").strip()[:300],
            task_id=e.task_id,
            task_title=titles.get(e.task_id) if e.task_id else None,
            entity_id=e.id,
        )
        for e in eods
    ]


async def _history(db: AsyncSession, task_ids: list[uuid.UUID]) -> list[TaskHistory]:
    if not task_ids:
        return []
    stmt = select(TaskHistory).where(TaskHistory.task_id.in_(task_ids))
    return list(
        (await db.execute(stmt.order_by(TaskHistory.changed_at.desc()).limit(LIMIT))).scalars()
    )


async def _hidden_counts(
    db: AsyncSession,
    actor: CurrentUser,
    task_filter,
    eod_filter_for,
    seen_tasks: int,
    seen_eods: int,
) -> tuple[int, int]:
    """How many tasks / EOD entries belong here in total, beyond those the caller can see. Counts
    are read with full access, but only the numbers leave this function. Owner sees everything; an
    employee is only ever shown their own work, so for them nothing is "hidden"."""
    if actor.role != "manager":
        return 0, 0
    await set_rls_context(db, user_id=str(actor.id), role="system")
    all_tasks = (await db.execute(select(func.count(Task.id)).where(task_filter))).scalar_one()
    task_ids = select(Task.id).where(task_filter)
    all_eods = (
        await db.execute(select(func.count(EodReport.id)).where(eod_filter_for(task_ids)))
    ).scalar_one()
    return max(all_tasks - seen_tasks, 0), max(all_eods - seen_eods, 0)


async def project_timeline(
    db: AsyncSession, *, actor: CurrentUser, project_id: uuid.UUID
) -> TimelineResponse:
    project: Project = await project_service.get_project(db, actor=actor, project_id=project_id)
    tasks = list(
        (await db.execute(select(Task).where(Task.project_id == project_id))).scalars().all()
    )
    task_ids = [t.id for t in tasks]
    history = await _history(db, task_ids)
    eod_stmt = select(EodReport).where(
        or_(EodReport.project_id == project_id, EodReport.task_id.in_(task_ids or [uuid.uuid4()]))
    )
    eods = list(
        (await db.execute(eod_stmt.order_by(EodReport.submitted_at.desc()).limit(LIMIT))).scalars()
    )
    members = list(
        (
            await db.execute(select(ProjectMember).where(ProjectMember.project_id == project_id))
        ).scalars()
    )

    events = [
        TimelineEvent(
            at=_at(project.created_at),
            kind="created",
            user_id=project.owning_manager_id,
            text="Project created",
        )
    ]
    events += _task_events(tasks, history)
    events += _eod_events(eods, {t.id: t.title for t in tasks})
    events += [
        TimelineEvent(
            at=_at(m.assigned_at),
            kind="assigned",
            user_id=m.user_id,
            text="Joined the project",
            people=[m.user_id],
        )
        for m in members
    ]
    hidden_tasks, hidden_eods = await _hidden_counts(
        db,
        actor,
        Task.project_id == project_id,
        lambda ids: or_(EodReport.project_id == project_id, EodReport.task_id.in_(ids)),
        len(tasks),
        len(eods),
    )
    return _finish(events, hidden_tasks, hidden_eods)


async def service_call_timeline(
    db: AsyncSession, *, actor: CurrentUser, service_call_id: uuid.UUID
) -> TimelineResponse:
    call = await service_call_service.fetch_call(db, service_call_id)
    if not await service_call_service.can_view_call(db, actor, call):
        raise AuthorizationError("You do not have permission to view this service call.")
    manages = await service_call_service.can_manage_call(db, actor, call)

    tasks = list(
        (await db.execute(select(Task).where(Task.service_call_id == service_call_id))).scalars()
    )
    task_ids = [t.id for t in tasks]
    history = await _history(db, task_ids)
    eod_stmt = select(EodReport).where(
        or_(
            EodReport.service_call_id == service_call_id,
            EodReport.task_id.in_(task_ids or [uuid.uuid4()]),
        )
    )
    eods = list(
        (await db.execute(eod_stmt.order_by(EodReport.submitted_at.desc()).limit(LIMIT))).scalars()
    )
    assignments = list(
        (
            await db.execute(
                select(ServiceAssignment).where(
                    ServiceAssignment.service_call_id == service_call_id
                )
            )
        ).scalars()
    )
    visits = list(
        (
            await db.execute(
                select(ServiceVisit).where(ServiceVisit.service_call_id == service_call_id)
            )
        ).scalars()
    )
    report_stmt = select(ServiceReport).where(ServiceReport.service_call_id == service_call_id)
    if not manages:
        report_stmt = report_stmt.where(ServiceReport.employee_id == actor.id)
    reports = list((await db.execute(report_stmt)).scalars())

    events = [
        TimelineEvent(
            at=_at(call.created_at),
            kind="created",
            user_id=call.responsible_manager_id,
            text=f"Service call {call.service_call_code} opened: {call.issue_reported}"[:300],
        )
    ]
    for a in assignments:
        events.append(
            TimelineEvent(
                at=_at(a.assigned_at),
                kind="assigned",
                user_id=a.employee_id,
                text="Assigned to the call",
                people=[a.employee_id],
                entity_id=a.id,
            )
        )
        if a.unassigned_at:
            events.append(
                TimelineEvent(
                    at=_at(a.unassigned_at),
                    kind="unassigned",
                    user_id=a.employee_id,
                    text="Taken off the call",
                    people=[a.employee_id],
                    entity_id=a.id,
                )
            )
    for v in visits:
        events.append(
            TimelineEvent(
                at=_at(v.arrival_time or v.created_at),
                kind="visit",
                user_id=v.employee_id,
                text=(v.work_performed or v.result or v.visit_type.replace("_", " ")).strip()[:300],
                entity_id=v.id,
            )
        )
    for r in reports:
        events.append(
            TimelineEvent(
                at=_at(r.submitted_at),
                kind="service_report",
                user_id=r.employee_id,
                text=(r.work_performed or r.result or "Service report submitted").strip()[:300],
                entity_id=r.id,
            )
        )
        if r.reviewed_at and r.reviewed_by:
            events.append(
                TimelineEvent(
                    at=_at(r.reviewed_at),
                    kind="report_reviewed",
                    user_id=r.reviewed_by,
                    text="Service report reviewed",
                    entity_id=r.id,
                )
            )
    events += _task_events(tasks, history)
    events += _eod_events(eods, {t.id: t.title for t in tasks})
    hidden_tasks, hidden_eods = await _hidden_counts(
        db,
        actor,
        Task.service_call_id == service_call_id,
        lambda ids: or_(EodReport.service_call_id == service_call_id, EodReport.task_id.in_(ids)),
        len(tasks),
        len(eods),
    )
    return _finish(events, hidden_tasks, hidden_eods)


def _finish(events: list[TimelineEvent], hidden_tasks: int, hidden_eods: int) -> TimelineResponse:
    events.sort(key=lambda e: e.at, reverse=True)
    return TimelineResponse(
        events=events[:LIMIT],
        truncated=len(events) > LIMIT,
        hidden_tasks=hidden_tasks,
        hidden_eods=hidden_eods,
    )
