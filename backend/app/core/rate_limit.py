import asyncio
import time
from collections import deque


class SlidingWindowRateLimiter:
    def __init__(
        self,
        max_attempts: int,
        window_seconds: float,
        max_keys: int = 10_000,
        cleanup_interval: int = 100,
    ):
        if (
            max_attempts < 1
            or window_seconds <= 0
            or max_keys < 1
            or cleanup_interval < 1
        ):
            raise ValueError("Invalid rate limit configuration")

        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self.max_keys = max_keys
        self.cleanup_interval = cleanup_interval

        self.attempts: dict[str, deque[float]] = {}
        self.lock = asyncio.Lock()
        self.request_count = 0

    def _cleanup(self, now: float) -> None:
        expired_keys = []

        for key, timestamps in self.attempts.items():
            while (
                timestamps
                and now - timestamps[0] >= self.window_seconds
            ):
                timestamps.popleft()

            if not timestamps:
                expired_keys.append(key)

        for key in expired_keys:
            del self.attempts[key]

    async def allow(self, key: str) -> bool:
        async with self.lock:
            now = time.monotonic()
            self.request_count += 1

            if self.request_count % self.cleanup_interval == 0:
                self._cleanup(now)

            timestamps = self.attempts.get(key)

            if timestamps is not None:
                while (
                    timestamps
                    and now - timestamps[0] >= self.window_seconds
                ):
                    timestamps.popleft()

                if not timestamps:
                    del self.attempts[key]
                    timestamps = None

            if timestamps is None:
                if len(self.attempts) >= self.max_keys:
                    # 达到容量上限时再清理一次
                    self._cleanup(now)

                if len(self.attempts) >= self.max_keys:
                    return False

                timestamps = deque()
                self.attempts[key] = timestamps

            if len(timestamps) >= self.max_attempts:
                return False

            timestamps.append(now)
            return True