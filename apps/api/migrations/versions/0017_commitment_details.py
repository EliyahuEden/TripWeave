"""Store traveler-entered commitment categories and notes."""

import sqlalchemy as sa
from alembic import op

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("trip_commitments", sa.Column("category", sa.String(16), nullable=True))
    op.add_column("trip_commitments", sa.Column("location", sa.String(180), nullable=True))
    op.add_column("trip_commitments", sa.Column("notes", sa.String(400), nullable=True))


def downgrade():
    op.drop_column("trip_commitments", "notes")
    op.drop_column("trip_commitments", "location")
    op.drop_column("trip_commitments", "category")
