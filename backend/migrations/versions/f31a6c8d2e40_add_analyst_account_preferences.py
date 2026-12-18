"""add analyst notification preference fields

Revision ID: f31a6c8d2e40
Revises: e5b1c9a3d770
"""
from alembic import op
import sqlalchemy as sa

revision = "f31a6c8d2e40"
down_revision = "e5b1c9a3d770"
branch_labels = None
depends_on = None

def upgrade():
    # On a new database the previous revision builds this table from the current model,
    # so these columns may already be there.
    have = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("notification_preferences")}
    for name, default in (("case_assignments", sa.true()), ("investigation_updates", sa.true()),
                          ("security_alerts", sa.true()), ("platform_announcements", sa.false())):
        if name not in have:
            op.add_column("notification_preferences", sa.Column(name, sa.Boolean(), nullable=False, server_default=default))

def downgrade():
    op.drop_column("notification_preferences", "platform_announcements")
    op.drop_column("notification_preferences", "security_alerts")
    op.drop_column("notification_preferences", "investigation_updates")
    op.drop_column("notification_preferences", "case_assignments")
