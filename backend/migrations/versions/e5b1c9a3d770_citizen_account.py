"""citizen mobile number and notification preferences

Revision ID: e5b1c9a3d770
Revises: d2a8f5b1c640
"""
from alembic import op
import sqlalchemy as sa
from app.models.preferences import NotificationPreference

revision, down_revision, branch_labels, depends_on = "e5b1c9a3d770", "d2a8f5b1c640", None, None

def upgrade():
    op.add_column("users", sa.Column("mobile_number", sa.String(20)))
    NotificationPreference.__table__.create(op.get_bind())

def downgrade():
    NotificationPreference.__table__.drop(op.get_bind())
    op.drop_column("users", "mobile_number")
