"""persist analyst-generated intelligence reports

Revision ID: c4e7a9b2d610
Revises: b8d4f0a2c635
"""
from alembic import op
from app.models.generated_report import GeneratedIntelligenceReport

revision = "c4e7a9b2d610"
down_revision = "b8d4f0a2c635"
branch_labels = None
depends_on = None


def upgrade():
    GeneratedIntelligenceReport.__table__.create(op.get_bind(), checkfirst=True)


def downgrade():
    GeneratedIntelligenceReport.__table__.drop(op.get_bind(), checkfirst=True)
