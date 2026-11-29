"""
backend/tests/test_bitacora.py — Tests del RunLogger y la bitácora.

Verifica que una corrida corta (200 episodios) produce todos los archivos
obligatorios con contenido válido, y que una corrida interrumpida marca
el status correctamente.
"""
from __future__ import annotations

import csv
import json
import tempfile
from pathlib import Path

import pytest

import backend.bitacora as bc
from backend.bitacora import RunLogger
from backend.mina_env import MinaEnv, Accion
from backend.rl_agents import TabularRLAgent
from backend.trainer import Trainer


# ---------------------------------------------------------------------------
# Fixture: ejecutar una corrida corta en un directorio temporal
# ---------------------------------------------------------------------------

@pytest.fixture(scope="module")
def corrida_corta():
    """
    Ejecuta 200 episodios de Q-Learning y devuelve (ruta_run, logger, run_id).
    Se ejecuta una sola vez por módulo (scope=module) para ahorrar tiempo.
    """
    with tempfile.TemporaryDirectory() as tmpdir:
        tmpdir_path = Path(tmpdir)

        # Parchear las rutas de bitacora para que escriba en tmpdir
        orig_raiz_runs  = bc.RAIZ_RUNS
        orig_raiz_bita  = bc.RAIZ_BITACORA
        orig_index_path = bc.INDEX_PATH

        bc.RAIZ_RUNS     = tmpdir_path / "runs"
        bc.RAIZ_BITACORA = tmpdir_path
        bc.INDEX_PATH    = tmpdir_path / "index.jsonl"

        try:
            cfg = {
                "algorithm": "q_learning",
                "alpha": 0.1,
                "gamma": 0.95,
                "epsilon_start": 1.0,
                "epsilon_min": 0.05,
                "epsilon_decay_fraction": 0.6,
                "n_episodios": 200,
                "num_miners": 2,
                "seed": 99,
                "mapa_seed": None,
                "dificultad": "normal",
                "max_steps": 300,
                "config_hash": "test_hash_abc",
            }
            logger = RunLogger(cfg, name="test_run", notes="test", command="pytest").iniciar()

            env = MinaEnv(dificultad="normal", seed=99, num_mineros=2)
            agent = TabularRLAgent(
                algorithm="q_learning",
                alpha=0.1, gamma=0.95,
                epsilon_start=1.0, epsilon_min=0.05,
                n_episodios=200, seed=99,
            )
            brain_dir = tmpdir_path / "brain"
            trainer = Trainer(env, agent, logger, brain_dir=brain_dir, seed=99)
            summary = trainer.train(n_episodios=200, eval_every=50, eval_episodes=10, verbose=False)
            logger.finish(summary)

            ruta_run = logger.ruta()
            run_id   = logger.run_id

            # Capturar el resultado antes de salir del contexto
            resultado = {
                "ruta_run": ruta_run,
                "run_id": run_id,
                "index_path": bc.INDEX_PATH,
            }
            yield resultado

        finally:
            bc.RAIZ_RUNS     = orig_raiz_runs
            bc.RAIZ_BITACORA = orig_raiz_bita
            bc.INDEX_PATH    = orig_index_path


# ---------------------------------------------------------------------------
# Test 1: Todos los archivos obligatorios existen
# ---------------------------------------------------------------------------

def test_archivos_obligatorios_existen(corrida_corta):
    """Una corrida completada debe generar todos los archivos obligatorios."""
    ruta = corrida_corta["ruta_run"]
    archivos = [
        "run_manifest.json",
        "metrics_episodes.csv",
        "eval_results.json",
        "metrics_summary.json",
        "charts_manifest.json",
        "notes.md",
    ]
    for nombre in archivos:
        ruta_archivo = ruta / nombre
        assert ruta_archivo.exists(), f"Falta el archivo obligatorio: {nombre}"
        assert ruta_archivo.stat().st_size > 0, f"El archivo está vacío: {nombre}"

    # chart_specs/ con al menos un .vl.json
    specs = list((ruta / "chart_specs").glob("*.vl.json"))
    assert len(specs) >= 1, "No hay ningún chart_spec .vl.json"


# ---------------------------------------------------------------------------
# Test 2: run_manifest.json válido con claves obligatorias
# ---------------------------------------------------------------------------

def test_manifiesto_valido(corrida_corta):
    """run_manifest.json debe ser JSON válido con las claves requeridas."""
    ruta = corrida_corta["ruta_run"]
    texto = (ruta / "run_manifest.json").read_text(encoding="utf-8")
    data = json.loads(texto)

    claves_obligatorias = [
        "schema_version", "run_id", "algorithm",
        "hyperparameters", "config_hash",
    ]
    for clave in claves_obligatorias:
        assert clave in data, f"Falta la clave obligatoria en manifiesto: {clave}"

    assert data["schema_version"] == 1
    assert data["run_id"] == corrida_corta["run_id"]
    assert data["status"] == "completado"
    assert data["algorithm"] == "q_learning"


# ---------------------------------------------------------------------------
# Test 3: metrics_episodes.csv con cabecera correcta y filas suficientes
# ---------------------------------------------------------------------------

def test_csv_cabecera_y_filas(corrida_corta):
    """metrics_episodes.csv debe tener la cabecera correcta y 200 filas de datos."""
    ruta = corrida_corta["ruta_run"]
    texto = (ruta / "metrics_episodes.csv").read_text(encoding="utf-8")
    reader = csv.reader(texto.splitlines())
    filas = list(reader)

    assert len(filas) >= 2, "El CSV debe tener al menos cabecera + 1 fila de datos"

    cabecera = filas[0]
    columnas_obligatorias = [
        "episode", "epsilon", "steps", "reward_total",
        "reward_mean_per_miner", "mean_abs_td",
        "escape_rate", "deaths_capture", "deaths_battery",
    ]
    for col in columnas_obligatorias:
        assert col in cabecera, f"Falta columna en CSV: {col}"

    # Número de filas de datos (sin contar cabecera)
    n_filas_datos = len(filas) - 1
    assert n_filas_datos == 200, (
        f"Esperaba 200 filas de datos, obtuvo {n_filas_datos}"
    )


# ---------------------------------------------------------------------------
# Test 4: eval_results.json con evaluaciones
# ---------------------------------------------------------------------------

def test_eval_results_valido(corrida_corta):
    """eval_results.json debe contener al menos una evaluación greedy."""
    ruta = corrida_corta["ruta_run"]
    texto = (ruta / "eval_results.json").read_text(encoding="utf-8")
    evals = json.loads(texto)

    assert isinstance(evals, list), "eval_results.json debe ser una lista"
    assert len(evals) >= 1, "Debe haber al menos una evaluación registrada"

    # Al menos una debe ser greedy
    modos = {e.get("mode") for e in evals}
    assert "greedy" in modos, f"No hay evaluación greedy: {modos}"

    # Cada evaluación debe tener escape_rate
    for ev in evals:
        assert "escape_rate" in ev, f"Evaluación sin escape_rate: {ev}"
        assert 0.0 <= ev["escape_rate"] <= 1.0, (
            f"escape_rate fuera de rango: {ev['escape_rate']}"
        )


# ---------------------------------------------------------------------------
# Test 5: index.jsonl contiene al menos una entrada JSON válida
# ---------------------------------------------------------------------------

def test_index_jsonl_tiene_entrada(corrida_corta):
    """bitacora/index.jsonl debe tener al menos una línea JSON válida."""
    index_path = corrida_corta["index_path"]
    assert index_path.exists(), "index.jsonl no existe"

    lineas = index_path.read_text(encoding="utf-8").strip().splitlines()
    assert len(lineas) >= 1, "index.jsonl está vacío"

    # Parsear la primera línea
    entrada = json.loads(lineas[0])
    assert "run_id" in entrada, "Entrada de index.jsonl sin run_id"
    assert "algorithm" in entrada, "Entrada de index.jsonl sin algorithm"


# ---------------------------------------------------------------------------
# Test 6: Corrida interrumpida → status = "interrumpida"
# ---------------------------------------------------------------------------

def test_corrida_interrumpida_marca_status():
    """
    Si finish() no se llama, _on_exit() debe marcar status="interrumpida".
    """
    with tempfile.TemporaryDirectory() as tmpdir:
        tmpdir_path = Path(tmpdir)

        orig_raiz_runs  = bc.RAIZ_RUNS
        orig_raiz_bita  = bc.RAIZ_BITACORA
        orig_index_path = bc.INDEX_PATH

        bc.RAIZ_RUNS     = tmpdir_path / "runs"
        bc.RAIZ_BITACORA = tmpdir_path
        bc.INDEX_PATH    = tmpdir_path / "index.jsonl"

        try:
            cfg = {
                "algorithm": "sarsa", "alpha": 0.1, "gamma": 0.9,
                "epsilon_start": 1.0, "epsilon_min": 0.05,
                "epsilon_decay_fraction": 0.6, "n_episodios": 10,
                "num_miners": 1, "seed": 1, "mapa_seed": None,
                "dificultad": "normal", "max_steps": 50, "config_hash": "test",
            }
            logger = RunLogger(cfg, name="interrumpida_test", notes="").iniciar()
            ruta = logger.ruta()

            # Simular registrar algunos episodios pero NO llamar a finish()
            logger.log_episode({
                "episode": 0, "epsilon": 1.0, "steps": 10,
                "reward_total": -5.0, "reward_mean_per_miner": -5.0,
                "mean_abs_td": 0.1, "escapes": 0, "escape_rate": 0.0,
                "deaths_capture": 1, "deaths_battery": 0, "deaths_greed": 0,
                "timeouts": 0, "bs_total": 0, "gold_delivered": 0,
                "silver_delivered": 0, "offerings": 0, "invalid_actions": 0,
                "tio_aggressiveness": 1.0, "wall_ms": 10,
            })

            # Invocar manualmente _on_exit() en lugar de esperar al atexit real
            logger._on_exit()

            manifiesto = json.loads((ruta / "run_manifest.json").read_text(encoding="utf-8"))
            assert manifiesto["status"] == "interrumpida", (
                f"Status esperado 'interrumpida', obtuvo '{manifiesto['status']}'"
            )
        finally:
            bc.RAIZ_RUNS     = orig_raiz_runs
            bc.RAIZ_BITACORA = orig_raiz_bita
            bc.INDEX_PATH    = orig_index_path


# ---------------------------------------------------------------------------
# Test 7: metrics_summary.json con claves de resumen
# ---------------------------------------------------------------------------

def test_summary_claves_presentes(corrida_corta):
    """metrics_summary.json debe contener las claves de resumen calculadas."""
    ruta = corrida_corta["ruta_run"]
    texto = (ruta / "metrics_summary.json").read_text(encoding="utf-8")
    summary = json.loads(texto)

    claves_esperadas = [
        "duracion_s", "steps_total", "n_episodios",
        "escape_rate_last500", "reward_mean_last500",
    ]
    for clave in claves_esperadas:
        assert clave in summary, f"Falta clave en metrics_summary: {clave}"
