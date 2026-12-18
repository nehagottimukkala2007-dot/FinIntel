import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.security.dependencies import get_db
from app.security.roles import require_roles
from app.services.mailer import send_mail
import os
from app.api.ownership import audit
from app.models.analyst_invite import AnalystInvite
from app.models.user import User
from app.models.role import Role
from app.models.user_role import UserRole


router = APIRouter(prefix="/api/v1/admin", tags=["Admin"])


def _analyst_query(db: Session):
    return (
        db.query(User)
        .join(UserRole, UserRole.user_id == User.id)
        .join(Role, Role.id == UserRole.role_id)
        .filter(Role.name == "analyst")
    )


def _analyst_payload(user):
    return {
        "id": str(user.id),
        "full_name": user.full_name,
        "email": user.email,
        "is_active": user.is_active,
        "is_verified": user.is_verified,
        "approval_status": user.approval_status,
        "created_at": user.created_at
    }


@router.post("/analysts/invite", status_code=status.HTTP_201_CREATED)
def invite_analyst(
    email: str,
    db: Session = Depends(get_db),
    current_admin=Depends(require_roles("admin"))
):
    email = email.strip().lower()
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="Invalid email address")

    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=409, detail="An account with this email already exists")

    pending_invite = db.query(AnalystInvite).filter(
        AnalystInvite.email == email,
        AnalystInvite.is_used.is_(False),
        AnalystInvite.expires_at > datetime.now(timezone.utc)
    ).first()
    if pending_invite:
        raise HTTPException(status_code=409, detail="A valid invitation already exists for this email")

    raw_token = secrets.token_urlsafe(32)
    invitation = AnalystInvite(
        email=email,
        token_hash=hashlib.sha256(raw_token.encode("utf-8")).hexdigest(),
        created_by=current_admin.id,
        expires_at=datetime.now(timezone.utc) + timedelta(hours=24)
    )
    try:
        db.add(invitation)
        db.commit()
    except Exception:
        db.rollback()
        raise HTTPException(status_code=500, detail="Could not create analyst invitation")

    return {
        "message": "Analyst invitation created successfully",
        "email": email,
        "invitation_token": raw_token,
        "email_sent": send_mail(email, "FinIntel analyst invitation", "Register within 24 hours:\n"
                                + os.getenv("FRONTEND_URL", "http://127.0.0.1:5500/index.html") + f"#/register?invite={raw_token}"),
        "expires_in_hours": 24
    }


@router.get("/analysts")
def list_analysts(
    db: Session = Depends(get_db),
    current_admin=Depends(require_roles("admin"))
):
    analysts = _analyst_query(db).order_by(User.created_at.desc()).all()
    return [_analyst_payload(user) for user in analysts]


@router.get("/analysts/pending")
def list_pending_analysts(
    db: Session = Depends(get_db),
    current_admin=Depends(require_roles("admin"))
):
    analysts = (
        _analyst_query(db)
        .filter(User.approval_status == "pending")
        .order_by(User.created_at.asc())
        .all()
    )
    return [_analyst_payload(user) for user in analysts]


@router.patch("/analysts/{user_id}/approve")
def approve_analyst(
    user_id: UUID,
    db: Session = Depends(get_db),
    current_admin=Depends(require_roles("admin"))
):
    analyst = _analyst_query(db).filter(User.id == user_id).first()
    if analyst is None:
        raise HTTPException(status_code=404, detail="Analyst not found")
    if analyst.approval_status == "approved":
        return {"message": "Analyst is already approved", **_analyst_payload(analyst)}
    if analyst.approval_status == "rejected":
        raise HTTPException(status_code=409, detail="Rejected analyst cannot be approved; issue a new invitation and registration")

    if not analyst.email_verified_at:
        raise HTTPException(status_code=409, detail="The analyst has not verified their email yet")

    analyst.approval_status = "approved"
    audit(db, "main administrator", "analyst_approved", analyst.email)
    analyst.is_verified = True
    analyst.is_active = True
    try:
        db.commit()
        db.refresh(analyst)
    except Exception:
        db.rollback()
        raise HTTPException(status_code=500, detail="Could not approve analyst")
    return {"message": "Analyst approved successfully", "email_sent": send_mail(analyst.email, "FinIntel analyst access approved", "Your analyst access was approved. You can now sign in."), **_analyst_payload(analyst)}


@router.patch("/analysts/{user_id}/reject")
def reject_analyst(
    user_id: UUID,
    db: Session = Depends(get_db),
    current_admin=Depends(require_roles("admin"))
):
    analyst = _analyst_query(db).filter(User.id == user_id).first()
    if analyst is None:
        raise HTTPException(status_code=404, detail="Analyst not found")
    if analyst.approval_status == "approved":
        raise HTTPException(status_code=409, detail="Approved analyst cannot be rejected through this endpoint; deactivate the account instead")
    if analyst.approval_status == "rejected":
        return {"message": "Analyst is already rejected", "email_sent": False, **_analyst_payload(analyst)}

    analyst.approval_status = "rejected"
    audit(db, "main administrator", "analyst_rejected", analyst.email)
    analyst.is_verified = False
    analyst.is_active = False
    try:
        db.commit()
        db.refresh(analyst)
    except Exception:
        db.rollback()
        raise HTTPException(status_code=500, detail="Could not reject analyst")
    return {"message": "Analyst rejected", "email_sent": send_mail(analyst.email, "FinIntel analyst access rejected", "Your analyst access request was not approved."), **_analyst_payload(analyst)}


@router.patch("/analysts/{user_id}/status")
def update_analyst_status(
    user_id: UUID,
    is_active: bool,
    db: Session = Depends(get_db),
    current_admin=Depends(require_roles("admin"))
):
    analyst = _analyst_query(db).filter(User.id == user_id).first()
    if analyst is None:
        raise HTTPException(status_code=404, detail="Analyst not found")
    if is_active and analyst.approval_status != "approved":
        raise HTTPException(status_code=409, detail="Only an approved analyst can be activated")

    analyst.is_active = is_active
    audit(db, current_admin.email, "analyst_activated" if is_active else "analyst_deactivated", analyst.email)
    try:
        db.commit()
        db.refresh(analyst)
    except Exception:
        db.rollback()
        raise HTTPException(status_code=500, detail="Could not update analyst account status")
    return {
        "message": "Analyst account status updated",
        "email": analyst.email,
        "is_active": analyst.is_active,
        "approval_status": analyst.approval_status
    }


@router.get("/analyst-invitations")
def list_analyst_invitations(
    db: Session = Depends(get_db),
    current_admin=Depends(require_roles("admin"))
):
    invitations = db.query(AnalystInvite).order_by(AnalystInvite.created_at.desc()).all()
    return [
        {
            "id": str(invite.id),
            "email": invite.email,
            "is_used": invite.is_used,
            "expires_at": invite.expires_at,
            "created_at": invite.created_at
        }
        for invite in invitations
    ]
