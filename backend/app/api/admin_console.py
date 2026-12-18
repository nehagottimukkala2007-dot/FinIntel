import os
from datetime import date, datetime, timezone
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func, text
from app.api.analyst_requests import history
from app.api.ownership import audit
from app.models.analyst_invite import AnalystInvite
from app.models.analyst_request import AnalystRequest
from app.models.fraud_report import FraudReport
from app.models.ownership import AuditLog
from app.models.role import Role
from app.models.user import User
from app.models.user_role import UserRole
from app.security.dependencies import get_db
from app.security.roles import require_roles

router = APIRouter(prefix="/api/v1/admin", tags=["Admin console"])
admin_only = require_roles("admin")

def with_role(db, name):
    return db.query(User).join(UserRole, UserRole.user_id == User.id).join(Role, Role.id == UserRole.role_id).filter(Role.name == name)

def event(a):
    return {k: getattr(a, k) for k in ("id", "created_at", "actor", "action", "target", "outcome", "detail")}

@router.get("/overview")
def overview(db=Depends(get_db), me=Depends(admin_only)):
    analysts = with_role(db, "analyst")
    return {"citizens": with_role(db, "citizen").count(), "analysts": analysts.count(),
            "pending": analysts.filter(User.approval_status == "pending").count(),
            "approved": analysts.filter(User.approval_status == "approved").count(),
            "reports": db.query(FraudReport).count(),
            "by_status": dict(db.query(FraudReport.status, func.count()).group_by(FraudReport.status).all()),
            "recent": [event(a) for a in db.query(AuditLog).order_by(AuditLog.created_at.desc()).limit(8)]}

@router.get("/profile")
def profile(me=Depends(admin_only)):
    return {"name": me.full_name, "email": me.email, "role": "Main Administrator", "created_at": me.created_at,
            "email_verified": bool(me.email_verified_at), "active": me.is_active, "last_login_at": me.last_login_at}

@router.get("/platform")
def platform(request: Request, db=Depends(get_db), me=Depends(admin_only)):
    return {"application": request.app.title, "version": request.app.version, "api": "Online",
            "database": "Connected" if db.execute(text("SELECT 1")).scalar() == 1 else "Unavailable",
            "schema_revision": db.execute(text("SELECT version_num FROM alembic_version")).scalar(),
            "email_service": "Configured" if os.getenv("SMTP_HOST") else "Not configured",
            "emergency_recovery": "Configured" if os.getenv("RECOVERY_KEY_HASH_1") and os.getenv("RECOVERY_KEY_HASH_2") else "Not configured",
            "verification_link_hours": int(os.getenv("EMAIL_TOKEN_HOURS", "24")),
            "transfer_link_hours": int(os.getenv("TRANSFER_INVITE_HOURS", "24"))}

@router.get("/directory")
def directory(db=Depends(get_db), me=Depends(admin_only)):
    decided = {(a.target, a.action): a.created_at for a in db.query(AuditLog).filter(
        AuditLog.action.in_(["analyst_approved", "analyst_rejected"])).order_by(AuditLog.created_at)}
    extra = {r.user_id: r for r in db.query(AnalystRequest)}
    out = []
    for u in with_role(db, "analyst").order_by(User.created_at.desc()):
        r = extra.get(u.id)
        out.append({"id": str(u.id), "name": u.full_name, "email": u.email, "status": u.approval_status,
                    "account": "active" if u.is_active else "inactive", "verified": "Verified" if u.email_verified_at else "Unverified",
                    "registered": u.created_at, "applied": getattr(r, "created_at", None), "previous_requests": history(db, u.id), "decided": decided.get((u.email, f"analyst_{u.approval_status}")),
                    **{k: getattr(r, k, None) for k in ("organization", "designation", "phone", "reason")}})
    return out

@router.get("/audit-events")
def events(action: str = "", result: str = "", start: date | None = None, end: date | None = None,
           db=Depends(get_db), me=Depends(admin_only)):
    q = db.query(AuditLog)
    if action:
        q = q.filter(AuditLog.action == action)
    if result:
        q = q.filter(AuditLog.outcome == result)
    if start:
        q = q.filter(func.date(AuditLog.created_at) >= start)
    if end:
        q = q.filter(func.date(AuditLog.created_at) <= end)
    roles = dict(db.query(User.email, Role.name).join(UserRole, UserRole.user_id == User.id).join(Role, Role.id == UserRole.role_id).all())
    return {"actions": sorted(a for (a,) in db.query(AuditLog.action).distinct()),
            "items": [{**event(a), "role": roles.get(a.actor, "—")} for a in q.order_by(AuditLog.created_at.desc()).limit(1000)]}

@router.delete("/analyst-invitations/{invite_id}")
def revoke(invite_id: UUID, db=Depends(get_db), me=Depends(admin_only)):
    i = db.query(AnalystInvite).filter(AnalystInvite.id == invite_id).with_for_update().first()
    if not i or i.is_used or i.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(409, "Only a pending invitation can be revoked")
    i.expires_at = datetime(1970, 1, 1, tzinfo=timezone.utc)  # marks it revoked
    audit(db, me.email, "invitation_revoked", i.email)
    db.commit()
    return {"message": "Invitation revoked"}
