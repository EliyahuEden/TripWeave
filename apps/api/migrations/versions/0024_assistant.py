"""Remember Google place ids on trip places and keep the trip assistant's conversation."""

import sqlalchemy as sa
from alembic import op

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("places", sa.Column("provider_place_id", sa.String(300), nullable=True))
    op.create_table(
        "assistant_messages",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("trip_id", sa.String(36), sa.ForeignKey("trips.id", ondelete="CASCADE"), nullable=False),
        sa.Column("actor_id", sa.String(36), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("role", sa.String(9), nullable=False),
        sa.Column("content", sa.JSON(), nullable=False),
        sa.Column("base_revision", sa.Integer()),
        sa.Column("applied_revision", sa.Integer()),
        sa.Column("state", sa.String(8)),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("role in ('user', 'assistant')"),
        sa.CheckConstraint("state IS NULL OR state in ('applied', 'kept', 'undone')"),
    )
    op.create_index("ix_assistant_messages_trip", "assistant_messages", ["trip_id", "created_at"])


def downgrade():
    op.drop_index("ix_assistant_messages_trip", table_name="assistant_messages")
    op.drop_table("assistant_messages")
    # SQLite 3.35+ drops the column in place, so the table keeps its unnamed CHECK constraints.
    op.execute("ALTER TABLE places DROP COLUMN provider_place_id")
