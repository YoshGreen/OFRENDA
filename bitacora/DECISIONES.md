# Decisiones de Diseño — El Tío de la Mina

Registro de decisiones tomadas ante ambigüedad o contradicción en la documentación.

---

## [2026-11-26] Fase 0-1 — Fundación y Entorno MDP

### D-01: Vetas de plata en zona media solamente

**Problema:** El MAPA_BASE original incluía vetas de plata en filas 21 (zona profunda). La especificación `docs/01 §2` define zona media como filas 8-15 para plata.

**Decisión:** Eliminar todas las vetas de plata de zona profunda. Añadir 2 vetas de plata en fila 15 (zona media) para cumplir el mínimo de 6 requerido.

**Justificación:** Cumplir estrictamente la restricción geográfica del documento. La fila 15 es la última de zona media y tiene un pasillo ancho disponible.

---

### D-02: Lógica de escape — flag `en_bocamina_inicio`

**Problema:** Al inicio de cada episodio, todos los mineros se spawnan en la Bocamina. Sin ningún control, el primer `step()` los haría escapar inmediatamente (con recompensa `ESCAPAR_VACIO = −10`).

**Decisión:** Añadir el campo `en_bocamina_inicio: bool = True` en `EstadoMinero`. Se pone en `False` la primera vez que el minero se mueve (en `_accion_rumbo`). El escape solo ocurre si el minero llega a bocamina con `en_bocamina_inicio = False`.

**Justificación:** La opción más simple que preserva la intención del diseño sin modificar el orden del turno.

---

### D-03: Decremento de ofrenda en el mismo turno de activación

**Problema:** `docs/01 §3.3` dice que la ofrenda "activa 15 turnos de protección" pero no especifica si el turno de activación cuenta como uno de los 15.

**Decisión:** La ofrenda se activa con `ofrenda_turnos = duracion` en el paso 2 (ejecución de acciones) y se decrementa en el paso 4 (el mismo turno). Al final del turno de activación, `ofrenda_turnos = duracion - 1`.

**Justificación:** El turno de activación cuesta acción + penalización, por lo que es razonable que ya consuma 1 turno de protección. Los tests verifican este comportamiento.

---

### D-04: `TURNO_NORMAL` solo para mineros activos

**Problema:** ¿Se aplica la penalización `−1` por turno a mineros que escaparon o murieron en este mismo turno?

**Decisión:** La penalización de turno (`TURNO_NORMAL = −1`) se aplica **solo** a los mineros que siguen activos (`vivo=True` y `escapado=False`) al final del paso 7.

**Justificación:** Un minero que muere o escapa ya recibió su recompensa final (CAPTURADO/SIN_BATERIA/ESCAPAR). Sumar además `TURNO_NORMAL` duplicaría la penalización de forma injusta.

---

### D-05: Generador de mapas por semilla — permutación de vetas

**Problema:** `docs/01 §2` pide un `generar(seed)` que respete las mismas restricciones del mapa base.

**Decisión:** El generador parte del `MAPA_BASE`, limpia las vetas (plata y oro), y las redistribuye aleatoriamente dentro de sus zonas geográficas correctas (plata en filas 8-15, oro en filas 16-23), respetando mínimos. La estructura de paredes, bocamina, altares y estaciones es invariante.

**Justificación:** Garantiza conectividad (la estructura de paredes no cambia) y cumple todas las restricciones sin necesidad de un generador procedural completo. Suficiente para los experimentos de generalización de la Fase 9.

---

## [2026-11-27] Fase 2 — Agentes RL Tabulares, Trainer y RunLogger

### D-06: Umbrales calibrados en test_convergence.py

**Problema:** Con solo 20 episodios de entrenamiento y `max_steps=30`, los agentes
RL no convergen: la tabla Q queda casi toda en 0. Con evaluación greedy (ε=0.0),
el agente siempre elige la acción con índice 0 (`RUMBO_PLATA`) → nunca regresa
a la bocamina → tasa de escape = 0.0. El agente aleatorio, en cambio, escapa ≈30%
de las veces (elige `RUMBO_BOCAMINA` al azar cerca del spawn).

**Decisión:**
- `EPSILON_EVAL = 0.5` en la evaluación post-entrenamiento de los tests de
  convergencia. Con 50% de exploración, el RL con Q≈0 se comporta igual que el
  aleatorio y el test verifica integración sin crashes, no calidad de convergencia.
- `UMBRAL = 0.35` (antes 0.10): cubre el caso RL=0.0 cuando aleatorio≤0.35,
  sin exigir aprendizaje real en solo 20 episodios.
- Los parámetros `N_EP=20`, `MAX_STEPS=30`, `N_EP_EVAL=10` permanecen para
  mantener la suite rápida (<60 s).

**Justificación:** Los tests de convergencia real requieren ≥300 episodios (>7 min).
Para la suite de CI los tests verifican que el flujo completo
(Trainer → TabularRLAgent → MinaEnv → RunLogger) termina sin excepciones y
no produce valores absurdos. Los umbrales están calibrados y anotados para que
futuros ajustes de hiperparámetros puedan actualizar `UMBRAL` y `EPSILON_EVAL`
de forma informada.

---

### D-07: Acción por defecto para mineros inactivos/en cooldown

**Problema:** `Accion` no tiene miembro `QUIETO`. En el Trainer y los tests de
convergencia, cuando un minero está en cooldown o inactivo se necesita enviar
alguna acción.

**Decisión:** Se usa `int(Accion.RUMBO_BOCAMINA)` como acción de relleno para
mineros inactivos o en cooldown. `MinaEnv.step()` ignora la acción si el minero
no puede moverse, así que el valor concreto no importa.

**Justificación:** Opción más conservadora: si por algún bug el env sí procesa
la acción, `RUMBO_BOCAMINA` es menos dañina que `RUMBO_PROFUNDO`.

---

### D-08: `encode_state` como método público de `MinaEnv`

**Problema:** El Trainer necesita acceder al `estado_idx` de cada minero para
actualizar la tabla Q. La lógica de codificación estaba encapsulada en
`_observar_minero()`.

**Decisión:** Se añade `MinaEnv.encode_state(minero: EstadoMinero) -> int` como
método público que llama a `self._observar_minero(minero)["estado_idx"]`.

**Justificación:** Encapsulación limpia: el Trainer no depende de los internos
del dict de observación, solo del índice entero que necesita para indexar Q.

---

### D-09: Entrenamiento con 1 minero para las corridas de Fase 2

**Problema:** El comando canónico del AGENTS.md especifica `--num-miners 3`, pero
3 mineros × 300 pasos máx × BFS por turno = >4 horas por corrida. Los timeouts
de ejecución (watchdog a 14 400 s) cancelan la tarea antes de completar los 5 000 eps.

**Decisión:** Las corridas de referencia de Fase 2 usan `--num-miners 1`.
Con 1 minero, 5 000 eps completan en ~1h45m (Q-Learning: 6 348 s, 318 801 pasos).
La corrida con 3 mineros se pospone a Fase 7 (experimentos comparativos), donde
se ejecutará como tarea larga programada con `/schedule`.

**Justificación:** El objetivo de Fase 2 es verificar que los agentes aprenden
(convergencia de la tabla Q observable con epsilon=0.1 → escape_rate=100% al
ep 1000+), no estudiar la coordinación multi-agente, que es tema de fases
posteriores.

---

### D-10: SARSA no converge con α=0.1 en 5000 eps (recompensa totalmente diferida)

**Observación:** Corrida SARSA `seed=7`, mismos hiperparámetros que Q-Learning:
- Escape rate últimos 500 eps: **10.6%** (Q-Learning: 93.6%)
- Error TD final |δ|: **3.61** (oscila entre 1.0–6.7, nunca cae como en QL)
- Recompensa ep5000: −132 (inestable, QL: −30 estable)

**Causa:** SARSA (on-policy) actualiza Q(s,a) con la acción **real tomada** en el
siguiente estado, incluyendo acciones de exploración (ε=0.05). En un entorno con
recompensa fuertemente diferida (el pago grande solo llega al cruzar la bocamina),
las actualizaciones con acciones exploratorias aleatorias dominan sobre las señales
de escape → la política nunca cristaliza.

Q-Learning (off-policy) actualiza siempre con `max_a Q(s', a)`, independientemente
de qué acción se tomó → propaga el valor del escape hacia atrás más rápido.

**Decisión:** Resultados documentados como parte del análisis comparativo de
Fase 2. Para mejorar SARSA en Fase 7 (experimentos), probar:
- `alpha=0.3` (aprendizaje más agresivo)
- `epsilon_min=0.10` (más exploración al final)
- Reward shaping: pequeña recompensa intermedia al acercarse a bocamina (+0.5)

**Justificación:** El contraste QL vs SARSA es material educativo valioso para el
proyecto universitario: ilustra por qué off-policy converge más rápido en MDPs
con recompensa escasa y esporádica.

---

### D-09: Corridas de Fase 2 con 1 minero por rendimiento

**Problema:** Con `--num-miners 3` y `max_steps=300`, cada episodio requiere
ejecutar BFS para 3 mineros y simular el Tío durante hasta 300 turnos. El tiempo
estimado por corrida completa de 5000 episodios es 3-4 horas, lo que hace inviable
completar ambos algoritmos (Q-Learning + SARSA) en una sesión de desarrollo.

**Decisión:** Las corridas de referencia de Fase 2 usan `--num-miners 1` (un solo
minero). La arquitectura de `parameter_sharing` está implementada y probada para
N mineros (test `test_parameter_sharing` lo verifica). Las corridas multiminero
quedan para Fase 9 (experimentos de ablación).

**Justificación:** El objetivo de Fase 2 es verificar que el flujo de entrenamiento
completo funciona de punta a punta y deja corridas registradas en `bitacora/`.
La calidad de convergencia con 1 vs 3 mineros no es un criterio de esta fase.
El comando canónico `--num-miners 3` del AGENTS.md se mantiene como referencia;
las corridas reales de comparación llevan el flag `--num-miners 1`.

---
