import hashlib, os, secrets, smtplib, time
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field
from app.models.email_token import EmailToken
from app.models.ownership import OwnershipTransfer as T, AuditLog
from app.models.role import Role
from app.models.user import User
from app.models.user_role import UserRole
from app.security.dependencies import get_db, get_current_user
from app.security.password import hash_password, verify_password
from app.security.roles import require_roles
from app.services.mailer import send_mail

router = APIRouter(prefix="/api/v1", tags=["Ownership"])
admin_only = require_roles("admin")
OPEN = ("pending", "accepted")
hits = {}

class Start(BaseModel):
    email: EmailStr
    reason: str = Field(min_length=10, max_length=1000)
    password: str

class Accept(BaseModel):
    token: str
    password: str = Field(max_length=128)

class Confirm(BaseModel):
    password: str
    previous_role: str = Field("analyst", pattern="^(citizen|analyst)$")

class Change(BaseModel):
    current_password: str
    new_password: str = Field(max_length=128)

def limit(key):
    now = time.time()
    hits[key] = [t for t in hits.get(key, []) if now - t < 900] + [now]
    if len(hits[key]) > 5:
        raise HTTPException(429, "Too many attempts. Try again in 15 minutes")

def audit(db, actor, action, target=None, detail=None, outcome="success"):
    db.add(AuditLog(actor=actor, action=action, target=target, detail=detail, outcome=outcome))

def strong(p):
    if len(p) < 12 or not (any(map(str.islower, p)) and any(map(str.isupper, p)) and any(map(str.isdigit, p))):
        raise HTTPException(400, "Use 12+ characters with upper case, lower case and a digit")

def revoke_links(db, user_id):
    """Voids every unused emailed link, e.g. after a password or email change. The caller commits."""
    db.query(EmailToken).filter(EmailToken.user_id == user_id, EmailToken.used_at.is_(None)).update(
        {"used_at": datetime.now(timezone.utc)})

def admin_email(db):
    row = db.query(User.email).join(UserRole, UserRole.user_id == User.id).join(Role, Role.id == UserRole.role_id).filter(Role.name == "admin").first()
    return row[0] if row else None

def check(user, password):
    limit(f"pw:{user.id}")
    if not verify_password(password, user.hashed_password):
        raise HTTPException(400, "Password is incorrect")

def role(db, name):
    r = db.query(Role).filter(Role.name == name).with_for_update().first()
    if not r:
        r = Role(name=name)
        db.add(r)
        db.flush()
    return r

def swap(db, new, keep):
    """Move ownership inside the caller's transaction. The locked role row serialises callers."""
    admin = role(db, "admin")
    old = db.query(User).join(UserRole, UserRole.user_id == User.id).filter(UserRole.role_id == admin.id).first()
    if old and old.id == new.id:
        raise HTTPException(409, "Successor is already the Main Administrator")
    ids = [new.id] + ([old.id] if old else [])
    db.query(UserRole).filter(UserRole.user_id.in_(ids)).delete(synchronize_session=False)
    if old:
        db.add(UserRole(user_id=old.id, role_id=role(db, keep).id))
        old.token_version += 1
    db.add(UserRole(user_id=new.id, role_id=admin.id))
    new.token_version += 1
    db.flush()
    return old

def eligible(u):
    return u.is_active and u.approval_status == "approved"

def expire(db, t):
    if t.status in OPEN and t.expires_at <= datetime.now(timezone.utc):
        t.status = "expired"
        audit(db, "system", "transfer_expired", t.email)
        db.commit()

@router.get("/admin/audit-logs")
def audit_logs(q: str = "", page: int = 1, db=Depends(get_db), me=Depends(admin_only)):
    query = db.query(AuditLog)
    if q:
        query = query.filter(AuditLog.actor.ilike(f"%{q}%") | AuditLog.action.ilike(f"%{q}%"))
    rows = query.order_by(AuditLog.created_at.desc()).offset((max(page, 1) - 1) * 25).limit(25).all()
    return {"total": query.count(), "items": [{k: getattr(a, k) for k in ("created_at", "actor", "action", "target", "outcome")} for a in rows]}

@router.get("/admin/ownership")
def overview(db=Depends(get_db), me=Depends(admin_only)):
    rows = db.query(T).order_by(T.created_at.desc()).limit(20).all()
    for t in rows:
        expire(db, t)
    logs = db.query(AuditLog).order_by(AuditLog.created_at.desc()).limit(50).all()
    return {
        "admin": {k: getattr(me, k) for k in ("full_name", "email", "is_active", "created_at", "last_login_at")},
        "transfers": [{k: getattr(t, k) for k in ("id", "full_name", "email", "reason", "status", "expires_at")} for t in rows],
        "audit": [{k: getattr(a, k) for k in ("id", "created_at", "actor", "action", "target", "outcome", "detail")} for a in logs],
    }

@router.post("/admin/ownership/transfers", status_code=201)
def start(data: Start, db=Depends(get_db), me=Depends(admin_only)):
    check(me, data.password)
    role(db, "admin")
    email = data.email.lower()
    for t in db.query(T).filter(T.status.in_(OPEN)).all():
        expire(db, t)
    if db.query(T).filter(T.status.in_(OPEN)).first():
        raise HTTPException(409, "A transfer is already open. Cancel it first")
    u = db.query(User).filter(User.email == email).first()
    if email == me.email or not u or not eligible(u) or not u.email_verified_at:
        raise HTTPException(409, "The successor must be an existing, active, verified account")
    host = os.getenv("SMTP_HOST")
    if not host:
        raise HTTPException(503, "Email (SMTP) must be configured to verify the successor")
    token = secrets.token_urlsafe(32)
    hours = int(os.getenv("TRANSFER_INVITE_HOURS", "24"))
    db.add(T(from_user_id=me.id, full_name=u.full_name, email=email, reason=data.reason,
             token_hash=hashlib.sha256(token.encode()).hexdigest(),
             expires_at=datetime.now(timezone.utc) + timedelta(hours=hours)))
    audit(db, me.email, "transfer_initiated", email, data.reason)
    url = os.getenv("FRONTEND_URL", "http://127.0.0.1:5500/index.html")
    if not send_mail(email, "FinIntel ownership transfer", f"Accept Main Administrator ownership within {hours} hours:\n{url}#transfer={token}"):
        db.rollback()
        raise HTTPException(503, "The invitation email could not be sent")
    audit(db, me.email, "successor_invitation_issued", email)
    db.commit()
    return {"message": "Invitation accepted by the mail server"}

@router.post("/ownership/accept")
def accept(data: Accept, request: Request, db=Depends(get_db)):
    limit(f"ip:{request.client.host}")
    t = db.query(T).filter(T.token_hash == hashlib.sha256(data.token.encode()).hexdigest()).with_for_update().first()
    if t:
        expire(db, t)
    if not t or t.status != "pending":
        raise HTTPException(400, "Invalid, expired or already used invitation")
    u = db.query(User).filter(User.email == t.email).first()
    if not u or not eligible(u):
        raise HTTPException(409, "Account is not eligible")
    check(u, data.password)
    u.is_verified = True
    u.email_verified_at = u.email_verified_at or datetime.now(timezone.utc)
    t.to_user_id, t.status = u.id, "accepted"
    t.expires_at = datetime.now(timezone.utc) + timedelta(hours=24)
    audit(db, u.email, "successor_accepted", u.email)
    db.commit()
    notify(db, t.from_user_id, "Successor accepted", f"{u.email} accepted. Sign in and confirm the transfer under Settings.")
    return {"message": "Accepted. The current administrator must now confirm."}

def notify(db, user_id, subject, body):
    u = db.query(User).filter(User.id == user_id).first()
    if u:
        send_mail(u.email, "FinIntel: " + subject, body)

@router.post("/ownership/decline")
def decline(data: Accept, request: Request, db=Depends(get_db)):
    limit(f"ip:{request.client.host}")
    t = db.query(T).filter(T.token_hash == hashlib.sha256(data.token.encode()).hexdigest()).with_for_update().first()
    if t:
        expire(db, t)
    u = db.query(User).filter(User.email == t.email).first() if t else None
    if not t or t.status != "pending" or not u:
        raise HTTPException(400, "Invalid, expired or already used invitation")
    check(u, data.password)
    t.status = "declined"
    audit(db, u.email, "successor_declined", u.email)
    db.commit()
    notify(db, t.from_user_id, "Successor declined", f"{u.email} declined the ownership transfer.")
    return {"message": "Transfer declined."}

def open_transfer(db, tid):
    t = db.query(T).filter(T.id == tid).with_for_update().first()
    if t:
        expire(db, t)
    if not t or t.status not in OPEN:
        raise HTTPException(409, "Transfer is not open")
    return t

@router.post("/admin/ownership/transfers/{tid}/confirm")
def confirm(tid: UUID, data: Confirm, db=Depends(get_db), me=Depends(admin_only)):
    check(me, data.password)
    role(db, "admin")
    db.refresh(me)
    admin_only(me, db)
    t = open_transfer(db, tid)
    u = db.query(User).filter(User.id == t.to_user_id).first()
    if t.status != "accepted" or t.from_user_id != me.id or not u or not eligible(u):
        raise HTTPException(409, "The successor has not accepted or is not eligible")
    audit(db, me.email, "transfer_approved", u.email, t.reason)
    swap(db, u, data.previous_role)
    t.status = "completed"
    for action in ("previous_admin_revoked", "sessions_invalidated", "transfer_completed"):
        audit(db, me.email, action, me.email if action != "transfer_completed" else u.email)
    db.commit()
    for address in (u.email, me.email):
        send_mail(address, "FinIntel ownership transferred", f"Main Administrator ownership moved to {u.email}.")
    return {"message": "Ownership transferred. Sign in again."}

@router.post("/admin/ownership/transfers/{tid}/cancel")
def cancel(tid: UUID, db=Depends(get_db), me=Depends(admin_only)):
    t = open_transfer(db, tid)
    t.status = "cancelled"
    audit(db, me.email, "transfer_rejected", t.email)
    db.commit()
    return {"message": "Transfer cancelled"}

@router.post("/admin/change-password")
def change_password(data: Change, db=Depends(get_db), me=Depends(get_current_user)):
    check(me, data.current_password)
    strong(data.new_password)
    me.hashed_password = hash_password(data.new_password)
    me.token_version += 1
    revoke_links(db, me.id)
    audit(db, me.email, "password_changed", me.email)
    db.commit()
    send_mail(me.email, "FinIntel: password changed", "Your password was changed. If this was not you, reset it now.")
    return {"message": "Password changed. Sign in again."}
