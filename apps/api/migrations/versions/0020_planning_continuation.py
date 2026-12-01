"""Persist typed context for explicitly linked planning requests."""

import sqlalchemy as sa
from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("planning_runs", sa.Column("continuation", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("planning_runs", "continuation")
