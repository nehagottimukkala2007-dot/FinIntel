from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field
from app.api.email_auth import send_link
from app.api.ownership import limit, strong, audit, role, admin_email
from app.models.analyst_request import AnalystRequest, AnalystRequestHistory
from app.models.ownership import AuditLog
from app.models.role import Role
from app.models.user import User
from app.models.user_role import UserRole
from app.security.dependencies import get_db
from app.security.password import hash_password, verify_password
from app.security.roles import require_roles
from app.services.mailer import send_mail

router = APIRouter(prefix="/api/v1", tags=["Analyst requests"])

class AccessRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    phone: str = Field(pattern=r"^\+?[0-9 ()-]{7,20}$")
    organization: str = Field(min_length=2, max_length=150)
    designation: str = Field(min_length=2, max_length=100)
    reason: str = Field(min_length=10, max_length=2000)
    password: str = Field(max_length=128)
    confirm_password: str
    accept_terms: bool

def resubmit(db, user, data, details):
    """Only a rejected analyst applicant, proving ownership with the account password, may apply again."""
    limit(f"reapply:{user.id}")
    analyst = db.query(UserRole).join(Role, Role.id == UserRole.role_id).filter(
        UserRole.user_id == user.id, Role.name == "analyst").first()
    if not analyst or not verify_password(data.password, user.hashed_password):
        raise HTTPException(409, "An account or request already exists for this email. To apply again after a rejection, "
                                 "use your original password (or Forgot password).")
    if user.approval_status == "pending":
        raise HTTPException(409, "Your analyst request is already pending")
    if user.approval_status != "rejected":
        raise HTTPException(409, "Your analyst account is already approved")
    current = db.get(AnalystRequest, user.id)
    if current:
        decision = db.query(AuditLog).filter(AuditLog.action == "analyst_rejected", AuditLog.target == user.email
                                             ).order_by(AuditLog.created_at.desc()).first()
        db.add(AnalystRequestHistory(user_id=user.id, submitted_at=current.created_at,
                                     rejected_at=decision.created_at if decision else None,
                                     **{k: getattr(current, k) for k in details}))
        for key, value in details.items():
            setattr(current, key, value)
        current.created_at = datetime.now(timezone.utc)
    else:  # originally registered by invitation
        db.add(AnalystRequest(user_id=user.id, **details))
    user.full_name = data.full_name.strip()
    user.approval_status = "pending"
    user.is_active = user.is_verified = False
    user.email_verified_at = None  # every new application is verified again
    audit(db, user.email, "analyst_access_resubmitted", user.email)

def history(db, user_id):
    rows = db.query(AnalystRequestHistory).filter(AnalystRequestHistory.user_id == user_id
                                                  ).order_by(AnalystRequestHistory.submitted_at)
    return "; ".join(f"{r.submitted_at:%d %b %Y}: {r.organization}, {r.designation}, reason: {r.reason} "
                     f"(rejected{f' {r.rejected_at:%d %b %Y}' if r.rejected_at else ''})" for r in rows) or "None"

@router.post("/access-requests/analyst", status_code=201)
def submit(data: AccessRequest, request: Request, db=Depends(get_db)):
    limit(f"request:{request.client.host}")
    if not data.accept_terms or data.password != data.confirm_password:
        raise HTTPException(400, "Accept the terms and enter matching passwords")
    email = data.email.lower()
    details = data.model_dump(include={"phone", "organization", "designation", "reason"})
    user = db.query(User).filter(User.email == email).with_for_update().first()
    if user:
        resubmit(db, user, data, details)
    else:
        strong(data.password)
        user = User(full_name=data.full_name.strip(), email=email, hashed_password=hash_password(data.password),
                    is_active=False, approval_status="pending")
        db.add(user)
        db.flush()
        db.add(UserRole(user_id=user.id, role_id=role(db, "analyst").id))
        db.add(AnalystRequest(user_id=user.id, **details))
        audit(db, email, "analyst_access_requested", email)
    db.commit()
    verify = send_link(db, user, "verify")
    ack = send_mail(email, "FinIntel: analyst request received", "Your request is pending. Verify your email; an administrator will then review it.")
    admin = admin_email(db)
    if admin:
        send_mail(admin, "FinIntel: new analyst access request", f"{user.full_name} ({email}) requested analyst access.")
    return {"message": "Request submitted and pending approval. " + ("Check your email to verify your address." if verify and ack
            else "Email could not be sent; sign in later to receive a new verification link.")}

@router.get("/admin/analyst-requests")
def listing(status: str = "", q: str = "", db=Depends(get_db), admin=Depends(require_roles("admin"))):
    query = db.query(User, AnalystRequest).join(AnalystRequest, AnalystRequest.user_id == User.id)
    if status:
        query = query.filter(User.approval_status == status)
    if q:
        query = query.filter(User.full_name.ilike(f"%{q}%") | User.email.ilike(f"%{q}%"))
    return [{"id": str(u.id), "full_name": u.full_name, "email": u.email, "verified": bool(u.email_verified_at),
             "status": u.approval_status, "phone": r.phone, "organization": r.organization,
             "designation": r.designation, "reason": r.reason, "created_at": r.created_at, "history": history(db, u.id)}
            for u, r in query.order_by(AnalystRequest.created_at.desc()).all()]
