""""Aggiorna tutto" automatico, lo stesso del tasto dell'app, alle 9, alle 13 e alle 18 (ora italiana).

Lo avvia un servizio cron di Railway (railway.cron.json), non il server web: il BFF va in pausa
quando nessuno lo usa, e un timer dentro il suo processo in pausa non scatterebbe. Il cron accende
un container, questo script chiede ai motori di partire e termina: l'aggiornamento vero gira sui
motori, come quando si preme il tasto.

Railway ragiona in UTC. Il cron gira alle ore UTC che coprono sia l'ora solare sia l'ora legale
(07,08 / 11,12 / 16,17) e lo script parte solo se in Italia e' una delle ore configurate: cosi'
il cambio d'ora non sposta l'aggiornamento. `--now` lo fa partire subito, a prescindere dall'ora."""

from __future__ import annotations

import asyncio
import logging
import sys
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from app.core.config import get_settings
from app.core.exceptions import ProviderError, ProviderUnavailable

logger = logging.getLogger(__name__)

KNOWN_SPORTS = ("football", "tennis")
CRON_ACTOR = "cron"
# Un motore spento per inattivita' si riaccende alla prima richiesta ma impiega 15-20 s: la prima
# chiamata scade prima che sia pronto (12/12 ore 9: pronto 1 s dopo la resa). Si riprova.
WAKE_ATTEMPTS = 4
WAKE_WAIT_SECONDS = 20.0
_WAKING_STATUSES = {502, 503, 504}
_sleep = asyncio.sleep


def parse_hours(raw: str) -> set[int]:
    hours: set[int] = set()
    for part in raw.split(","):
        part = part.strip()
        if not part:
            continue
        hour = int(part)
        if not 0 <= hour <= 23:
            raise ValueError(f"ora non valida: {hour}")
        hours.add(hour)
    if not hours:
        raise ValueError("nessuna ora configurata")
    return hours


def parse_sports(raw: str) -> list[str]:
    sports = [s.strip() for s in raw.split(",") if s.strip()]
    unknown = [s for s in sports if s not in KNOWN_SPORTS]
    if unknown or not sports:
        raise ValueError(f"sport non validi: {unknown or raw!r}")
    return list(dict.fromkeys(sports))


def is_due(now_utc: datetime, hours: set[int], timezone: str) -> bool:
    return now_utc.astimezone(ZoneInfo(timezone)).hour in hours


def _engine_waking(exc: ProviderError) -> bool:
    return isinstance(exc, ProviderUnavailable) or getattr(exc, "status_code", None) in _WAKING_STATUSES


async def _start(provider) -> dict:
    """Avvia l'aggiornamento; se il motore si sta ancora accendendo riprova, altrimenti rilancia l'errore."""
    for attempt in range(1, WAKE_ATTEMPTS + 1):
        try:
            return await provider.start_refresh(force_outside_hours=False)
        except ProviderError as exc:
            if attempt == WAKE_ATTEMPTS or not _engine_waking(exc):
                raise
            logger.info("motore non ancora pronto (tentativo %d/%d): riprovo tra %.0f s",
                        attempt, WAKE_ATTEMPTS, WAKE_WAIT_SECONDS)
            await _sleep(WAKE_WAIT_SECONDS)
    raise AssertionError("unreachable")


async def run_once(sports: list[str]) -> dict[str, dict]:
    """Chiede a ogni motore di partire; un motore che rifiuta non ferma gli altri."""
    from app.api.v1.admin import _engine_error
    from app.services.registry import close_providers, get_provider

    results: dict[str, dict] = {}
    try:
        for sport in sports:
            provider = get_provider(sport)
            if provider is None:
                results[sport] = {"state": "error", "ref": None, "message": "Provider non configurato"}
                continue
            try:
                started = await _start(provider)
                results[sport] = {"state": "started", "ref": started.get("ref"), "message": started.get("message")}
            except ProviderError as exc:
                err = _engine_error(exc)
                results[sport] = {"state": "error", "ref": None, "code": err["code"], "message": err["message"]}
    finally:
        await close_providers()
    await _audit(results)
    return results


async def _audit(results: dict[str, dict]) -> None:
    """Riga nel registro admin, come per il tasto; senza database o con errori si limita al log."""
    settings = get_settings()
    if not settings.database_url:
        return
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.db.models import AdminAudit
    from app.db.session import async_url

    engine = create_async_engine(async_url(settings.database_url))
    try:
        async with async_sessionmaker(engine)() as session:
            session.add(AdminAudit(
                at=datetime.now(UTC), actor_user_id=CRON_ACTOR, actor_email=None, action="refresh",
                details={"sports": list(results), "forced": False, "source": "cron",
                         "states": {s: r["state"] for s, r in results.items()}},
            ))
            await session.commit()
    except Exception:  # noqa: BLE001 — il registro non deve far fallire l'aggiornamento
        logger.exception("registro admin non scritto")
    finally:
        await engine.dispose()


def main(argv: list[str] | None = None, now: datetime | None = None) -> int:
    from app.core.logging import setup_logging

    setup_logging()
    argv = sys.argv[1:] if argv is None else argv
    settings = get_settings()
    if not settings.auto_refresh_enabled:
        logger.info("aggiornamento automatico spento (AUTO_REFRESH_ENABLED=false)")
        return 0
    hours = parse_hours(settings.auto_refresh_hours)
    sports = parse_sports(settings.auto_refresh_sports)
    now = now or datetime.now(UTC)
    if "--now" not in argv and not is_due(now, hours, settings.app_timezone):
        local = now.astimezone(ZoneInfo(settings.app_timezone))
        logger.info("ore %s in Italia: non e' un orario di aggiornamento %s", local.strftime("%H:%M"), sorted(hours))
        return 0
    results = asyncio.run(run_once(sports))
    for sport, result in results.items():
        logger.info("aggiornamento automatico %s: %s (%s)", sport, result["state"], result.get("message"))
    return 0 if any(r["state"] == "started" for r in results.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
