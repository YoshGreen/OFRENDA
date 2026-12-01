/**
 * main.js — Punto de entrada de El Tío de la Mina
 *
 * Responsabilidades:
 *  1. Cargar config, mapa y brains desde la API REST.
 *  2. Navegar entre pantallas (carga → menú → modos → partida → informe).
 *  3. Inicializar el renderer Three.js y la escena.
 *  4. Gestionar la partida: conexión WS, bucle de render, HUD, eventos.
 *  5. Limpiar todos los recursos al salir de la partida.
 *
 * REGLAS (AGENTS.md):
 *  - Sin asignaciones de objetos dentro del bucle de render.
 *  - dispose() de geometrías/materiales al cambiar de pantalla.
 *  - Constantes numéricas vienen del servidor via /api/config.
 *  - Sin gráficas, Q-values ni métricas visibles en el juego.
 */

import * as THREE from 'three';
import { Net }               from '/js/net.js';
import { Mina3D, celdaAPos } from '/js/world/mina_3d.js?v=2';
import { GestorCamaras }     from '/js/camera/cameras.js?v=2';
import { Director }          from '/js/camera/director.js';
import { MineroRig }         from '/js/actors/minero_rig.js?v=2';
import { TioRig }            from '/js/actors/tio_rig.js?v=2';
import { GestorAnimaciones } from '/js/actors/animacion.js';
import { Menu3D }            from '/js/screens/menu_3d.js?v=2';
import { Modos3D }           from '/js/screens/modos_3d.js';
import { VisorPersonajes }   from '/js/screens/visor_personajes.js?v=2';
import { AudioProcedural }   from '/js/audio/audio_procedural.js?v=2';

// ════════════════════════════════════════════════════════════════════════
// ESTADO GLOBAL DE LA APLICACIÓN
// ════════════════════════════════════════════════════════════════════════

/** Configuración recibida del servidor (/api/config) */
let cfg = null;
/** Datos del mapa (/api/map) */
let datosMapa = null;
/** Lista de brains disponibles */
let brains = [];
/** Lista de replays disponibles */
let replays = [];

/** Instancia del cliente de red (singleton por sesión) */
const net = new Net();

// Estado de la partida 3D
let renderer  = null;
let escena    = null;
let mina3d    = null;
let gestorCams = null;
let director   = null;
/** @type {MineroRig[]} */
let mineroRigs = [];
/** @type {TioRig|null} */
let tioRig = null;
/** @type {GestorAnimaciones|null} */
let gestorAnim = null;

/** Último frame recibido del servidor */
let ultimoFrame = null;
/** Modo de partida actual: 'observer' | 'human' | 'tio' */
let modoPartida = 'observer';
/** Última configuración usada para iniciar partida (para el botón Repetir) */
let _ultimaConfigSesion = null;
/** Tick_ms actual (de cfg, o 450 por defecto) */
let tickMs = 450;
/** Pausa activa */
let enPausa = false;
/** Tiempo del último frame de render (ms) */
let tiempoAnterior = 0;
/** Listener de teclado activo durante partida */
let _listenerTeclas = null;
let _listenerTeclasUp = null;
/** Fin de partida diferido para dejar completar el jump scare (s) */
let _frameFinPendiente = null;
let _timerFinPendiente = null;
/** Control de movimiento fluido sin pasos fantasmas por auto-repeat */
let _tickUsuarioPersonalizado = false;
const _teclasDirActivas = [];
const _colaPasos = [];
let _pasoEnviadoEnTurno = -1;

// ── Estado del sistema de terror (reutilizados en bucle, sin new) ──────────
/** Desplazamiento de sacudida de cámara en X e Y (metros) */
let _sacudidaX = 0;
let _sacudidaY = 0;
/** Velocidad de resorte de sacudida */
let _sacudidaVelX = 0;
let _sacudidaVelY = 0;
/** Acumulador de tiempo entre pisadas del Tío */
let _tPisada = 0;

// ── Fondo 3D del menú y visor de personajes ───────────────────────────────
/** @type {Menu3D|null} */
let _menu3d = null;
/** @type {Modos3D|null} */
let _modos3d = null;
/** @type {VisorPersonajes|null} */
let _visorPersonajes = null;

// ── Sistema de audio ──────────────────────────────────────────────────────
/** @type {AudioProcedural} Singleton de audio (creado una sola vez) */
const _audio = new AudioProcedural();
/** Último modo del Tío conocido para detectar transición a ALERTADO */
let _modoTioAnterior = 0;
/** Acumulador para pasos del Tío (por turno del servidor) */
let _turnoAnterior = -1;
/** Posiciones anteriores de los mineros para detectar pasos reales */
let _posMinerosAnterior = [];

// ── Opciones de usuario (accesibilidad y calidad) ─────────────────────────
const _opciones = {
    preset:    'media',    // 'baja' | 'media' | 'alta'
    sacudida:  1.0,        // multiplicador de sacudida de cámara (0-2)
    parpadeo:  true,       // parpadeo de linternas activado
    vineta:    true,       // viñeta de terror activada
};

// ── Configuración de presets gráficos ─────────────────────────────────────
const PRESETS = {
    baja:  { pixelRatio: 1.0,  sombras: false, sombrasParedes: false, niebla: 0.25 },
    media: { pixelRatio: 1.25, sombras: true,  sombrasParedes: false, niebla: 0.18 },
    alta:  { pixelRatio: 1.75, sombras: true,  sombrasParedes: true,  niebla: 0.14 },
};
let _parpadeoActivo = false;

const _CARGA_TIPS = [
    'Ponte auriculares. Juega a oscuras.',
    'Ofrenda en los altares (E) para apaciguar al Supay.',
    'Cargar demasiado oro te vuelve lento y ruidoso.',
    'En celular, arrastra la pantalla para mirar libremente 360°.',
];
let _resolverPrimerFrame = null;

function _esMovil() {
    return !!window.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches;
}

function _cederFrame() {
    return new Promise(resolve => requestAnimationFrame(() => resolve()));
}

function _setProgresoCarga(pct, mensaje, tip = null) {
    const barra = document.getElementById('barra-carga');
    const msgEl = document.getElementById('carga-mensaje');
    const pctEl = document.getElementById('carga-porcentaje');
    const tipEl = document.getElementById('carga-tip');
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    if (barra) barra.style.width = `${clamped}%`;
    if (msgEl && mensaje) msgEl.textContent = mensaje;
    if (pctEl) pctEl.textContent = `${clamped}%`;
    if (tipEl && tip) tipEl.textContent = tip;
}

let _brasasInicializadas = false;
function _asegurarBrasasCarga() {
    if (_brasasInicializadas) return;
    const cont = document.getElementById('carga-brasas');
    if (!cont) return;
    _brasasInicializadas = true;
    const total = _esMovil() ? 16 : 32;
    for (let i = 0; i < total; i++) {
        const b = document.createElement('i');
        const s = 2 + Math.random() * 3;
        b.className = 'brasa';
        b.style.cssText =
            `left:${Math.random() * 100}%;width:${s}px;height:${s}px;` +
            `--dx:${(Math.random() - 0.5) * 120}px;` +
            `--dur:${5 + Math.random() * 6}s;` +
            `--del:${-Math.random() * 10}s`;
        cont.appendChild(b);
    }
}

function _mostrarOverlayCarga(pct = 0, mensaje = 'Encendiendo las lámparas…', tip = null) {
    _asegurarBrasasCarga();
    const el = document.getElementById('pantalla-carga');
    const btnVolver = document.getElementById('btn-carga-volver');
    if (btnVolver) btnVolver.style.display = 'none';
    if (el) el.classList.add('activa');
    const tipFinal = tip || _CARGA_TIPS[Math.floor(Math.random() * _CARGA_TIPS.length)];
    _setProgresoCarga(pct, mensaje, tipFinal);
}

function _ocultarOverlayCarga() {
    const el = document.getElementById('pantalla-carga');
    if (el) el.classList.remove('activa');
}

// ════════════════════════════════════════════════════════════════════════
// UTILIDADES DE PANTALLA
// ════════════════════════════════════════════════════════════════════════

/**
 * Muestra la pantalla con el id dado y oculta las demás.
 * Gestiona el fondo 3D del menú: lo inicia al mostrar pantalla-menu
 * y lo pausa cuando se abandona.
 * @param {string} idPantalla
 * @param {boolean} [mantenerCarga=false]
 */
function mostrarPantalla(idPantalla, mantenerCarga = false) {
    document.querySelectorAll('.pantalla').forEach(el => {
        if (mantenerCarga && el.id === 'pantalla-carga') {
            el.classList.add('activa');
            return;
        }
        el.classList.toggle('activa', el.id === idPantalla);
    });

    // Fondo 3D del menú: iniciar / detener según pantalla activa
    if (idPantalla === 'pantalla-menu') {
        if (!_menu3d) {
            const canvas = document.getElementById('canvas-menu');
            if (canvas) {
                _menu3d = new Menu3D(canvas, _audio);
                _menu3d.iniciar();
            }
        } else {
            _menu3d.iniciar();
        }
    } else {
        if (_menu3d) _menu3d.detener();
    }

    // Visor 3D de personajes: iniciar / detener según pantalla activa
    if (idPantalla === 'pantalla-personajes') {
        if (!_visorPersonajes) {
            const canvasV = document.getElementById('canvas-personajes');
            if (canvasV) _visorPersonajes = new VisorPersonajes(canvasV, _audio);
        }
        _visorPersonajes?.iniciar();
    } else {
        if (_visorPersonajes) _visorPersonajes.detener();
    }

    // Fondo 3D de selección de modo: iniciar / detener según pantalla activa
    if (idPantalla === 'pantalla-modos') {
        if (!_modos3d) {
            const canvasM = document.getElementById('canvas-modos');
            if (canvasM) _modos3d = new Modos3D(canvasM, { calidad: _opciones.preset || 'media' });
        }
        const modoSel = document.querySelector('#pantalla-modos .modo-card.seleccionado')?.dataset.modo
            || document.getElementById('sel-modo')?.value
            || 'observer';
        _modos3d?.iniciar();
        _modos3d?.setModo(modoSel, true);
    } else {
        if (_modos3d) _modos3d.detener();
    }

    // Atmósfera de audio según pantalla
    if (idPantalla === 'pantalla-partida') {
        _audio.setEscena('juego');
    } else if (idPantalla === 'pantalla-pausa' || (idPantalla === 'pantalla-opciones' && enPausa)) {
        _audio.setEscena('pausa');
    } else if (idPantalla === 'pantalla-informe') {
        _audio.setEscena('informe');
    } else {
        _audio.setEscena('menu');
    }
}

// ════════════════════════════════════════════════════════════════════════
// INICIALIZACIÓN — CARGA DE DATOS
// ════════════════════════════════════════════════════════════════════════

async function cargarDatos() {
    mostrarPantalla('pantalla-carga');
    _mostrarOverlayCarga(12, 'Conectando con el servidor…', _CARGA_TIPS[0]);
    try {
        cfg = await net.fetchConfig();
        tickMs = cfg.tick_ms ?? 450;

        _setProgresoCarga(40, 'Cargando mapa del socavón…');
        datosMapa = await net.fetchMapa();

        _setProgresoCarga(68, 'Cargando cerebros entrenados…');
        brains = await net.fetchBrains();

        _setProgresoCarga(86, 'Preparando expediciones grabadas…');
        replays = await net.fetchReplays().catch(() => []);

        _poblarBrains();
        _poblarReplays();
        _setProgresoCarga(100, '¡Socavón listo!');
        await _cederFrame();
        mostrarPantalla('pantalla-menu');
    } catch (err) {
        _setProgresoCarga(0, `Error al conectar: ${err.message}`);
        console.error('[main] Error en carga inicial:', err);
    }
}

/** Llena el/los selector(es) de brain en la pantalla de modos. */
function _poblarBrains() {
    const _llenar = (selId) => {
        const sel = document.getElementById(selId);
        if (!sel) return;
        sel.innerHTML = '';
        if (!brains || brains.length === 0) {
            const opt = document.createElement('option');
            opt.value = '';
            opt.textContent = '(sin brains entrenados)';
            sel.appendChild(opt);
            return;
        }
        brains.forEach(b => {
            const opt = document.createElement('option');
            opt.value = b.id ?? b;
            opt.textContent = b.id ?? b;
            sel.appendChild(opt);
        });
    };
    _llenar('sel-brain');
    _llenar('sel-brain-a2');
    _llenar('sel-brain-b');
}

/** Llena el selector de replays en la pantalla de modos. */
function _poblarReplays() {
    const sel = document.getElementById('sel-replay');
    if (!sel) return;
    sel.innerHTML = '';
    if (!replays || replays.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = '(juega una partida primero para grabar un replay)';
        sel.appendChild(opt);
        return;
    }
    replays.forEach(r => {
        const opt = document.createElement('option');
        opt.value = r.path;
        opt.textContent = r.label ?? r.path;
        opt.dataset.miners = String(r.num_miners ?? 3);
        sel.appendChild(opt);
    });
}

async function _refrescarReplays() {
    try {
        replays = await net.fetchReplays();
        _poblarReplays();
    } catch (_) {}
}

// ════════════════════════════════════════════════════════════════════════
// RENDERER Y ESCENA
// ════════════════════════════════════════════════════════════════════════

function _reemplazarCanvas(id) {
    const old = document.getElementById(id);
    if (!old || !old.parentNode) return;
    const nuevo = old.cloneNode(false);
    old.parentNode.replaceChild(nuevo, old);
}

/** Libera los WebGLRenderer de fondos/visor al entrar a partida para no saturar VRAM/contextos. */
function _liberarEscenasFondo() {
    if (_menu3d) {
        try { _menu3d.dispose(); } catch (_) {}
        try { _menu3d._renderer?.getContext?.()?.getExtension('WEBGL_lose_context')?.loseContext(); } catch (_) {}
        _menu3d = null;
        _reemplazarCanvas('canvas-menu');
    }
    if (_modos3d) {
        try { _modos3d.dispose(); } catch (_) {}
        try { _modos3d._renderer?.getContext?.()?.getExtension('WEBGL_lose_context')?.loseContext(); } catch (_) {}
        _modos3d = null;
        _reemplazarCanvas('canvas-modos');
    }
    if (_visorPersonajes) {
        try { _visorPersonajes.dispose(); } catch (_) {}
        try { _visorPersonajes._renderer?.getContext?.()?.getExtension('WEBGL_lose_context')?.loseContext(); } catch (_) {}
        _visorPersonajes = null;
        _reemplazarCanvas('canvas-personajes');
    }
}

function initRenderer() {
    const canvas  = document.getElementById('canvas-juego');
    const preset  = PRESETS[_opciones.preset] || PRESETS.media;
    const esMovil = _esMovil();
    const maxDpr  = esMovil ? Math.min(preset.pixelRatio, 1.15) : preset.pixelRatio;
    const sombras = esMovil ? (_opciones.preset === 'alta') : preset.sombras;

    renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: !esMovil && _opciones.preset === 'alta',
        powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    renderer.setSize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight, false);
    renderer.shadowMap.enabled = sombras;
    renderer.shadowMap.type    = _opciones.preset === 'alta' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    renderer.toneMapping       = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.9;

    escena = new THREE.Scene();
}

/**
 * Construye el mundo 3D.
 * @param {number} numMineros
 */
function buildWorld(numMineros) {
    const esMovil = _esMovil();
    const preset  = PRESETS[_opciones.preset] || PRESETS.media;
    const ligero  = esMovil || _opciones.preset === 'baja';
    const sombras = !!renderer?.shadowMap?.enabled;
    const sombrasParedes = !!preset.sombrasParedes && !esMovil;
    mina3d = new Mina3D(escena, datosMapa, { ligero, sombras, sombrasParedes });

    // Rigs de mineros
    for (let i = 0; i < numMineros; i++) {
        mineroRigs.push(new MineroRig(escena, i, { sombras }));
    }
    // Rig del Tío
    tioRig = new TioRig(escena, { ligero, sombras });
    tioRig.onPisada = (intensidad) => {
        if (ultimoFrame?.tio?.modo >= 1) {
            _audio.pisadaTio();
            _sacudidaVelY += (Math.random() - 0.5) * 0.16 * intensidad * (_opciones.sacudida ?? 1);
        }
    };
    tioRig.onCapturaFase = (fase) => {
        if (fase === 'alcance') {
            _audio.rugidoTio();
        } else if (fase === 'mordida') {
            _audio.jumpscareSupay();
        } else if (fase === 'fin' && _frameFinPendiente) {
            const fr = _frameFinPendiente;
            _frameFinPendiente = null;
            if (_timerFinPendiente) { clearTimeout(_timerFinPendiente); _timerFinPendiente = null; }
            _terminarPartida(fr);
        }
    };

    // Gestor de animaciones de evento
    gestorAnim = new GestorAnimaciones(mineroRigs);

    // Gestor de cámaras
    gestorCams = new GestorCamaras(renderer, escena, mineroRigs, tioRig, mina3d);

    // Director automático
    director = new Director(gestorCams);

    window.addEventListener('resize', _onResize);
    _onResize();
}

function _onResize() {
    if (!renderer || !gestorCams) return;
    const canvas = renderer.domElement;
    // Leer tamaño CSS real del canvas
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0) return;
    renderer.setSize(w, h, false);
    gestorCams.onResize();
}

// ════════════════════════════════════════════════════════════════════════
// PARTIDA
// ════════════════════════════════════════════════════════════════════════

/**
 * Inicia la partida: muestra pantalla, crea el renderer, conecta WS.
 * @param {Object} configSesion
 */
async function startGame(configSesion) {
    _ultimaConfigSesion = { ...configSesion };
    modoPartida = configSesion.modo || 'observer';
    enPausa = false;
    _frameFinPendiente = null;
    if (_timerFinPendiente) { clearTimeout(_timerFinPendiente); _timerFinPendiente = null; }
    _teclasDirActivas.length = 0;
    _colaPasos.length = 0;
    _pasoEnviadoEnTurno = -1;
    if (!_tickUsuarioPersonalizado) {
        tickMs = (modoPartida === 'human' || modoPartida === 'tio') ? 310 : 450;
    }

    // Limpiar restos previos por si se relanza sin pasar por _limpiarPartida
    if (renderer || escena || mina3d) {
        if (renderer) renderer.setAnimationLoop(null);
        _desregistrarTeclasPartida();
        net.disconnect();
        _limpiarPartida();
    }

    // En modo duel siempre son 4 mineros
    const numMineros = (modoPartida === 'duel') ? 4 : (configSesion.num_mineros || 1);

    // Mostrar pantalla de carga sobre pantalla-partida hasta que TODO esté renderizado y fluido
    _mostrarOverlayCarga(10, 'Preparando el descenso…');
    mostrarPantalla('pantalla-partida', true);
    _liberarEscenasFondo();
    await _cederFrame();

    try {
        _setProgresoCarga(24, 'Inicializando motor gráfico…');
        await _cederFrame();
        initRenderer();

        _setProgresoCarga(44, 'Excavando túneles y vetas…');
        await _cederFrame();
        buildWorld(numMineros);

        if (gestorCams) {
            gestorCams.setModoControl(modoPartida === 'human', modoPartida === 'tio');
            if (modoPartida === 'human') {
                gestorCams.setCamara(1);
                gestorCams.setYawInicialFP(Math.PI); // mirar al Sur (+Z) hacia el pasillo abierto desde Bocamina
            } else if (modoPartida === 'tio') {
                gestorCams.setCamara('t');
            } else {
                gestorCams.setCamara(0);
            }
            _setProgresoCarga(64, 'Compilando luces y shaders…');
            await _cederFrame();
            await gestorCams.precompilarAsync(_cederFrame);
        }

        _setProgresoCarga(82, 'Conectando con el socavón…');
        const promesaPrimerFrame = new Promise(resolve => {
            _resolverPrimerFrame = resolve;
            setTimeout(() => {
                if (_resolverPrimerFrame === resolve) {
                    _resolverPrimerFrame = null;
                    resolve();
                }
            }, 4000);
        });

        net.connect(_onFrame, _onClose);
        await net.waitOpen();

        // Construir dict de brains según modo
        let brainsDict;
        if (modoPartida === 'duel') {
            brainsDict = {
                cuadrilla_a: configSesion.brain_a ?? '',
                cuadrilla_b: configSesion.brain_b ?? '',
            };
        } else {
            brainsDict = configSesion.brain_id
                ? { cuadrilla_a: configSesion.brain_id }
                : {};
        }

        net.enviarStart({
            mode:        modoPartida,
            num_miners:  numMineros,
            seed:        configSesion.seed || 42,
            brains:      brainsDict,
            tick_ms:     tickMs,
            speed:       1.0,
            epsilon:     configSesion.epsilon ?? 0.08,
            replay_path: configSesion.replay_path || null,
        });

        _setProgresoCarga(92, 'Sincronizando primer cuadro fluido…');
        await promesaPrimerFrame;

        _configurarControlesTactiles(numMineros);
        _registrarTeclasPartida();

        // Iniciar bucle de render y calentar 8 frames estables antes de revelar la mina
        tiempoAnterior = performance.now();
        renderer.setAnimationLoop(_renderLoop);
        for (let f = 0; f < 8; f++) {
            await _cederFrame();
        }

        _setProgresoCarga(100, '¡Socavón listo!');
        await new Promise(resolve => setTimeout(resolve, 120));
        _ocultarOverlayCarga();
    } catch (err) {
        _resolverPrimerFrame = null;
        _setProgresoCarga(0, `Error al iniciar la partida: ${err.message}`);
        const btnVolver = document.getElementById('btn-carga-volver');
        if (btnVolver) btnVolver.style.display = 'inline-block';
        console.error('[main] Error en startGame:', err);
    }
}

// ════════════════════════════════════════════════════════════════════════
// FRAME DEL SERVIDOR
// ════════════════════════════════════════════════════════════════════════

/**
 * Normaliza un frame del servidor (campos en inglés según contrato WS)
 * añadiendo los alias en español que usan los rigs, cámaras y HUD.
 */
function _normalizarFrame(frame) {
    const rawMiners = frame.miners || frame.mineros || [];
    const mineros = rawMiners.map(m => ({
        ...m,
        fila:        m.fila        ?? m.row,
        col:         m.col,
        vivo:        m.vivo        ?? m.alive      ?? true,
        escapado:    m.escapado    ?? m.escaped    ?? false,
        plata:       m.plata       ?? m.silver     ?? 0,
        oro:         m.oro         ?? m.gold       ?? 0,
        nivel_carga: m.nivel_carga ?? m.load_level ?? 0,
        bateria:     m.bateria     ?? m.battery    ?? 100,
        linterna_on: m.linterna_on ?? m.light_on   ?? true,
    }));
    frame.mineros = mineros;
    frame.miners  = mineros;

    if (frame.tio) {
        const mapaModo = { PATRULLANDO: 0, ALERTADO: 1, PERSIGUIENDO: 2 };
        let modoNum = frame.tio.modo;
        if (modoNum === undefined) {
            const rawMode = frame.tio.mode;
            modoNum = typeof rawMode === 'number' ? rawMode : (mapaModo[rawMode] ?? 0);
        }
        frame.tio.fila = frame.tio.fila ?? frame.tio.row;
        frame.tio.modo = modoNum;
    }
    return frame;
}

/** Callback llamado por Net cuando llega un frame del servidor. */
function _onFrame(frame) {
    _normalizarFrame(frame);
    ultimoFrame = frame;
    if (_resolverPrimerFrame) {
        const res = _resolverPrimerFrame;
        _resolverPrimerFrame = null;
        res();
    }

    // Actualizar actores con la duración del tick
    if (frame.mineros) {
        frame.mineros.forEach((m, i) => {
            if (mineroRigs[i]) mineroRigs[i].actualizarDesdeFrame(m, tickMs);
        });
    }
    if (frame.tio && tioRig) {
        tioRig.actualizarDesdeFrame(frame.tio, tickMs);
        tioRig.setCalma((frame.offering_turns ?? 0) > 0);
    }

    // Procesar eventos visuales de Supay (rugido y jump scare de captura)
    if (frame.events && frame.events.length > 0 && tioRig) {
        for (const ev of frame.events) {
            if (typeof ev !== 'string') continue;
            if (ev === 'rugido') {
                tioRig.rugir();
            } else if (ev.startsWith('atrapado:')) {
                const capId = parseInt(ev.slice('atrapado:'.length), 10);
                const victima = Number.isFinite(capId) ? mineroRigs[capId] : null;
                tioRig.iniciarCaptura(victima ?? null);
                if (gestorCams) {
                    const camId = gestorCams._idActual;
                    const esCamVictima =
                        (modoPartida === 'human' && capId === 0) ||
                        (modoPartida !== 'human' && modoPartida !== 'tio' && (camId === capId + 1 || camId === 0));
                    gestorCams.setPermitirCamCaptura(esCamVictima);
                }
            }
        }
    }

    // Despachar siguiente paso en cola o tecla mantenida (1 por turno, sin inundar)
    _procesarPasoTurno(frame.turn);

    // Actualizar vetas en la escena
    if (mina3d) {
        mina3d.actualizarVetas(
            frame.remaining_silver ?? [],
            frame.remaining_gold   ?? []
        );
    }

    // Actualizar HUD
    _actualizarHUD(frame);

    // Mostrar eventos
    if (frame.events && frame.events.length > 0) {
        frame.events.forEach(ev => _mostrarEvento(typeof ev === 'string' ? ev : JSON.stringify(ev)));
        // Lanzar animaciones de evento en los rigs
        if (gestorAnim) gestorAnim.procesarEventos(frame.events, frame.turn);
    }

    // ── Efectos de audio por movimiento y eventos reales del backend ─────
    if (frame.mineros && frame.mineros.length > 0) {
        let movio = false;
        let cargaMov = 0;
        for (let i = 0; i < frame.mineros.length; i++) {
            const m = frame.mineros[i];
            const prev = _posMinerosAnterior[i];
            if (prev && m.vivo && !m.escapado && (prev.fila !== m.fila || prev.col !== m.col)) {
                movio = true;
                cargaMov = m.nivel_carga ?? 0;
                break;
            }
        }
        if (movio) {
            _audio.pasoMinero(cargaMov, cargaMov === 0);
        }
        _posMinerosAnterior = frame.mineros.map(m => ({ fila: m.fila, col: m.col }));
    }

    let huboRugido = false;
    if (frame.events && frame.events.length > 0) {
        frame.events.forEach(ev => {
            const tipo = typeof ev === 'string' ? ev : (ev.tipo ?? ev.type ?? '');
            if (tipo.includes('picó_oro'))             _audio.obtenerOro();
            else if (tipo.includes('picó_plata'))      _audio.picarPlata();
            else if (tipo.includes('recogió_soltado')) _audio.picarPlata();
            else if (tipo.includes('ofrendó'))         _audio.ofrendaChalla();
            else if (tipo.includes('escapó'))          _audio.campanillaEscape();
            else if (tipo.includes('atrapado'))        _audio.muerteMinero('atrapado');
            else if (tipo.includes('sin_batería'))     _audio.muerteMinero('bateria');
            else if (tipo === 'embestida' || tipo.includes('ofendió')) { _audio.rugidoTio(); huboRugido = true; }
            else if (tipo === 'rugido') { _audio.rugidoTio(); huboRugido = true; }
        });
    }
    // Detectar transición a ALERTADO → rugido del Tío (si no hubo evento explícito)
    if (frame.tio) {
        if (frame.tio.modo === 1 && _modoTioAnterior !== 1 && !huboRugido) {
            _audio.rugidoTio();
        }
        _modoTioAnterior = frame.tio.modo;
    }
    // Pisadas del Tío cada turno mientras PERSIGUE
    if (frame.turn !== _turnoAnterior && frame.tio?.modo === 2) {
        _audio.pisadaTio();
        _turnoAnterior = frame.turn;
    }

    // Orientar ojos de mineros hacia el Tío
    if (frame.tio && tioRig) {
        const posTio = tioRig.posicionMundo;
        mineroRigs.forEach(r => r.mirarAlTio(posTio));
    }

    // Fin de partida (si hay jump scare en cámara activa, esperar a que termine antes del informe)
    if (frame.done) {
        if (gestorCams?.capturaActiva && tioRig?._tCaptura > 0 && !_frameFinPendiente) {
            _frameFinPendiente = frame;
            _timerFinPendiente = setTimeout(() => {
                if (_frameFinPendiente) {
                    const fr = _frameFinPendiente;
                    _frameFinPendiente = null;
                    _timerFinPendiente = null;
                    _terminarPartida(fr);
                }
            }, 3100);
        } else if (!_frameFinPendiente) {
            _terminarPartida(frame);
        }
    }
}

/** Callback al cerrar el WS inesperadamente */
function _onClose() {
    if (!ultimoFrame?.done) {
        _mostrarEvento('Conexión cerrada.');
    }
}

// ════════════════════════════════════════════════════════════════════════
// BUCLE DE RENDER
// ════════════════════════════════════════════════════════════════════════

function _renderLoop(ahoraMs) {
    const dt = Math.min((ahoraMs - tiempoAnterior) / 1000, 0.1); // cap 100 ms
    tiempoAnterior = ahoraMs;

    if (!escena || !gestorCams || !renderer) return;

    // ── Avanzar interpolaciones ──────────────────────────────────────────
    for (let i = 0; i < mineroRigs.length; i++) mineroRigs[i].tick(dt);
    if (tioRig) tioRig.tick(dt);

    // ── Animaciones de evento ────────────────────────────────────────────
    if (gestorAnim) gestorAnim.tick(dt);

    // ── Sistema de terror ────────────────────────────────────────────────
    if (tioRig && gestorCams) {
        const terror = tioRig.intensidadTerror;
        if (_opciones.sacudida > 0) _actualizarSacudidaCamara(terror * _opciones.sacudida, dt);
        // Parpadeo de linternas cuando El Tío ruge (modo 1 = ALERTADO)
        if (_opciones.parpadeo && ultimoFrame?.tio?.modo === 1) {
            _parpadeoActivo = true;
            _parpadeoLinternas();
        } else if (_parpadeoActivo) {
            _parpadeoActivo = false;
            for (let i = 0; i < mineroRigs.length; i++) mineroRigs[i]?.setParpadeo?.(1.0);
        }
    }

    // ── Actualizar cámaras ───────────────────────────────────────────────
    gestorCams.actualizar(ultimoFrame, dt);

    // ── Director ─────────────────────────────────────────────────────────
    if (director && director.activo && ultimoFrame) {
        director.tick(ultimoFrame, ahoraMs);
    }

    // ── Animaciones del mundo ────────────────────────────────────────────
    if (mina3d && ultimoFrame) {
        mina3d.animarAltares(ahoraMs / 1000, (ultimoFrame.offering_turns ?? 0) > 0);
    }

    // ── Viñeta de terror ─────────────────────────────────────────────────
    _actualizarVineta();

    // ── Audio procedural ─────────────────────────────────────────────────
    if (tioRig) {
        _audio.tick(dt, tioRig.intensidadTerror);
    }

    // ── Renderizar ───────────────────────────────────────────────────────
    renderer.render(escena, gestorCams.camActual);
}

// ════════════════════════════════════════════════════════════════════════
// HUD
// ════════════════════════════════════════════════════════════════════════

function _actualizarHUD(frame) {
    // Turno
    const eTurno = document.getElementById('hud-turno');
    if (eTurno) eTurno.textContent = `Turno ${frame.turn}`;

    // Panel de mineros
    const eMineros = document.getElementById('hud-mineros');
    if (eMineros && frame.mineros) {
        const esDuel = (modoPartida === 'duel');
        eMineros.innerHTML = frame.mineros.map((m, i) => {
            const bat    = typeof m.bateria === 'number' ? Math.round(m.bateria) : '?';
            const carga  = m.load_level !== undefined ? m.load_level : (m.nivel_carga !== undefined ? m.nivel_carga : '?');
            const plata  = m.silver ?? m.plata ?? 0;
            const oro    = m.gold   ?? m.oro   ?? 0;
            const escapado = !!(m.escaped || m.escapado);
            const vivo     = m.alive ?? m.vivo ?? true;
            const bs     = m.score_bs ?? (escapado ? (plata * 30 + oro * 70) : 0);
            const estado = !vivo ? '☠' : escapado ? '🚪' : '⛏';
            // En duelo: indicador visual de cuadrilla
            const cuadrilla = m.cuadrilla ?? (i < 2 ? 'a' : 'b');
            const tagDuel = esDuel
                ? `<span class="duel-tag duel-${cuadrilla}">■</span>`
                : '';
            const botinTxt = escapado
                ? `&nbsp;🥈${plata} 🥇${oro} · <b>${bs} Bs</b>`
                : `&nbsp;🥈${plata} 🥇${oro}`;
            return `<div class="hud-minero">
                ${tagDuel}${estado} M${i + 1} &nbsp;🔋${bat}% &nbsp;⚖${carga} ${botinTxt}
            </div>`;
        }).join('');
    }

    // Ofrenda activa
    const eOfrenda = document.getElementById('hud-ofrenda');
    const eOfVal   = document.getElementById('hud-ofrenda-val');
    const ot = frame.offering_turns ?? 0;
    if (eOfrenda) eOfrenda.style.display = ot > 0 ? 'flex' : 'none';
    if (eOfVal)   eOfVal.textContent = ot;
}

/** Muestra un mensaje temporal en el HUD de eventos (fadeout 2.5 s). */
function _mostrarEvento(texto) {
    const contenedor = document.getElementById('hud-eventos');
    if (!contenedor) return;

    const div = document.createElement('div');
    div.className = 'hud-evento evento-msg';
    div.textContent = texto;
    contenedor.appendChild(div);

    // Fade-out manual tras la animación CSS (2.5 s)
    setTimeout(() => {
        if (div.parentNode) div.parentNode.removeChild(div);
    }, 3000);
}

/** Ajusta la opacidad de la viñeta roja según cercanía del Tío, nivel de terror y flash de captura. */
function _actualizarVineta() {
    const vineta = document.getElementById('vineta');
    if (!vineta) return;

    if (gestorCams?.capturaActiva) {
        const cap = gestorCams.capturaOverlay;
        const opCap = Math.min(0.95, 0.35 + cap.flash * 0.60 + cap.fade * 0.50);
        vineta.style.opacity = opCap.toFixed(3);
        return;
    }

    // Desactivada por opción de accesibilidad
    if (!_opciones.vineta) { vineta.style.opacity = '0'; return; }

    if (!ultimoFrame || !ultimoFrame.tio || !ultimoFrame.mineros) return;

    // Tomamos el minero que corresponde a la cámara FP activa (simplificación Fase 4)
    const m   = ultimoFrame.mineros[0];
    const tio = ultimoFrame.tio;
    if (!m || !m.vivo) { vineta.style.opacity = '0'; return; }

    // Distancia euclídea en celdas
    const dist = Math.sqrt(
        (m.fila - tio.fila) ** 2 +
        (m.col  - tio.col ) ** 2
    );

    // Terror por distancia (0-1): máx a dist≤1, decae hasta 0 a dist=6
    const terrorDist = dist <= 1 ? 1.0
        : dist <= 6 ? (6 - dist) / 5
        : 0;

    // Combinar con la intensidadTerror del TioRig (modo/aura)
    const terrorTotal = Math.max(terrorDist, (tioRig?.intensidadTerror ?? 0) * 0.4);
    const opacidad = terrorTotal * 0.75;
    vineta.style.opacity = opacidad.toFixed(3);
}

// ════════════════════════════════════════════════════════════════════════
// SISTEMA DE TERROR — Sacudida de cámara y parpadeo de linternas
// ════════════════════════════════════════════════════════════════════════

/**
 * Aplica un resorte amortiguado a las variables de sacudida y
 * desplaza la cámara activa proporcionalmente al nivel de terror.
 * No asigna objetos nuevos; usa variables de módulo preinicializadas.
 *
 * @param {number} terror - Intensidad (0-1) del TioRig
 * @param {number} dt     - Delta time en segundos
 */
function _actualizarSacudidaCamara(terror, dt) {
    if (!gestorCams) return;

    // Kick periódico proporcional al terror (una pisada cada ~0.4s en persecución)
    const intervalPisada = terror > 0.5 ? 0.35 : terror > 0.2 ? 0.55 : 0.9;
    _tPisada += dt;
    if (_tPisada >= intervalPisada && terror > 0.1) {
        _tPisada = 0;
        const amplitud = terror * 0.028;
        // Kick aleatorio basado en sin/cos de tAnim para evitar new Random
        const angK = (Date.now() % 6283) / 1000; // pseudoaleatorio sin new
        _sacudidaVelX += Math.sin(angK) * amplitud;
        _sacudidaVelY += Math.cos(angK * 1.3) * amplitud;
    }

    // Resorte amortiguado (k=120, amort=12)
    const k = 120, c = 12;
    _sacudidaVelX += (-k * _sacudidaX) * dt;
    _sacudidaVelY += (-k * _sacudidaY) * dt;
    _sacudidaVelX -= c * _sacudidaVelX * dt;
    _sacudidaVelY -= c * _sacudidaVelY * dt;
    _sacudidaX += _sacudidaVelX * dt;
    _sacudidaY += _sacudidaVelY * dt;

    // Aplicar offset a la posición de la cámara activa
    const cam = gestorCams.camActual;
    if (cam) {
        cam.position.x += _sacudidaX;
        cam.position.y += _sacudidaY;
    }
}

/**
 * Hace parpadear las linternas de los mineros vivos (efecto de rugido del Tío).
 * Solo afecta la intensidad de la SpotLight interna del MineroRig.
 */
function _parpadeoLinternas() {
    const t = Date.now();
    for (let i = 0; i < mineroRigs.length; i++) {
        const rig = mineroRigs[i];
        if (!rig || !rig.setParpadeo) continue;
        // Parpadeo: oscilación muy rápida con pseudoaleatoriedad por índice
        const factor = 0.25 + 0.75 * Math.abs(Math.sin((t / 80 + i * 1.7)));
        rig.setParpadeo(factor);
    }
}

// ════════════════════════════════════════════════════════════════════════
// TECLADO EN PARTIDA
// ════════════════════════════════════════════════════════════════════════

const _DELTA_DIR = { N: [-1, 0], S: [1, 0], E: [0, 1], O: [0, -1] };

function _esCeldaLibre(fila, col) {
    const g = datosMapa?.grid;
    if (!g || fila < 0 || col < 0 || fila >= g.length || col >= g[0].length) return true;
    return g[fila][col] !== 1;
}

/**
 * Convierte el yaw de la cámara FP y una tecla ('w','s','a','d') en
 * dirección cardinal discreta ('N','S','E','O') con asistencia de esquina:
 * si la dirección principal choca contra muro pero miras parcialmente hacia un
 * pasillo lateral abierto, redirige a esa entrada abierta.
 */
function _dirDesdeYaw(yaw, tecla) {
    let ang = yaw;
    if (tecla === 's') ang += Math.PI;
    else if (tecla === 'a') ang += Math.PI / 2;
    else if (tecla === 'd') ang -= Math.PI / 2;
    const vx = -Math.sin(ang); // +X = Este (col+1)
    const vz = -Math.cos(ang); // -Z = Norte (fila-1)

    const dirX = vx >= 0 ? 'E' : 'O';
    const dirZ = vz <= 0 ? 'N' : 'S';
    const principal  = Math.abs(vx) >= Math.abs(vz) ? dirX : dirZ;
    const secundaria = Math.abs(vx) >= Math.abs(vz) ? dirZ : dirX;
    const pesoSec    = Math.min(Math.abs(vx), Math.abs(vz));

    // Asistencia para entrar por caminos cuando la cámara apunta en diagonal (>~12°)
    if (pesoSec >= 0.20 && ultimoFrame) {
        const actor = (modoPartida === 'tio')
            ? ultimoFrame.tio
            : ultimoFrame.mineros?.[0];
        if (actor && typeof actor.fila === 'number' && typeof actor.col === 'number') {
            const [dr1, dc1] = _DELTA_DIR[principal];
            if (!_esCeldaLibre(actor.fila + dr1, actor.col + dc1)) {
                const [dr2, dc2] = _DELTA_DIR[secundaria];
                if (_esCeldaLibre(actor.fila + dr2, actor.col + dc2)) {
                    return secundaria;
                }
            }
        }
    }
    return principal;
}

function _enviarPasoJugador(tecla) {
    if (!gestorCams || (modoPartida !== 'human' && modoPartida !== 'tio')) return;
    const dir = _dirDesdeYaw(gestorCams.yawActual, tecla);
    net.enviarInput({ type: 'step_dir', dir });
}

function _solicitarPaso(tecla) {
    const turnoActual = ultimoFrame?.turn ?? 0;
    if (_pasoEnviadoEnTurno !== turnoActual) {
        _pasoEnviadoEnTurno = turnoActual;
        _enviarPasoJugador(tecla);
    } else if (_colaPasos.length < 1 && _colaPasos[0] !== tecla) {
        _colaPasos.push(tecla);
    }
}

function _procesarPasoTurno(turno) {
    if (modoPartida !== 'human' && modoPartida !== 'tio') return;
    if (_colaPasos.length > 0) {
        const sig = _colaPasos.shift();
        _pasoEnviadoEnTurno = turno;
        _enviarPasoJugador(sig);
    } else if (_teclasDirActivas.length > 0) {
        const activa = _teclasDirActivas[_teclasDirActivas.length - 1];
        _pasoEnviadoEnTurno = turno;
        _enviarPasoJugador(activa);
    }
}

function _registrarTeclasPartida() {
    _listenerTeclas = (e) => {
        if (!gestorCams) return;

        // ── Cámaras ──────────────────────────────────────────────────────
        if (e.key === '0') { e.preventDefault(); gestorCams.setCamara(0); return; }
        if (e.key === '1') { gestorCams.setCamara(1); return; }
        if (e.key === '2') { gestorCams.setCamara(2); return; }
        if (e.key === '3') { gestorCams.setCamara(3); return; }
        if (e.key === '4' && mineroRigs.length >= 4) { gestorCams.setCamara(4); return; }
        if (e.key === 't' || e.key === 'T') { gestorCams.setCamara('t'); return; }
        if (e.key === 'Tab') {
            e.preventDefault();
            gestorCams.setCamara('tab');
            return;
        }
        if (e.key === 'c' || e.key === 'C') {
            if (director) {
                if (director.activo) director.desactivar();
                else director.activar();
            }
            return;
        }

        // ── Pausa ─────────────────────────────────────────────────────────
        if (e.key === 'Escape') {
            e.preventDefault();
            enPausa = !enPausa;
            if (enPausa) {
                net.enviarPausa();
                mostrarPantalla('pantalla-pausa');
            } else {
                net.enviarReanudar();
                mostrarPantalla('pantalla-partida');
            }
            return;
        }

        // ── Velocidad (observer / duel / replay) ──────────────────────────
        if (e.key === '+' || e.key === '=') { net.enviarVelocidad(2); return; }
        if (e.key === '-') { net.enviarVelocidad(1); return; }

        // ── Flechas: rotación libre de cámara en primera persona ─────────
        if (e.key === 'ArrowLeft')  { e.preventDefault(); gestorCams.rotarFP( 0.14,  0); return; }
        if (e.key === 'ArrowRight') { e.preventDefault(); gestorCams.rotarFP(-0.14,  0); return; }
        if (e.key === 'ArrowUp')    { e.preventDefault(); gestorCams.rotarFP( 0,  0.10); return; }
        if (e.key === 'ArrowDown')  { e.preventDefault(); gestorCams.rotarFP( 0, -0.10); return; }

        // ── Acciones del minero humano (Entrar a la mina) ────────────────
        if (modoPartida === 'human') {
            const k = e.key.toLowerCase();
            if (k === 'w' || k === 's' || k === 'a' || k === 'd') {
                e.preventDefault();
                if (e.repeat) return; // evita pasos fantasmas acumulados tras soltar la tecla
                if (!_teclasDirActivas.includes(k)) _teclasDirActivas.push(k);
                _solicitarPaso(k);
                return;
            }
            if (e.repeat) return;
            if (k === 'e') { e.preventDefault(); net.enviarInput({ type: 'offer' }); return; }
            if (k === 'f') { e.preventDefault(); net.enviarInput({ type: 'light' }); return; }
            if (k === 'q') { e.preventDefault(); net.enviarInput({ type: 'drop' }); return; }
            if (k === ' ') { e.preventDefault(); net.enviarInput({ type: 'wait' }); return; }
        }

        // ── Acciones del Supay humano (Modo Supay) ───────────────────────
        if (modoPartida === 'tio') {
            const k = e.key.toLowerCase();
            if (k === 'w' || k === 's' || k === 'a' || k === 'd') {
                e.preventDefault();
                if (e.repeat) return;
                if (!_teclasDirActivas.includes(k)) _teclasDirActivas.push(k);
                _solicitarPaso(k);
                return;
            }
            if (e.repeat) return;
            if (k === 'r')     { e.preventDefault(); net.enviarInput({ type: 'roar' }); return; }
            if (k === 'g')     { e.preventDefault(); net.enviarInput({ type: 'darkness' }); return; }
            if (k === 'shift') {
                e.preventDefault();
                const dir = _dirDesdeYaw(gestorCams.yawActual, 'w');
                net.enviarInput({ type: 'charge', dir });
                return;
            }
        }
    };

    _listenerTeclasUp = (e) => {
        const k = e.key.toLowerCase();
        const idx = _teclasDirActivas.indexOf(k);
        if (idx !== -1) _teclasDirActivas.splice(idx, 1);
    };

    window.addEventListener('keydown', _listenerTeclas);
    window.addEventListener('keyup', _listenerTeclasUp);
}

function _desregistrarTeclasPartida() {
    _teclasDirActivas.length = 0;
    _colaPasos.length = 0;
    document.querySelectorAll('#tactil-dpad .btn-dir.presionado').forEach(b => b.classList.remove('presionado'));
    if (_listenerTeclas) {
        window.removeEventListener('keydown', _listenerTeclas);
        _listenerTeclas = null;
    }
    if (_listenerTeclasUp) {
        window.removeEventListener('keyup', _listenerTeclasUp);
        _listenerTeclasUp = null;
    }
}

// ════════════════════════════════════════════════════════════════════════
// CONTROLES TÁCTILES (CELULAR)
// ════════════════════════════════════════════════════════════════════════

let _tactilInicializado = false;
let _velTactil = 1;

function _actualizarBotonCamaraTactil(camId) {
    document.querySelectorAll('#tactil-camaras .btn-cam').forEach(btn => {
        if (btn.dataset.cam === 'c') return;
        btn.classList.toggle('activo', btn.dataset.cam === String(camId));
    });
}

function _configurarControlesTactiles(numMineros) {
    _registrarControlesTactiles();

    const esJugador = (modoPartida === 'human' || modoPartida === 'tio');
    const esTio = (modoPartida === 'tio');
    const tactilJuego = document.getElementById('tactil-juego');
    if (tactilJuego) tactilJuego.style.display = esJugador ? 'flex' : 'none';

    const btnM4 = document.getElementById('btn-cam-m4');
    if (btnM4) btnM4.style.display = numMineros >= 4 ? '' : 'none';

    const btnDir = document.getElementById('btn-cam-dir');
    if (btnDir) {
        btnDir.style.display = esJugador ? 'none' : '';
        btnDir.classList.remove('activo');
    }

    const btnVel = document.getElementById('btn-tactil-vel');
    if (btnVel) {
        _velTactil = 1;
        btnVel.textContent = '1x';
        btnVel.style.display = esJugador ? 'none' : '';
    }

    document.querySelectorAll('#tactil-acciones .act-human').forEach(b => {
        b.style.display = modoPartida === 'human' ? '' : 'none';
    });
    document.querySelectorAll('#tactil-acciones .act-tio').forEach(b => {
        b.style.display = esTio ? '' : 'none';
    });

    const camInicial = modoPartida === 'human' ? '1' : esTio ? 't' : '0';
    _actualizarBotonCamaraTactil(camInicial);
}

function _registrarControlesTactiles() {
    if (_tactilInicializado) return;
    _tactilInicializado = true;

    document.querySelectorAll('#tactil-camaras .btn-cam').forEach(btn => {
        btn.addEventListener('click', () => {
            if (!gestorCams) return;
            const c = btn.dataset.cam;
            if (c === 'c') {
                if (director) {
                    if (director.activo) director.desactivar();
                    else director.activar();
                    btn.classList.toggle('activo', !!director.activo);
                }
                return;
            }
            const id = (c === 't') ? 't' : Number(c);
            gestorCams.setCamara(id);
            _actualizarBotonCamaraTactil(c);
        });
    });

    const btnVel = document.getElementById('btn-tactil-vel');
    if (btnVel) {
        btnVel.addEventListener('click', () => {
            _velTactil = _velTactil === 1 ? 2 : 1;
            btnVel.textContent = `${_velTactil}x`;
            net.enviarVelocidad(_velTactil);
        });
    }

    const btnPausa = document.getElementById('btn-tactil-pausa');
    if (btnPausa) {
        btnPausa.addEventListener('click', () => {
            if (!gestorCams) return;
            enPausa = !enPausa;
            if (enPausa) {
                net.enviarPausa();
                mostrarPantalla('pantalla-pausa');
            } else {
                net.enviarReanudar();
                mostrarPantalla('pantalla-partida');
            }
        });
    }

    document.querySelectorAll('#tactil-dpad .btn-dir').forEach(btn => {
        const dir = btn.dataset.dir;
        const _soltar = () => {
            btn.classList.remove('presionado');
            const idx = _teclasDirActivas.indexOf(dir);
            if (idx !== -1) _teclasDirActivas.splice(idx, 1);
        };
        btn.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            if (!gestorCams || (modoPartida !== 'human' && modoPartida !== 'tio')) return;
            btn.classList.add('presionado');
            if (!_teclasDirActivas.includes(dir)) _teclasDirActivas.push(dir);
            _solicitarPaso(dir);
            try { btn.setPointerCapture?.(e.pointerId); } catch (_) {}
        });
        btn.addEventListener('pointerup', _soltar);
        btn.addEventListener('pointercancel', _soltar);
        btn.addEventListener('lostpointercapture', _soltar);
        btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });

    document.querySelectorAll('#tactil-acciones .btn-act').forEach(btn => {
        btn.addEventListener('click', () => {
            if (!gestorCams) return;
            const act = btn.dataset.act;
            if (act === 'charge') {
                const dir = _dirDesdeYaw(gestorCams.yawActual, 'w');
                net.enviarInput({ type: 'charge', dir });
            } else {
                net.enviarInput({ type: act });
            }
        });
    });
}

// ════════════════════════════════════════════════════════════════════════
// FIN DE PARTIDA
// ════════════════════════════════════════════════════════════════════════

function _terminarPartida(frame) {
    // Parar bucle de render y teclado
    if (renderer) renderer.setAnimationLoop(null);
    _desregistrarTeclasPartida();
    net.disconnect();

    const mineros   = frame.mineros || [];
    const esDuel    = (modoPartida === 'duel');

    // ── Informe normal (modos A/B/C) ──────────────────────────────────────
    if (!esDuel) {
        const escapados = mineros.filter(m => m.escaped || m.escapado).length;
        const total     = mineros.length;

        let totalPlata = 0, totalOro = 0, totalBs = 0;
        mineros.forEach(m => {
            const escapado = !!(m.escaped || m.escapado);
            const plata    = m.silver ?? m.plata ?? 0;
            const oro      = m.gold   ?? m.oro   ?? 0;
            const bs       = m.score_bs ?? (escapado ? (plata * 30 + oro * 70) : 0);
            if (escapado) {
                totalPlata += plata;
                totalOro   += oro;
                totalBs    += bs;
            }
        });

        const eTitulo = document.getElementById('inf-titulo');
        if (eTitulo) {
            if (escapados === total)  eTitulo.textContent = '🏆 ¡Expedición exitosa!';
            else if (escapados === 0) eTitulo.textContent = '☠ La mina reclamó a todos';
            else                      eTitulo.textContent = 'Informe de la Expedición';
        }

        const eRes = document.getElementById('informe-resultado');
        if (eRes) {
            eRes.textContent = `${escapados} / ${total} mineros escaparon · Total: ${totalBs} Bs (${totalPlata} Plata · ${totalOro} Oro)`;
        }

        const eTurnos = document.getElementById('informe-turnos');
        if (eTurnos) eTurnos.textContent = `Turnos totales: ${frame.turn}`;

        const eDetalle = document.getElementById('inf-detalle');
        if (eDetalle && mineros.length > 0) {
            eDetalle.innerHTML = mineros.map((m, i) => {
                const escapado = !!(m.escaped || m.escapado);
                const vivo     = m.alive   ?? m.vivo ?? true;
                const estado   = !vivo ? '☠' : escapado ? '🚪' : '⛏';
                const plata    = m.silver ?? m.plata ?? 0;
                const oro      = m.gold   ?? m.oro   ?? 0;
                const bs       = m.score_bs ?? (escapado ? (plata * 30 + oro * 70) : 0);
                const causa    = !vivo    ? 'atrapado por El Tío'
                               : escapado ? (bs > 0 ? 'escapó con botín' : 'escapó sin botín')
                               : 'batería agotada';
                return `<div class="inf-minero-row">
                    <span class="inf-estado">${estado}</span>
                    <span class="inf-nombre">Minero ${i + 1}</span>
                    <span class="inf-minerales">🥈${plata} 🥇${oro}</span>
                    <span class="inf-bs">${bs} Bs</span>
                    <span class="inf-causa">${causa}</span>
                </div>`;
            }).join('');
        }

    // ── Informe de Duelo (modo D) ─────────────────────────────────────────
    } else {
        // Calcular Bs y minerales por cuadrilla
        let bsA = 0, bsB = 0, escA = 0, escB = 0;
        let plataA = 0, oroA = 0, plataB = 0, oroB = 0;
        mineros.forEach(m => {
            const cuadrilla = m.cuadrilla ?? (m.id < 2 ? 'a' : 'b');
            const escapado  = !!(m.escaped || m.escapado);
            const plata     = m.silver ?? m.plata ?? 0;
            const oro       = m.gold   ?? m.oro   ?? 0;
            const bs        = m.score_bs ?? (escapado ? (plata * 30 + oro * 70) : 0);
            if (cuadrilla === 'a') {
                bsA += bs;
                if (escapado) { escA++; plataA += plata; oroA += oro; }
            } else {
                bsB += bs;
                if (escapado) { escB++; plataB += plata; oroB += oro; }
            }
        });
        const ganaA = bsA >= bsB;

        const eTitulo = document.getElementById('inf-titulo');
        if (eTitulo) {
            eTitulo.textContent = ganaA
                ? '⚔ Cuadrilla A vence el Duelo'
                : '⚔ Cuadrilla B vence el Duelo';
        }
        const eRes = document.getElementById('informe-resultado');
        if (eRes) eRes.textContent = `Duelo de Cerebros · Turno ${frame.turn}`;

        const eTurnos = document.getElementById('informe-turnos');
        if (eTurnos) eTurnos.textContent = '';

        const eDetalle = document.getElementById('inf-detalle');
        if (eDetalle) {
            eDetalle.innerHTML = `
            <table class="inf-duel-ranking">
              <thead>
                <tr>
                  <th>Cuadrilla</th>
                  <th>Cerebro</th>
                  <th>Escapados</th>
                  <th>Botín</th>
                  <th>Bs totales</th>
                </tr>
              </thead>
              <tbody>
                <tr class="${ganaA ? 'ganadora' : ''}">
                  <td><span class="duel-tag duel-a">■</span> Cuadrilla A</td>
                  <td class="tag-a">${frame.miners?.[0]?.brain ?? frame.mineros?.[0]?.brain ?? '—'}</td>
                  <td>${escA} / 2</td>
                  <td>🥈${plataA} 🥇${oroA}</td>
                  <td>${bsA} Bs</td>
                </tr>
                <tr class="${!ganaA ? 'ganadora' : ''}">
                  <td><span class="duel-tag duel-b">■</span> Cuadrilla B</td>
                  <td class="tag-b">${frame.miners?.[2]?.brain ?? frame.mineros?.[2]?.brain ?? '—'}</td>
                  <td>${escB} / 2</td>
                  <td>🥈${plataB} 🥇${oroB}</td>
                  <td>${bsB} Bs</td>
                </tr>
              </tbody>
            </table>
            <div class="inf-minero-row" style="margin-top:8px;font-size:0.7rem;color:#666">
              Detalle individual:
            </div>
            ${mineros.map((m, i) => {
                const cuadrilla = m.cuadrilla ?? (m.id < 2 ? 'a' : 'b');
                const escapado  = !!(m.escaped || m.escapado);
                const vivo      = m.alive   ?? m.vivo ?? true;
                const estado    = !vivo ? '☠' : escapado ? '🚪' : '⛏';
                const plata     = m.silver ?? m.plata ?? 0;
                const oro       = m.gold   ?? m.oro   ?? 0;
                const bs        = m.score_bs ?? (escapado ? (plata * 30 + oro * 70) : 0);
                return `<div class="inf-minero-row">
                    <span class="duel-tag duel-${cuadrilla}">■</span>
                    <span class="inf-estado">${estado}</span>
                    <span class="inf-nombre">M${i + 1}</span>
                    <span class="inf-minerales">🥈${plata} 🥇${oro}</span>
                    <span class="inf-bs">${bs} Bs</span>
                </div>`;
            }).join('')}`;
        }
    }

    mostrarPantalla('pantalla-informe');

    // Música de fin de partida (victoria / derrota)
    if (esDuel) {
        _audio.victoria();
    } else {
        const escapadosTot = mineros.filter(m => m.escaped || m.escapado).length;
        if (escapadosTot > 0) _audio.victoria();
        else                  _audio.derrota();
    }

    // Liberar recursos 3D
    _limpiarPartida();
}

function _limpiarPartida() {
    window.removeEventListener('resize', _onResize);

    mineroRigs.forEach(r => r.dispose());
    mineroRigs = [];

    if (tioRig)     { tioRig.dispose();     tioRig     = null; }
    if (mina3d)     { mina3d.dispose();     mina3d     = null; }
    if (gestorCams) { gestorCams.dispose(); gestorCams = null; }
    if (renderer) {
        renderer.dispose();
        try { renderer.getContext()?.getExtension('WEBGL_lose_context')?.loseContext(); } catch (_) {}
        renderer = null;
        _reemplazarCanvas('canvas-juego');
    }
    _parpadeoActivo = false;
    director    = null;
    gestorAnim  = null;
    ultimoFrame = null;
    escena      = null;
    enPausa     = false;

    // Resetear estado de sacudida para la próxima partida
    _sacudidaX = _sacudidaY = _sacudidaVelX = _sacudidaVelY = _tPisada = 0;

    // Resetear estado de audio (el singleton sigue vivo, solo se reinician rastreadores)
    _modoTioAnterior    = 0;
    _turnoAnterior      = -1;
    _posMinerosAnterior = [];
}

// ════════════════════════════════════════════════════════════════════════
// NAVEGACIÓN DE MENÚ
// ════════════════════════════════════════════════════════════════════════

function _inicializarMenu() {
    // ── Menú principal ───────────────────────────────────────────────────
    _on('btn-jugar',      'click', () => { _refrescarReplays(); mostrarPantalla('pantalla-modos'); });
    _on('btn-personajes', 'click', () => mostrarPantalla('pantalla-personajes'));
    _on('btn-como',       'click', () => mostrarPantalla('pantalla-como'));
    _on('btn-opciones',   'click', () => mostrarPantalla('pantalla-opciones'));
    _on('btn-acerca',     'click', () => mostrarPantalla('pantalla-como'));

    _inicializarVisorPersonajes();

    // ── Botones con data-volver ──────────────────────────────────────────
    document.querySelectorAll('[data-volver]').forEach(btn => {
        btn.addEventListener('click', () => mostrarPantalla(btn.dataset.volver));
    });

    // ── Modo cards: sincronizar con sel-modo ─────────────────────────────
    const _actualizarUIModo = (modo) => {
        const duelConfig   = document.getElementById('duel-config');
        const replayConfig = document.getElementById('replay-config');
        const lblBrainA    = document.getElementById('lbl-brain-a');
        const lblMineros   = document.getElementById('lbl-mineros');
        const esDuel   = (modo === 'duel');
        const esReplay = (modo === 'replay');
        if (duelConfig)   duelConfig.style.display   = esDuel   ? 'flex' : 'none';
        if (replayConfig) replayConfig.style.display = esReplay ? 'flex' : 'none';
        if (lblBrainA)    lblBrainA.style.display    = (esDuel || esReplay) ? 'none' : '';
        if (lblMineros)   lblMineros.style.display   = (esDuel || esReplay) ? 'none' : '';
    };

    document.querySelectorAll('.modo-card').forEach(card => {
        card.addEventListener('mouseenter', () => {
            _modos3d?.setModo(card.dataset.modo);
        });
        card.addEventListener('click', () => {
            document.querySelectorAll('.modo-card').forEach(c => c.classList.remove('seleccionado'));
            card.classList.add('seleccionado');
            const selModo = document.getElementById('sel-modo');
            if (selModo) selModo.value = card.dataset.modo;
            _actualizarUIModo(card.dataset.modo);
            _modos3d?.setModo(card.dataset.modo);
        });
    });
    const modosGridEl = document.querySelector('#pantalla-modos .modos-grid');
    if (modosGridEl) {
        modosGridEl.addEventListener('mouseleave', () => {
            const modoSel = document.querySelector('#pantalla-modos .modo-card.seleccionado')?.dataset.modo
                || document.getElementById('sel-modo')?.value
                || 'observer';
            _modos3d?.setModo(modoSel);
        });
    }
    // Sincronizar en sentido inverso: cambio en <select> → resalta card
    const selModoEl = document.getElementById('sel-modo');
    if (selModoEl) {
        selModoEl.addEventListener('change', () => {
            document.querySelectorAll('.modo-card').forEach(c => {
                c.classList.toggle('seleccionado', c.dataset.modo === selModoEl.value);
            });
            _actualizarUIModo(selModoEl.value);
            _modos3d?.setModo(selModoEl.value);
        });
    }

    // ── Iniciar partida ──────────────────────────────────────────────────
    _on('btn-iniciar', 'click', () => {
        const modo       = _val('sel-modo')     || 'observer';
        const numMineros = parseInt(_val('sel-mineros') || '1', 10);
        const seed       = parseInt(_val('inp-seed')    || '42', 10);
        const epsilon    = parseFloat(_val('inp-epsilon') || '0.05');

        if (modo === 'duel') {
            const brainA = _val('sel-brain-a2') || '';
            const brainB = _val('sel-brain-b')  || '';
            startGame({ modo, seed, brain_a: brainA, brain_b: brainB, epsilon });
        } else if (modo === 'replay') {
            const selRep = document.getElementById('sel-replay');
            const replayPath = selRep?.value || '';
            if (!replayPath) {
                alert('No hay replays disponibles todavía. Juega una partida en Modo Observar o Duelo primero.');
                return;
            }
            const optSel = selRep.options[selRep.selectedIndex];
            const minRep = parseInt(optSel?.dataset?.miners || '3', 10);
            startGame({ modo, num_mineros: minRep, replay_path: replayPath, seed });
        } else {
            const brainId = _val('sel-brain') || null;
            startGame({ modo, num_mineros: numMineros, seed, brain_id: brainId, epsilon });
        }
    });

    // ── Pausa ────────────────────────────────────────────────────────────
    _on('btn-reanudar', 'click', () => {
        enPausa = false;
        net.enviarReanudar();
        mostrarPantalla('pantalla-partida');
    });
    _on('btn-reiniciar', 'click', () => {
        if (renderer) renderer.setAnimationLoop(null);
        _desregistrarTeclasPartida();
        net.disconnect();
        _limpiarPartida();
        mostrarPantalla('pantalla-modos');
    });
    _on('btn-salir-pausa', 'click', () => {
        if (renderer) renderer.setAnimationLoop(null);
        _desregistrarTeclasPartida();
        net.disconnect();
        _limpiarPartida();
        mostrarPantalla('pantalla-menu');
    });
    // Opciones desde la pausa: volver a partida al cerrar opciones
    _on('btn-opciones-pausa', 'click', () => mostrarPantalla('pantalla-opciones'));

    // ── Informe ──────────────────────────────────────────────────────────
    _on('btn-repetir',     'click', () => {
        if (_ultimaConfigSesion) {
            startGame({ ..._ultimaConfigSesion });
        } else {
            mostrarPantalla('pantalla-modos');
        }
    });
    _on('btn-cambiar-modo','click', () => mostrarPantalla('pantalla-modos'));
    _on('btn-volver-menu', 'click', () => mostrarPantalla('pantalla-menu'));

    // ── Pantalla de Opciones ─────────────────────────────────────────────
    _inicializarOpciones();
}

function _inicializarVisorPersonajes() {
    const animsMinero = document.getElementById('visor-anims-minero');
    const animsTio    = document.getElementById('visor-anims-tio');
    const lblLinterna = document.getElementById('lbl-visor-linterna');

    document.querySelectorAll('.btn-visor[data-personaje]').forEach(btn => {
        btn.addEventListener('click', () => {
            const p = btn.dataset.personaje;
            document.querySelectorAll('.btn-visor[data-personaje]').forEach(b => b.classList.remove('activo'));
            btn.classList.add('activo');

            const esMinero = (p === 'minero');
            if (animsMinero) animsMinero.style.display = esMinero ? '' : 'none';
            if (animsTio)    animsTio.style.display    = esMinero ? 'none' : '';
            if (lblLinterna) lblLinterna.style.display = esMinero ? '' : 'none';

            // Marcar primera animación activa del personaje seleccionado
            const cont = esMinero ? animsMinero : animsTio;
            if (cont) {
                cont.querySelectorAll('.btn-visor-anim').forEach((b, idx) => {
                    b.classList.toggle('activo', idx === 0);
                });
            }
            _visorPersonajes?.seleccionarPersonaje(p);
        });
    });

    document.querySelectorAll('.btn-visor-anim[data-anim]').forEach(btn => {
        btn.addEventListener('click', () => {
            const grupo = btn.closest('.visor-anim-grid');
            grupo?.querySelectorAll('.btn-visor-anim').forEach(b => b.classList.remove('activo'));
            btn.classList.add('activo');
            _visorPersonajes?.setAnimacion(btn.dataset.anim);
        });
    });

    const chkLuz = document.getElementById('chk-visor-luz');
    if (chkLuz) {
        chkLuz.addEventListener('change', () => _visorPersonajes?.setLuzEstudio(chkLuz.checked));
    }

    const chkLinterna = document.getElementById('chk-visor-linterna');
    if (chkLinterna) {
        chkLinterna.addEventListener('change', () => _visorPersonajes?.setLinternaMinero(chkLinterna.checked));
    }

    _on('btn-visor-reset', 'click', () => _visorPersonajes?.resetearVista());
}

// ── Helpers de DOM ───────────────────────────────────────────────────────

function _on(id, evento, cb) {
    const el = document.getElementById(id);
    if (el) el.addEventListener(evento, cb);
}

function _val(id) {
    const el = document.getElementById(id);
    return el ? el.value : '';
}

// ════════════════════════════════════════════════════════════════════════
// OPCIONES
// ════════════════════════════════════════════════════════════════════════

/**
 * Inicializa los controles de la pantalla de Opciones:
 * presets de calidad, sacudida, parpadeo, viñeta y tick.
 */
function _inicializarOpciones() {
    // En celular, usar calidad ligera ("baja") por defecto para carga rápida y fluidez
    if (_esMovil()) {
        _opciones.preset = 'baja';
        document.querySelectorAll('.btn-preset').forEach(b => {
            b.classList.toggle('activo', b.dataset.preset === 'baja');
        });
    }

    _on('btn-carga-volver', 'click', () => {
        if (renderer) renderer.setAnimationLoop(null);
        _desregistrarTeclasPartida();
        net.disconnect();
        _limpiarPartida();
        _ocultarOverlayCarga();
        mostrarPantalla('pantalla-modos');
    });

    // ── Presets de calidad ───────────────────────────────────────────────
    document.querySelectorAll('.btn-preset').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.btn-preset').forEach(b => b.classList.remove('activo'));
            btn.classList.add('activo');
            _opciones.preset = btn.dataset.preset;
        });
    });

    // ── Sacudida de cámara ───────────────────────────────────────────────
    const sliderSacudida = document.getElementById('opt-sacudida');
    const valSacudida    = document.getElementById('opt-sacudida-val');
    if (sliderSacudida) {
        sliderSacudida.addEventListener('input', () => {
            _opciones.sacudida = parseFloat(sliderSacudida.value);
            if (valSacudida) valSacudida.textContent = `×${_opciones.sacudida.toFixed(1)}`;
        });
    }

    // ── Parpadeo de linternas ────────────────────────────────────────────
    const chkParpadeo = document.getElementById('opt-parpadeo');
    if (chkParpadeo) {
        chkParpadeo.addEventListener('change', () => {
            _opciones.parpadeo = chkParpadeo.checked;
        });
    }

    // ── Viñeta ───────────────────────────────────────────────────────────
    const chkVineta = document.getElementById('opt-vineta');
    if (chkVineta) {
        chkVineta.addEventListener('change', () => {
            _opciones.vineta = chkVineta.checked;
            const vineta = document.getElementById('vineta');
            if (vineta && !_opciones.vineta) vineta.style.opacity = '0';
        });
    }

    // ── Tick base ────────────────────────────────────────────────────────
    const sliderTick = document.getElementById('opt-tick');
    const valTick    = document.getElementById('opt-tick-val');
    if (sliderTick) {
        sliderTick.addEventListener('input', () => {
            const v = parseInt(sliderTick.value, 10);
            if (valTick) valTick.textContent = `${v} ms`;
            tickMs = v;
            _tickUsuarioPersonalizado = true;
            // Comunicar al servidor si hay partida activa
            if (net && ultimoFrame) net.enviarVelocidad(450 / v);
        });
    }

    // ── Iniciar AudioContext en primer gesto (política del navegador) ─────
    const _iniciarAudioPrimerGesto = () => {
        _audio.iniciar();
        document.removeEventListener('click',      _iniciarAudioPrimerGesto);
        document.removeEventListener('keydown',    _iniciarAudioPrimerGesto);
        document.removeEventListener('touchstart', _iniciarAudioPrimerGesto);
    };
    document.addEventListener('click',      _iniciarAudioPrimerGesto);
    document.addEventListener('keydown',    _iniciarAudioPrimerGesto);
    document.addEventListener('touchstart', _iniciarAudioPrimerGesto, { passive: true });
}

// ════════════════════════════════════════════════════════════════════════
// ARRANQUE
// ════════════════════════════════════════════════════════════════════════

document.addEventListener('DOMContentLoaded', async () => {
    _inicializarMenu();
    await cargarDatos();
    // El fondo 3D del menú se activa en mostrarPantalla('pantalla-menu')
    // que es llamado por cargarDatos() al terminar con éxito.
});
