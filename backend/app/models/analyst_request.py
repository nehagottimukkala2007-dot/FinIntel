import uuid
from sqlalchemy import Column, String, Text, DateTime, ForeignKey, Uuid, func
from database import Base

class AnalystRequest(Base):
    __tablename__ = "analyst_requests"
    user_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    phone = Column(String(20), nullable=False)
    organization = Column(String(150), nullable=False)
    designation = Column(String(100), nullable=False)
    reason = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

class AnalystRequestHistory(Base):
    """A rejected request, kept when the applicant submits a new one."""
    __tablename__ = "analyst_request_history"
    id = Column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    phone = Column(String(20), nullable=False)
    organization = Column(String(150), nullable=False)
    designation = Column(String(100), nullable=False)
    reason = Column(Text, nullable=False)
    submitted_at = Column(DateTime(timezone=True))
    rejected_at = Column(DateTime(timezone=True))
