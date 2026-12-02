"""Store numbered draft days without assigning calendar dates."""

import sqlalchemy as sa
from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def change(upgrade: bool):
    table_args = (sa.CheckConstraint("end_date >= start_date"),) if op.get_bind().dialect.name == "sqlite" else ()
    with op.batch_alter_table("trips", table_args=table_args) as batch:
        if upgrade:
            batch.add_column(sa.Column("draft", sa.JSON(), nullable=True))
            batch.create_check_constraint("ck_trip_date_pair", "(start_date IS NULL) = (end_date IS NULL)")
        else:
            batch.drop_constraint("ck_trip_date_pair", type_="check")
            batch.drop_column("draft")
        for column in ("start_date", "end_date"):
            batch.alter_column(column, existing_type=sa.Date(), nullable=upgrade)


def migrate(upgrade: bool):
    connection = op.get_bind()
    if not upgrade and connection.execute(sa.text("SELECT 1 FROM trips WHERE start_date IS NULL LIMIT 1")).first():
        raise RuntimeError("Confirm or export undated trips before downgrading the trip schema.")
    if connection.dialect.name != "sqlite":
        change(upgrade)
        return
    # SQLite rebuilds the parent table. Keep referencing rows in place and verify them before committing.
    with op.get_context().autocommit_block():
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        connection.exec_driver_sql("BEGIN IMMEDIATE")
        try:
            change(upgrade)
            if connection.exec_driver_sql("PRAGMA foreign_key_check").first():
                raise RuntimeError("Trip migration would leave invalid references.")
            connection.exec_driver_sql("COMMIT")
        except BaseException:
            connection.exec_driver_sql("ROLLBACK")
            raise
        finally:
            connection.exec_driver_sql("PRAGMA foreign_keys=ON")


def upgrade():
    migrate(True)


def downgrade():
    migrate(False)
