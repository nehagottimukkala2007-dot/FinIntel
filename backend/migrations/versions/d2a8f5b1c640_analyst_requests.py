"""analyst access requests

Revision ID: d2a8f5b1c640
Revises: c9d4e1a7b310
"""
from alembic import op
from app.models.analyst_request import AnalystRequest

revision, down_revision, branch_labels, depends_on = "d2a8f5b1c640", "c9d4e1a7b310", None, None

def upgrade():
    AnalystRequest.__table__.create(op.get_bind())

def downgrade():
    AnalystRequest.__table__.drop(op.get_bind())
