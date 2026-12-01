"""Store the cities explicitly assigned to a fixed transfer."""

import sqlalchemy as sa
from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("trip_commitments", sa.Column("departure_city", sa.String(120), nullable=True))
    op.add_column("trip_commitments", sa.Column("arrival_city", sa.String(120), nullable=True))


def downgrade():
    op.drop_column("trip_commitments", "arrival_city")
    op.drop_column("trip_commitments", "departure_city")
