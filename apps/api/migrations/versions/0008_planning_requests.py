"""Add idempotency keys and explicit research consent to planning runs."""

import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("planning_runs", sa.Column("request_key", sa.String(36), nullable=True))
    op.add_column("planning_runs", sa.Column("research", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.create_index("uq_planning_run_request_key", "planning_runs", ["trip_id", "actor_id", "request_key"], unique=True)


def downgrade():
    op.drop_index("uq_planning_run_request_key", table_name="planning_runs")
    op.drop_column("planning_runs", "research")
    op.drop_column("planning_runs", "request_key")
