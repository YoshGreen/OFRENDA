# El Tío de la Mina — Aprendizaje por Refuerzo 3D

Videojuego 3D de terror en navegador basado en la leyenda boliviana de **El Tío de la Mina** (Cerro Rico de Potosí), donde una cuadrilla de mineros controlada por **Aprendizaje por Refuerzo tabular** (**Q-Learning** y **SARSA**) explora un socavón de `24×24` celdas buscando plata y oro, gestionando su peso, batería y ofrendas (*ch'alla*) para escapar con vida de El Tío.

Proyecto universitario de **Machine Learning (Aprendizaje por Refuerzo)**. Toda la analítica experimental vive fuera del juego en `bitacora/`; el juego en navegador es puramente inmersivo.

---

## Fundamento de Aprendizaje por Refuerzo

- **Semi-MDP discreto multi-agente:** los mineros cargados sufren enfriamiento por peso (`k ∈ {1, 2, 3}` turnos por casilla) y actualizan su Tabla Q con descuento semi-MDP $\gamma^k$.
- **Q-Learning (*off-policy*) vs. SARSA (*on-policy*):** aprendizaje tabular puro en NumPy (`5.184` estados discretos × `7` macro-acciones de rumbo/decisión) con *parameter sharing* por cuadrilla y decaimiento lineal de $\varepsilon$.
- **Recompensa diferida:** la recompensa principal del botín se entrega únicamente al cruzar la Bocamina con vida, evitando el *exploit* de "morir rico".
- **Dos métricas separadas:** *Recompensa RL* (interna para aprendizaje) y *Puntuación en Bs* (visible al jugador).

---

## Arquitectura

- **Backend autoritativo (`backend/`):** Python 3.11+, FastAPI, WebSockets (`/ws/game`), NumPy. Ejecuta el entorno discreto `MinaEnv`, la FSM probabilística de El Tío (`tio_fsm.py`) y los agentes tabulares (`rl_agents.py`).
- **Frontend 3D (`frontend/`):** HTML5, CSS3, ES Modules sin paso de *build*, **Three.js `0.160.0`** (`InstancedMesh` procedural, sin assets `.glb` ni texturas externas) y **Web Audio API** procedural (`audio_procedural.js`).
- **Bitácora externa (`bitacora/`):** registro reproducible de corridas (`RunLogger`), manifiestos, métricas CSV, especificaciones Vega-Lite v5, ablaciones y replays JSONL.

---

## Instalación

```bash
# Clonar y entrar al repositorio
cd el-tio-de-la-mina-rl-docs

# Crear entorno virtual (Windows PowerShell)
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# En Linux/macOS:
# python3 -m venv .venv && source .venv/bin/activate

# Instalar dependencias
pip install -r backend/requirements.txt
```

---

## Comandos principales

### 1. Jugar en el navegador
```bash
uvicorn backend.server:app --reload --host 0.0.0.0 --port 8000
```
Abrir `http://localhost:8000` (el visor 2D de desarrollo está en `/dev/debug_2d.html`).

### 2. Entrenar un cerebro (CLI offline)
```bash
# Q-Learning (Cuadrilla Audaz)
python -m backend.train --algorithm q_learning --episodes 5000 --gamma 0.95 --alpha 0.1 --seed 42 --name audaz

# SARSA (Cuadrilla Prudente)
python -m backend.train --algorithm sarsa --episodes 5000 --gamma 0.95 --alpha 0.1 --seed 7 --name prudente
```

### 3. Ejecutar lotes de experimentos y ablaciones
```bash
# Todos los lotes (Q vs SARSA, γ=0.2 vs 0.95, con/sin altares, generalización a mapas no vistos)
python -m tools.experimentos --lote all --episodes 2000

# Solo comparativa Q-Learning vs SARSA
python -m tools.experimentos --lote q_vs_sarsa --episodes 1000 --seeds 42 7 13 99 123
```
Los reportes comparativos CSV y Markdown se guardan en `bitacora/experimentos/`.

### 4. Exportar una corrida para análisis externo
```bash
python -m tools.exportar_corrida <run_id>
```
Genera `bitacora/export/<run_id>.zip`.

### 5. Ejecutar pruebas
```bash
pytest -v
```

---

## Modos de juego

| Modo | Descripción |
| :--- | :--- |
| **Modo A — Observar la Cuadrilla** | 1–3 mineros IA con cámaras libres (`0`, `1–3`, `T`, `Tab`, `C`) y control de velocidad (`+`/`-`). |
| **Modo B — Entrar a la Mina** | Controlas al Minero 1 en primera persona (`WASD`, `E` ofrendar, `F` linterna, `Q` soltar) junto a compañeros IA. |
| **Modo C — Ser El Tío** | Controlas al demonio en primera persona (`WASD`, `Shift` embestida, `R` rugido, `G` oscuridad) contra mineros IA. |
| **Modo D — Duelo de Cerebros** | 2 cuadrillas (4 mineros: Cuadrilla A vs. Cuadrilla B) compitiendo en la misma mina y con el mismo Tío. |
| **Replay de Expedición** | Reproduce partidas grabadas en `bitacora/replays/` con cámaras libres y control de velocidad. |

---

## Mapa de documentación

| Documento | Contenido |
| :--- | :--- |
| [`AGENTS.md`](AGENTS.md) | Principios no negociables, stack, convenciones y protocolo de trabajo |
| [`docs/01_VISION_Y_REGLAS_DEL_JUEGO.md`](docs/01_VISION_Y_REGLAS_DEL_JUEGO.md) | Leyenda, reglas del socavón, botín, carga, ofrenda y puntuación |
| [`docs/02_ESPECIFICACION_RL.md`](docs/02_ESPECIFICACION_RL.md) | MDP/semi-MDP, codificación de estados, recompensas, FSM del Tío y protocolo WS |
| [`docs/03_ESPECIFICACION_3D_Y_PERSONAJES.md`](docs/03_ESPECIFICACION_3D_Y_PERSONAJES.md) | Mundo 3D procedural, rigs de mineros y El Tío, cámaras y sistema de terror |
| [`docs/04_MENU_Y_MODOS_DE_JUEGO.md`](docs/04_MENU_Y_MODOS_DE_JUEGO.md) | Pantallas, flujos de navegación, controles y modos A–D |
| [`docs/05_BITACORA_Y_REGISTRO.md`](docs/05_BITACORA_Y_REGISTRO.md) | Estructura de `bitacora/`, `RunLogger`, métricas, Vega-Lite y herramientas |
| [`docs/06_PLAN_Y_PROMPTS.md`](docs/06_PLAN_Y_PROMPTS.md) | Plan de implementación por fases (Fases 0–9) y criterios de aceptación |
| [`bitacora/DIARIO_DESARROLLO.md`](bitacora/DIARIO_DESARROLLO.md) | Diario cronológico de desarrollo y decisiones de cada fase |
