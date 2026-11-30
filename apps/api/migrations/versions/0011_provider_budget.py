"""Reserve a shared daily budget before outbound planning calls."""

import sqlalchemy as sa
from alembic import op

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "provider_daily_budget",
        sa.Column("date", sa.Date(), primary_key=True),
        sa.Column("reserved_micros", sa.BigInteger(), nullable=False),
        sa.CheckConstraint("reserved_micros >= 0", name="nonnegative_provider_reservations"),
    )


def downgrade():
    op.drop_table("provider_daily_budget")
