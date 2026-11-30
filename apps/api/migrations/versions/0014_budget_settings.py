"""Add private trip budgets and account travel preferences."""

import sqlalchemy as sa
from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("travel_settings", sa.JSON(), nullable=True))
    op.add_column("trips", sa.Column("budget", sa.JSON(), nullable=True))
    op.add_column("trips", sa.Column("budget_revision", sa.Integer(), server_default="0", nullable=False))


def downgrade():
    op.drop_column("trips", "budget_revision")
    op.drop_column("trips", "budget")
    op.drop_column("users", "travel_settings")
