"""
backend/game_session.py — Sesión de juego en tiempo real.

Gestiona el bucle de ticks del servidor, el buffer de entrada del humano,
los modos (observer, human, tio, duel) y emite frames WebSocket.

El servidor es AUTORITATIVO: el tick corre aquí; el frontend solo renderiza.
"""
from __future__ import annotations

import asyncio
import json
import random
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

from datetime import datetime
from backend.config import TICK_MS_DEFAULT, MAX_STEPS
from backend.mina_env import (
    MinaEnv,
    Accion,
    EstadoMinero,
    PASO_NORTE,
    PASO_SUR,
    PASO_ESTE,
    PASO_OESTE,
)
from backend.rl_agents import TabularRLAgent

_BITACORA_DIR = Path(__file__).resolve().parent.parent / "bitacora"
_REPLAYS_DIR  = _BITACORA_DIR / "replays"

# ---------------------------------------------------------------------------
# Tipos
# ---------------------------------------------------------------------------

ModoJuego = str  # "observer" | "human" | "tio" | "duel" | "replay"


@dataclass
class EntradaHumano:
    """Buffer de una posición para la entrada del jugador (minero o Tío)."""
    accion: int | None = None   # índice de acción para el minero humano
    cmd_tio: dict | None = None  # comando directo para el Tío humano


@dataclass
class ConfigSesion:
    """Parámetros de inicio de sesión recibidos del cliente."""
    mode: ModoJuego = "observer"
    brains: dict[str, str] = field(default_factory=dict)
    num_miners: int = 3
    seed: int = 42
    difficulty: str = "normal"
    tick_ms: int = TICK_MS_DEFAULT
    human_slot: int = 0         # id del minero controlado por humano (modo B)
    debug: bool = False         # enviar state_idx (solo para registros de replay)
    speed: float = 1.0          # multiplicador de velocidad (modo observer/replay)
    epsilon: float = 0.05       # exploración ε para agentes IA en partida
    replay_path: str | None = None  # ruta relativa dentro de bitacora/ para modo replay
    record_replay: bool = True      # guardar partida completada en bitacora/replays/


# ---------------------------------------------------------------------------
# Cargador de cerebros
# ---------------------------------------------------------------------------

_CACHE_Q: dict[tuple[str, str], tuple[str, str, np.ndarray]] = {}


def _cargar_cerebro(brain_id: str, models_dir: Path) -> TabularRLAgent | None:
    """Carga cerebro desde models_dir/<brain_id>/ (con caché en memoria)."""
    clave = (str(models_dir.resolve()), brain_id)
    cached = _CACHE_Q.get(clave)
    if cached is not None:
        algorithm, nombre_vis, q_arr = cached
        agent = TabularRLAgent(algorithm=algorithm, name=nombre_vis)
        agent.Q = q_arr
        return agent

    brain_dir = models_dir / brain_id
    if not brain_dir.exists():
        return None
    meta_path = brain_dir / "brain.json"
    q_path    = brain_dir / "q_table.npy"
    if not meta_path.exists() or not q_path.exists():
        return None
    meta       = json.loads(meta_path.read_text(encoding="utf-8"))
    algorithm  = meta.get("algorithm", "q_learning")
    nombre_vis = meta.get("nombre_visible", brain_id)
    q_arr      = np.load(str(q_path))
    _CACHE_Q[clave] = (algorithm, nombre_vis, q_arr)
    agent   = TabularRLAgent(algorithm=algorithm, name=nombre_vis)
    agent.Q = q_arr
    return agent


def _cerebro_novato(algorithm: str = "q_learning") -> TabularRLAgent:
    """Cerebro con tabla Q inicializada en cero (Novato)."""
    return TabularRLAgent(algorithm=algorithm, name="Novato")


# ---------------------------------------------------------------------------
# Traducción de comandos cliente → acciones del entorno
# ---------------------------------------------------------------------------

_PASO_POR_LETRA = {
    "N": PASO_NORTE,
    "S": PASO_SUR,
    "E": PASO_ESTE,
    "O": PASO_OESTE,
}


def _parsear_input_humano(msg: dict) -> tuple[int | None, dict | None]:
    """
    Convierte mensaje WS `{type, dir?}` en (accion_idx, cmd_tio).
    Uno de los dos siempre es None.
    """
    tipo = msg.get("type", "")
    # Paso cardinal directo (WASD relativo a la cámara)
    if tipo == "step_dir":
        dir_key = str(msg.get("dir", "N")).upper()
        return _PASO_POR_LETRA.get(dir_key, PASO_NORTE), {"tipo": "MOVE", "dir": dir_key}
    # Movimiento de minero (macro-acción de rumbo)
    if tipo == "move":
        dir_key = msg.get("dir", "W")
        if dir_key == "W":
            return int(Accion.RUMBO_ORO), None
        elif dir_key == "S":
            return int(Accion.RUMBO_BOCAMINA), None
        elif dir_key in ("A", "D"):
            return None, None
        return int(Accion.RUMBO_ORO), None
    elif tipo == "offer":
        return int(Accion.OFRENDAR), None
    elif tipo == "light":
        return int(Accion.APAGAR_LINTERNA), None
    elif tipo == "drop":
        return int(Accion.SOLTAR_CARGA), None
    elif tipo == "wait":
        return None, None
    # Comandos para el Supay humano (modo C)
    elif tipo in ("charge", "roar", "darkness"):
        return None, {"tipo": tipo.upper(), "dir": msg.get("dir", "N")}
    return None, None


# ---------------------------------------------------------------------------
# Serialización del frame según contrato docs/02 §8
# ---------------------------------------------------------------------------

def _nombre_modo_tio(modo_int: int) -> str:
    """Convierte el entero del modo FSM del Tío a string legible."""
    _MODOS = {0: "PATRULLANDO", 1: "ALERTADO", 2: "PERSIGUIENDO"}
    return _MODOS.get(modo_int, str(modo_int))


def _serializar_frame(
    env: MinaEnv,
    turno: int,
    done: bool,
    result: str | None,
    eventos: list[str],
    agentes: dict[str, str],   # nombre_cerebro -> brain_id
    human_slot: int,
    debug: bool,
    modo: str = "observer",
) -> dict:
    """Convierte el estado del env al frame JSON del contrato WebSocket."""
    snap = env.snapshot()

    # En modo duel: mineros 0-1 → cuadrilla_a, mineros 2-3 → cuadrilla_b
    es_duel = (modo == "duel")
    brain_a = agentes.get("cuadrilla_a", "")
    brain_b = agentes.get("cuadrilla_b", "")

    # Mineros
    miners_out: list[dict] = []
    for m_snap in snap["mineros"]:
        mid = m_snap["id"]
        minero = env.mineros.get(mid)

        # Determinar cuadrilla y cerebro del minero
        if es_duel:
            cuadrilla = "b" if mid >= 2 else "a"
            brain_str = brain_b if mid >= 2 else brain_a
        else:
            cuadrilla = "a"
            brain_str = "humano" if mid == human_slot else (list(agentes.values())[0] if agentes else "")

        entry: dict[str, Any] = {
            "id":           mid,
            "brain":        brain_str,
            "cuadrilla":    cuadrilla,
            "row":          m_snap["fila"],
            "col":          m_snap["col"],
            "facing":       0,          # yaw: el frontend mantiene el suyo
            "alive":        m_snap["vivo"],
            "escaped":      m_snap["escapado"],
            "silver":       m_snap["plata"],
            "gold":         m_snap["oro"],
            "load_level":   m_snap["nivel_carga"],
            "move_cooldown": m_snap["move_cooldown"],
            "battery":      round(m_snap["bateria"], 1),
            "light_on":     m_snap["linterna_on"],
            "is_human":     (mid == human_slot),
            "score_bs":     _calcular_bs(m_snap),
            "visual_ticks": m_snap["visual_ticks"],
            "last_event":   "",
        }
        if debug and minero is not None:
            entry["state_idx"] = env.encode_state(minero)
        miners_out.append(entry)

    # Tío
    tio_snap = snap["tio"]
    tio_out: dict[str, Any] = {
        "row":              tio_snap["fila"],
        "col":              tio_snap["col"],
        "facing":           0,
        "mode":             _nombre_modo_tio(tio_snap["modo"]),
        "detection_radius": 4,
        "charge_cd":        tio_snap["charge_cd"],
        "is_human":         False,
    }

    # Vetas restantes y botín soltado
    # snapshot() devuelve vetas_disponibles como lista de dicts {fila, col, tipo}
    # tipo 3=PLATA, 4=ORO (valores de Celda enum)
    vetas_disp = snap.get("vetas_disponibles", [])
    remaining_silver = [[v["fila"], v["col"]] for v in vetas_disp if v.get("tipo") == 3]
    remaining_gold   = [[v["fila"], v["col"]] for v in vetas_disp if v.get("tipo") == 4]
    dropped_loot     = snap.get("botín_soltado", [])

    return {
        "turn":               turno,
        "done":               done,
        "result":             result,
        "offering_turns":     snap["ofrenda_turnos"],
        "supay_ofendido":     snap.get("supay_ofendido", False),
        "turnos_sin_ofrenda": snap.get("turnos_sin_ofrenda", 0),
        "salida":             snap.get("salida", [22, 22]),
        "miners":             miners_out,
        "tio":                tio_out,
        "remaining_silver":   remaining_silver,
        "remaining_gold":     remaining_gold,
        "dropped_loot":       dropped_loot,
        "events":             eventos,
    }


def _calcular_bs(m_snap: dict) -> float:
    """Puntuación en Bs según docs/01: 30·plata + 70·oro (si escapó)."""
    if not m_snap.get("escapado", False):
        return 0.0
    return float(30 * m_snap.get("plata", 0) + 70 * m_snap.get("oro", 0))


# ---------------------------------------------------------------------------
# Sesión de juego
# ---------------------------------------------------------------------------

class GameSession:
    """
    Bucle de juego en tiempo real, diseñado para correr como tarea asyncio.

    Uso típico:
        cfg = ConfigSesion(mode="observer", ...)
        sesion = GameSession(cfg, models_dir=Path("backend/models"))
        asyncio.create_task(sesion.iniciar())
        sesion.on_input({"type": "move", "dir": "W"})
        frame = await sesion.frame_queue.get()
    """

    def __init__(self, cfg: ConfigSesion, models_dir: Path) -> None:
        self.cfg         = cfg
        self.models_dir  = models_dir
        self._pausado    = False
        self._terminado  = False
        self._velocidad  = max(0.5, min(8.0, cfg.speed))
        self._buffer     = EntradaHumano()
        self._rng        = random.Random(cfg.seed)

        # Cola de frames para el WebSocket (el servidor suscribe aquí)
        self.frame_queue: asyncio.Queue[dict] = asyncio.Queue(maxsize=16)

        # Env e info de agentes (inicializados en iniciar())
        self._env: MinaEnv | None = None
        self._agentes: dict[str, TabularRLAgent | None] = {}
        # Mapeo nombre → brain_id para el frame
        self._brain_ids: dict[str, str] = {}
        # Historial de última acción y posiciones recientes por minero (evita bucles/ping-pong)
        self._ultima_accion_ia: dict[int, int] = {}
        self._historial_pos: dict[int, list[tuple[int, int]]] = {}
        self._bloqueadas_bucle: dict[int, set[int]] = {}
        self._celdas_bucle: dict[int, set[tuple[int, int]]] = {}
        self._linterna_cd_ia: dict[int, int] = {}

    # ------------------------------------------------------------------
    # API pública para el servidor WebSocket
    # ------------------------------------------------------------------

    def on_input(self, msg: dict) -> None:
        """Almacena el input del cliente en el buffer (una posición)."""
        tipo = msg.get("type", "")
        if self.cfg.mode == "tio" and tipo in ("step_dir", "move", "charge", "roar", "darkness"):
            tipo_cmd = "MOVE" if tipo == "step_dir" else tipo.upper()
            self._buffer.cmd_tio = {"tipo": tipo_cmd, "dir": msg.get("dir", "N")}
        else:
            accion, _ = _parsear_input_humano(msg)
            if accion is not None:
                self._buffer.accion = accion  # sobrescribe si no se consumió

    def set_pausa(self, pausado: bool) -> None:
        self._pausado = pausado

    def set_velocidad(self, speed: float) -> None:
        self._velocidad = max(0.5, min(8.0, speed))

    def detener(self) -> None:
        self._terminado = True

    # ------------------------------------------------------------------
    # Inicialización interna
    # ------------------------------------------------------------------

    def _crear_env(self) -> MinaEnv:
        # Duelo siempre requiere exactamente 4 mineros (2 por cuadrilla)
        num = 4 if self.cfg.mode == "duel" else self.cfg.num_miners
        return MinaEnv(
            dificultad=self.cfg.difficulty,
            seed=self.cfg.seed,
            num_mineros=num,
            max_steps=MAX_STEPS,
            salida=(22, 22),            # salida en el extremo opuesto a la entrada (1,1)
            ofrenda_obligatoria=True,   # si no ofrendan en 25 turnos, el Supay se ofende
            distribuir_spawn=True,      # evitar que nazcan apilados
        )

    def _cargar_agentes(self) -> None:
        """Carga cerebros en self._agentes y registra brain_ids."""
        if not self.cfg.brains:
            self.cfg.brains = {"cuadrilla_a": ""}
        # En modo duel garantizamos que existan ambas cuadrillas
        if self.cfg.mode == "duel" and "cuadrilla_b" not in self.cfg.brains:
            self.cfg.brains["cuadrilla_b"] = ""
        for nombre, brain_id in self.cfg.brains.items():
            if not brain_id:
                self._agentes[nombre] = _cerebro_novato()
                self._brain_ids[nombre] = "novato"
            else:
                agente = _cargar_cerebro(brain_id, self.models_dir)
                self._agentes[nombre] = agente if agente else _cerebro_novato()
                self._brain_ids[nombre] = brain_id if agente else "novato"

    # ------------------------------------------------------------------
    # Decisión de acciones por tick
    # ------------------------------------------------------------------

    def _decidir_acciones(self, env: MinaEnv) -> dict[int, int]:
        """Construye {minero_id → accion_idx} combinando IA + humano.

        Modo duelo: mineros 0-1 → cuadrilla_a, mineros 2-3 → cuadrilla_b.
        Cada cuadrilla usa su propio TabularRLAgent (parameter sharing propio).
        """
        acciones: dict[int, int] = {}
        # Cerebros disponibles (modo normal usa solo cuadrilla_a)
        cerebro_a = self._agentes.get("cuadrilla_a")
        cerebro_b = self._agentes.get("cuadrilla_b")
        es_duel   = (self.cfg.mode == "duel")

        for mid, minero in env.mineros.items():
            if not minero.activo() or minero.move_cooldown > 0:
                acciones[mid] = int(Accion.RUMBO_BOCAMINA)
                continue

            if self.cfg.mode == "human" and mid == self.cfg.human_slot:
                if self._buffer.accion is not None:
                    acciones[mid] = self._buffer.accion
                    self._buffer.accion = None
                else:
                    # Sin input → esperar quieto en la celda actual
                    acciones[mid] = None
            else:
                # Elegir cerebro según cuadrilla en modo duel
                if es_duel:
                    cerebro = cerebro_b if mid >= 2 else cerebro_a
                else:
                    cerebro = cerebro_a

                # Diversidad leve entre mineros para evitar que caminen en fila idéntica
                eps_base = max(0.0, min(1.0, self.cfg.epsilon))
                eps = min(0.45, eps_base + 0.04 * mid) if eps_base > 0 else 0.0
                if cerebro is not None:
                    acciones[mid] = self._seleccionar_con_mascara(env, minero, cerebro, eps)
                else:
                    acciones[mid] = int(Accion.RUMBO_BOCAMINA)

        return acciones

    def _seleccionar_con_mascara(
        self,
        env: MinaEnv,
        minero: Any,
        cerebro: TabularRLAgent,
        epsilon: float,
    ) -> int:
        """Elige acción usando la Tabla Q del cerebro, enmascarando acciones imposibles o bucles."""
        import numpy as np
        from backend.config import CAPACIDAD_MAX, Celda
        obs = env._observar_minero(minero)
        q_row = cerebro.Q[obs["estado_idx"]].copy()

        # Registrar posición para detectar oscilación A -> B -> A o atasco A == A == A
        hist = self._historial_pos.setdefault(minero.id, [])
        pos_actual = (minero.fila, minero.col)
        hist.append(pos_actual)
        if len(hist) > 4:
            hist.pop(0)

        celdas_bucle = self._celdas_bucle.get(minero.id)
        if celdas_bucle and pos_actual not in celdas_bucle:
            self._bloqueadas_bucle.pop(minero.id, None)
            self._celdas_bucle.pop(minero.id, None)

        en_ping_pong = (
            len(hist) == 4
            and hist[-1] == hist[-3]
            and hist[-2] == hist[-4]
            and hist[-1] != hist[-2]
        )
        atascado = len(hist) >= 3 and hist[-1] == hist[-2] == hist[-3]

        # Enmascarar acciones imposibles o sin sentido en el estado actual
        vetas = env.vetas_disponibles if hasattr(env, "vetas_disponibles") else getattr(env, "_vetas_disponibles", {})
        sin_espacio = minero.peso >= CAPACIDAD_MAX
        if sin_espacio or not any(t == int(Celda.PLATA) for t in vetas.values()):
            q_row[int(Accion.RUMBO_PLATA)] = -1e9
        if sin_espacio or not any(t == int(Celda.ORO) for t in vetas.values()):
            q_row[int(Accion.RUMBO_ORO)] = -1e9
        if obs["altar_cerca"] == 0 or obs["ofrenda_activa"] == 1:
            q_row[int(Accion.OFRENDAR)] = -1e9
        if minero.peso == 0 or obs["dist_tio"] < 3:
            q_row[int(Accion.SOLTAR_CARGA)] = -1e9
        if self._linterna_cd_ia.get(minero.id, 0) > 0:
            self._linterna_cd_ia[minero.id] -= 1
            q_row[int(Accion.APAGAR_LINTERNA)] = -1e9
        elif self._ultima_accion_ia.get(minero.id) == int(Accion.APAGAR_LINTERNA):
            q_row[int(Accion.APAGAR_LINTERNA)] = -1e9

        # No ir al altar si ya hay ofrenda vigente (evita perder turnos dando vueltas al altar)
        if obs["ofrenda_activa"] == 1:
            q_row[int(Accion.RUMBO_ALTAR)] = -1e9

        # Si está en bucle A->B->A o atascado, acumular acción bloqueada hasta salir de esas celdas
        # (nunca bloquear RUMBO_BOCAMINA para no impedirles escapar por la salida)
        ult = self._ultima_accion_ia.get(minero.id)
        if (en_ping_pong or atascado) and ult is not None and ult != int(Accion.RUMBO_BOCAMINA):
            bloq = self._bloqueadas_bucle.setdefault(minero.id, set())
            bloq.add(ult)
            self._celdas_bucle[minero.id] = {hist[-1], hist[-2]}
            hist.clear()
            hist.append(pos_actual)

        for a_bloq in self._bloqueadas_bucle.get(minero.id, ()):
            q_row[a_bloq] = -1e9

        validas = [i for i in range(len(q_row)) if q_row[i] > -1e8]
        if not validas:
            accion = int(Accion.RUMBO_BOCAMINA)
        elif epsilon > 0 and self._rng.random() < epsilon:
            accion = int(self._rng.choice(validas))
        else:
            max_q = float(np.max(q_row))
            mejores = [i for i in validas if float(q_row[i]) == max_q]
            accion = int(mejores[0]) if len(mejores) == 1 else int(self._rng.choice(mejores))

        if accion == int(Accion.APAGAR_LINTERNA):
            self._linterna_cd_ia[minero.id] = 6
        self._ultima_accion_ia[minero.id] = accion
        return accion

    def _consumir_cmd_tio(self) -> dict | None:
        """Consume y devuelve el comando del Supay humano (IDLE si no pulsó tecla)."""
        cmd = self._buffer.cmd_tio
        self._buffer.cmd_tio = None
        return cmd if cmd is not None else {"tipo": "IDLE"}

    # ------------------------------------------------------------------
    # Bucle principal
    # ------------------------------------------------------------------

    def _resolver_replay_path(self, rel_path: str | None) -> Path | None:
        """Resuelve la ruta de un replay asegurando que permanezca dentro de bitacora/."""
        if not rel_path:
            return None
        try:
            raiz = _BITACORA_DIR.resolve()
            objetivo = (raiz / rel_path).resolve()
            objetivo.relative_to(raiz)
            return objetivo if objetivo.is_file() else None
        except Exception:
            return None

    async def _encolar_frame(self, frame: dict) -> None:
        """Encola un frame descartando el más antiguo si la cola está llena."""
        if self.frame_queue.full():
            try:
                self.frame_queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        await self.frame_queue.put(frame)

    async def _ejecutar_replay(self) -> None:
        """Reproduce un archivo JSONL de frames guardado en bitacora/."""
        ruta = self._resolver_replay_path(self.cfg.replay_path)
        if ruta is None:
            await self._encolar_frame({
                "turn": 0, "done": True, "result": "replay_no_encontrado",
                "offering_turns": 0, "miners": [], "tio": {"row": 0, "col": 0, "mode": "PATRULLANDO", "charge_cd": 0},
                "remaining_silver": [], "remaining_gold": [], "dropped_loot": [],
                "events": ["Replay no encontrado o inválido."],
            })
            self._terminado = True
            return

        frames: list[dict] = []
        for linea in ruta.read_text(encoding="utf-8").splitlines():
            linea = linea.strip()
            if not linea:
                continue
            try:
                frames.append(json.loads(linea))
            except json.JSONDecodeError:
                continue

        if not frames:
            await self._encolar_frame({
                "turn": 0, "done": True, "result": "replay_vacio",
                "offering_turns": 0, "miners": [], "tio": {"row": 0, "col": 0, "mode": "PATRULLANDO", "charge_cd": 0},
                "remaining_silver": [], "remaining_gold": [], "dropped_loot": [],
                "events": ["El archivo de replay está vacío."],
            })
            self._terminado = True
            return

        total = len(frames)
        for idx, frame in enumerate(frames):
            while self._pausado and not self._terminado:
                await asyncio.sleep(0.05)
            if self._terminado:
                break

            t0 = time.monotonic()
            # Garantizar que el último frame marque done=True para cerrar el informe
            if idx == total - 1 and not frame.get("done", False):
                frame = dict(frame)
                frame["done"] = True
            await self._encolar_frame(frame)

            if idx < total - 1 and not frame.get("done", False):
                tick_seg = (self.cfg.tick_ms / 1000.0) / self._velocidad
                transcurrido = time.monotonic() - t0
                await asyncio.sleep(max(0.0, tick_seg - transcurrido))

        self._terminado = True

    def _guardar_replay(self, frames: list[dict]) -> None:
        """Guarda los frames de una partida completada en bitacora/replays/."""
        if not frames:
            return
        try:
            _REPLAYS_DIR.mkdir(parents=True, exist_ok=True)
            ts = datetime.now().strftime("%Y%m%dT%H%M%S")
            nombre = f"{ts}_{self.cfg.mode}_s{self.cfg.seed}.jsonl"
            ruta = _REPLAYS_DIR / nombre
            with ruta.open("w", encoding="utf-8") as f:
                for fr in frames:
                    f.write(json.dumps(fr, ensure_ascii=False) + "\n")
        except Exception:
            pass

    async def iniciar(self) -> None:
        """Bucle asíncrono de ticks hasta fin de partida o stop externo."""
        if self.cfg.mode == "replay":
            await self._ejecutar_replay()
            return

        # Modo duel: forzar 4 mineros antes de crear el env
        if self.cfg.mode == "duel":
            self.cfg.num_miners = 4

        env = self._crear_env()
        self._env = env
        self._cargar_agentes()

        env.reset(seed=self.cfg.seed)
        turno  = 0
        done   = False
        result: str | None = None
        eventos: list[str] = []
        frames_grabados: list[dict] = []

        while not self._terminado:
            # Pausa
            while self._pausado and not self._terminado:
                await asyncio.sleep(0.05)
            if self._terminado:
                break

            t0 = time.monotonic()

            if not done:
                acciones  = self._decidir_acciones(env)
                cmd_tio   = self._consumir_cmd_tio() if self.cfg.mode == "tio" else None
                _, _, done_step, info = env.step(acciones, comando_tio=cmd_tio)
                turno += 1
                done   = done_step

                # Extraer eventos del info
                eventos = []
                if isinstance(info, dict):
                    for ev in info.get("eventos", []):
                        eventos.append(str(ev))
                    if info.get("done_reason"):
                        result = info["done_reason"]

            frame = _serializar_frame(
                env, turno, done, result, eventos,
                self._brain_ids, self.cfg.human_slot, self.cfg.debug,
                modo=self.cfg.mode,
            )
            if self.cfg.record_replay:
                frames_grabados.append(frame)

            await self._encolar_frame(frame)

            if done:
                break

            # Esperar hasta el próximo tick
            tick_seg    = (self.cfg.tick_ms / 1000.0) / self._velocidad
            transcurrido = time.monotonic() - t0
            await asyncio.sleep(max(0.0, tick_seg - transcurrido))

        # Guardar replay si la partida terminó naturalmente o tuvo >= 5 turnos
        if self.cfg.record_replay and (done or len(frames_grabados) >= 5):
            self._guardar_replay(frames_grabados)

        self._terminado = True
