"""Tasks that belong to a project or a service call, and "assign once" (migration 0022).

Requires a real database with migrations applied - see tests/conftest.py.
"""

from tests.conftest import login, make_user, requires_db

pytestmark = requires_db

PASSWORD = "InitialPass123!"


async def _org(db_session):
    owner = await make_user(db_session, employee_code="LK-OWN", name="Olivia", role="owner")
    mgr_a = await make_user(
        db_session, employee_code="LK-MA", name="Meera", role="manager", manager_id=owner.id
    )
    mgr_b = await make_user(
        db_session, employee_code="LK-MB", name="Bharat", role="manager", manager_id=owner.id
    )
    ann = await make_user(
        db_session, employee_code="LK-ANN", name="Ann", role="employee", manager_id=mgr_a.id
    )
    abe = await make_user(
        db_session, employee_code="LK-ABE", name="Abe", role="employee", manager_id=mgr_a.id
    )
    return {"owner": owner, "mgr_a": mgr_a, "mgr_b": mgr_b, "ann": ann, "abe": abe}


async def _as(client, code):
    return await login(client, employee_code=code, password=PASSWORD)


async def _logout(client):
    await client.post(
        "/api/v1/auth/logout", headers={"X-CSRF-Token": client.cookies.get("csrf_token")}
    )


async def _project(client, headers, name="Line 3"):
    return (await client.post("/api/v1/projects", json={"name": name}, headers=headers)).json()[
        "id"
    ]


async def _call(client, headers, code="LK-SC1"):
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


async def test_a_project_task_makes_the_person_a_member_once(client, db_session):
    p = await _org(db_session)
    headers = await _as(client, "LK-MA")
    project_id = await _project(client, headers)
    response = await client.post(
        "/api/v1/tasks/bulk",
        json={
            "tasks": [
                {"title": "Pour", "project_id": project_id, "assignee_ids": [str(p["ann"].id)]},
                {
                    "title": "Wire",
                    "project_id": project_id,
                    "assignee_ids": [str(p["ann"].id), str(p["abe"].id)],
                },
            ]
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    members = (await client.get(f"/api/v1/projects/{project_id}/members")).json()
    assert sorted(m["user_id"] for m in members) == sorted([str(p["ann"].id), str(p["abe"].id)])

    # the employee can now open the project, and sees only their own tasks in it
    await _logout(client)
    await _as(client, "LK-ANN")
    assert (await client.get(f"/api/v1/projects/{project_id}")).status_code == 200
    mine = (await client.get(f"/api/v1/tasks?project_id={project_id}")).json()
    assert sorted(t["title"] for t in mine["items"]) == ["Pour", "Wire"]


async def test_a_project_the_manager_cannot_see_is_refused_as_before(client, db_session):
    p = await _org(db_session)
    other = await _as(client, "LK-MB")
    project_id = await _project(client, other, "Bharat's project")
    await _logout(client)
    headers = await _as(client, "LK-MA")
    response = await client.post(
        "/api/v1/tasks/bulk",
        json={
            "tasks": [
                {"title": "Help", "project_id": project_id, "assignee_ids": [str(p["ann"].id)]}
            ]
        },
        headers=headers,
    )
    assert response.status_code == 422  # not a project she can see: nothing is created
    assert (await client.get("/api/v1/tasks")).json()["total"] == 0


async def test_a_service_call_task_assigns_the_person_to_the_call_once(client, db_session):
    p = await _org(db_session)
    headers = await _as(client, "LK-MA")
    call_id = await _call(client, headers)
    body = {
        "tasks": [
            {
                "title": "Order bearings",
                "service_call_id": call_id,
                "assignee_ids": [str(p["ann"].id)],
            },
            {
                "title": "Fit bearings",
                "service_call_id": call_id,
                "assignee_ids": [str(p["ann"].id)],
            },
        ]
    }
    assert (await client.post("/api/v1/tasks/bulk", json=body, headers=headers)).status_code == 201
    assignments = (await client.get(f"/api/v1/service-calls/{call_id}/assignments")).json()
    assert [a["employee_id"] for a in assignments if a["is_active"]] == [str(p["ann"].id)]
    listed = (await client.get(f"/api/v1/tasks?service_call_id={call_id}")).json()
    assert listed["total"] == 2 and listed["items"][0]["service_call_id"] == call_id

    await _logout(client)
    await _as(client, "LK-ANN")
    assert (
        await client.get(f"/api/v1/service-calls/{call_id}")
    ).status_code == 200  # she can open it


async def test_a_task_cannot_belong_to_both_and_other_branches_cannot_add_to_a_call(
    client, db_session
):
    p = await _org(db_session)
    headers = await _as(client, "LK-MA")
    project_id = await _project(client, headers)
    call_id = await _call(client, headers)
    both = {"tasks": [{"title": "x", "project_id": project_id, "service_call_id": call_id}]}
    assert (await client.post("/api/v1/tasks/bulk", json=both, headers=headers)).status_code == 422
    missing = {"tasks": [{"title": "x", "service_call_id": "00000000-0000-0000-0000-000000000000"}]}
    assert (
        await client.post("/api/v1/tasks/bulk", json=missing, headers=headers)
    ).status_code == 422

    await _logout(client)
    headers = await _as(client, "LK-MB")
    other = {"tasks": [{"title": "Sneaky", "service_call_id": call_id}]}
    assert (await client.post("/api/v1/tasks/bulk", json=other, headers=headers)).status_code in (
        403,
        404,
        422,
    )
    assert p["owner"].id


async def test_moving_a_task_between_a_project_and_a_call_keeps_one_link(client, db_session):
    p = await _org(db_session)
    headers = await _as(client, "LK-MA")
    project_id = await _project(client, headers)
    call_id = await _call(client, headers)
    task = (
        await client.post(
            "/api/v1/tasks/bulk",
            json={
                "tasks": [
                    {
                        "title": "Move me",
                        "project_id": project_id,
                        "assignee_ids": [str(p["abe"].id)],
                    }
                ]
            },
            headers=headers,
        )
    ).json()["items"][0]
    moved = await client.patch(
        f"/api/v1/tasks/{task['id']}", json={"service_call_id": call_id}, headers=headers
    )
    assert moved.status_code == 200
    assert moved.json()["service_call_id"] == call_id and moved.json()["project_id"] is None
    back = await client.patch(
        f"/api/v1/tasks/{task['id']}", json={"project_id": project_id}, headers=headers
    )
    assert back.json()["project_id"] == project_id and back.json()["service_call_id"] is None
