"""Store saved starter briefs, draft additions, and worker progress."""

import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("trips", sa.Column("starter_brief", sa.JSON(), nullable=True))
    op.add_column("plan_proposals", sa.Column("starter", sa.JSON(), nullable=True))
    op.add_column("planning_runs", sa.Column("kind", sa.String(12), nullable=False, server_default="command"))
    op.add_column("planning_runs", sa.Column("progress", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("planning_runs", "progress")
    op.drop_column("planning_runs", "kind")
    op.drop_column("plan_proposals", "starter")
    op.drop_column("trips", "starter_brief")
