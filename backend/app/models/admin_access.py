import uuid
from sqlalchemy import Column, String, Text, DateTime, ForeignKey, Uuid, CheckConstraint, func
from database import Base

class AdminAccessRequest(Base):
    __tablename__ = "admin_access_requests"
    __table_args__ = (CheckConstraint("status in ('pending','approved','rejected')", name="ck_admin_request_status"),)
    id = Column(Uuid, primary_key=True, default=uuid.uuid4)
    full_name = Column(String(100), nullable=False)
    email = Column(String(255), nullable=False, index=True)
    organization = Column(String(150), nullable=False)
    designation = Column(String(100), nullable=False)
    reason = Column(Text, nullable=False)
    additional_info = Column(Text)
    status = Column(String(20), nullable=False, default="pending", index=True)
    rejection_reason = Column(Text)
    reviewed_by = Column(Uuid, ForeignKey("users.id", ondelete="SET NULL"))
    reviewed_at = Column(DateTime(timezone=True))
    token_hash = Column(String(64), unique=True)
    token_expires_at = Column(DateTime(timezone=True))
    registered_at = Column(DateTime(timezone=True))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), index=True)
