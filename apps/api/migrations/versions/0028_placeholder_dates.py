"""Mark trips whose dates the app chose for a flexible request, until the traveller chooses their own."""

import sqlalchemy as sa
from alembic import op

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("trips", sa.Column("placeholder_dates", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade():
    op.drop_column("trips", "placeholder_dates")
