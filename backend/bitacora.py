"""
backend/bitacora.py — RunLogger completo (Fase 2).

Escribe todos los archivos de bitacora/runs/<run_id>/:
  run_manifest.json, metrics_episodes.csv, eval_results.json,
  metrics_summary.json, charts_manifest.json, chart_specs/*.vl.json,
  notes.md
Y actualiza bitacora/index.jsonl.

API pública:
    logger = RunLogger(config, name, notes)
    logger.log_episode(dict)
    logger.log_eval(dict)
    logger.save_sample_episode(tag, frames)
    logger.finish(summary)
"""
from __future__ import annotations

import atexit
import csv
import json
import os
import platform
import sys
import time
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np

RAIZ_BITACORA = Path(__file__).resolve().parent.parent / "bitacora"
RAIZ_RUNS = RAIZ_BITACORA / "runs"
INDEX_PATH = RAIZ_BITACORA / "index.jsonl"


# ---------------------------------------------------------------------------
# RunLogger
# ---------------------------------------------------------------------------

class RunLogger:
    """
    Registra una corrida de entrenamiento según docs/05.

    Args:
        config:    Diccionario con toda la configuración del run (hiperparámetros,
                   entorno, dificultad, seed, etc.).
        name:      Nombre visible del cerebro ("audaz", "prudente", …).
        notes:     Texto libre pasado por --notes.
        command:   Comando CLI completo usado para lanzar el entrenamiento.
    """

    def __init__(
        self,
        config: dict[str, Any],
        name: str = "sin_nombre",
        notes: str = "",
        command: str = "",
    ) -> None:
        self._config = config
        self._name = name
        self._notes = notes
        self._command = command

        algo  = config.get("algorithm", "unknown")
        gamma = str(config.get("gamma", 0)).replace(".", "")
        alpha = str(config.get("alpha", 0)).replace(".", "")
        seed  = config.get("seed", 0)
        ts    = datetime.now().strftime("%Y%m%dT%H%M%S")
        self.run_id = f"{ts}_{algo}_g{gamma}_a{alpha}_s{seed}"

        self._ruta: Path = RAIZ_RUNS / self.run_id
        self._t_inicio: float = time.monotonic()
        self._t_wall_start: float = time.time()

        self._episodios: list[dict[str, Any]] = []
        self._evals: list[dict[str, Any]] = []
        self._sample_episodes: dict[str, list] = {}
        self._steps_total: int = 0
        self._interrupted: bool = True   # se pone False en finish()

        # Buffer CSV para no abrir/cerrar el archivo en cada episodio
        self._csv_buffer: list[list] = []
        self._CSV_FLUSH_EVERY = 50

        # Registrar cierre limpio
        atexit.register(self._on_exit)

    # ------------------------------------------------------------------
    # Iniciar
    # ------------------------------------------------------------------

    def iniciar(self) -> "RunLogger":
        """Crea directorio, escribe manifiesto inicial y cabecera CSV."""
        self._ruta.mkdir(parents=True, exist_ok=True)
        (self._ruta / "chart_specs").mkdir(exist_ok=True)
        (self._ruta / "sample_episodes").mkdir(exist_ok=True)

        self._escribir_manifiesto(status="en_progreso")
        self._escribir_cabecera_csv()
        self._actualizar_index()
        return self

    # ------------------------------------------------------------------
    # Log de episodio
    # ------------------------------------------------------------------

    def log_episode(self, datos: dict[str, Any]) -> None:
        """Añade una fila al CSV de métricas de entrenamiento."""
        self._episodios.append(datos)
        self._steps_total += datos.get("steps", 0)
        self._csv_buffer.append(self._fila_csv(datos))

        if len(self._csv_buffer) >= self._CSV_FLUSH_EVERY:
            self._flush_csv()

    # ------------------------------------------------------------------
    # Log de evaluación
    # ------------------------------------------------------------------

    def log_eval(self, datos: dict[str, Any]) -> None:
        """Registra el resultado de una evaluación greedy o ε=0.1."""
        self._evals.append(datos)
        # Flush inmediato (ocurre cada 250 episodios)
        self._escribir_eval()

    # ------------------------------------------------------------------
    # Muestra de episodio
    # ------------------------------------------------------------------

    def save_sample_episode(self, tag: str, frames: list[dict]) -> None:
        """Guarda un episodio de muestra (first|best|worst|last) como JSONL."""
        self._sample_episodes[tag] = frames
        ruta = self._ruta / "sample_episodes" / f"{tag}.jsonl"
        with ruta.open("w", encoding="utf-8") as f:
            for frame in frames:
                f.write(json.dumps(frame, ensure_ascii=False) + "\n")

    # ------------------------------------------------------------------
    # Finalizar
    # ------------------------------------------------------------------

    def finish(self, summary: dict[str, Any] | None = None) -> None:
        """
        Cierra la corrida: flushea CSV, escribe summary, chart_specs,
        charts_manifest, notes.md, actualiza manifiesto e index.jsonl.
        """
        self._flush_csv()
        duracion = time.monotonic() - self._t_inicio

        sum_final = summary or {}
        sum_final.setdefault("duracion_s", round(duracion, 2))
        sum_final.setdefault("steps_total", self._steps_total)
        sum_final.setdefault("n_episodios", len(self._episodios))

        # Métricas de los últimos 500 episodios
        if self._episodios:
            ultimos = self._episodios[-min(500, len(self._episodios)):]
            sum_final["escape_rate_last500"] = float(
                np.mean([e.get("escape_rate", 0) for e in ultimos])
            )
            sum_final["reward_mean_last500"] = float(
                np.mean([e.get("reward_mean_per_miner", 0) for e in ultimos])
            )
            sum_final["bs_mean_last500"] = float(
                np.mean([e.get("bs_total", 0) for e in ultimos])
            )
            # Episodio en que escape_rate cruza 50% y 80%
            for umbral, clave in [(0.5, "ep_escape50"), (0.8, "ep_escape80")]:
                sum_final[clave] = next(
                    (e.get("episode", -1) for e in self._episodios
                     if e.get("escape_rate", 0) >= umbral),
                    -1,
                )

        # Mejor evaluación
        if self._evals:
            greedy_evals = [e for e in self._evals if e.get("mode") == "greedy"]
            if greedy_evals:
                mejor = max(greedy_evals, key=lambda e: e.get("escape_rate", 0))
                sum_final["best_eval_escape_rate"] = mejor.get("escape_rate", 0)
                sum_final["best_eval_episode"]     = mejor.get("episode", -1)

        self._escribir_summary(sum_final)
        self._escribir_chart_specs()
        self._escribir_charts_manifest()
        self._escribir_notes()

        self._interrupted = False
        self._escribir_manifiesto(
            status="completado",
            duracion_s=round(duracion, 2),
        )
        self._actualizar_index(
            final_escape_rate=sum_final.get("escape_rate_last500", 0),
            best_eval_escape_rate=sum_final.get("best_eval_escape_rate", 0),
            duration_s=round(duracion, 2),
        )

    # ------------------------------------------------------------------
    # Propiedades
    # ------------------------------------------------------------------

    def ruta(self) -> Path:
        return self._ruta

    # ------------------------------------------------------------------
    # Escritura interna
    # ------------------------------------------------------------------

    def _escribir_manifiesto(
        self,
        status: str = "en_progreso",
        duracion_s: float | None = None,
    ) -> None:
        cfg = self._config
        manifiesto: dict[str, Any] = {
            "schema_version": 1,
            "run_id": self.run_id,
            "name": self._name,
            "created_at": datetime.now().astimezone().isoformat(),
            "status": status,
            "algorithm": cfg.get("algorithm"),
            "hyperparameters": {
                "alpha":              cfg.get("alpha"),
                "gamma":              cfg.get("gamma"),
                "epsilon_start":      cfg.get("epsilon_start"),
                "epsilon_min":        cfg.get("epsilon_min"),
                "decay_fraction":     cfg.get("epsilon_decay_fraction"),
                "episodes":           cfg.get("n_episodios"),
                "num_miners":         cfg.get("num_miners"),
            },
            "environment": {
                "map":        "MAPA_BASE" if cfg.get("mapa_seed") is None else f"seed_{cfg['mapa_seed']}",
                "map_seed":   cfg.get("mapa_seed"),
                "difficulty": cfg.get("dificultad", "normal"),
                "max_steps":  cfg.get("max_steps", 300),
            },
            "config_hash":  cfg.get("config_hash", ""),
            "seed":         cfg.get("seed"),
            "state_space":  5184,
            "action_space": 7,
            "runtime": {
                "python": sys.version.split()[0],
                "numpy":  np.__version__,
                "os":     platform.system(),
                "cpu":    platform.processor() or platform.machine(),
                "git_commit": _git_commit(),
                "git_dirty":  None,
            },
            "duration_seconds": duracion_s,
            "steps_total":      self._steps_total,
            "brain_dir":        str(cfg.get("brain_dir", "")),
            "notes":            self._notes,
            "command":          self._command,
        }
        (self._ruta / "run_manifest.json").write_text(
            json.dumps(manifiesto, indent=2, ensure_ascii=False), encoding="utf-8"
        )

    def _csv_path(self) -> Path:
        return self._ruta / "metrics_episodes.csv"

    _CSV_COLS = [
        "episode", "epsilon", "steps",
        "reward_total", "reward_mean_per_miner", "mean_abs_td",
        "escapes", "escape_rate",
        "deaths_capture", "deaths_battery", "deaths_greed", "timeouts",
        "bs_total", "gold_delivered", "silver_delivered",
        "offerings", "invalid_actions",
        "tio_aggressiveness", "wall_ms",
    ]

    def _escribir_cabecera_csv(self) -> None:
        with self._csv_path().open("w", newline="", encoding="utf-8") as f:
            csv.writer(f).writerow(self._CSV_COLS)

    def _fila_csv(self, d: dict[str, Any]) -> list:
        return [d.get(col, 0) for col in self._CSV_COLS]

    def _flush_csv(self) -> None:
        if not self._csv_buffer:
            return
        with self._csv_path().open("a", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerows(self._csv_buffer)
        self._csv_buffer.clear()

    def _escribir_eval(self) -> None:
        (self._ruta / "eval_results.json").write_text(
            json.dumps(self._evals, indent=2, ensure_ascii=False), encoding="utf-8"
        )

    def _escribir_summary(self, summary: dict[str, Any]) -> None:
        (self._ruta / "metrics_summary.json").write_text(
            json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8"
        )

    def _escribir_chart_specs(self) -> None:
        """Genera los spec Vega-Lite v5 para cada gráfica."""
        specs_dir = self._ruta / "chart_specs"
        base_data = "../metrics_episodes.csv"
        base_eval = "../eval_results.json"

        specs = {
            "recompensa": {
                "$schema": "https://vega.github.io/schema/vega-lite/v5.json",
                "title": "Recompensa promedio por minero (media móvil 100 ep)",
                "data": {"url": base_data},
                "transform": [{"window": [{"op": "mean", "field": "reward_mean_per_miner", "as": "r_ma"}], "frame": [-99, 0]}],
                "mark": {"type": "line", "color": "#4DB8FF"},
                "encoding": {
                    "x": {"field": "episode", "type": "quantitative", "title": "Episodio"},
                    "y": {"field": "r_ma", "type": "quantitative", "title": "Recompensa media"},
                },
                "usermeta": {"run_id": self.run_id, "ventana_suavizado": 100},
            },
            "escape": {
                "$schema": "https://vega.github.io/schema/vega-lite/v5.json",
                "title": "Tasa de escape (media móvil 100 ep)",
                "data": {"url": base_data},
                "transform": [{"window": [{"op": "mean", "field": "escape_rate", "as": "escape_ma"}], "frame": [-99, 0]}],
                "mark": {"type": "line", "color": "#00FF88"},
                "encoding": {
                    "x": {"field": "episode", "type": "quantitative", "title": "Episodio"},
                    "y": {"field": "escape_ma", "type": "quantitative", "title": "Tasa de escape", "scale": {"domain": [0, 1]}},
                },
                "usermeta": {"run_id": self.run_id, "ventana_suavizado": 100},
            },
            "td": {
                "$schema": "https://vega.github.io/schema/vega-lite/v5.json",
                "title": "Error TD medio |δ|",
                "data": {"url": base_data},
                "mark": {"type": "line", "color": "#FFD700"},
                "encoding": {
                    "x": {"field": "episode", "type": "quantitative"},
                    "y": {"field": "mean_abs_td", "type": "quantitative", "title": "|δ| medio"},
                },
                "usermeta": {"run_id": self.run_id},
            },
            "epsilon": {
                "$schema": "https://vega.github.io/schema/vega-lite/v5.json",
                "title": "Exploración ε",
                "data": {"url": base_data},
                "mark": {"type": "line", "color": "#FF8C00"},
                "encoding": {
                    "x": {"field": "episode", "type": "quantitative"},
                    "y": {"field": "epsilon", "type": "quantitative", "scale": {"domain": [0, 1]}},
                },
                "usermeta": {"run_id": self.run_id},
            },
            "muertes": {
                "$schema": "https://vega.github.io/schema/vega-lite/v5.json",
                "title": "Bajas por causa (media móvil 100 ep)",
                "data": {"url": base_data},
                "transform": [
                    {"window": [{"op": "mean", "field": "deaths_capture", "as": "cap_ma"}], "frame": [-99, 0]},
                    {"window": [{"op": "mean", "field": "deaths_battery", "as": "bat_ma"}], "frame": [-99, 0]},
                ],
                "layer": [
                    {"mark": {"type": "line", "color": "#FF3B3B"}, "encoding": {"x": {"field": "episode", "type": "quantitative"}, "y": {"field": "cap_ma", "type": "quantitative", "title": "Bajas"}}},
                    {"mark": {"type": "line", "color": "#C8D6E5"}, "encoding": {"x": {"field": "episode", "type": "quantitative"}, "y": {"field": "bat_ma", "type": "quantitative"}}},
                ],
                "usermeta": {"run_id": self.run_id, "leyenda": {"cap_ma": "Capturado", "bat_ma": "Sin batería"}},
            },
            "ofrendas": {
                "$schema": "https://vega.github.io/schema/vega-lite/v5.json",
                "title": "Ofrendas por episodio (media móvil 100 ep)",
                "data": {"url": base_data},
                "transform": [{"window": [{"op": "mean", "field": "offerings", "as": "off_ma"}], "frame": [-99, 0]}],
                "mark": {"type": "line", "color": "#C8D6E5"},
                "encoding": {
                    "x": {"field": "episode", "type": "quantitative"},
                    "y": {"field": "off_ma", "type": "quantitative", "title": "Ofrendas"},
                },
                "usermeta": {"run_id": self.run_id, "ventana_suavizado": 100},
            },
        }
        for nombre, spec in specs.items():
            (specs_dir / f"{nombre}.vl.json").write_text(
                json.dumps(spec, indent=2, ensure_ascii=False), encoding="utf-8"
            )

    def _escribir_charts_manifest(self) -> None:
        manifiesto = {
            "run_id": self.run_id,
            "palette": {
                "politica_exito": "#00FF88",
                "valor_info":     "#4DB8FF",
                "peligro":        "#FF3B3B",
                "oro":            "#FFD700",
                "plata":          "#C8D6E5",
            },
            "charts": [
                {"id": "recompensa", "titulo": "Recompensa promedio por minero",    "archivo": "chart_specs/recompensa.vl.json", "fuente": "metrics_episodes.csv"},
                {"id": "escape",     "titulo": "Tasa de escape",                    "archivo": "chart_specs/escape.vl.json",     "fuente": "metrics_episodes.csv"},
                {"id": "td",         "titulo": "Error TD medio |δ|",                "archivo": "chart_specs/td.vl.json",         "fuente": "metrics_episodes.csv"},
                {"id": "epsilon",    "titulo": "Exploración ε",                     "archivo": "chart_specs/epsilon.vl.json",    "fuente": "metrics_episodes.csv"},
                {"id": "muertes",    "titulo": "Bajas por causa",                   "archivo": "chart_specs/muertes.vl.json",    "fuente": "metrics_episodes.csv"},
                {"id": "ofrendas",   "titulo": "Ofrendas por episodio",             "archivo": "chart_specs/ofrendas.vl.json",   "fuente": "metrics_episodes.csv"},
            ],
        }
        (self._ruta / "charts_manifest.json").write_text(
            json.dumps(manifiesto, indent=2, ensure_ascii=False), encoding="utf-8"
        )

    def _escribir_notes(self) -> None:
        contenido = f"""# Notas — {self._name} ({self.run_id})

{self._notes if self._notes else "_Sin notas adicionales._"}

## Comando
```
{self._command}
```

## Resumen rápido
Generado automáticamente. Editar a mano si se desea agregar observaciones.
"""
        (self._ruta / "notes.md").write_text(contenido, encoding="utf-8")

    def _actualizar_index(
        self,
        final_escape_rate: float = 0.0,
        best_eval_escape_rate: float = 0.0,
        duration_s: float = 0.0,
    ) -> None:
        RAIZ_BITACORA.mkdir(parents=True, exist_ok=True)
        entrada = json.dumps({
            "run_id":                 self.run_id,
            "created_at":             datetime.now().astimezone().isoformat(),
            "name":                   self._name,
            "algorithm":              self._config.get("algorithm"),
            "gamma":                  self._config.get("gamma"),
            "alpha":                  self._config.get("alpha"),
            "episodes":               self._config.get("n_episodios"),
            "seed":                   self._config.get("seed"),
            "final_escape_rate":      round(final_escape_rate, 4),
            "best_eval_escape_rate":  round(best_eval_escape_rate, 4),
            "duration_seconds":       duration_s,
            "path":                   str(self._ruta),
        }, ensure_ascii=False)
        # append-only
        with INDEX_PATH.open("a", encoding="utf-8") as f:
            f.write(entrada + "\n")
            f.flush()
            os.fsync(f.fileno())

    def _on_exit(self) -> None:
        """Marca el manifiesto como interrumpido si finish() no se llamó."""
        if self._interrupted:
            try:
                self._flush_csv()
                self._escribir_manifiesto(status="interrumpida")
            except Exception:
                pass


# ---------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------

def _git_commit() -> str:
    try:
        import subprocess
        result = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            capture_output=True, text=True, timeout=2,
        )
        return result.stdout.strip() if result.returncode == 0 else "unknown"
    except Exception:
        return "unknown"
