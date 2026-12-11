from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from app.core.dependencies import (
    get_authenticated_user,
    require_permission,
)
from app.models.user import User


app = FastAPI()


@app.get("/test-permission")
async def test_permission(
    user: User = Depends(require_permission("user:create")),
):
    return {"username": user.username, "role": user.role}


def fake_user(role: str):
    async def dependency():
        return User(
            username="test_user",
            display_name="Test",
            password_hash="unused",
            role=role,
            status="active",
        )

    return dependency


with TestClient(app) as client:
    # 未登录
    response = client.get("/test-permission")
    print("Anonymous:", response.status_code)

    # 模拟不同角色
    for role in ("member", "operator", "super_admin"):
        app.dependency_overrides[get_authenticated_user] = fake_user(role)

        response = client.get("/test-permission")
        print(role, response.status_code)

    app.dependency_overrides.clear()