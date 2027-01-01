import uuid
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.task import TASK_PRIORITIES, TASK_STATUSES


class TaskCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    description: str | None = None
    project_id: uuid.UUID | None = None
    service_call_id: uuid.UUID | None = None
    assigned_to: uuid.UUID | None = None  # leave out to list the task as unassigned
    priority: str = "medium"
    task_date: date | None = None
    due_date: date | None = None

    @field_validator("priority")
    @classmethod
    def validate_priority(cls, value: str) -> str:
        if value not in TASK_PRIORITIES:
            raise ValueError(f"priority must be one of {TASK_PRIORITIES}")
        return value


class TaskUpdateRequest(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    description: str | None = None
    project_id: uuid.UUID | None = None
    service_call_id: uuid.UUID | None = None
    assigned_to: uuid.UUID | None = None
    priority: str | None = None
    status: str | None = None
    task_date: date | None = None
    due_date: date | None = None
    # Managers and the Owner: also apply this change (not the assignee) to everyone the task was
    # given to together - e.g. mark it Completed for all of them.
    apply_to_group: bool | None = None

    @field_validator("priority")
    @classmethod
    def validate_priority(cls, value: str | None) -> str | None:
        if value is not None and value not in TASK_PRIORITIES:
            raise ValueError(f"priority must be one of {TASK_PRIORITIES}")
        return value

    @field_validator("status")
    @classmethod
    def validate_status(cls, value: str | None) -> str | None:
        if value is not None and value not in TASK_STATUSES:
            raise ValueError(f"status must be one of {TASK_STATUSES}")
        return value


MAX_ASSIGNEES = 30
MAX_BULK_TASKS = 50


class TaskBulkItem(BaseModel):
    """One task to create, for any number of employees (none = unassigned)."""

    title: str = Field(..., min_length=1, max_length=200)
    description: str | None = None
    project_id: uuid.UUID | None = None
    service_call_id: uuid.UUID | None = None
    assignee_ids: list[uuid.UUID] = Field(default_factory=list, max_length=MAX_ASSIGNEES)
    priority: str = "medium"
    task_date: date | None = None
    due_date: date | None = None

    @field_validator("priority")
    @classmethod
    def validate_priority(cls, value: str) -> str:
        if value not in TASK_PRIORITIES:
            raise ValueError(f"priority must be one of {TASK_PRIORITIES}")
        return value

    @model_validator(mode="after")
    def one_link(self) -> "TaskBulkItem":
        if self.project_id is not None and self.service_call_id is not None:
            raise ValueError("A task belongs to a project or a service call, not both.")
        return self

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("title must not be blank")
        return value

    @field_validator("assignee_ids")
    @classmethod
    def unique_assignees(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        return list(dict.fromkeys(value))


class TaskBulkRequest(BaseModel):
    tasks: list[TaskBulkItem] = Field(..., min_length=1, max_length=MAX_BULK_TASKS)


class TaskAssignRequest(BaseModel):
    assignee_ids: list[uuid.UUID] = Field(..., min_length=1, max_length=MAX_ASSIGNEES)

    @field_validator("assignee_ids")
    @classmethod
    def unique_assignees(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        return list(dict.fromkeys(value))


class TaskResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    title: str
    description: str | None
    project_id: uuid.UUID | None
    service_call_id: uuid.UUID | None
    assigned_to: uuid.UUID | None
    task_group_id: uuid.UUID | None
    assigned_by: uuid.UUID
    priority: str
    status: str
    task_date: date | None
    due_date: date | None
    created_at: datetime
    updated_at: datetime


class TaskBulkResponse(BaseModel):
    items: list[TaskResponse]


class TaskListResponse(BaseModel):
    items: list[TaskResponse]
    total: int
    page: int
    page_size: int


class TaskHistoryEntry(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    task_id: uuid.UUID
    changed_by: uuid.UUID
    field_changed: str
    old_value: str | None
    new_value: str | None
    changed_at: datetime
