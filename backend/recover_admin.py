"""Emergency recovery. Server console only; needs two recovery keys held by two different people."""
import os
from getpass import getpass
from dotenv import load_dotenv
from database import SessionLocal
from app.models.user import User
from app.security.password import hash_password, verify_password
from app.api.email_auth import send_link
from app.api.ownership import swap, audit, strong, eligible

def main():
    load_dotenv()
    db = SessionLocal()
    hashes = [os.getenv(f"RECOVERY_KEY_HASH_{n}") for n in (1, 2)]
    if not all(hashes):
        raise SystemExit("Recovery is not configured. See OWNERSHIP_README.md")
    for n, h in enumerate(hashes, 1):
        if not verify_password(getpass(f"Recovery key {n}: "), h):
            audit(db, "recovery", "recovery_initiated", outcome="denied")
            db.commit()
            raise SystemExit("Denied")
    officers = input("Names of both recovery officers: ").strip()
    reason = input("Reason (and how the successor's identity was checked): ").strip()
    email = input("Successor email: ").strip().lower()
    if not officers or len(reason) < 10 or "@" not in email:
        raise SystemExit("Officers, reason and email are required")
    u = db.query(User).filter(User.email == email).first()
    if u and not eligible(u):
        raise SystemExit("That account is not eligible")
    if not u:
        name, p = input("Successor full name: ").strip(), getpass("New password: ")
        strong(p)
        if p != getpass("Confirm: "):
            raise SystemExit("Passwords do not match")
        u = User(full_name=name, email=email, hashed_password=hash_password(p), is_verified=True)
        db.add(u)
        db.flush()
    if input(f"Type RECOVER to give {email} ownership: ") != "RECOVER":
        raise SystemExit("Cancelled")
    audit(db, officers, "recovery_initiated", email, reason)
    old = swap(db, u, "citizen")
    if old:
        if input("Was the old account compromised? Deactivate it (y/N): ").lower() == "y":
            old.is_active = False
        for action in ("previous_admin_revoked", "sessions_invalidated"):
            audit(db, officers, action, old.email, reason)
    audit(db, officers, "recovery_completed", email, reason)
    db.commit()
    if not u.email_verified_at:
        sent = send_link(db, u, "verify")
        print("Verification email sent." if sent else "Email NOT sent. Once SMTP works, signing in sends a new link.")
    print("Recovery complete")

if __name__ == "__main__":
    main()
