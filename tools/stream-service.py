#!/usr/bin/env python
"""Local stream resolver for AniSora.

The service exposes a tiny JSON API on 127.0.0.1 and uses anime-dl-core to
turn AnimeGO player links into direct HLS or MP4 streams. It never serves the
video itself: the Node server proxies playback so the browser can send the
Referer the CDNs require.
"""

from __future__ import annotations

import argparse
import json
import re
import threading
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor, wait
from difflib import SequenceMatcher
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, Iterable, List, Optional

try:
    import anime_dl_core  # noqa: F401
    from anime_dl_core.sources import AnimeGo
except ImportError as error:  # pragma: no cover - reported over HTTP
    AnimeGo = None
    IMPORT_ERROR = str(error)
else:
    IMPORT_ERROR = None

VERSION = "1.0.0"
PROVIDER_LABELS = {"AniBoom": "AniBoom", "Kodik": "Kodik", "CVH": "CVH", "Sibnet": "Sibnet"}
CACHE_TTL = {"dubs": 600.0, "resolve": 900.0}
MAX_CACHE = 600
EXTRA_OK = re.compile(r"^(19|20)\d{2}$|^(tv|ova|ona|movie|film|special|specials|recap)$|^season\d{1,2}$|^\d{1,2}sezon$")


def norm(value: Optional[str]) -> str:
    text = unicodedata.normalize("NFKC", value or "").lower().replace("ё", "е")
    return re.sub(r"[^0-9a-zа-я]+", "", text)


class Cache:
    def __init__(self, ttl: float, limit: int = MAX_CACHE) -> None:
        self.ttl = ttl
        self.limit = limit
        self.items: Dict[str, tuple[float, Any]] = {}
        self.lock = threading.Lock()

    def get(self, key: str) -> Any:
        with self.lock:
            item = self.items.get(key)
            if not item:
                return None
            stamp, value = item
            if time.time() - stamp > self.ttl:
                self.items.pop(key, None)
                return None
            return value

    def set(self, key: str, value: Any) -> None:
        with self.lock:
            if len(self.items) >= self.limit:
                oldest = sorted(self.items.items(), key=lambda pair: pair[1][0])[:50]
                for stale, _ in oldest:
                    self.items.pop(stale, None)
            self.items[key] = (time.time(), value)


DUBS_CACHE = Cache(CACHE_TTL["dubs"])
RESOLVE_CACHE = Cache(CACHE_TTL["resolve"])


def item_to_dict(item: Any) -> Dict[str, Any]:
    return {
        "id": str(item.id),
        "slug": item.slug,
        "title": item.title,
        "originalTitle": item.original_title,
        "url": item.url,
        "rating": item.rating,
    }


def match_score(item: Any, queries: Iterable[str], original: Optional[str]) -> float:
    candidates = [item.title, item.original_title or "", item.slug.replace("-", " ")]
    targets = [q for q in list(queries) + [original or ""] if q]
    best = 0.0
    for candidate in candidates:
        left = norm(candidate)
        for target in targets:
            right = norm(target)
            if not left or not right:
                continue
            ratio = SequenceMatcher(None, left, right).ratio()
            if left == right:
                ratio = 1.0
            elif left.startswith(right) or right.startswith(left):
                # A shared prefix with a real extra tail means a sequel, a movie
                # or another season, not the same title. Only a year or a type
                # marker may be appended without changing the identity.
                shorter, longer = sorted((left, right), key=len)
                extra = longer[len(shorter):]
                ratio = 0.9 if EXTRA_OK.match(extra) else min(ratio, 0.5)
            best = max(best, ratio)
    return round(best, 3)


def is_part_of(item: Any, title: Dict[str, Any]) -> bool:
    targets = [norm(title.get("ru")), norm(title.get("original")), norm(title.get("orig"))]
    targets = [t for t in targets if len(t) >= 4]
    for candidate in (norm(item.title), norm(item.original_title)):
        if len(candidate) < 4:
            continue
        for target in targets:
            if candidate != target and (candidate.startswith(target) or target.startswith(candidate)):
                return True
    return False


def find_anime(site: Any, title: Dict[str, Any]) -> tuple[Optional[Any], List[Dict[str, Any]], Optional[str]]:
    queries: List[str] = []
    for value in (title.get("ru"), title.get("original"), title.get("orig")):
        if value and value not in queries:
            queries.append(value)

    collected: Dict[str, Any] = {}
    errors: List[str] = []
    for query in queries:
        try:
            for item in site.search(query, limit=10):
                collected.setdefault(str(item.id), item)
        except Exception as error:  # noqa: BLE001 - a search miss is expected
            errors.append(f"{query}: {type(error).__name__}")
        if len(collected) >= 6:
            break

    ranked = sorted(
        collected.values(),
        key=lambda item: match_score(item, queries, title.get("original")),
        reverse=True,
    )
    preview = [dict(item_to_dict(item), score=match_score(item, queries, title.get("original"))) for item in ranked[:3]]
    if not ranked:
        return None, preview, errors[0] if errors else "Поиск AnimeGO не вернул результатов"

    best = ranked[0]
    score = match_score(best, queries, title.get("original"))
    if score < 0.55:
        related = next((item for item in ranked if is_part_of(item, title)), None)
        note = (
            f"AnimeGO знает только другую часть: {related.title}"
            if related
            else "AnimeGO не нашёл этот тайтл по названию"
        )
        return None, preview, note
    return best, preview, None


def group_links(links: Iterable[Any]) -> List[Dict[str, Any]]:
    groups: Dict[str, Dict[str, Any]] = {}
    for link in links:
        name = (link.label or "Без озвучки").strip()
        # The picker is for voice tracks. Subtitle-only players are not dubs
        # and would fail as soon as the user selects them.
        if re.search(r"субтит|subtitle|\bsub\b", name, re.IGNORECASE):
            continue
        group = groups.setdefault(name, {"name": name, "providers": []})
        if link.player not in group["providers"]:
            group["providers"].append(link.player)
    return sorted(groups.values(), key=lambda g: (g["name"].lower() != "anilibria", g["name"].lower()))


def same_dub(left: Optional[str], right: Optional[str]) -> bool:
    def key(value: Optional[str]) -> str:
        text = norm(value)
        for suffix in ("tv", "studio", "studia", "official"):
            if text.endswith(suffix):
                text = text[: -len(suffix)]
        return text

    return bool(left) and key(left) == key(right)


def stream_payload(stream: Any) -> Dict[str, Any]:
    headers = {key: value for key, value in (stream.headers or {}).items() if key.lower() in {"referer", "user-agent"}}
    return {
        "kind": stream.kind.value if hasattr(stream.kind, "value") else str(stream.kind),
        "quality": stream.quality,
        "url": stream.url,
        "headers": headers,
        "label": stream.label,
    }


def clean_streams(result: Any) -> List[Dict[str, Any]]:
    streams = [stream_payload(stream) for stream in result.streams]
    streams = [s for s in streams if s["kind"] in {"hls", "mp4"} and s["url"].startswith("http")]

    specific = [s for s in streams if s["quality"]]
    if specific:
        streams = specific

    chosen: Dict[int, Dict[str, Any]] = {}
    for stream in streams:
        quality = int(stream["quality"] or 0)
        if quality and quality not in range(240, 1441, 1):
            continue
        current = chosen.get(quality)
        if current is None or (stream["kind"] == "mp4" and current["kind"] == "hls"):
            chosen[quality] = stream
    ordered = [chosen[key] for key in sorted(chosen)]
    return ordered


def resolve_links(site: Any, links: List[Any], dub: Optional[str]) -> List[Dict[str, Any]]:
    selected = [link for link in links if not dub or same_dub(link.label, dub)]
    if not selected:
        return []

    providers: List[Dict[str, Any]] = []
    seen = set()
    pool = ThreadPoolExecutor(max_workers=min(4, len(selected)))
    futures = {pool.submit(site.resolve, link): link for link in selected}
    done, pending = wait(futures, timeout=8.0)
    try:
        for future in done:
            link = futures[future]
            try:
                result = future.result()
            except Exception as error:  # noqa: BLE001 - a broken player is normal
                providers.append({
                    "player": link.player,
                    "label": PROVIDER_LABELS.get(link.player, link.player),
                    "streams": [],
                    "error": f"{type(error).__name__}: {error}"[:180],
                })
                continue
            streams = clean_streams(result)
            if not streams:
                providers.append({
                    "player": link.player,
                    "label": PROVIDER_LABELS.get(link.player, link.player),
                    "streams": [],
                    "error": "Плеер не отдал ни одного потока",
                })
                continue
            key = (link.player, tuple((s["kind"], s["quality"]) for s in streams))
            if key in seen:
                continue
            seen.add(key)
            providers.append({
                "player": link.player,
                "label": PROVIDER_LABELS.get(link.player, link.player),
                "translation": result.translation,
                "streams": streams,
                "error": None,
            })
        for future in pending:
            link = futures[future]
            providers.append({
                "player": link.player,
                "label": PROVIDER_LABELS.get(link.player, link.player),
                "streams": [],
                "error": "Плеер не ответил за 8 секунд",
            })
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    providers.sort(key=lambda p: (not p["streams"], p["label"].lower()))
    return providers


def handle_dubs(payload: Dict[str, Any]) -> Dict[str, Any]:
    title = payload.get("title") or {}
    episode = max(1, int(payload.get("episode") or 1))
    key = f"dubs:{norm(title.get('ru'))}:{norm(title.get('original'))}:{episode}"
    cached = DUBS_CACHE.get(key)
    if cached is not None:
        return cached

    if AnimeGo is None:
        return {"ok": False, "error": f"anime-dl-core не установлен: {IMPORT_ERROR}"}

    try:
        with AnimeGo(timeout=14.0) as site:
            anime, preview, note = find_anime(site, title)
            if anime is None:
                result = {
                    "ok": True,
                    "found": False,
                    "episode": episode,
                    "match": None,
                    "candidates": preview,
                    "dubs": [],
                    "note": note,
                }
                DUBS_CACHE.set(key, result)
                return result

            try:
                links = site.players(anime.id, episode=episode)
            except Exception as error:  # noqa: BLE001
                result = {
                    "ok": True,
                    "found": True,
                    "episode": episode,
                    "match": dict(item_to_dict(anime), score=match_score(anime, [title.get("ru") or "", title.get("original") or ""], title.get("original"))),
                    "dubs": [],
                    "note": f"У AnimeGO нет плееров для этой серии: {type(error).__name__}",
                }
                DUBS_CACHE.set(key, result)
                return result

            result = {
                "ok": True,
                "found": True,
                "episode": episode,
                "match": dict(item_to_dict(anime), score=match_score(anime, [title.get("ru") or "", title.get("original") or ""], title.get("original"))),
                "dubs": group_links(links),
                "providers": sorted({link.player for link in links}),
                "note": None,
            }
            DUBS_CACHE.set(key, result)
            return result
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "error": f"AnimeGO недоступен: {type(error).__name__}: {error}"[:220]}


def handle_resolve(payload: Dict[str, Any]) -> Dict[str, Any]:
    title = payload.get("title") or {}
    episode = max(1, int(payload.get("episode") or 1))
    dub = (payload.get("dub") or "").strip() or None
    key = f"resolve:{norm(title.get('ru'))}:{norm(title.get('original'))}:{episode}:{norm(dub)}"
    cached = RESOLVE_CACHE.get(key)
    if cached is not None:
        return cached

    if AnimeGo is None:
        return {"ok": False, "error": f"anime-dl-core не установлен: {IMPORT_ERROR}"}

    try:
        with AnimeGo(timeout=14.0) as site:
            anime, preview, note = find_anime(site, title)
            if anime is None:
                return {"ok": True, "found": False, "episode": episode, "dub": dub, "candidates": preview, "providers": [], "note": note}

            links = site.players(anime.id, episode=episode)
            providers = resolve_links(site, links, dub)
            result = {
                "ok": True,
                "found": True,
                "episode": episode,
                "dub": dub,
                "match": dict(item_to_dict(anime), score=match_score(anime, [title.get("ru") or "", title.get("original") or ""], title.get("original"))),
                "providers": providers,
                "note": None if any(p["streams"] for p in providers) else "Плееры не отдали поток для этой озвучки",
            }
            RESOLVE_CACHE.set(key, result)
            return result
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "error": f"Поток не получен: {type(error).__name__}: {error}"[:220]}


def sanitize(value: Any) -> Any:
    if isinstance(value, str):
        return value.replace("\u2014", "-")
    if isinstance(value, list):
        return [sanitize(item) for item in value]
    if isinstance(value, dict):
        return {key: sanitize(item) for key, item in value.items()}
    return value


class Handler(BaseHTTPRequestHandler):
    server_version = f"AniSoraStreams/{VERSION}"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:  # noqa: A003
        print(f"[stream] {self.address_string()} {fmt % args}", flush=True)

    def _send(self, status: int, payload: Dict[str, Any]) -> None:
        body = json.dumps(sanitize(payload), ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        raw = self.rfile.read(min(length, 200_000))
        return json.loads(raw.decode("utf-8"))

    def do_GET(self) -> None:  # noqa: N802
        if self.path.startswith("/health"):
            return self._send(200, {
                "ok": True,
                "service": "anisora-streams",
                "version": VERSION,
                "library": getattr(anime_dl_core, "__version__", "unknown") if AnimeGo else None,
                "error": IMPORT_ERROR,
            })
        return self._send(404, {"ok": False, "error": "Неизвестный маршрут"})

    def do_POST(self) -> None:  # noqa: N802
        route = self.path.split("?")[0]
        try:
            payload = self._read_json()
        except Exception as error:  # noqa: BLE001
            return self._send(400, {"ok": False, "error": f"Некорректный JSON: {error}"})

        if route == "/dubs":
            return self._send(200, handle_dubs(payload))
        if route == "/resolve":
            return self._send(200, handle_resolve(payload))
        return self._send(404, {"ok": False, "error": "Неизвестный маршрут"})


def main() -> None:
    parser = argparse.ArgumentParser(description="AniSora stream resolver")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=4180)
    args = parser.parse_args()

    if AnimeGo is None:
        print(f"anime-dl-core не найден: {IMPORT_ERROR}", flush=True)
        print("Установите: pip install anime-dl-core", flush=True)

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.daemon_threads = True
    print(f"AniSora stream service: http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
