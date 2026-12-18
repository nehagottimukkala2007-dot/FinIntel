"""investigation cases and case history

Revision ID: b8d4f0a2c635
Revises: a7c3e9f1b524
"""
from alembic import op
from app.models.investigation import InvestigationCase, CaseEvent

revision, down_revision, branch_labels, depends_on = "b8d4f0a2c635", "a7c3e9f1b524", None, None

def upgrade():
    for model in (InvestigationCase, CaseEvent):
        model.__table__.create(op.get_bind())

def downgrade():
    for model in (CaseEvent, InvestigationCase):
        model.__table__.drop(op.get_bind())
