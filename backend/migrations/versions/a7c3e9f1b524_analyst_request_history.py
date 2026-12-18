"""keep rejected analyst requests

Revision ID: a7c3e9f1b524
Revises: f31a6c8d2e40
"""
from alembic import op
from app.models.analyst_request import AnalystRequestHistory

revision, down_revision, branch_labels, depends_on = "a7c3e9f1b524", "f31a6c8d2e40", None, None

def upgrade():
    AnalystRequestHistory.__table__.create(op.get_bind())

def downgrade():
    AnalystRequestHistory.__table__.drop(op.get_bind())
