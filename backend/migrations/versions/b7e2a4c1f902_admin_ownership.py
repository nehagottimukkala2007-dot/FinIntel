"""single Main Administrator, ownership transfer, audit log, session version

Revision ID: b7e2a4c1f902
Revises: a1f3c7d9e201
"""
from alembic import op
import sqlalchemy as sa
from app.models.ownership import OwnershipTransfer, AuditLog

revision, down_revision, branch_labels, depends_on = "b7e2a4c1f902", "a1f3c7d9e201", None, None

def upgrade():
    bind = op.get_bind()
    op.execute("INSERT INTO roles (name) SELECT 'admin' WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name='admin')")
    rid = bind.execute(sa.text("SELECT id FROM roles WHERE name='admin'")).scalar_one()
    admins = bind.execute(sa.text("SELECT u.email FROM users u JOIN user_roles r ON r.user_id=u.id WHERE r.role_id=:r"), {"r": rid}).scalars().all()
    if len(admins) > 1:
        raise RuntimeError(f"Only one administrator is allowed. Remove the extra admin roles first: {admins}")
    op.add_column("users", sa.Column("token_version", sa.Integer, nullable=False, server_default="0"))
    op.add_column("users", sa.Column("last_login_at", sa.DateTime(timezone=True)))
    OwnershipTransfer.__table__.create(bind)
    AuditLog.__table__.create(bind)
    op.execute(f"CREATE UNIQUE INDEX uq_one_main_admin ON user_roles (role_id) WHERE role_id = {int(rid)}")
    op.execute("""CREATE FUNCTION audit_logs_readonly() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'audit logs are append-only'; END $$""")
    op.execute("CREATE TRIGGER audit_logs_readonly BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_logs_readonly()")

def downgrade():
    op.drop_index("uq_one_main_admin", table_name="user_roles")
    AuditLog.__table__.drop(op.get_bind())
    op.execute("DROP FUNCTION audit_logs_readonly()")
    OwnershipTransfer.__table__.drop(op.get_bind())
    op.drop_column("users", "last_login_at")
    op.drop_column("users", "token_version")
