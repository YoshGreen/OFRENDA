"""
backend/tio_fsm.py — FSM probabilística de El Tío.

Estados: PATRULLANDO → ALERTADO → PERSIGUIENDO → PATRULLANDO
Determinista dada la semilla; agresividad escalable para entrenamiento.

API pública:
    TioFSM.reset(grid, pos_inicial)
    TioFSM.step(mineros_visibles, grid, ofrenda_activa) -> (nueva_pos, nuevo_modo, eventos)
"""
from __future__ import annotations

import random
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

import numpy as np

from backend.config import (
    Celda,
    Dificultad,
    DIFICULTADES,
    DIFICULTAD_DEFAULT,
    EstadoTio,
    FILAS,
    COLS,
    TIO_AGRESIVIDAD_MAX,
    TIO_AGRESIVIDAD_MIN,
    TIO_ALERTA_TURNOS,
    TIO_FILA_ZONA_MEDIA,
    TIO_LINTERNA_APAGADA_DETECCION,
    TIO_PERSECUCION_PERDIDA,
    TIO_POSICION_INICIAL,
    TIO_QUIETO_PROB,
    TIO_PASO_COOLDOWN_PATRULLA,
    TIO_PASO_PAUSA_PERSECUCION,
    TIO_VER_DISTANCIA,
    TIO_VER_DISTANCIA_OFRENDA,
    TIO_VELOCIDAD,
    CARGA_TABLA,
)
from backend.mapa import bfs_distancia, paso_siguiente, ruta_bfs

_TRANSITABLE = {
    int(Celda.PASILLO),
    int(Celda.BOCAMINA),
    int(Celda.PLATA),
    int(Celda.ORO),
    int(Celda.ALTAR),
    int(Celda.CARBURO),
}
_DIRS4 = ((-1, 0), (1, 0), (0, -1), (0, 1))


@dataclass
class InfoTio:
    """Snapshot serializable del estado del Tío."""
    fila: int
    col: int
    modo: int           # EstadoTio
    charge_cd: int      # cooldown de embestida
    is_human: bool = False


class TioFSM:
    """
    FSM probabilística de El Tío.

    Args:
        dificultad: nombre de la dificultad (clave de DIFICULTADES).
        seed: semilla de aleatoriedad (None = no determinista).
        agresividad: factor multiplicativo de radios/probs (0.7–1.3 en entrenamiento).
    """

    def __init__(
        self,
        dificultad: str = DIFICULTAD_DEFAULT,
        seed: int | None = None,
        agresividad: float = 1.0,
    ) -> None:
        self._dif: Dificultad = DIFICULTADES[dificultad]
        self._rng: random.Random = random.Random(seed)
        self._agresividad: float = max(TIO_AGRESIVIDAD_MIN, min(TIO_AGRESIVIDAD_MAX, agresividad))

        # Estado interno
        self.fila: int = TIO_POSICION_INICIAL[0]
        self.col: int = TIO_POSICION_INICIAL[1]
        self.modo: EstadoTio = EstadoTio.PATRULLANDO
        self.charge_cd: int = 0                     # cooldown de embestida
        self._alerta_pos: tuple[int, int] | None = None
        self._alerta_turnos: int = 0
        self._perdida_turnos: int = 0               # turnos sin ver al perseguido
        self._waypoint: tuple[int, int] | None = None
        self._paso_cd: int = 0                      # turnos de pausa entre pasos
        self._pasos_seguidos: int = 0
        self._grid: np.ndarray | None = None
        self._turno_fsm: int = 0

    # ------------------------------------------------------------------
    # API principal
    # ------------------------------------------------------------------

    def reset(
        self,
        grid: np.ndarray,
        pos_inicial: tuple[int, int] | None = None,
    ) -> None:
        """Reinicia el Tío para un nuevo episodio."""
        self._grid = grid
        pos = pos_inicial if pos_inicial is not None else TIO_POSICION_INICIAL
        self.fila, self.col = pos
        self.modo = EstadoTio.PATRULLANDO
        self.charge_cd = 0
        self._alerta_pos = None
        self._alerta_turnos = 0
        self._perdida_turnos = 0
        self._waypoint = None
        self._paso_cd = 0
        self._pasos_seguidos = 0

    def step(
        self,
        mineros: list[dict],      # lista de {fila, col, nivel_carga, linterna_on, vivo, escapado}
        ofrenda_activa: bool,
        supay_ofendido: bool = False,
    ) -> tuple[int, int, EstadoTio, list[str]]:
        """
        Ejecuta un turno del Tío / Supay.

        Args:
            mineros: información de cada minero vivo y no escapado.
            ofrenda_activa: True si hay ofrenda vigente.
            supay_ofendido: True si pasaron muchos turnos sin ofrenda.
        """
        assert self._grid is not None, "Llama reset() antes de step()"
        grid = self._grid
        eventos: list[str] = []
        self._turno_fsm += 1

        # Decrementar cooldown de embestida
        if self.charge_cd > 0:
            self.charge_cd -= 1

        # Filtrar mineros activos
        mineros_activos = [
            m for m in mineros
            if m.get("vivo", True) and not m.get("escapado", False)
        ]

        # --- Detección ---
        objetivo = self._detectar(mineros_activos, ofrenda_activa, supay_ofendido)

        # --- Transiciones de estado ---
        if self.modo == EstadoTio.PATRULLANDO:
            if objetivo is not None:
                self.modo = EstadoTio.ALERTADO
                self._alerta_pos = (objetivo["fila"], objetivo["col"])
                self._alerta_turnos = 0

        elif self.modo == EstadoTio.ALERTADO:
            if objetivo is not None:
                # Puede upgradear a persecución directa
                self.modo = EstadoTio.PERSIGUIENDO
                self._perdida_turnos = 0
            else:
                self._alerta_turnos += 1
                if self._alerta_turnos >= TIO_ALERTA_TURNOS:
                    self.modo = EstadoTio.PATRULLANDO
                    self._alerta_pos = None

        elif self.modo == EstadoTio.PERSIGUIENDO:
            if objetivo is not None:
                self._perdida_turnos = 0
            else:
                self._perdida_turnos += 1
                if self._perdida_turnos >= TIO_PERSECUCION_PERDIDA:
                    self.modo = EstadoTio.PATRULLANDO
                    self._perdida_turnos = 0

        # --- Movimiento según estado (con cadencia reducida para dar margen al jugador) ---
        if self._paso_cd > 0:
            self._paso_cd -= 1
            return self.fila, self.col, self.modo, eventos

        if self.modo == EstadoTio.PATRULLANDO:
            prev = (self.fila, self.col)
            self._mover_patrulla(grid, mineros_activos, supay_ofendido)
            if (self.fila, self.col) != prev:
                if supay_ofendido:
                    self._pasos_seguidos += 1
                    if self._pasos_seguidos >= TIO_PASO_PAUSA_PERSECUCION:
                        self._paso_cd = 1
                        self._pasos_seguidos = 0
                else:
                    self._paso_cd = TIO_PASO_COOLDOWN_PATRULLA

        elif self.modo == EstadoTio.ALERTADO:
            if self._alerta_pos:
                prev = (self.fila, self.col)
                self._mover_hacia(grid, self._alerta_pos)
                if (self.fila, self.col) != prev:
                    self._pasos_seguidos += 1
                    if self._pasos_seguidos >= TIO_PASO_PAUSA_PERSECUCION:
                        self._paso_cd = 1
                        self._pasos_seguidos = 0

        elif self.modo == EstadoTio.PERSIGUIENDO:
            if objetivo is not None:
                destino = (objetivo["fila"], objetivo["col"])
                dist_a_obj = self._distancia_bfs(grid, (self.fila, self.col), destino)

                # Embestida: dist ≤ 2, cooldown = 0, sin ofrenda
                puede_embestir = (
                    dist_a_obj is not None
                    and dist_a_obj <= 2
                    and self.charge_cd == 0
                    and not ofrenda_activa
                )
                if puede_embestir:
                    self._embestir(grid, destino)
                    self.charge_cd = self._dif.embestida_cooldown
                    self._paso_cd = 1
                    self._pasos_seguidos = 0
                    eventos.append("embestida")
                else:
                    prev = (self.fila, self.col)
                    self._mover_hacia(grid, destino)
                    if (self.fila, self.col) != prev:
                        self._pasos_seguidos += 1
                        if self._pasos_seguidos >= TIO_PASO_PAUSA_PERSECUCION:
                            self._paso_cd = 1
                            self._pasos_seguidos = 0

                # Rugido ocasional al perseguir
                if self._rng.random() < 0.15:
                    eventos.append("rugido")

        return self.fila, self.col, self.modo, eventos

    # ------------------------------------------------------------------
    # Detección
    # ------------------------------------------------------------------

    def _detectar(
        self,
        mineros: list[dict],
        ofrenda_activa: bool,
        supay_ofendido: bool = False,
    ) -> dict | None:
        """
        Devuelve el minero más cercano detectado (por ruido o visión),
        o None si no detecta a nadie.
        """
        if not mineros or self._grid is None:
            return None

        mejor: dict | None = None
        mejor_dist: float = float("inf")
        bonus_ofensa = 3 if (supay_ofendido and not ofrenda_activa) else 0

        for m in mineros:
            dist = self._distancia_bfs(self._grid, (self.fila, self.col), (m["fila"], m["col"]))
            if dist is None:
                continue

            nivel = m.get("nivel_carga", 0)
            linterna = m.get("linterna_on", True)
            radio_ruido_base = CARGA_TABLA[min(nivel, 3)][1] + bonus_ofensa
            radio_ruido = int(radio_ruido_base * self._agresividad)
            if ofrenda_activa:
                radio_ruido = max(1, radio_ruido // 2)

            # Detección por ruido
            detectado_ruido = dist <= radio_ruido

            # Detección por visión (linterna)
            radio_vision = (TIO_VER_DISTANCIA_OFRENDA if ofrenda_activa else TIO_VER_DISTANCIA + bonus_ofensa)
            radio_vision = int(radio_vision * self._agresividad)
            detectado_vision = linterna and dist <= radio_vision
            if not linterna and dist <= radio_vision:
                detectado_vision = self._rng.random() < TIO_LINTERNA_APAGADA_DETECCION

            if detectado_ruido or detectado_vision:
                if dist < mejor_dist:
                    mejor = m
                    mejor_dist = dist

        return mejor

    # ------------------------------------------------------------------
    # Movimiento
    # ------------------------------------------------------------------

    def _mover_hacia(self, grid: np.ndarray, destino: tuple[int, int]) -> None:
        """Avanza un paso hacia el destino por BFS."""
        siguiente = paso_siguiente(grid, (self.fila, self.col), destino)
        if siguiente:
            self.fila, self.col = siguiente

    def _embestir(self, grid: np.ndarray, destino: tuple[int, int]) -> None:
        """Avanza hasta 2 casillas hacia el destino."""
        for _ in range(2):
            siguiente = paso_siguiente(grid, (self.fila, self.col), destino)
            if siguiente is None:
                break
            self.fila, self.col = siguiente

    def _mover_patrulla(
        self,
        grid: np.ndarray,
        mineros_activos: list[dict] | None = None,
        supay_ofendido: bool = False,
    ) -> None:
        """
        Patrulla toda la mina. Si el Supay está ofendido por falta de ofrenda,
        no se detiene y acecha directamente hacia las zonas con mineros.
        """
        if not supay_ofendido and self._rng.random() < TIO_QUIETO_PROB:
            return

        # Si está ofendido o llegó al waypoint, elegir nuevo (cazando por todo el mapa)
        if supay_ofendido and mineros_activos and self._rng.random() < 0.70:
            objetivo_m = self._rng.choice(mineros_activos)
            self._waypoint = (objetivo_m["fila"], objetivo_m["col"])
        elif self._waypoint is None or (self.fila, self.col) == self._waypoint:
            self._waypoint = self._elegir_waypoint(grid, mineros_activos, supay_ofendido)

        if self._waypoint:
            siguiente = paso_siguiente(grid, (self.fila, self.col), self._waypoint)
            if siguiente:
                self.fila, self.col = siguiente
            else:
                self._waypoint = None

    def _elegir_waypoint(
        self,
        grid: np.ndarray,
        mineros_activos: list[dict] | None = None,
        supay_ofendido: bool = False,
    ) -> tuple[int, int] | None:
        """
        Elige un waypoint de patrulla recorriendo toda la mina (incluyendo altares
        y rutas de mineros, sin quedar encerrado solo en el fondo).
        """
        if mineros_activos and self._rng.random() < (0.75 if supay_ofendido else 0.35):
            objetivo_m = self._rng.choice(mineros_activos)
            return (objetivo_m["fila"], objetivo_m["col"])

        todos: list[tuple[int, int]] = []
        candidatos_profunda: list[tuple[int, int]] = []
        for r in range(FILAS):
            for c in range(COLS):
                if int(grid[r, c]) in _TRANSITABLE and (r, c) != (self.fila, self.col):
                    todos.append((r, c))
                    if r >= TIO_FILA_ZONA_MEDIA:
                        candidatos_profunda.append((r, c))

        if not todos:
            return None

        # 50% cualquier pasillo/altar/veta de todo el mapa, 50% zona media/profunda
        zona = todos if self._rng.random() < 0.5 else (candidatos_profunda or todos)
        return self._rng.choice(zona)

    # ------------------------------------------------------------------
    # Utilidades
    # ------------------------------------------------------------------

    @staticmethod
    def _distancia_bfs(
        grid: np.ndarray,
        origen: tuple[int, int],
        destino: tuple[int, int],
    ) -> int | None:
        """Distancia BFS entre dos celdas; None si sin ruta."""
        dist = bfs_distancia(grid, origen)
        d = dist[destino[0], destino[1]]
        return int(d) if d >= 0 else None

    def snapshot(self) -> InfoTio:
        return InfoTio(
            fila=self.fila,
            col=self.col,
            modo=int(self.modo),
            charge_cd=self.charge_cd,
        )
