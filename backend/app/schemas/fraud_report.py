from datetime import date, datetime
from decimal import Decimal
from typing import Optional
from uuid import UUID
from pydantic import BaseModel, ConfigDict

class EvidenceOut(BaseModel):
    id: UUID
    name: str
    media_type: str
    size_bytes: int
    created_at: datetime
    model_config = ConfigDict(from_attributes=True)

class ReportListItem(BaseModel):
    id: UUID
    reference: str
    category: str
    incident_date: datetime
    created_at: datetime
    amount: Optional[Decimal] = None
    status: str

class ReportDetail(ReportListItem):
    incident_time: Optional[str] = None
    description: str
    transaction_ref: Optional[str] = None
    payment_method: Optional[str] = None
    provider: Optional[str] = None
    suspected_party: Optional[str] = None
    suspected_phone: Optional[str] = None
    suspected_email: Optional[str] = None
    suspected_identifier: Optional[str] = None
    risk_level: str
    evidence: list[EvidenceOut] = []
    events: list[dict] = []
