"""add analyst approval status to users

Revision ID: c91d4e7a2b10
Revises: b62bc8d8a1a9
Create Date: 2026-12-11
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "c91d4e7a2b10"
down_revision: Union[str, Sequence[str], None] = "b62bc8d8a1a9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "approval_status",
            sa.String(length=20),
            nullable=False,
            server_default="approved"
        )
    )


def downgrade() -> None:
    op.drop_column("users", "approval_status")
