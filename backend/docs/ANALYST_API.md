# Analyst API
All routes need `Authorization: Bearer <token>`. Request and field details: http://127.0.0.1:8000/docs

## Account (existing, under /api/v1/account/analyst)
GET, PATCH `/profile` · POST `/change-password` · GET, PUT `/preferences` (includes notification preferences)

## Investigations (under /api/v1/analyst)
| Route | Purpose | Who |
|---|---|---|
| GET /security | Verification, approval, last login | analyst, admin |
| GET /queue | Cases and unclaimed reports | analyst, admin |
| GET /cases/mine | Own assigned cases | analyst |
| POST /reports/{report_id}/claim | Take an unassigned report | analyst |
| PUT /reports/{report_id}/assignee | Assign or reassign: {analyst_id} | admin |
| GET /cases/{id} | Details, evidence list, history | assignee, admin |
| GET /cases/{id}/evidence/{evidence_id} | Download evidence | assignee, admin |
| POST /cases/{id}/notes | {note} | assignee, admin |
| PATCH /cases/{id} | {status, priority, findings} | assignee, admin |
| GET /entities?q=&type= | Exact match: transaction, phone, email, identifier, party | analyst, admin |
| GET /analytics | Counts and distributions | analyst, admin |

Queue and mine accept: q (reference), status, priority, indicator, category, sort, order, page, size.

Status flow: pending_review → under_investigation ↔ awaiting_information → resolved → closed.
Resolved can be reopened. Resolving needs findings.

Indicators: repeated_transaction, repeated_phone, repeated_email, repeated_identifier,
high_amount (HIGH_AMOUNT_INR, default 100000), has_evidence. They are prompts for review, not proof.
