"""Keep bounded private itinerary checkpoints for review and restoration."""

import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "itinerary_versions",
        sa.Column("trip_id", sa.String(36), sa.ForeignKey("trips.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("revision", sa.Integer(), primary_key=True),
        sa.Column("timezone", sa.String(80), nullable=False),
        sa.Column("activities", sa.JSON(), nullable=False),
    )


def downgrade():
    op.drop_table("itinerary_versions")
