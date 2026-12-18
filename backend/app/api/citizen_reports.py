import os
import uuid
import hashlib
import re
import time as monotonic_time
from collections import defaultdict, deque
from datetime import date, datetime, time, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status, Query
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.models.fraud_report import FraudReport, ReportEvidence, ReportUpdate
from app.models.evidence import EvidenceReview, EvidenceCustodyEvent
from app.models.user import User
from app.security.dependencies import get_db
from app.security.roles import require_roles

router = APIRouter(prefix='/api/v1/citizen/reports', tags=['Citizen Fraud Reports'])
UPLOAD_DIR = Path(__file__).resolve().parents[2] / 'uploads' / 'report-evidence'
MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_FILES = 5
ALLOWED = {'.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg'}


def _report_or_404(db: Session, report_id: UUID, user: User):
    report = db.query(FraudReport).filter(FraudReport.id == report_id, FraudReport.citizen_id == user.id).first()
    if not report:
        raise HTTPException(status_code=404, detail='Report not found')
    return report


def _evidence_meta(item):
    return {'id': str(item.id), 'name': item.original_name, 'media_type': item.media_type,
            'size_bytes': item.size_bytes, 'created_at': item.created_at}


def _payload(report, db):
    evidence = db.query(ReportEvidence).filter(ReportEvidence.report_id == report.id).order_by(ReportEvidence.created_at.asc()).all()
    updates = db.query(ReportUpdate).filter(ReportUpdate.report_id == report.id, ReportUpdate.visibility == 'citizen').order_by(ReportUpdate.created_at.asc()).all()
    return {
        'id': str(report.id), 'reference': report.reference, 'category': report.category,
        'incident_date': report.incident_date, 'incident_time': report.incident_time,
        'created_at': report.created_at, 'amount': float(report.amount) if report.amount is not None else None,
        'status': report.status, 'description': report.description,
        'transaction_ref': report.transaction_ref, 'payment_method': report.payment_method,
        'provider': report.provider, 'suspected_party': report.suspected_party,
        'suspected_phone': report.suspected_phone, 'suspected_email': report.suspected_email,
        'suspected_identifier': report.suspected_identifier, 'risk_level': report.risk_level,
        'evidence': [_evidence_meta(x) for x in evidence],
        'events': [{'title': x.title, 'date': x.created_at, 'note': x.note} for x in updates]
    }


@router.post('', status_code=status.HTTP_201_CREATED)
async def submit_report(
    category: str = Form(...), date_value: str = Form(..., alias='date'),
    time_value: Optional[str] = Form(None, alias='time'), description: str = Form(...),
    amount: Optional[str] = Form(None), transaction: Optional[str] = Form(None),
    method: Optional[str] = Form(None), provider: Optional[str] = Form(None),
    party: Optional[str] = Form(None), phone: Optional[str] = Form(None),
    email: Optional[str] = Form(None), identifier: Optional[str] = Form(None),
    declaration: str = Form(...), evidence: list[UploadFile] = File(default=[]),
    current_user: User = Depends(require_roles('citizen')), db: Session = Depends(get_db)
):
    if declaration.lower() not in {'true', '1', 'yes', 'on'}:
        raise HTTPException(status_code=422, detail='Declaration is required')
    if len(evidence) > MAX_FILES:
        raise HTTPException(status_code=413, detail=f'Maximum {MAX_FILES} evidence files are allowed')
    if len(description.strip()) < 20:
        raise HTTPException(status_code=422, detail='Description must contain at least 20 characters')
    try:
        incident_day = date.fromisoformat(date_value)
        if incident_day > date.today():
            raise ValueError()
        incident_dt = datetime.combine(incident_day, time.min, tzinfo=timezone.utc)
    except ValueError:
        raise HTTPException(status_code=422, detail='Incident date is invalid')
    amount_value = None
    if amount:
        try:
            amount_value = Decimal(amount.replace(',', ''))
            if amount_value < 0 or amount_value > Decimal('999999999999.99'):
                raise InvalidOperation()
        except (InvalidOperation, ValueError):
            raise HTTPException(status_code=422, detail='Amount must be a valid non-negative number')
    category = category.strip()
    if len(category) > 80:
        raise HTTPException(status_code=422, detail='Fraud category is too long')

    # Read and validate every upload before creating the report row.
    prepared = []
    for upload in evidence:
        ext = Path(upload.filename or '').suffix.lower()
        if ext not in ALLOWED:
            raise HTTPException(status_code=415, detail='Only PDF, PNG and JPG evidence files are allowed')
        content = await upload.read(MAX_FILE_BYTES + 1)
        if not content or len(content) > MAX_FILE_BYTES:
            raise HTTPException(status_code=413, detail='Each evidence file must be between 1 byte and 5 MB')
        valid = ((ext == '.pdf' and content.startswith(b'%PDF-')) or
                 (ext == '.png' and content.startswith(b'\x89PNG\r\n\x1a\n')) or
                 (ext in {'.jpg', '.jpeg'} and content.startswith(b'\xff\xd8\xff')))
        if not valid:
            raise HTTPException(status_code=415, detail='An uploaded file does not match its file type')
        prepared.append((Path(upload.filename or 'evidence').name[:255], ALLOWED[ext], content))

    ref = 'FI-' + datetime.now(timezone.utc).strftime('%y%m%d') + '-' + uuid.uuid4().hex[:8].upper()
    report = FraudReport(
        reference=ref, citizen_id=current_user.id, category=category,
        incident_date=incident_dt, incident_time=time_value or None,
        description=description.strip(), amount=amount_value,
        transaction_ref=(transaction or '').strip() or None,
        payment_method=(method or '').strip() or None, provider=(provider or '').strip() or None,
        suspected_party=(party or '').strip() or None, suspected_phone=(phone or '').strip() or None,
        suspected_email=(email or '').strip().lower() or None,
        suspected_identifier=(identifier or '').strip() or None,
        status='submitted', risk_level='unassessed'
    )
    saved_paths = []
    try:
        db.add(report)
        db.flush()
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        for original_name, media_type, content in prepared:
            ext = Path(original_name).suffix.lower()
            stored = f'{uuid.uuid4().hex}{ext}'
            path = UPLOAD_DIR / stored
            path.write_bytes(content)
            saved_paths.append(path)
            evidence_row = ReportEvidence(report_id=report.id, original_name=original_name,
                                          stored_name=stored, media_type=media_type, size_bytes=len(content))
            db.add(evidence_row)
            db.flush()
            digest = hashlib.sha256(content).hexdigest()
            db.add(EvidenceReview(evidence_id=evidence_row.id, category='other',
                                  review_status='pending_review', sha256=digest))
            db.add(EvidenceCustodyEvent(evidence_id=evidence_row.id, actor_id=current_user.id,
                                        action='received', details='Evidence received with the citizen report; file hash recorded at receipt.',
                                        sha256=digest))
        db.add(ReportUpdate(report_id=report.id, actor_id=current_user.id,
                            title='Report submitted', note='Your report has been received and is awaiting initial review.', visibility='citizen'))
        db.commit()
        db.refresh(report)
    except Exception:
        db.rollback()
        for path in saved_paths:
            try: path.unlink(missing_ok=True)
            except OSError: pass
        raise HTTPException(status_code=500, detail='The report could not be saved. Please try again.')
    return {'message': 'Fraud report submitted successfully', 'id': str(report.id), 'reference': report.reference, 'status': report.status, 'created_at': report.created_at}



# Lightweight per-process guard against identifier enumeration. In production,
# enforce the same limit at the API gateway/shared cache across worker processes.
_IDENTIFIER_CHECKS = defaultdict(deque)
_IDENTIFIER_CHECK_LIMIT = 10
_IDENTIFIER_CHECK_WINDOW = 60

def _normalise_phone(value: str) -> str:
    digits = re.sub(r"\D", "", value)
    return digits[-10:] if len(digits) in (10, 12) and (len(digits) == 10 or digits.startswith("91")) else digits


@router.get('/identifier-check')
def check_identifier(
    type: str = Query(..., pattern='^(upi_id|phone)$'),
    value: str = Query(..., min_length=3, max_length=200),
    current_user: User = Depends(require_roles('citizen')),
    db: Session = Depends(get_db)
):
    """Return aggregate exact-match screening data without exposing report records."""
    now_ts = monotonic_time.monotonic()
    bucket = _IDENTIFIER_CHECKS[str(current_user.id)]
    while bucket and now_ts - bucket[0] > _IDENTIFIER_CHECK_WINDOW:
        bucket.popleft()
    if len(bucket) >= _IDENTIFIER_CHECK_LIMIT:
        raise HTTPException(status_code=429, detail='Too many checks. Please wait a minute before trying again.')
    bucket.append(now_ts)

    clean = value.strip()
    if type == 'upi_id':
        if not re.fullmatch(r'[A-Za-z0-9._-]{2,100}@[A-Za-z0-9.-]{2,64}', clean):
            raise HTTPException(status_code=422, detail='Enter a valid UPI ID.')
        matches = db.query(FraudReport.status).filter(
            func.lower(func.trim(FraudReport.suspected_identifier)) == clean.casefold()
        ).all()
    else:
        digits = _normalise_phone(clean)
        if len(digits) != 10 or not digits[0] in '6789':
            raise HTTPException(status_code=422, detail='Enter a valid 10-digit Indian phone number, optionally with +91.')
        matches = db.query(FraudReport.status).filter(
            func.right(func.regexp_replace(FraudReport.suspected_phone, r'[^0-9]', '', 'g'), 10) == digits
        ).all()

    distribution = {}
    for (status_value,) in matches:
        key = (status_value or 'unknown').replace('_', ' ').title()
        distribution[key] = distribution.get(key, 0) + 1
    count = len(matches)
    if count == 0:
        concern = 'No matching reports found'
        explanation = 'No exact match was found in the FinIntel reports currently available for screening. This does not establish that the identifier is safe.'
    elif count == 1:
        concern = 'Limited reported associations'
        explanation = 'One available report contains this exact identifier. A report is an allegation or reported association, not proof of fraud.'
    else:
        concern = 'Multiple reported associations'
        explanation = f'{count} available reports contain this exact identifier. Repeated appearance is a reason for caution and further verification, not proof of wrongdoing.'

    recommendations = [
        'Verify the recipient and payment purpose through a trusted, independent channel before paying.',
        'Do not share your OTP, UPI PIN, password or other authentication details.',
        'If anything seems unusual, stop the transaction and contact your bank or payment provider through its official channel.'
    ]
    return {
        'identifier_type': type, 'match_count': count, 'status_distribution': distribution,
        'concern_level': concern, 'explanation': explanation, 'recommendations': recommendations,
        'notice': 'Matches are reported associations only. They do not prove fraud or identify a person as a fraudster.'
    }

@router.get('/summary')
def report_summary(current_user: User = Depends(require_roles('citizen')), db: Session = Depends(get_db)):
    rows = db.query(FraudReport.status).filter(FraudReport.citizen_id == current_user.id).all()
    statuses = [x[0] for x in rows]
    return {'total': len(statuses), 'review': sum(s in {'submitted', 'under_review'} for s in statuses),
            'investigation': sum(s == 'under_investigation' for s in statuses),
            'resolved': sum(s in {'resolved', 'closed'} for s in statuses)}


@router.get('')
def list_reports(current_user: User = Depends(require_roles('citizen')), db: Session = Depends(get_db)):
    reports = db.query(FraudReport).filter(FraudReport.citizen_id == current_user.id).order_by(FraudReport.created_at.desc()).all()
    return {'items': [{'id': str(r.id), 'reference': r.reference, 'category': r.category,
                       'incident_date': r.incident_date, 'created_at': r.created_at,
                       'amount': float(r.amount) if r.amount is not None else None, 'status': r.status} for r in reports],
            'total': len(reports), 'totalPages': 1}


@router.get('/{report_id}')
def get_report(report_id: UUID, current_user: User = Depends(require_roles('citizen')), db: Session = Depends(get_db)):
    report = _report_or_404(db, report_id, current_user)
    return _payload(report, db)


@router.get('/{report_id}/evidence/{evidence_id}')
def download_evidence(report_id: UUID, evidence_id: UUID, current_user: User = Depends(require_roles('citizen')), db: Session = Depends(get_db)):
    report = _report_or_404(db, report_id, current_user)
    item = db.query(ReportEvidence).filter(ReportEvidence.id == evidence_id, ReportEvidence.report_id == report.id).first()
    if not item:
        raise HTTPException(status_code=404, detail='Evidence not found')
    path = UPLOAD_DIR / item.stored_name
    if not path.is_file():
        raise HTTPException(status_code=404, detail='Evidence file is unavailable')
    return FileResponse(path, media_type=item.media_type, filename=item.original_name, content_disposition_type='attachment')


_LINK_CHECKS = defaultdict(deque)
_LINK_CHECK_LIMIT = 10
_LINK_CHECK_WINDOW = 60
_URL_PATTERN = re.compile(r'https?://[^\s<>"\'`]+', re.IGNORECASE)


def _normalise_url(value: str) -> str:
    from urllib.parse import urlsplit, urlunsplit
    from ipaddress import ip_address
    raw = value.strip().rstrip('.,;:!?)]}')
    if len(raw) > 2048 or not re.match(r'^https?://', raw, re.IGNORECASE):
        raise ValueError('Enter a complete URL beginning with http:// or https://.')
    parts = urlsplit(raw)
    if parts.scheme.lower() not in {'http', 'https'} or not parts.hostname or parts.username or parts.password:
        raise ValueError('This URL format is not supported.')
    host = parts.hostname.rstrip('.').encode('idna').decode('ascii').lower()
    if len(host) > 253 or '..' in host:
        raise ValueError('Enter a valid website hostname.')
    try:
        ip = ip_address(host)
        if not ip.is_global:
            raise ValueError('Private or local network URLs cannot be checked.')
    except ValueError as exc:
        if str(exc) == 'Private or local network URLs cannot be checked.':
            raise
    if host in {'localhost', 'localhost.localdomain'} or host.endswith(('.localhost', '.local', '.internal')):
        raise ValueError('Private or local network URLs cannot be checked.')
    port = parts.port
    netloc = host + (f':{port}' if port and not ((parts.scheme.lower() == 'http' and port == 80) or (parts.scheme.lower() == 'https' and port == 443)) else '')
    path = parts.path or '/'
    return urlunsplit((parts.scheme.lower(), netloc, path, parts.query, ''))


@router.get('/link-check')
def check_suspicious_link(
    url: str = Query(..., min_length=10, max_length=2048),
    current_user: User = Depends(require_roles('citizen')),
    db: Session = Depends(get_db)
):
    """Screen URL text against available reports and simple URL warning patterns; never fetch the URL."""
    now_ts = monotonic_time.monotonic()
    bucket = _LINK_CHECKS[str(current_user.id)]
    while bucket and now_ts - bucket[0] > _LINK_CHECK_WINDOW:
        bucket.popleft()
    if len(bucket) >= _LINK_CHECK_LIMIT:
        raise HTTPException(status_code=429, detail='Too many link checks. Please wait a minute before trying again.')
    bucket.append(now_ts)
    try:
        clean_url = _normalise_url(url)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    # Search exact normalised URL occurrences in fields citizens may have supplied.
    rows = db.query(FraudReport.status, FraudReport.description, FraudReport.suspected_party,
                    FraudReport.suspected_email, FraudReport.suspected_identifier).all()
    matches = []
    for row in rows:
        fields = [row.description or '', row.suspected_party or '', row.suspected_email or '', row.suspected_identifier or '']
        found = False
        for field in fields:
            for candidate in _URL_PATTERN.findall(field):
                try:
                    if _normalise_url(candidate) == clean_url:
                        found = True
                        break
                except ValueError:
                    continue
            if found:
                break
        if found:
            matches.append(row.status or 'unknown')

    from urllib.parse import urlsplit
    parts = urlsplit(clean_url)
    host = parts.hostname or ''
    warnings = []
    if parts.scheme.lower() != 'https':
        warnings.append('The link does not use HTTPS encryption.')
    if host.startswith('xn--') or '.xn--' in host:
        warnings.append('The hostname uses internationalised/punycode characters; check for look-alike domains.')
    if re.fullmatch(r'\d{1,3}(?:\.\d{1,3}){3}', host):
        warnings.append('The link uses a raw IP address instead of a recognisable domain name.')
    if len(host.split('.')) >= 5:
        warnings.append('The hostname contains many subdomains; verify the registered domain carefully.')
    if any(term in (parts.path + '?' + parts.query).casefold() for term in ('login', 'verify', 'wallet', 'kyc', 'password', 'otp', 'claim')):
        warnings.append('The URL contains a sign-in, verification or account-related keyword. This alone does not indicate fraud.')
    count = len(matches)
    if count:
        concern = 'High concern' if count > 1 else 'Caution'
        explanation = f'The same URL appears in {count} report(s) available to FinIntel. These are reported associations, not a finding that the website or its operator is fraudulent.'
    elif warnings:
        concern = 'Caution'
        explanation = 'No exact URL match was found in available FinIntel reports, but basic URL warning patterns were detected.'
    else:
        concern = 'No match found'
        explanation = 'No exact URL match or listed basic warning pattern was found. This does not establish that the website is legitimate or safe.'
    return {'url': clean_url, 'match_count': count, 'concern_level': concern,
            'explanation': explanation, 'warning_signs': warnings,
            'notice': 'FinIntel does not visit, scan, or certify the destination website. Results are limited to available reports and basic URL text patterns.'}
