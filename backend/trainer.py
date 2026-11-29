"""
backend/trainer.py — Bucle de entrenamiento headless.

Orquesta episodios de MinaEnv con TabularRLAgent y registra todo via RunLogger.

Características:
- Q-Learning (off-policy) y SARSA (on-policy): turno a turno, respetando semi-MDP.
- Parameter sharing: todos los mineros activos comparten la misma Tabla Q.
- γ^k descuento por cooldown.
- ε-voraz con decaimiento configurable.
- Evaluación greedy y ε=0.1 cada eval_every episodios.
- Checkpoints en fracciones [0 %, 2 %, 10 %, 30 %, 100 %] + "mejor".
- Muestra de episodios: primero, mejor, peor, último.
- Aleatorización de agresividad del Tío por episodio en [0.7, 1.3].
- Puntuación en Bs: 500×plata + 1200×oro + 500×(sobrevivió) − 2×turno_salida.
"""
from __future__ import annotations

import random
import time
from pathlib import Path
from typing import Any

import numpy as np

from backend.mina_env import Accion, MinaEnv
from backend.rl_agents import TabularRLAgent
from backend.bitacora import RunLogger


def _estado_idx(env: "MinaEnv", minero) -> int:
    """Obtiene el índice de estado de un minero usando la observación del entorno."""
    return env._observar_minero(minero)["estado_idx"]


# ---------------------------------------------------------------------------
# Constantes internas
# ---------------------------------------------------------------------------

# Fracciones del entrenamiento en que se guarda un checkpoint automático
_CHECKPOINT_FRACCIONES: list[tuple[float, str]] = [
    (0.00, "novato"),
    (0.02, "aprendiz"),
    (0.10, "veterano"),
    (0.30, "experto"),
    (1.00, "final"),
]


# ---------------------------------------------------------------------------
# Clase Trainer
# ---------------------------------------------------------------------------

class Trainer:
    """
    Bucle headless de entrenamiento RL.

    Args:
        env:        Instancia de MinaEnv (ya configurada).
        agent:      TabularRLAgent a entrenar.
        logger:     RunLogger (ya inicializado).
        brain_dir:  Directorio donde guardar el cerebro final y checkpoints.
        seed:       Semilla del RNG del trainer (para eval y agresividad).
    """

    def __init__(
        self,
        env: MinaEnv,
        agent: TabularRLAgent,
        logger: RunLogger,
        brain_dir: Path | str,
        seed: int = 42,
    ) -> None:
        self.env = env
        self.agent = agent
        self.logger = logger
        self.brain_dir = Path(brain_dir)
        self._rng = random.Random(seed)
        self._np_rng = np.random.default_rng(seed)

        # Estado interno para muestras y mejor eval
        self._mejor_eval_rate: float = -1.0
        self._primer_ep_frames: list[dict] | None = None
        self._mejor_ep_frames: list[dict] | None = None
        self._mejor_ep_reward: float = float("-inf")
        self._peor_ep_frames: list[dict] | None = None
        self._peor_ep_reward: float = float("inf")
        self._ultimo_ep_frames: list[dict] | None = None

        # Set de fracciones de checkpoint ya emitidas
        self._checkpoints_emitidos: set[str] = set()

    # ------------------------------------------------------------------
    # Método principal
    # ------------------------------------------------------------------

    def train(
        self,
        n_episodios: int,
        eval_every: int = 250,
        eval_episodes: int = 100,
        verbose: bool = True,
    ) -> dict[str, Any]:
        """
        Entrena por n_episodios episodios.

        Returns:
            Diccionario con métricas de resumen.
        """
        t0 = time.monotonic()

        for ep in range(n_episodios):
            eps = self.agent.epsilon_para_episodio(ep)

            # Aleatorizar agresividad del Tío en [0.7, 1.3]
            tio_agresividad = round(self._rng.uniform(0.7, 1.3), 3)
            self.env.tio.agresividad = tio_agresividad

            # Ejecutar episodio
            ep_data, frames = self._run_episode(eps, tio_agresividad)
            ep_data["episode"] = ep
            ep_data["epsilon"] = round(eps, 6)
            ep_data["tio_aggressiveness"] = tio_agresividad

            # Registrar en logger
            self.logger.log_episode(ep_data)

            # Guardar muestras representativas
            self._actualizar_muestras(ep_data, frames, ep, n_episodios)

            # Checkpoint automático por fracción
            self._check_checkpoint(ep, n_episodios)

            # Evaluación periódica
            if eval_every > 0 and (ep + 1) % eval_every == 0:
                seed_offset = (ep + 1) * 1000
                tasa_greedy = 0.0
                for modo, eps_eval in [("greedy", 0.0), ("exploracion", 0.1)]:
                    eval_data = self._evaluate(eval_episodes, eps_eval, seed_offset)
                    eval_data["episode"] = ep
                    eval_data["mode"] = modo
                    self.logger.log_eval(eval_data)
                    if modo == "greedy":
                        tasa_greedy = eval_data["escape_rate"]

                # Guardar checkpoint "mejor" si mejora la evaluación greedy
                if tasa_greedy > self._mejor_eval_rate:
                    self._mejor_eval_rate = tasa_greedy
                    self.agent.guardar_checkpoint(self.brain_dir, "mejor")

            # Progreso en consola
            if verbose and (ep + 1) % max(1, n_episodios // 20) == 0:
                r = ep_data.get("reward_mean_per_miner", 0)
                er = ep_data.get("escape_rate", 0)
                td = ep_data.get("mean_abs_td", 0)
                pct = 100 * (ep + 1) / n_episodios
                print(
                    f"  ep {ep+1:5d}/{n_episodios} ({pct:5.1f}%)  "
                    f"ε={eps:.3f}  R={r:+.2f}  "
                    f"escape={er:.2%}  |δ|={td:.4f}"
                )

        # Checkpoint final garantizado
        if "final" not in self._checkpoints_emitidos:
            self.agent.guardar_checkpoint(self.brain_dir, "final")
            self._checkpoints_emitidos.add("final")

        # Guardar muestras
        if self._primer_ep_frames:
            self.logger.save_sample_episode("primero", self._primer_ep_frames)
        if self._mejor_ep_frames:
            self.logger.save_sample_episode("mejor", self._mejor_ep_frames)
        if self._peor_ep_frames:
            self.logger.save_sample_episode("peor", self._peor_ep_frames)
        if self._ultimo_ep_frames:
            self.logger.save_sample_episode("ultimo", self._ultimo_ep_frames)

        # Calcular resumen
        duracion = time.monotonic() - t0
        episodios_log = self.logger._episodios
        summary: dict[str, Any] = {
            "duracion_s": round(duracion, 2),
            "steps_total": sum(e.get("steps", 0) for e in episodios_log),
            "n_episodios": n_episodios,
            "mejor_eval_escape_rate": self._mejor_eval_rate,
        }

        if verbose:
            print(f"\n  Entrenamiento completo en {duracion:.1f}s")
            if episodios_log:
                ultimos = episodios_log[-min(500, len(episodios_log)):]
                er_fin = np.mean([e.get("escape_rate", 0) for e in ultimos])
                print(f"  Escape rate (últ. 500 ep): {er_fin:.2%}")

        return summary

    # ------------------------------------------------------------------
    # Episodio de entrenamiento
    # ------------------------------------------------------------------

    def _run_episode(
        self,
        epsilon: float,
        tio_agresividad: float,
    ) -> tuple[dict[str, Any], list[dict]]:
        """
        Ejecuta un episodio completo con la política ε-voraz.

        Returns:
            (métricas_episodio, frames)
        """
        self.env.reset()
        self.agent.reset_metricas()

        # Mapeamos id_minero → {s, a, R_acc, k, a_prime} para semi-MDP
        decision_prev: dict[int, dict] = {}

        t_ep = time.monotonic()
        frames: list[dict] = []
        done = False

        # Métricas acumuladas
        reward_total = 0.0
        steps = 0
        escapes = 0
        deaths_capture = 0
        deaths_battery = 0
        deaths_greed = 0
        bs_total = 0.0
        gold_delivered = 0
        silver_delivered = 0
        offerings = 0
        invalid_actions = 0

        # Número de mineros del episodio (constante una vez iniciado)
        n_mineros = len(self.env.mineros)

        while not done:
            steps += 1
            acciones: dict[int, int] = {}

            # Decidir acción para cada minero activo con cooldown = 0
            for mid, minero in self.env.mineros.items():
                if minero.activo() and minero.move_cooldown == 0:
                    s = _estado_idx(self.env, minero)
                    a = self.agent.seleccionar_accion(s, epsilon)
                    acciones[mid] = a

                    if mid not in decision_prev:
                        # Primera decisión del episodio para este minero
                        decision_prev[mid] = {
                            "s": s, "a": a,
                            "R_acc": 0.0, "k": 0,
                        }
                    else:
                        # Nueva decisión: guardar a_prime para SARSA
                        decision_prev[mid]["a_prime"] = a
                else:
                    acciones[mid] = int(Accion.RUMBO_BOCAMINA)

            # Paso del entorno
            _, rewards, done, info = self.env.step(acciones)

            # Acumular recompensas y actualizar tabla Q
            for mid, minero in self.env.mineros.items():
                r_m = rewards.get(mid, 0.0)
                reward_total += r_m

                if mid not in decision_prev:
                    continue

                prev = decision_prev[mid]
                prev["R_acc"] += r_m
                prev["k"] += 1

                # Actualizar Q cuando: el cooldown termina, el minero muere, o done
                minero_terminado = not minero.activo()
                if minero.move_cooldown == 0 or minero_terminado or done:
                    s_prime = _estado_idx(self.env, minero) if minero.activo() else 0
                    es_terminal = minero_terminado or done
                    # Para SARSA: si es terminal, a_prime no importa (bootstrap=0).
                    # Si no es terminal, se necesita a_prime elegido; usar la acción
                    # actual si ya se guardó, o la misma acción como fallback.
                    a_prime_val = prev.get("a_prime", prev["a"]) if not es_terminal else 0

                    self.agent.actualizar(
                        s=prev["s"],
                        a=prev["a"],
                        R_acc=prev["R_acc"],
                        s_prime=s_prime,
                        k=max(1, prev["k"]),
                        done=es_terminal,
                        a_prime=a_prime_val,
                    )

                    if minero.activo() and not done and minero.move_cooldown == 0:
                        # Iniciar nueva transición
                        new_s = _estado_idx(self.env, minero)
                        new_a = acciones.get(mid, int(Accion.RUMBO_BOCAMINA))
                        decision_prev[mid] = {
                            "s": new_s, "a": new_a,
                            "R_acc": 0.0, "k": 0,
                        }
                    elif minero_terminado:
                        decision_prev.pop(mid, None)

            # Recopilar métricas del info
            invalid_actions += info.get("acciones_invalidas", 0)
            offerings += info.get("ofrendas_este_turno", 0)

            # Frame compacto para muestra de episodio
            frames.append({
                "step": steps,
                "rewards": {k: round(v, 4) for k, v in rewards.items()},
                "done": done,
            })

        # ----------------------------------------------------------------
        # Métricas finales: recorrer el estado final de cada minero
        # ----------------------------------------------------------------
        for mid, minero in self.env.mineros.items():
            if minero.escapado:
                escapes += 1
                gold_delivered += minero.oro
                silver_delivered += minero.plata
                bs_total += _calcular_bs(minero, steps)
            elif not minero.vivo:
                # Inferir causa: batería agotada o captura por El Tío
                if minero.bateria <= 0.0:
                    deaths_battery += 1
                else:
                    deaths_capture += 1

        # Mineros aún activos al final del episodio (timeout, límite de pasos)
        timeouts = sum(1 for m in self.env.mineros.values() if m.activo())

        wall_ms = round((time.monotonic() - t_ep) * 1000, 1)
        escape_rate = escapes / max(1, n_mineros)

        metricas = {
            "steps": steps,
            "reward_total": round(reward_total, 4),
            "reward_mean_per_miner": round(reward_total / max(1, n_mineros), 4),
            "mean_abs_td": round(self.agent.mean_abs_td(), 6),
            "escapes": escapes,
            "escape_rate": round(escape_rate, 4),
            "deaths_capture": deaths_capture,
            "deaths_battery": deaths_battery,
            "deaths_greed": deaths_greed,
            "timeouts": timeouts,
            "bs_total": round(bs_total, 2),
            "gold_delivered": gold_delivered,
            "silver_delivered": silver_delivered,
            "offerings": offerings,
            "invalid_actions": invalid_actions,
            "wall_ms": wall_ms,
        }
        return metricas, frames

    # ------------------------------------------------------------------
    # Evaluación
    # ------------------------------------------------------------------

    def _evaluate(
        self,
        n_episodes: int,
        epsilon: float,
        seed_offset: int,
    ) -> dict[str, Any]:
        """
        Evalúa la política actual en n_episodes episodios con epsilon fijo.
        Semillas disjuntas al entrenamiento (seed_offset + i).
        """
        escapes_total = 0
        bs_total = 0.0
        n_mineros_total = 0
        pasos_total = 0

        for i in range(n_episodes):
            ep_seed = seed_offset + i
            self.env.tio.agresividad = 1.0
            self.env.reset(seed=ep_seed)
            done = False
            steps = 0

            while not done:
                steps += 1
                acciones: dict[int, int] = {}
                for mid, minero in self.env.mineros.items():
                    if minero.activo() and minero.move_cooldown == 0:
                        s = _estado_idx(self.env, minero)
                        acciones[mid] = self.agent.seleccionar_accion(s, epsilon)
                    else:
                        acciones[mid] = int(Accion.RUMBO_BOCAMINA)

                _, _, done, _ = self.env.step(acciones)

            for mid, minero in self.env.mineros.items():
                if minero.escapado:
                    escapes_total += 1
                    bs_total += _calcular_bs(minero, steps)

            n_mineros_total += len(self.env.mineros)
            pasos_total += steps

        escape_rate = escapes_total / max(1, n_mineros_total)
        return {
            "n_episodes": n_episodes,
            "epsilon_eval": epsilon,
            "escapes": escapes_total,
            "escape_rate": round(escape_rate, 4),
            "bs_mean": round(bs_total / max(1, n_episodes), 2),
            "steps_mean": round(pasos_total / max(1, n_episodes), 1),
        }

    # ------------------------------------------------------------------
    # Checkpoints por fracción
    # ------------------------------------------------------------------

    def _check_checkpoint(self, ep: int, n_episodios: int) -> None:
        """Emite checkpoints en las fracciones definidas."""
        frac = ep / max(1, n_episodios - 1)
        for f_target, nombre in _CHECKPOINT_FRACCIONES:
            if nombre in self._checkpoints_emitidos:
                continue
            # El checkpoint de fracción 0 se emite siempre en el ep 0
            if (f_target == 0.0 and ep == 0) or (f_target > 0.0 and frac >= f_target):
                self.agent.guardar_checkpoint(self.brain_dir, nombre)
                self._checkpoints_emitidos.add(nombre)

    # ------------------------------------------------------------------
    # Muestras de episodio
    # ------------------------------------------------------------------

    def _actualizar_muestras(
        self,
        ep_data: dict,
        frames: list[dict],
        ep: int,
        n_episodios: int,
    ) -> None:
        r = ep_data.get("reward_mean_per_miner", 0.0)
        if ep == 0:
            self._primer_ep_frames = frames
        if r > self._mejor_ep_reward:
            self._mejor_ep_reward = r
            self._mejor_ep_frames = frames
        if r < self._peor_ep_reward:
            self._peor_ep_reward = r
            self._peor_ep_frames = frames
        if ep == n_episodios - 1:
            self._ultimo_ep_frames = frames


# ---------------------------------------------------------------------------
# Puntuación en Bs (bolivianos) — visible al jugador, separada de la recompensa RL
# ---------------------------------------------------------------------------

def _calcular_bs(minero: Any, turno_salida: int) -> float:
    """
    Fórmula: 500×plata + 1200×oro + 500×(sobrevivió) − 2×turno_salida.
    El término de supervivencia siempre se suma si el minero escapó.
    """
    return (
        500.0 * minero.plata
        + 1200.0 * minero.oro
        + 500.0   # sobrevivió y escapó
        - 2.0 * turno_salida
    )
