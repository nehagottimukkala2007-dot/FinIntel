
from fastapi import Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.models.user_role import UserRole
from app.models.role import Role
from app.security.dependencies import get_db, get_current_user


def require_roles(*allowed_roles):
    def role_checker(
        current_user=Depends(get_current_user),
        db: Session = Depends(get_db)
    ):
        user_roles = (
            db.query(Role.name)
            .join(UserRole, UserRole.role_id == Role.id)
            .filter(UserRole.user_id == current_user.id)
            .all()
        )

        assigned_roles = {role[0] for role in user_roles}

        if not assigned_roles.intersection(allowed_roles):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to access this resource"
            )

        return current_user

    return role_checker
