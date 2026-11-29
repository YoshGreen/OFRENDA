"""
backend/train.py — CLI de entrenamiento headless.

Uso:
    python -m backend.train --algorithm q_learning --episodes 5000 \\
        --gamma 0.95 --alpha 0.1 --seed 42 --name audaz \\
        --difficulty normal --notes "primera corrida Q-Learning"

Flags disponibles:
    --algorithm     q_learning | sarsa
    --episodes      Número de episodios (default 5000)
    --gamma         Factor de descuento (default 0.95)
    --alpha         Tasa de aprendizaje (default 0.1)
    --epsilon-start ε inicial (default 1.0)
    --epsilon-min   ε mínimo (default 0.05)
    --decay-frac    Fracción del entrenamiento al llegar a ε_min (default 0.6)
    --num-miners    Número de mineros (default 3)
    --seed          Semilla maestra (default 42)
    --mapa-seed     Semilla del mapa (default None = MAPA_BASE fijo)
    --difficulty    facil | normal | pesadilla (default normal)
    --max-steps     Límite de pasos por episodio (default 300)
    --eval-every    Cada cuántos episodios evaluar (default 250)
    --eval-episodes Episodios de evaluación (default 100)
    --name          Nombre visible del cerebro (default "agente")
    --notes         Texto libre para la bitácora
    --no-verbose    Suprime la salida por consola
"""
from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

# Asegurar que el raíz del proyecto está en PYTHONPATH si se ejecuta con -m
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.bitacora import RunLogger
from backend.config import config_hash, DIFICULTADES
from backend.mina_env import MinaEnv
from backend.rl_agents import TabularRLAgent
from backend.trainer import Trainer


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(
        description="Entrenamiento headless Q-Learning / SARSA.",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    p.add_argument("--algorithm",     default="q_learning", choices=["q_learning", "sarsa"])
    p.add_argument("--episodes",      type=int,   default=5_000)
    p.add_argument("--gamma",         type=float, default=0.95)
    p.add_argument("--alpha",         type=float, default=0.1)
    p.add_argument("--epsilon-start", type=float, default=1.0,  dest="epsilon_start")
    p.add_argument("--epsilon-min",   type=float, default=0.05, dest="epsilon_min")
    p.add_argument("--decay-frac",    type=float, default=0.6,  dest="decay_frac")
    p.add_argument("--num-miners",    type=int,   default=3,    dest="num_miners")
    p.add_argument("--seed",          type=int,   default=42)
    p.add_argument("--mapa-seed",     type=int,   default=None, dest="mapa_seed")
    p.add_argument("--difficulty",    default="normal", choices=list(DIFICULTADES.keys()))
    p.add_argument("--max-steps",     type=int,   default=300,  dest="max_steps")
    p.add_argument("--eval-every",    type=int,   default=250,  dest="eval_every")
    p.add_argument("--eval-episodes", type=int,   default=100,  dest="eval_episodes")
    p.add_argument("--name",          default="agente")
    p.add_argument("--notes",         default="")
    p.add_argument("--salida-opuesta", action="store_true", dest="salida_opuesta")
    p.add_argument("--ofrenda-obligatoria", action="store_true", dest="ofrenda_obligatoria")
    p.add_argument("--shaping",       action="store_true", dest="shaping")
    p.add_argument("--no-verbose",    action="store_true", dest="no_verbose")
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> dict:
    """Punto de entrada del CLI. Retorna el resumen de la corrida."""
    args = _parse_args(argv)
    verbose = not args.no_verbose

    # ------------------------------------------------------------------
    # Configuración unificada (para RunLogger y brain.json)
    # ------------------------------------------------------------------
    cfg = {
        "algorithm":               args.algorithm,
        "alpha":                   args.alpha,
        "gamma":                   args.gamma,
        "epsilon_start":           args.epsilon_start,
        "epsilon_min":             args.epsilon_min,
        "epsilon_decay_fraction":  args.decay_frac,
        "n_episodios":             args.episodes,
        "num_miners":              args.num_miners,
        "seed":                    args.seed,
        "mapa_seed":               args.mapa_seed,
        "dificultad":              args.difficulty,
        "max_steps":               args.max_steps,
        "config_hash":             config_hash(),
    }

    # ------------------------------------------------------------------
    # Instancias
    # ------------------------------------------------------------------
    logger = RunLogger(
        config=cfg,
        name=args.name,
        notes=args.notes,
        command=" ".join(["python", "-m", "backend.train"] + sys.argv[1:]),
    ).iniciar()

    cfg["brain_dir"] = str(Path("backend/models") / logger.run_id)

    env = MinaEnv(
        dificultad=args.difficulty,
        seed=args.seed,
        num_mineros=args.num_miners,
        mapa_seed=args.mapa_seed,
        shaping_potencial=args.shaping,
        salida=(22, 22) if args.salida_opuesta else None,
        ofrenda_obligatoria=args.ofrenda_obligatoria,
        distribuir_spawn=args.salida_opuesta,
    )

    agent = TabularRLAgent(
        algorithm=args.algorithm,
        alpha=args.alpha,
        gamma=args.gamma,
        epsilon_start=args.epsilon_start,
        epsilon_min=args.epsilon_min,
        epsilon_decay_fraction=args.decay_frac,
        n_episodios=args.episodes,
        seed=args.seed,
        name=args.name,
    )

    brain_dir = Path("backend/models") / logger.run_id
    trainer = Trainer(env, agent, logger, brain_dir=brain_dir, seed=args.seed)

    # ------------------------------------------------------------------
    # Entrenamiento
    # ------------------------------------------------------------------
    if verbose:
        print(f"\n{'='*60}")
        print(f"  Algoritmo:   {args.algorithm}")
        print(f"  Episodios:   {args.episodes}")
        print(f"  γ={args.gamma}  α={args.alpha}  ε={args.epsilon_start}→{args.epsilon_min}")
        print(f"  Mineros:     {args.num_miners}  |  Dificultad: {args.difficulty}")
        print(f"  Cerebro:     {args.name}  |  Semilla: {args.seed}")
        print(f"  Run ID:      {logger.run_id}")
        print(f"{'='*60}\n")

    t_inicio = time.time()
    summary = trainer.train(
        n_episodios=args.episodes,
        eval_every=args.eval_every,
        eval_episodes=args.eval_episodes,
        verbose=verbose,
    )
    t_fin = time.time()
    duracion_real = t_fin - t_inicio

    # ------------------------------------------------------------------
    # Guardar cerebro final
    # ------------------------------------------------------------------
    agent.guardar(
        ruta_dir=brain_dir,
        brain_id=f"{args.name}_{logger.run_id}",
        run_id=logger.run_id,
        episodio=args.episodes,
        config_hash=config_hash(),
    )

    # ------------------------------------------------------------------
    # Cerrar logger
    # ------------------------------------------------------------------
    summary["duracion_real_s"] = round(duracion_real, 2)
    summary["brain_dir"] = str(brain_dir)
    logger.finish(summary)

    if verbose:
        print(f"\n  Brain guardado en: {brain_dir}")
        print(f"  Bitácora:          bitacora/runs/{logger.run_id}/")
        print(f"  Duración real:     {duracion_real:.1f}s\n")

    return summary


if __name__ == "__main__":
    main()
