import uuid
from datetime import datetime

from pydantic import BaseModel


class TimelineEvent(BaseModel):
    at: datetime
    # task_created, task_change, eod, visit, service_report, report_reviewed, assigned, unassigned,
    # created
    kind: str
    user_id: uuid.UUID | None  # who did it (or whose work it is)
    text: str
    task_id: uuid.UUID | None = None
    task_title: str | None = None
    entity_id: uuid.UUID | None = None  # the EOD / report / visit it is about
    field: str | None = None  # task_change: which field
    old_value: str | None = None
    new_value: str | None = None
    people: list[uuid.UUID] = []  # task_created / assigned: who the task went to


class TimelineResponse(BaseModel):
    events: list[TimelineEvent]  # newest first
    truncated: bool
    # Things that belong here but that the caller may not see (counts only, never the content).
    hidden_tasks: int
    hidden_eods: int
