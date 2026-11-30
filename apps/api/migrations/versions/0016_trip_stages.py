"""Store trip destination stages and protected travel days."""

import sqlalchemy as sa
from alembic import op

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("trips", sa.Column("stages", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("trips", "stages")
