from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core import config
from app.core.dependencies import get_authenticated_session
from app.resources.avatars import LENGTH
from app.routers.resources import reader, router


class Avatars(TestCase):
    def test_lifecycle(self):
        app = FastAPI()
        app.include_router(router)
        user = uuid4()
        app.dependency_overrides[reader] = lambda: True
        app.dependency_overrides[get_authenticated_session] = lambda: SimpleNamespace(user_id=user)
        with TemporaryDirectory() as directory, patch.object(
            config, "RESOURCE_ROOT", str(Path(directory).resolve())
        ), TestClient(app) as client:
            mine = "/resources/avatars/me"
            url = f"/resources/avatars/{user}"
            headers = {"Content-Type": "application/octet-stream"}
            self.assertEqual(client.put(mine, content=b"<svg/>", headers=headers).status_code, 422)
            self.assertEqual(client.put(mine, content=bytes(LENGTH+1), headers=headers).status_code, 413)
            self.assertEqual(client.put(mine, content=bytes(LENGTH), headers=headers).status_code, 204)
            response = client.get(url)
            self.assertTrue(response.content.startswith(b"\x89PNG"))
            tag = {"If-None-Match": response.headers["ETag"]}
            self.assertEqual(client.get(url, headers=tag).status_code, 304)
            self.assertEqual(client.put(mine, content=b"a"*LENGTH, headers=headers).status_code, 204)
            self.assertEqual(client.get(url, headers=tag).status_code, 200)
            self.assertEqual(client.delete(mine).status_code, 204)
            self.assertEqual(client.get(url).status_code, 204)
            self.assertFalse(list((Path(directory)/"avatars").iterdir()))
