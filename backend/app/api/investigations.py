import os
import hashlib
from pathlib import Path
from collections import Counter
from datetime import datetime, timezone
from typing import Literal
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query, File, Form, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from app.api.citizen_reports import UPLOAD_DIR
from app.api.ownership import audit
from app.models.fraud_report import FraudReport as R, ReportEvidence as Ev, ReportUpdate
from app.models.evidence import EvidenceReview, EvidenceCustodyEvent
from app.models.investigation import InvestigationCase as C, CaseEvent, STATUSES, PRIORITIES
from app.models.role import Role
from app.models.user import User
from app.services.mailer import send_mail
from app.models.user_role import UserRole
from app.security.dependencies import get_db
from app.security.roles import require_roles

router = APIRouter(prefix="/api/v1/analyst", tags=["Investigations"])
NEXT = {"pending_review": ["under_investigation"],
        "under_investigation": ["awaiting_information", "resolved"],
        "awaiting_information": ["under_investigation", "resolved"],
        "resolved": ["closed", "under_investigation"], "closed": []}
# What the citizen's report tracking shows for each case status
REPORT_STATUS = {"pending_review": "submitted", "under_investigation": "under_investigation",
                 "awaiting_information": "under_review", "resolved": "resolved", "closed": "closed"}
CITIZEN_STATUS_LABELS = {"pending_review": "Under Review", "under_investigation": "Under Investigation",
                         "awaiting_information": "Action Required", "resolved": "Resolved", "closed": "Closed"}
ENTITY = {"transaction": R.transaction_ref, "phone": R.suspected_phone, "email": R.suspected_email,
          "identifier": R.suspected_identifier, "party": R.suspected_party}

def staff(db=Depends(get_db), me=Depends(require_roles("analyst", "admin"))):
    me.is_admin = bool(db.query(Role).join(UserRole).filter(UserRole.user_id == me.id, Role.name == "admin").first())
    if not me.is_admin and me.approval_status != "approved":
        raise HTTPException(403, "An approved analyst account is required")
    return me

def now():
    return datetime.now(timezone.utc)

def visible(db, me):
    """Admin: every report. Analyst: own cases plus reports nobody holds yet."""
    q = db.query(R, C).outerjoin(C, C.report_id == R.id)
    return q if me.is_admin else q.filter(or_(C.analyst_id == me.id, C.analyst_id.is_(None) & (R.status != "closed")))

def indicators(db):
    """Returns a function giving factual indicators for a report. They are review prompts, not proof of fraud."""
    seen = {name: Counter(v.strip().lower() for (v,) in db.query(col) if v and v.strip())
            for name, col in ENTITY.items() if name != "party"}
    with_files = {i for (i,) in db.query(Ev.report_id).distinct()}
    high = float(os.getenv("HIGH_AMOUNT_INR", "100000"))
    def of(r):
        out = [f"repeated_{n}" for n, c in seen.items()
               if c[(getattr(r, ENTITY[n].key) or "").strip().lower()] > 1]
        if r.amount is not None and float(r.amount) >= high:
            out.append("high_amount")
        if r.id in with_files:
            out.append("has_evidence")
        return out
    return of

def priority_recommendation(report, case):
    """Recommend review order from a saved, explainable assessment; never changes analyst priority."""
    score = report.risk_score
    level = (report.risk_level or "unassessed").casefold()
    reasons = []
    if level == "insufficient_data" or score is None:
        recommended = "assessment_needed"
        reasons.append("Run a risk assessment: structured information is insufficient or no assessment is stored.")
    elif level == "no_signals" or (int(score or 0) == 0 and "no configured" in (report.risk_reasons or "").casefold()):
        recommended = "standard_review"
        reasons.append("No configured screening signals were found. This is not a low-risk finding.")
    else:
        score = max(0, min(100, int(score)))
        if score >= 75:
            recommended = "critical"
        elif score >= 50:
            recommended = "high"
        elif score >= 25:
            recommended = "medium"
        else:
            recommended = "standard_review"
        import re
        for line in (report.risk_reasons or "").splitlines():
            match = re.match(r"^- (.*?) \(\+(\d+)\): (.*)$", line.strip())
            if match:
                reasons.append(f"{match.group(1)} (+{match.group(2)}): {match.group(3)}")
        if not reasons:
            reasons.append(f"Latest stored rule-based screening score: {score}/100.")
    status = case.status if case else "pending_review"
    if status == "pending_review":
        reasons.append("Awaiting initial analyst review.")
    elif status == "awaiting_information":
        reasons.append("Additional information is awaited.")
    return {"recommended_priority": recommended, "priority_reasons": reasons,
            "assessment_score": score, "assessment_level": level,
            "manual_priority": case.priority if case else None}


def row(r, c, flags):
    recommendation = priority_recommendation(r, c)
    return {"report_id": r.id, "report_reference": r.reference, "case_id": c and c.id, "case_reference": c and c.reference,
            "category": r.category, "amount": r.amount, "incident_date": r.incident_date, "submitted_at": r.created_at,
            "status": c.status if c else "pending_review", "priority": c.priority if c else None,
            "indicators": flags(r), "assigned": bool(c and c.analyst_id),
            "assigned_at": c and c.assigned_at, "updated_at": c.updated_at if c else r.updated_at,
            **recommendation}

def listing(db, me, mine=False, q="", status=None, priority=None, indicator="", category="",
            sort="submitted_at", order="desc", page=1, size=20):
    query = visible(db, me)
    if mine:
        query = query.filter(C.analyst_id == me.id)
    if q:
        query = query.filter(or_(*[col.icontains(q, autoescape=True)
                                   for col in (C.reference, R.reference, R.category, R.transaction_ref)]))
    if category:
        query = query.filter(R.category == category)
    flags = indicators(db)
    items = [row(r, c, flags) for r, c in query]
    items = [i for i in items if (not status or i["status"] == status) and (not priority or i["priority"] == priority)
             and (not indicator or indicator in i["indicators"])]
    rank = lambda v: PRIORITIES.index(v) if v in PRIORITIES else v
    have = [i for i in items if i[sort] is not None]
    have.sort(key=lambda i: rank(i[sort]), reverse=order == "desc")
    items = have + [i for i in items if i[sort] is None]
    return {"total": len(items), "page": page, "size": size, "items": items[(page - 1) * size:page * size]}

def filters(q: str = Query("", max_length=40), status: Literal[STATUSES] | None = None,
            priority: Literal[PRIORITIES] | None = None, indicator: str = "", category: str = "",
            sort: Literal["submitted_at", "updated_at", "amount", "priority", "status"] = "submitted_at",
            order: Literal["asc", "desc"] = "desc", page: int = Query(1, ge=1), size: int = Query(20, ge=1, le=100)):
    return locals()

@router.get("/queue")
def queue(f=Depends(filters), db=Depends(get_db), me=Depends(staff)):
    return listing(db, me, **f)

@router.get("/cases/mine")
def mine(f=Depends(filters), db=Depends(get_db), me=Depends(staff)):
    return listing(db, me, mine=True, **f)


@router.get("/prioritisation")
def prioritisation(db=Depends(get_db), me=Depends(staff)):
    """Return explainable case-review recommendations without modifying manual priorities."""
    pairs = visible(db, me).all()
    flags = indicators(db)
    active = []
    for report, case in pairs:
        status = case.status if case else "pending_review"
        if status in ("resolved", "closed"):
            continue
        item = row(report, case, flags)
        item["can_open"] = bool(case and (me.is_admin or case.analyst_id == me.id))
        active.append(item)
    order = {"critical": 0, "high": 1, "medium": 2, "standard_review": 3, "assessment_needed": 4}
    active.sort(key=lambda item: (order.get(item["recommended_priority"], 5),
                                  -(item["assessment_score"] or 0),
                                  item["submitted_at"].timestamp() if item["submitted_at"] else 0))
    counts = Counter(item["recommended_priority"] for item in active)
    return {
        "total_active": len(active),
        "summary": {key: counts.get(key, 0) for key in ("critical", "high", "medium", "standard_review", "assessment_needed")},
        "items": active[:8],
        "notice": "Recommendations organise analyst review using saved rule-based screening results. They are not fraud findings and do not change analyst-assigned priorities."
    }

def event(db, case, me, kind, detail):
    db.add(CaseEvent(case_id=case.id, actor_id=me.id, kind=kind, detail=detail))
    case.updated_at = now()
    audit(db, me.email, f"case_{kind}", case.reference)

def assign(db, report_id, analyst, me):
    report = db.query(R).filter(R.id == report_id).with_for_update().first()
    if not report:
        raise HTTPException(404, "Report not found")
    case = db.query(C).filter(C.report_id == report.id).first()
    if case and case.analyst_id and not me.is_admin:
        raise HTTPException(409, "This report is not available to claim")
    if report.status == "closed" or (case and case.status == "closed"):
        raise HTTPException(409, "A closed report cannot be assigned")
    if not case:
        case = C(reference="CASE-" + report.reference[-20:], report_id=report.id)
        db.add(case)
        db.flush()
    case.analyst_id, case.assigned_at = analyst.id, now()
    event(db, case, me, "assigned", f"Assigned to {analyst.full_name}")
    db.commit()
    return {"case_id": case.id, "case_reference": case.reference}

@router.post("/reports/{report_id}/claim", status_code=201)
def claim(report_id: UUID, db=Depends(get_db), me=Depends(staff)):
    if me.is_admin:
        raise HTTPException(403, "Administrators assign cases to an analyst")
    return assign(db, report_id, me, me)

class Assign(BaseModel):
    analyst_id: UUID

@router.put("/reports/{report_id}/assignee")
def reassign(report_id: UUID, data: Assign, db=Depends(get_db), me=Depends(staff)):
    if not me.is_admin:
        raise HTTPException(403, "Only the Main Administrator can assign or reassign cases")
    target = db.query(User).join(UserRole, UserRole.user_id == User.id).join(Role, Role.id == UserRole.role_id).filter(
        User.id == data.analyst_id, Role.name == "analyst", User.is_active, User.approval_status == "approved").first()
    if not target:
        raise HTTPException(422, "Choose an active, approved analyst")
    return assign(db, report_id, target, me)

def own_case(db, case_id, me, lock=False):
    q = db.query(C).filter(C.id == case_id)
    case = (q.with_for_update() if lock else q).first()
    if not case or (not me.is_admin and case.analyst_id != me.id):
        raise HTTPException(404, "Case not found")
    return case

def _assessment_coverage(explanation):
    """Read persisted coverage metadata from the human-readable assessment explanation."""
    match = __import__("re").search(
        r"^Coverage: (\d+)/(\d+) structured fields populated; (\d+) other visible reports checked\.$",
        explanation or "", __import__("re").MULTILINE
    )
    if not match:
        return None
    return {
        "populated_fields": int(match.group(1)),
        "total_fields": int(match.group(2)),
        "other_reports_checked": int(match.group(3)),
    }


@router.get("/cases/{case_id}")
def detail(case_id: UUID, db=Depends(get_db), me=Depends(staff)):
    case = own_case(db, case_id, me)
    r = db.get(R, case.report_id)
    report = {k: getattr(r, k) for k in (  # no citizen identity or contact details
        "reference", "category", "incident_date", "incident_time", "description", "amount", "transaction_ref",
        "payment_method", "provider", "suspected_party", "suspected_phone", "suspected_email",
        "suspected_identifier", "created_at")}
    history = db.query(CaseEvent, User.full_name).outerjoin(User, User.id == CaseEvent.actor_id).filter(
        CaseEvent.case_id == case.id).order_by(CaseEvent.created_at)
    evidence_rows = db.query(Ev).filter(Ev.report_id == r.id).order_by(Ev.created_at.asc()).all()
    evidence_items = [_evidence_payload(db, item, me) for item in evidence_rows]
    db.commit()
    return {**row(r, case, indicators(db)), "findings": case.findings, "started_at": case.started_at,
            "completed_at": case.completed_at, "allowed_statuses": NEXT[case.status], "report": report,
            "assessment": None if r.risk_score is None and r.risk_level == "unassessed" else
                          {"classification": r.risk_level, "score": r.risk_score, "explanation": r.risk_reasons,
                           "factors": [{"label": match.group(1), "points": int(match.group(2)), "detail": match.group(3)}
                                       for line in (r.risk_reasons or "").splitlines()
                                       if (match := __import__("re").match(r"^- (.*?) \(\+(\d+)\): (.*)$", line))],
                           "coverage": _assessment_coverage(r.risk_reasons),
                           "method": "rule_based_screening", "assessed_at": r.updated_at},
            "evidence": evidence_items,
            "history": [{"kind": e.kind, "detail": e.detail, "by": name, "at": e.created_at} for e, name in history]}

def _normalise_entity_value(field, value):
    """Normalise comparable report identifiers without merging different entity types."""
    value = (value or "").strip().casefold()
    if not value:
        return ""
    if field == "suspected_phone":
        digits = "".join(ch for ch in value if ch.isdigit())
        return digits if len(digits) >= 7 else "".join(value.split())
    if field == "transaction_ref":
        return "".join(value.split())
    return " ".join(value.split())


@router.post("/cases/{case_id}/assessment")
def run_risk_assessment(case_id: UUID, db=Depends(get_db), me=Depends(staff)):
    """Run explainable cross-report screening. Signals prioritise review; they do not prove fraud."""
    case = own_case(db, case_id, me, lock=True)
    if case.status == "closed":
        raise HTTPException(409, "A closed case cannot be reassessed")

    report = db.get(R, case.report_id)
    visible_reports = [(other, other_case) for other, other_case in visible(db, me).all()
                       if other.id != report.id]
    entity_fields = ("transaction_ref", "suspected_identifier", "suspected_phone", "suspected_email")
    weights = {"transaction_ref": 35, "suspected_identifier": 25,
               "suspected_phone": 15, "suspected_email": 15}
    labels = {
        "transaction_ref": "Transaction reference appears in other reports",
        "suspected_identifier": "UPI / other identifier appears in other reports",
        "suspected_phone": "Phone number appears in other reports",
        "suspected_email": "Email address appears in other reports",
    }
    current_values = {
        field: _normalise_entity_value(field, getattr(report, field, None))
        for field in entity_fields
    }

    # Score each linked report once, using its strongest exact identifier match.
    strongest_match_by_report = {}
    matches_by_field = {field: [] for field in entity_fields}
    for field in entity_fields:
        value = current_values[field]
        if not value:
            continue
        for other, _other_case in visible_reports:
            other_value = _normalise_entity_value(field, getattr(other, field, None))
            if other_value and other_value == value:
                matches_by_field[field].append(other)
                candidate = (weights[field], field)
                previous = strongest_match_by_report.get(other.id)
                if previous is None or candidate[0] > previous[0]:
                    strongest_match_by_report[other.id] = candidate

    allocated_points = Counter()
    for points, field in strongest_match_by_report.values():
        allocated_points[field] += points

    # Keep the displayed factor contributions consistent with the 100-point cap.
    scored_points_by_field = {}
    remaining_points = 100
    for field in entity_fields:
        contribution = min(allocated_points[field], remaining_points)
        scored_points_by_field[field] = contribution
        remaining_points -= contribution

    factors = []
    for field in entity_fields:
        matches = matches_by_field[field]
        points = scored_points_by_field[field]
        if matches:
            factors.append({
                "code": f"repeated_{field}", "label": labels[field],
                "points": points, "kind": "scored",
                "detail": (
                    f"The exact normalised value appears in {len(matches)} other visible report(s). "
                    "Each linked report contributes only its strongest matching identifier type."
                ),
            })

    # Context-only factors help analysts understand links without inflating scores.
    multi_linked = []
    for other_id in strongest_match_by_report:
        type_count = sum(
            any(item.id == other_id for item in matches_by_field[field])
            for field in entity_fields
        )
        if type_count >= 2:
            multi_linked.append(other_id)
    if multi_linked:
        factors.append({
            "code": "multi_entity_link", "label": "Multiple entity types connect reports",
            "points": 0, "kind": "context",
            "detail": (
                f"At least two different identifier types connect this report to {len(multi_linked)} "
                "other visible report(s). Context only; overlapping matches do not add extra score."
            ),
        })

    recurring_fields = [field for field, matches in matches_by_field.items() if len(matches) >= 2]
    if recurring_fields:
        linked_ids = set().union(*(
            {other.id for other in matches_by_field[field]} for field in recurring_fields
        ))
        factors.append({
            "code": "multi_report_cluster", "label": "Identifier recurs across multiple reports",
            "points": 0, "kind": "context",
            "detail": (
                f"One or more identifier values recur across {len(linked_ids)} other visible report(s). "
                "This is a linkage pattern, not confirmed wrongdoing."
            ),
        })

    high_amount = float(os.getenv("HIGH_AMOUNT_INR", "100000"))
    if report.amount is not None and float(report.amount) >= high_amount:
        factors.append({
            "code": "high_amount_context",
            "label": "Reported amount meets configured review threshold",
            "points": 0, "kind": "context",
            "detail": (
                f"Reported amount is ₹{float(report.amount):,.2f}; configured threshold is "
                f"₹{high_amount:,.2f}. Amount alone does not increase the screening score "
                "or establish suspicious activity."
            ),
        })

    has_evidence = db.query(Ev.id).filter(Ev.report_id == report.id).first() is not None
    if has_evidence:
        factors.append({
            "code": "evidence_attached_context", "label": "Supporting evidence is attached",
            "points": 0, "kind": "context",
            "detail": (
                "An attachment is available for analyst review. Its presence does not establish "
                "authenticity or support the allegation by itself."
            ),
        })

    score = sum(scored_points_by_field.values())
    populated_fields = sum(bool(value) for value in current_values.values())
    if report.amount is not None:
        populated_fields += 1
    total_fields = len(entity_fields) + 1
    coverage_line = (
        f"Coverage: {populated_fields}/{total_fields} structured fields populated; "
        f"{len(visible_reports)} other visible reports checked."
    )

    if not visible_reports or populated_fields < 2:
        level = "insufficient_data"
        explanation = (
            "There is not enough structured information or comparison data to run a meaningful "
            "cross-report screening assessment. Add or verify relevant transaction or entity "
            "details, and reassess when comparable reports are available. This is not a low-risk finding."
        )
    elif score >= 75:
        level, explanation = "high", "Rule-based screening identified repeated-identifier review signals."
    elif score >= 50:
        level, explanation = "elevated", "Rule-based screening identified repeated-identifier review signals."
    elif score >= 25:
        level, explanation = "moderate", "Rule-based screening identified repeated-identifier review signals."
    elif score > 0:
        level, explanation = "low", "A limited repeated-identifier review signal was identified."
    else:
        level = "no_signals"
        explanation = (
            "No configured repeated-identifier screening signals were identified in the other "
            "reports visible to this analyst. This does not mean the report is safe or that risk "
            "is low; the available rules may not detect the behaviour described."
        )

    factor_lines = [
        f"- {item['label']} (+{item['points']}): {item['detail']}"
        for item in factors
    ]
    explanation += "\n" + coverage_line
    explanation += "\nScoring: Each other report contributes at most once, using its strongest exact identifier match."
    if factor_lines:
        explanation += "\n\nReview signals and context:\n" + "\n".join(factor_lines)
    explanation += (
        "\n\nThe score is a rule-based review-prioritisation aid, not a probability of fraud "
        "or a finding of wrongdoing. It uses only structured report fields and other reports "
        "visible to this account. Shared identifiers can be reused legitimately or entered "
        "incorrectly; verify source records before taking action. Supporting files and reported "
        "amounts do not add score points."
    )

    report.risk_score = score
    report.risk_level = level
    report.risk_reasons = explanation
    event(db, case, me, "assessment", f"Rule-based cross-report screening completed: {level} ({score}/100)")
    db.commit()
    db.refresh(report)
    return {
        "classification": level, "score": score, "explanation": explanation,
        "factors": factors,
        "coverage": {
            "populated_fields": populated_fields,
            "total_fields": total_fields,
            "other_reports_checked": len(visible_reports),
        },
        "method": "rule_based_screening", "assessed_at": report.updated_at,
    }


EVIDENCE_CATEGORIES = ("transaction_record", "bank_statement", "communication", "identity_document", "other")
EVIDENCE_STATUSES = ("pending_review", "verified", "rejected", "needs_more_info")
EVIDENCE_ALLOWED = {".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}
EVIDENCE_MAX_BYTES = 5 * 1024 * 1024


def _evidence_payload(db, item, me):
    path = UPLOAD_DIR / item.stored_name
    review = db.query(EvidenceReview).filter(EvidenceReview.evidence_id == item.id).first()
    current_hash = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None
    if review is None and current_hash:
        # Legacy files get a baseline at first access; this does not prove original upload-time integrity.
        review = EvidenceReview(evidence_id=item.id, category="other", review_status="pending_review", sha256=current_hash)
        db.add(review)
        db.flush()
        db.add(EvidenceCustodyEvent(evidence_id=item.id, actor_id=me.id, action="baseline_recorded",
            details="Integrity baseline first recorded during Evidence Intelligence rollout. Original upload-time integrity cannot be independently established.", sha256=current_hash))
    integrity = "unavailable" if not current_hash else ("intact" if review and review.sha256 == current_hash else "mismatch")
    events = db.query(EvidenceCustodyEvent, User.full_name).outerjoin(User, User.id == EvidenceCustodyEvent.actor_id).filter(
        EvidenceCustodyEvent.evidence_id == item.id).order_by(EvidenceCustodyEvent.created_at.desc()).limit(20).all()
    return {"id": str(item.id), "name": item.original_name, "media_type": item.media_type,
        "size_bytes": item.size_bytes, "created_at": item.created_at,
        "category": review.category if review else "other",
        "review_status": review.review_status if review else "pending_review",
        "review_notes": review.notes if review else None,
        "sha256": review.sha256 if review else None, "integrity": integrity,
        "reviewed_at": review.reviewed_at if review else None,
        "custody": [{"action": ev.action, "details": ev.details, "by": name or "Account unavailable", "at": ev.created_at}
                    for ev, name in events]}


class EvidenceReviewUpdate(BaseModel):
    category: Literal[EVIDENCE_CATEGORIES] | None = None
    review_status: Literal[EVIDENCE_STATUSES] | None = None
    notes: str | None = Field(None, max_length=3000)


@router.post("/cases/{case_id}/evidence", status_code=201)
async def upload_case_evidence(case_id: UUID, file: UploadFile = File(...),
        category: str = Form("other"), notes: str = Form(""), db=Depends(get_db), me=Depends(staff)):
    case = own_case(db, case_id, me, lock=True)
    if case.status == "closed":
        raise HTTPException(409, "Evidence cannot be added to a closed case")
    if category not in EVIDENCE_CATEGORIES:
        raise HTTPException(422, "Choose a valid evidence category")
    ext = Path(file.filename or "").suffix.lower()
    if ext not in EVIDENCE_ALLOWED:
        raise HTTPException(415, "Only PDF, PNG and JPG evidence files are allowed")
    content = await file.read(EVIDENCE_MAX_BYTES + 1)
    if not content or len(content) > EVIDENCE_MAX_BYTES:
        raise HTTPException(413, "Evidence file must be between 1 byte and 5 MB")
    valid = ((ext == ".pdf" and content.startswith(b"%PDF-")) or
             (ext == ".png" and content.startswith(b"\x89PNG\r\n\x1a\n")) or
             (ext in {".jpg", ".jpeg"} and content.startswith(b"\xff\xd8\xff")))
    if not valid:
        raise HTTPException(415, "The uploaded file does not match its file type")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    original = Path(file.filename or "evidence").name[:255]
    stored = f"{__import__('uuid').uuid4().hex}{ext}"
    path = UPLOAD_DIR / stored
    digest = hashlib.sha256(content).hexdigest()
    try:
        path.write_bytes(content)
        item = Ev(report_id=case.report_id, original_name=original, stored_name=stored,
                  media_type=EVIDENCE_ALLOWED[ext], size_bytes=len(content))
        db.add(item)
        db.flush()
        db.add(EvidenceReview(evidence_id=item.id, category=category, review_status="pending_review",
                              sha256=digest, notes=notes.strip() or None))
        db.add(EvidenceCustodyEvent(evidence_id=item.id, actor_id=me.id, action="uploaded_by_analyst",
            details="Analyst added supporting evidence to the investigation.", sha256=digest))
        event(db, case, me, "evidence", f"Evidence added: {original}")
        db.commit()
        db.refresh(item)
        return _evidence_payload(db, item, me)
    except Exception:
        db.rollback()
        path.unlink(missing_ok=True)
        raise


@router.patch("/cases/{case_id}/evidence/{evidence_id}")
def update_evidence_review(case_id: UUID, evidence_id: UUID, data: EvidenceReviewUpdate,
                           db=Depends(get_db), me=Depends(staff)):
    case = own_case(db, case_id, me, lock=True)
    if case.status == "closed":
        raise HTTPException(409, "Evidence review cannot be changed on a closed case")
    item = db.query(Ev).filter(Ev.id == evidence_id, Ev.report_id == case.report_id).first()
    if not item:
        raise HTTPException(404, "Evidence not found")
    _evidence_payload(db, item, me)
    review = db.query(EvidenceReview).filter(EvidenceReview.evidence_id == item.id).first()
    if review is None:
        raise HTTPException(404, "Evidence file is unavailable for review")
    file_path = UPLOAD_DIR / item.stored_name
    if not file_path.is_file():
        raise HTTPException(404, "Evidence file is unavailable")
    current_hash = hashlib.sha256(file_path.read_bytes()).hexdigest()
    if current_hash != review.sha256 and data.review_status == "verified":
        raise HTTPException(409, "The file hash does not match its recorded baseline. Do not mark it reviewed until the integrity issue is resolved.")
    if data.category is not None and data.category != review.category:
        old = review.category
        review.category = data.category
        db.add(EvidenceCustodyEvent(evidence_id=item.id, actor_id=me.id, action="category_changed",
            details=f"Evidence category changed from {old} to {data.category}.", sha256=review.sha256))
    if data.notes is not None and data.notes.strip() != (review.notes or ""):
        review.notes = data.notes.strip() or None
        db.add(EvidenceCustodyEvent(evidence_id=item.id, actor_id=me.id, action="review_note_updated",
            details="Evidence review note updated.", sha256=review.sha256))
    if data.review_status is not None and data.review_status != review.review_status:
        old = review.review_status
        review.review_status = data.review_status
        review.reviewed_by = me.id if data.review_status != "pending_review" else None
        review.reviewed_at = now() if data.review_status != "pending_review" else None
        db.add(EvidenceCustodyEvent(evidence_id=item.id, actor_id=me.id, action="review_status_changed",
            details=f"Review status changed from {old} to {data.review_status}. This records analyst review, not independent proof of authenticity.", sha256=review.sha256))
    event(db, case, me, "evidence_review", f"Evidence review updated: {item.original_name}")
    db.commit()
    db.refresh(item)
    return _evidence_payload(db, item, me)


@router.get("/cases/{case_id}/evidence/{evidence_id}")
def evidence(case_id: UUID, evidence_id: UUID, db=Depends(get_db), me=Depends(staff)):
    case = own_case(db, case_id, me)
    item = db.query(Ev).filter(Ev.id == evidence_id, Ev.report_id == case.report_id).first()
    if not item or not (UPLOAD_DIR / item.stored_name).is_file():
        raise HTTPException(404, "Evidence not found")
    review = db.query(EvidenceReview).filter(EvidenceReview.evidence_id == item.id).first()
    digest = hashlib.sha256((UPLOAD_DIR / item.stored_name).read_bytes()).hexdigest()
    db.add(EvidenceCustodyEvent(evidence_id=item.id, actor_id=me.id, action="accessed",
        details="Evidence file viewed or downloaded by an authorised analyst.", sha256=digest))
    audit(db, me.email, "evidence_viewed", case.reference)
    db.commit()
    return FileResponse(UPLOAD_DIR / item.stored_name, media_type=item.media_type, filename=item.original_name)

class Note(BaseModel):
    note: str = Field(min_length=3, max_length=5000)

class Update(BaseModel):
    status: Literal[STATUSES] | None = None
    priority: Literal[PRIORITIES] | None = None
    findings: str | None = Field(None, min_length=10, max_length=10000)

@router.post("/cases/{case_id}/notes", status_code=201)
def add_note(case_id: UUID, data: Note, db=Depends(get_db), me=Depends(staff)):
    case = own_case(db, case_id, me, lock=True)
    if case.status == "closed":
        raise HTTPException(409, "This case is closed")
    event(db, case, me, "note", data.note.strip())
    db.commit()
    return {"message": "Note added"}

@router.patch("/cases/{case_id}")
def update(case_id: UUID, data: Update, db=Depends(get_db), me=Depends(staff)):
    case = own_case(db, case_id, me, lock=True)
    if case.status == "closed":
        raise HTTPException(409, "This case is closed")
    if data.status and data.status != case.status and data.status not in NEXT[case.status]:
        raise HTTPException(409, f"Cannot move from {case.status} to {data.status}")
    if data.findings:
        case.findings = data.findings.strip()
        event(db, case, me, "findings", case.findings)
    if data.priority and data.priority != case.priority:
        event(db, case, me, "priority", f"{case.priority} -> {data.priority}")
        case.priority = data.priority
    status_changed = bool(data.status and data.status != case.status)
    report = db.get(R, case.report_id) if status_changed else None
    citizen = db.get(User, report.citizen_id) if report else None
    if status_changed:
        if data.status == "resolved" and not case.findings:
            raise HTTPException(422, "Record findings before resolving the case")
        previous_status = case.status
        event(db, case, me, "status", f"{previous_status} -> {data.status}")
        case.status = data.status
        if data.status == "under_investigation":
            case.started_at, case.completed_at = case.started_at or now(), None
        if data.status in ("resolved", "closed"):
            case.completed_at = case.completed_at or now()
        report.status = REPORT_STATUS[case.status]
        db.add(ReportUpdate(report_id=report.id, actor_id=me.id, visibility="citizen",
                            title="Report status: " + CITIZEN_STATUS_LABELS[case.status]))
    db.commit()

    # Send only a citizen-safe status notification, after the database commit.
    # SMTP failures must not undo a successfully saved investigation update.
    email_sent = None
    if status_changed and citizen and citizen.email:
        label = CITIZEN_STATUS_LABELS[case.status]
        subject = f"FinIntel case update – {report.reference}"
        body = (
            f"Dear {citizen.full_name},\n\n"
            f"The status of your FinIntel financial fraud report ({report.reference}) "
            f"has been updated to: {label}.\n\n"
            "You can sign in to your FinIntel account to view the latest report status "
            "and any citizen-visible updates.\n\n"
            "For your privacy, this email does not include confidential investigation notes.\n\n"
            "Regards,\nFinIntel Investigation Team"
        )
        email_sent = send_mail(citizen.email, subject, body)
    return {"status": case.status, "priority": case.priority, "allowed_statuses": NEXT[case.status],
            "notification_email_sent": email_sent}

def _entity_label(kind: str) -> str:
    return {"transaction": "Transaction ID", "phone": "Phone Number", "email": "Email Address",
            "identifier": "UPI / Other Identifier", "party": "Person / Organisation"}[kind]


def _entity_id(kind: str, value: str) -> str:
    # Stable, opaque-to-the-UI identifier. The original identifier is still sent
    # separately as a query parameter and is never interpreted as SQL.
    import hashlib
    digest = hashlib.sha256(f"{kind}\0{value.strip().casefold()}".encode("utf-8")).hexdigest()[:24]
    return f"{kind}:{digest}"


def _visible_entity_rows(db, me):
    # The same visibility boundary as the investigation queue: an analyst sees
    # their assigned cases and unassigned, non-closed reports; admins see all.
    return visible(db, me).all()


def _review_indicators(reports, db):
    """Indicators are factual review prompts computed only from visible reports."""
    counts = {name: Counter((getattr(report, col.key) or "").strip().casefold()
                            for report, _case in reports
                            if getattr(report, col.key) and getattr(report, col.key).strip())
              for name, col in ENTITY.items() if name in {"transaction", "phone", "email", "identifier"}}
    visible_ids = [report.id for report, _case in reports]
    evidence_ids = set()
    if visible_ids:
        evidence_ids = {rid for (rid,) in db.query(Ev.report_id).filter(Ev.report_id.in_(visible_ids)).distinct().all()}
    high = float(os.getenv("HIGH_AMOUNT_INR", "100000"))
    result = {}
    for report, _case in reports:
        flags = [f"repeated_{name}" for name, col in ENTITY.items()
                 if name in counts and (getattr(report, col.key) or "").strip()
                 and counts[name][getattr(report, col.key).strip().casefold()] > 1]
        if report.amount is not None and float(report.amount) >= high:
            flags.append("high_amount")
        if report.id in evidence_ids:
            flags.append("has_evidence")
        result[report.id] = flags
    return result


@router.get("/entities")
def entities(q: str = Query(min_length=3, max_length=200), type: Literal[tuple(ENTITY)] | None = None,
             db=Depends(get_db), me=Depends(staff)):
    value = q.strip().casefold()
    cols = [ENTITY[type]] if type else list(ENTITY.values())
    match = or_(*[func.lower(func.trim(c)) == value for c in cols])
    allowed = visible(db, me).filter(match).all()
    visible_rows = _visible_entity_rows(db, me)
    visible_flags = _review_indicators(visible_rows, db)
    # Preserve the established response fields for existing consumers while
    # adding deduplicated, database-backed entities for the Entity UI.
    entities_by_key = {}
    for report, _case in allowed:
        for kind, col in ENTITY.items():
            raw = getattr(report, col.key)
            if raw and raw.strip().casefold() == value and (type is None or type == kind):
                key = (kind, raw.strip().casefold())
                item = entities_by_key.setdefault(key, {"id": _entity_id(kind, raw), "type": _entity_label(kind),
                    "entity_type": kind, "identifier": raw.strip(), "report_count": 0})
                item["report_count"] += 1
    return {"query": q, "total_reports": len(allowed), "visible_reports": len(allowed),
            "matches": [{**row(r, c, lambda report: visible_flags.get(report.id, [])), "matched_on": [n for n, col in ENTITY.items()
                        if (getattr(r, col.key) or "").strip().casefold() == value]} for r, c in allowed],
            "entities": list(entities_by_key.values()),
            "notice": "A shared identifier shows that reports mention the same value. It does not prove fraud."}


@router.get("/entity-intelligence/detail")
def entity_intelligence_detail(
    q: str = Query(min_length=3, max_length=200),
    type: Literal[tuple(ENTITY)] = Query(...),
    db=Depends(get_db), me=Depends(staff)
):
    """Build an entity view from real, analyst-visible report/case records.

    Relationships mean that identifiers co-occur in the same visible report;
    they are investigative context only, not a fraud finding.
    """
    value = q.strip()
    if not value:
        raise HTTPException(422, "An entity identifier is required.")
    selected_col = ENTITY[type]
    visible_rows = _visible_entity_rows(db, me)
    selected_reports = [(r, c) for r, c in visible_rows
                        if (getattr(r, selected_col.key) or "").strip().casefold() == value.casefold()]
    if not selected_reports:
        raise HTTPException(404, "This entity was not found in records available to your account.")

    # Expand one hop from the selected entity: include other visible reports
    # that share any structured identifier with a report containing the
    # selected entity. This makes shared-identifier case clusters visible even
    # when the analyst opened the page from a transaction ID rather than UPI.
    comparable_kinds = ("transaction", "phone", "email", "identifier", "party")
    seed_values = set()
    for seed_report, _seed_case in selected_reports:
        for kind in comparable_kinds:
            raw = getattr(seed_report, ENTITY[kind].key, None)
            if raw and raw.strip():
                seed_values.add((kind, _normalise_entity_value(ENTITY[kind].key, raw)))
    network_reports = []
    for candidate, candidate_case in visible_rows:
        matched = []
        for kind in comparable_kinds:
            raw = getattr(candidate, ENTITY[kind].key, None)
            if raw and raw.strip() and (kind, _normalise_entity_value(ENTITY[kind].key, raw)) in seed_values:
                matched.append(kind)
        if matched:
            network_reports.append((candidate, candidate_case, matched))
    # Retain the seed rows even if a legacy record has no structured identifiers.
    included_ids = {r.id for r, _c, _m in network_reports}
    for seed_report, seed_case in selected_reports:
        if seed_report.id not in included_ids:
            network_reports.append((seed_report, seed_case, [type]))

    report_flags = _review_indicators(visible_rows, db)
    node_reports = {}
    node_meta = {}
    edge_reports = Counter()
    entity_cols = list(ENTITY.items())
    for report, case, _matched_kinds in network_reports:
        present = []
        for kind, col in entity_cols:
            raw = getattr(report, col.key)
            if not raw or not raw.strip():
                continue
            identifier = raw.strip()
            key = (kind, identifier.casefold())
            node_reports.setdefault(key, set()).add(report.id)
            meta = node_meta.setdefault(key, {"id": _entity_id(kind, identifier), "type": _entity_label(kind),
                "entity_type": kind, "label": identifier, "first_seen": report.created_at,
                "last_seen": report.created_at, "reports_mentioning": 0})
            if report.created_at and (meta["first_seen"] is None or report.created_at < meta["first_seen"]):
                meta["first_seen"] = report.created_at
            if report.created_at and (meta["last_seen"] is None or report.created_at > meta["last_seen"]):
                meta["last_seen"] = report.created_at
            present.append(key)
        # Every edge is backed by a single report containing both identifiers.
        for i, left in enumerate(present):
            for right in present[i + 1:]:
                edge_reports[tuple(sorted((left, right)))] += 1

    nodes = []
    for key, meta in node_meta.items():
        meta["reports_mentioning"] = len(node_reports[key])
        nodes.append({"id": meta["id"], "type": meta["type"], "entity_type": meta["entity_type"],
                      "label": meta["label"], "attributes": {"Reports mentioning": meta["reports_mentioning"],
                      "First seen": meta["first_seen"], "Last seen": meta["last_seen"]}})
    id_by_key = {key: meta["id"] for key, meta in node_meta.items()}
    edges = [{"source": id_by_key[left], "target": id_by_key[right],
              "label": f"Co-mentioned in {count} report{'s' if count != 1 else ''}",
              "description": "Both identifiers appear in the same visible fraud report. This is an investigative lead, not proof of wrongdoing."}
             for (left, right), count in edge_reports.items()]

    # Add case nodes and connect every structured entity in a report to that
    # report's case. A shared entity node therefore visibly bridges two cases.
    case_node_ids = set()
    for report, case, matched_kinds in network_reports:
        if not case or case.id in case_node_ids:
            continue
        case_node_ids.add(case.id)
        case_node_id = f"case:{case.id}"
        nodes.append({"id": case_node_id, "type": "Investigation Case", "entity_type": "case",
                      "label": case.reference or str(case.id), "case_id": str(case.id),
                      "attributes": {"Fraud category": report.category, "Investigation status": case.status,
                                     "Relationship": "Shares " + ", ".join(_entity_label(k) for k in matched_kinds)}})
        for kind, col in entity_cols:
            raw = getattr(report, col.key)
            if not raw or not raw.strip():
                continue
            entity_key = (kind, raw.strip().casefold())
            entity_node_id = id_by_key.get(entity_key)
            if entity_node_id:
                edges.append({"source": entity_node_id, "target": case_node_id,
                              "label": "Appears in case", "description":
                              "This structured identifier is recorded in this investigation's report. The link is contextual, not proof of fraud."})

    selected_flags = sorted({flag for report, _case in selected_reports for flag in report_flags.get(report.id, [])})
    flag_labels = {"repeated_transaction": "Repeated transaction reference", "repeated_phone": "Repeated phone number",
                   "repeated_email": "Repeated email address", "repeated_identifier": "Repeated identifier",
                   "high_amount": "High reported amount", "has_evidence": "Evidence attached"}
    risk_text = ("Review indicators: " + ", ".join(flag_labels.get(flag, flag) for flag in selected_flags)) \
        if selected_flags else "No stored review indicators in visible reports"
    case_rows = []
    seen_cases = set()
    for report, case, matched_kinds in network_reports:
        if not case or case.id in seen_cases:
            continue
        seen_cases.add(case.id)
        case_rows.append({
            "id": str(case.id),
            "reference": case.reference,
            "report_reference": report.reference,
            "category": report.category,
            "relationship": (f"Matched as {_entity_label(type)}" if type in matched_kinds else
                             "Connected through shared " + ", ".join(_entity_label(k) for k in matched_kinds)),
            "status": case.status,
            "priority": case.priority,
            "updated_at": case.updated_at,
            "assigned": bool(case.analyst_id),
        })

    first_seen = min((r.created_at for r, _c in selected_reports if r.created_at), default=None)
    last_seen = max((r.created_at for r, _c in selected_reports if r.created_at), default=None)
    related_cases = len(seen_cases)
    entity_nodes = [node for node in nodes if node.get("entity_type") != "case"]
    stats = {"connected": max(0, len(entity_nodes) - 1),
             "transactions": sum(1 for n in entity_nodes if n["entity_type"] == "transaction" and n["id"] != _entity_id(type, value)),
             "cases": related_cases, "types": len({n["entity_type"] for n in entity_nodes}),
             "network_reports": len(network_reports)}
    entity = {"id": _entity_id(type, value), "type": _entity_label(type), "identifier": value,
              "first_seen": first_seen, "last_seen": last_seen, "related_count": max(0, len(entity_nodes) - 1),
              "case_count": related_cases, "risk": risk_text,
              "risk_indicators": selected_flags,
              "risk_explanation": "Indicators are review prompts derived from visible report records, not case priority or confirmed findings."}
    # Surface only persisted, attributable information. These are not AI-generated
    # conclusions: case findings are analyst-entered, and risk reasons are stored
    # report assessment data. Keep the same visibility boundary as the entity query.
    insight_rows = []
    if selected_flags:
        insight_rows.append({
            "id": f"review-indicators:{_entity_id(type, value)}",
            "kind": "observed_review_indicators",
            "title": "Observed review indicators",
            "description": "Based on analyst-visible report records: " + ", ".join(
                flag_labels.get(flag, flag) for flag in selected_flags
            ) + ". These are prompts for human review, not proof of fraud.",
            "source": "Analyst-visible report records",
            "created_at": last_seen,
        })
    for report, case, _matched_kinds in network_reports:
        if case and (case.findings or "").strip():
            insight_rows.append({
                "id": f"case-finding:{case.id}",
                "kind": "analyst_finding",
                "title": "Analyst-recorded investigation finding",
                "description": case.findings.strip(),
                "source": f"Case {case.reference}",
                "created_at": case.updated_at,
            })
        assessment_text = (report.risk_reasons or "").strip()
        assessed = report.risk_level and report.risk_level != "unassessed"
        if assessment_text or assessed or report.risk_score is not None:
            details = []
            if assessed:
                details.append(f"Stored classification: {report.risk_level}")
            if report.risk_score is not None:
                details.append(f"Stored score: {report.risk_score}")
            if assessment_text:
                details.append(assessment_text)
            insight_rows.append({
                "id": f"report-assessment:{report.id}",
                "kind": "stored_assessment",
                "title": "Stored report assessment",
                "description": " ".join(details),
                "source": f"Report {report.reference}",
                "created_at": report.updated_at,
            })

    stats["network_cases"] = related_cases
    stats["network_reports"] = len(network_reports)
    return {"entity": entity, "stats": stats, "graph": {"nodes": nodes, "edges": edges},
            "cases": case_rows, "insights": insight_rows,
            "relationship_notice": "A connection means structured identifiers are shared across analyst-visible reports or co-occur in a report. It does not establish fraud or wrongdoing."}

@router.get("/analytics")
def analytics(date_from: str | None = None, date_to: str | None = None, category: str | None = None,
              status: str | None = None, priority: str | None = None, indicator: str | None = None,
              db=Depends(get_db), me=Depends(staff)):
    pairs = visible(db, me).all()
    flags = indicators(db)
    def in_range(report):
        created = report.created_at.date() if report.created_at else None
        if date_from and (created is None or created.isoformat() < date_from): return False
        if date_to and (created is None or created.isoformat() > date_to): return False
        return True
    pairs = [(r, c) for r, c in pairs if in_range(r)]
    if category: pairs = [(r, c) for r, c in pairs if r.category == category]
    if status: pairs = [(r, c) for r, c in pairs if (c.status if c else "pending_review") == status]
    if priority: pairs = [(r, c) for r, c in pairs if c and c.priority == priority]
    if indicator: pairs = [(r, c) for r, c in pairs if indicator in flags(r)]

    # Monthly report trend uses the same analyst-visible, filtered records as the KPIs.
    # Explicit date filters define the displayed window; otherwise use the available data span.
    monthly_counts = Counter(
        r.created_at.strftime("%Y-%m")
        for r, _c in pairs
        if r.created_at is not None
    )
    month_keys = []
    if date_from or date_to:
        from datetime import date as _date
        start_date = _date.fromisoformat(date_from) if date_from else None
        end_date = _date.fromisoformat(date_to) if date_to else None
        if start_date is None and monthly_counts:
            start_date = min(_date.fromisoformat(key + "-01") for key in monthly_counts)
        if end_date is None and monthly_counts:
            end_date = max(_date.fromisoformat(key + "-01") for key in monthly_counts)
        if start_date and end_date and start_date <= end_date:
            first_month = start_date.year * 12 + start_date.month - 1
            last_month = end_date.year * 12 + end_date.month - 1
            month_keys = [
                f"{index // 12:04d}-{index % 12 + 1:02d}"
                for index in range(first_month, last_month + 1)
            ]
    elif monthly_counts:
        month_keys = sorted(monthly_counts)

    reports_over_time = [
        {
            "label": datetime.strptime(key, "%Y-%m").strftime("%b %Y"),
            "value": monthly_counts.get(key, 0),
        }
        for key in month_keys
    ]

    assigned_pairs = [(r, c) for r, c in pairs if c and c.analyst_id and (me.is_admin or c.analyst_id == me.id)]
    cases = [c for _, c in assigned_pairs]
    status_counts = Counter(c.status if c else "pending_review" for r, c in pairs)
    assigned_status_counts = Counter(c.status for c in cases)
    assigned_indicator_counts = Counter(flag for r, c in assigned_pairs for flag in flags(r))
    activity_counts = (db.query(CaseEvent.kind, func.count())
                       .filter(CaseEvent.case_id.in_([c.id for c in cases]))
                       .group_by(CaseEvent.kind)) if cases else []
    recent_activity = []
    if cases:
        events = (db.query(CaseEvent, User.full_name, C.reference)
                  .join(C, C.id == CaseEvent.case_id)
                  .outerjoin(User, User.id == CaseEvent.actor_id)
                  .filter(CaseEvent.case_id.in_([c.id for c in cases]))
                  .order_by(CaseEvent.created_at.desc()).limit(8).all())
        recent_activity = [{"description": f"{event.kind.replace('_', ' ').capitalize()}: {event.detail}",
                            "actor": actor or "System", "time": event.created_at,
                            "case_reference": case_reference}
                           for event, actor, case_reference in events]
    return {"scope": "all reports" if me.is_admin else "your cases and unassigned reports",
            "eligible_reports": len(pairs), "assigned_cases": len(cases),
            "pending_review": status_counts["pending_review"], "under_investigation": status_counts["under_investigation"],
            "resolved": status_counts["resolved"], "by_status": dict(status_counts),
            "by_priority": dict(Counter(c.priority for c in cases if c.priority)),
            "by_indicator": dict(Counter(f for r, c in pairs for f in flags(r))),
            "by_category": dict(Counter(r.category for r, c in pairs)),
            "reports_over_time": reports_over_time,
            "activity": dict(activity_counts.all()) if activity_counts else {},
            "assigned_pending_review": assigned_status_counts["pending_review"],
            "assigned_under_investigation": assigned_status_counts["under_investigation"],
            "assigned_resolved": assigned_status_counts["resolved"],
            "assigned_flagged_cases": sum(1 for r, c in assigned_pairs if flags(r)),
            "assigned_by_status": dict(assigned_status_counts),
            "assigned_by_indicator": dict(assigned_indicator_counts),
            "recent_activity": recent_activity,
            "reported_amount_total": sum((r.amount or 0 for r, c in pairs), 0)}

@router.get("/security")
def security(me=Depends(staff)):
    return {"email_verified": bool(me.email_verified_at), "approval_status": me.approval_status,
            "is_active": me.is_active, "last_login_at": me.last_login_at, "created_at": me.created_at}

# Persisted intelligence report generation. All source rows use the same
# analyst visibility boundary as the investigation queue.
import csv
import io
from datetime import date as Date
from fastapi.responses import StreamingResponse
from app.models.generated_report import GeneratedIntelligenceReport


class IntelligenceReportRequest(BaseModel):
    title: str = Field(min_length=3, max_length=160)
    report_type: Literal[
        "investigation_summary", "fraud_category_analysis",
        "risk_indicator_analysis", "transaction_intelligence", "custom_report"
    ]
    date_from: Date
    date_to: Date
    description: str | None = Field(default=None, max_length=2000)


def _intelligence_report_data(data, pairs, db):
    cols = {"transaction": R.transaction_ref, "phone": R.suspected_phone,
            "email": R.suspected_email, "identifier": R.suspected_identifier}
    counts = {name: Counter((getattr(r, col.key) or "").strip().casefold()
                            for r, _c in pairs if getattr(r, col.key) and getattr(r, col.key).strip())
              for name, col in cols.items()}
    report_ids = [r.id for r, _c in pairs]
    evidence_ids = ({rid for (rid,) in db.query(Ev.report_id).filter(Ev.report_id.in_(report_ids)).distinct().all()}
                    if report_ids else set())
    high_amount = float(os.getenv("HIGH_AMOUNT_INR", "100000"))

    def flags(report):
        result = [f"repeated_{name}" for name, col in cols.items()
                  if getattr(report, col.key) and counts[name][getattr(report, col.key).strip().casefold()] > 1]
        if report.amount is not None and float(report.amount) >= high_amount:
            result.append("high_amount")
        if report.id in evidence_ids:
            result.append("has_evidence")
        return result

    statuses = Counter(c.status if c else "pending_review" for _r, c in pairs)
    categories = Counter(r.category for r, _c in pairs)
    priorities = Counter(c.priority for _r, c in pairs if c and c.priority)
    indicators_count = Counter(flag for r, _c in pairs for flag in flags(r))
    transactions = Counter((r.transaction_ref or "").strip() for r, _c in pairs
                           if r.transaction_ref and r.transaction_ref.strip())
    records = [{
        "report_reference": r.reference,
        "category": r.category,
        "incident_date": r.incident_date.date().isoformat() if r.incident_date else None,
        "submitted_at": r.created_at.isoformat() if r.created_at else None,
        "amount_inr": float(r.amount) if r.amount is not None else None,
        "transaction_reference": r.transaction_ref,
        "investigation_status": c.status if c else "pending_review",
        "priority": c.priority if c else None,
        "review_indicators": flags(r),
        "case_reference": c.reference if c else None,
    } for r, c in pairs]
    type_labels = {
        "investigation_summary": "Investigation Summary",
        "fraud_category_analysis": "Fraud Category Analysis",
        "risk_indicator_analysis": "Risk Indicator Analysis",
        "transaction_intelligence": "Transaction Intelligence",
        "custom_report": "Custom Report",
    }
    charts = [
        {"title": "Investigation Status", "points": [{"label": k.replace("_", " ").title(), "value": v} for k, v in sorted(statuses.items())]},
        {"title": "Fraud Category", "points": [{"label": k, "value": v} for k, v in sorted(categories.items())]},
        {"title": "Review Indicators", "points": [{"label": k.replace("_", " ").title(), "value": v} for k, v in sorted(indicators_count.items())]},
        {"title": "Case Priority", "points": [{"label": k.title(), "value": v} for k, v in sorted(priorities.items())]},
    ]
    if data.report_type == "fraud_category_analysis": charts = [charts[1]]
    elif data.report_type == "risk_indicator_analysis": charts = [charts[2]]
    elif data.report_type == "transaction_intelligence":
        charts = [{"title": "Transaction References", "points": [{"label": k, "value": v} for k, v in sorted(transactions.items())]}]
    findings = [
        f"{len(pairs)} report record(s) were visible to the generating analyst in the selected date range.",
        f"{sum(1 for _r, c in pairs if c and c.analyst_id)} record(s) had an assigned investigation case.",
        f"{sum(1 for r, _c in pairs if flags(r))} record(s) contained one or more review indicators.",
        "Review indicators are prompts for human review, not proof of fraud or wrongdoing.",
    ]
    if data.report_type == "transaction_intelligence":
        findings.append(f"{len(transactions)} distinct transaction reference(s) appeared in visible records.")
    if data.report_type == "custom_report":
        findings.append("This report includes all available summary charts and sanitised report-level records.")
    return {
        "report_type": data.report_type,
        "report_type_label": type_labels[data.report_type],
        "date_from": data.date_from.isoformat(), "date_to": data.date_to.isoformat(),
        "summary": {
            "report_count": len(pairs),
            "assigned_cases": sum(1 for _r, c in pairs if c and c.analyst_id),
            "reported_amount_inr": round(sum((float(r.amount) for r, _c in pairs if r.amount is not None), 0.0), 2),
            "by_status": dict(statuses), "by_category": dict(categories),
            "by_priority": dict(priorities), "by_indicator": dict(indicators_count),
        },
        "findings": findings, "charts": charts, "records": records,
        "notice": "This report summarises records visible to the authenticated analyst. It does not establish fraud, guilt, or legal liability.",
    }


def _csv_for_report(report):
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["FinIntel Intelligence Report"])
    writer.writerow(["Reference", report.reference])
    writer.writerow(["Title", report.title])
    writer.writerow(["Type", report.content.get("report_type_label", report.report_type)])
    writer.writerow(["Date from", report.date_from.isoformat()])
    writer.writerow(["Date to", report.date_to.isoformat()])
    writer.writerow(["Generated at", report.generated_at.isoformat() if report.generated_at else ""])
    writer.writerow(["Description", report.description or ""])
    writer.writerow(["Notice", report.content.get("notice", "")])
    writer.writerow([])
    writer.writerow(["Report Reference", "Category", "Incident Date", "Submitted At", "Amount (INR)",
                     "Transaction Reference", "Investigation Status", "Priority", "Review Indicators", "Case Reference"])
    for row_data in report.content.get("records", []):
        writer.writerow([row_data.get("report_reference"), row_data.get("category"), row_data.get("incident_date"),
                         row_data.get("submitted_at"), row_data.get("amount_inr"), row_data.get("transaction_reference"),
                         row_data.get("investigation_status"), row_data.get("priority"),
                         "; ".join(row_data.get("review_indicators") or []), row_data.get("case_reference")])
    return output.getvalue()


def _generated_report_payload(report, author):
    return {
        "id": str(report.id), "reference": report.reference, "title": report.title,
        "type": report.content.get("report_type_label", report.report_type),
        "date": report.generated_at, "author": author.full_name if author else "Authorised Analyst",
        "status": report.status, "description": report.description,
        "findings": report.content.get("findings", []), "charts": report.content.get("charts", []),
        "date_from": report.date_from, "date_to": report.date_to,
        "summary": report.content.get("summary", {}), "notice": report.content.get("notice", ""),
    }


def _get_owned_generated_report(report_id, db, me):
    report = db.query(GeneratedIntelligenceReport).filter(GeneratedIntelligenceReport.id == report_id).first()
    if not report or (not me.is_admin and report.generated_by != me.id):
        raise HTTPException(404, "Generated report not found")
    return report


@router.post("/intelligence-reports", status_code=201)
def generate_intelligence_report(data: IntelligenceReportRequest, db=Depends(get_db), me=Depends(staff)):
    if not data.title.strip():
        raise HTTPException(422, "Enter a report title")
    if data.date_to < data.date_from:
        raise HTTPException(422, "The end date cannot be earlier than the start date")
    if (data.date_to - data.date_from).days > 3660:
        raise HTTPException(422, "The selected date range is too large")
    pairs = [(r, c) for r, c in visible(db, me).all()
             if r.created_at and data.date_from <= r.created_at.date() <= data.date_to]
    content = _intelligence_report_data(data, pairs, db)
    import uuid as uuid_module
    report = GeneratedIntelligenceReport(
        reference=f"FIR-{now().strftime('%y%m%d')}-{uuid_module.uuid4().hex[:8].upper()}",
        generated_by=me.id, title=data.title.strip(), report_type=data.report_type,
        date_from=data.date_from, date_to=data.date_to,
        description=(data.description or "").strip() or None,
        status="completed", content=content, csv_content="",
    )
    db.add(report)
    db.flush()
    report.csv_content = _csv_for_report(report)
    db.commit()
    db.refresh(report)
    return _generated_report_payload(report, me)


@router.get("/intelligence-reports")
def list_intelligence_reports(db=Depends(get_db), me=Depends(staff)):
    query = db.query(GeneratedIntelligenceReport)
    if not me.is_admin:
        query = query.filter(GeneratedIntelligenceReport.generated_by == me.id)
    rows = query.order_by(GeneratedIntelligenceReport.generated_at.desc()).limit(200).all()
    return [_generated_report_payload(item, db.get(User, item.generated_by)) for item in rows]


@router.get("/intelligence-reports/{report_id}")
def get_intelligence_report(report_id: UUID, db=Depends(get_db), me=Depends(staff)):
    report = _get_owned_generated_report(report_id, db, me)
    return _generated_report_payload(report, db.get(User, report.generated_by))


@router.get("/intelligence-reports/{report_id}/download")
def download_intelligence_report(report_id: UUID, db=Depends(get_db), me=Depends(staff)):
    report = _get_owned_generated_report(report_id, db, me)
    filename = "".join(ch for ch in report.reference if ch.isalnum() or ch in "-_") + ".csv"
    return StreamingResponse(io.BytesIO(report.csv_content.encode("utf-8-sig")),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'})
