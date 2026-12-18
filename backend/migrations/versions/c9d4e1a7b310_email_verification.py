"""email verification and password reset

Revision ID: c9d4e1a7b310
Revises: b7e2a4c1f902
"""
from alembic import op
import sqlalchemy as sa
from app.models.email_token import EmailToken

revision, down_revision, branch_labels, depends_on = "c9d4e1a7b310", "b7e2a4c1f902", None, None

def upgrade():
    op.add_column("users", sa.Column("email_verified_at", sa.DateTime(timezone=True)))
    op.execute("UPDATE users SET email_verified_at = now()")  # existing accounts keep access
    EmailToken.__table__.create(op.get_bind())

def downgrade():
    EmailToken.__table__.drop(op.get_bind())
    op.drop_column("users", "email_verified_at")
