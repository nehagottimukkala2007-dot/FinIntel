import hashlib
from datetime import datetime, timezone

from app.api.email_auth import send_link
from app.api.ownership import limit, hits, audit
import time
from app.models.analyst_invite import AnalystInvite
from app.schemas.auth import AnalystRegister
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.security.dependencies import get_db
from app.security.password import hash_password, verify_password
from app.security.token import create_access_token

from app.models.user import User
from app.models.role import Role
from app.models.user_role import UserRole

from app.schemas.auth import UserRegister, UserLogin, TokenResponse


router = APIRouter(prefix="/api/v1/auth", tags=["Authentication"])


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(
    data: UserRegister,
    db: Session = Depends(get_db)
):
    email = data.email.lower()

    existing_user = db.query(User).filter(
        User.email == email
    ).first()

    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email already registered"
        )

    citizen_role = db.query(Role).filter(
        Role.name == "citizen"
    ).first()

    if citizen_role is None:
        citizen_role = Role(
            name="citizen",
            description="Citizen platform user"
        )
        db.add(citizen_role)
        db.flush()

    new_user = User(
        full_name=data.full_name.strip(),
        email=email,
        hashed_password=hash_password(data.password),
        mobile_number=data.mobile_number
    )

    try:
        db.add(new_user)
        db.flush()

        user_role = UserRole(
            user_id=new_user.id,
            role_id=citizen_role.id
        )

        db.add(user_role)
        db.commit()
        db.refresh(new_user)

        return {
            "email_sent": send_link(db, new_user, "verify"),
            "message": "Registered. Verify your email before signing in.",
            "user_id": str(new_user.id),
            "email": new_user.email
        }

    except Exception:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Registration failed"
        )


@router.post("/login", response_model=TokenResponse)
def login(
    data: UserLogin,
    db: Session = Depends(get_db)
):
    email = data.email.lower()

    user = db.query(User).filter(
        User.email == email
    ).first()

    key = f"login:{email}"
    if len([t for t in hits.get(key, []) if time.time() - t < 900]) >= 5:
        raise HTTPException(429, "Too many failed attempts. Try again in 15 minutes")

    if user is None or not verify_password(
        data.password,
        user.hashed_password
    ):
        limit(key)
        audit(db, email, "login_failed", outcome="failed")
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password"
        )

    if not user.email_verified_at:
        sent = False
        try:
            limit(f"verify:{email}")
            sent = send_link(db, user, "verify")
        except HTTPException:
            pass
        raise HTTPException(403, "Verify your email before signing in. " + (
            "A new verification link has been sent." if sent else "A new link could not be sent right now; try again later."))

    if user.approval_status == "pending":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your analyst account is pending main administrator approval"
        )

    if user.approval_status == "rejected":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your analyst request was rejected. You can apply again with Request Analyst Access."
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is inactive"
        )

    user.last_login_at = datetime.now(timezone.utc)
    audit(db, user.email, "login")
    db.commit()
    token = create_access_token(str(user.id), user.token_version)

    return {
        "access_token": token,
        "token_type": "bearer"
    }

@router.post("/analyst/register", status_code=status.HTTP_201_CREATED)
def register_analyst(
    data: AnalystRegister,
    db: Session = Depends(get_db)
):
    email = data.email.lower()

    token_hash = hashlib.sha256(
        data.invitation_token.encode()
    ).hexdigest()

    invitation = db.query(AnalystInvite).filter(
        AnalystInvite.token_hash == token_hash,
        AnalystInvite.email == email,
        AnalystInvite.is_used == False
    ).with_for_update().first()

    if invitation is None:
        raise HTTPException(
            status_code=400,
            detail="Invalid or already used invitation"
        )

    if invitation.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(
            status_code=400,
            detail="Invitation has expired"
        )

    existing_user = db.query(User).filter(
        User.email == email
    ).first()

    if existing_user:
        raise HTTPException(
            status_code=409,
            detail="Email already registered"
        )

    analyst_role = db.query(Role).filter(
        Role.name == "analyst"
    ).first()

    if analyst_role is None:
        analyst_role = Role(name="analyst", description="Financial analyst")
        db.add(analyst_role)
        db.flush()

    try:
        new_user = User(
            full_name=data.full_name.strip(),
            email=email,
            hashed_password=hash_password(data.password),
            is_active=False,
            is_verified=False,
            approval_status="pending"
        )

        db.add(new_user)
        db.flush()

        db.add(UserRole(
            user_id=new_user.id,
            role_id=analyst_role.id
        ))

        invitation.is_used = True

        db.commit()

        return {
            "email_sent": send_link(db, new_user, "verify"),
            "message": "Verify your email. Analyst registered successfully. Your account is pending main administrator approval.",
            "user_id": str(new_user.id),
            "email": email
        }

    except Exception:
        db.rollback()
        raise HTTPException(
            status_code=500,
            detail="Analyst registration failed"
        )
