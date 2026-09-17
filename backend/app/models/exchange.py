import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, Integer, Numeric, String, Text, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base


class Exchange(Base):
    __tablename__ = "exchanges"
    __table_args__ = (
        Index("ix_exchanges_status", "status"),
        Index("ix_exchanges_creator", "creator_id"),
        Index("ix_exchanges_medication_code", "medication_code"),
        Index("ix_exchanges_valid_until", "valid_until"),
        Index("ix_exchanges_intent", "intent"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    creator_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    intent: Mapped[str] = mapped_column(String(10), nullable=False)  # GIVE or NEED
    medication_code: Mapped[str | None] = mapped_column(String(20), nullable=True)
    medication_name: Mapped[str] = mapped_column(String(300), nullable=False)
    medication_dci: Mapped[str | None] = mapped_column(String(300), nullable=True)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    price_per_box: Mapped[float | None] = mapped_column(Numeric(10, 2), nullable=True)
    total_price: Mapped[float | None] = mapped_column(Numeric(10, 2), nullable=True)
    # Optional manufacturer batch/lot identifier for the offered stock.
    lot_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # comma-separated wilaya codes snapshot from creator profile at creation time
    wilaya_codes: Mapped[str] = mapped_column(String(200), nullable=False, default="", server_default="")
    valid_until: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="active")  # active, cancelled, expired, completed
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)

    expirations: Mapped[list["ExchangeExpiration"]] = relationship("ExchangeExpiration", back_populates="exchange", cascade="all, delete-orphan", lazy="selectin")
    lines: Mapped[list["ExchangeLine"]] = relationship("ExchangeLine", back_populates="exchange", cascade="all, delete-orphan", lazy="selectin")
    offers: Mapped[list["ExchangeOffer"]] = relationship("ExchangeOffer", back_populates="exchange", cascade="all, delete-orphan", lazy="selectin", foreign_keys="ExchangeOffer.exchange_id")


class ExchangeExpiration(Base):
    __tablename__ = "exchange_expirations"
    __table_args__ = (
        Index("ix_exchange_expirations_exchange", "exchange_id"),
    )
    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    exchange_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("exchanges.id", ondelete="CASCADE"), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    expiration_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    exchange: Mapped[Exchange] = relationship("Exchange", back_populates="expirations")


class ExchangeLine(Base):
    """One medication line inside a multi-medication exchange.

    Each line carries its own product, quantity, prices, lot and
    expiration date. The header row keeps aggregate/summary values
    (first line's medication name, summed quantity, grand total) so
    legacy list views keep working; ``lines`` carries the detail.
    """

    __tablename__ = "exchange_lines"
    __table_args__ = (
        Index("ix_exchange_lines_exchange", "exchange_id"),
    )
    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    exchange_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("exchanges.id", ondelete="CASCADE"), nullable=False)
    medication_code: Mapped[str | None] = mapped_column(String(20), nullable=True)
    medication_name: Mapped[str] = mapped_column(String(300), nullable=False)
    medication_dci: Mapped[str | None] = mapped_column(String(300), nullable=True)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    price_per_box: Mapped[float | None] = mapped_column(Numeric(10, 2), nullable=True)
    total_price: Mapped[float | None] = mapped_column(Numeric(10, 2), nullable=True)
    lot_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    expiration_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    exchange: Mapped[Exchange] = relationship("Exchange", back_populates="lines")


class ExchangeOffer(Base):
    __tablename__ = "exchange_offers"
    __table_args__ = (
        Index("ix_exchange_offers_exchange", "exchange_id"),
        Index("ix_exchange_offers_creator", "creator_id"),
        Index("ix_exchange_offers_status", "status"),
    )
    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    exchange_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("exchanges.id", ondelete="CASCADE"), nullable=False)
    creator_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    parent_offer_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("exchange_offers.id", ondelete="SET NULL"), nullable=True)
    # counter-offer may change medication/quantity/price
    medication_code: Mapped[str | None] = mapped_column(String(20), nullable=True)
    medication_name: Mapped[str | None] = mapped_column(String(300), nullable=True)
    medication_dci: Mapped[str | None] = mapped_column(String(300), nullable=True)
    quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    price_per_box: Mapped[float | None] = mapped_column(Numeric(10, 2), nullable=True)
    total_price: Mapped[float | None] = mapped_column(Numeric(10, 2), nullable=True)
    message: Mapped[str | None] = mapped_column(Text, nullable=True)
    valid_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")  # pending, accepted, rejected, cancelled, expired
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)

    exchange: Mapped[Exchange] = relationship("Exchange", back_populates="offers", foreign_keys=[exchange_id])
