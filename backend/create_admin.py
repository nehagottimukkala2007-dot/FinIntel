
from getpass import getpass

from database import SessionLocal
from app.models.user import User
from app.models.role import Role
from app.models.user_role import UserRole
from app.security.password import hash_password


def create_admin():
    db = SessionLocal()

    try:
        full_name = input("Enter admin name: ").strip()
        email = input("Enter admin email: ").strip().lower()

        password = getpass("Enter admin password: ")
        confirm_password = getpass("Confirm admin password: ")

        if password != confirm_password:
            print("Passwords do not match.")
            return

        if len(password) < 8:
            print("Password must contain at least 8 characters.")
            return

        existing_user = db.query(User).filter(
            User.email == email
        ).first()

        if existing_user:
            print("An account with this email already exists.")
            return

        roles = {}

        for name in ["admin", "analyst", "citizen"]:
            role = db.query(Role).filter(
                Role.name == name
            ).first()

            if role is None:
                role = Role(
                    name=name,
                    description=f"{name.capitalize()} role"
                )
                db.add(role)
                db.flush()

            roles[name] = role

        admin = User(
            full_name=full_name,
            email=email,
            hashed_password=hash_password(password),
            is_active=True,
            is_verified=True
        )

        db.add(admin)
        db.flush()

        db.add(
            UserRole(
                user_id=admin.id,
                role_id=roles["admin"].id
            )
        )

        db.commit()

        print("\nAdministrator created successfully!")
        print("Admin email:", email)
        print("User ID:", admin.id)

    except Exception as e:
        db.rollback()
        print("Error creating administrator:", str(e))

    finally:
        db.close()


if __name__ == "__main__":
    create_admin()
