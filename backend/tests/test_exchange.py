import uuid
from datetime import datetime, timedelta, timezone

from tests.conftest import make_phone, make_png_bytes


def _create_pharmacist(client, db_session, phone=None, wilayas=None):
    from app.core.security import hash_password
    from app.models.user import User
    from app.models.pharmacist_profile import PharmacistProfile
    phone = phone or make_phone()
    u = User(name="Pharm", phone=phone, password_hash=hash_password("SuperSecret1"), role="pharmacist", status="approved", token_version=0)
    db_session.add(u); db_session.commit(); db_session.refresh(u)
    prof = PharmacistProfile(user_id=u.id, pharmacy_name=f"Pharm {phone}", pharmacy_address="Addr 123", wilaya_codes=","+",".join(wilayas or ["19"])+",", proof_document_path="proof.pdf")
    db_session.add(prof); db_session.commit()
    r = client.post("/auth/login", json={"phone": phone, "password":"SuperSecret1"})
    assert r.status_code==200, r.text
    return u, {"Authorization": f"Bearer {r.json()['access_token']}"}

def _create_patient(client, db_session, phone=None):
    from app.core.security import hash_password
    from app.models.user import User
    phone = phone or make_phone()
    u = User(name="Patient", phone=phone, password_hash=hash_password("SuperSecret1"), role="patient", status="active", token_version=0)
    db_session.add(u); db_session.commit(); db_session.refresh(u)
    r = client.post("/auth/login", json={"phone": phone, "password":"SuperSecret1"})
    return u, {"Authorization": f"Bearer {r.json()['access_token']}"}

def _future_iso(hours=24):
    return (datetime.now(timezone.utc)+ timedelta(hours=hours)).isoformat()

def test_patient_cannot_access_exchange(client, db_session):
    _, h = _create_patient(client, db_session)
    r = client.get("/exchanges/marketplace", headers=h)
    assert r.status_code==403
    r = client.post("/exchanges", json={"intent":"GIVE","medication_code":"DZ-0001","quantity":10,"valid_until":_future_iso()}, headers=h)
    assert r.status_code==403

def test_pharmacist_create_give_exchange(client, db_session):
    _, h = _create_pharmacist(client, db_session)
    r = client.post("/exchanges", json={"intent":"GIVE","medication_code":"DZ-0001","quantity":50,"price_per_box":100,"total_price":5000,"valid_until":_future_iso(), "expirations":[{"quantity":20,"expiration_date":_future_iso(72)},{"quantity":30,"expiration_date":_future_iso(100)}]}, headers=h)
    assert r.status_code==200, r.text
    data=r.json()
    assert data["intent"]=="GIVE"
    assert data["medication_code"]=="DZ-0001"
    assert len(data["expirations"])==2

def test_create_need_exchange(client, db_session):
    _, h = _create_pharmacist(client, db_session)
    r = client.post("/exchanges", json={"intent":"NEED","medication_name":"Aspirine","quantity":100,"valid_until":_future_iso()}, headers=h)
    assert r.status_code==200, r.text
    assert r.json()["intent"]=="NEED"

def test_create_exchange_with_lot_number(client, db_session):
    _, h = _create_pharmacist(client, db_session)
    r = client.post("/exchanges", json={"intent":"GIVE","medication_code":"DZ-0001","quantity":10,"lot_number":"AB1234","valid_until":_future_iso()}, headers=h)
    assert r.status_code==200, r.text
    assert r.json()["lot_number"]=="AB1234"
    eid=r.json()["id"]
    # visible on list + detail
    items=client.get("/exchanges/my", headers=h).json()["items"]
    assert [x for x in items if x["id"]==eid][0]["lot_number"]=="AB1234"
    assert client.get(f"/exchanges/{eid}", headers=h).json()["lot_number"]=="AB1234"

def test_create_exchange_without_lot_number_defaults_null(client, db_session):
    _, h = _create_pharmacist(client, db_session)
    r = client.post("/exchanges", json={"intent":"NEED","medication_name":"Aspirine","quantity":100,"valid_until":_future_iso()}, headers=h)
    assert r.status_code==200, r.text
    assert r.json()["lot_number"] is None

def test_create_exchange_rejects_long_lot_number(client, db_session):
    _, h = _create_pharmacist(client, db_session)
    r = client.post("/exchanges", json={"intent":"GIVE","medication_code":"DZ-0001","quantity":10,"lot_number":"X"*65,"valid_until":_future_iso()}, headers=h)
    assert r.status_code==422

def test_create_exchange_with_lines(client, db_session):
    _, h = _create_pharmacist(client, db_session)
    r = client.post("/exchanges", json={
        "intent":"GIVE","medication_code":"DZ-0001","medication_name":"Amoxicillin",
        "quantity":70,"price_per_box":100,"total_price":7000,
        "valid_until":_future_iso(),
        "description":"Call before pickup",
        "lines":[
            {"medication_code":"DZ-0001","medication_name":"Amoxicillin","quantity":50,"price_per_box":100,"total_price":5000,"lot_number":"AB1","expiration_date":_future_iso(72)},
            {"medication_name":"Paracetamol","quantity":20,"price_per_box":100,"total_price":2000,"lot_number":"CD2","expiration_date":_future_iso(100)},
        ]}, headers=h)
    assert r.status_code==200, r.text
    data=r.json()
    assert len(data["lines"])==2
    assert data["lines"][0]["lot_number"]=="AB1"
    assert data["lines"][1]["medication_name"]=="Paracetamol"
    assert data["description"]=="Call before pickup"
    # header summary preserved as sent
    assert data["quantity"]==70 and data["total_price"]==7000
    # visible on detail too
    assert len(client.get(f"/exchanges/{data['id']}", headers=h).json()["lines"])==2

def test_create_exchange_without_lines_has_empty_lines(client, db_session):
    _, h = _create_pharmacist(client, db_session)
    r = client.post("/exchanges", json={"intent":"NEED","medication_name":"Aspirine","quantity":100,"valid_until":_future_iso()}, headers=h)
    assert r.status_code==200, r.text
    assert r.json()["lines"]==[]

def test_create_exchange_rejects_invalid_line(client, db_session):
    _, h = _create_pharmacist(client, db_session)
    base={"intent":"GIVE","medication_code":"DZ-0001","medication_name":"Amoxicillin","quantity":10,"valid_until":_future_iso()}
    r = client.post("/exchanges", json={**base, "lines":[{"medication_name":"X","quantity":0}]}, headers=h)
    assert r.status_code==422
    r = client.post("/exchanges", json={**base, "lines":[{"quantity":5}]}, headers=h)
    assert r.status_code==422
    r = client.post("/exchanges", json={**base, "lines":[{"medication_name":"X","quantity":5,"lot_number":"Y"*65}]}, headers=h)
    assert r.status_code==422

def test_medication_search(client, db_session):
    _, h = _create_pharmacist(client, db_session)
    r = client.get("/exchanges/medications/search?q=doli", headers=h)
    assert r.status_code==200
    assert any("Doliprane" in m["name"] for m in r.json())

def test_matching_wilaya(client, db_session):
    u1, h1 = _create_pharmacist(client, db_session, wilayas=["19"])
    u2, h2 = _create_pharmacist(client, db_session, wilayas=["16"])
    u3, h3 = _create_pharmacist(client, db_session, wilayas=["19"])
    # u1 creates GIVE in 19
    r = client.post("/exchanges", json={"intent":"GIVE","medication_code":"DZ-0001","quantity":10,"valid_until":_future_iso()}, headers=h1)
    assert r.status_code==200
    eid=r.json()["id"]
    # u3 same wilaya should see it in marketplace
    r = client.get("/exchanges/marketplace", headers=h3)
    assert r.status_code==200
    ids=[x["id"] for x in r.json()["items"]]
    assert eid in ids
    # u2 different wilaya should not see
    r = client.get("/exchanges/marketplace", headers=h2)
    ids2=[x["id"] for x in r.json()["items"]]
    assert eid not in ids2

def test_multi_pharmacy_accept(client, db_session):
    u1, h1 = _create_pharmacist(client, db_session)
    u2, h2 = _create_pharmacist(client, db_session)
    u3, h3 = _create_pharmacist(client, db_session)
    r = client.post("/exchanges", json={"intent":"NEED","medication_code":"DZ-0002","quantity":100,"valid_until":_future_iso()}, headers=h1)
    eid=r.json()["id"]
    r=client.post(f"/exchanges/{eid}/offers", json={"quantity":30}, headers=h2)
    assert r.status_code==200
    oid1=r.json()["id"]
    r=client.post(f"/exchanges/{eid}/offers", json={"quantity":20}, headers=h3)
    oid2=r.json()["id"]
    # creator accepts both
    r=client.post(f"/exchanges/offers/{oid1}/accept", headers=h1)
    assert r.status_code==200
    assert r.json()["status"]=="accepted"
    r=client.post(f"/exchanges/offers/{oid2}/accept", headers=h1)
    assert r.status_code==200
    # verify both accepted remain
    r=client.get(f"/exchanges/{eid}/offers", headers=h1)
    statuses={o["id"]:o["status"] for o in r.json()}
    assert statuses[oid1]=="accepted" and statuses[oid2]=="accepted"

def test_counter_offer_chain(client, db_session):
    u1, h1 = _create_pharmacist(client, db_session)
    u2, h2 = _create_pharmacist(client, db_session)
    r = client.post("/exchanges", json={"intent":"GIVE","medication_code":"DZ-0001","quantity":100,"price_per_box":100,"valid_until":_future_iso()}, headers=h1)
    eid=r.json()["id"]
    r=client.post(f"/exchanges/{eid}/offers", json={"quantity":60,"price_per_box":120,"message":"counter 60 at 120"}, headers=h2)
    oid=r.json()["id"]
    # u1 counters the counter
    r=client.post(f"/exchanges/{eid}/offers", json={"quantity":80,"parent_offer_id": oid}, headers=h1)
    # creator cannot offer on own exchange -> should 409
    assert r.status_code==409
    # u2 counters again with parent
    r=client.post(f"/exchanges/{eid}/offers", json={"quantity":70,"parent_offer_id": oid}, headers=h2)
    assert r.status_code==200
    assert r.json()["parent_offer_id"]==oid

def test_expiration_and_cancellation(client, db_session):
    _, h = _create_pharmacist(client, db_session)
    r = client.post("/exchanges", json={"intent":"GIVE","medication_code":"DZ-0003","quantity":10,"valid_until":_future_iso(hours=1)}, headers=h)
    eid=r.json()["id"]
    r=client.post(f"/exchanges/{eid}/cancel", headers=h)
    assert r.status_code==200
    assert r.json()["status"]=="cancelled"
    # cannot create offer on cancelled
    _, h2 = _create_pharmacist(client, db_session)
    r=client.post(f"/exchanges/{eid}/offers", json={"quantity":5}, headers=h2)
    assert r.status_code==409

def test_unauthorized_cancel(client, db_session):
    _, h1 = _create_pharmacist(client, db_session)
    _, h2 = _create_pharmacist(client, db_session)
    r = client.post("/exchanges", json={"intent":"GIVE","medication_code":"DZ-0001","quantity":10,"valid_until":_future_iso()}, headers=h1)
    eid=r.json()["id"]
    r=client.post(f"/exchanges/{eid}/cancel", headers=h2)
    assert r.status_code==403

def test_history_preserved(client, db_session):
    u1, h1 = _create_pharmacist(client, db_session)
    r = client.post("/exchanges", json={"intent":"GIVE","medication_code":"DZ-0001","quantity":10,"valid_until":_future_iso()}, headers=h1)
    eid=r.json()["id"]
    r=client.get("/exchanges/history", headers=h1)
    assert any(x["id"]==eid for x in r.json()["items"])

def test_expired_exchange_cannot_offer(client, db_session):
    from app.models.exchange import Exchange
    u1, h1 = _create_pharmacist(client, db_session)
    # create then manually expire via DB
    r = client.post("/exchanges", json={"intent":"GIVE","medication_code":"DZ-0001","quantity":10,"valid_until":_future_iso(hours=1)}, headers=h1)
    eid=r.json()["id"]
    ex=db_session.query(Exchange).filter(Exchange.id==uuid.UUID(eid)).first()
    ex.valid_until = datetime.now(timezone.utc)- timedelta(hours=1)
    db_session.commit()
    _, h2 = _create_pharmacist(client, db_session)
    r=client.post(f"/exchanges/{eid}/offers", json={"quantity":5}, headers=h2)
    assert r.status_code==409
