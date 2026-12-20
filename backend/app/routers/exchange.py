from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_pharmacist_write
from app.database.session import get_db
from app.models.user import User
from app.schemas.exchange import (
    ExchangeCreate,
    ExchangeOfferCreate,
    ExchangeRead,
    ExchangeListResponse,
    ExchangeOfferRead,
    MedicationRead,
)
from app.services.exchange_service import ExchangeService
from app.core.medications import search_medications
from app.repositories.exchange_repository import ExchangeRepository
from app.core.timeutil import utcnow

router = APIRouter(prefix="/exchanges", tags=["exchanges"])


def _to_read_list(db, items, total, limit, offset):
    from app.repositories.exchange_repository import ExchangeRepository
    repo = ExchangeRepository(db)
    ids = [ex.id for ex in items]
    counts = repo.count_offers(ids)
    from app.services.exchange_service import _to_read
    reads = [_to_read(db, ex, offers_count=counts.get(ex.id, 0)) for ex in items]
    return ExchangeListResponse(items=reads, total=total, limit=limit, offset=offset)


@router.get("/medications/search")
def search_meds(q: str = Query("", description="search query"), limit: int = Query(20, ge=1, le=50), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if user.role != "pharmacist":
        from fastapi import HTTPException
        raise HTTPException(status_code=403, detail="Only pharmacists can access exchange")
    meds = search_medications(q, limit=limit)
    return [MedicationRead(code=m.code, name=m.name, dci=m.dci, form=m.form, dosage=m.dosage) for m in meds]


@router.post("", response_model=ExchangeRead)
def create_exchange(payload: ExchangeCreate, db: Session = Depends(get_db), user: User = Depends(require_pharmacist_write)):
    svc = ExchangeService(db)
    ex = svc.create_exchange(user, payload)
    from app.services.exchange_service import _to_read
    return _to_read(db, ex)


@router.get("/marketplace", response_model=ExchangeListResponse)
def marketplace(
    intent: str | None = None,
    medication_code: str | None = None,
    wilaya: str | None = None,
    search: str | None = None,
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if user.role != "pharmacist":
        from fastapi import HTTPException
        raise HTTPException(status_code=403, detail="Only pharmacists can access exchange")
    svc = ExchangeService(db)
    items, total = svc.list_marketplace(user, skip=offset, limit=limit, intent=intent, medication_code=medication_code, wilaya=wilaya, search=search)
    return _to_read_list(db, items, total, limit, offset)


@router.get("/my", response_model=ExchangeListResponse)
def my_exchanges(limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if user.role != "pharmacist":
        from fastapi import HTTPException
        raise HTTPException(status_code=403, detail="Only pharmacists can access exchange")
    svc = ExchangeService(db)
    items, total = svc.list_my(user, skip=offset, limit=limit)
    return _to_read_list(db, items, total, limit, offset)


@router.get("/received", response_model=ExchangeListResponse)
def received(limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if user.role != "pharmacist":
        from fastapi import HTTPException
        raise HTTPException(status_code=403, detail="Only pharmacists can access exchange")
    svc = ExchangeService(db)
    items, total = svc.list_received(user, skip=offset, limit=limit)
    return _to_read_list(db, items, total, limit, offset)


@router.get("/history", response_model=ExchangeListResponse)
def history(status_filter: str | None = Query(None, alias="status"), limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if user.role != "pharmacist":
        from fastapi import HTTPException
        raise HTTPException(status_code=403, detail="Only pharmacists can access exchange")
    svc = ExchangeService(db)
    items, total = svc.list_history(user, status_filter=status_filter, skip=offset, limit=limit)
    return _to_read_list(db, items, total, limit, offset)


@router.get("/{exchange_id}", response_model=ExchangeRead)
def get_exchange(exchange_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if user.role != "pharmacist":
        from fastapi import HTTPException
        raise HTTPException(status_code=403, detail="Only pharmacists can access exchange")
    svc = ExchangeService(db)
    ex = svc.get_exchange(exchange_id, user)
    repo = ExchangeRepository(db)
    counts = repo.count_offers([ex.id])
    from app.services.exchange_service import _to_read
    return _to_read(db, ex, offers_count=counts.get(ex.id, 0))


@router.post("/{exchange_id}/cancel", response_model=ExchangeRead)
def cancel_exchange(exchange_id: str, db: Session = Depends(get_db), user: User = Depends(require_pharmacist_write)):
    svc = ExchangeService(db)
    ex = svc.cancel_exchange(exchange_id, user)
    from app.services.exchange_service import _to_read
    return _to_read(db, ex)


@router.get("/{exchange_id}/offers", response_model=list[ExchangeOfferRead])
def list_offers(exchange_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if user.role != "pharmacist":
        from fastapi import HTTPException
        raise HTTPException(status_code=403, detail="Only pharmacists can access exchange")
    from app.repositories.exchange_repository import ExchangeOfferRepository
    from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
    repo = ExchangeOfferRepository(db)
    svc = ExchangeService(db)
    ex = svc.get_exchange(exchange_id, user)  # check exists
    offers = repo.list_for_exchange(exchange_id)
    result = []
    for o in offers:
        prof = PharmacistProfileRepository(db).get_by_user_id(o.creator_id)
        result.append(ExchangeOfferRead(
            id=o.id, exchange_id=o.exchange_id, creator_id=o.creator_id, parent_offer_id=o.parent_offer_id,
            medication_code=o.medication_code, medication_name=o.medication_name, quantity=o.quantity,
            price_per_box=float(o.price_per_box) if o.price_per_box is not None else None,
            total_price=float(o.total_price) if o.total_price is not None else None,
            message=o.message, valid_until=o.valid_until, status=o.status,
            pharmacy_name=prof.pharmacy_name if prof else None,
            pharmacy_address=prof.pharmacy_address if prof else None,
            created_at=o.created_at, updated_at=o.updated_at
        ))
    return result


@router.post("/{exchange_id}/offers", response_model=ExchangeOfferRead)
def create_offer(exchange_id: str, payload: ExchangeOfferCreate, db: Session = Depends(get_db), user: User = Depends(require_pharmacist_write)):
    svc = ExchangeService(db)
    offer = svc.create_offer(exchange_id, user, payload)
    from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
    prof = PharmacistProfileRepository(db).get_by_user_id(offer.creator_id)
    return ExchangeOfferRead(
        id=offer.id, exchange_id=offer.exchange_id, creator_id=offer.creator_id, parent_offer_id=offer.parent_offer_id,
        medication_code=offer.medication_code, medication_name=offer.medication_name, quantity=offer.quantity,
        price_per_box=float(offer.price_per_box) if offer.price_per_box is not None else None,
        total_price=float(offer.total_price) if offer.total_price is not None else None,
        message=offer.message, valid_until=offer.valid_until, status=offer.status,
        pharmacy_name=prof.pharmacy_name if prof else None,
        pharmacy_address=prof.pharmacy_address if prof else None,
        created_at=offer.created_at, updated_at=offer.updated_at
    )


@router.post("/offers/{offer_id}/accept", response_model=ExchangeOfferRead)
def accept_offer(offer_id: str, db: Session = Depends(get_db), user: User = Depends(require_pharmacist_write)):
    svc = ExchangeService(db)
    offer = svc.handle_offer(offer_id, user, "accept")
    from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
    prof = PharmacistProfileRepository(db).get_by_user_id(offer.creator_id)
    return ExchangeOfferRead(
        id=offer.id, exchange_id=offer.exchange_id, creator_id=offer.creator_id, parent_offer_id=offer.parent_offer_id,
        medication_code=offer.medication_code, medication_name=offer.medication_name, quantity=offer.quantity,
        price_per_box=float(offer.price_per_box) if offer.price_per_box is not None else None,
        total_price=float(offer.total_price) if offer.total_price is not None else None,
        message=offer.message, valid_until=offer.valid_until, status=offer.status,
        pharmacy_name=prof.pharmacy_name if prof else None,
        pharmacy_address=prof.pharmacy_address if prof else None,
        created_at=offer.created_at, updated_at=offer.updated_at
    )


@router.post("/offers/{offer_id}/reject", response_model=ExchangeOfferRead)
def reject_offer(offer_id: str, db: Session = Depends(get_db), user: User = Depends(require_pharmacist_write)):
    svc = ExchangeService(db)
    offer = svc.handle_offer(offer_id, user, "reject")
    from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
    prof = PharmacistProfileRepository(db).get_by_user_id(offer.creator_id)
    return ExchangeOfferRead(
        id=offer.id, exchange_id=offer.exchange_id, creator_id=offer.creator_id, parent_offer_id=offer.parent_offer_id,
        medication_code=offer.medication_code, medication_name=offer.medication_name, quantity=offer.quantity,
        price_per_box=float(offer.price_per_box) if offer.price_per_box is not None else None,
        total_price=float(offer.total_price) if offer.total_price is not None else None,
        message=offer.message, valid_until=offer.valid_until, status=offer.status,
        pharmacy_name=prof.pharmacy_name if prof else None,
        pharmacy_address=prof.pharmacy_address if prof else None,
        created_at=offer.created_at, updated_at=offer.updated_at
    )


@router.post("/offers/{offer_id}/cancel", response_model=ExchangeOfferRead)
def cancel_offer(offer_id: str, db: Session = Depends(get_db), user: User = Depends(require_pharmacist_write)):
    svc = ExchangeService(db)
    offer = svc.cancel_offer(offer_id, user)
    from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
    prof = PharmacistProfileRepository(db).get_by_user_id(offer.creator_id)
    return ExchangeOfferRead(
        id=offer.id, exchange_id=offer.exchange_id, creator_id=offer.creator_id, parent_offer_id=offer.parent_offer_id,
        medication_code=offer.medication_code, medication_name=offer.medication_name, quantity=offer.quantity,
        price_per_box=float(offer.price_per_box) if offer.price_per_box is not None else None,
        total_price=float(offer.total_price) if offer.total_price is not None else None,
        message=offer.message, valid_until=offer.valid_until, status=offer.status,
        pharmacy_name=prof.pharmacy_name if prof else None,
        pharmacy_address=prof.pharmacy_address if prof else None,
        created_at=offer.created_at, updated_at=offer.updated_at
    )
