"""
tools/experimentos.py — Lotes reproducibles de ablaciones y comparativas (Fase 9).

Ejecuta experimentos controlados en modo headless y guarda:
  - Cada corrida individual en `bitacora/runs/` y `backend/models/`
  - Tabla comparativa CSV y Markdown en `bitacora/experimentos/`

Lotes disponibles:
  - q_vs_sarsa:     Q-Learning vs SARSA (γ=0.95, 5 semillas)
  - gamma:          Ablación de horizonte γ=0.2 (miope) vs γ=0.95 (previsor)
  - altares:        Ablación con altares (ofrenda) vs sin altares
  - generalizacion: Cerebro entrenado en MAPA_BASE evaluado en mapas variantes
  - all:            Todos los lotes anteriores

Uso:
    python -m tools.experimentos --lote all --episodes 2000
    python -m tools.experimentos --lote q_vs_sarsa --episodes 500 --seeds 42 7
"""
from __future__ import annotations

import argparse
import csv
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np

# Asegurar raíz del proyecto en PYTHONPATH
_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from backend.bitacora import RunLogger
from backend.config import Celda, DIFICULTADES, config_hash
from backend.mina_env import MinaEnv
from backend.rl_agents import TabularRLAgent
from backend.trainer import Trainer, _estado_idx

_EXP_DIR = _ROOT / "bitacora" / "experimentos"


# ---------------------------------------------------------------------------
# Ejecución de una corrida individual
# ---------------------------------------------------------------------------

def correr_experimento(
    grupo: str,
    algorithm: str = "q_learning",
    gamma: float = 0.95,
    alpha: float = 0.1,
    episodes: int = 1000,
    seed: int = 42,
    difficulty: str = "normal",
    sin_altares: bool = False,
    mapa_seed: int | None = None,
    verbose: bool = False,
) -> tuple[dict[str, Any], TabularRLAgent]:
    """Entrena un agente bajo la configuración dada y retorna sus métricas."""
    cfg = {
        "algorithm":              algorithm,
        "alpha":                  alpha,
        "gamma":                  gamma,
        "epsilon_start":          1.0,
        "epsilon_min":            0.05,
        "epsilon_decay_fraction": 0.6,
        "n_episodios":            episodes,
        "num_miners":             3,
        "seed":                   seed,
        "mapa_seed":              mapa_seed,
        "dificultad":             difficulty,
        "max_steps":              300,
        "sin_altares":            sin_altares,
        "grupo":                  grupo,
        "config_hash":            config_hash(),
    }

    nombre = f"exp_{grupo}_s{seed}"
    logger = RunLogger(
        config=cfg,
        name=nombre,
        notes=f"Experimento automático grupo={grupo}",
        command=f"python -m tools.experimentos --lote {grupo} --episodes {episodes} --seeds {seed}",
    ).iniciar()

    brain_dir = _ROOT / "backend" / "models" / logger.run_id
    cfg["brain_dir"] = str(brain_dir)

    env = MinaEnv(
        dificultad=difficulty,
        seed=seed,
        num_mineros=3,
        mapa_seed=mapa_seed,
    )
    if sin_altares:
        # Eliminar altares del mapa para ablación de ofrenda
        env._mapa.altares = []
        env._mapa.grid[env._mapa.grid == int(Celda.ALTAR)] = int(Celda.PASILLO)
        env.reset(seed=seed)

    agent = TabularRLAgent(
        algorithm=algorithm,
        alpha=alpha,
        gamma=gamma,
        epsilon_start=1.0,
        epsilon_min=0.05,
        epsilon_decay_fraction=0.6,
        n_episodios=episodes,
        seed=seed,
        name=nombre,
    )

    trainer = Trainer(env, agent, logger, brain_dir=brain_dir, seed=seed)
    eval_every = max(50, episodes // 5)
    summary = trainer.train(
        n_episodios=episodes,
        eval_every=eval_every,
        eval_episodes=30,
        verbose=verbose,
    )
    agent.guardar(
        ruta_dir=brain_dir,
        brain_id=f"{nombre}_{logger.run_id}",
        run_id=logger.run_id,
        episodio=episodes,
        config_hash=config_hash(),
    )
    logger.finish(summary)

    # Extraer métricas finales de últimos episodios
    ultimos = logger._episodios[-min(200, max(1, len(logger._episodios))):]
    escape_rate = float(np.mean([e.get("escape_rate", 0.0) for e in ultimos]))
    bs_mean     = float(np.mean([e.get("bs_total", 0.0) for e in ultimos]))
    reward_mean = float(np.mean([e.get("reward_mean_per_miner", 0.0) for e in ultimos]))

    fila = {
        "grupo":                 grupo,
        "run_id":                logger.run_id,
        "algorithm":             algorithm,
        "gamma":                 gamma,
        "sin_altares":           sin_altares,
        "seed":                  seed,
        "episodes":              episodes,
        "escape_rate":           round(escape_rate, 4),
        "bs_mean":               round(bs_mean, 1),
        "reward_mean":           round(reward_mean, 2),
        "best_eval_escape_rate": round(float(summary.get("mejor_eval_escape_rate", 0.0)), 4),
        "duration_s":            round(float(summary.get("duracion_s", 0.0)), 2),
    }
    return fila, agent


def evaluar_en_mapa(
    agent: TabularRLAgent,
    mapa_seed: int | None,
    seed_eval: int = 900,
    n_episodios: int = 40,
    difficulty: str = "normal",
) -> dict[str, float]:
    """Evalúa un agente greedy (ε=0) en un mapa específico."""
    env = MinaEnv(dificultad=difficulty, seed=seed_eval, num_mineros=3, mapa_seed=mapa_seed)
    escapes = []
    bs_vals = []

    for ep in range(n_episodios):
        env.reset(seed=seed_eval + ep)
        done = False
        steps = 0
        while not done:
            steps += 1
            acciones = {}
            for mid, m in env.mineros.items():
                if m.activo() and m.move_cooldown == 0:
                    acciones[mid] = agent.seleccionar_accion(_estado_idx(env, m), epsilon=0.0)
                else:
                    acciones[mid] = 0
            _, _, done, _ = env.step(acciones)

        n_min = max(1, len(env.mineros))
        esc = sum(1 for m in env.mineros.values() if m.escapado)
        bs = sum(30 * m.plata + 70 * m.oro for m in env.mineros.values() if m.escapado)
        escapes.append(esc / n_min)
        bs_vals.append(bs)

    return {
        "escape_rate": round(float(np.mean(escapes)), 4),
        "bs_mean":     round(float(np.mean(bs_vals)), 1),
    }


# ---------------------------------------------------------------------------
# Definición de lotes
# ---------------------------------------------------------------------------

def ejecutar_lote(
    lote: str,
    episodes: int,
    seeds: list[int],
    difficulty: str,
    verbose: bool = True,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Ejecuta el lote indicado y devuelve (corridas, resumen_por_grupo)."""
    resultados: list[dict[str, Any]] = []

    def _run(grupo: str, **kwargs: Any) -> TabularRLAgent | None:
        ultimo_ag = None
        for s in seeds:
            if verbose:
                print(f"  [{grupo}] seed={s} ({episodes} ep)...", flush=True)
            fila, ag = correr_experimento(
                grupo=grupo,
                episodes=episodes,
                seed=s,
                difficulty=difficulty,
                **kwargs,
            )
            resultados.append(fila)
            ultimo_ag = ag
            if verbose:
                print(
                    f"    -> escape={fila['escape_rate']:.2%}  "
                    f"bs={fila['bs_mean']:.1f}  t={fila['duration_s']:.1f}s"
                )
        return ultimo_ag

    if lote in ("all", "q_vs_sarsa"):
        _run("q_learning_g095", algorithm="q_learning", gamma=0.95)
        _run("sarsa_g095",      algorithm="sarsa",      gamma=0.95)

    if lote in ("all", "gamma"):
        if lote == "gamma":
            _run("q_learning_g095", algorithm="q_learning", gamma=0.95)
        _run("q_learning_g020", algorithm="q_learning", gamma=0.20)

    if lote in ("all", "altares"):
        if lote == "altares":
            _run("con_altares", algorithm="q_learning", gamma=0.95, sin_altares=False)
        _run("sin_altares", algorithm="q_learning", gamma=0.95, sin_altares=True)

    if lote in ("all", "generalizacion"):
        for s in seeds[:3]:
            if verbose:
                print(f"  [generalizacion] entrenando base seed={s}...", flush=True)
            _, ag = correr_experimento(
                grupo="gen_base",
                algorithm="q_learning",
                gamma=0.95,
                episodes=episodes,
                seed=s,
                difficulty=difficulty,
            )
            for m_seed in (None, 101, 202, 303):
                ev = evaluar_en_mapa(ag, mapa_seed=m_seed, seed_eval=900 + s, difficulty=difficulty)
                etiqueta = "MAPA_BASE" if m_seed is None else f"mapa_seed_{m_seed}"
                resultados.append({
                    "grupo":                 f"gen_{etiqueta}",
                    "run_id":                f"eval_s{s}_{etiqueta}",
                    "algorithm":             "q_learning",
                    "gamma":                 0.95,
                    "sin_altares":           False,
                    "seed":                  s,
                    "episodes":              episodes,
                    "escape_rate":           ev["escape_rate"],
                    "bs_mean":               ev["bs_mean"],
                    "reward_mean":           0.0,
                    "best_eval_escape_rate": ev["escape_rate"],
                    "duration_s":            0.0,
                })

    resumen = agregar_por_grupo(resultados)
    return resultados, resumen


def agregar_por_grupo(resultados: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Calcula media y desviación estándar por grupo experimental."""
    por_grupo: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in resultados:
        por_grupo[r["grupo"]].append(r)

    resumen: list[dict[str, Any]] = []
    for grupo, filas in por_grupo.items():
        esc = [f["escape_rate"] for f in filas]
        bs  = [f["bs_mean"] for f in filas]
        rew = [f["reward_mean"] for f in filas]
        dur = [f["duration_s"] for f in filas]
        resumen.append({
            "grupo":            grupo,
            "n":                len(filas),
            "escape_mean":      round(float(np.mean(esc)), 4),
            "escape_std":       round(float(np.std(esc)), 4),
            "bs_mean":          round(float(np.mean(bs)), 1),
            "bs_std":           round(float(np.std(bs)), 1),
            "reward_mean":      round(float(np.mean(rew)), 2),
            "duration_total_s": round(float(np.sum(dur)), 2),
        })
    return resumen


def guardar_reportes(
    lote: str,
    resultados: list[dict[str, Any]],
    resumen: list[dict[str, Any]],
) -> tuple[Path, Path]:
    """Escribe CSV detallado y resumen Markdown en bitacora/experimentos/."""
    _EXP_DIR.mkdir(parents=True, exist_ok=True)
    ts = datetime.now().strftime("%Y%m%dT%H%M%S")
    csv_path = _EXP_DIR / f"{ts}_{lote}_detalle.csv"
    md_path  = _EXP_DIR / f"{ts}_{lote}_resumen.md"

    if resultados:
        cols = list(resultados[0].keys())
        with csv_path.open("w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=cols)
            w.writeheader()
            w.writerows(resultados)

    lineas = [
        f"# Comparativa Experimental — Lote `{lote}` ({ts})",
        "",
        "| Grupo | N | Escape (media ± std) | Bs (media ± std) | Recompensa media | Duración total (s) |",
        "| :--- | :-: | :---: | :---: | :---: | :---: |",
    ]
    for row in resumen:
        lineas.append(
            f"| `{row['grupo']}` | {row['n']} | "
            f"{row['escape_mean']:.2%} ± {row['escape_std']:.2%} | "
            f"{row['bs_mean']:.1f} ± {row['bs_std']:.1f} | "
            f"{row['reward_mean']:+.2f} | {row['duration_total_s']:.1f}s |"
        )
    md_path.write_text("\n".join(lineas) + "\n", encoding="utf-8")
    return csv_path, md_path


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Ejecuta lotes de ablaciones RL.")
    p.add_argument(
        "--lote",
        default="all",
        choices=["all", "q_vs_sarsa", "gamma", "altares", "generalizacion"],
        help="Lote experimental a ejecutar",
    )
    p.add_argument("--episodes", type=int, default=1000, help="Episodios por corrida")
    p.add_argument("--seeds", type=int, nargs="+", default=[42, 7, 13, 99, 123], help="Semillas")
    p.add_argument("--difficulty", default="normal", choices=list(DIFICULTADES.keys()))
    p.add_argument("--quiet", action="store_true", help="Menos salida en consola")
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    args = _parse_args(argv)
    verbose = not args.quiet
    if verbose:
        print(f"\n=== Experimentos RL — Lote '{args.lote}' ({args.episodes} ep, seeds={args.seeds}) ===")
    resultados, resumen = ejecutar_lote(
        lote=args.lote,
        episodes=args.episodes,
        seeds=args.seeds,
        difficulty=args.difficulty,
        verbose=verbose,
    )
    csv_path, md_path = guardar_reportes(args.lote, resultados, resumen)
    if verbose:
        print("\n=== Resumen ===")
        for r in resumen:
            print(f"  {r['grupo']:20s}  escape={r['escape_mean']:.2%} ± {r['escape_std']:.2%}  bs={r['bs_mean']:.1f}")
        print(f"\nReportes guardados en:\n  - {csv_path}\n  - {md_path}\n")


if __name__ == "__main__":
    main()
