"""Service report -> EOD entry, and the timelines of projects and service calls (migration 0023).

Requires a real database with migrations applied - see tests/conftest.py.
"""

from tests.conftest import login, make_user, requires_db

pytestmark = requires_db

PASSWORD = "InitialPass123!"


async def _org(db_session):
    owner = await make_user(db_session, employee_code="TL-OWN", name="Olivia", role="owner")
    mgr_a = await make_user(
        db_session, employee_code="TL-MA", name="Meera", role="manager", manager_id=owner.id
    )
    mgr_b = await make_user(
        db_session, employee_code="TL-MB", name="Bharat", role="manager", manager_id=owner.id
    )
    ann = await make_user(
        db_session, employee_code="TL-ANN", name="Ann", role="employee", manager_id=mgr_a.id
    )
    ben = await make_user(
        db_session, employee_code="TL-BEN", name="Ben", role="employee", manager_id=mgr_b.id
    )
    return {"owner": owner, "mgr_a": mgr_a, "mgr_b": mgr_b, "ann": ann, "ben": ben}


async def _as(client, code):
    return await login(client, employee_code=code, password=PASSWORD)


async def _logout(client):
    await client.post(
        "/api/v1/auth/logout", headers={"X-CSRF-Token": client.cookies.get("csrf_token")}
    )


async def _call(client, headers, code="TL-SC1"):
    customer = (
        await client.post(
            "/api/v1/customers",
            json={"customer_code": f"{code}-C", "name": "Acme"},
            headers=headers,
        )
    ).json()["id"]
    machine = (
        await client.post(
            "/api/v1/machines",
            json={"customer_id": customer, "machine_code": f"{code}-M"},
            headers=headers,
        )
    ).json()["id"]
    response = await client.post(
        "/api/v1/service-calls",
        json={
            "service_call_code": code,
            "customer_id": customer,
            "machine_id": machine,
            "contacted_at": "2026-09-25T10:00:00Z",
            "contact_method": "phone",
            "issue_reported": "Spindle vibrates",
            "service_type": "field_visit",
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _kinds(timeline):
    return [e["kind"] for e in timeline["events"]]


async def test_a_service_report_also_writes_the_employees_eod_entry(client, db_session):
    p = await _org(db_session)
    headers = await _as(client, "TL-MA")
    call_id = await _call(client, headers)
    await client.post(
        f"/api/v1/service-calls/{call_id}/assign",
        json={"employee_id": str(p["ann"].id)},
        headers=headers,
    )
    await _logout(client)
    ann = await _as(client, "TL-ANN")
    report = await client.post(
        f"/api/v1/service-calls/{call_id}/report",
        json={
            "work_performed": "Replaced bearings",
            "problem_found": "Worn bearing",
            "result": "Vibration gone",
            "pending_work": "Re-check next week",
        },
        headers=ann,
    )
    assert report.status_code == 201, report.text
    eods = (await client.get("/api/v1/eod")).json()["items"]
    assert len(eods) == 1  # written once, appears as an EOD entry
    eod = eods[0]
    assert eod["service_report_id"] == report.json()["id"] and eod["service_call_id"] == call_id
    assert (
        "Replaced bearings" in eod["work_completed"] and "Vibration gone" in eod["work_completed"]
    )
    assert eod["work_remaining"] == "Re-check next week" and "Worn bearing" in eod["issues"]
    assert "TL-SC1" in eod["notes"]

    # the manager sees it too, and a second report makes a second entry (one per report)
    await client.post(
        f"/api/v1/service-calls/{call_id}/report",
        json={"work_performed": "Follow-up"},
        headers=ann,
    )
    assert (await client.get("/api/v1/eod")).json()["total"] == 2
    await _logout(client)
    await _as(client, "TL-MA")
    assert (await client.get("/api/v1/eod")).json()["total"] == 2


async def test_the_project_timeline_tells_the_story_and_respects_who_may_see_what(
    client, db_session
):
    p = await _org(db_session)
    headers = await _as(client, "TL-MA")
    project_id = (
        await client.post("/api/v1/projects", json={"name": "Line 3"}, headers=headers)
    ).json()["id"]
    task = (
        await client.post(
            "/api/v1/tasks/bulk",
            json={
                "tasks": [
                    {
                        "title": "Wire panel",
                        "project_id": project_id,
                        "assignee_ids": [str(p["ann"].id)],
                    }
                ]
            },
            headers=headers,
        )
    ).json()["items"][0]
    await _logout(client)
    ann = await _as(client, "TL-ANN")
    await client.patch(f"/api/v1/tasks/{task['id']}", json={"status": "in_progress"}, headers=ann)
    await client.post(
        "/api/v1/eod",
        json={"report_date": "2026-03-05", "task_id": task["id"], "work_completed": "Wired it"},
        headers=ann,
    )
    mine = (await client.get(f"/api/v1/projects/{project_id}/timeline")).json()
    assert {"created", "task_created", "task_change", "eod"} <= set(_kinds(mine))

    await _logout(client)
    await _as(client, "TL-MA")
    timeline = (await client.get(f"/api/v1/projects/{project_id}/timeline")).json()
    created = next(e for e in timeline["events"] if e["kind"] == "task_created")
    assert created["task_title"] == "Wire panel" and created["people"] == [str(p["ann"].id)]
    change = next(e for e in timeline["events"] if e["kind"] == "task_change")
    assert (change["field"], change["old_value"], change["new_value"]) == (
        "status",
        "not_started",
        "in_progress",
    )
    assert timeline["events"] == sorted(timeline["events"], key=lambda e: e["at"], reverse=True)
    assert (timeline["hidden_tasks"], timeline["hidden_eods"]) == (0, 0)

    # another branch's manager cannot open it at all
    await _logout(client)
    await _as(client, "TL-MB")
    assert (await client.get(f"/api/v1/projects/{project_id}/timeline")).status_code in (403, 404)


async def test_the_timeline_says_how_much_is_out_of_sight_without_showing_it(client, db_session):
    p = await _org(db_session)
    headers = await _as(client, "TL-MA")
    project_id = (
        await client.post("/api/v1/projects", json={"name": "Shared line"}, headers=headers)
    ).json()["id"]
    await client.post(
        "/api/v1/tasks/bulk",
        json={
            "tasks": [
                {"title": "Mine", "project_id": project_id, "assignee_ids": [str(p["ann"].id)]}
            ]
        },
        headers=headers,
    )
    await _logout(client)
    owner = await _as(client, "TL-OWN")
    task = (
        await client.post(
            "/api/v1/tasks/bulk",
            json={
                "tasks": [
                    {
                        "title": "Other branch",
                        "project_id": project_id,
                        "assignee_ids": [str(p["ben"].id)],
                    }
                ]
            },
            headers=owner,
        )
    ).json()["items"][0]
    await _logout(client)
    ben = await _as(client, "TL-BEN")
    await client.post(
        "/api/v1/eod",
        json={
            "report_date": "2026-03-05",
            "task_id": task["id"],
            "work_completed": "Secret branch B work",
        },
        headers=ben,
    )

    await _logout(client)
    await _as(client, "TL-MA")
    seen = (await client.get(f"/api/v1/projects/{project_id}/timeline")).json()
    assert (seen["hidden_tasks"], seen["hidden_eods"]) == (1, 1)
    assert "Other branch" not in str(seen) and "Secret branch B work" not in str(seen)

    await _logout(client)
    await _as(client, "TL-OWN")
    everything = (await client.get(f"/api/v1/projects/{project_id}/timeline")).json()
    assert (everything["hidden_tasks"], everything["hidden_eods"]) == (0, 0)
    assert "Secret branch B work" in str(everything)


async def test_the_service_call_timeline_follows_the_whole_call(client, db_session):
    p = await _org(db_session)
    headers = await _as(client, "TL-MA")
    call_id = await _call(client, headers, "TL-SC2")
    await client.post(
        "/api/v1/tasks/bulk",
        json={
            "tasks": [
                {
                    "title": "Order bearings",
                    "service_call_id": call_id,
                    "assignee_ids": [str(p["ann"].id)],
                }
            ]
        },
        headers=headers,
    )
    await _logout(client)
    ann = await _as(client, "TL-ANN")
    await client.post(
        f"/api/v1/service-calls/{call_id}/visits",
        json={
            "visit_type": "field_visit",
            "visit_date": "2026-03-05",
            "work_performed": "Inspected",
        },
        headers=ann,
    )
    await client.post(
        f"/api/v1/service-calls/{call_id}/report", json={"work_performed": "Fixed it"}, headers=ann
    )
    own = (await client.get(f"/api/v1/service-calls/{call_id}/timeline")).json()
    assert {"created", "assigned", "visit", "service_report", "task_created", "eod"} <= set(
        _kinds(own)
    )

    await _logout(client)
    await _as(client, "TL-MA")
    timeline = (await client.get(f"/api/v1/service-calls/{call_id}/timeline")).json()
    assert {"service_report", "visit", "eod"} <= set(_kinds(timeline))

    await _logout(client)
    await _as(client, "TL-MB")
    assert (await client.get(f"/api/v1/service-calls/{call_id}/timeline")).status_code in (403, 404)
