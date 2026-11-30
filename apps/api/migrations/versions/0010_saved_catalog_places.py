"""Save personal shortlists for sample catalog places."""

import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "saved_catalog_places",
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("place_id", sa.String(50), primary_key=True),
        sa.Column("saved_at", sa.DateTime(), nullable=False),
    )


def downgrade():
    op.drop_table("saved_catalog_places")
