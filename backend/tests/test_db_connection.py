import os

from dotenv import load_dotenv
from sqlalchemy import create_engine, text
from pathlib import Path

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

database_url = os.environ["DATABASE_URL"]

engine = create_engine(database_url)

with engine.connect() as connection:
    result = connection.execute(text("SELECT 1"))
    print("Database result:", result.scalar_one())

engine.dispose()