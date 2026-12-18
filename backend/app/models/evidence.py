import uuid
from sqlalchemy import Column, String, Text, DateTime, ForeignKey, Uuid, func
from database import Base


class EvidenceReview(Base):
    __tablename__ = "evidence_reviews"
    id = Column(Uuid, primary_key=True, default=uuid.uuid4)
    evidence_id = Column(Uuid, ForeignKey("report_evidence.id", ondelete="CASCADE"), unique=True, nullable=False, index=True)
    category = Column(String(40), nullable=False, default="other")
    review_status = Column(String(24), nullable=False, default="pending_review")
    sha256 = Column(String(64), nullable=False)
    notes = Column(Text)
    reviewed_by = Column(Uuid, ForeignKey("users.id", ondelete="SET NULL"))
    reviewed_at = Column(DateTime(timezone=True))
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)


class EvidenceCustodyEvent(Base):
    __tablename__ = "evidence_custody_events"
    id = Column(Uuid, primary_key=True, default=uuid.uuid4)
    evidence_id = Column(Uuid, ForeignKey("report_evidence.id", ondelete="CASCADE"), nullable=False, index=True)
    actor_id = Column(Uuid, ForeignKey("users.id", ondelete="SET NULL"))
    action = Column(String(40), nullable=False)
    details = Column(Text, nullable=False)
    sha256 = Column(String(64))
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False, index=True)
