"""Members, invitations, group suggestions and read-only share links."""

from fastapi import FastAPI

from .. import group_planning, schemas, sharing, sharing_contracts, trips
from .context import AppContext


def register(app: FastAPI, ctx: AppContext) -> None:
    DB, Actor = ctx.DB, ctx.Actor

    @app.get("/api/v1/trips/{trip_id}/collaboration")
    def trip_collaboration(trip_id: str, user: Actor, db: DB) -> sharing_contracts.CollaborationView:
        trip, role = trips.trip_access(db, trip_id, user.id, allow_draft=True)
        sharing.require_owner(role)
        return sharing.collaboration(db, trip)

    @app.get("/api/v1/trips/{trip_id}/suggestions")
    def trip_suggestions(trip_id: str, user: Actor, db: DB) -> group_planning.GroupPlan:
        trip, role = trips.trip_access(db, trip_id, user.id)
        return group_planning.view(db, trip, user.id, role)

    @app.post("/api/v1/trips/{trip_id}/suggestions", status_code=201)
    def create_suggestion(trip_id: str, data: group_planning.SuggestionInput, user: Actor, db: DB) -> group_planning.GroupPlan:
        return group_planning.suggest(db, trip_id, user.id, data)

    @app.put("/api/v1/trips/{trip_id}/suggestions/{suggestion_id}/vote")
    def vote_on_suggestion(trip_id: str, suggestion_id: str, data: group_planning.Ballot,
                           user: Actor, db: DB) -> group_planning.GroupPlan:
        return group_planning.cast_ballot(db, trip_id, user.id, suggestion_id, data)

    @app.post("/api/v1/trips/{trip_id}/suggestions/{suggestion_id}/add")
    def add_suggestion_to_day(trip_id: str, suggestion_id: str, data: group_planning.ScheduleSuggestion,
                              user: Actor, db: DB) -> group_planning.GroupPlan:
        return group_planning.decide(db, trip_id, user.id, suggestion_id, data.revision, data.day)

    @app.post("/api/v1/trips/{trip_id}/suggestions/{suggestion_id}/dismiss")
    def dismiss_suggestion(trip_id: str, suggestion_id: str, data: schemas.Revision, user: Actor, db: DB) -> group_planning.GroupPlan:
        return group_planning.decide(db, trip_id, user.id, suggestion_id, data.revision)

    @app.post("/api/v1/trips/{trip_id}/invitations", status_code=201)
    def create_invitation(trip_id: str, data: sharing_contracts.InviteCreate, user: Actor,
                          db: DB) -> sharing_contracts.CreatedInvitation:
        trip, role = trips.trip_access(db, trip_id, user.id, allow_draft=True)
        sharing.require_owner(role)
        return sharing.make_invite(db, trip, user.id, data.role)

    @app.delete("/api/v1/trips/{trip_id}/invitations/{invite_id}", status_code=204)
    def revoke_invitation(trip_id: str, invite_id: str, user: Actor, db: DB):
        _, role = trips.trip_access(db, trip_id, user.id, allow_draft=True)
        sharing.require_owner(role)
        sharing.revoke_invite(db, trip_id, user.id, invite_id)

    @app.post("/api/v1/invitations/inspect")
    def inspect_invitation(data: sharing_contracts.LinkToken, db: DB) -> sharing_contracts.InvitationPreview:
        return sharing.invite_preview(db, data.token)

    @app.post("/api/v1/invitations/redeem")
    def accept_invitation(data: sharing_contracts.LinkToken, user: Actor, db: DB) -> sharing_contracts.JoinedTrip:
        return sharing_contracts.JoinedTrip(trip_id=sharing.redeem(db, data.token, user))

    @app.put("/api/v1/trips/{trip_id}/members/{member_id}")
    def update_member(trip_id: str, member_id: str, data: sharing_contracts.RoleChange, user: Actor,
                      db: DB) -> sharing_contracts.CollaborationView:
        trip, role = trips.trip_access(db, trip_id, user.id, allow_draft=True)
        sharing.require_owner(role)
        return sharing.change_member(db, trip, user.id, member_id, data.revision, data.role)

    @app.delete("/api/v1/trips/{trip_id}/members/{member_id}")
    def remove_member(trip_id: str, member_id: str, data: schemas.Revision, user: Actor,
                      db: DB) -> sharing_contracts.CollaborationView:
        trip, role = trips.trip_access(db, trip_id, user.id, allow_draft=True)
        sharing.require_owner(role)
        return sharing.change_member(db, trip, user.id, member_id, data.revision, None)

    @app.post("/api/v1/trips/{trip_id}/leave", status_code=204)
    def leave_trip(trip_id: str, user: Actor, db: DB):
        sharing.leave(db, trip_id, user.id)

    class NewOwner(schemas.Revision):
        member_id: str

    @app.post("/api/v1/trips/{trip_id}/owner")
    def hand_over_trip(trip_id: str, data: NewOwner, user: Actor, db: DB) -> sharing_contracts.CollaborationView:
        trip, role = trips.trip_access(db, trip_id, user.id, allow_draft=True)
        sharing.require_owner(role)
        return sharing.hand_over(db, trip, user.id, data.member_id, data.revision)

    @app.post("/api/v1/trips/{trip_id}/share", status_code=201)
    def publish_itinerary(trip_id: str, data: schemas.Revision, user: Actor, db: DB) -> sharing_contracts.CreatedShare:
        trip, role = trips.trip_access(db, trip_id, user.id)
        sharing.require_owner(role)
        return sharing.publish(db, trip, user.id, data.revision)

    @app.delete("/api/v1/trips/{trip_id}/share", status_code=204)
    def remove_share(trip_id: str, user: Actor, db: DB):
        _, role = trips.trip_access(db, trip_id, user.id)
        sharing.require_owner(role)
        sharing.active_trip_lock(db, trip_id, user.id, owner_only=True)
        sharing.revoke_share(db, trip_id)
        db.commit()

    @app.post("/api/v1/shared-itinerary", response_model_exclude_defaults=True)
    def read_shared_itinerary(data: sharing_contracts.LinkToken, db: DB) -> sharing_contracts.PublicItinerary:
        return sharing.public_itinerary(db, data.token)
