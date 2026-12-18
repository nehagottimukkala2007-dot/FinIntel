import uuid
from sqlalchemy import Column, String, Text, DateTime, Uuid, func
from database import Base

class OwnershipTransfer(Base):
    __tablename__ = "ownership_transfers"
    id = Column(Uuid, primary_key=True, default=uuid.uuid4)
    from_user_id = Column(Uuid, nullable=False)
    to_user_id = Column(Uuid)
    full_name = Column(String(100), nullable=False)
    email = Column(String(255), nullable=False)
    reason = Column(Text, nullable=False)
    status = Column(String(20), nullable=False, default="pending")
    token_hash = Column(String(64), unique=True, nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

class AuditLog(Base):
    __tablename__ = "audit_logs"
    id = Column(Uuid, primary_key=True, default=uuid.uuid4)
    actor = Column(String(255), nullable=False)
    action = Column(String(60), nullable=False, index=True)
    target = Column(String(255))
    outcome = Column(String(20), nullable=False)
    detail = Column(Text)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)
