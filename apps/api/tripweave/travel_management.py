from datetime import date
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException
from pydantic import Field, StringConstraints, field_validator, model_validator
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .models import Trip, TripMember, User
from .schemas import Name, Payload
from .trips import trip_access

Currency = Literal["EUR", "GBP", "USD", "ILS", "CAD", "AUD", "NZD", "JPY", "CNY", "HKD", "SGD", "KRW", "THB", "INR", "AED", "TRY", "CHF", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "RON", "BGN", "MXN", "BRL", "ZAR"]
# Hundredths of the currency's unit for every currency, so a yen amount has two unused digits and up to 100 million units fit.
Amount = Annotated[int, Field(strict=True, ge=1, le=10_000_000_000)]
ExpenseCategory = Literal["Flights", "Lodging", "Transport", "Food", "Activities", "Other"]


class TravelSettings(Payload):
    display_name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = ""
    bio: Annotated[str, StringConstraints(strip_whitespace=True, max_length=160)] = ""
    pace: Literal["relaxed", "balanced", "active"] = "balanced"
    reuse_pace: bool = False
    currency: Currency = "EUR"
    timezone: str | None = Field(default=None, min_length=1, max_length=80)

    @field_validator("timezone")
    @classmethod
    def valid_timezone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError) as exc:
            raise ValueError("Enter a valid IANA time zone.") from exc
        return value


class Expense(Payload):
    id: UUID
    date: date
    payee: Name
    category: ExpenseCategory
    amount_minor: Amount


class Budget(Payload):
    revision: int = Field(default=0, strict=True, ge=0)
    currency: Currency
    target_minor: Amount | None = None
    expenses: list[Expense] = Field(default_factory=list, max_length=200)

    @model_validator(mode="after")
    def unique_expenses(self):
        if len({expense.id for expense in self.expenses}) != len(self.expenses):
            raise ValueError("Expense identifiers must be unique.")
        return self


def read_settings(user: User) -> TravelSettings:
    return TravelSettings.model_validate(user.travel_settings or {})


def read_budget(trip: Trip, user: User) -> Budget:
    if trip.budget is None:
        return Budget(currency=read_settings(user).currency)
    return Budget(revision=trip.budget_revision, **trip.budget)


def save_budget(db: Session, trip_id: str, user: User, data: Budget) -> Budget:
    trip, _ = trip_access(db, trip_id, user.id, write=True)
    old = read_budget(trip, user)
    if old.revision != data.revision:
        raise HTTPException(409, "Budget changed. Reload it before saving.")
    if old.currency != data.currency and old.expenses:
        raise HTTPException(422, "Remove and save existing expenses before changing the currency.")
    authorized = select(TripMember.trip_id).where(
        TripMember.trip_id == trip_id, TripMember.user_id == user.id,
        TripMember.role.in_(("owner", "editor")),
    ).exists()
    result = db.execute(update(Trip).where(
        Trip.id == trip_id, Trip.budget_revision == data.revision, Trip.archived.is_(False), authorized,
    ).values(budget=data.model_dump(mode="json", exclude={"revision"}), budget_revision=data.revision + 1))
    if result.rowcount != 1:
        raise HTTPException(409, "Budget or trip access changed. Reload before saving.")
    db.commit()
    return data.model_copy(update={"revision": data.revision + 1})
