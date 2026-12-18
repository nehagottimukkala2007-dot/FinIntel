"""Run: python check_setup.py  (prints what would stop login or email; no secrets)."""
import os, smtplib
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import text
from database import engine

try:
    with engine.connect() as c:
        current = c.execute(text("SELECT version_num FROM alembic_version")).scalar()
        head = ScriptDirectory.from_config(Config("alembic.ini")).get_current_head()
        print("Database: connected.", "Schema up to date" if current == head else f"SCHEMA OUT OF DATE ({current}, need {head}): run alembic upgrade head")
        sql = "SELECT u.email, u.is_active, u.approval_status FROM users u JOIN user_roles x ON x.user_id=u.id JOIN roles r ON r.id=x.role_id WHERE r.name='admin'"
        print("Administrators (email, active, approval):", c.execute(text(sql)).all())
except Exception as e:
    print("Database problem:", type(e).__name__, str(e).splitlines()[0])
try:
    with smtplib.SMTP(os.environ["SMTP_HOST"], int(os.getenv("SMTP_PORT", "587")), timeout=10) as s:
        s.starttls()
        s.login(os.getenv("SMTP_USERNAME") or os.environ["SMTP_USER"], os.environ["SMTP_PASSWORD"])
    print("SMTP: login accepted")
except Exception as e:
    print("SMTP problem:", type(e).__name__)
