from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, MagicMock, patch

from scripts import create_member


class AdminOriginTests(IsolatedAsyncioTestCase):
    def test_allowed(self):
        for origin in ("http://localhost:8000", "http://127.0.0.1",
                       "http://[::1]:8000", "https://example.org:8443"):
            self.assertEqual(create_member.validate_server(origin + "/"), origin)

    def test_invalid(self):
        for value in ("http://example.org", "http://localhost.example.org",
                      "http://127.1", "http://0.0.0.0", "http://[::]",
                      "https://user:pass@example.org", "http://localhost@host",
                      "https://host:0", "https://host:65536", "https://host:",
                      "https://host/path", "https://host?x", "https://host#x",
                      "http://localhost\\other", "https://host\n", "ftp://localhost"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                create_member.validate_server(value)

    @patch.dict("os.environ", MILIMILI_BASE_URL="http://example.org")
    @patch("builtins.input")
    async def test_early_exit(self, prompt):
        with self.assertRaises(SystemExit):
            await create_member.main()
        prompt.assert_not_called()

    @patch.dict("os.environ", MILIMILI_BASE_URL="https://example.org")
    @patch("builtins.print")
    @patch("builtins.input", return_value="fixture")
    @patch("scripts.create_member.getpass", return_value="temporary fixture")
    @patch("scripts.create_member.aiohttp.ClientSession")
    async def test_redirects_disabled(self, session, *_):
        post = MagicMock()
        session.return_value.__aenter__.return_value.post = post
        response = post.return_value.__aenter__.return_value
        response.status = 302
        response.json = AsyncMock()
        await create_member.main()
        post.assert_called_once()
        self.assertIs(post.call_args.kwargs["allow_redirects"], False)
        response.json.assert_not_awaited()
