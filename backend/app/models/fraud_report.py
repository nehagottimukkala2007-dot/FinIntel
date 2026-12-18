import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, String, DateTime, ForeignKey, Numeric, Text, Integer, Boolean, Index
from sqlalchemy.dialects.postgresql import UUID
from database import Base

class FraudReport(Base):
    __tablename__ = 'fraud_reports'
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    reference = Column(String(24), unique=True, nullable=False, index=True)
    citizen_id = Column(UUID(as_uuid=True), ForeignKey('users.id', ondelete='RESTRICT'), nullable=False, index=True)
    category = Column(String(80), nullable=False)
    incident_date = Column(DateTime(timezone=True), nullable=False)
    incident_time = Column(String(5), nullable=True)
    description = Column(Text, nullable=False)
    amount = Column(Numeric(14, 2), nullable=True)
    transaction_ref = Column(String(64), nullable=True)
    payment_method = Column(String(60), nullable=True)
    provider = Column(String(100), nullable=True)
    suspected_party = Column(String(150), nullable=True)
    suspected_phone = Column(String(30), nullable=True)
    suspected_email = Column(String(255), nullable=True)
    suspected_identifier = Column(String(200), nullable=True)
    status = Column(String(30), nullable=False, default='submitted', index=True)
    risk_level = Column(String(20), nullable=False, default='unassessed')
    risk_score = Column(Integer, nullable=True)
    risk_reasons = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), index=True)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

class ReportEvidence(Base):
    __tablename__ = 'report_evidence'
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    report_id = Column(UUID(as_uuid=True), ForeignKey('fraud_reports.id', ondelete='CASCADE'), nullable=False, index=True)
    original_name = Column(String(255), nullable=False)
    stored_name = Column(String(255), nullable=False, unique=True)
    media_type = Column(String(100), nullable=False)
    size_bytes = Column(Integer, nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))

class ReportUpdate(Base):
    __tablename__ = 'report_updates'
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    report_id = Column(UUID(as_uuid=True), ForeignKey('fraud_reports.id', ondelete='CASCADE'), nullable=False, index=True)
    actor_id = Column(UUID(as_uuid=True), ForeignKey('users.id', ondelete='SET NULL'), nullable=True)
    title = Column(String(120), nullable=False)
    note = Column(Text, nullable=True)
    visibility = Column(String(20), nullable=False, default='citizen')
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), index=True)
