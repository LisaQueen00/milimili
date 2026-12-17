"""Probe an existing M6.3 membership and credential during isolated upgrades."""
import asyncio
import os
import sys

from sqlalchemy import text
from app.db.session import AsyncSessionLocal, engine


async def main() -> None:
    assert os.environ["M64_TEST_ADDR"].startswith("127.0.0.1:")
    async with AsyncSessionLocal.begin() as db:
        if sys.argv[1] == "seed":
            for sql in (
                "INSERT INTO role_permissions VALUES ('member','[]')",
                """INSERT INTO users(id,username,display_name,password_hash,role,status)
                   VALUES(gen_random_uuid(),'legacy','legacy','disabled','member','active')""",
                """INSERT INTO sessions(id,user_id,token_hash,client_type,expires_at)
                   SELECT gen_random_uuid(),id,decode(repeat('00',32),'hex'),'web',
                   now()+interval '1 day' FROM users""",
                """INSERT INTO conversations(id,type,name,created_by,status)
                   SELECT gen_random_uuid(),'group','legacy',id,'active' FROM users""",
                "INSERT INTO conversation_members(conversation_id,user_id) SELECT id,created_by FROM conversations",
            ):
                await db.execute(text(sql))
        else:
            assert await db.scalar(text("""
                SELECT count(*) = 1 FROM users u JOIN sessions s ON s.user_id=u.id
                JOIN conversation_members m ON m.user_id=u.id
                JOIN conversations c ON c.id=m.conversation_id
                WHERE u.username='legacy' AND s.revoked_at IS NOT NULL
                AND s.device_id IS NULL AND c.last_sequence=0 AND m.membership_id IS NOT NULL
            """))
            print("PASS existing M6.3 user, revoked legacy session and preserved group")


if __name__ == "__main__":
    asyncio.run(main())
