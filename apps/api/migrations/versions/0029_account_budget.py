"""A daily spending allowance for each account, under the whole service's daily cap."""

import sqlalchemy as sa
from alembic import op

revision = "0029"
down_revision = "0028"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "provider_account_budget",
        sa.Column("date", sa.Date(), primary_key=True),
        sa.Column("account_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("reserved_micros", sa.BigInteger(), nullable=False),
        sa.CheckConstraint("reserved_micros >= 0", name="nonnegative_account_reservations"),
    )


def downgrade():
    op.drop_table("provider_account_budget")
