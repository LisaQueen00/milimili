import asyncio

from app.messaging.service import message_service


async def cleanup_loop(
    interval: float = 30,
) -> None:
    while True:
        await asyncio.sleep(interval)

        message_service.cleanup()