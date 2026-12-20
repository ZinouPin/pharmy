import uuid
from datetime import datetime, timezone

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.core.algeria import codes_to_csv, csv_to_codes, has_intersection, normalise_wilaya_codes
from app.core.medications import get_medication_by_code, is_valid_medication_code
from app.core.timeutil import to_aware_utc, utcnow
from app.models.exchange import Exchange, ExchangeExpiration, ExchangeLine, ExchangeOffer
from app.models.user import User
from app.repositories.exchange_repository import ExchangeRepository, ExchangeOfferRepository
from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
from app.repositories.user_repository import UserRepository
from app.services.notification_service import NotificationService


def _pharmacy_info(db: Session, user_id):
    profile = PharmacistProfileRepository(db).get_by_user_id(user_id)
    if profile:
        return profile.pharmacy_name, profile.pharmacy_address, profile.wilaya_codes
    return None, None, ""


def _to_read(db: Session, ex: Exchange, offers_count: int = 0):
    name, addr, _ = _pharmacy_info(db, ex.creator_id)
    data = {c.name: getattr(ex, c.name) for c in ex.__table__.columns}
    data["wilaya_codes"] = csv_to_codes(data.get("wilaya_codes"))
    # attach expirations + lines already loaded via selectin
    data["expirations"] = ex.expirations if hasattr(ex, "expirations") else []
    data["lines"] = ex.lines if hasattr(ex, "lines") else []
    data["pharmacy_name"] = name
    data["pharmacy_address"] = addr
    data["offers_count"] = offers_count
    from app.schemas.exchange import ExchangeRead
    return ExchangeRead.model_validate(data)


class ExchangeService:
    def __init__(self, db: Session):
        self.db = db
        self.repo = ExchangeRepository(db)
        self.offer_repo = ExchangeOfferRepository(db)

    def create_exchange(self, creator: User, payload) -> Exchange:
        if creator.role != "pharmacist" or creator.status != "approved":
            raise HTTPException(status_code=403, detail="Only approved pharmacists can create exchanges.")
        intent = payload.intent
        if intent not in ("GIVE", "NEED"):
            raise HTTPException(status_code=422, detail="intent must be GIVE or NEED")
        # medication validation
        med_code = payload.medication_code
        med_name = payload.medication_name
        med_dci = None
        if med_code:
            if not is_valid_medication_code(med_code):
                raise HTTPException(status_code=422, detail="Invalid medication code")
            med = get_medication_by_code(med_code)
            med_name = med.name if med else med_name
            med_dci = med.dci if med else None
        if not med_name or not med_name.strip():
            # try resolve from code
            raise HTTPException(status_code=422, detail="Medication name or code required")
        med_name = med_name.strip()
        if payload.quantity is None or payload.quantity <= 0:
            raise HTTPException(status_code=422, detail="Quantity must be >0")
        if payload.quantity > 100000:
            raise HTTPException(status_code=422, detail="Quantity too large")
        if payload.valid_until is None:
            raise HTTPException(status_code=422, detail="valid_until required")
        # ensure aware
        vu = payload.valid_until
        if vu.tzinfo is None:
            vu = vu.replace(tzinfo=timezone.utc)
        if vu <= utcnow():
            raise HTTPException(status_code=422, detail="valid_until must be in the future")
        # price validation
        ppb = payload.price_per_box
        tp = payload.total_price
        if ppb is not None and ppb < 0:
            raise HTTPException(status_code=422, detail="price_per_box must be >=0")
        if tp is not None and tp < 0:
            raise HTTPException(status_code=422, detail="total_price must be >=0")
        # wilaya handling - snapshot from creator profile or payload
        profile = PharmacistProfileRepository(self.db).get_by_user_id(creator.id)
        creator_codes = csv_to_codes(profile.wilaya_codes if profile else "")
        wilaya_csv = codes_to_csv(creator_codes) if creator_codes else ""
        if payload.wilaya_codes:
            try:
                codes = normalise_wilaya_codes(payload.wilaya_codes)
                wilaya_csv = codes_to_csv(codes)
            except ValueError as e:
                raise HTTPException(status_code=422, detail=str(e))

        description = (payload.description or "").strip() or None
        if description and len(description) > 2000:
            raise HTTPException(status_code=422, detail="description too long")

        lot_number = (payload.lot_number or "").strip() or None
        if lot_number and len(lot_number) > 64:
            raise HTTPException(status_code=422, detail="lot_number too long")

        ex = Exchange(
            creator_id=creator.id,
            intent=intent,
            medication_code=med_code,
            medication_name=med_name,
            medication_dci=med_dci,
            quantity=payload.quantity,
            price_per_box=ppb,
            total_price=tp,
            lot_number=lot_number,
            wilaya_codes=wilaya_csv,
            valid_until=vu,
            status="active",
            description=description,
        )
        ex.created_at = utcnow()
        created = self.repo.create(ex)
        # expirations
        if payload.expirations:
            for exp in payload.expirations:
                if exp.quantity <=0 or exp.quantity > 100000:
                    raise HTTPException(status_code=422, detail="expiration quantity invalid")
                ed = exp.expiration_date
                if ed.tzinfo is None:
                    ed = ed.replace(tzinfo=timezone.utc)
                ee = ExchangeExpiration(exchange_id=created.id, quantity=exp.quantity, expiration_date=ed)
                self.db.add(ee)
            self.db.flush()
        # medication lines (multi-medication request). Each line carries
        # its own product/prices/lot/expiration; header columns keep the
        # client-sent summary values. Absent lines = legacy single-med flow.
        if payload.lines:
            for line in payload.lines:
                lcode = line.medication_code
                lname = line.medication_name
                ldci = None
                if lcode:
                    if not is_valid_medication_code(lcode):
                        raise HTTPException(status_code=422, detail="Invalid medication code")
                    med = get_medication_by_code(lcode)
                    lname = med.name if med else lname
                    ldci = med.dci if med else None
                if not lname or not lname.strip():
                    raise HTTPException(status_code=422, detail="Medication name or code required")
                if line.quantity is None or line.quantity <= 0:
                    raise HTTPException(status_code=422, detail="Line quantity must be >0")
                if line.quantity > 100000:
                    raise HTTPException(status_code=422, detail="Line quantity too large")
                lppb = line.price_per_box
                ltp = line.total_price
                if lppb is not None and lppb < 0:
                    raise HTTPException(status_code=422, detail="Line price_per_box must be >=0")
                if ltp is not None and ltp < 0:
                    raise HTTPException(status_code=422, detail="Line total_price must be >=0")
                lot = (line.lot_number or "").strip() or None
                if lot and len(lot) > 64:
                    raise HTTPException(status_code=422, detail="Line lot_number too long")
                led = line.expiration_date
                if led is not None and led.tzinfo is None:
                    led = led.replace(tzinfo=timezone.utc)
                self.db.add(ExchangeLine(
                    exchange_id=created.id,
                    medication_code=lcode,
                    medication_name=lname.strip(),
                    medication_dci=ldci,
                    quantity=line.quantity,
                    price_per_box=lppb,
                    total_price=ltp,
                    lot_number=lot,
                    expiration_date=led,
                ))
            self.db.flush()
        self.db.commit()
        self.db.refresh(created)
        # notification fan-out to relevant pharmacists (opposite intent same medication)
        self._notify_relevant(created)
        return created

    def _notify_relevant(self, ex: Exchange):
        try:
            # find pharmacists with opposite intent? Since exchanges are independent, we notify all approved pharmacists except creator
            # Filter by medication and opposite intent matching logic is applied client-side search; server notifies all to avoid missing.
            # Keep wilaya intersection.
            from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
            ex_codes = csv_to_codes(ex.wilaya_codes)
            for pharm, profile in PharmacistProfileRepository(self.db).list_approved_with_profiles():
                if str(pharm.id) == str(ex.creator_id):
                    continue
                pharm_codes = csv_to_codes(profile.wilaya_codes)
                if ex_codes and pharm_codes and not has_intersection(ex_codes, pharm_codes):
                    continue
                # relevance: if ex is GIVE, notify those who NEED same med; but we don't know their need without exchange - so notify all with same wilaya for now
                NotificationService(self.db).notify_user(
                    pharm.id,
                    "exchange_new",
                    "New exchange available",
                    f"{ex.intent} {ex.medication_name} x{ex.quantity}",
                )
            self.db.flush()
        except Exception:
            pass

    def get_exchange(self, exchange_id: str, viewer: User) -> Exchange:
        ex = self.repo.get_by_id(exchange_id)
        if not ex:
            raise HTTPException(status_code=404, detail="Exchange not found")
        if ex.status == "expired" and ex.valid_until < utcnow():
            pass
        return ex

    def list_marketplace(self, viewer: User, skip=0, limit=20, intent=None, medication_code=None, wilaya=None, search=None):
        if viewer.role != "pharmacist":
            raise HTTPException(status_code=403, detail="Only pharmacists can view marketplace")
        profile = PharmacistProfileRepository(self.db).get_by_user_id(viewer.id)
        viewer_codes = csv_to_codes(profile.wilaya_codes if profile else "")
        # wilaya filter override
        filter_codes = None
        if wilaya:
            try:
                filter_codes = normalise_wilaya_codes([wilaya] if isinstance(wilaya, str) else wilaya)
            except ValueError as e:
                raise HTTPException(status_code=422, detail=str(e))
        else:
            filter_codes = viewer_codes if viewer_codes else None
        now = utcnow()
        # matching: if viewer wants GIVE, show NEED and vice versa? But we allow filter by intent param.
        # Default: show opposite intent to viewer? Spec says matching relevance - we implement deterministic matching:
        # If intent not specified, show exchanges with opposite intent same medication? For now show all active excluding own.
        items, total = self.repo.list_active(now, skip=skip, limit=limit, intent=intent, medication_code=medication_code, wilaya_codes=filter_codes, exclude_creator_id=viewer.id, search=search)
        # expire check
        return items, total

    def list_my(self, viewer: User, skip=0, limit=20):
        items, total = self.repo.list_for_creator(viewer.id, skip=skip, limit=limit)
        return items, total

    def list_history(self, viewer: User, status_filter=None, skip=0, limit=20):
        items, total = self.repo.list_all_for_history(viewer.id, status_filter=status_filter, skip=skip, limit=limit)
        return items, total

    def list_received(self, viewer: User, skip=0, limit=20):
        items, total = self.repo.list_received(viewer.id, skip=skip, limit=limit)
        return items, total

    def cancel_exchange(self, exchange_id: str, actor: User):
        ex = self.repo.get_by_id(exchange_id)
        if not ex:
            raise HTTPException(status_code=404, detail="Exchange not found")
        if str(ex.creator_id) != str(actor.id):
            raise HTTPException(status_code=403, detail="Only creator can cancel")
        if ex.status != "active":
            raise HTTPException(status_code=409, detail="Only active exchanges can be cancelled")
        ex.status = "cancelled"
        self.db.flush()
        # notify participants
        for offer in self.offer_repo.list_for_exchange(ex.id):
            if str(offer.creator_id) != str(actor.id):
                NotificationService(self.db).notify_user(offer.creator_id, "exchange_cancelled", "Exchange cancelled", f"Exchange {ex.medication_name} was cancelled")
        self.db.commit()
        return ex

    def create_offer(self, exchange_id: str, actor: User, payload):
        ex = self.repo.get_by_id(exchange_id)
        if not ex:
            raise HTTPException(status_code=404, detail="Exchange not found")
        if str(ex.creator_id) == str(actor.id):
            raise HTTPException(status_code=409, detail="Creator cannot offer on own exchange")
        if ex.status != "active":
            raise HTTPException(status_code=409, detail="Exchange not active")
        if to_aware_utc(ex.valid_until) < utcnow():
            ex.status = "expired"
            self.db.commit()
            raise HTTPException(status_code=409, detail="Exchange expired")
        # check parent
        parent_id = None
        if payload.parent_offer_id:
            parent = self.offer_repo.get_by_id(payload.parent_offer_id)
            if not parent or str(parent.exchange_id) != str(ex.id):
                raise HTTPException(status_code=422, detail="Invalid parent offer")
            parent_id = parent.id
        # medication if provided validates
        med_code = payload.medication_code
        med_name = payload.medication_name
        med_dci = None
        if med_code and not is_valid_medication_code(med_code):
            raise HTTPException(status_code=422, detail="Invalid medication code")
        if med_code:
            med = get_medication_by_code(med_code)
            if med:
                med_name = med.name
                med_dci = med.dci
        qty = payload.quantity
        if qty is not None and qty <=0:
            raise HTTPException(status_code=422, detail="quantity must be >0")
        offer = ExchangeOffer(
            exchange_id=ex.id,
            creator_id=actor.id,
            parent_offer_id=parent_id,
            medication_code=med_code,
            medication_name=med_name,
            medication_dci=med_dci,
            quantity=qty,
            price_per_box=payload.price_per_box,
            total_price=payload.total_price,
            message=(payload.message or "").strip() or None,
            valid_until=payload.valid_until,
            status="pending",
        )
        created = self.offer_repo.create(offer)
        # notify exchange creator
        NotificationService(self.db).notify_user(ex.creator_id, "exchange_counter_offer", "New counter-offer", f"New offer on {ex.medication_name}")
        if parent_id:
            # notify parent offer creator if different
            parent_offer = self.offer_repo.get_by_id(str(parent_id))
            if parent_offer and str(parent_offer.creator_id) != str(actor.id) and str(parent_offer.creator_id) != str(ex.creator_id):
                NotificationService(self.db).notify_user(parent_offer.creator_id, "exchange_counter_offer", "Counter-offer reply", f"Counter-offer on {ex.medication_name}")
        self.db.commit()
        return created

    def handle_offer(self, offer_id: str, actor: User, action: str):
        offer = self.offer_repo.get_by_id(offer_id)
        if not offer:
            raise HTTPException(status_code=404, detail="Offer not found")
        ex = self.repo.get_by_id(str(offer.exchange_id))
        if not ex:
            raise HTTPException(status_code=404, detail="Exchange not found")
        # Only exchange creator can accept/reject offers
        if str(ex.creator_id) != str(actor.id):
            raise HTTPException(status_code=403, detail="Only exchange creator can accept/reject")
        if offer.status != "pending":
            raise HTTPException(status_code=409, detail="Offer not pending")
        if action == "accept":
            offer.status = "accepted"
            # exchange stays active to allow multiple accepts (per spec) - mark partially_accepted but still active logic
            # we keep status active unless explicitly completed later
            NotificationService(self.db).notify_user(offer.creator_id, "exchange_accepted", "Offer accepted", f"Your offer on {ex.medication_name} was accepted")
        elif action == "reject":
            offer.status = "rejected"
            NotificationService(self.db).notify_user(offer.creator_id, "exchange_rejected", "Offer rejected", f"Your offer on {ex.medication_name} was rejected")
        else:
            raise HTTPException(status_code=422, detail="Invalid action")
        self.db.commit()
        return offer

    def cancel_offer(self, offer_id: str, actor: User):
        offer = self.offer_repo.get_by_id(offer_id)
        if not offer:
            raise HTTPException(status_code=404, detail="Offer not found")
        if str(offer.creator_id) != str(actor.id):
            raise HTTPException(status_code=403, detail="Only creator can cancel offer")
        if offer.status != "pending":
            raise HTTPException(status_code=409, detail="Only pending offers can be cancelled")
        offer.status = "cancelled"
        self.db.commit()
        return offer

    def expire_sweep(self):
        now = utcnow()
        expired = self.repo.get_expired(now)
        ids = [str(e.id) for e in expired]
        cnt = self.repo.bulk_expire(ids, now)
        # also expire pending offers past their valid_until?
        if cnt:
            for eid in ids:
                ex = self.repo.get_by_id(eid)
                if ex:
                    NotificationService(self.db).notify_user(ex.creator_id, "exchange_expired", "Exchange expired", f"Exchange {ex.medication_name} expired")
            self.db.commit()
        return cnt
