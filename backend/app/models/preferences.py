from sqlalchemy import Column, Boolean, ForeignKey, Uuid
from database import Base

class NotificationPreference(Base):
    __tablename__ = "notification_preferences"
    user_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    email_notifications = Column(Boolean, nullable=False, default=True, server_default="true")
    report_updates = Column(Boolean, nullable=False, default=True, server_default="true")
    announcements = Column(Boolean, nullable=False, default=False, server_default="false")
    case_assignments = Column(Boolean, nullable=False, default=True, server_default="true")
    investigation_updates = Column(Boolean, nullable=False, default=True, server_default="true")
    security_alerts = Column(Boolean, nullable=False, default=True, server_default="true")
    platform_announcements = Column(Boolean, nullable=False, default=False, server_default="false")
