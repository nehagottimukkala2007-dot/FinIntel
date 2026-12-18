"""create citizen fraud reports, evidence and updates

Revision ID: 8d4f2a91c6b3
Revises: c91d4e7a2b10
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = '8d4f2a91c6b3'
down_revision: Union[str, Sequence[str], None] = 'c91d4e7a2b10'
branch_labels = None
depends_on = None

def upgrade() -> None:
    op.create_table('fraud_reports',
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('reference', sa.String(length=24), nullable=False),
        sa.Column('citizen_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('category', sa.String(length=80), nullable=False),
        sa.Column('incident_date', sa.DateTime(timezone=True), nullable=False),
        sa.Column('incident_time', sa.String(length=5), nullable=True),
        sa.Column('description', sa.Text(), nullable=False),
        sa.Column('amount', sa.Numeric(precision=14, scale=2), nullable=True),
        sa.Column('transaction_ref', sa.String(length=64), nullable=True),
        sa.Column('payment_method', sa.String(length=60), nullable=True),
        sa.Column('provider', sa.String(length=100), nullable=True),
        sa.Column('suspected_party', sa.String(length=150), nullable=True),
        sa.Column('suspected_phone', sa.String(length=30), nullable=True),
        sa.Column('suspected_email', sa.String(length=255), nullable=True),
        sa.Column('suspected_identifier', sa.String(length=200), nullable=True),
        sa.Column('status', sa.String(length=30), nullable=False, server_default='submitted'),
        sa.Column('risk_level', sa.String(length=20), nullable=False, server_default='unassessed'),
        sa.Column('risk_score', sa.Integer(), nullable=True),
        sa.Column('risk_reasons', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['citizen_id'], ['users.id'], ondelete='RESTRICT'),
        sa.PrimaryKeyConstraint('id'), sa.UniqueConstraint('reference'))
    op.create_index('ix_fraud_reports_reference', 'fraud_reports', ['reference'])
    op.create_index('ix_fraud_reports_citizen_id', 'fraud_reports', ['citizen_id'])
    op.create_index('ix_fraud_reports_status', 'fraud_reports', ['status'])
    op.create_index('ix_fraud_reports_created_at', 'fraud_reports', ['created_at'])
    op.create_table('report_evidence',
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('report_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('original_name', sa.String(length=255), nullable=False),
        sa.Column('stored_name', sa.String(length=255), nullable=False),
        sa.Column('media_type', sa.String(length=100), nullable=False),
        sa.Column('size_bytes', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['report_id'], ['fraud_reports.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'), sa.UniqueConstraint('stored_name'))
    op.create_index('ix_report_evidence_report_id', 'report_evidence', ['report_id'])
    op.create_table('report_updates',
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('report_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('actor_id', postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column('title', sa.String(length=120), nullable=False),
        sa.Column('note', sa.Text(), nullable=True),
        sa.Column('visibility', sa.String(length=20), nullable=False, server_default='citizen'),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['actor_id'], ['users.id'], ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['report_id'], ['fraud_reports.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'))
    op.create_index('ix_report_updates_report_id', 'report_updates', ['report_id'])
    op.create_index('ix_report_updates_created_at', 'report_updates', ['created_at'])

def downgrade() -> None:
    op.drop_index('ix_report_updates_created_at', table_name='report_updates')
    op.drop_index('ix_report_updates_report_id', table_name='report_updates')
    op.drop_table('report_updates')
    op.drop_index('ix_report_evidence_report_id', table_name='report_evidence')
    op.drop_table('report_evidence')
    op.drop_index('ix_fraud_reports_created_at', table_name='fraud_reports')
    op.drop_index('ix_fraud_reports_status', table_name='fraud_reports')
    op.drop_index('ix_fraud_reports_citizen_id', table_name='fraud_reports')
    op.drop_index('ix_fraud_reports_reference', table_name='fraud_reports')
    op.drop_table('fraud_reports')
