"""Mark a trip that is a private working copy for an AI change under review."""

import sqlalchemy as sa
from alembic import op

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("trips", sa.Column("preview_of", sa.String(36), nullable=True))
    # SQLite cannot add a constraint to a table in place; a copy there is removed by the app when it is applied or dropped.
    if op.get_bind().dialect.name != "sqlite":
        op.create_foreign_key("fk_trips_preview_of", "trips", "trips", ["preview_of"], ["id"], ondelete="CASCADE")


def downgrade():
    if op.get_bind().dialect.name != "sqlite":
        op.drop_constraint("fk_trips_preview_of", "trips", type_="foreignkey")
    op.drop_column("trips", "preview_of")
