from pydantic import BaseModel


class PatientDashboardRead(BaseModel):
    active_requests: int
    fulfilled_requests: int
    expired_requests: int
    cancelled_requests: int
    total_requests: int


class PharmacistDashboardRead(BaseModel):
    responses_sent: int
    yes_responses: int
    no_responses: int
    active_requests_available: int
