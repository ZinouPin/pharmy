from pydantic import BaseModel


class PatientAnalytics(BaseModel):
    total_requests: int
    active_requests: int
    fulfilled_requests: int
    expired_requests: int
    cancelled_requests: int


class PharmacistAnalytics(BaseModel):
    total_responses: int
    yes_responses: int
    no_responses: int
    fulfilled_requests: int
