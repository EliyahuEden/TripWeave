"""Add trip-scoped suggestions and member votes."""

import sqlalchemy as sa
from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "trip_suggestions",
        sa.Column("trip_id", sa.String(36), sa.ForeignKey("trips.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("author_id", sa.String(36), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("place", sa.JSON(), nullable=False),
        sa.Column("duration_minutes", sa.Integer(), nullable=False),
        sa.Column("note", sa.String(400), nullable=False),
        sa.Column("state", sa.String(9), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("state in ('pending', 'added', 'dismissed')"),
    )
    op.create_table(
        "suggestion_votes",
        sa.Column("trip_id", sa.String(36), primary_key=True),
        sa.Column("suggestion_id", sa.String(36), primary_key=True),
        sa.Column("user_id", sa.String(36), primary_key=True),
        sa.Column("vote", sa.String(6), nullable=False),
        sa.ForeignKeyConstraint(["trip_id", "suggestion_id"], ["trip_suggestions.trip_id", "trip_suggestions.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["trip_id", "user_id"], ["trip_members.trip_id", "trip_members.user_id"], ondelete="CASCADE"),
        sa.CheckConstraint("vote in ('prefer', 'skip')"),
    )
    op.create_index("ix_suggestion_votes_member", "suggestion_votes", ["trip_id", "user_id"])


def downgrade():
    op.drop_table("suggestion_votes")
    op.drop_table("trip_suggestions")
