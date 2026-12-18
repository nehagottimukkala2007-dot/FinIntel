import secrets
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from app.api.email_auth import NewEmail, TokenIn, change_email, consume, send_link
from app.api.ownership import audit, check, limit, revoke_links
from app.models.preferences import NotificationPreference as Pref
from app.models.user import User
from app.models.role import Role
from app.models.user_role import UserRole
from app.security.dependencies import get_db
from app.security.password import hash_password
from app.security.roles import require_roles
from app.services.mailer import send_mail

router = APIRouter(prefix="/api/v1/account", tags=["Citizen account"])
citizen = require_roles("citizen")

class ProfileIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    mobile_number: str = Field("", pattern=r"^$|^\+?[0-9 ()-]{7,20}$")

class Prefs(BaseModel):
    email_notifications: bool
    report_updates: bool
    announcements: bool

class DeleteIn(BaseModel):
    password: str
    confirm: str

def view(u):
    return {"full_name": u.full_name, "email": u.email, "mobile_number": u.mobile_number, "role": "Citizen",
            "active": u.is_active, "created_at": u.created_at, "email_verified": bool(u.email_verified_at)}

@router.get("/profile")
def profile(me=Depends(citizen)):
    return view(me)

@router.patch("/profile")
def update(data: ProfileIn, db=Depends(get_db), me=Depends(citizen)):
    me.full_name, me.mobile_number = data.full_name.strip(), data.mobile_number.strip() or None
    audit(db, me.email, "profile_updated", me.email)
    db.commit()
    return {"message": "Profile saved.", **view(me)}

@router.post("/change-email")
def email(data: NewEmail, db=Depends(get_db), me=Depends(citizen)):
    return change_email(data, db, me)

def prefs_of(db, me):
    return db.get(Pref, me.id) or Pref(user_id=me.id, email_notifications=True, report_updates=True, announcements=False)

@router.get("/preferences")
def get_prefs(db=Depends(get_db), me=Depends(citizen)):
    p = prefs_of(db, me)
    return {k: getattr(p, k) for k in Prefs.model_fields}

@router.put("/preferences")
def save_prefs(data: Prefs, db=Depends(get_db), me=Depends(citizen)):
    p = prefs_of(db, me)
    for k, v in data.model_dump().items():
        setattr(p, k, v)
    db.add(p)
    db.commit()
    return {"message": "Preferences saved."}

@router.post("/delete-request")
def delete_request(data: DeleteIn, db=Depends(get_db), me=Depends(citizen)):
    check(me, data.password)
    if data.confirm != "DELETE":
        raise HTTPException(400, "Type DELETE to confirm")
    if not send_link(db, me, "delete"):
        raise HTTPException(503, "The confirmation email could not be sent. Your account is unchanged.")
    return {"message": "Check your email and open the link to finish closing your account."}

@router.post("/delete")
def delete(data: TokenIn, request: Request, db=Depends(get_db)):
    limit(f"use:{request.client.host}")
    _, u = consume(db, data.token, ["delete"])
    if not u or not u.is_active:
        raise HTTPException(400, "This account is already closed")
    address = u.email
    audit(db, f"user:{u.id}", "account_deleted", f"user:{u.id}", "Personal details anonymised; reports retained")
    u.full_name, u.email, u.mobile_number = "Deleted user", f"deleted-{u.id}@deleted.invalid", None
    u.hashed_password = hash_password(secrets.token_urlsafe(32))
    u.is_active = False
    u.token_version += 1
    db.query(Pref).filter(Pref.user_id == u.id).delete()
    revoke_links(db, u.id)
    db.commit()
    send_mail(address, "FinIntel: account closed", "Your account was closed. Reports and evidence are retained for investigation and legal purposes.")
    return {"message": "Your account is closed."}


# Financial Analyst account endpoints. These are separate from the citizen
# endpoints above and require an approved, active analyst account.
analyst = require_roles("analyst")

class AnalystProfileIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    mobile_number: str = Field("", pattern=r"^$|^\+?[0-9 ()-]{7,20}$")

class AnalystPasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=10, max_length=128)

class AnalystPrefs(BaseModel):
    email_notifications: bool
    case_assignments: bool
    investigation_updates: bool
    security_alerts: bool
    platform_announcements: bool

def require_approved_analyst(me):
    if not me.is_active or me.approval_status != "approved":
        raise HTTPException(403, "An active, approved Financial Analyst account is required.")
    return me

def analyst_view(u, db):
    roles = [r[0] for r in db.query(Role.name)
             .join(UserRole, UserRole.role_id == Role.id)
             .filter(UserRole.user_id == u.id).all()]
    return {
        "full_name": u.full_name, "email": u.email, "mobile_number": u.mobile_number,
        "roles": roles, "role": "analyst", "approval_status": u.approval_status,
        "is_active": u.is_active, "created_at": u.created_at, "last_login_at": u.last_login_at
    }

@router.get("/analyst/profile")
def analyst_profile(db=Depends(get_db), me=Depends(analyst)):
    require_approved_analyst(me)
    return analyst_view(me, db)

@router.patch("/analyst/profile")
def analyst_update_profile(data: AnalystProfileIn, db=Depends(get_db), me=Depends(analyst)):
    require_approved_analyst(me)
    me.full_name = data.full_name.strip()
    me.mobile_number = data.mobile_number.strip() or None
    audit(db, me.email, "analyst_profile_updated", me.email)
    db.commit()
    db.refresh(me)
    return {"message": "Profile saved.", **analyst_view(me, db)}

@router.post("/analyst/change-password")
def analyst_change_password(data: AnalystPasswordIn, db=Depends(get_db), me=Depends(analyst)):
    require_approved_analyst(me)
    from app.security.password import verify_password
    if not verify_password(data.current_password, me.hashed_password):
        raise HTTPException(400, "Current password is incorrect.")
    if data.current_password == data.new_password:
        raise HTTPException(400, "Choose a password different from your current password.")
    me.hashed_password = hash_password(data.new_password)
    me.token_version += 1
    revoke_links(db, me.id)
    audit(db, me.email, "analyst_password_changed", me.email)
    db.commit()
    send_mail(me.email, "FinIntel: password changed", "Your password was changed. If this was not you, reset it now.")
    return {"message": "Password changed. Please sign in again."}

def analyst_prefs_of(db, me):
    p = db.get(Pref, me.id)
    if p is None:
        p = Pref(user_id=me.id)
        db.add(p)
        db.flush()
    return p

@router.get("/analyst/preferences")
def analyst_get_preferences(db=Depends(get_db), me=Depends(analyst)):
    require_approved_analyst(me)
    p = analyst_prefs_of(db, me)
    db.commit()
    return {k: getattr(p, k) for k in AnalystPrefs.model_fields}

@router.put("/analyst/preferences")
def analyst_save_preferences(data: AnalystPrefs, db=Depends(get_db), me=Depends(analyst)):
    require_approved_analyst(me)
    p = analyst_prefs_of(db, me)
    for k, v in data.model_dump().items():
        setattr(p, k, v)
    audit(db, me.email, "analyst_notification_preferences_updated", me.email)
    db.commit()
    return {"message": "Preferences saved.", **data.model_dump()}
