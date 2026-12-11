from fastapi.testclient import TestClient

from app.core.dependencies import get_authenticated_user
from app.models.user import User
from main import app


async def fake_member():
    return User(
        username="test_member",
        display_name="Test Member",
        password_hash="unused",
        role="member",
        status="active",
    )


def main():
    app.dependency_overrides[get_authenticated_user] = fake_member

    try:
        with TestClient(app) as client:
            response = client.post(
                "/users",
                json={
                    "username": "should_not_create",
                    "display_name": "Unauthorized Member",
                    "password": "not-a-real-password-123",
                },
            )

            print("Member create status:", response.status_code)
            print("Permission denied:", response.status_code == 403)

    finally:
        app.dependency_overrides.clear()


if __name__ == "__main__":
    main()