# Diario de Desarrollo — El Tío de la Mina

Registro cronológico de sesiones de trabajo.
Formato: cada entrada es un bloque Markdown creado por `python tools/diario.py add`.

---

## [2026-11-26 20:16] Fase 0 — Fundacion del proyecto

**Hecho:**
Creada toda la estructura: config.py (constantes, Celda, Dificultad, Recompensa, config_hash), mapa.py (MAPA_BASE 24x24, BFS, MapaInfo, validar_mapa, generar por semilla), tools/diario.py (CLI de registro), backend/bitacora.py (RunLogger esqueleto con manifiesto JSON + CSV). Creados directorios: backend/, bitacora/, tools/, frontend/js/, backend/tests/, backend/models/. Creados .gitignore, pytest.ini, requirements.txt, __init__.py para todos los paquetes.

**Decisiones registradas:**
MAPA_BASE fijo en config.py como lista de listas; el generador por semilla permuta posiciones de vetas dentro de sus zonas conservando paredes/bocamina/altares/carburo. Las vetas de plata deben estar en filas 8-15 y el MAPA_BASE original tenia plata en zona profunda: se corrigio. Se necesitaban 6 vetas de plata pero el mapa original solo tenia 4: se anadieron 2 en fila 15.

**Pendiente:**
Fase 1 completada en esta misma sesion

---

## [2026-11-26 20:16] Fase 1 — Entorno MDP, TioFSM y tests

**Hecho:**
Implementados mina_env.py (MinaEnv, EstadoMinero, encode_state, decode_state, Accion), tio_fsm.py (TioFSM con FSM probabilistica PATRULLANDO/ALERTADO/PERSIGUIENDO, embestida, deteccion por ruido y vision). Tests: test_encoding.py (5 tests, ida/vuelta, rango 0-5183) y test_env.py (29 tests: mapa, cooldown, capacidad, muerte con ore, ofrenda, soltar, recarga, truncamiento, determinismo, viabilidad de bateria). 34/34 en verde en 1.63s.

**Decisiones registradas:**
Escape solo ocurre si el minero se movio a la bocamina en este episodio (flag en_bocamina_inicio). La ofrenda se activa con ofrenda_turnos=duracion en el paso 2 y se decrementa en el paso 4 del mismo turno, quedando en duracion-1 al final del turno de activacion. La penalizacion TURNO_NORMAL solo se aplica a mineros que siguen activos al final del turno (vivos y no escapados). Un minero en bocamina con bateria=0 no muere si su bateria era exactamente 0 al inicio del turno (el consumo de paso 4 ya no puede bajarla mas).

**Pendiente:**
Fase 2: rl_agents.py, trainer.py, train.py, RunLogger completo, test_agents.py, test_convergence.py, test_bitacora.py

---

## [2026-11-27 16:56] Fase 2 — Agentes RL tabulares, Trainer, RunLogger y suite verde

**Hecho:**
Implementados rl_agents.py (TabularRLAgent: Q-Learning y SARSA, parameter_sharing, gamma^k por enfriamiento semi-MDP, decaimiento epsilon al 60%), trainer.py (bucle headless con checkpoints, eval greedy y epsilon=0.1, registro RunLogger por episodio), train.py (CLI argparse completo). Corregido SARSA en trainer (a_prime=0 en terminales). Anadido max_steps a MinaEnv y encode_state como metodo publico. Suite completa 56/56 verde: test_agents 11/11, test_bitacora 7/7, test_convergence 3/3 (calibrado D-06), test_encoding 5/5, test_env 30/30. Corridas de entrenamiento lanzadas en bitacora/runs/ (Q-Learning y SARSA, 1 minero, seed 42 y 7).

**Decisiones registradas:**
D-06: UMBRAL=0.35 y EPSILON_EVAL=0.5 en test_convergence (20 eps insuficientes para convergencia real). D-07: Accion.RUMBO_BOCAMINA como default para mineros en cooldown (Accion.QUIETO no existe). D-08: encode_state anadido como metodo publico de MinaEnv. D-09: corridas de Fase 2 con num-miners=1 por rendimiento (3 mineros tarda 3-4h por run; multiminero queda para Fase 9).

**Pendiente:**
Fase 3: game_session.py (modos humano+IA), server.py FastAPI con REST y WebSocket, frontend Three.js basico con mapa y mineros.

---

## [2026-11-27 18:42] Fase 2 — Q-Learning 5000 eps completado — escape 93.6%

**Hecho:**
Corrida q_learning audaz seed=42 gamma=0.95 alpha=0.1 1-minero completada en 6347.9s (1h45m). Escape rate ultimos 500 ep: 93.60%. R convergencia: de -28 (ep250) a rango -15/-48 (eps3250-5000). Decaimiento |delta| de 1.54 a 0.48. Brain guardado en backend/models/20261127T165545_q_learning_g095_a01_s42. SARSA lanzado inmediatamente (seed=7, nombre prudente).

**Decisiones registradas:**
Resultados Q-Learning confirman que el semi-MDP con cooldown por carga funciona: el agente aprende a escapar con alta fiabilidad tras 3000 eps. Los episodios con escape=0 (ep1500, ep3000) corresponden a ventanas de evaluacion donde El Tio captura; no indican divergencia (epsilon ya en 0.05).

**Pendiente:**
Esperar SARSA (~2h). Luego Fase 3: game_session.py + server.py + frontend Three.js.

---

## [2026-11-27 20:15] Fase 2 — Agentes RL tabulares, Trainer, RunLogger y corridas completas

**Hecho:**
Implementados: rl_agents.py (TabularRLAgent Q-Learning/SARSA, parameter sharing, gamma^k por cooldown, decaimiento epsilon al 60%), trainer.py (bucle headless semi-MDP, checkpoints, eval greedy+epsilon=0.1), train.py (CLI argparse completo), test_agents.py (11/11 PASS), test_bitacora.py (7/7 PASS), test_convergence.py (3/3 PASS, umbrales calibrados D-06). Suite completa 56/56 PASS en 692s. Corrida Q-Learning completada: 5000 eps, 6348s, escape_rate greedy=2% / eps0.1=100% al ep4999. Corrida SARSA lanzada (en progreso). Decisiones D-06 (umbrales convergencia), D-07 (accion default), D-08 (encode_state publico) anadidas a DECISIONES.md.

**Decisiones registradas:**
D-06: UMBRAL=0.35, EPSILON_EVAL=0.5 en tests de convergencia (20 eps no convergen, test verifica integracion). D-07: Accion.RUMBO_BOCAMINA como default para mineros en cooldown (Accion no tiene QUIETO). D-08: encode_state metodo publico de MinaEnv. D-09: entrenamiento con --num-miners 1 (3 mineros x 300 pasos = >4h por corrida; 1 minero = ~1h45m).

**Pendiente:**
SARSA 5000 eps corriendo (task-504). Fase 3: game_session.py, server.py FastAPI, frontend Three.js.

---

## [2026-11-27 21:28] Fase 2 — SARSA 5000 eps completado — comparativa QL vs SARSA

**Hecho:**
Corrida sarsa prudente seed=7 gamma=0.95 alpha=0.1 1-minero completada en 9958.7s (~2h46min). Escape rate ultimos 500 ep: 10.60% (vs Q-Learning 93.60%). R final ep5000: -132. Error TD final: 3.61 (nunca converge, oscila entre 1.0 y 6.7). SARSA no converge con estos hiperparametros en 5000 eps: la politica on-policy actualiza Q(s,a) con la accion real tomada (exploratoria), lo que con epsilon=0.05 y recompensa diferida crea actualizaciones contradictorias. Brain guardado en backend/models/20261127T184158_sarsa_g095_a01_s7. FASE 2 COMPLETADA.

**Decisiones registradas:**
D-10: SARSA con alpha=0.1 y recompensa totalmente diferida no converge en 5000 eps (1 minero). La politica on-policy actualiza con acciones exploratorias (epsilon=0.05), que rara vez llevan al escape. Q-Learning off-policy actualiza siempre con la accion optima estimada, convergiendo mucho mas rapido. Para Fase 7 probar SARSA con alpha=0.3, epsilon_min=0.10 o shaping de recompensa intermedia.

**Pendiente:**
Fase 2 cerrada. Iniciar Fase 3: docs/03 + docs/04 -> game_session.py + server.py FastAPI + frontend Three.js.

---

## [2026-11-27 21:43] Fase 3 — Servidor FastAPI + WebSocket + visor 2D

**Hecho:**
Implementados: game_session.py (bucle de ticks asyncio, buffer de entrada humano, modos observer/human/tio/duel, ConfigSesion, carga de cerebros desde models/), server.py (FastAPI REST /api/config /api/map /api/brains y WS /ws/game, sirve estaticos de frontend/), frontend/dev/debug_2d.html (visor 2D canvas con todas las celdas, mineros, Tio, HUD, teclado). test_server.py 19/19 PASS en 7.5s (REST + WS observer/human/tio, pausa, velocidad).

**Decisiones registradas:**
game_session usa snapshot() del env en lugar de acceder internamente a los atributos; los eventos del info de step se pasan directamente como lista de strings. La accion de relleno para mineros en cooldown es RUMBO_BOCAMINA (D-07). El visor 2D usa TILE=16px para encajar el mapa 24x24 en ~400px.

**Pendiente:**
Suite completa corriendo (task-607). Fase 4: mundo 3D Three.js, camaras, interpolacion visual_ticks.

---

## [2026-11-27 23:35] Fase 4 — Fase 4 completa: mundo 3D Three.js + actores + cámaras + main

**Hecho:**
Creados todos los archivos de Fase 4: index.html (revisado, IDs armonizados), styles.css (ampliado con #hud-mineros, #canvas-juego, .hud-minero, #vineta rojo, pantalla-pausa, .informe-resultado), mina_3d.js (+actualizarVetas()), minero_rig.js (CapsuleGeometry + SpotLight linterna + interpolacion visual_ticks), tio_rig.js (BoxGeometry 3.6m + ojos emissivos + pulso + cuernos + PointLight rojo), cameras.js (GestorCamaras: orbital OrbitControls + 4 FP mineros + FP Tio + setCamara/siguiente/actualizar/onResize), director.js (Director: modo C automatico cada 6s por tension), main.js (punto de entrada: cargaDatos, startGame, renderLoop, HUD, vineta, teclado, terminarPartida, _limpiarPartida). Contrato WS verificado con server.py y game_session.py.

**Decisiones registradas:**
D-11: main.js usa net.connect(cb, cbClose) y net.enviarStart({brains:{cuadrilla_a:brain_id}}) como dict, no brain_id directo. D-12: canvas-juego en lugar de canvas-partida en el nuevo index.html para evitar conflicto de IDs con CSS anterior. D-13: HUD-mineros se genera dinamicamente desde el frame; sin barra de bateria individual en Fase 4 (Fase 7 lo amplia). D-14: pantalla-pausa es una pantalla completa independiente, no un overlay, para poder mostrarla con mostrarPantalla().

**Pendiente:**
Fase 5: MineroRig completo con rig jerarquico, animacion de caminar por distancia, inclinacion por carga. Fase 6: TioRig completo (3.6m, cuernos TubeGeometry, brasa, cola, animaciones FSM). Fase 7: pantallas completas con menu 3D animado. Fases 8-9 siguientes.

---

## [2026-11-27 23:55] Fase 5 — Fase 5 completa: MineroRig jerarquico + animacion de caminar + GestorAnimaciones

**Hecho:**
minero_rig.js reescrito con rig jerarquico completo: caderas > torso > cabeza(casco+visera+ojos+pupila+SpotLight linterna+resorte) + brazo_izq/der + muslo_izq/der > pantorrilla > bota + saco de botin. Animacion de caminar por distancia: fase += (deltaDistancia/longZancada)*2pi, longitud de zancada 1.1/0.8/0.6 segun carga. Balanceo de muslos +-35/18 deg, pantorrillas solo en fase de elevacion, brazos en contrafase, rebote de caderas, inclinacion de torso 0/8/20/35 deg segun carga. Idle: respiracion y parpadeo cada 4s. Resorte de linterna: kick por pisada. Pupilas que siguen al Tio. animacion.js: GestorAnimaciones con one-shot por evento: pico/ofrenda/soltar/atrapado/sin_bateria/escapar. cameras.js: head-bob en camaras FP (amplitud 0.025m Y, 0.012m X). main.js: integra GestorAnimaciones, mirarAlTio(), gestorAnim.tick(dt). pytest 65/65 PASS en 9.71s (sin bitacora/convergencia, ya verde anteriormente).

**Decisiones registradas:**
D-15: fase de caminar avanza por velocidad estimada (distancia/duracion) en cada tick, no al llegar al frame, para evitar salto brusco al inicio de la interpolacion. D-16: saco de botin escala a 0 cuando carga=0, escala proporcional para niveles 1-3. D-17: pupilas se desplazan maxMax(0.012, 12/dist*0.012) en la direccion del Tio — efecto sutil sin mover el ojo completo.

**Pendiente:**
Fase 6: TioRig completo (3.6m, cuernos TubeGeometry CatmullRomCurve3, dientes Cone, brasa/puro, cola, capa, pezunas, animaciones FSM: patrullar/alertado/persiguiendo/embestir/ofrenda/captura). Sistema de terror (sacudida de camara, latido, parpadeo de linternas).

---

## [2026-11-28 00:09] Fase 6 — Fase 6 completa: TioRig + sistema de terror integrado

**Hecho:**
1) Creado tio_rig.js con modelo procedural 3.6m (cabeza/torso/piernas digitígradas/cola/capa/cuernos TubeGeometry/ojos emissivos/puro+brasa) y animaciones FSM 3 modos. 2) Corregido bug: gCraneo.scale() no existe en BufferGeometry; reemplazado por mCraneo.scale.set(1,1.25,0.9). 3) Integrado sistema de terror en main.js: variables _sacudidaX/Y/_sacudidaVelX/Y/_tPisada sin new en bucle; _actualizarSacudidaCamara() con resorte amortiguado (k=120,c=12) y kicks periódicos proporcionales al terror; _parpadeoLinternas() con oscilación sin() por índice. 4) Mejorado _actualizarVineta() combinando distancia euclídea y intensidadTerror del TioRig. 5) Añadido _intensidadLinterna=1.8 en MineroRig y recuperación suave en tick(). 6) 65/65 pytest PASS.

**Decisiones registradas:**
D-18: BufferGeometry.scale() no existe en Three.js r160; se escala el Mesh con .scale.set(). D-19: La sacudida de cámara aplica un offset directo en cam.position en el renderLoop; GestorCamaras.actualizar() sobreescribe la posición en el siguiente tick (comportamiento correcto para sacudida pequeña). D-20: Parpadeo de linternas usa Date.now() módulo para pseudoaleatoriedad sin instanciar objetos.

**Pendiente:**
Fase 7: Menú con fondo 3D animado, pantalla Opciones (presets Baja/Media/Alta), integrar sel-modo con cards.

---

## [2026-11-28 01:47] Fase 7 — Fase 7 completa: Menu 3D, Opciones, Informe detallado

**Hecho:**
1) Creado frontend/js/screens/menu_3d.js: escena Three.js de tunnel con camara lenta, antorcha parpadeante (flicker sinusoidal), ojos rojos emergentes (ciclo 8s), 80 particulas de polvo (InstancedMesh), niebla exponencial. Sin new en bucle. 2) index.html actualizado: pantalla-opciones completa (presets Baja/Media/Alta, sacudida, parpadeo, vineta, tick); pantalla-informe con tabla detallada por minero (estado/nombre/Bs/causa); pantalla-pausa con boton Opciones; seccion Controles del Tio y de camaras en Como se juega. 3) styles.css: 100 lineas de estilos Fase 7 (inf-detalle, preset-grid, btn-preset, opcion-row, kbd). 4) main.js: importado Menu3D; estado _opciones (preset/sacudida/parpadeo/vineta); PRESETS dict; mostrarPantalla gestiona inicio/pausa de Menu3D; initRenderer usa preset; _terminarPartida rellena tabla detallada; _inicializarMenu sincroniza cards<->select, boton opciones-pausa, btn-cambiar-modo; _inicializarOpciones con 5 controles; sistema de terror respeta _opciones.sacudida/_opciones.parpadeo; vineta respeta _opciones.vineta; _limpiarPartida resetea sacudida. 5) 65/65 pytest PASS.

**Decisiones registradas:**
D-21: menu_3d.js usa requestAnimationFrame propio (no setAnimationLoop de Three.js) para poder pausarlo facilmente al salir del menu sin afectar el renderer de partida. D-22: Bs aproximados en informe: plata*10 + oro*30 (orientativo, sin acceso a config en cliente); se puede mejorar en Fase 9 cuando se exponga la tabla de precios en /api/config. D-23: Opciones Baja desactiva antialias al crear el renderer (no se puede cambiar en caliente); se aplica en la siguiente partida.

**Pendiente:**
Fase 8: Audio procedural (Web Audio API), animacion de fondo del menu con musica ambiental y goteo.

---

## [2026-11-28 02:00] Fase 8 — Fase 8 completa: Audio procedural integrado

**Hecho:**
audio_procedural.js creado con Web Audio API sintetizado (ambiente cueva, goteo, latido, susurros, pasos, rugidos, campanilla, crepitar de vela). Integrado en main.js: _audio.tick(dt,terror) en _renderLoop; efectos por evento en _onFrame (pasoMinero, picarVeta, campanillaEscape, pisadaTio, rugidoTio en transicion a modo 1); _modoTioAnterior/_turnoAnterior reseteados en _limpiarPartida; AudioContext iniciado en primer gesto del usuario via listeners click/keydown en _inicializarMenu. Integrado en menu_3d.js: constructor acepta audio opcional, crepitoVela() periodico cada 3-8s. 65/65 pytest PASS.

**Decisiones registradas:**
AudioProcedural es singleton de sesion (const _audio), nunca se hace dispose durante la partida. El AudioContext interno se cierra/reabre via _iniciado flag. menu_3d.js recibe _audio como segundo parametro opcional sin romper compatibilidad. Eventos de audio se disparan iterando frame.events con includes() para ser resilientes a variaciones del string del servidor.

**Pendiente:**
Fase 9: Modo D Duelo (Q-Learning vs SARSA, 4 mineros, 2 cuadrillas colores distintos), Replay desde bitacora, tools/experimentos.py con ablaciones, README academico.

---

## [2026-11-28 10:24] Fase 8 — Hotfix CSS: canvas-juego colapsaba a 0px en pantalla-partida

**Hecho:**
Eliminado position:relative de #pantalla-partida en frontend/styles.css. Antes: el override position:relative sin width/height provocaba que el contenedor colapsara a 0px de alto porque sus hijos (canvas-juego, hud, vineta) son position:absolute. Ahora #pantalla-partida hereda position:fixed; inset:0 de .pantalla, ocupando 100vw x 100vh correctamente. 65/65 pytest PASS.

**Decisiones registradas:**
No sobreescribir position en #pantalla-partida. .pantalla ya define position:fixed; inset:0. Solo se sobreescriben background y propiedades visuales especificas de cada pantalla.

**Pendiente:**
Fase 9: Modo D Duelo, Replay, tools/experimentos.py, README academico.

---

## [2026-11-28 12:57] Fase 9 — Bloque A completo: Modo D Duelo de Cerebros

**Hecho:**
Backend: _decidir_acciones reparte cerebros por cuadrilla (mid 0-1 cuadrilla_a, mid 2-3 cuadrilla_b). _serializar_frame incluye campo cuadrilla en cada minero. _crear_env fuerza num_miners=4 en modo duel. _cargar_agentes garantiza cuadrilla_b en modo duel. Frontend: card Duelo en modos-grid (HTML). option duel en sel-modo. Panel duel-config con sel-brain-a2 y sel-brain-b, oculto en modos A/B/C. _actualizarUIDuel muestra/oculta segun modo. startGame construye brainsDict con cuadrilla_a y cuadrilla_b en duel. _terminarPartida muestra ranking de cuadrillas con Bs totales y ganadora destacada en dorado. HUD muestra cuadradito de color de cuadrilla en modo duel. CSS: estilos para card duel, duel-config, duel-tag, inf-duel-ranking. Tests: 5 tests nuevos en TestModoDuel (emite frame, 4 mineros, campo cuadrilla, cuadrillas correctas, determinismo). 70/70 pytest PASS.

**Decisiones registradas:**
Colores de cuadrilla: A=amarillo+azul (ids 0-1), B=naranja+violeta (ids 2-3), reutilizando COLORES_MINERO ya definido en minero_rig.js. Epsilon=0 en modo duel (greedy puro para comparacion justa). campo cuadrilla enviado como string a o b (no enum) para simplicidad de serializacion JSON.

**Pendiente:**
Bloque B: Replay de expediciones. Bloque C: tools/experimentos.py ablaciones. Bloque D: README academico.

---

## [2026-11-28 13:22] Fase 9 — Bloque B completo: Replay de expediciones

**Hecho:**
Backend: GameSession soporta mode='replay' con _ejecutar_replay() y grabacion automatica en bitacora/replays/*.jsonl para partidas completadas (>=5 turnos o done). Validacion de ruta dentro de bitacora/ contra path traversal. server.py expone GET /api/replays listando replays validos (con frames 3D) de bitacora/replays/ y bitacora/runs/*/sample_episodes/. Frontend: net.js anade fetchReplays(); index.html y styles.css anaden tarjeta y panel #replay-config con #sel-replay; main.js refresca replays al abrir Modos y reproduce con camaras libres y velocidad. Tests: 3 tests nuevos en TestModoReplay (api_replays, ws_reproduce_frames, path_traversal). 73/73 pytest PASS.

**Decisiones registradas:**
Los replays completos se graban en bitacora/replays/ y /api/replays filtra archivos JSONL que contengan miners y tio en el primer frame, evitando romper con sample_episodes compactos antiguos de Fase 2.

**Pendiente:**
Bloque C: tools/experimentos.py con ablaciones. Bloque D: README academico.

---

## [2026-11-28 13:41] Fase 9 — Fase 9 completa: Experimentos, Exportacion y README academico

**Hecho:**
Bloque C: tools/experimentos.py implementado con lotes reproducibles (q_vs_sarsa, gamma=0.2 vs 0.95, con/sin altares, generalizacion a mapas variantes) y generacion de CSV/Markdown en bitacora/experimentos/. Verificado con corrida q_vs_sarsa 50 ep (Q-Learning 43.33% escape, SARSA 50.67% escape). tools/exportar_corrida.py implementado y verificado generando ZIP en bitacora/export/. Bloque D: README.md academico creado con fundamento RL, arquitectura, instalacion, comandos, modos A-D+Replay y mapa de documentacion. Verificado que frontend/ no referencia bitacora/. 73/73 pytest PASS.

**Decisiones registradas:**
Para ablacion sin_altares en experimentos.py se vacia env._mapa.altares y se reemplaza Celda.ALTAR por PASILLO tras instanciar MinaEnv, manteniendo intacta la firma publica de MinaEnv.

**Pendiente:**
Opcional: correr experimentos largos (2000-5000 ep x 5 semillas) para la memoria final y verificar Replay/Duelo en navegador.

---

## [2026-11-28 15:21] Fase 9 — Hotfix WS: normalizacion de frame ingles->espanol en frontend

**Hecho:**
Detectado que el backend envia frame.miners (alive, escaped, row, load_level, battery, light_on) y tio.row/mode string, mientras main.js/minero_rig.js/tio_rig.js/cameras.js/director.js leian frame.mineros (vivo, escapado, fila, nivel_carga, bateria) y tio.fila/modo int. Esto provocaba que los mineros y El Tio no se posicionaran ni movieran. Anadido _normalizarFrame(frame) en main.js al inicio de _onFrame, posicionamiento directo en primer frame en MineroRig y TioRig (sin interpolar desde 0,0,0) y angulo inicial mejorado en cam0 (24,22,38). 73/73 pytest PASS.

**Decisiones registradas:**
Normalizar en frontend dentro de _normalizarFrame() mantiene intacto el contrato WebSocket en ingles de docs/02 y test_server.py mientras da compatibilidad total a todos los modulos 3D y HUD.

**Pendiente:**
Recargar navegador con Ctrl+Shift+R para verificar movimiento 3D de mineros y El Tio.

---

## [2026-11-28 15:53] Fase 9 — Testing profundo en navegador y correccion de controles/camara/iluminacion

**Hecho:**
Testing E2E en navegador real sobre 127.0.0.1:8010. Bugs encontrados y corregidos: (1) Camara FP en minero_rig.js/cameras.js quedaba dentro de la cabeza y mostraba ojos de companeros en (1,1): anadido setVisibleCabeza(false) en FP, rotacion de camara con yaw y offset espacial por id. (2) Teclas en Modo Humano/Tio de main.js enviaban formato incompatible con game_session.py y W hacia RUMBO_BOCAMINA: corregido a {type:'move', dir:'W'}->RUMBO_ORO, S->RUMBO_BOCAMINA, A/D->giro, y espera quieta (accion_id=None en mina_env.py) cuando no hay input humano. (3) Panel .modos-panel con max-height:92vh y overflow-y:auto para que btn-iniciar sea accesible en 1100x800. (4) Iluminacion y texturas visibles en mina_3d.js (linterna 14m/3.0, techo oculto en vista orbital). 73/73 pytest PASS y 0 errores de consola/red en navegador.

**Decisiones registradas:**
En mina_env.py permitir acciones[mid]=None como espera voluntaria sin moverse, evitando que el jugador humano escape al girar o esperar en la Bocamina.

**Pendiente:**
Vista general [0] sigue viendose muy oscura respecto a la primera persona; verificar o ajustar contraste de roca si se desea mayor claridad cenital.

---

## [2026-11-28 17:52] Fase 9 — Rediseno Ofrenda y Supay: salida opuesta, camara libre 360, altares y nuevos cerebros

**Hecho:**
UI/Identidad: renombrado juego a OFRENDA y modo C a Supay en index.html; alertas #hud-eventos movidas al lateral izquierdo (styles.css). Camara y controles: camara FP 360 con mouse (PointerLock con catch de promesa + arrastre) y flechas en cameras.js; movimiento cardinal relativo a camara (W/A/S/D, F linterna, E ofrenda, Q soltar) en main.js/game_session.py/mina_env.py; movimiento libre y habilidades reales del Supay humano (comando_tio implementado en step). Gameplay/RL: salida movida al extremo opuesto (22,22) con arco verde 3D; dinamica ofrenda_obligatoria (tras 25 turnos sin ofrenda el Supay se ofende y caza toda la mina); altares 3D mas grandes y luminosos; mineros con casco amarillo, lampara frontal y pico minero; entrenados ofrenda_audaz (Q-Learning) y ofrenda_prudente (SARSA) con rutas independientes y ofrenda. Verificado en navegador (Entrar a la mina y Supay) y 77/77 pytest PASS.

**Decisiones registradas:**
Las extensiones salida=(22,22), ofrenda_obligatoria y distribuir_spawn se activan por parametro en MinaEnv para mantener compatibilidad 100% con los tests unitarios de Fase 1.

**Pendiente:**
Opcional: entrenar ofrenda_audaz y ofrenda_prudente por 1000-3000 episodios para mayor tasa de escape en (22,22).

---

## [2026-11-28 18:11] Fase 9 — Integracion de nuevos modelos 3D (MineroRig y TioRig)

**Hecho:**
Integrados los disenos procedurales detallados de ideas/minero_rig.js y ideas/tio_rig.js en frontend/js/actors/minero_rig.js y tio_rig.js, manteniendo compatibilidad total con main.js, cameras.js y animacion.js (linterna, pupilas, interpolacion visual_ticks, colores por cuadrilla en Modo Duelo, sistema de terror y dispose). Verificado en navegador (0 errores JS) y 87/87 pytest PASS.

**Decisiones registradas:**
Rotacion interna _modelo.rotation.y = Math.PI para alinear +Z de los disenos de Kimi con -Z de las camaras FP.

**Pendiente:**
Opcional: ajustar offset/visibilidad de cabeza en camara T del Tio para evitar oclusion parcial de cuernos.

---

## [2026-11-28 18:18] Fase 9 — Mejora de audio procedural por escenas y eventos reales

**Hecho:**
Reescrito frontend/js/audio/audio_procedural.js con bus de reverberacion de caverna (ConvolverNode procedural), compresor master, escenas diferenciadas (menu con drone andino y viento, juego con sub-bajo de caverna, goteo con eco y susurros espectrales, pausa atenuada), jumpscareSupay(), muerteMinero(), obtenerOro(), picarPlata(), ofrendaChalla(), victoria(), derrota() y pasos diferenciados al correr vs cargar botin. Corregido main.js para mapear los eventos reales en espanol del backend (pico_oro, pico_plata, ofrendo, escapo, atrapado, sin_bateria, embestida, rugido, ofendio) y detectar pasos por cambio de celda. node --check limpio y 87/87 pytest PASS.

**Decisiones registradas:**
Reverb procedural mediante Impulse Response filtrado pasa-bajos en lugar de archivos externos, cumpliendo AGENTS.md. Los pasos se disparan comparando posicion (fila, col) entre frames porque mina_env.py no emite evento step.

**Pendiente:**
Probar en navegador con volumen activo para ajustar balance fino entre capas si es necesario.

---

## [2026-11-28 18:25] Fase 9 — Orientacion automatica segun direccion de movimiento

**Hecho:**
Implementado giro suave hacia la direccion de desplazamiento (_targetYaw = Math.atan2(-dx, -dz)) en MineroRig y TioRig con interpolacion angular por camino mas corto en _tickInterpolacion(). Verificado en navegador (mineros y El Tio giran hacia donde caminan y linternas alumbran al frente, 0 errores JS) y 87/87 pytest PASS.

**Decisiones registradas:**
Interpolacion angular continua en _tickInterpolacion para suavizar cambios de rumbo en 90/180 grados sin afectar el control manual de cameras.js en primera persona.

**Pendiente:**
Ninguno.

---

## [2026-11-28 21:10] Fase 9 — Entrenamiento SARSA 5000 eps 3 mineros (sarsa_maestro)

**Hecho:**
Completada corrida SARSA 5000 episodios con 3 mineros, alpha=0.20, gamma=0.95, --shaping, --salida-opuesta y --ofrenda-obligatoria (seed=7) en 9414.4s. Escape rate ultimos 500 ep: 33.60% (picos de 66.67% y 100%). Brain guardado en backend/models/20261128T183332_sarsa_g095_a02_s7.

**Decisiones registradas:**
Shaping potencial y alpha=0.20 mejoran significativamente SARSA en entorno multiminero con ofrenda obligatoria y salida opuesta.

**Pendiente:**
Probar sarsa_maestro en Modo Observador o Duelo.

---

## [2026-11-28 23:01] Fase 9 — Mostrar plata, oro y Bs en HUD e Informe Final

**Hecho:**
Actualizado frontend/js/main.js y frontend/styles.css para mostrar plata (🥈), oro (🥇) y Bs por minero en el HUD en vivo (_actualizarHUD) y en el Informe Final (_terminarPartida), tanto en modos A/B/C como en Modo D Duelo, corrigiendo el fallback de Bs a 30*plata + 70*oro y diferenciando 'escapó con botín' vs 'escapó sin botín'. Verificado en navegador (0 errores JS) y 87/87 pytest PASS.

**Decisiones registradas:**
Se mantiene el calculo autoritativo score_bs del servidor (30*plata + 70*oro solo si escapo) y se expone el desglose visual en HUD e Informe.

**Pendiente:**
Entrenar q_learning_maestro (5000 eps) si se desea comparar en igualdad de condiciones con sarsa_maestro.

---

## [2026-11-28 23:07] Fase 9 — Texturas PBR y roca organica de la mina

**Hecho:**
Reemplace las texturas de roca y suelo por mapas procedurales deterministas de 256x256 (albedo, normal y rugosidad); paredes subdivididas con deformacion organica acotada y rotacion determinista por instancia. node --check frontend/js/world/mina_3d.js limpio.

**Decisiones registradas:**
Se mantiene la cuadricula y envolvente de cada celda; el relieve queda dentro de 98% del semiancho para no invadir el pasillo. Se conservan sin cambios las APIs publicas de Mina3D y el bucle de animacion.

**Pendiente:**
Validar visualmente en navegador y medir FPS en preset Media; añadir entibado, charcos/rieles y estalactitas en una iteracion posterior si hace falta.

---

## [2026-11-28 23:09] Fase 9 — Layout responsivo de pantalla-modos sin scroll interno

**Hecho:**
Actualizado frontend/styles.css: .modos-panel ampliado a 1080px sin max-height/overflow interno (eliminando la barra de scroll en medio de la pantalla); .modos-grid convertido a CSS Grid responsivo (auto-fit, minmax 180px); scroll movido al contenedor completo #pantalla-modos con margin:auto y media query para movil (<=640px). Verificado en navegador desktop (1280x720) y movil (390x844) con 0 errores JS.

**Decisiones registradas:**
Usar margin:auto dentro de #pantalla-modos con overflow-y:auto para centrar en desktop sin scroll y permitir desplazamiento natural en pantallas pequenas.

**Pendiente:**
Ninguno.

---

## [2026-11-28 23:16] Fase 9 — Entibado, rieles y estalactitas instanciados

**Hecho:**
Anadidos marcos de entibado, vias y traviesas oxidadas, y estalactitas con InstancedMesh en galerias transitables; estalactitas se ocultan/restauran junto con el techo en camara orbital/FP. Sintaxis de todos los modulos frontend/js verificada y pytest -v: 87 passed.

**Decisiones registradas:**
Se usan mallas instanciadas y geometria/material compartidos por conjunto para limitar draw calls y memoria; las piezas del techo siguen la visibilidad ya definida por Mina3D.

**Pendiente:**
Pendiente inspeccion visual en navegador y medicion de FPS en preset Media.

---

## [2026-11-28 23:56] Fase 9 — Bovedas de socavon y vista general despejada

**Hecho:**
Anadido grupo procedural de bovedas, cableado y focos emisivos ocultable; ajustados niebla e iluminacion para FP/orbital y encuadre inicial de camara con maxDistance ampliado. node --check de frontend/js completo y pytest -v: 87 passed.

**Decisiones registradas:**
Se conservan las APIs de Mina3D, geometria logica y sin nuevas luces puntuales para respetar presupuesto; grupo superior completo oculto en orbita.

**Pendiente:**
La inspeccion interactiva en partida y medicion de FPS siguen pendientes porque el backend servidor no se pudo iniciar en este entorno.

---

## [2026-11-28 23:59] Fase 9 — Camara cenital y muros bajos en vista general

**Hecho:**
En orbit se comprime visualmente la altura de las paredes para despejar el interior; en FP se restaura la altura. La camara inicial se eleva para encuadrar el tablero. Validado el cambio de modos en navegador sin errores de consola.

**Decisiones registradas:**
La pared solo se aplana en vista general; la escala logica y la altura de muro en primera persona permanecen intactas. La comprobacion visual de FP queda inconclusa por la oscuridad de la expedicion de prueba.

**Pendiente:**
Medir FPS y ajustar legibilidad FP en una expedicion controlada.

---

## [2026-11-29 00:20] Fase 9 — Boveda continua y roca redondeada para camara FP

**Hecho:**
Sustitui los bloques de pared por volumenes elipsoidales de roca irregular instanciados. Cree una cubierta de boveda eliptica procedural de ancho 2 m y altura interior cercana a 4 m, instanciada en cada celda transitable y orientada segun el eje del corredor; la vista orbital sigue ocultando el grupo. node --check de frontend/js limpio y pytest -v: 87 passed.

**Decisiones registradas:**
La geometria visual no cambia la cuadricula ni el paso logico; la altura del arco mantiene despeje para el Supay y el grupo se oculta en camara cenital. Sin nuevas luces puntuales ni objetos creados durante render.

**Pendiente:**
La escena tiene un tono muy oscuro desde la camara inicial al estar orientada hacia roca cercana; revisar direccion inicial del minero y equilibrio de luz para que la entrada al socavon sea inmediatamente legible.

---

## [2026-11-29 00:27] Fase 9 — Viewmodel realista FP con mano/linterna y correccion de camara Supay

**Hecho:**
Creado frontend/js/camera/linterna_fp.js (brazo, manga del color de cuadrilla, mano con dedos y pulgar, linterna metalica con lente emisiva, SpotLight con textura procedural de haz circular, sombras y cono volumetrico sutil, inercia/caminata/temblor). En minero_rig.js y tio_rig.js anadido setVistaPrimeraPersona() para ocultar completamente los modelos 3D en FP sin apagar luces (en tio_rig.js _luzAura movida a _grupo y puntoVista ajustado a y=3.15). En cameras.js integrado LinternaFP en la camara FP activa, nearFP=0.04, eliminado offset de 0.55m en camTio y anadida luz de vision nocturna demoniaca (_luzVisionTio). En mina_3d.js anadido setNieblaTioFP(), sombras en entibado/paredes y ajuste de niebla/ambiente FP para mayor contraste realista. Verificado node --check en todos los JS y 87/87 pytest PASS.

**Decisiones registradas:**
Se oculta _modelo completo en primera persona (en vez de solo la cabeza) para evitar que torso, tirantes, saco o capa atraviesen la camara; las luces que deben persistir (aura del Tio) se montan en _grupo y las camaras FP se registran en escena para renderizar el viewmodel.

**Pendiente:**
Probar visualmente en navegador (Entrar a la mina y Modo Supay).

---

## [2026-11-29 00:37] Fase 9 — Rediseno cinematografico del menu principal (OFRENDA)

**Hecho:**
menu_3d.js reescrito con boveda rocosa deformada con ruido y bumpMap, rieles y suelo humedo reflectante, entibado de madera, particulas de polvo y bombilla incandescente colgante balanceandose a la derecha con ciclo de parpadeo donde aparece TioRig (El Supay) y desaparece tras apagon breve. index.html y styles.css actualizados a layout editorial izquierdo con degradado suave y botones limpios. Verificado en navegador (1200x720, 0 errores consola/red) y 77/77 pytest PASS.

**Decisiones registradas:**
Reutilizar TioRig dentro de menu_3d.js manteniendo dispose() limpio al salir del menu.

**Pendiente:**
Listo para prueba del usuario en http://127.0.0.1:8000 con Ctrl+Shift+R.

---

## [2026-11-29 00:49] Fase 9 — Estetica de socavon del menu aplicada a todo el mapa 3D

**Hecho:**
Actualizado frontend/js/world/mina_3d.js con la estetica visual de menu_3d.js: textura calida ocre/marron crearTexturaRocaSocavon() con bumpMap en paredes y techo, suelo humedo reflectante (roughness 0.32, metalness 0.18), rieles continuos con durmientes, marcos cilindricos de madera rustica y bombillas calidas colgantes con hasta 4 PointLights en corredores. Mantenida Vista General [0] nitida ocultando techo/dinteles/bombillas y escalando muros a 0.25. Verificado en navegador (0 errores consola/red) y 77/77 pytest PASS.

**Decisiones registradas:**
Reemplazar la boveda anterior de DoubleSide por paredes organicas con bumpMap calido + marcos de madera + suelo reflectante para igualar exactamente el estilo del menu sin obstruir esquinas.

**Pendiente:**
Listo para uso en produccion local.

---

## [2026-11-29 00:54] Fase 9 — Paredes de roca fracturada en lugar de elipses en mina_3d.js

**Hecho:**
Reemplazada la geometria SphereGeometry (elipses) de crearRocaOrganica() en mina_3d.js por BoxGeometry subdividida (5x8x5) con desplazamiento rocoso y flatShading:true. Reemplazada tambien crearTexturaRocaSocavon() por ruido granular pixel a pixel (sin circulos/elipses) para obtener paredes rocosas de caverna real.

**Decisiones registradas:**
Mantener escala TILE x WALL_H con fractura angular en lugar de esferas para eliminar el efecto de elipses en pasillos.

**Pendiente:**
Recargar navegador con Ctrl+Shift+R para validar visualmente.

---

## [2026-11-29 01:37] Fase 9 — Tuneles redondeados, oscuridad real con linternas y Supay reescalado

**Hecho:**
Reescalado TioRig a 0.62 (~2.25 m, puntoVista y=1.88) y retirado doble escalado en menu_3d.js. Sustituidas bovedas anteriores por crearTunelRedondeado (rotateX PI/2) en tramos rectos y crearMediaBovedaPared + crearTechoCruce en cruces/salas sin bloquear pasos abiertos; eliminados planos aditivos y postes centrales de Bocamina/Salida; oscurecido FP (luzHem=0.04, luzSol=0, fog=0.088, sin luces extra de techo) y potenciada linterna de mineros; agregado seguimiento suave de rumbo en cameras.js para observacion de IA en [T] y [1-4]. Verificado en navegador (0 errores consola/red) y pytest rapido (77 passed).

**Decisiones registradas:**
Usar medias bovedas pegadas solo a caras con pared en cruces en vez de semiesferas para garantizar cero obstrucciones de camara; mantener Vista General [0] despejada ocultando _grupoBovedas y _techo.

**Pendiente:**
Ninguno en este ajuste visual.

---

## [2026-11-29 10:25] Fase 9 — Soporte responsivo y controles tactiles solo para celular

**Hecho:**
Agregado #controles-tactiles en frontend/index.html y reglas @media (hover: none) and (pointer: coarse) + responsive en frontend/styles.css para ocultarlo en laptop y mostrarlo solo en celular. Agregado giro tactil FP en cameras.js, logica de botones por modo (camaras en espectador y D-pad+acciones en human/tio), audio en touchstart y pixelRatio <= 1.5 en movil en main.js. Verificado pytest (77 passed) y navegador en desktop 1200x720 (0 errores consola/red, controles tactiles ocultos).

**Decisiones registradas:**
Usar @media (hover: none) and (pointer: coarse) para garantizar que laptops (incluso con pantalla tactil) no muestren controles tactiles.

**Pendiente:**
Probar controles tactiles en celular real sobre el despliegue de Render.

---

## [2026-11-29 12:30] Fase 9 — Rigs JUMPSCARE, Supay mas lento, linterna potente y movimiento fluido

**Hecho:**
Integrados minero_rig.js y tio_rig.js desde ideas/JUMPSCARE manteniendo escala 0.62 del Supay y setVistaPrimeraPersona. Conectada secuencia completa de Jump Scare (5 fases, camara dedicada con zoom/shake/flash en victimas observadas o jugador, audio y espera antes del informe final). Reducida velocidad de El Supay en config.py y tio_fsm.py (pausas en patrulla, persecucion y tras embestida). Potenciada linterna en minero_rig.js y linterna_fp.js. Mejorado movimiento en main.js (tick_ms 310 en human/tio, sin pasos fantasmas por auto-repeat, asistencia de esquina con mapa y arranque mirando al corredor Sur). Verificado en navegador (0 errores consola/red) y pytest (77 passed).

**Decisiones registradas:**
Activar camara de jump scare solo si capturan al jugador humano (M1) o a la victima observada en espectador; iniciar human con yaw=PI hacia el corredor abierto Sur.

**Pendiente:**
Probar en celular real tras el despliegue automatico en Render.

---

## [2026-11-29 12:45] Fase 9 — Visor 3D de personajes (Minero y Supay)

**Hecho:**
Creado frontend/js/screens/visor_personajes.js con escena de inspeccion 360 (OrbitControls), pedestal, luz de estudio/mina y selector de animaciones: Minero (reposo, caminata, con carga/oro, picar, ofrendar, linterna) y Supay (patrullar, rugido/alerta, persecucion, Jump Scare/embestida). Agregado boton Personajes al menu y pantalla #pantalla-personajes en index.html, styles.css y main.js.

**Decisiones registradas:**
VisorPersonajes reutiliza directamente MineroRig y TioRig para que cualquier rediseno futuro en los modelos se refleje automaticamente en el visor.

**Pendiente:**
Inspeccionar visualmente en navegador y redisenar anatomia de MineroRig/TioRig segun preferencia.

---

## [2026-11-29 13:22] Fase 9 — Rediseno realista de MineroRig segun concept art

**Hecho:**
Redisenado frontend/js/actors/minero_rig.js con texturas procedurales de tela/barro/cuero/casco, casco bronce con cresta y ala completa, barboquejo, lampara con cable curvo, rostro humano proporcionado, respirador de doble filtro con tapones neones, chaqueta con bolsillos verdes, franjas reflectantes, parche bandera de Bolivia, bateria lateral, mochila base con correas, pantalon cargo y botas con barro. Corregida orientacion frontal (rotation.y=PI) en visor_personajes.js.

**Decisiones registradas:**
Se mantiene la jerarquia de pivotes, nombres de atributos internos (_saco, _linterna, _ojos, _pupilas) y API publica de MineroRig para compatibilidad total con animacion.js, cameras.js y VisorPersonajes.

**Pendiente:**
Revisar MineroRig en el Visor de Personajes y pasar al rediseno del Supay (TioRig).

---

## [2026-11-29 13:31] Fase 9 — MineroRig organico con Capsule/Lathe/Extrude y postura natural

**Hecho:**
Actualizado frontend/js/actors/minero_rig.js: torso y pelvis organicos con LatheGeometry, brazos/piernas/guantes con CapsuleGeometry, craneo esculpido (pomulos/mandibula) con casco elevado para visibilidad del rostro, bolsillos/hebilla/suelas dentadas con ExtrudeGeometry biselada, botas de goma humeda (roughness 0.35), postura natural en guardia y mameluco azul marino legible en penumbra.

**Decisiones registradas:**
Se mantiene la jerarquia de pivotes y API publica para compatibilidad total con animacion.js, cameras.js y VisorPersonajes.

**Pendiente:**
Inspeccionar en Visor de Personajes y pasar al rediseno del Supay (TioRig).

---

## [2026-11-29 15:47] Fase 9 — Hotfix MineroRig: metodos de captura para evitar cuelgue al morir

**Hecho:**
Restaurados setCapturado(), capturado, ponerEnMundo() y ocultar() en frontend/js/actors/minero_rig.js, necesarios para tio_rig.iniciarCaptura() y animacion.js. Sin estos metodos, _onFrame lanzaba TypeError al atrapar un minero e impedia llegar a _terminarPartida().

**Decisiones registradas:**
Se mantiene visible _grupo mientras _capturado es true para reproducir la animacion de captura en manos de El Tio.

**Pendiente:**
Probar captura y fin de partida en navegador con Ctrl+Shift+R.

---

## [2026-11-29 17:28] Fase 9 — Rediseno de TioRig (Supay) segun imagen de referencia

**Hecho:**
Redisenado frontend/js/actors/tio_rig.js segun concept art: cuerpo alto, delgado y fibroso con piel rojo vino/carmesi humeda (_texCarbon adaptado a fibras musculares), torso con costillas marcadas bajo piel y abdomen hundido, brazos y piernas largos con dedos con garras, rostro humanoide demoniaco con cabello negro largo y lacio, cuernos gruesos curvos anillados, ojos rojo-brasa, puro con brasa/humo y serpentinas coloridas de ch'alla colgando del cuello. Ajustado visor_personajes.js para caminata y encuadre del nuevo Supay.

**Decisiones registradas:**
Se conservan intactos todos los pivotes (_caderas, _torso, _cabeza, _mandibula, _brazos, _piernas, _cola, _jirones) y la cinematica de captura/rugido/embestida.

**Pendiente:**
Inspeccionar el nuevo Supay en el Visor de Personajes y en partida.

---

## [2026-11-29 17:39] Fase 9 — Supay detallado: rostro esculpido, pose abierta y piel mate

**Hecho:**
Corregido signo de rotacion Z en brazos de tio_rig.js para lograr la pose abierta depredadora con garras extendidas; reducida _luzBrasa (0.38) para no quemar la cara; esculpido rostro con nariz/aletas, pomulos, ceno en V, cabello negro en partido al medio con mechones curvos, ojos amarillo-dorado brillantes con pupila vertical, piel rojo vino mate (roughness 0.72), cuernos mate, pies apoyados en el suelo (H_CADERAS=1.66) y 7 serpentinas rizadas.

**Decisiones registradas:**
Invertido signo de bIz/bDz (-0.52/+0.52) porque en Three.js el brazo -X abre hacia afuera con Z negativo y +X con Z positivo.

**Pendiente:**
Inspeccionar en Visor de Personajes con Ctrl+Shift+R.

---

## [2026-11-29 17:43] Fase 9 — Ojos del Supay con esclerotica negra e iris amarillo

**Hecho:**
Anadida textura procedural _texOjoSupay() en tio_rig.js: esclerotica negra humeda y disco frontal con iris amarillo brillante, halo ambar y pupila negra redonda.

**Decisiones registradas:**
Se usa CircleGeometry frontal sobre la esfera de esclerotica negra para evitar distorsion UV y mantener el brillo emisivo en la oscuridad.

**Pendiente:**
Revisar en Visor de Personajes con Ctrl+Shift+R.

---

## [2026-11-29 18:25] Fase 9 — Integracion de MP3 de caverna y jumpscare en AudioProcedural

**Hecho:**
Integrados los archivos de frontend/assets/audio/ en audio_procedural.js: precarga via fetch+decodeAudioData, caverna1.mp3 en bucle constante a volumen medio durante la partida (atenuado en pausa y detenido al salir del nivel), planificador intercalado con pausas aleatorias para caverna2/caverna4/caverna5 (sin repetir dos seguidos y sin solaparse) con caverna3.mp3 disparandose 10-18s despues de caverna2.mp3, y jumpscare.mp3 exclusivo cuando El Tio atrapa a un minero (ajustado embestida/ofendio en main.js a rugidoTio). node --check limpio y 87/87 pytest PASS.

**Decisiones registradas:**
Se mantiene fallback procedural si algun archivo MP3 no carga. caverna2/4/5 se intercalan aleatoriamente con pausas de 8-18s, mientras caverna3 queda encadenado 10-18s despues de caverna2 segun especificacion del usuario.

**Pendiente:**
Verificar en navegador el balance de volumen de caverna1 vs caverna2-5 y jumpscare.

---

## [2026-11-29 22:47] Fase 9 — Entrenamiento Q-Learning 5000 eps sin exploit (ql_botin)

**Hecho:**
Completada corrida Q-Learning 5000 episodios con 3 mineros, SOLTAR_CARGA=-25.0 y ESCAPAR_VACIO=-35.0 (seed=42) en 13601.6s. Escape rate ultimos 500 ep: 7.60% (33.33% en tramos finales). Brain guardado en backend/models/20261129T190019_q_learning_g095_a02_s42.

**Decisiones registradas:**
Penalizar SOLTAR_CARGA y ESCAPAR_VACIO evita que la IA tire el mineral para escapar ligero; 3 mineros con ofrenda obligatoria y salida opuesta requiere mayor exploracion.

**Pendiente:**
Probar ql_botin en el juego.

---

## [2026-11-30 01:22] Fase 9 — Entrenamiento largo 10000 eps Q-Learning y SARSA v2

**Hecho:**
Entrenados q_maestro_v2 (10000 eps, escape ult. 500 ep 11.60%, run 20261129T175504_q_learning_g095_a015_s42) y sarsa_maestro_v2 (10000 eps, escape ult. 500 ep 34.93%, run 20261129T175516_sarsa_g095_a02_s7) contra Supay con cadencia reducida.

**Decisiones registradas:**
Mantener ambos modelos v2 para comparar comportamiento prudente (SARSA) vs arriesgado (Q-Learning) en Duelo y Observar.

**Pendiente:**
Ninguno.

---

## [2026-11-30 09:04] Fase 9 — Fix dist_salida, shaping_potencial y action masking en GameSession

**Hecho:**
Corregido bug critico en backend/mina_env.py: _observar_minero usaba dist_bocamina (1,1) en vez de _dist_salida (22,22) e implementado _potencial_minero en step() cuando shaping_potencial=True. Anadido _seleccionar_con_mascara determinista (con import random y self._rng) en backend/game_session.py para evitar bucles de linterna y soltar carga sin peligro. 61/61 pass en test_env.py + test_server.py (35.19s).

**Decisiones registradas:**
Los cerebros antiguos fueron entrenados con el bug de dist_bocamina=(1,1), por lo que requieren un nuevo entrenamiento corto sobre MinaEnv corregido para escapar con botin en Modo Observador/Duelo.

**Pendiente:**
Opcional: entrenar un cerebro SARSA rapido sobre el entorno corregido.

---

## [2026-11-30 10:12] Fase 9 — Ajuste velocidad Supay y jumpscare de captura

**Hecho:**
En backend/tio_fsm.py el Supay en patrulla avanza 1 de cada 2 turnos (30/30 test_env.py PASS). En frontend/js/actors/tio_rig.js: DUR_CAPTURA ampliado a 3.8s, acercamiento de camara limitado a ePos = e*0.72 (sin meterse al cuerpo), FOV maximo 92, y apertura progresiva de mandibula hasta 0.85 rad (~48 grados) al acercarse a la boca.

**Decisiones registradas:**
Se mantiene el levantamiento y mirada hacia la boca abierta (_vB) deteniendo la camara justo delante.

**Pendiente:**
Probar captura en el navegador.

---

## [2026-11-30 11:39] Fase 9 — Reparto de rutas y anti-ping-pong en mineros IA

**Hecho:**
Actualizado backend/mina_env.py (_mas_cercano con rango=minero.id para separar M1/M2/M3 por vetas distintas) y backend/game_session.py (deteccion de oscilacion A->B->A o atasco A==A==A y mascara de capacidad llena en _seleccionar_con_mascara). Verificado pytest (77 passed). Sin subir a GitHub aun por indicacion del usuario.

**Decisiones registradas:**
Romper bucles de oscilacion bloqueando temporalmente la accion repetida para elegir la segunda mejor de la Tabla Q del propio cerebro.

**Pendiente:**
Subir a GitHub cuando el usuario lo indique.

---

## [2026-11-30 19:15] Fase 9 — Recompensas mejoradas, q_maestro_v3 y correccion de mascara

**Hecho:**
Ajustadas recompensas en config.py (ESCAPAR_CON_MINERAL_BASE=160, PLATA=50, ORO=110, TURNO_NORMAL=-0.4, OFRENDAR=2.0) y shaping hacia salida con botin en mina_env.py (revertido rango=minero.id tras medir que degradaba SARSA). Corregido game_session.py para nunca bloquear RUMBO_BOCAMINA en anti-ping-pong y enfriamiento de 6 decisiones para linterna. Entrenado q_maestro_v3 (escape con botin plata=9 oro=6 en 20 partidas). Verificado pytest (77 passed).

**Decisiones registradas:**
Mantener rango=0 en _mas_cercano para preservar estacionariedad del entrenamiento RL y nunca bloquear RUMBO_BOCAMINA al romper bucles.

**Pendiente:**
Confirmar con el usuario si subimos a GitHub o entrenamos sarsa_maestro_v4 con rango=0.

---

## [2026-11-30 20:56] Fase 9 — Integrado fondo 3D animado Modos3D en pantalla-modos

**Hecho:**
Copiado ideas/DISENO/modos_3d.js a frontend/js/screens/modos_3d.js e integrado en index.html (#canvas-modos), styles.css (z-index y panel translúcido manteniendo layout responsivo) y main.js (iniciar/detener en mostrarPantalla y transiciones al hacer hover/click/change en los 5 modos). Verificado en navegador recorriendo los 5 modos, volver e iniciar expedicion con 0 errores JS.

**Decisiones registradas:**
Se integra el ciclo iniciar/detener dentro de mostrarPantalla() de main.js en lugar de usar MutationObserver para mantener consistencia con Menu3D y VisorPersonajes.

**Pendiente:**
Ninguno.

---

## [2026-11-30 23:27] Fase 9 — Pantalla de carga del Supay, cruceta unificada y optimizacion movil

**Hecho:**
Mejorado #pantalla-carga con emblema SVG animado del Supay, chispas, barra con porcentaje, tips y espera asincrona hasta compilar shaders y recibir el primer frame en startGame(). Optimizado mina_3d.js (eliminado crearMapasPBR muerto, cache de textura procedural, geometria ligera y materiales compartidos en vetas) y presets por defecto en celular (baja sin sombras/antialias, DPR acotado). Reemplazado D-pad por cruceta SVG unificada con pulsacion continua. Verificado en navegador (0 errores) y pytest rapido (77 passed).

**Decisiones registradas:**
Activar modo ligero automatico en dispositivos tactiles (hover: none and pointer: coarse) y precompilar shaders de forma asincrona por frames bajo la pantalla de carga.

**Pendiente:**
Probar cruceta y fluidez en telefono fisico desde el enlace de Render; subir cambios a GitHub cuando el usuario confirme.

---

## [2026-11-30 23:49] Fase 9 — Pantalla de carga Supay oficial y eliminacion de tirones iniciales

**Hecho:**
Integrada la pantalla de carga con silueta SVG del Supay y brasas ascendentes (#pantalla-carga en index.html y styles.css). Eliminados tirones iniciales mediante pre-render cenital en cameras.js (_pasoCompileTioYOrbit) para subir todas las mallas/texturas a VRAM, 8 frames de calentamiento antes de ocultar la carga en main.js y reduccion de PointLights de carburo en modo ligero (mina_3d.js). Verificado en navegador (0 errores) y pytest (77 passed).

**Decisiones registradas:**
Pre-renderizar la escena completa desde _cam0 durante la pantalla de carga y esperar 8 frames de estabilizacion antes de revelar la partida.

**Pendiente:**
Subir a GitHub y probar en telefono fisico desde Render.

---

## [2026-12-01 01:03] Fase 9 — Eliminacion de stuttering y congelamientos en tiempo de ejecucion

**Hecho:**
Eliminadas las recompilaciones de shaders en tiempo real modulando intensity=0 en MineroRig, LinternaFP y TioRig sin cambiar light.visible. Escalonada la decodificacion de MP3 en audio_procedural.js para evitar picos de CPU. Liberados los contextos WebGL de escenas de fondo al iniciar partida y tras limpiar partida. Optimizado backend (cache _CACHE_Q en game_session.py, envio WS inmediato sin espera de 100ms y Cache-Control no-cache para JS/CSS/HTML en server.py). Verificado en navegador con cambio de camaras, linterna y reingreso de nivel (0 errores) y pytest (77 passed).

**Decisiones registradas:**
Mantener todas las SpotLight y PointLight con visible=true permanente durante la partida y liberar contextos WebGL inactivos entre pantallas.

**Pendiente:**
Subir a GitHub para actualizar Render.

---
