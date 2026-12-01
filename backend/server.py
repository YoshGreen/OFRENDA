"""
backend/server.py — Servidor FastAPI: REST + WebSocket + estáticos.

Endpoints:
    GET  /api/config          → constantes públicas
    GET  /api/map?seed=       → mapa del juego
    GET  /api/brains          → cerebros disponibles
    WS   /ws/game             → partida en tiempo real

Estáticos: sirve frontend/ en la raíz (/index.html, /styles.css, /js/...).
"""
from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from typing import Any

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Query
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.config import (
    TICK_MS_DEFAULT,
    FILAS,
    COLS,
    MAPA_BASE,
    DIFICULTADES,
    TIO_VER_DISTANCIA,
    OFRENDA_RADIO_FACTOR,
    MAX_STEPS,
    BOCAMINA,
    ALTARES,
    CARBURO,
    Celda,
    config_hash,
)
from backend.mapa import generar, MAPA_BASE as _MAPA_BASE_OBJ
from backend.game_session import ConfigSesion, GameSession

# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------
logging.basicConfig(level=logging.INFO, format="%(levelname)s  %(message)s")
log = logging.getLogger("server")

# ---------------------------------------------------------------------------
# Rutas de recursos
# ---------------------------------------------------------------------------
_ROOT       = Path(__file__).parent.parent      # raíz del proyecto
_FRONTEND   = _ROOT / "frontend"
_MODELS_DIR = _ROOT / "backend" / "models"
_BITACORA_DIR = _ROOT / "bitacora"

# ---------------------------------------------------------------------------
# App FastAPI
# ---------------------------------------------------------------------------
app = FastAPI(title="El Tío de la Mina", version="0.3.0")


@app.middleware("http")
async def _no_cache_frontend(request: Any, call_next: Any) -> Any:
    """Evita que el navegador mezcle módulos JS/CSS antiguos tras actualizaciones."""
    resp = await call_next(request)
    path = request.url.path
    if path == "/" or path.endswith((".html", ".js", ".css")):
        resp.headers["Cache-Control"] = "no-cache, must-revalidate"
    return resp


# ---------------------------------------------------------------------------
# Helpers de serialización del mapa
# ---------------------------------------------------------------------------

def _celda_nombre(c: int) -> str:
    """Convierte int de celda en nombre legible para el frontend."""
    try:
        return Celda(c).name
    except ValueError:
        return str(c)


def _serializar_mapa(grid: Any) -> dict:
    """Convierte la matriz del mapa en la respuesta JSON del API."""
    import numpy as np

    filas_list: list[list[int]] = []
    bocamina_pos: list[int] = []
    altares_pos:  list[list[int]] = []
    carburo_pos:  list[list[int]] = []
    plata_pos:    list[list[int]] = []
    oro_pos:      list[list[int]] = []

    arr = np.array(grid, dtype=int)
    for r in range(arr.shape[0]):
        fila = []
        for c in range(arr.shape[1]):
            v = int(arr[r, c])
            fila.append(v)
            if v == int(Celda.BOCAMINA):
                bocamina_pos = [r, c]
            elif v == int(Celda.ALTAR):
                altares_pos.append([r, c])
            elif v == int(Celda.CARBURO):
                carburo_pos.append([r, c])
            elif v == int(Celda.PLATA):
                plata_pos.append([r, c])
            elif v == int(Celda.ORO):
                oro_pos.append([r, c])
        filas_list.append(fila)

    return {
        "rows":    FILAS,
        "cols":    COLS,
        "grid":    filas_list,
        "bocamina": bocamina_pos,
        "altares":  altares_pos,
        "carburo":  carburo_pos,
        "silver":   plata_pos,
        "gold":     oro_pos,
    }


# ---------------------------------------------------------------------------
# REST endpoints
# ---------------------------------------------------------------------------

@app.get("/api/config")
async def api_config() -> JSONResponse:
    """Constantes públicas que el frontend necesita."""
    difs = {
        nombre: {
            "ofrenda_duracion":    d.ofrenda_duracion,
            "embestida_cooldown":  d.embestida_cooldown,
            "bateria_mult":        d.bateria_mult,
        }
        for nombre, d in DIFICULTADES.items()
    }
    return JSONResponse({
        "tile_size":        2.0,
        "wall_height":      4.2,
        "filas":            FILAS,
        "cols":             COLS,
        "max_steps":        MAX_STEPS,
        "tick_ms_default":  TICK_MS_DEFAULT,
        "tick_ms_min":      300,
        "tick_ms_max":      700,
        "tio_ver_distancia": TIO_VER_DISTANCIA,
        "ofrenda_radio_factor": OFRENDA_RADIO_FACTOR,
        "dificultades":     difs,
        "config_hash":      config_hash(),
    })


@app.get("/api/map")
async def api_map(seed: int | None = Query(default=None)) -> JSONResponse:
    """
    Devuelve la matriz del mapa.
    Con `seed` genera un mapa variante; sin ella usa el MAPA_BASE.
    """
    if seed is None:
        grid = MAPA_BASE   # numpy array del config
    else:
        try:
            mapa_info = generar(seed)
            grid = mapa_info.grid
        except Exception:
            grid = MAPA_BASE
    return JSONResponse(_serializar_mapa(grid))


@app.get("/api/brains")
async def api_brains() -> JSONResponse:
    """
    Lista los cerebros disponibles en backend/models/.
    Solo expone metadatos de juego (nombre, descripción, nivel).
    Nunca expone métricas ni hiperparámetros técnicos.
    """
    brains: list[dict] = []
    if _MODELS_DIR.exists():
        for brain_dir in sorted(_MODELS_DIR.iterdir()):
            meta_path = brain_dir / "brain.json"
            if not meta_path.exists():
                continue
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
            except Exception:
                continue
            brains.append({
                "id":          brain_dir.name,
                "name":        meta.get("nombre_visible", brain_dir.name),
                "algorithm":   meta.get("algorithm", "?"),
                "description": meta.get("descripcion_leyenda", ""),
                "level":       meta.get("checkpoint", "experto"),
                "episode":     meta.get("episodio", 0),
            })
    return JSONResponse({"brains": brains})


def _inspeccionar_replay(ruta: Path, fuente: str) -> dict | None:
    """Lee metadatos básicos de un archivo JSONL de replay si tiene frames 3D."""
    try:
        lineas = [ln.strip() for ln in ruta.read_text(encoding="utf-8").splitlines() if ln.strip()]
        if not lineas:
            return None
        primero = json.loads(lineas[0])
        if "miners" not in primero or "tio" not in primero:
            return None
        ultimo = json.loads(lineas[-1])
        rel = ruta.relative_to(_BITACORA_DIR).as_posix()
        return {
            "id":         rel,
            "path":       rel,
            "label":      f"[{fuente}] {ruta.stem} ({len(lineas)} turnos)",
            "source":     fuente,
            "num_miners": len(primero.get("miners", [])) or 3,
            "turns":      ultimo.get("turn", len(lineas)),
            "result":     ultimo.get("result") or "",
        }
    except Exception:
        return None


@app.get("/api/replays")
async def api_replays() -> JSONResponse:
    """
    Lista los replays 3D disponibles en bitacora/replays/ y
    bitacora/runs/*/sample_episodes/.
    """
    replays: list[dict] = []
    replays_dir = _BITACORA_DIR / "replays"
    if replays_dir.exists():
        for archivo in sorted(replays_dir.glob("*.jsonl"), reverse=True):
            info = _inspeccionar_replay(archivo, "Partida")
            if info:
                replays.append(info)

    runs_dir = _BITACORA_DIR / "runs"
    if runs_dir.exists():
        for run_dir in sorted(runs_dir.iterdir(), reverse=True):
            sample_dir = run_dir / "sample_episodes"
            if not sample_dir.exists():
                continue
            for archivo in sorted(sample_dir.glob("*.jsonl")):
                info = _inspeccionar_replay(archivo, run_dir.name)
                if info:
                    replays.append(info)

    return JSONResponse({"replays": replays})


# ---------------------------------------------------------------------------
# WebSocket /ws/game
# ---------------------------------------------------------------------------

@app.websocket("/ws/game")
async def ws_game(ws: WebSocket) -> None:
    """
    Protocolo WebSocket según docs/02 §8.

    Cliente → servidor:
        {"cmd":"start", "mode":"observer|human|tio|duel",
         "brains":{"cuadrilla_a":"<brain_id>"}, "num_miners":3,
         "seed":42, "difficulty":"normal", "tick_ms":450,
         "human_slot":0, "debug":false, "speed":1.0}
        {"cmd":"input", "action":{"type":"move","dir":"W"}}
        {"cmd":"pause"}  {"cmd":"resume"}
        {"cmd":"set_speed","speed":2}
        {"cmd":"quit"}

    Servidor → cliente: frame JSON (un frame por tick) según contrato.
    """
    await ws.accept()
    log.info("WS conectado: %s", ws.client)

    sesion: GameSession | None = None
    tarea_sesion: asyncio.Task | None = None
    recv_task: asyncio.Task | None = None
    q_task: asyncio.Task | None = None

    try:
        while True:
            if recv_task is None:
                recv_task = asyncio.create_task(ws.receive_text())
            if sesion is not None and q_task is None:
                q_task = asyncio.create_task(sesion.frame_queue.get())

            esperar = {recv_task}
            if q_task is not None:
                esperar.add(q_task)

            done_tasks, _ = await asyncio.wait(
                esperar,
                timeout=0.1 if sesion is not None else None,
                return_when=asyncio.FIRST_COMPLETED,
            )

            # 1) Enviar frames disponibles inmediatamente (0 ms de espera artificial)
            if q_task is not None and q_task in done_tasks:
                frame = q_task.result()
                q_task = None
                await ws.send_text(json.dumps(frame))
                while sesion and not sesion.frame_queue.empty():
                    await ws.send_text(json.dumps(sesion.frame_queue.get_nowait()))

            # 2) Procesar mensaje entrante del cliente si llegó
            raw = None
            if recv_task in done_tasks:
                try:
                    raw = recv_task.result()
                except WebSocketDisconnect:
                    recv_task = None
                    break
                recv_task = None

            if raw:
                try:
                    msg = json.loads(raw)
                except json.JSONDecodeError:
                    continue

                cmd = msg.get("cmd", "")

                if cmd == "start":
                    if q_task is not None and not q_task.done():
                        q_task.cancel()
                        try:
                            await q_task
                        except asyncio.CancelledError:
                            pass
                    q_task = None

                    # Cancelar sesión previa si existía
                    if tarea_sesion and not tarea_sesion.done():
                        if sesion:
                            sesion.detener()
                        tarea_sesion.cancel()
                        try:
                            await tarea_sesion
                        except asyncio.CancelledError:
                            pass

                    cfg = ConfigSesion(
                        mode          = msg.get("mode", "observer"),
                        brains        = msg.get("brains", {}),
                        num_miners    = int(msg.get("num_miners", 3)),
                        seed          = int(msg.get("seed", 42)),
                        difficulty    = msg.get("difficulty", "normal"),
                        tick_ms       = max(300, min(700, int(msg.get("tick_ms", TICK_MS_DEFAULT)))),
                        human_slot    = int(msg.get("human_slot", 0)),
                        debug         = bool(msg.get("debug", False)),
                        speed         = float(msg.get("speed", 1.0)),
                        epsilon       = float(msg.get("epsilon", 0.05)),
                        replay_path   = msg.get("replay_path"),
                        record_replay = bool(msg.get("record_replay", True)),
                    )
                    sesion = GameSession(cfg, _MODELS_DIR)
                    tarea_sesion = asyncio.create_task(sesion.iniciar())
                    log.info("Sesión iniciada: mode=%s seed=%d", cfg.mode, cfg.seed)

                elif cmd == "input" and sesion:
                    action = msg.get("action", {})
                    sesion.on_input(action)

                elif cmd == "pause" and sesion:
                    sesion.set_pausa(True)

                elif cmd == "resume" and sesion:
                    sesion.set_pausa(False)

                elif cmd == "set_speed" and sesion:
                    sesion.set_velocidad(float(msg.get("speed", 1.0)))

                elif cmd == "quit":
                    if sesion:
                        sesion.detener()
                    break

            # Si la sesión terminó y no quedan frames pendientes, cerrar
            if sesion and sesion._terminado and sesion.frame_queue.empty():
                break

    except WebSocketDisconnect:
        log.info("WS desconectado: %s", ws.client)
    except Exception as exc:
        log.error("Error en WS: %s", exc, exc_info=True)
    finally:
        for t in (recv_task, q_task):
            if t is not None and not t.done():
                t.cancel()
                try:
                    await t
                except (asyncio.CancelledError, WebSocketDisconnect):
                    pass
        if sesion:
            sesion.detener()
        if tarea_sesion and not tarea_sesion.done():
            tarea_sesion.cancel()
            try:
                await tarea_sesion
            except asyncio.CancelledError:
                pass
        log.info("WS cerrado: %s", ws.client)


# ---------------------------------------------------------------------------
# Archivos estáticos — DEBE ir al final (captura todo lo que no matchea)
# ---------------------------------------------------------------------------
if _FRONTEND.exists():
    app.mount("/", StaticFiles(directory=str(_FRONTEND), html=True), name="frontend")
