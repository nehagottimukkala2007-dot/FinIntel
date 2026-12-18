"""admin access requests

Revision ID: a1f3c7d9e201
Revises: 8d4f2a91c6b3
"""
from alembic import op
from app.models.admin_access import AdminAccessRequest

revision, down_revision, branch_labels, depends_on = "a1f3c7d9e201", "8d4f2a91c6b3", None, None

def upgrade():
    AdminAccessRequest.__table__.create(op.get_bind())

def downgrade():
    AdminAccessRequest.__table__.drop(op.get_bind())
