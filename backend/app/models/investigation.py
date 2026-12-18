import uuid
from sqlalchemy import Column, String, Text, DateTime, ForeignKey, Uuid, CheckConstraint, func
from database import Base

STATUSES = ("pending_review", "under_investigation", "awaiting_information", "resolved", "closed")
PRIORITIES = ("low", "medium", "high", "critical")

class InvestigationCase(Base):
    __tablename__ = "investigation_cases"
    __table_args__ = (CheckConstraint(f"status in {STATUSES}", name="ck_case_status"),
                      CheckConstraint(f"priority in {PRIORITIES}", name="ck_case_priority"))
    id = Column(Uuid, primary_key=True, default=uuid.uuid4)
    reference = Column(String(30), unique=True, nullable=False)
    report_id = Column(Uuid, ForeignKey("fraud_reports.id", ondelete="RESTRICT"), unique=True, nullable=False)
    analyst_id = Column(Uuid, ForeignKey("users.id", ondelete="SET NULL"), index=True)
    status = Column(String(30), nullable=False, default="pending_review", index=True)
    priority = Column(String(10), nullable=False, default="medium")
    findings = Column(Text)
    assigned_at = Column(DateTime(timezone=True))
    started_at = Column(DateTime(timezone=True))
    completed_at = Column(DateTime(timezone=True))
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)

class CaseEvent(Base):
    __tablename__ = "case_events"
    id = Column(Uuid, primary_key=True, default=uuid.uuid4)
    case_id = Column(Uuid, ForeignKey("investigation_cases.id", ondelete="CASCADE"), nullable=False, index=True)
    actor_id = Column(Uuid, ForeignKey("users.id", ondelete="SET NULL"))
    kind = Column(String(20), nullable=False)
    detail = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.clock_timestamp(), nullable=False)
