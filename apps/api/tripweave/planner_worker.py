import logging
import os
import signal
from threading import Event
from time import monotonic

from redis import Redis
from redis.exceptions import RedisError
from redis.backoff import NoBackoff
from redis.retry import Retry
from sqlalchemy import Engine
from sqlalchemy.exc import SQLAlchemyError

from .database import database_url, make_engine
from . import housekeeping
from .planning_runs import run_once

LOG = logging.getLogger("uvicorn.error")
WAKE_KEY = "tripweave:planning:wake:v1"


def connect_signal() -> Redis | None:
    url = os.getenv("REDIS_URL")
    return Redis.from_url(url, socket_connect_timeout=0.5, socket_timeout=2,
                          retry=Retry(NoBackoff(), 0)) if url else None


def notify(redis: Redis | None):
    if redis is not None:
        try:
            with redis.pipeline() as commands:
                commands.lpush(WAKE_KEY, "run")
                commands.ltrim(WAKE_KEY, 0, 99)
                commands.execute()
        except RedisError:
            LOG.warning("planner wake signal unavailable; database polling will continue")


TIDY_SECONDS = 3600


def serve(engine: Engine, stop: Event, wake: Event, redis: Redis | None = None):
    tidied = 0.0
    while not stop.is_set():
        try:
            if monotonic() - tidied > TIDY_SECONDS:
                tidied = monotonic()
                LOG.info("housekeeping removed %s", housekeeping.clean(engine))
            if run_once(engine):
                continue
        except SQLAlchemyError as exc:
            LOG.warning("planner database temporarily unavailable error=%s", type(exc).__name__)
        if redis is not None:
            try:
                redis.blpop(WAKE_KEY, timeout=1)
                continue
            except RedisError:
                pass
        wake.wait(1)
        wake.clear()


def main():
    logging.basicConfig(level=logging.INFO)
    stop = Event()
    wake = Event()
    engine = make_engine(database_url())
    redis = connect_signal()

    def shutdown(*_):
        stop.set()
        wake.set()

    signal.signal(signal.SIGINT, shutdown)
    signal.signal(signal.SIGTERM, shutdown)
    try:
        serve(engine, stop, wake, redis)
    finally:
        engine.dispose()
        if redis is not None:
            redis.close()


if __name__ == "__main__":
    main()
