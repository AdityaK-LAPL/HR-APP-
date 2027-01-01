"""Tasks given to several people at once, and tasks nobody has been given yet (migration 0021).

Requires a real database with migrations applied - see tests/conftest.py.
"""

from tests.conftest import login, make_user, requires_db

pytestmark = requires_db

PASSWORD = "InitialPass123!"


async def _org(db_session):
    """owner -> boss -> mgr_a -> (ann, abe);  owner -> mgr_b -> ben"""
    owner = await make_user(db_session, employee_code="ST-OWN", name="Olivia Owner", role="owner")
    boss = await make_user(
        db_session, employee_code="ST-BOSS", name="Bina Boss", role="manager", manager_id=owner.id
    )
    mgr_a = await make_user(
        db_session, employee_code="ST-MA", name="Meera", role="manager", manager_id=boss.id
    )
    mgr_b = await make_user(
        db_session, employee_code="ST-MB", name="Bharat", role="manager", manager_id=owner.id
    )
    ann = await make_user(
        db_session, employee_code="ST-ANN", name="Ann", role="employee", manager_id=mgr_a.id
    )
    abe = await make_user(
        db_session, employee_code="ST-ABE", name="Abe", role="employee", manager_id=mgr_a.id
    )
    ben = await make_user(
        db_session, employee_code="ST-BEN", name="Ben", role="employee", manager_id=mgr_b.id
    )
    return {"owner": owner, "boss": boss, "mgr_a": mgr_a, "mgr_b": mgr_b, "ann": ann, "abe": abe,
            "ben": ben}  # fmt: skip


async def _as(client, code):
    return await login(client, employee_code=code, password=PASSWORD)


async def _logout(client):
    await client.post(
        "/api/v1/auth/logout", headers={"X-CSRF-Token": client.cookies.get("csrf_token")}
    )


async def _titles(client, query=""):
    body = (await client.get(f"/api/v1/tasks?page_size=100{query}")).json()
    return sorted(t["title"] for t in body["items"])


async def test_one_task_for_three_people_is_one_row_each_with_their_own_status(client, db_session):
    p = await _org(db_session)
    extra = await make_user(
        db_session, employee_code="ST-EVE", name="Eve", role="employee", manager_id=p["mgr_a"].id
    )
    headers = await _as(client, "ST-MA")
    response = await client.post(
        "/api/v1/tasks/bulk",
        json={
            "tasks": [
                {
                    "title": "Install line 3",
                    "assignee_ids": [str(p["ann"].id), str(p["abe"].id), str(extra.id)],
                    "priority": "high",
                },
                {"title": "Solo job", "assignee_ids": [str(p["ann"].id)]},
            ]
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    items = response.json()["items"]
    assert len(items) == 4
    shared = [t for t in items if t["title"] == "Install line 3"]
    assert len({t["task_group_id"] for t in shared}) == 1 and shared[0]["task_group_id"]
    assert {t["assigned_to"] for t in shared} == {str(p["ann"].id), str(p["abe"].id), str(extra.id)}
    solo = next(t for t in items if t["title"] == "Solo job")
    assert solo["task_group_id"] is None  # one person: an ordinary task

    # each person sees exactly their own copy, in their own task list
    await _logout(client)
    await _as(client, "ST-ABE")
    assert await _titles(client) == ["Install line 3"]
    await _logout(client)
    await _as(client, "ST-ANN")
    assert await _titles(client) == ["Install line 3", "Solo job"]

    # the group can be listed by the manager
    await _logout(client)
    await _as(client, "ST-MA")
    group = (await client.get(f"/api/v1/tasks?group_id={shared[0]['task_group_id']}")).json()
    assert group["total"] == 3


async def test_a_bulk_request_is_all_or_nothing(client, db_session):
    p = await _org(db_session)
    headers = await _as(client, "ST-MA")
    response = await client.post(
        "/api/v1/tasks/bulk",
        json={
            "tasks": [
                {"title": "Fine", "assignee_ids": [str(p["ann"].id)]},
                {"title": "Not allowed", "assignee_ids": [str(p["ben"].id)]},  # other branch
            ]
        },
        headers=headers,
    )
    assert response.status_code == 403
    assert await _titles(client) == []  # the first row was not kept


async def test_employees_cannot_create_in_bulk_and_the_list_has_limits(client, db_session):
    p = await _org(db_session)
    headers = await _as(client, "ST-ANN")
    ok = {"title": "x", "assignee_ids": [str(p["ann"].id)]}
    assert (
        await client.post("/api/v1/tasks/bulk", json={"tasks": [ok]}, headers=headers)
    ).status_code == 403
    await _logout(client)
    headers = await _as(client, "ST-MA")
    assert (
        await client.post("/api/v1/tasks/bulk", json={"tasks": []}, headers=headers)
    ).status_code == 422
    assert (
        await client.post("/api/v1/tasks/bulk", json={"tasks": [ok] * 51}, headers=headers)
    ).status_code == 422
    blank = {"title": "   ", "assignee_ids": []}
    assert (
        await client.post("/api/v1/tasks/bulk", json={"tasks": [blank]}, headers=headers)
    ).status_code == 422


async def test_unassigned_tasks_are_seen_only_by_the_lister_the_managers_above_and_the_owner(
    client, db_session
):
    p = await _org(db_session)
    headers = await _as(client, "ST-MA")
    created = await client.post(
        "/api/v1/tasks/bulk",
        json={"tasks": [{"title": "Order belts"}, {"title": "Book slot", "due_date": None}]},
        headers=headers,
    )
    assert created.status_code == 201, created.text
    ids = [t["id"] for t in created.json()["items"]]
    assert all(t["assigned_to"] is None for t in created.json()["items"])
    assert await _titles(client, "&unassigned=true") == ["Book slot", "Order belts"]
    assert (await client.get(f"/api/v1/tasks/{ids[0]}")).status_code == 200

    for code, expected in (
        ("ST-BOSS", 2),
        ("ST-OWN", 2),
        ("ST-MB", 0),
        ("ST-ANN", 0),
        ("ST-BEN", 0),
    ):
        await _logout(client)
        await _as(client, code)
        assert len(await _titles(client, "&unassigned=true")) == expected, code
        status = (await client.get(f"/api/v1/tasks/{ids[0]}")).status_code
        assert (status == 200) == (expected == 2), (code, status)
    # another branch's manager cannot assign it either
    await _logout(client)
    headers = await _as(client, "ST-MB")
    response = await client.post(
        f"/api/v1/tasks/{ids[0]}/assign",
        json={"assignee_ids": [str(p["ben"].id)]},
        headers=headers,
    )
    assert response.status_code in (403, 404)


async def test_assigning_an_unassigned_task_to_several_people(client, db_session):
    p = await _org(db_session)
    headers = await _as(client, "ST-MA")
    task = (
        await client.post(
            "/api/v1/tasks/bulk", json={"tasks": [{"title": "Pending job"}]}, headers=headers
        )
    ).json()["items"][0]
    response = await client.post(
        f"/api/v1/tasks/{task['id']}/assign",
        json={"assignee_ids": [str(p["ann"].id), str(p["abe"].id)]},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    rows = response.json()["items"]
    assert len(rows) == 2 and {r["assigned_to"] for r in rows} == {
        str(p["ann"].id),
        str(p["abe"].id),
    }
    assert len({r["task_group_id"] for r in rows}) == 1 and rows[0]["task_group_id"]
    assert any(
        r["id"] == task["id"] for r in rows
    )  # the original row was filled in, not duplicated
    assert await _titles(client, "&unassigned=true") == []

    again = await client.post(
        f"/api/v1/tasks/{task['id']}/assign",
        json={"assignee_ids": [str(p["ann"].id)]},
        headers=headers,
    )
    assert again.status_code == 422  # already on it

    # a third person can be added later, and the whole group is tied together
    eve = await make_user(
        db_session, employee_code="ST-EVE", name="Eve", role="employee", manager_id=p["mgr_a"].id
    )
    more = await client.post(
        f"/api/v1/tasks/{task['id']}/assign", json={"assignee_ids": [str(eve.id)]}, headers=headers
    )
    assert more.status_code == 200 and more.json()["items"][0]["assigned_to"] == str(eve.id)
    group = (await client.get(f"/api/v1/tasks?group_id={rows[0]['task_group_id']}")).json()
    assert group["total"] == 3

    # someone outside the branch cannot be added
    refused = await client.post(
        f"/api/v1/tasks/{task['id']}/assign",
        json={"assignee_ids": [str(p["ben"].id)]},
        headers=headers,
    )
    assert refused.status_code == 403
    # ... and the people it went to now have it in their own lists
    await _logout(client)
    await _as(client, "ST-ABE")
    assert await _titles(client) == ["Pending job"]


async def test_a_single_person_assignment_of_an_unassigned_task_stays_an_ordinary_task(
    client, db_session
):
    p = await _org(db_session)
    headers = await _as(client, "ST-MA")
    task = (
        await client.post("/api/v1/tasks/bulk", json={"tasks": [{"title": "One"}]}, headers=headers)
    ).json()["items"][0]
    rows = (
        await client.post(
            f"/api/v1/tasks/{task['id']}/assign",
            json={"assignee_ids": [str(p["ann"].id)]},
            headers=headers,
        )
    ).json()["items"]
    assert len(rows) == 1 and rows[0]["task_group_id"] is None
    history = (await client.get(f"/api/v1/tasks/{task['id']}/history")).json()
    assert [(h["field_changed"], h["old_value"]) for h in history] == [("assigned_to", None)]


async def test_a_manager_can_apply_a_change_to_everyone_but_an_employee_only_changes_their_own(
    client, db_session
):
    p = await _org(db_session)
    headers = await _as(client, "ST-MA")
    rows = (
        await client.post(
            "/api/v1/tasks/bulk",
            json={
                "tasks": [{"title": "Shared", "assignee_ids": [str(p["ann"].id), str(p["abe"].id)]}]
            },
            headers=headers,
        )
    ).json()["items"]
    by_user = {r["assigned_to"]: r for r in rows}
    ann_row, abe_row = by_user[str(p["ann"].id)], by_user[str(p["abe"].id)]

    # an employee updates only their own copy - and may not ask for the whole group
    await _logout(client)
    ann_headers = await _as(client, "ST-ANN")
    mine = await client.patch(
        f"/api/v1/tasks/{ann_row['id']}", json={"status": "in_progress"}, headers=ann_headers
    )
    assert mine.status_code == 200
    forbidden = await client.patch(
        f"/api/v1/tasks/{ann_row['id']}",
        json={"status": "completed", "apply_to_group": True},
        headers=ann_headers,
    )
    assert forbidden.status_code == 403
    assert (await client.get(f"/api/v1/tasks/{abe_row['id']}")).status_code in (403, 404)

    # the manager decides for everyone
    await _logout(client)
    headers = await _as(client, "ST-MA")
    only_one = await client.patch(
        f"/api/v1/tasks/{ann_row['id']}", json={"priority": "urgent"}, headers=headers
    )
    assert only_one.status_code == 200
    assert (await client.get(f"/api/v1/tasks/{abe_row['id']}")).json()["priority"] == "medium"
    everyone = await client.patch(
        f"/api/v1/tasks/{ann_row['id']}",
        json={"status": "completed", "apply_to_group": True},
        headers=headers,
    )
    assert everyone.status_code == 200
    assert (await client.get(f"/api/v1/tasks/{abe_row['id']}")).json()["status"] == "completed"


async def test_unassigned_tasks_do_not_break_reports_or_the_calendar(client, db_session):
    p = await _org(db_session)
    headers = await _as(client, "ST-MA")
    await client.post(
        "/api/v1/tasks/bulk",
        json={"tasks": [{"title": "Pending", "task_date": "2026-03-10"}]},
        headers=headers,
    )
    await _logout(client)
    await _as(client, "ST-OWN")
    assert (await client.get("/api/v1/reports/workload")).status_code == 200
    report = (await client.get("/api/v1/reports/tasks")).json()
    assert report["total"] == 1  # pending work is counted for the Owner
    calendar = await client.get("/api/v1/calendar?start_date=2026-03-01&end_date=2026-03-31")
    assert calendar.status_code == 200
    assert p["owner"].id and not calendar.json()["items"]  # nobody to show it under
