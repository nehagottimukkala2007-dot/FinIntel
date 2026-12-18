import hashlib, os, secrets, smtplib
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field
from app.api.ownership import limit, strong, check, audit, revoke_links, admin_email
from app.models.email_token import EmailToken as Token
from app.models.user import User
from app.security.dependencies import get_db
from app.security.roles import require_roles
from app.services.mailer import send_mail
from database import SessionLocal
from app.security.password import hash_password

router = APIRouter(prefix="/api/v1", tags=["Email verification"])

class Address(BaseModel):
    email: EmailStr

class TokenIn(BaseModel):
    token: str

class Reset(TokenIn):
    new_password: str = Field(max_length=128)

class NewEmail(BaseModel):
    new_email: EmailStr
    password: str

def send_link(db, user, purpose, new_email=None):
    """Replaces earlier unused links of the same purpose, then emails a new one."""
    now = datetime.now(timezone.utc)
    db.query(Token).filter(Token.user_id == user.id, Token.purpose == purpose, Token.used_at.is_(None)).update({"used_at": now})
    raw = secrets.token_urlsafe(32)
    hours = 1 if purpose == "reset" else int(os.getenv("EMAIL_TOKEN_HOURS", "24"))
    db.add(Token(user_id=user.id, purpose=purpose, new_email=new_email,
                 token_hash=hashlib.sha256(raw.encode()).hexdigest(), expires_at=now + timedelta(hours=hours)))
    db.commit()
    url = os.getenv("FRONTEND_URL", "http://127.0.0.1:5500/index.html")
    kind = purpose if purpose in ("reset", "delete") else "verify"
    return send_mail(new_email or user.email, "FinIntel: " + {"reset": "reset your password", "delete": "confirm account closure"}.get(kind, "verify your email"),
                     f"Open this single-use link within {hours} hour(s):\n{url}" + (f"#/forgot-password?token={raw}" if kind == "reset" else f"#{kind}={raw}"))

def consume(db, raw, purposes):
    t = db.query(Token).filter(Token.token_hash == hashlib.sha256(raw.encode()).hexdigest(),
                               Token.purpose.in_(purposes)).with_for_update().first()
    if not t or t.used_at or t.expires_at <= datetime.now(timezone.utc):
        next_step = ("Use Forgot password to get a new link." if "reset" in purposes
                     else "Request account deletion again from Settings." if "delete" in purposes
                     else "Sign in with your email and password to get a new verification link. For an email change, start it again in Settings.")
        raise HTTPException(400, "This link is invalid, expired or already used. " + next_step)
    t.used_at = datetime.now(timezone.utc)
    return t, db.query(User).filter(User.id == t.user_id).first()

def send_link_task(user_id, purpose):
    """Background tasks run after the request, so they open their own session."""
    with SessionLocal() as db:
        user = db.get(User, user_id)
        if user:
            send_link(db, user, purpose)

def mail_later(background, db, email, purpose, request):
    limit(f"{purpose}-ip:{request.client.host}")
    limit(f"{purpose}:{email.lower()}")
    user = db.query(User).filter(User.email == email.lower()).first()
    if user and (purpose == "reset" or not user.email_verified_at):
        background.add_task(send_link_task, user.id, purpose)
    return {"message": "If the account is eligible, an email will be sent. Check your inbox and spam folder."}

@router.post("/auth/resend-verification")
def resend(data: Address, request: Request, background: BackgroundTasks, db=Depends(get_db)):
    return mail_later(background, db, data.email, "verify", request)

@router.post("/auth/forgot-password")
def forgot(data: Address, request: Request, background: BackgroundTasks, db=Depends(get_db)):
    return mail_later(background, db, data.email, "reset", request)

@router.post("/auth/verify-email")
def verify(data: TokenIn, request: Request, db=Depends(get_db)):
    limit(f"use:{request.client.host}")
    t, user = consume(db, data.token, ["verify", "email_change"])
    old_email = None
    if t.purpose == "email_change":
        if db.query(User).filter(User.email == t.new_email).first():
            raise HTTPException(409, "That email address is already in use")
        audit(db, user.email, "email_changed", t.new_email)
        old_email, user.email = user.email, t.new_email
        user.token_version += 1
        revoke_links(db, user.id)
    user.email_verified_at = datetime.now(timezone.utc)
    db.commit()
    if old_email:
        send_mail(old_email, "FinIntel: email address changed",
                  "The email address on your FinIntel account was changed. If this was not you, contact the administrator.")
        return {"message": "Email address updated. Sign in with the new address."}
    if user.approval_status == "pending":
        admin = admin_email(db)
        if admin:
            send_mail(admin, "FinIntel: analyst request ready for review",
                      f"{user.full_name} ({user.email}) verified their email and is waiting for your decision.")
        return {"message": "Email verified. Your analyst account is waiting for Main Administrator approval."}
    if user.approval_status == "rejected":
        return {"message": "Email verified. Your analyst request was not approved."}
    return {"message": "Email verified. You can now sign in."}

@router.post("/auth/reset-password")
def reset(data: Reset, request: Request, db=Depends(get_db)):
    limit(f"use:{request.client.host}")
    strong(data.new_password)
    t, user = consume(db, data.token, ["reset"])
    user.hashed_password = hash_password(data.new_password)
    user.token_version += 1
    user.email_verified_at = user.email_verified_at or datetime.now(timezone.utc)
    revoke_links(db, user.id)
    audit(db, user.email, "password_reset", user.email)
    db.commit()
    send_mail(user.email, "FinIntel: password changed", "Your password was reset. If this was not you, contact the administrator.")
    return {"message": "Password reset. Sign in with the new password."}

@router.post("/admin/change-email")
def change_email(data: NewEmail, db=Depends(get_db), me=Depends(require_roles("admin"))):
    check(me, data.password)
    email = data.new_email.lower()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(409, "That email address is already in use")
    if not send_link(db, me, "email_change", email):
        raise HTTPException(503, "The verification email could not be sent")
    return {"message": "Open the link sent to the new address. Your email stays unchanged until then."}
