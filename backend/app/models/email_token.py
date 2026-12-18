import uuid
from sqlalchemy import Column, String, DateTime, ForeignKey, Uuid
from database import Base

class EmailToken(Base):
    __tablename__ = "email_tokens"
    id = Column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    purpose = Column(String(20), nullable=False)
    token_hash = Column(String(64), unique=True, nullable=False)
    new_email = Column(String(255))
    expires_at = Column(DateTime(timezone=True), nullable=False)
    used_at = Column(DateTime(timezone=True))
