"""Sample trips and the saved place catalog."""

from fastapi import FastAPI, HTTPException
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from .. import schemas, trips
from ..catalog import CATALOG, sample_trip
from .context import AppContext
from ..models import SavedCatalogPlace


def register(app: FastAPI, ctx: AppContext) -> None:
    DB, Actor, finish = ctx.DB, ctx.Actor, ctx.finish

    @app.get("/api/v1/sample")
    def preview() -> schemas.TripView:
        return sample_trip()

    @app.get("/api/v1/sample/places")
    def catalog() -> list[schemas.SamplePlace]:
        return list(CATALOG.values())

    @app.get("/api/v1/catalog/saved")
    def saved_catalog(user: Actor, db: DB) -> list[str]:
        return list(db.scalars(select(SavedCatalogPlace.place_id).where(SavedCatalogPlace.user_id == user.id)
                               .order_by(SavedCatalogPlace.saved_at.desc(), SavedCatalogPlace.place_id)))

    @app.put("/api/v1/catalog/saved/{place_id}", status_code=204)
    def save_catalog_place(place_id: str, user: Actor, db: DB):
        if place_id not in CATALOG:
            raise HTTPException(404, "Sample place not found.")
        if db.get(SavedCatalogPlace, (user.id, place_id)) is None:
            db.add(SavedCatalogPlace(user_id=user.id, place_id=place_id, saved_at=trips.now()))
            try:
                db.commit()
            except IntegrityError:
                db.rollback()
                if db.get(SavedCatalogPlace, (user.id, place_id)) is None:
                    raise

    @app.delete("/api/v1/catalog/saved/{place_id}", status_code=204)
    def unsave_catalog_place(place_id: str, user: Actor, db: DB):
        db.execute(delete(SavedCatalogPlace).where(
            SavedCatalogPlace.user_id == user.id, SavedCatalogPlace.place_id == place_id,
        ))
        db.commit()

    @app.get("/api/v1/sample/lisbon")
    def lisbon_preview() -> schemas.TripView:
        return sample_trip("lisbon")

    @app.post("/api/v1/trips/sample/lisbon", status_code=201)
    def copy_lisbon(user: Actor, db: DB) -> schemas.TripView:
        return finish(db, trips.seed_trip(db, user.id, "lisbon"), "owner")

    @app.post("/api/v1/trips/sample", status_code=201)
    def copy_sample(user: Actor, db: DB) -> schemas.TripView:
        return finish(db, trips.seed_trip(db, user.id), "owner")
