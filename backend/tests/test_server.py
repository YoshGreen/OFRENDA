"""
backend/tests/test_server.py — Tests de integración del servidor FastAPI.

Verifica:
- GET /api/config devuelve constantes válidas
- GET /api/map devuelve mapa correcto (con y sin semilla)
- GET /api/brains devuelve lista (vacía o con entradas)
- WS /ws/game: sesión observer, human y tio arrancan sin errores
  y emiten al menos un frame válido.

Usa TestClient de starlette (incluido en fastapi) para evitar levantar
un servidor real.

Nota: los tests de WebSocket usan el cliente síncrono de starlette
(with_websocket / TestClient) que sí funciona con asyncio-based handlers.
"""
from __future__ import annotations

import json
import pytest
from fastapi.testclient import TestClient

from backend.server import app

# ---------------------------------------------------------------------------
# Fixture: cliente de test
# ---------------------------------------------------------------------------

@pytest.fixture(scope="module")
def client() -> TestClient:
    return TestClient(app)


# ---------------------------------------------------------------------------
# REST: /api/config
# ---------------------------------------------------------------------------

class TestApiConfig:
    def test_status_ok(self, client: TestClient) -> None:
        r = client.get("/api/config")
        assert r.status_code == 200

    def test_claves_obligatorias(self, client: TestClient) -> None:
        data = client.get("/api/config").json()
        for clave in ("tile_size", "wall_height", "filas", "cols",
                      "max_steps", "tick_ms_default", "dificultades", "config_hash"):
            assert clave in data, f"Falta clave: {clave}"

    def test_valores_sensatos(self, client: TestClient) -> None:
        data = client.get("/api/config").json()
        assert data["filas"] == 24
        assert data["cols"]  == 24
        assert data["tile_size"] == pytest.approx(2.0)
        assert data["wall_height"] == pytest.approx(4.2)
        assert data["max_steps"] > 0
        assert data["tick_ms_default"] > 0

    def test_dificultades_presentes(self, client: TestClient) -> None:
        difs = client.get("/api/config").json()["dificultades"]
        assert isinstance(difs, dict)
        assert len(difs) >= 1
        for nombre, info in difs.items():
            assert "ofrenda_duracion" in info


# ---------------------------------------------------------------------------
# REST: /api/map
# ---------------------------------------------------------------------------

class TestApiMap:
    def test_mapa_base(self, client: TestClient) -> None:
        r = client.get("/api/map")
        assert r.status_code == 200
        data = r.json()
        assert data["rows"] == 24
        assert data["cols"] == 24
        assert len(data["grid"]) == 24
        assert len(data["grid"][0]) == 24

    def test_bocamina_presente(self, client: TestClient) -> None:
        data = client.get("/api/map").json()
        assert len(data["bocamina"]) == 2  # [fila, col]

    def test_altares_y_vetas(self, client: TestClient) -> None:
        data = client.get("/api/map").json()
        assert len(data["altares"]) >= 2
        assert len(data["silver"]) >= 6
        assert len(data["gold"]) >= 4

    def test_mapa_con_seed(self, client: TestClient) -> None:
        r = client.get("/api/map?seed=99")
        assert r.status_code == 200
        data = r.json()
        assert data["rows"] == 24
        # Mapa con semilla puede diferir del base en vetas
        assert len(data["grid"]) == 24

    def test_seed_determinista(self, client: TestClient) -> None:
        a = client.get("/api/map?seed=7").json()["grid"]
        b = client.get("/api/map?seed=7").json()["grid"]
        assert a == b


# ---------------------------------------------------------------------------
# REST: /api/brains
# ---------------------------------------------------------------------------

class TestApiBrains:
    def test_status_ok(self, client: TestClient) -> None:
        r = client.get("/api/brains")
        assert r.status_code == 200

    def test_estructura(self, client: TestClient) -> None:
        data = client.get("/api/brains").json()
        assert "brains" in data
        assert isinstance(data["brains"], list)
        # Si hay cerebros, verificar campos
        for b in data["brains"]:
            for campo in ("id", "name", "algorithm", "level"):
                assert campo in b, f"Falta campo '{campo}' en brain"


# ---------------------------------------------------------------------------
# WebSocket: /ws/game
# ---------------------------------------------------------------------------

def _ws_start_y_obtener_frame(
    client: TestClient,
    mode: str,
    num_miners: int = 1,
    seed: int = 42,
    max_frames: int = 3,
) -> dict:
    """
    Abre WS, envía start, espera hasta max_frames mensajes y devuelve el último.
    """
    brains_dict = {"cuadrilla_a": ""}
    if mode == "duel":
        brains_dict["cuadrilla_b"] = ""
    with client.websocket_connect("/ws/game") as ws:
        ws.send_text(json.dumps({
            "cmd": "start",
            "mode": mode,
            "brains": brains_dict,
            "num_miners": num_miners,
            "seed": seed,
            "difficulty": "normal",
            "tick_ms": 450,
            "human_slot": 0,
            "debug": False,
            "speed": 8.0,  # 8× para que los frames lleguen rápido en el test
        }))
        frame = None
        for _ in range(max_frames):
            try:
                raw = ws.receive_text()
                frame = json.loads(raw)
            except Exception:
                break
        ws.send_text(json.dumps({"cmd": "quit"}))
    return frame or {}


class TestWebSocket:
    def test_observer_emite_frame(self, client: TestClient) -> None:
        frame = _ws_start_y_obtener_frame(client, "observer", num_miners=1)
        assert "turn" in frame, "Frame no tiene clave 'turn'"
        assert "miners" in frame
        assert "tio" in frame

    def test_frame_estructura_completa(self, client: TestClient) -> None:
        frame = _ws_start_y_obtener_frame(client, "observer", num_miners=1)
        for clave in ("turn", "done", "result", "offering_turns",
                      "miners", "tio", "remaining_silver",
                      "remaining_gold", "dropped_loot", "events"):
            assert clave in frame, f"Falta clave '{clave}' en frame"

    def test_minero_campos(self, client: TestClient) -> None:
        frame = _ws_start_y_obtener_frame(client, "observer", num_miners=1)
        assert len(frame["miners"]) == 1
        m = frame["miners"][0]
        for campo in ("id", "row", "col", "alive", "escaped",
                      "silver", "gold", "load_level", "move_cooldown",
                      "battery", "light_on", "score_bs", "visual_ticks"):
            assert campo in m, f"Falta campo '{campo}' en minero"

    def test_tio_campos(self, client: TestClient) -> None:
        frame = _ws_start_y_obtener_frame(client, "observer", num_miners=1)
        tio = frame["tio"]
        for campo in ("row", "col", "mode", "charge_cd"):
            assert campo in tio, f"Falta campo '{campo}' en tio"

    def test_modo_human_sin_input_no_falla(self, client: TestClient) -> None:
        """El modo human sin input del humano no debe lanzar errores."""
        frame = _ws_start_y_obtener_frame(client, "human", num_miners=1)
        assert "turn" in frame

    def test_modo_tio_sin_input_no_falla(self, client: TestClient) -> None:
        """El modo tio sin comandos del humano no debe lanzar errores."""
        frame = _ws_start_y_obtener_frame(client, "tio", num_miners=1)
        assert "turn" in frame

    def test_pausa_y_resume(self, client: TestClient) -> None:
        """Enviar pause/resume no rompe la sesión."""
        with client.websocket_connect("/ws/game") as ws:
            ws.send_text(json.dumps({
                "cmd": "start", "mode": "observer",
                "brains": {}, "num_miners": 1, "seed": 42,
                "difficulty": "normal", "tick_ms": 450, "speed": 1.0,
            }))
            # Recibir un frame
            raw = ws.receive_text()
            frame = json.loads(raw)
            assert "turn" in frame
            # Pausar
            ws.send_text(json.dumps({"cmd": "pause"}))
            # Reanudar
            ws.send_text(json.dumps({"cmd": "resume"}))
            # Recibir otro frame
            raw2 = ws.receive_text()
            frame2 = json.loads(raw2)
            assert "turn" in frame2
            ws.send_text(json.dumps({"cmd": "quit"}))

    def test_set_speed(self, client: TestClient) -> None:
        """set_speed no rompe la sesión."""
        with client.websocket_connect("/ws/game") as ws:
            ws.send_text(json.dumps({
                "cmd": "start", "mode": "observer",
                "brains": {}, "num_miners": 1, "seed": 42,
                "difficulty": "normal", "tick_ms": 450, "speed": 1.0,
            }))
            ws.receive_text()   # primer frame
            ws.send_text(json.dumps({"cmd": "set_speed", "speed": 4.0}))
            raw = ws.receive_text()
            frame = json.loads(raw)
            assert "turn" in frame
            ws.send_text(json.dumps({"cmd": "quit"}))


# ---------------------------------------------------------------------------
# Modo D — Duelo de Cerebros
# ---------------------------------------------------------------------------

class TestModoDuel:
    """Tests del modo duel: 4 mineros, 2 cuadrillas, campo cuadrilla en frame."""

    def _frame_duel(self, client: TestClient, seed: int = 42) -> dict:
        """Abre WS en modo duel y devuelve el primer frame."""
        with client.websocket_connect("/ws/game") as ws:
            ws.send_text(json.dumps({
                "cmd": "start",
                "mode": "duel",
                "brains": {"cuadrilla_a": "", "cuadrilla_b": ""},
                "num_miners": 4,   # el backend lo fuerza a 4 igualmente
                "seed": seed,
                "difficulty": "normal",
                "tick_ms": 450,
                "speed": 8.0,
            }))
            raw = ws.receive_text()
            ws.send_text(json.dumps({"cmd": "quit"}))
        return json.loads(raw)

    def test_duel_emite_frame(self, client: TestClient) -> None:
        frame = self._frame_duel(client)
        assert "turn" in frame
        assert "miners" in frame

    def test_duel_cuatro_mineros(self, client: TestClient) -> None:
        """El modo duel siempre envía exactamente 4 mineros."""
        frame = self._frame_duel(client)
        assert len(frame["miners"]) == 4, (
            f"Se esperaban 4 mineros en modo duel, llegaron {len(frame['miners'])}"
        )

    def test_duel_campo_cuadrilla(self, client: TestClient) -> None:
        """Cada minero del frame de duelo lleva el campo 'cuadrilla'."""
        frame = self._frame_duel(client)
        for m in frame["miners"]:
            assert "cuadrilla" in m, (
                f"Minero id={m.get('id')} no tiene campo 'cuadrilla'"
            )

    def test_duel_cuadrillas_correctas(self, client: TestClient) -> None:
        """Mineros 0-1 → cuadrilla_a, mineros 2-3 → cuadrilla_b."""
        frame = self._frame_duel(client)
        miners = sorted(frame["miners"], key=lambda m: m["id"])
        assert miners[0]["cuadrilla"] == "a"
        assert miners[1]["cuadrilla"] == "a"
        assert miners[2]["cuadrilla"] == "b"
        assert miners[3]["cuadrilla"] == "b"

    def test_duel_determinismo(self, client: TestClient) -> None:
        """La misma semilla produce el mismo primer frame en modo duel."""
        f1 = self._frame_duel(client, seed=7)
        f2 = self._frame_duel(client, seed=7)
        assert f1["miners"][0]["row"] == f2["miners"][0]["row"]
        assert f1["miners"][0]["col"] == f2["miners"][0]["col"]


# ---------------------------------------------------------------------------
# Modo Replay
# ---------------------------------------------------------------------------

class TestModoReplay:
    """Tests para GET /api/replays y reproducción vía WS /ws/game."""

    def test_api_replays_ok(self, client: TestClient) -> None:
        r = client.get("/api/replays")
        assert r.status_code == 200
        data = r.json()
        assert "replays" in data
        assert isinstance(data["replays"], list)

    def test_replay_ws_reproduce_frames(self, client: TestClient) -> None:
        from pathlib import Path
        replays_dir = Path(__file__).resolve().parent.parent.parent / "bitacora" / "replays"
        replays_dir.mkdir(parents=True, exist_ok=True)
        temp_file = replays_dir / "_test_replay_tmp.jsonl"
        frames_prueba = [
            {
                "turn": 1, "done": False, "result": None, "offering_turns": 0,
                "miners": [{"id": 0, "row": 1, "col": 1, "alive": True, "escaped": False}],
                "tio": {"row": 10, "col": 10, "mode": "PATRULLANDO", "charge_cd": 0},
                "remaining_silver": [], "remaining_gold": [], "dropped_loot": [], "events": [],
            },
            {
                "turn": 2, "done": True, "result": "victoria", "offering_turns": 0,
                "miners": [{"id": 0, "row": 1, "col": 2, "alive": True, "escaped": True}],
                "tio": {"row": 10, "col": 10, "mode": "PATRULLANDO", "charge_cd": 0},
                "remaining_silver": [], "remaining_gold": [], "dropped_loot": [], "events": ["miner_escaped"],
            },
        ]
        temp_file.write_text("\n".join(json.dumps(f) for f in frames_prueba) + "\n", encoding="utf-8")
        try:
            # Verificar listado en /api/replays
            r = client.get("/api/replays")
            assert r.status_code == 200
            paths = [item["path"] for item in r.json()["replays"]]
            assert "replays/_test_replay_tmp.jsonl" in paths

            # Reproducir por WS
            with client.websocket_connect("/ws/game") as ws:
                ws.send_text(json.dumps({
                    "cmd": "start",
                    "mode": "replay",
                    "replay_path": "replays/_test_replay_tmp.jsonl",
                    "speed": 8.0,
                }))
                f1 = json.loads(ws.receive_text())
                f2 = json.loads(ws.receive_text())
                assert f1["turn"] == 1
                assert f1["done"] is False
                assert f2["turn"] == 2
                assert f2["done"] is True
                assert f2["result"] == "victoria"
        finally:
            if temp_file.exists():
                temp_file.unlink()

    def test_replay_path_traversal_bloqueado(self, client: TestClient) -> None:
        """Intentar leer fuera de bitacora/ no debe exponer archivos."""
        with client.websocket_connect("/ws/game") as ws:
            ws.send_text(json.dumps({
                "cmd": "start",
                "mode": "replay",
                "replay_path": "../backend/config.py",
                "speed": 8.0,
            }))
            frame = json.loads(ws.receive_text())
            assert frame["done"] is True
            assert frame["result"] == "replay_no_encontrado"


# ---------------------------------------------------------------------------
# Ofrenda: salida opuesta, Supay ofendido y controles libres
# ---------------------------------------------------------------------------

class TestOfrendaYControles:
    """Tests para salida en (22,22), step_dir humano, modo Supay libre y ofensa."""

    def test_salida_en_extremo_opuesto(self, client: TestClient) -> None:
        frame = _ws_start_y_obtener_frame(client, "observer", num_miners=1, max_frames=1)
        assert frame.get("salida") == [22, 22]

    def test_human_step_dir_este_y_quieto(self, client: TestClient) -> None:
        """En modo human, step_dir mueve en la dirección pedida y sin input espera quieto."""
        with client.websocket_connect("/ws/game") as ws:
            ws.send_text(json.dumps({
                "cmd": "start", "mode": "human",
                "brains": {"cuadrilla_a": ""}, "num_miners": 1, "seed": 42,
                "tick_ms": 300, "speed": 8.0, "record_replay": False,
            }))
            # Frame 1 (sin input)
            f1 = json.loads(ws.receive_text())
            r1, c1 = f1["miners"][0]["row"], f1["miners"][0]["col"]
            # Enviar paso al Este (en (1,1), (1,2) es pasillo)
            ws.send_text(json.dumps({"cmd": "input", "action": {"type": "step_dir", "dir": "E"}}))
            moved = False
            for _ in range(5):
                f = json.loads(ws.receive_text())
                if f["miners"][0]["col"] == c1 + 1 and f["miners"][0]["row"] == r1:
                    moved = True
                    break
            ws.send_text(json.dumps({"cmd": "quit"}))
            assert moved, f"El minero humano no avanzó al Este desde ({r1},{c1})"

    def test_supay_humano_movimiento_libre(self, client: TestClient) -> None:
        """En modo tio (Supay), sin input se queda quieto y con step_dir se mueve."""
        with client.websocket_connect("/ws/game") as ws:
            ws.send_text(json.dumps({
                "cmd": "start", "mode": "tio",
                "brains": {"cuadrilla_a": ""}, "num_miners": 1, "seed": 42,
                "tick_ms": 300, "speed": 8.0, "record_replay": False,
            }))
            f1 = json.loads(ws.receive_text())
            tr1, tc1 = f1["tio"]["row"], f1["tio"]["col"]
            f2 = json.loads(ws.receive_text())
            assert (f2["tio"]["row"], f2["tio"]["col"]) == (tr1, tc1)

            # En (17,10), Este (17,11) y Oeste (17,9) son pasillo
            ws.send_text(json.dumps({"cmd": "input", "action": {"type": "step_dir", "dir": "E"}}))
            moved = False
            for _ in range(5):
                f = json.loads(ws.receive_text())
                if (f["tio"]["row"], f["tio"]["col"]) == (tr1, tc1 + 1):
                    moved = True
                    break
            ws.send_text(json.dumps({"cmd": "quit"}))
            assert moved, f"El Supay humano no se movió al Este desde ({tr1},{tc1})"

    def test_supay_se_ofende_sin_ofrenda(self) -> None:
        """Tras 25 turnos sin ofrenda (con ofrenda_obligatoria=True), supay_ofendido=True."""
        from backend.mina_env import MinaEnv, PASO_ESTE
        env = MinaEnv(seed=42, num_mineros=1, salida=(22, 22), ofrenda_obligatoria=True)
        env.reset(seed=42)
        ofendido_en = None
        for t in range(1, 30):
            _, _, done, info = env.step({0: None})
            if env._supay_ofendido:
                ofendido_en = t
                break
            if done:
                break
        assert ofendido_en == 25, f"Se esperaba supay_ofendido en turno 25, ocurrió en {ofendido_en}"
