"""Fence concurrent planner streams without changing itinerary revisions."""

import sqlalchemy as sa
from alembic import op

revision = "0027"
down_revision = "0026"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("trips", sa.Column("planning_owner", sa.String(36)))
    op.add_column("trips", sa.Column("planning_until", sa.DateTime()))
    op.add_column("trips", sa.Column("planning_keys", sa.JSON()))


def downgrade():
    for name in ("planning_keys", "planning_until", "planning_owner"):
        op.drop_column("trips", name)
