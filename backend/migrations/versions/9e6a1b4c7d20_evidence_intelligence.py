"""add evidence review metadata and immutable custody events

Revision ID: 9e6a1b4c7d20
Revises: c4e7a9b2d610, a7c3e9f1b524
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "9e6a1b4c7d20"
down_revision = "c4e7a9b2d610"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "evidence_reviews",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("evidence_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("report_evidence.id", ondelete="CASCADE"), nullable=False),
        sa.Column("category", sa.String(length=40), nullable=False, server_default="other"),
        sa.Column("review_status", sa.String(length=24), nullable=False, server_default="pending_review"),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("notes", sa.Text()),
        sa.Column("reviewed_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("reviewed_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("evidence_id", name="uq_evidence_reviews_evidence_id"),
    )
    op.create_index("ix_evidence_reviews_evidence_id", "evidence_reviews", ["evidence_id"])
    op.create_table(
        "evidence_custody_events",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("evidence_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("report_evidence.id", ondelete="CASCADE"), nullable=False),
        sa.Column("actor_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("action", sa.String(length=40), nullable=False),
        sa.Column("details", sa.Text(), nullable=False),
        sa.Column("sha256", sa.String(length=64)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_evidence_custody_events_evidence_id", "evidence_custody_events", ["evidence_id"])
    op.create_index("ix_evidence_custody_events_created_at", "evidence_custody_events", ["created_at"])


def downgrade():
    op.drop_index("ix_evidence_custody_events_created_at", table_name="evidence_custody_events")
    op.drop_index("ix_evidence_custody_events_evidence_id", table_name="evidence_custody_events")
    op.drop_table("evidence_custody_events")
    op.drop_index("ix_evidence_reviews_evidence_id", table_name="evidence_reviews")
    op.drop_table("evidence_reviews")
