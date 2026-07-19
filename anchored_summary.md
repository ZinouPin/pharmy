# Manual Crop Moderation — Implementation Status

## Objective
- Implement manual crop moderation workflow: when automatic redaction fails and the patient manually draws the crop, the request enters `pending_manual_review` status, an admin must approve it before it becomes visible to pharmacists.

## Complete Backend Implementation
- **Migration** `4c67b2e0dd97` — 3 new columns on `medication_requests` + FK
- **Model** updated with docstring + 3 columns
- **Schemas** — `ManualReviewListItem`, `ManualReviewDetail`, `ManualReviewListResponse`, `RejectRequest`, `ManualReviewApprovedResponse`, `LockStatus`
- **ManualReviewService** — full lifecycle (lock acquire, heartbeat, cancel, approve, approve-with-edit, reject, expire)
- **Router** — 7 endpoints under `/admin/manual-reviews`
- **Config** — `MANUAL_REVIEW_TTL_HOURS`, `MANUAL_REVIEW_LOCK_TTL_MINUTES`, `SCHEDULER_MANUAL_REVIEW_EXPIRE_INTERVAL_SECONDS`
- **Scheduler** — `expire_manual_reviews` job registered
- **DashboardStats** — 4 new fields (`pending_manual_reviews`, `approved_manual_reviews`, `rejected_manual_reviews`, `expired_manual_reviews`)
- **NotificationService** — 3 new type constants
- **MedicationRequestService.create_request** — accepts `manual_review: bool = False`
- **24 backend tests** all passing (list, detail, lock contention, heartbeat, cancel, approve, approve-with-edit, reject, expire, auth guards, dashboard stats, notifications)
- **Schema consistency test** updated with new FK policy

## Remaining Work (Frontend)
1. Create API client functions in `frontend/src/api/` for manual review endpoints
2. Create React Query hooks in `frontend/src/hooks/` for manual review data
3. Create admin pages under `frontend/src/pages/admin/`:
   - Manual reviews list (`/admin/manual-reviews`)
   - Manual review detail (`/admin/manual-reviews/:id`) with image viewer + actions
4. Add sidebar nav item for Manual Reviews under "Users"
5. Add notification types to i18n and notification rendering
6. Add confirmation dialog for Reject action
7. Update admin dashboard to show manual review stats
8. Wire `manual_review` flag in patient's create-request form (when auto-redaction fails)

## Relevant Files
- `backend/app/services/manual_review_service.py` — core service (577 lines)
- `backend/app/routers/admin_manual_reviews.py` — 7 API endpoints
- `backend/app/schemas/manual_review.py` — response/request schemas
- `backend/alembic/versions/4c67b2e0dd97_*.py` — migration
- `backend/tests/test_manual_review.py` — 24 passing tests
