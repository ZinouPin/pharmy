from datetime import datetime, timezone
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.models.exchange import Exchange, ExchangeOffer, ExchangeExpiration
from app.repositories._uuidutil import to_uuid


def _apply_wilaya_filter(query, codes: list[str] | None):
    if not codes:
        return query
    preds = [Exchange.wilaya_codes.like(f"%,{c},%", escape="\\") for c in codes]
    return query.filter(Exchange.wilaya_codes != "", or_(*preds))


class ExchangeRepository:
    def __init__(self, db: Session):
        self.db = db

    def create(self, ex: Exchange) -> Exchange:
        self.db.add(ex)
        self.db.flush()
        return ex

    def get_by_id(self, exchange_id) -> Exchange | None:
        eid = to_uuid(exchange_id)
        if eid is None:
            return None
        return self.db.query(Exchange).filter(Exchange.id == eid).first()

    def list_active(self, now: datetime, skip=0, limit=20, intent=None, medication_code=None, wilaya_codes=None, exclude_creator_id=None, search=None) -> tuple[list[Exchange], int]:
        q = self.db.query(Exchange).filter(Exchange.status == "active", Exchange.valid_until > now)
        if intent:
            q = q.filter(Exchange.intent == intent)
        if medication_code:
            q = q.filter(Exchange.medication_code == medication_code)
        q = _apply_wilaya_filter(q, wilaya_codes)
        if exclude_creator_id:
            eid = to_uuid(exclude_creator_id)
            q = q.filter(Exchange.creator_id != eid)
        if search:
            term = f"%{search.lower()}%"
            q = q.filter(func.lower(Exchange.medication_name).like(term))
        total = q.count()
        items = q.order_by(Exchange.created_at.desc()).offset(skip).limit(limit).all()
        return items, total

    def list_for_creator(self, creator_id, skip=0, limit=20) -> tuple[list[Exchange], int]:
        cid = to_uuid(creator_id)
        q = self.db.query(Exchange).filter(Exchange.creator_id == cid)
        total = q.count()
        items = q.order_by(Exchange.created_at.desc()).offset(skip).limit(limit).all()
        return items, total

    def list_received(self, pharmacist_id, skip=0, limit=20) -> tuple[list[Exchange], int]:
        """Exchanges where pharmacist has an offer, or matching intent/medication would be visible.
        For history we return exchanges where pharmacist has participated via offers.
        """
        pid = to_uuid(pharmacist_id)
        # distinct exchanges where pharmacist created an offer
        sub = self.db.query(ExchangeOffer.exchange_id).filter(ExchangeOffer.creator_id == pid).distinct().subquery()
        q = self.db.query(Exchange).filter(Exchange.id.in_(self.db.query(sub.c.exchange_id)))
        total = q.count()
        items = q.order_by(Exchange.created_at.desc()).offset(skip).limit(limit).all()
        return items, total

    def list_all_for_history(self, pharmacist_id, status_filter=None, skip=0, limit=20):
        pid = to_uuid(pharmacist_id)
        # created OR participated
        participated_ids = self.db.query(ExchangeOffer.exchange_id).filter(ExchangeOffer.creator_id == pid).distinct()
        q = self.db.query(Exchange).filter(or_(Exchange.creator_id == pid, Exchange.id.in_(participated_ids)))
        if status_filter:
            q = q.filter(Exchange.status == status_filter)
        total = q.count()
        items = q.order_by(Exchange.created_at.desc()).offset(skip).limit(limit).all()
        return items, total

    def count_offers(self, exchange_ids: list) -> dict:
        if not exchange_ids:
            return {}
        rows = self.db.query(ExchangeOffer.exchange_id, func.count(ExchangeOffer.id)).filter(ExchangeOffer.exchange_id.in_(exchange_ids)).group_by(ExchangeOffer.exchange_id).all()
        return {rid: cnt for rid, cnt in rows}

    def get_expired(self, now: datetime, batch=1000):
        return self.db.query(Exchange).filter(Exchange.status == "active", Exchange.valid_until < now).limit(batch).all()

    def bulk_expire(self, ids: list, now: datetime):
        if not ids:
            return 0
        uuids = [u for u in (to_uuid(i) for i in ids) if u is not None]
        return self.db.query(Exchange).filter(Exchange.id.in_(uuids), Exchange.status == "active", Exchange.valid_until < now).update({Exchange.status: "expired"}, synchronize_session=False)


class ExchangeOfferRepository:
    def __init__(self, db: Session):
        self.db = db

    def create(self, offer: ExchangeOffer) -> ExchangeOffer:
        self.db.add(offer)
        self.db.flush()
        return offer

    def get_by_id(self, offer_id) -> ExchangeOffer | None:
        oid = to_uuid(offer_id)
        if oid is None:
            return None
        return self.db.query(ExchangeOffer).filter(ExchangeOffer.id == oid).first()

    def list_for_exchange(self, exchange_id) -> list[ExchangeOffer]:
        eid = to_uuid(exchange_id)
        return self.db.query(ExchangeOffer).filter(ExchangeOffer.exchange_id == eid).order_by(ExchangeOffer.created_at.asc()).all()

    def get_existing(self, exchange_id, creator_id) -> ExchangeOffer | None:
        eid = to_uuid(exchange_id)
        cid = to_uuid(creator_id)
        return self.db.query(ExchangeOffer).filter(ExchangeOffer.exchange_id == eid, ExchangeOffer.creator_id == cid, ExchangeOffer.status == "pending").first()
