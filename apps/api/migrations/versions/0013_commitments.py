"""Store user-entered timed travel commitments."""

import sqlalchemy as sa
from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "trip_commitments",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("trip_id", sa.String(36), sa.ForeignKey("trips.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(12), nullable=False),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("starts_at", sa.DateTime(), nullable=False),
        sa.Column("ends_at", sa.DateTime(), nullable=False),
        sa.Column("start_zone", sa.String(80), nullable=False),
        sa.Column("end_zone", sa.String(80), nullable=False),
        sa.CheckConstraint("ends_at > starts_at"),
        sa.CheckConstraint("kind in ('transfer','reservation')"),
    )
    op.create_index("ix_trip_commitments_trip_id", "trip_commitments", ["trip_id"])


def downgrade():
    op.drop_table("trip_commitments")
