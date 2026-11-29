"""
backend/tests/test_agents.py — Tests unitarios de TabularRLAgent.

Cubre:
1. Actualización Q-Learning: cálculo manual con k>1.
2. Actualización SARSA: bootstrap con a_prime.
3. Decaimiento de epsilon: en ep=0 ≈ ε_start; en ep=N*f ≈ ε_min.
4. Selección de acción: ε=1.0 → siempre aleatorio; ε=0.0 → argmax.
5. Semi-MDP con k>1: descuento es γ^k, no γ.
6. Parameter sharing: varios "mineros" comparten la misma tabla Q.
"""
from __future__ import annotations

import numpy as np
import pytest

from backend.rl_agents import TabularRLAgent
from backend.config import N_ESTADOS, N_ACCIONES


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture
def agente_ql() -> TabularRLAgent:
    """Agente Q-Learning con valores fijos."""
    return TabularRLAgent(
        algorithm="q_learning",
        alpha=0.1,
        gamma=0.95,
        epsilon_start=1.0,
        epsilon_min=0.05,
        epsilon_decay_fraction=0.6,
        n_episodios=1_000,
        seed=0,
        name="test_ql",
    )


@pytest.fixture
def agente_sarsa() -> TabularRLAgent:
    """Agente SARSA con valores fijos."""
    return TabularRLAgent(
        algorithm="sarsa",
        alpha=0.1,
        gamma=0.95,
        epsilon_start=1.0,
        epsilon_min=0.05,
        epsilon_decay_fraction=0.6,
        n_episodios=1_000,
        seed=0,
        name="test_sarsa",
    )


# ---------------------------------------------------------------------------
# 1. Corrección de actualización Q-Learning con k=2
# ---------------------------------------------------------------------------

def test_ql_update_correcto_k2(agente_ql: TabularRLAgent) -> None:
    """
    Verificación manual:
        s=0, a=0, R_acc=5.0, s'=100, k=2, done=False
        Q(s',*) = 0  →  max Q(s',*) = 0
        δ = 5.0 + 0.95^2 × 0 - 0 = 5.0
        Q[0,0] ← 0 + 0.1 × 5.0 = 0.5
    """
    agente_ql.Q[:] = 0.0
    # Sembramos un valor en s' para que max Q(s',*) no sea 0
    agente_ql.Q[100, 2] = 10.0
    expected_max_q_prime = 10.0

    s, a, R_acc, s_prime, k = 0, 0, 5.0, 100, 2
    discount = 0.95 ** 2
    delta_esperado = R_acc + discount * expected_max_q_prime - agente_ql.Q[s, a]

    agente_ql.actualizar(s=s, a=a, R_acc=R_acc, s_prime=s_prime, k=k, done=False)

    expected = 0.0 + 0.1 * delta_esperado
    assert abs(agente_ql.Q[s, a] - expected) < 1e-10, (
        f"Q[0,0]={agente_ql.Q[s,a]:.6f} ≠ {expected:.6f}"
    )


# ---------------------------------------------------------------------------
# 2. Corrección de actualización SARSA con k=2
# ---------------------------------------------------------------------------

def test_sarsa_update_correcto_k2(agente_sarsa: TabularRLAgent) -> None:
    """
    SARSA: bootstrap con Q[s', a_prime], no max.
        s=0, a=0, R_acc=5.0, s'=100, a_prime=3, k=2, done=False
        Q[100, 3] = 8.0
        δ = 5.0 + 0.95^2 × 8.0 - 0 = 5.0 + 7.22 = 12.22
        Q[0,0] ← 0 + 0.1 × 12.22 = 1.222
    """
    agente_sarsa.Q[:] = 0.0
    agente_sarsa.Q[100, 3] = 8.0
    # Poner un valor mayor en otra acción para verificar que SARSA NO toma max
    agente_sarsa.Q[100, 1] = 20.0

    s, a, R_acc, s_prime, k, a_prime = 0, 0, 5.0, 100, 2, 3
    discount = 0.95 ** 2
    delta_esperado = R_acc + discount * 8.0 - 0.0

    agente_sarsa.actualizar(
        s=s, a=a, R_acc=R_acc, s_prime=s_prime, k=k, done=False, a_prime=a_prime
    )

    expected = 0.1 * delta_esperado
    assert abs(agente_sarsa.Q[s, a] - expected) < 1e-10, (
        f"SARSA Q[0,0]={agente_sarsa.Q[s,a]:.6f} ≠ {expected:.6f}"
    )


# ---------------------------------------------------------------------------
# 3. Decaimiento de epsilon
# ---------------------------------------------------------------------------

def test_epsilon_decae_correctamente() -> None:
    """
    En ep=0 debe ser ≈ epsilon_start.
    En ep=N*f debe ser ≈ epsilon_min (con tolerancia del 5%).
    """
    N = 1_000
    f = 0.6
    agent = TabularRLAgent(
        algorithm="q_learning",
        epsilon_start=1.0,
        epsilon_min=0.05,
        epsilon_decay_fraction=f,
        n_episodios=N,
        seed=0,
    )
    assert agent.epsilon_para_episodio(0) == pytest.approx(1.0, rel=1e-6)

    ep_target = int(N * f)
    eps_en_target = agent.epsilon_para_episodio(ep_target)
    assert eps_en_target == pytest.approx(0.05, rel=0.05), (
        f"ε en ep={ep_target} = {eps_en_target:.4f}, esperado ≈ 0.05"
    )

    # Después de N*f, epsilon no baja más del mínimo
    eps_final = agent.epsilon_para_episodio(N)
    assert eps_final == agent.epsilon_min


# ---------------------------------------------------------------------------
# 4. Selección de acción
# ---------------------------------------------------------------------------

def test_seleccion_epsilon_1_es_aleatoria(agente_ql: TabularRLAgent) -> None:
    """Con ε=1.0, todas las acciones deben aparecer en muchas muestras."""
    agente_ql.Q[0, :] = 0.0
    agente_ql.Q[0, 0] = 100.0  # Valor muy alto en acción 0
    conteos = [0] * N_ACCIONES
    for _ in range(700):
        a = agente_ql.seleccionar_accion(0, epsilon=1.0)
        conteos[a] += 1
    # Con ε=1.0, todas las acciones deben aparecer al menos una vez
    assert all(c > 0 for c in conteos), f"No todas las acciones aparecen: {conteos}"


def test_seleccion_epsilon_0_es_greedy(agente_ql: TabularRLAgent) -> None:
    """Con ε=0.0, siempre elige argmax."""
    agente_ql.Q[0, :] = 0.0
    agente_ql.Q[0, 3] = 99.0  # Mejor acción = 3
    for _ in range(50):
        a = agente_ql.seleccionar_accion(0, epsilon=0.0)
        assert a == 3, f"Esperaba acción 3, obtuvo {a}"


# ---------------------------------------------------------------------------
# 5. Semi-MDP: descuento γ^k con k>1
# ---------------------------------------------------------------------------

def test_semimdf_descuento_k_mayor_que_1(agente_ql: TabularRLAgent) -> None:
    """
    Con k=1 y k=5, los deltas deben usar γ^k distinto.
    Verificamos que Q cambia más con k=1 (descuento mayor).
    """
    agente_ql.Q[:] = 0.0
    agente_ql.Q[10, 0] = 1.0   # Valor en s'

    # k=1
    q_antes = float(agente_ql.Q[0, 0])
    agente_ql.actualizar(s=0, a=0, R_acc=0.0, s_prime=10, k=1, done=False)
    cambio_k1 = abs(agente_ql.Q[0, 0] - q_antes)

    # Reiniciar
    agente_ql.Q[:] = 0.0
    agente_ql.Q[10, 0] = 1.0
    q_antes = float(agente_ql.Q[0, 0])
    agente_ql.actualizar(s=0, a=0, R_acc=0.0, s_prime=10, k=5, done=False)
    cambio_k5 = abs(agente_ql.Q[0, 0] - q_antes)

    assert cambio_k1 > cambio_k5, (
        f"k=1 debería cambiar más que k=5: Δk1={cambio_k1:.6f}, Δk5={cambio_k5:.6f}"
    )

    # Verificar valor exacto para k=5: 0.1 * (0 + 0.95^5 * 1 - 0)
    agente_ql.Q[:] = 0.0
    agente_ql.Q[10, 0] = 1.0
    agente_ql.actualizar(s=0, a=0, R_acc=0.0, s_prime=10, k=5, done=False)
    expected = 0.1 * (0.95 ** 5) * 1.0
    assert abs(agente_ql.Q[0, 0] - expected) < 1e-10, (
        f"Q[0,0]={agente_ql.Q[0,0]:.8f} ≠ {expected:.8f}"
    )


# ---------------------------------------------------------------------------
# 6. Parameter sharing
# ---------------------------------------------------------------------------

def test_parameter_sharing(agente_ql: TabularRLAgent) -> None:
    """
    Simular que dos "mineros" comparten la misma Tabla Q.
    La actualización desde cualquier minero modifica la tabla compartida.
    """
    agente_ql.Q[:] = 0.0

    # Minero 0 actualiza Q[5, 2]
    agente_ql.actualizar(s=5, a=2, R_acc=3.0, s_prime=50, k=1, done=False)
    q_tras_m0 = float(agente_ql.Q[5, 2])
    assert q_tras_m0 != 0.0, "Q[5,2] debería haber cambiado tras actualización de minero 0"

    # Minero 1 (misma tabla) actualiza Q[5, 2] de nuevo
    agente_ql.actualizar(s=5, a=2, R_acc=3.0, s_prime=50, k=1, done=False)
    q_tras_m1 = float(agente_ql.Q[5, 2])
    assert q_tras_m1 != q_tras_m0, (
        "La segunda actualización (minero 1) debería modificar Q[5,2]"
    )


# ---------------------------------------------------------------------------
# 7. Episodio terminal: done=True, bootstrap=0
# ---------------------------------------------------------------------------

def test_update_estado_terminal(agente_ql: TabularRLAgent) -> None:
    """
    En estado terminal (done=True), el bootstrap debe ser 0 sin importar Q[s'].
    """
    agente_ql.Q[:] = 0.0
    agente_ql.Q[99, :] = 999.0   # Valores altos en s'; deben ignorarse

    agente_ql.actualizar(s=1, a=1, R_acc=10.0, s_prime=99, k=1, done=True)
    expected = 0.1 * 10.0  # δ = 10 + 0 - 0 = 10; actualización = α*δ
    assert abs(agente_ql.Q[1, 1] - expected) < 1e-10, (
        f"Q[1,1]={agente_ql.Q[1,1]:.6f} ≠ {expected:.6f}"
    )


# ---------------------------------------------------------------------------
# 8. SARSA requiere a_prime si not done
# ---------------------------------------------------------------------------

def test_sarsa_requiere_a_prime(agente_sarsa: TabularRLAgent) -> None:
    """SARSA sin a_prime debe lanzar ValueError."""
    with pytest.raises(ValueError, match="a_prime"):
        agente_sarsa.actualizar(
            s=0, a=0, R_acc=1.0, s_prime=1, k=1, done=False, a_prime=None
        )


# ---------------------------------------------------------------------------
# 9. mean_abs_td y reset_metricas
# ---------------------------------------------------------------------------

def test_mean_abs_td_y_reset(agente_ql: TabularRLAgent) -> None:
    """mean_abs_td() devuelve la media correcta y reset_metricas() la limpia."""
    agente_ql.Q[:] = 0.0
    # Tres actualizaciones con δ conocidos (Q=0, R_acc=1.0, bootstrap=0, k=1)
    # δ = 1.0 + 0.95*0 - 0 = 1.0 cada vez (Q cambia entre ellas)
    agente_ql.reset_metricas()
    for _ in range(3):
        agente_ql.actualizar(s=200, a=0, R_acc=1.0, s_prime=201, k=1, done=True)

    td = agente_ql.mean_abs_td()
    assert td > 0, "mean_abs_td debe ser > 0 tras actualizaciones"

    agente_ql.reset_metricas()
    assert agente_ql.mean_abs_td() == 0.0, "Tras reset_metricas debe ser 0"


# ---------------------------------------------------------------------------
# 10. Persistencia: guardar y cargar
# ---------------------------------------------------------------------------

def test_guardar_y_cargar(tmp_path: Path, agente_ql: TabularRLAgent) -> None:
    """guardar() y cargar() deben preservar la Tabla Q exactamente."""
    agente_ql.Q[42, 3] = 7.77
    agente_ql.guardar(tmp_path / "brain", brain_id="test", run_id="run0", episodio=100)

    nuevo = TabularRLAgent(algorithm="q_learning", seed=0)
    nuevo.cargar(tmp_path / "brain")
    assert abs(nuevo.Q[42, 3] - 7.77) < 1e-10, "La Tabla Q no se preservó al guardar/cargar"
