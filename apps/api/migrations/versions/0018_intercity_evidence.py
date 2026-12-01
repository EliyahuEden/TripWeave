"""Store directional planning estimates for intercity routes."""

import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("trips", sa.Column("intercity_estimates", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("trips", "intercity_estimates")
