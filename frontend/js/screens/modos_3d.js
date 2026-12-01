/**
 * modos_3d.js — Fondo 3D animado de la pantalla de selección de modo (#pantalla-modos)
 *
 * Un único socavón procedural cuyo ambiente (niebla, luces, haces, partículas y
 * elementos 3D) se mezcla suavemente entre los 5 modos de juego:
 *
 *  observer  Mineros-silueta patrullando al fondo; sus linternas cálidas se cruzan en la
 *            oscuridad; polvo dorado.
 *  human     Primera persona avanzando por el túnel: linterna frontal barriendo la roca,
 *            vetas de plata y oro que brillan a los lados, tensión de exploración.
 *  tio       Niebla rojo sangre, silueta demoníaca con cuernos y ojos rojos emergiendo,
 *            brasas subiendo del suelo, palpitación roja (latido).
 *  duel      Haz azul #38BDF8 contra haz naranja #FB923C chocando en el túnel, auroras
 *            opuestas y chispas enfrentadas.
 *  replay    Azul frío #88CCFF, polvo lento, proyector con parpadeo, eco del socavón
 *            (anillos) y destellos suaves.
 *
 * REGLAS (AGENTS.md):
 *  - Three.js r160 puro, 100% procedural (sin texturas, .glb ni .png).
 *  - InstancedMesh para partículas; sin `new` dentro del bucle de animación.
 *  - dispose() limpio.
 *
 * API: new Modos3D(canvas, { calidad: 'baja'|'media'|'alta' })
 *      .iniciar()  .detener()  .setModo(modo, inmediato = false)  .dispose()
 */

import * as THREE from 'three';

// ═══════════════════════════════════════════════════════════════════════════
// CONSTANTES
// ═══════════════════════════════════════════════════════════════════════════

const ORDEN = ['observer', 'human', 'tio', 'duel', 'replay'];
const IDX   = { observer: 0, human: 1, tio: 2, duel: 3, replay: 4 };
const NM    = ORDEN.length;
const TAU   = Math.PI * 2;

// Túnel periódico: todo lo que se desplaza repite cada PERIODO metros (scroll sin saltos)
const PERIODO    = 4.2;
const N_PERIODOS = 10;
const LARGO      = PERIODO * N_PERIODOS;
const RADIO      = 2.6;
const CENTRO_Y   = 1.3;

const CALIDAD = {
    baja:  { dpr: 1.0,  aa: false, polvo: 80,  brasas: 60,  chispas: 70  },
    media: { dpr: 1.25, aa: true,  polvo: 140, brasas: 100, chispas: 110 },
    alta:  { dpr: 1.75, aa: true,  polvo: 220, brasas: 150, chispas: 170 },
};

const AZUL     = 0x38BDF8;   // Duelo: cuadrilla A
const NARANJA  = 0xFB923C;   // Duelo: cuadrilla B
const FRIO     = 0x88CCFF;   // Replay

// Parámetros escalares que se mezclan entre modos (ver _mezclar)
const ESC = ['fogDens', 'exposure', 'hemiInt', 'glowOp', 'beamOp', 'dustOp', 'dustSize',
             'dustVx', 'dustVy', 'dustVz', 'scroll', 'fov', 'spotAngle'];

// Un preset por modo, en el orden de ORDEN
const PRESETS = [
    { // observer — socavón cálido, linternas que se cruzan
        fogDens: 0.058, exposure: 1.10, hemiInt: 0.55, glowOp: 0.50, beamOp: 0.13,
        dustOp: 0.65, dustSize: 1.0, dustVx: 0.00, dustVy: 0.02, dustVz: 0.00,
        scroll: 0.0, fov: 60, spotAngle: 0.26,
        fog: 0x0a0604, hemiSky: 0x3a2814, hemiGnd: 0x0c0705, glow: 0xff9a3c, dust: 0xffd27a,
        spot:  [0xffb35a, 0xffa040, 0xffc878], point: [0xff9a40, 0xff8a30],
    },
    { // human — primera persona, tenso
        fogDens: 0.072, exposure: 1.05, hemiInt: 0.30, glowOp: 0.40, beamOp: 0.06,
        dustOp: 0.55, dustSize: 0.9, dustVx: 0.00, dustVy: 0.00, dustVz: 2.60,
        scroll: 2.6, fov: 68, spotAngle: 0.34,
        fog: 0x070605, hemiSky: 0x2a2520, hemiGnd: 0x0a0807, glow: 0xffd070, dust: 0xffe0a0,
        spot:  [0xfff0d0, 0xffd060, 0xc8d6e5], point: [0xffa850, 0xffc860],
    },
    { // tio — infernal
        fogDens: 0.085, exposure: 1.15, hemiInt: 0.22, glowOp: 0.80, beamOp: 0.00,
        dustOp: 0.50, dustSize: 1.5, dustVx: 0.00, dustVy: 0.12, dustVz: 0.30,
        scroll: 0.3, fov: 62, spotAngle: 0.40,
        fog: 0x2a0303, hemiSky: 0x3a0808, hemiGnd: 0x100202, glow: 0xff1a0a, dust: 0xff4020,
        spot:  [0xff1a10, 0xff3010, 0xff2000], point: [0xff2200, 0xff0a00],
    },
    { // duel — azul contra naranja
        fogDens: 0.052, exposure: 1.12, hemiInt: 0.30, glowOp: 0.40, beamOp: 0.16,
        dustOp: 0.50, dustSize: 0.9, dustVx: 0.00, dustVy: 0.02, dustVz: 0.00,
        scroll: 0.0, fov: 62, spotAngle: 0.30,
        fog: 0x07060c, hemiSky: 0x1a1830, hemiGnd: 0x08070c, glow: 0xb48cff, dust: 0xe8e0ff,
        spot:  [AZUL, NARANJA, 0xffffff], point: [0xf0e0ff, 0x9070ff],
    },
    { // replay — archivo / recuerdo
        fogDens: 0.048, exposure: 1.00, hemiInt: 0.50, glowOp: 0.50, beamOp: 0.12,
        dustOp: 0.45, dustSize: 1.35, dustVx: 0.02, dustVy: 0.01, dustVz: 0.05,
        scroll: 0.25, fov: 58, spotAngle: 0.22,
        fog: 0x050b14, hemiSky: 0x28486a, hemiGnd: 0x0a1220, glow: FRIO, dust: 0xaadcff,
        spot:  [FRIO, 0xaad8ff, FRIO], point: [FRIO, 0x99d4ff],
    },
];

const COLORES = ['fog', 'hemiSky', 'hemiGnd', 'glow', 'dust'];

const OBS_X = [-1.3, 0.9, -0.2];   // carril base de cada minero-silueta

// ═══════════════════════════════════════════════════════════════════════════
// UTILIDADES (sin asignaciones)
// ═══════════════════════════════════════════════════════════════════════════

function hash(n) {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
}

function ss(a, b, x) {                       // smoothstep
    let u = (x - a) / (b - a);
    u = u < 0 ? 0 : (u > 1 ? 1 : u);
    return u * u * (3 - 2 * u);
}

function latido(t) {                         // doble pulso "lub-dub" ~63 bpm
    const p = (t * 1.05) % 1;
    const q = (p - 0.32) * 7;
    return Math.exp(-p * 9) + 0.6 * Math.exp(-q * q * 3);
}

function setSp(s, px, py, pz, tx, ty, tz, i) {
    s.p.set(px, py, pz); s.t.set(tx, ty, tz); s.i = i;
}
function setPt(s, px, py, pz, i) {
    s.p.set(px, py, pz); s.i = i;
}

// ── Geometrías procedurales ────────────────────────────────────────────────

/** Bóveda de roca facetada, periódica en z (cada PERIODO se repite exactamente). */
function crearGeoTunel() {
    const radial = 28, anillos = N_PERIODOS * 4;
    const g = new THREE.CylinderGeometry(RADIO, RADIO, LARGO, radial, anillos, true);
    g.rotateX(Math.PI / 2);                          // eje a lo largo de z
    const pos = g.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const paso = LARGO / anillos;
    for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
        const ang  = Math.atan2(vy, vx);
        const aIdx = ((Math.round((ang + Math.PI) / TAU * radial) % radial) + radial) % radial;
        const rIdx = Math.round((vz + LARGO / 2) / paso) % 4;
        const n = Math.sin(TAU * vz / PERIODO + ang * 3) * 0.045
                + Math.cos(TAU * 2 * vz / PERIODO - ang * 2) * 0.035
                + (hash(aIdx * 12.9 + rIdx * 78.2) - 0.5) * 0.09;
        const r = RADIO * (1 + n);
        pos.setXYZ(i, r * Math.cos(ang), Math.max(0, CENTRO_Y + r * Math.sin(ang) * 0.95), vz);
        const b = 0.55 + 0.45 * hash(aIdx * 3.1 + rIdx * 5.7 + 1.3);
        col[i * 3] = b; col[i * 3 + 1] = b * 0.93; col[i * 3 + 2] = b * 0.84;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
}

/** Cono abierto con vértice en el origen apuntando a +z, longitud y radio base 1; se desvanece hacia la base. */
function crearGeoHaz() {
    const g = new THREE.ConeGeometry(1, 1, 20, 1, true);
    g.translate(0, -0.5, 0);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
        const v = Math.pow(1 - Math.min(1, Math.max(0, pos.getZ(i))), 1.6);
        col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
}

/** Disco de resplandor (radio 1) con caída radial suave codificada en color de vértice. */
function crearGeoGlow() {
    const g = new THREE.RingGeometry(0, 1, 32, 8);
    const pos = g.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
        const r = Math.min(1, Math.hypot(pos.getX(i), pos.getY(i)));
        const v = Math.pow(1 - r, 2);
        col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
}

function matAditivo(color, extra = {}) {
    return new THREE.MeshBasicMaterial(Object.assign({
        color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
        depthWrite: false,
    }, extra));
}

// ═══════════════════════════════════════════════════════════════════════════
// CLASE PRINCIPAL
// ═══════════════════════════════════════════════════════════════════════════

export class Modos3D {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {{calidad?: 'baja'|'media'|'alta'}} [opciones]
     */
    constructor(canvas, opciones = {}) {
        this._canvas = canvas;
        this._q      = CALIDAD[opciones.calidad] || CALIDAD.media;
        this._mov    = (typeof matchMedia === 'function' &&
                        matchMedia('(prefers-reduced-motion: reduce)').matches) ? 0.35 : 1;

        this._activo = false;
        this._rafId  = null;
        this._t      = 0;
        this._tPrev  = 0;
        this._modo   = 'observer';

        this._w   = new Float32Array(NM);    // peso actual de cada modo (suma 1)
        this._obj = new Float32Array(NM);    // peso objetivo
        this._w[0] = this._obj[0] = 1;

        this._beat = 0;  this._kick = 0;
        this._ap = 0;    this._supayZ = -17;
        this._scroll = 0;
        this._aspect = 16 / 9;  this._ajusteFov = 1;  this._fovAplicado = 0;

        // Temporales reutilizables (jamás se crean en el bucle)
        this._m4    = new THREE.Matrix4();
        this._clash = new THREE.Vector3(0, 1.4, -9);
        this._cur   = {};
        ESC.forEach(k => { this._cur[k] = 0; });
        this._mx = new Float32Array(3);  this._mz = new Float32Array(3);  this._myaw = new Float32Array(3);

        this._bucle    = this._bucle.bind(this);
        this._onResize = this._onResize.bind(this);

        // Presets convertidos a THREE.Color una sola vez
        this._pc = PRESETS.map(p => {
            const o = { spot: p.spot.map(h => new THREE.Color(h)), point: p.point.map(h => new THREE.Color(h)) };
            COLORES.forEach(k => { o[k] = new THREE.Color(p[k]); });
            return o;
        });

        // Poses animadas por modo: lo que cada modo "quiere" para luces y cámara
        this._pose = ORDEN.map(() => ({
            sp:   [0, 1, 2].map(() => ({ p: new THREE.Vector3(), t: new THREE.Vector3(0, 1, -10), i: 0 })),
            pt:   [0, 1].map(() => ({ p: new THREE.Vector3(0, 1.5, -5), i: 0 })),
            cam:  new THREE.Vector3(0, 1.6, 2),
            look: new THREE.Vector3(0, 1.4, -12),
        }));

        // Renderer
        this._renderer = new THREE.WebGLRenderer({ canvas, antialias: this._q.aa, alpha: false });
        this._renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this._q.dpr));
        this._renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this._renderer.toneMappingExposure = 1.1;

        this._escena = new THREE.Scene();
        this._escena.background = new THREE.Color(0x0a0604);
        this._escena.fog = new THREE.FogExp2(0x0a0604, 0.058);

        this._camara = new THREE.PerspectiveCamera(60, this._aspect, 0.1, 60);
        this._camara.position.set(0, 1.65, 2);

        this._buildLuces();
        this._buildTunel();
        this._buildHaces();
        this._buildGlow();
        this._buildPolvo();
        this._buildObservador();
        this._buildHumano();
        this._buildTio();
        this._buildDuelo();
        this._buildReplay();

        if (typeof ResizeObserver === 'function') {
            this._ro = new ResizeObserver(this._onResize);
            this._ro.observe(canvas);
        } else {
            window.addEventListener('resize', this._onResize);
        }
        this._onResize();
        this._actualizar(0);                 // estado inicial coherente antes del primer frame
    }

    // ═══════════════════════════════════════════════════════════════════════
    // API PÚBLICA
    // ═══════════════════════════════════════════════════════════════════════

    iniciar() {
        if (this._activo) return;
        this._activo = true;
        this._tPrev = performance.now();
        this._onResize();                    // el canvas pudo estar oculto (display:none)
        this._rafId = requestAnimationFrame(this._bucle);
    }

    detener() {
        this._activo = false;
        if (this._rafId !== null) { cancelAnimationFrame(this._rafId); this._rafId = null; }
    }

    /**
     * Cambia el ambiente con fundido suave (~1 s).
     * @param {'observer'|'human'|'tio'|'duel'|'replay'} modo
     * @param {boolean} [inmediato=false] salta sin transición (también si el fondo está detenido)
     */
    setModo(modo, inmediato = false) {
        const i = IDX[modo];
        if (i === undefined) return;
        if (modo !== this._modo) this._kick = 1;
        this._modo = modo;
        for (let m = 0; m < NM; m++) this._obj[m] = (m === i) ? 1 : 0;
        if (inmediato || !this._activo) {
            for (let m = 0; m < NM; m++) this._w[m] = this._obj[m];
            this._kick = 0;
            this._actualizar(0);
        }
    }

    getModo() { return this._modo; }

    dispose() {
        this.detener();
        if (this._ro) { this._ro.disconnect(); this._ro = null; }
        else window.removeEventListener('resize', this._onResize);

        this._escena.traverse(o => {
            if (o.geometry) o.geometry.dispose();
            if (o.material) {
                (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
            }
            if (o.isInstancedMesh) o.dispose();
            if (o.isLight && o.dispose) o.dispose();
        });
        this._escena.clear();
        this._renderer.dispose();
        if (this._renderer.forceContextLoss) this._renderer.forceContextLoss();
    }

    // ═══════════════════════════════════════════════════════════════════════
    // CONSTRUCCIÓN
    // ═══════════════════════════════════════════════════════════════════════

    _buildLuces() {
        // 6 luces fijas (el número no cambia nunca → sin recompilar shaders al cambiar de modo)
        this._hemi = new THREE.HemisphereLight(0x3a2814, 0x0c0705, 0.5);
        this._escena.add(this._hemi);

        this._spots = [0, 1, 2].map(() => {
            const s = new THREE.SpotLight(0xffffff, 0, 38, 0.3, 0.6, 1.4);
            this._escena.add(s, s.target);
            return s;
        });
        this._points = [0, 1].map(() => {
            const p = new THREE.PointLight(0xffffff, 0, 28, 1.5);
            this._escena.add(p);
            return p;
        });
    }

    _buildTunel() {
        // Todo lo que desfila (roca, marcos, vetas) cuelga de un grupo que se desplaza
        // módulo PERIODO: el scroll es infinito y sin saltos.
        this._gScroll = new THREE.Group();
        this._escena.add(this._gScroll);

        const roca = new THREE.Mesh(
            crearGeoTunel(),
            new THREE.MeshStandardMaterial({
                color: 0x8a7258, vertexColors: true, roughness: 0.95, metalness: 0,
                flatShading: true, side: THREE.BackSide,
            })
        );
        roca.position.z = -LARGO / 2 + 4;
        this._gScroll.add(roca);

        // Marcos de madera (postes + dintel) instanciados
        const matMadera = new THREE.MeshStandardMaterial({ color: 0x4a3018, roughness: 0.95 });
        const nMarcos = N_PERIODOS + 1;
        const postes  = new THREE.InstancedMesh(new THREE.BoxGeometry(0.18, 2.9, 0.18), matMadera, nMarcos * 2);
        const dinteles = new THREE.InstancedMesh(new THREE.BoxGeometry(4.2, 0.2, 0.2), matMadera, nMarcos);
        const m4 = this._m4;
        for (let k = 0; k < nMarcos; k++) {
            const z = 3 - k * PERIODO;
            m4.makeTranslation(-2.0, 1.45, z); postes.setMatrixAt(k * 2, m4);
            m4.makeTranslation( 2.0, 1.45, z); postes.setMatrixAt(k * 2 + 1, m4);
            m4.makeTranslation(0, 2.95, z);    dinteles.setMatrixAt(k, m4);
        }
        postes.frustumCulled = dinteles.frustumCulled = false;
        this._gScroll.add(postes, dinteles);
    }

    _buildHaces() {
        // Un haz volumétrico (cono aditivo) por foco; sigue a su SpotLight
        const geo = crearGeoHaz();
        this._beams = [0, 1, 2].map(() => {
            const b = new THREE.Mesh(geo, matAditivo(0xffffff, {
                vertexColors: true, side: THREE.DoubleSide, fog: false,
            }));
            b.frustumCulled = false;
            b.visible = false;
            this._escena.add(b);
            return b;
        });
    }

    _buildGlow() {
        // Resplandor al final del túnel (la "boca" lejana); no le afecta la niebla
        this._gGlow = crearGeoGlow();
        this._glow = new THREE.Mesh(this._gGlow, matAditivo(0xff9a3c, { vertexColors: true, fog: false }));
        this._glow.position.set(0, 1.5, -27);
        this._glow.scale.setScalar(3.4);
        this._escena.add(this._glow);
    }

    _buildPolvo() {
        const n = this._q.polvo;
        this._nPolvo = n;
        this._matPolvo = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.5, depthWrite: false });
        this._polvo = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.022, 0), this._matPolvo, n);
        this._polvo.frustumCulled = false;
        this._pP = new Float32Array(n * 3);
        this._pV = new Float32Array(n * 3);
        this._pR = new Float32Array(n);
        for (let i = 0; i < n; i++) {
            this._pP[i * 3]     = (hash(i * 2.1) - 0.5) * 4.6;
            this._pP[i * 3 + 1] = 0.1 + hash(i * 3.3) * 3.5;
            this._pP[i * 3 + 2] = 3 - hash(i * 4.7) * 21;
            this._pV[i * 3]     = (hash(i * 5.1) - 0.5) * 0.10;
            this._pV[i * 3 + 1] = (hash(i * 6.3) - 0.5) * 0.06;
            this._pV[i * 3 + 2] = (hash(i * 7.7) - 0.5) * 0.10;
            this._pR[i] = hash(i * 9.9);
        }
        this._escena.add(this._polvo);
    }

    // ── observer ───────────────────────────────────────────────────────────
    _buildObservador() {
        this._gObs = new THREE.Group();
        this._matSil  = new THREE.MeshBasicMaterial({ color: 0x050403, transparent: true, opacity: 0 });
        this._matLamp = new THREE.MeshBasicMaterial({ color: 0xffe0a8, transparent: true, opacity: 0, fog: false });

        const gCuerpo = new THREE.CylinderGeometry(0.2, 0.26, 1.1, 6);
        const gCabeza = new THREE.SphereGeometry(0.16, 8, 6);
        const gCasco  = new THREE.SphereGeometry(0.2, 8, 5, 0, TAU, 0, Math.PI / 2);
        const gLamp   = new THREE.SphereGeometry(0.05, 6, 4);
        const gMango  = new THREE.CylinderGeometry(0.02, 0.02, 1.0, 4);
        const gPunta  = new THREE.BoxGeometry(0.34, 0.05, 0.05);
        const gSaco   = new THREE.BoxGeometry(0.42, 0.5, 0.25);

        for (let i = 0; i < 3; i++) {
            const g = new THREE.Group();
            const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
            add(gCuerpo, this._matSil, 0, 0.75, 0);
            add(gCabeza, this._matSil, 0, 1.55, 0);
            add(gCasco,  this._matSil, 0, 1.62, 0);
            add(gLamp,   this._matLamp, 0, 1.68, 0.2);
            add(gSaco,   this._matSil, 0, 1.0, -0.26);
            const mango = add(gMango, this._matSil, 0.3, 1.0, 0.12);  mango.rotation.z = 0.3;
            const punta = add(gPunta, this._matSil, 0.45, 1.5, 0.12);
            punta.rotation.z = 0.3;
            this._gObs.add(g);
        }
        this._gObs.visible = false;
        this._escena.add(this._gObs);
    }

    // ── human ──────────────────────────────────────────────────────────────
    _buildHumano() {
        // Vetas de plata y oro incrustadas en las paredes (7 por periodo, mismo patrón en cada uno)
        const porPeriodo = 7;
        const n = porPeriodo * (N_PERIODOS + 1);
        this._nVetas = n;
        this._matVeta = new THREE.MeshStandardMaterial({
            color: 0xffffff, metalness: 0.85, roughness: 0.28, emissive: 0x241c10, emissiveIntensity: 1,
            transparent: true, opacity: 0,
        });
        this._vetas = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.5, 0), this._matVeta, n);
        this._matBrillo = matAditivo(0xffeeb0);
        this._brillos = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.5, 0), this._matBrillo, n);
        this._vPos = new Float32Array(n * 3);
        this._vFase = new Float32Array(n);

        const ANG = [0.15, 0.62, 1.25, 1.95, 2.55, 3.05, 3.3];     // alrededor de la sección
        const ZOFF = [0.4, 1.9, 3.3, 0.9, 2.6, 3.8, 1.5];
        const oro = new THREE.Color(0xffc830), plata = new THREE.Color(0xdfe8f2), c = new THREE.Color();
        const m4 = this._m4, q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
        for (let k = 0; k <= N_PERIODOS; k++) {
            for (let j = 0; j < porPeriodo; j++) {
                const i = k * porPeriodo + j;
                const rv  = 2.40 + hash(j * 1.7) * 0.12;
                const x = rv * Math.cos(ANG[j]);
                const y = Math.max(0.25, CENTRO_Y + rv * Math.sin(ANG[j]));
                const z = 3 - k * PERIODO - ZOFF[j];
                this._vPos[i * 3] = x; this._vPos[i * 3 + 1] = y; this._vPos[i * 3 + 2] = z;
                this._vFase[i] = hash(j * 11.3 + 0.7) * TAU;
                e.set(hash(j * 3.9) * 1.2, hash(j * 5.3) * 3, ANG[j] + Math.PI / 2);
                q.setFromEuler(e);
                const sz = 0.18 + hash(j * 8.1) * 0.22;
                s.set(sz * 0.45, sz * 1.5, sz * 0.4);
                p.set(x, y, z);
                m4.compose(p, q, s);
                this._vetas.setMatrixAt(i, m4);
                c.copy(hash(j * 6.1) > 0.45 ? oro : plata).multiplyScalar(0.8 + hash(j * 2.3) * 0.5);
                this._vetas.setColorAt(i, c);
            }
        }
        this._vetas.instanceColor.needsUpdate = true;
        this._vetas.frustumCulled = this._brillos.frustumCulled = false;
        this._vetas.visible = this._brillos.visible = false;
        this._gScroll.add(this._vetas, this._brillos);
    }

    // ── tio ────────────────────────────────────────────────────────────────
    _buildTio() {
        // Silueta demoníaca
        this._gSupay = new THREE.Group();
        this._matSupay = new THREE.MeshBasicMaterial({ color: 0x030000, transparent: true, opacity: 0, fog: false });
        this._matOjo   = new THREE.MeshBasicMaterial({ color: 0xff0000, transparent: true, opacity: 0, fog: false });
        this._matHaloOjo = matAditivo(0xff2010, { vertexColors: true, fog: false });
        this._matHaloSupay = matAditivo(0xff1005, { vertexColors: true, fog: false });

        const parte = (geo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
            const m = new THREE.Mesh(geo, this._matSupay);
            m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.set(sx, sy, sz);
            this._gSupay.add(m);
        };
        parte(new THREE.CylinderGeometry(0.42, 0.75, 1.9, 8), 0, 1.2, 0);                 // torso
        parte(new THREE.CylinderGeometry(0.75, 0.92, 0.5, 8), 0, 0.25, 0);               // base
        parte(new THREE.SphereGeometry(0.5, 8, 6), 0, 2.2, 0, 0, 0, 0, 1.55, 0.55, 0.8); // hombros
        parte(new THREE.CylinderGeometry(0.12, 0.17, 0.3, 6), 0, 2.55, 0);               // cuello
        parte(new THREE.SphereGeometry(0.3, 10, 8), 0, 2.85, 0, 0, 0, 0, 0.9, 1.1, 0.95); // cabeza
        const gBrazo = new THREE.CylinderGeometry(0.1, 0.07, 1.6, 6);
        const gGarra = new THREE.ConeGeometry(0.12, 0.45, 5);
        const gCuerno1 = new THREE.ConeGeometry(0.09, 0.55, 6);
        const gCuerno2 = new THREE.ConeGeometry(0.065, 0.5, 6);
        for (const s of [-1, 1]) {
            parte(gBrazo, s * 0.88, 1.5, 0.15, 0, 0, s * 0.16);
            parte(gGarra, s * 0.95, 0.55, 0.18, Math.PI, 0, 0);
            parte(gCuerno1, s * 0.27, 3.12, 0, 0, 0, -s * 0.6);
            parte(gCuerno2, s * 0.55, 3.52, 0, 0, 0, s * 0.18);
        }
        // Ojos y halos
        this._gOjos = [];
        const gOjo = new THREE.SphereGeometry(0.045, 6, 4);
        for (const s of [-1, 1]) {
            const ojo = new THREE.Mesh(gOjo, this._matOjo);
            ojo.position.set(s * 0.12, 2.88, 0.27); ojo.scale.set(1.9, 0.6, 0.6);
            const halo = new THREE.Mesh(this._gGlow, this._matHaloOjo);
            halo.position.set(s * 0.12, 2.88, 0.3); halo.scale.setScalar(0.3);
            this._gSupay.add(ojo, halo);
        }
        // Contraluz rojo que recorta la silueta
        const haloBack = new THREE.Mesh(this._gGlow, this._matHaloSupay);
        haloBack.position.set(0, 1.9, -1.6); haloBack.scale.setScalar(3.1);
        this._gSupay.add(haloBack);
        this._gSupay.visible = false;
        this._escena.add(this._gSupay);

        // Brasas ascendentes
        const n = this._q.brasas;
        this._nBrasas = n;
        this._matBrasas = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
        this._brasas = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.028, 0), this._matBrasas, n);
        this._brasas.frustumCulled = false;
        this._bP = new Float32Array(n * 3);
        this._bVy = new Float32Array(n);
        this._bFase = new Float32Array(n);
        const c = new THREE.Color();
        for (let i = 0; i < n; i++) {
            this._bP[i * 3]     = (hash(i * 1.3) - 0.5) * 3.6;
            this._bP[i * 3 + 1] = hash(i * 2.9) * 3.6;
            this._bP[i * 3 + 2] = -0.5 - hash(i * 4.1) * 15;
            this._bVy[i]   = 0.25 + hash(i * 5.3) * 0.7;
            this._bFase[i] = hash(i * 6.7) * TAU;
            c.setRGB(1.6, 0.25 + hash(i * 7.9) * 0.55, 0.05);
            this._brasas.setColorAt(i, c);
        }
        this._brasas.instanceColor.needsUpdate = true;
        this._brasas.visible = false;
        this._escena.add(this._brasas);
    }

    // ── duel ───────────────────────────────────────────────────────────────
    _buildDuelo() {
        // Chispas enfrentadas
        const n = this._q.chispas;
        this._nChispas = n;
        this._matChispas = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
        this._chispas = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.03, 0), this._matChispas, n);
        this._chispas.frustumCulled = false;
        this._cS = new Float32Array(n * 3);    // origen
        this._cU = new Float32Array(n);        // progreso 0..1 hacia el choque
        this._cV = new Float32Array(n);        // velocidad
        this._cJ = new Float32Array(n);        // arco
        const azul = new THREE.Color(AZUL).multiplyScalar(1.7), nar = new THREE.Color(NARANJA).multiplyScalar(1.7);
        for (let i = 0; i < n; i++) {
            this._chispas.setColorAt(i, (i & 1) ? nar : azul);
            this._reiniciarChispa(i);
            this._cU[i] = Math.random();
        }
        this._chispas.instanceColor.needsUpdate = true;
        this._chispas.visible = false;
        this._escena.add(this._chispas);

        // Auroras opuestas (cortinas aditivas con color por vértice)
        this._GX = 28; this._GY = 4;
        this._auroras = [AZUL, NARANJA].map(hex => {
            const g = new THREE.PlaneGeometry(1, 1, this._GX, this._GY);
            g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3));
            const m = new THREE.Mesh(g, matAditivo(0xffffff, { vertexColors: true, side: THREE.DoubleSide }));
            m.frustumCulled = false;
            m.visible = false;
            this._escena.add(m);
            return m;
        });
        this._cAzul = new THREE.Color(AZUL);
        this._cNar  = new THREE.Color(NARANJA);
    }

    _reiniciarChispa(i) {
        const lado = (i & 1) ? 1 : -1;
        this._cS[i * 3]     = lado * (2.0 + Math.random() * 0.3);
        this._cS[i * 3 + 1] = 0.4 + Math.random() * 2.4;
        this._cS[i * 3 + 2] = -2 - Math.random() * 9;
        this._cU[i] = 0;
        this._cV[i] = 0.35 + Math.random() * 0.6;
        this._cJ[i] = 0.3 + Math.random() * 0.7;
    }

    // ── replay ─────────────────────────────────────────────────────────────
    _buildReplay() {
        this._matWisp = matAditivo(FRIO, { vertexColors: true, fog: false });
        this._wisps = [];
        for (let i = 0; i < 6; i++) {
            const m = new THREE.Mesh(this._gGlow, this._matWisp);
            m.visible = false;
            this._escena.add(m);
            this._wisps.push(m);
        }
        // Eco del socavón: anillos que se expanden desde el fondo
        const gAnillo = new THREE.RingGeometry(0.93, 1.0, 64, 1);
        this._anillos = [0, 1, 2].map(() => {
            const m = new THREE.Mesh(gAnillo, matAditivo(FRIO, { fog: false }));
            m.position.set(0, CENTRO_Y, -16);
            m.visible = false;
            this._escena.add(m);
            return m;
        });
    }

    // ═══════════════════════════════════════════════════════════════════════
    // BUCLE (sin `new`)
    // ═══════════════════════════════════════════════════════════════════════

    _bucle(ahora) {
        if (!this._activo) return;
        this._rafId = requestAnimationFrame(this._bucle);
        const dt = Math.min((ahora - this._tPrev) / 1000, 0.1);
        this._tPrev = ahora;
        this._actualizar(dt);
        this._renderer.render(this._escena, this._camara);
    }

    _actualizar(dt) {
        const w = this._w, obj = this._obj;
        const k = 1 - Math.exp(-dt * 2.6);
        for (let m = 0; m < NM; m++) w[m] += (obj[m] - w[m]) * k;      // la suma se mantiene en 1

        this._t += dt;
        const t = this._t;
        this._beat = Math.min(1.15, latido(t));
        this._kick *= Math.exp(-dt * 3.2);

        this._cicloSupay(t);
        if (w[0] > 0.001) this._poseObservador(t);
        if (w[1] > 0.001) this._poseHumano(t);
        if (w[2] > 0.001) this._poseTio(t);
        if (w[3] > 0.001) this._poseDuelo(t);
        if (w[4] > 0.001) this._poseReplay(t);

        this._mezclar();
        this._tickTunel(dt);
        this._tickPolvo(dt);
        this._tickObservador();
        this._tickHumano(t);
        this._tickTio(dt, t);
        this._tickDuelo(dt, t);
        this._tickReplay(t);
    }

    // ── Poses por modo ─────────────────────────────────────────────────────

    _poseObservador(t) {
        const P = this._pose[0], mov = this._mov;
        const tm = t * (0.5 + 0.5 * mov);
        for (let i = 0; i < 3; i++) {
            const ph = tm * 0.22 + i * 2.1;
            const x = OBS_X[i] + Math.sin(ph * 1.3 + i) * 0.55;
            const z = -7.5 - i * 3.6 + Math.sin(ph) * 2.2;
            const yaw = Math.atan2(Math.cos(ph * 1.3 + i) * 0.72, Math.cos(ph) * 2.2);
            this._mx[i] = x; this._mz[i] = z; this._myaw[i] = yaw;
            const lado = x < 0 ? 1 : -1;
            const tx = lado * (1.6 + 0.4 * Math.sin(tm * 0.5 + i * 1.7)) + Math.sin(tm * 0.37 + i) * 0.6;
            const ty = 0.9 + Math.sin(tm * 0.43 + i * 2.3) * 0.5;
            const tz = z - 6 + Math.cos(tm * 0.31 + i) * 2.0;
            setSp(P.sp[i], x + Math.sin(yaw) * 0.2, 1.68, z + Math.cos(yaw) * 0.2, tx, ty, tz,
                  24 * (0.93 + 0.07 * mov * Math.sin(t * 9 + i * 3.1)));
        }
        setPt(P.pt[0], 0, 2.6, -2, 1.8);
        setPt(P.pt[1], 0, 1.5, -21, 3.5 + 0.4 * Math.sin(t * 2.3));
        P.cam.set(Math.sin(t * 0.12) * 0.25 * mov, 1.65 + Math.sin(t * 0.2) * 0.03 * mov, 2);
        P.look.set(Math.sin(t * 0.09) * 0.4 * mov, 1.3, -12);
    }

    _poseHumano(t) {
        const P = this._pose[1], mov = this._mov;
        const paso = t * 1.9;
        const cx = Math.sin(paso) * 0.05 * mov;
        const cy = 1.65 + Math.abs(Math.sin(paso)) * 0.05 * mov;
        const yaw = Math.sin(t * 0.45) * 0.32 + Math.sin(t * 1.1) * 0.05;
        const lx = cx + Math.sin(yaw) * 12;
        const lz = 2 - Math.cos(yaw) * 12;
        const ly = 1.5 + Math.sin(t * 0.6) * 0.18;
        P.cam.set(cx, cy, 2);
        P.look.set(lx, ly, lz);
        // Linterna del casco: sale de la cámara y barre la roca de lado a lado
        setSp(P.sp[0], cx + 0.18, cy - 0.12, 1.7,
              lx + Math.sin(t * 1.25) * 1.8, 1.2 + Math.sin(t * 0.9 + 1) * 0.9, -11 + Math.cos(t * 0.7) * 2,
              34 * (0.95 + 0.05 * mov * Math.sin(t * 23)));
        setSp(P.sp[1], 0, 0, 0, 0, 0, -5, 0);
        setSp(P.sp[2], 0, 0, 0, 0, 0, -5, 0);
        setPt(P.pt[0], cx, 2.1, 1.2, 1.4);
        setPt(P.pt[1], 0, 1.6, -16, 4.5 + 1.5 * Math.sin(t * 2.1));
    }

    _poseTio(t) {
        const P = this._pose[2], mov = this._mov;
        const b = this._beat, ap = this._ap, z = this._supayZ;
        const sh = (0.004 + 0.012 * b) * mov;
        P.cam.set(Math.sin(t * 41) * sh, 1.5 + Math.sin(t * 37 + 1) * sh + Math.sin(t * 0.5) * 0.03 * mov, 2);
        P.look.set(Math.sin(t * 0.2) * 0.4 * mov, 1.7 + Math.sin(t * 0.33) * 0.1 * mov, -12);
        setSp(P.sp[0], 0, 3.5, 0, 0, 1.8, z, 8 + 28 * b);
        setSp(P.sp[1], 0, 0.15, -3, 0, 3, -12, 6 + 14 * b);
        setSp(P.sp[2], 0, 0, 0, 0, 0, -5, 0);
        setPt(P.pt[0], 0, 0.6, -4, 2.5 + 7 * b);
        setPt(P.pt[1], 0, 1.9, z - 2.8, (3 + 10 * b) * (0.3 + 0.7 * ap));
    }

    _poseDuelo(t) {
        const P = this._pose[3], mov = this._mov;
        const cx = Math.sin(t * 0.5) * 1.3 * mov;
        const cz = -9 + Math.sin(t * 0.31) * 1.6 * mov;
        this._clash.set(cx, 1.4, cz);
        const empuje = cx / 1.3 * 0.25;                       // el bando que "gana" brilla más
        const flash = Math.pow(Math.max(0, Math.sin(t * 7.3)), 24);
        setSp(P.sp[0], -2.1, 2.3, -1.5, cx, 1.3, cz, 30 * (0.85 + 0.15 * mov * Math.sin(t * 5)) * (1 + empuje));
        setSp(P.sp[1],  2.1, 2.3, -1.5, cx, 1.3, cz, 30 * (0.85 + 0.15 * mov * Math.sin(t * 5 + 2.1)) * (1 - empuje));
        setSp(P.sp[2], 0, 0, 0, 0, 0, -5, 0);
        setPt(P.pt[0], cx, 1.4, cz, 3 + 9 * flash * mov);
        setPt(P.pt[1], 0, 1.6, -20, 2.5);
        P.cam.set(0, 1.6 + Math.sin(t * 0.3) * 0.02 * mov, 2 - 0.15 * (0.5 + 0.5 * Math.sin(t * 0.2)) * mov);
        P.look.set(cx * 0.15, 1.35, -11);
    }

    _poseReplay(t) {
        const P = this._pose[4], mov = this._mov;
        const flick = 0.86 + (0.07 * Math.sin(t * 31) + 0.05 * Math.sin(t * 13.7) + 0.02 * Math.sin(t * 57)) * mov;
        const dest = Math.pow(Math.max(0, Math.sin(t * 0.55)), 14);      // destello suave
        setSp(P.sp[0], -1.9, 2.8, 0.5, 0.8 + Math.sin(t * 0.13) * 0.5, 1.2, -13, 36 * flick * (1 + 0.5 * dest));
        setSp(P.sp[1], 2.0, 2.9, -3, -1.2 + Math.sin(t * 0.2) * 0.6, 0.6, -9, 9 * (0.6 + 0.4 * Math.sin(t * 0.6)));
        setSp(P.sp[2], 0, 0, 0, 0, 0, -5, 0);
        setPt(P.pt[0], 0, 2.6, -6, 1.8 * (0.6 + dest * 2));
        setPt(P.pt[1], 0, 1.5, -20, 3.2);
        P.cam.set(Math.sin(t * 0.1) * 0.5 * mov, 1.7, 2);
        P.look.set(Math.sin(t * 0.07) * 0.6 * mov, 1.4, -12);
    }

    /** Ciclo de aparición del Supay (18 s): ojos primero, luego la silueta se acerca y se retira. */
    _cicloSupay(t) {
        const c = t % 18;
        this._ap = ss(1.5, 6.0, c) * (1 - ss(13.5, 17.0, c));
        this._supayZ = -17 + this._ap * 8;
        const ob = (t * 0.8) % 5;
        this._ojoVis = ss(0.5, 3.0, c) * (1 - ss(14, 16.5, c)) * (ob > 4.85 ? 0 : 1);
    }

    // ── Mezcla ponderada de poses, presets, luces y cámara ─────────────────

    _mezclarColor(destino, clave) {
        const w = this._w, pc = this._pc;
        let r = 0, g = 0, b = 0;
        for (let m = 0; m < NM; m++) {
            const wm = w[m];
            if (wm < 0.001) continue;
            const c = pc[m][clave];
            r += wm * c.r; g += wm * c.g; b += wm * c.b;
        }
        destino.setRGB(r, g, b);
    }

    _mezclar() {
        const w = this._w, cur = this._cur, pc = this._pc, P = this._pose;
        const wTio = w[2];

        for (let s = 0; s < ESC.length; s++) {
            const key = ESC[s];
            let v = 0;
            for (let m = 0; m < NM; m++) v += w[m] * PRESETS[m][key];
            cur[key] = v;
        }

        this._mezclarColor(this._escena.fog.color, 'fog');
        this._escena.background.copy(this._escena.fog.color);
        this._escena.fog.density = cur.fogDens + 0.012 * this._beat * wTio;
        this._mezclarColor(this._hemi.color, 'hemiSky');
        this._mezclarColor(this._hemi.groundColor, 'hemiGnd');
        this._hemi.intensity = cur.hemiInt;
        this._mezclarColor(this._glow.material.color, 'glow');
        this._mezclarColor(this._matPolvo.color, 'dust');
        this._matPolvo.opacity = cur.dustOp;
        this._glow.material.opacity = Math.min(1, cur.glowOp * (1 + 0.45 * this._beat * wTio));
        this._renderer.toneMappingExposure = cur.exposure * (1 + this._kick * 0.25);

        // Focos: posición/objetivo/color ponderados por peso × intensidad (la luz que se apaga
        // conserva su sitio mientras se desvanece); la intensidad se suma ponderada por modo.
        for (let i = 0; i < 3; i++) {
            let ws = 0, px = 0, py = 0, pz = 0, tx = 0, ty = 0, tz = 0, inten = 0, cr = 0, cg = 0, cb = 0;
            for (let m = 0; m < NM; m++) {
                const wm = w[m];
                if (wm < 0.001) continue;
                const s = P[m].sp[i], c = pc[m].spot[i];
                const a = wm * (s.i + 0.01);
                ws += a;
                px += a * s.p.x; py += a * s.p.y; pz += a * s.p.z;
                tx += a * s.t.x; ty += a * s.t.y; tz += a * s.t.z;
                cr += a * c.r;   cg += a * c.g;   cb += a * c.b;
                inten += wm * s.i;
            }
            const inv = ws > 0 ? 1 / ws : 0;
            const sl = this._spots[i];
            sl.position.set(px * inv, py * inv, pz * inv);
            sl.target.position.set(tx * inv, ty * inv, tz * inv);
            sl.color.setRGB(cr * inv, cg * inv, cb * inv);
            sl.intensity = inten;
            sl.angle = cur.spotAngle;

            // Haz volumétrico que acompaña al foco
            const b = this._beams[i];
            if (inten < 0.8 || cur.beamOp < 0.005) { b.visible = false; continue; }
            const dx = tx * inv - px * inv, dy = ty * inv - py * inv, dz = tz * inv - pz * inv;
            const len = Math.sqrt(dx * dx + dy * dy + dz * dz) * 1.1 + 1;
            const rad = len * Math.tan(cur.spotAngle);
            b.visible = true;
            b.position.copy(sl.position);
            b.lookAt(tx * inv, ty * inv, tz * inv);
            b.scale.set(rad, rad, len);
            b.material.color.copy(sl.color);
            b.material.opacity = cur.beamOp * Math.min(1, inten / 22);
        }

        for (let i = 0; i < 2; i++) {
            let ws = 0, px = 0, py = 0, pz = 0, inten = 0, cr = 0, cg = 0, cb = 0;
            for (let m = 0; m < NM; m++) {
                const wm = w[m];
                if (wm < 0.001) continue;
                const s = P[m].pt[i], c = pc[m].point[i];
                const a = wm * (s.i + 0.01);
                ws += a;
                px += a * s.p.x; py += a * s.p.y; pz += a * s.p.z;
                cr += a * c.r;   cg += a * c.g;   cb += a * c.b;
                inten += wm * s.i;
            }
            const inv = ws > 0 ? 1 / ws : 0;
            const pl = this._points[i];
            pl.position.set(px * inv, py * inv, pz * inv);
            pl.color.setRGB(cr * inv, cg * inv, cb * inv);
            pl.intensity = inten;
        }

        // Cámara
        let cx = 0, cy = 0, cz = 0, lx = 0, ly = 0, lz = 0;
        for (let m = 0; m < NM; m++) {
            const wm = w[m];
            if (wm < 0.001) continue;
            const pm = P[m];
            cx += wm * pm.cam.x;  cy += wm * pm.cam.y;  cz += wm * pm.cam.z;
            lx += wm * pm.look.x; ly += wm * pm.look.y; lz += wm * pm.look.z;
        }
        this._camara.position.set(cx, cy, cz);
        this._camara.lookAt(lx, ly, lz);
        const fov = cur.fov * this._ajusteFov - this._kick * 4;
        if (Math.abs(fov - this._fovAplicado) > 0.01) {
            this._camara.fov = fov;
            this._camara.updateProjectionMatrix();
            this._fovAplicado = fov;
        }
    }

    // ── Elementos comunes ──────────────────────────────────────────────────

    _tickTunel(dt) {
        this._scroll = (this._scroll + this._cur.scroll * this._mov * dt) % PERIODO;
        this._gScroll.position.z = this._scroll;
    }

    _tickPolvo(dt) {
        const c = this._cur, n = this._nPolvo, P = this._pP, V = this._pV, R = this._pR;
        const m4 = this._m4, mov = this._mov;
        const sx = c.dustVx * dt * mov, sy = c.dustVy * dt * mov, sz = c.dustVz * dt * mov;
        for (let i = 0; i < n; i++) {
            const i3 = i * 3, r = R[i];
            const par = 0.6 + 0.8 * r;                         // paralaje por partícula
            let x = P[i3]     + V[i3]     * dt * mov + sx * par;
            let y = P[i3 + 1] + V[i3 + 1] * dt * mov + sy * par;
            let z = P[i3 + 2] + V[i3 + 2] * dt * mov + sz * par;
            if (z > 3)    z -= 21;  else if (z < -18) z += 21;
            if (x > 2.3)  x -= 4.6; else if (x < -2.3) x += 4.6;
            if (y > 3.6)  y -= 3.5; else if (y < 0.1)  y += 3.5;
            P[i3] = x; P[i3 + 1] = y; P[i3 + 2] = z;
            const s = c.dustSize * (0.55 + 0.9 * r);
            m4.makeScale(s, s, s);
            m4.setPosition(x, y, z);
            this._polvo.setMatrixAt(i, m4);
        }
        this._polvo.instanceMatrix.needsUpdate = true;
    }

    // ── observer ───────────────────────────────────────────────────────────
    _tickObservador() {
        const wO = this._w[0], vis = wO > 0.02;
        this._gObs.visible = vis;
        if (!vis) return;
        this._matSil.opacity = wO;
        this._matLamp.opacity = wO;
        for (let i = 0; i < 3; i++) {
            const g = this._gObs.children[i];
            g.position.set(this._mx[i], 0, this._mz[i]);
            g.rotation.y = this._myaw[i];
        }
    }

    // ── human ──────────────────────────────────────────────────────────────
    _tickHumano(t) {
        const wH = this._w[1], vis = wH > 0.02;
        this._vetas.visible = this._brillos.visible = vis;
        if (!vis) return;
        this._matVeta.opacity = wH;
        this._matVeta.emissiveIntensity = 0.8 + 0.5 * Math.sin(t * 1.7);
        this._matBrillo.opacity = wH * 0.9;
        const n = this._nVetas, m4 = this._m4, V = this._vPos, F = this._vFase;
        for (let i = 0; i < n; i++) {
            const f = Math.sin(t * 2.2 + F[i]);
            const s = f > 0 ? Math.pow(f, 6) * 0.16 : 0.0001;       // destello breve y agudo
            m4.makeScale(s, s, s);
            m4.setPosition(V[i * 3], V[i * 3 + 1], V[i * 3 + 2] + 0.05);
            this._brillos.setMatrixAt(i, m4);
        }
        this._brillos.instanceMatrix.needsUpdate = true;
    }

    // ── tio ────────────────────────────────────────────────────────────────
    _tickTio(dt, t) {
        const wT = this._w[2], vis = wT > 0.02;
        this._brasas.visible = vis;
        const ap = this._ap, ojo = this._ojoVis * wT;
        this._gSupay.visible = vis && (ap > 0.01 || ojo > 0.01);
        if (!vis) return;

        const b = this._beat;
        // Silueta
        this._matSupay.opacity = ap * wT;
        this._matHaloSupay.opacity = 0.55 * ap * wT * (0.7 + 0.5 * b);
        const k = 2.2 * (0.85 + 0.3 * b);
        this._matOjo.color.setRGB(k, 0.04 * k, 0.02 * k);
        this._matOjo.opacity = Math.min(1, ojo * 1.5);
        this._matHaloOjo.opacity = 0.75 * ojo;
        this._gSupay.position.set(Math.sin(t * 0.4) * 0.25 * this._mov, 0, this._supayZ);
        this._gSupay.rotation.y = Math.sin(t * 0.3) * 0.05;
        this._gSupay.scale.setScalar(1.15 + 0.05 * b);

        // Brasas
        this._matBrasas.opacity = 0.9 * wT;
        const n = this._nBrasas, P = this._bP, V = this._bVy, F = this._bFase, m4 = this._m4;
        for (let i = 0; i < n; i++) {
            const i3 = i * 3;
            let y = P[i3 + 1] + V[i] * dt * (0.8 + 0.6 * b) * this._mov;
            let x = P[i3]     + Math.sin(t * 1.6 + F[i]) * 0.18 * dt * this._mov;
            let z = P[i3 + 2];
            if (y > 3.8) {
                y = 0.02; x = (Math.random() - 0.5) * 3.6; z = -0.5 - Math.random() * 15;
                V[i] = 0.25 + Math.random() * 0.7;
            }
            P[i3] = x; P[i3 + 1] = y; P[i3 + 2] = z;
            const s = 0.5 + (1 - y / 3.8) * 1.3;
            m4.makeScale(s, s, s);
            m4.setPosition(x, y, z);
            this._brasas.setMatrixAt(i, m4);
        }
        this._brasas.instanceMatrix.needsUpdate = true;
    }

    // ── duel ───────────────────────────────────────────────────────────────
    _tickDuelo(dt, t) {
        const wD = this._w[3], vis = wD > 0.02;
        this._chispas.visible = vis;
        this._auroras[0].visible = this._auroras[1].visible = vis;
        if (!vis) return;

        // Chispas: cada una viaja desde su pared hasta el punto de choque
        this._matChispas.opacity = 0.95 * wD;
        const n = this._nChispas, S = this._cS, U = this._cU, V = this._cV, J = this._cJ;
        const C = this._clash, m4 = this._m4;
        for (let i = 0; i < n; i++) {
            const i3 = i * 3;
            let u = U[i] + V[i] * dt * this._mov;
            if (u >= 1) { this._reiniciarChispa(i); u = 0; }
            U[i] = u;
            const x = S[i3]     + (C.x - S[i3])     * u;
            const y = S[i3 + 1] + (C.y - S[i3 + 1]) * u + Math.sin(u * Math.PI) * 0.35 * J[i];
            const z = S[i3 + 2] + (C.z - S[i3 + 2]) * u;
            const s = 0.7 + 2.2 * u * u * u * u;
            m4.makeScale(s, s, s);
            m4.setPosition(x, y, z);
            this._chispas.setMatrixAt(i, m4);
        }
        this._chispas.instanceMatrix.needsUpdate = true;

        // Auroras: cortinas ondulantes pegadas a ambos lados de la bóveda
        const GX = this._GX, GY = this._GY;
        for (let a = 0; a < 2; a++) {
            const lado = a === 0 ? -1 : 1;
            const col  = a === 0 ? this._cAzul : this._cNar;
            const mesh = this._auroras[a];
            mesh.material.opacity = 0.9 * wD;
            const pos = mesh.geometry.attributes.position, cl = mesh.geometry.attributes.color;
            for (let k = 0; k <= GY; k++) {
                const f = k / GY;
                for (let j = 0; j <= GX; j++) {
                    const idx = k * (GX + 1) + j;
                    const z = 2 - j * (24 / GX);
                    const x = lado * (1.6 + 0.22 * Math.sin(z * 0.8 + t * 1.3 + f * 1.6) + 0.1 * Math.sin(z * 0.31 - t * 0.7));
                    const y = 2.9 - f * 1.5 + 0.12 * Math.sin(z * 1.1 - t);
                    pos.setXYZ(idx, x, y, z);
                    const br = Math.pow(1 - f, 1.4) * (0.55 + 0.45 * Math.sin(z * 0.45 - t * 1.6 + a * 2)) * 0.9;
                    cl.setXYZ(idx, col.r * br, col.g * br, col.b * br);
                }
            }
            pos.needsUpdate = true;
            cl.needsUpdate = true;
        }
    }

    // ── replay ─────────────────────────────────────────────────────────────
    _tickReplay(t) {
        const wR = this._w[4], vis = wR > 0.02;
        for (let i = 0; i < 6; i++) this._wisps[i].visible = vis;
        for (let i = 0; i < 3; i++) this._anillos[i].visible = vis;
        if (!vis) return;

        this._matWisp.opacity = 0.35 * wR;
        const mov = this._mov;
        for (let i = 0; i < 6; i++) {
            const m = this._wisps[i];
            m.position.set(
                Math.sin(t * 0.13 + i * 1.9) * 1.7 * mov,
                0.9 + (i % 3) * 0.7 + Math.sin(t * 0.2 + i) * 0.3 * mov,
                -4 - i * 2.3 + Math.sin(t * 0.17 + i * 2.4) * 0.8 * mov
            );
            m.scale.setScalar(0.45 + 0.3 * Math.sin(t * 0.5 + i));
        }
        for (let i = 0; i < 3; i++) {
            const u = (t * 0.25 + i / 3) % 1;
            const a = this._anillos[i];
            a.scale.setScalar(0.4 + u * 2.4);
            a.material.opacity = 0.4 * Math.pow(1 - u, 1.5) * wR;
        }
    }

    // ═══════════════════════════════════════════════════════════════════════

    _onResize() {
        const w = this._canvas.clientWidth  || window.innerWidth;
        const h = this._canvas.clientHeight || window.innerHeight;
        if (!w || !h) return;
        this._renderer.setSize(w, h, false);
        this._aspect = w / h;
        this._ajusteFov = this._aspect < 1 ? 1.3 : 1;          // vertical (móvil): FOV más amplio
        this._camara.aspect = this._aspect;
        this._fovAplicado = 0;                                  // fuerza updateProjectionMatrix
    }
}
