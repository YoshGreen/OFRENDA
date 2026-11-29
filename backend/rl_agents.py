"""
backend/rl_agents.py — Agentes tabulares Q-Learning y SARSA.

Implementa TabularRLAgent con:
- Parameter sharing: todos los mineros de un cerebro comparten la misma Tabla Q.
- Semi-MDP: actualizaciones con γ^k por enfriamiento.
- ε-voraz con decaimiento configurable al 60 % del entrenamiento.
- Registro de |δ| por actualización.

API pública:
    agent = TabularRLAgent(algorithm="q_learning", alpha=0.1, gamma=0.95, ...)
    action = agent.seleccionar_accion(estado_idx, epsilon=None)
    agent.actualizar(s, a, R_acc, s_prime, k, done, a_prime=None)
    agent.guardar(ruta_dir)
    agent.cargar(ruta_dir)
"""
from __future__ import annotations

import json
import random
from pathlib import Path
from typing import Literal

import numpy as np

from backend.config import N_ACCIONES, N_ESTADOS


AlgorithmType = Literal["q_learning", "sarsa"]


class TabularRLAgent:
    """
    Agente RL tabular (Q-Learning u off-policy SARSA).

    Args:
        algorithm:        "q_learning" (off-policy) | "sarsa" (on-policy).
        alpha:            Tasa de aprendizaje.
        gamma:            Factor de descuento.
        epsilon_start:    ε inicial (exploración pura).
        epsilon_min:      ε mínimo.
        epsilon_decay_fraction: fracción del entrenamiento al llegar a ε_min.
        n_episodios:      Total de episodios de entrenamiento (para calcular λ).
        seed:             Semilla del RNG de desempate.
        name:             Nombre visible del cerebro.
    """

    def __init__(
        self,
        algorithm: AlgorithmType = "q_learning",
        alpha: float = 0.1,
        gamma: float = 0.95,
        epsilon_start: float = 1.0,
        epsilon_min: float = 0.05,
        epsilon_decay_fraction: float = 0.6,
        n_episodios: int = 5_000,
        seed: int | None = 42,
        name: str = "agente",
    ) -> None:
        self.algorithm = algorithm
        self.alpha = alpha
        self.gamma = gamma
        self.epsilon_start = epsilon_start
        self.epsilon_min = epsilon_min
        self.epsilon_decay_fraction = epsilon_decay_fraction
        self.n_episodios = n_episodios
        self.name = name

        self._rng = random.Random(seed)
        self._np_rng = np.random.default_rng(seed)

        # Tabla Q: (n_estados × n_acciones), inicializada en 0
        self.Q: np.ndarray = np.zeros((N_ESTADOS, N_ACCIONES), dtype=np.float64)

        # Factor de decaimiento por episodio: ε_ep = ε_0 · λ^ep
        # λ = (ε_min/ε_0)^(1 / (f·N))
        f = epsilon_decay_fraction
        if epsilon_start > 0 and epsilon_min < epsilon_start:
            self._lambda: float = (epsilon_min / epsilon_start) ** (
                1.0 / (f * max(n_episodios, 1))
            )
        else:
            self._lambda = 1.0

        # Métricas acumuladas (se reinician entre episodios)
        self._abs_td_sum: float = 0.0
        self._n_updates: int = 0

    # ------------------------------------------------------------------
    # Epsilon
    # ------------------------------------------------------------------

    def epsilon_para_episodio(self, episodio: int) -> float:
        """ε_ep = max(ε_min, ε_0 · λ^ep)."""
        return max(self.epsilon_min, self.epsilon_start * (self._lambda ** episodio))

    # ------------------------------------------------------------------
    # Selección de acción
    # ------------------------------------------------------------------

    def seleccionar_accion(
        self,
        estado_idx: int,
        epsilon: float | None = None,
        acciones_validas: list[int] | None = None,
    ) -> int:
        """
        Política ε-voraz.

        Args:
            estado_idx:      Índice del estado actual.
            epsilon:         Valor de ε (si None usa epsilon_min).
            acciones_validas: Máscara de acciones válidas (None = todas).

        Returns:
            ID de la acción elegida [0, N_ACCIONES-1].
        """
        eps = epsilon if epsilon is not None else self.epsilon_min
        acciones = list(range(N_ACCIONES)) if acciones_validas is None else acciones_validas

        if self._rng.random() < eps:
            return self._rng.choice(acciones)

        # Argmax con desempate aleatorio entre las acciones (posiblemente válidas)
        q_vals = self.Q[estado_idx, acciones]
        max_q = float(np.max(q_vals))
        mejores = [a for a, q in zip(acciones, q_vals) if q == max_q]
        return self._rng.choice(mejores)

    # ------------------------------------------------------------------
    # Actualización TD
    # ------------------------------------------------------------------

    def actualizar(
        self,
        s: int,
        a: int,
        R_acc: float,
        s_prime: int,
        k: int,
        done: bool,
        a_prime: int | None = None,
    ) -> float:
        """
        Actualización de la Tabla Q con semi-MDP (descuento γ^k).

        Args:
            s:        Estado en el que se tomó la decisión.
            a:        Acción tomada.
            R_acc:    Recompensa acumulada durante los k turnos de enfriamiento.
            s_prime:  Estado resultante tras la macro-acción.
            k:        Número de pasos (turnos) de la macro-acción.
            done:     True si es estado terminal.
            a_prime:  Acción elegida en s_prime (solo para SARSA).

        Returns:
            Error TD absoluto |δ|.
        """
        discount = self.gamma ** k

        if done:
            bootstrap = 0.0
        elif self.algorithm == "q_learning":
            bootstrap = float(np.max(self.Q[s_prime]))
        else:
            # SARSA: bootstrap con la acción a_prime elegida por la política.
            # Si done=False y a_prime es None, lanzar error (uso incorrecto).
            if a_prime is None:
                raise ValueError("SARSA requiere a_prime en actualizar() cuando done=False")
            bootstrap = float(self.Q[s_prime, a_prime])

        delta = R_acc + discount * bootstrap - self.Q[s, a]
        self.Q[s, a] += self.alpha * delta

        abs_delta = abs(delta)
        self._abs_td_sum += abs_delta
        self._n_updates += 1
        return abs_delta

    # ------------------------------------------------------------------
    # Métricas del episodio
    # ------------------------------------------------------------------

    def mean_abs_td(self) -> float:
        """Media de |δ| en el episodio actual."""
        if self._n_updates == 0:
            return 0.0
        return self._abs_td_sum / self._n_updates

    def reset_metricas(self) -> None:
        """Reinicia contadores de métricas (llamar al inicio de cada episodio)."""
        self._abs_td_sum = 0.0
        self._n_updates = 0

    # ------------------------------------------------------------------
    # Persistencia
    # ------------------------------------------------------------------

    def guardar(
        self,
        ruta_dir: Path | str,
        brain_id: str = "",
        run_id: str = "",
        episodio: int = 0,
        config_hash: str = "",
    ) -> None:
        """
        Guarda la Tabla Q y el manifiesto del cerebro en ruta_dir/.

        Estructura:
            ruta_dir/
                q_table.npy
                brain.json
                checkpoints/   (gestionado externamente por el trainer)
        """
        ruta = Path(ruta_dir)
        ruta.mkdir(parents=True, exist_ok=True)

        np.save(ruta / "q_table.npy", self.Q)

        manifiesto = {
            "id": brain_id or self.name,
            "nombre_visible": self.name,
            "algoritmo": self.algorithm,
            "descripcion_leyenda": (
                "Aprendiz" if episodio < 1000
                else "Veterano" if episodio < 3000
                else "Experto"
            ),
            "checkpoint": "final",
            "episodio": episodio,
            "config_hash": config_hash,
            "run_id": run_id,
            "hiperparametros": {
                "alpha": self.alpha,
                "gamma": self.gamma,
                "epsilon_start": self.epsilon_start,
                "epsilon_min": self.epsilon_min,
                "epsilon_decay_fraction": self.epsilon_decay_fraction,
                "n_episodios": self.n_episodios,
            },
        }
        (ruta / "brain.json").write_text(
            json.dumps(manifiesto, indent=2, ensure_ascii=False), encoding="utf-8"
        )

    def guardar_checkpoint(self, ruta_dir: Path | str, nombre: str) -> None:
        """Guarda un checkpoint de la Tabla Q (p.ej. 'q_ep500')."""
        checkpoints = Path(ruta_dir) / "checkpoints"
        checkpoints.mkdir(parents=True, exist_ok=True)
        np.save(checkpoints / f"{nombre}.npy", self.Q)

    def cargar(self, ruta_dir: Path | str) -> None:
        """Carga la Tabla Q desde ruta_dir/q_table.npy."""
        ruta = Path(ruta_dir)
        self.Q = np.load(ruta / "q_table.npy")

    # ------------------------------------------------------------------
    # Clonado (para checkpoints de experiencia sin guardar a disco)
    # ------------------------------------------------------------------

    def clonar_q(self) -> np.ndarray:
        """Devuelve una copia de la Tabla Q actual."""
        return self.Q.copy()
