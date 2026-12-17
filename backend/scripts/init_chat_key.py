import asyncio

from app.services.chat_key_service import load_key


if __name__ == "__main__":
    asyncio.run(load_key(initialize=True))
    print("Deployment key verified")
