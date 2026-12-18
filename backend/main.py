from app.api.admin import router as admin_router
from app.api.auth import router as auth_router
from app.api.citizen_reports import router as citizen_reports_router
from app.api.ownership import router as ownership_router
from app.api.account import router as account_router
from app.api.admin_console import router as console_router
from app.api.email_auth import router as email_router
from app.api.analyst_requests import router as analyst_request_router
from app.api.investigations import router as investigation_router
import logging
from fastapi.responses import JSONResponse
import os, subprocess, sys
from sqlalchemy.exc import OperationalError, ProgrammingError


def upgrade_database():
    """Apply pending (additive) migrations so the code and schema never drift apart."""
    here = os.path.dirname(os.path.abspath(__file__))
    run = subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=here, capture_output=True, text=True)
    if run.returncode:
        logging.getLogger("uvicorn.error").error("Database upgrade failed:\n%s", run.stderr[-2000:])


upgrade_database()
from fastapi import FastAPI, Depends
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from database import engine
from app.models.user import User
from app.security.dependencies import get_current_user, get_db
from app.models.role import Role
from app.models.user_role import UserRole


app = FastAPI(
    title="Financial Intelligence Platform",
    description="AI-powered Financial Intelligence and Fraud Prevention",
    version="1.0.0"
)

# Registered before CORS so error responses still carry CORS headers and the browser can read them.
@app.middleware("http")
async def readable_errors(request, call_next):
    try:
        return await call_next(request)
    except OperationalError:
        logging.getLogger("uvicorn.error").exception("Database unreachable")
        return JSONResponse({"detail": "The server cannot reach the database. Check that PostgreSQL is running."}, status_code=503)
    except ProgrammingError:
        logging.getLogger("uvicorn.error").exception("Database schema out of date")
        return JSONResponse({"detail": "The database update did not complete. The backend window shows why."}, status_code=500)
    except Exception:
        logging.getLogger("uvicorn.error").exception("Unhandled error")
        return JSONResponse({"detail": "Unexpected server error. The backend window shows the cause."}, status_code=500)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(127\.0\.0\.1|localhost):\d+",
    allow_origins=[
        "http://127.0.0.1:5500",
        "http://localhost:5500",
        "http://127.0.0.1:5501",
        "http://localhost:5501",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(auth_router)
app.include_router(admin_router)
app.include_router(citizen_reports_router)
app.include_router(ownership_router)
app.include_router(account_router)
app.include_router(console_router)
app.include_router(email_router)
app.include_router(analyst_request_router)
app.include_router(investigation_router)
@app.get("/")
def home():
    return {
        "message": "Financial Intelligence Platform Backend is Running!",
        "status": "success"
    }


@app.get("/health")
def health():
    return {"status": "healthy"}


@app.get("/db-health")
def database_health():
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))

        return {
            "database": "connected",
            "status": "success"
        }

    except Exception:
        return {
            "database": "disconnected",
            "status": "error"
        }


@app.get("/api/v1/auth/me")
def get_my_profile(
    current_user: User = Depends(get_current_user),
    db = Depends(get_db)
):
    roles = (
        db.query(Role.name)
        .join(UserRole, UserRole.role_id == Role.id)
        .filter(UserRole.user_id == current_user.id)
        .all()
    )
    return {
        "id": str(current_user.id),
        "full_name": current_user.full_name,
        "email": current_user.email,
        "roles": [role[0] for role in roles],
        "is_active": current_user.is_active,
        "is_verified": current_user.is_verified,
        "approval_status": current_user.approval_status
    }
