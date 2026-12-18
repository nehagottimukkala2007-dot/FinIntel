import uuid
from sqlalchemy import Column, String, Text, Date, DateTime, ForeignKey, Uuid, JSON, func
from database import Base


class GeneratedIntelligenceReport(Base):
    __tablename__ = "generated_intelligence_reports"

    id = Column(Uuid, primary_key=True, default=uuid.uuid4)
    reference = Column(String(40), unique=True, nullable=False, index=True)
    generated_by = Column(Uuid, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False, index=True)
    title = Column(String(160), nullable=False)
    report_type = Column(String(40), nullable=False)
    date_from = Column(Date, nullable=False)
    date_to = Column(Date, nullable=False)
    description = Column(Text)
    status = Column(String(20), nullable=False, default="completed")
    content = Column(JSON, nullable=False)
    csv_content = Column(Text, nullable=False)
    generated_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False, index=True)
