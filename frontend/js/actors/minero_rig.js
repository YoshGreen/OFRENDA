/**
 * minero_rig.js — Minero boliviano procedural realista (Three.js r160)
 *
 * Rediseño artístico y anatómico del rig. Mantiene TODA la API pública que usan
 * main.js, cameras.js y animacion.js:
 *   constructor(escena, id), actualizarDesdeFrame(m, tickMs), tick(dt),
 *   mirarAlTio(posTio), setVisibleCabeza(visible), girar(deltaRad), setColorCuadrilla(hex),
 *   get yaw / estaVivo / escapado / puntoVista / posicionMundo, dispose(),
 *   y las propiedades _linterna, _intensidadLinterna, _grupo, _torso, _caderas,
 *   _brazoIzq, _brazoDer (más _codoIzq/_codoDer, _musloIzq/Der, _pantorrillaIzq/Der,
 *   _botaIzq/Der, _grupoCabeza, _grupoFaro, _saco, _ojos, _pupilas, _mallasCabeza).
 *
 * Arte 100 % procedural (sin assets externos):
 *   - Cráneo esculpido con vértices deformados (mandíbula, pómulos, cuencas), nariz, cejas, orejas.
 *   - Pañuelo andino contra el polvo (boca y cuello), casco con ala continua (LatheGeometry),
 *     barboquejo, batería trasera con cable y faro metálico con reflector y lente emisiva.
 *   - Chaqueta/overol con CanvasTexture de tela desgastada y sucia, tirantes y franjas
 *     reflectantes en pecho y espalda, cinturón de cuero, cantimplora y bolsa de herramientas.
 *   - Hombros, codos, rodillas articulados; botas con suela dentada y puntera reforzada.
 *   - Saco de lona arrugada (crece con nivel_carga) y pico minero detallado.
 *
 * Rendimiento: las partes estáticas de cada hueso se fusionan por material (pocas mallas
 * por minero) y no se crean objetos THREE dentro de tick().
 *
 * Jerarquía de pivotes (frente del modelo = +Z; _modelo rotado π para mirar a -Z):
 *   _grupo → _modelo → _caderas
 *     ├─ _torso ─ _grupoCabeza (casco, faro + SpotLight, ojos + pupilas)
 *     │         ├─ _brazoIzq → _codoIzq (mano)
 *     │         ├─ _brazoDer → _codoDer (mano + pico)
 *     │         └─ _saco (escala con la carga)
 *     ├─ _musloIzq → _pantorrillaIzq → _botaIzq
 *     └─ _musloDer → _pantorrillaDer → _botaDer
 */

import * as THREE from 'three';
import { celdaAPos } from '/js/world/mina_3d.js';

// ── Colores por id / cuadrilla ────────────────────────────────────────────
const COLORES_MINERO = [0x3B5B7A, 0x38BDF8, 0xFB923C, 0xA78BFA];
const TONOS_PIEL     = [0xb07a52, 0x9c6b46, 0xc29470, 0xa87a54];
const COLOR_CUADRILLA_A = 0x38BDF8;
const COLOR_CUADRILLA_B = 0xFB923C;

// ── Proporciones del cuerpo (≈1,72 m con casco puesto) ─────────────────────
const H_CADERAS   = 0.88;   // m desde el suelo
const ALTURA_OJOS = 1.63;   // m (punto de vista de la cámara en primera persona)
const TAU = Math.PI * 2;

// ── Parámetros de animación ────────────────────────────────────────────────
const LONG_ZANCADA_LIGERO     = 1.1;
const LONG_ZANCADA_PESADO     = 0.8;
const LONG_ZANCADA_AVARICIOSO = 0.6;

const INCLINACION_CARGA = [0, 8, 20, 35].map(g => THREE.MathUtils.degToRad(g));
const BALANCEO_MUSLO    = [35, 28, 22, 18].map(g => THREE.MathUtils.degToRad(g));
const REBOTE_CADERAS    = [0.04, 0.06, 0.08, 0.08];
const ESCALA_SACO       = [0.42, 0.68, 0.92, 1.15];

const LINTERNA_RANGO  = 19.0;
const LINTERNA_ANGULO = Math.PI / 4.4; // ~41° haz amplio y potente

// ── Geometría del torso (elíptico: se escala X e Z sobre un Lathe) ─────────
const ESC_X_TORSO = 0.92;
const ESC_Z_TORSO = 0.66;
const PERFIL_TORSO = [
    [0.150, -0.020], [0.162, 0.030], [0.176, 0.110], [0.190, 0.210], [0.204, 0.310],
    [0.210, 0.380], [0.200, 0.435], [0.165, 0.480], [0.100, 0.510], [0.064, 0.525],
];
const R_OJO = 0.019;

/** Radio del torso a la altura y (interpolación lineal del perfil). */
function _rTorso(y) {
    const p = PERFIL_TORSO;
    if (y <= p[0][1]) return p[0][0];
    for (let i = 1; i < p.length; i++) {
        if (y <= p[i][1]) {
            const t = (y - p[i - 1][1]) / (p[i][1] - p[i - 1][1]);
            return p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t;
        }
    }
    return p[p.length - 1][0];
}
const _zTorso = (y) => _rTorso(y) * ESC_Z_TORSO;
const _xTorso = (y) => _rTorso(y) * ESC_X_TORSO;

/** Tramo del perfil del torso con un desplazamiento radial (bandas, tirantes, cinturón). */
function _perfilTramo(y0, y1, off, n) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
        const y = y0 + (y1 - y0) * (i / n);
        pts.push(new THREE.Vector2(_rTorso(y) + off, y));
    }
    return pts;
}

// ══════════════════════════════════════════════════════════════════════════
// UTILIDADES PROCEDURALES
// ══════════════════════════════════════════════════════════════════════════

function _rng(semilla) {
    let s = (Math.imul((semilla | 0) + 1, 2654435761) >>> 0) || 1;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

function _lienzo(w, h = w) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
}

/** Dibuja fn(cx) en la posición y en sus copias envueltas (textura sin costura en X). */
function _envolverX(tam, cx, rr, fn) {
    for (const dx of [-tam, 0, tam]) {
        if (cx + dx + rr < 0 || cx + dx - rr > tam) continue;
        fn(cx + dx);
    }
}

/**
 * Tela desgastada y sucia de tierra: albedo casi neutro (se tiñe con material.color)
 * + bumpMap de tejido y arrugas.
 */
function _texTela(semilla, { tam = 256, paso = 4, suciedad = 0.6, arrugas = 22, claro = 214 } = {}) {
    const rnd = _rng(semilla);
    const cA = _lienzo(tam), cB = _lienzo(tam);
    const a = cA.getContext('2d'), b = cB.getContext('2d');

    a.fillStyle = `rgb(${claro},${claro},${claro})`;
    a.fillRect(0, 0, tam, tam);
    b.fillStyle = 'rgb(128,128,128)';
    b.fillRect(0, 0, tam, tam);

    // Tejido
    for (let i = 0; i < tam; i += paso) {
        a.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.06)';
        a.fillRect(i, 0, 1, tam);
        a.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.06)';
        a.fillRect(0, i, tam, 1);
        b.fillStyle = 'rgba(255,255,255,0.22)';
        b.fillRect(i, 0, 1, tam);
        b.fillStyle = 'rgba(0,0,0,0.22)';
        b.fillRect(0, i, tam, 1);
    }

    // Grano
    const nGrano = (tam * tam) >> 4;
    for (let i = 0; i < nGrano; i++) {
        const x = rnd() * tam, y = rnd() * tam;
        a.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.09)' : 'rgba(255,255,255,0.06)';
        a.fillRect(x, y, 1 + rnd() * 2, 1 + rnd());
        b.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)';
        b.fillRect(x, y, 1, 1);
    }

    // Arrugas y pliegues
    a.lineCap = 'round';
    b.lineCap = 'round';
    for (let i = 0; i < arrugas; i++) {
        const x0 = rnd() * tam, y0 = rnd() * tam;
        const ang = rnd() * Math.PI, len = 20 + rnd() * 60;
        const x1 = x0 + Math.cos(ang) * len, y1 = y0 + Math.sin(ang) * len;
        const cx = (x0 + x1) / 2 + (rnd() - 0.5) * 16, cy = (y0 + y1) / 2 + (rnd() - 0.5) * 16;
        a.strokeStyle = 'rgba(0,0,0,0.12)';
        a.lineWidth = 1 + rnd() * 1.8;
        a.beginPath(); a.moveTo(x0, y0); a.quadraticCurveTo(cx, cy, x1, y1); a.stroke();
        b.strokeStyle = 'rgba(255,255,255,0.45)';
        b.lineWidth = 2 + rnd() * 2;
        b.beginPath(); b.moveTo(x0, y0); b.quadraticCurveTo(cx, cy, x1, y1); b.stroke();
        b.strokeStyle = 'rgba(0,0,0,0.35)';
        b.lineWidth = 1.5;
        b.beginPath(); b.moveTo(x0 + 2, y0 + 2); b.quadraticCurveTo(cx + 2, cy + 2, x1 + 2, y1 + 2); b.stroke();
    }

    // Manchas de tierra
    const nManchas = 5 + Math.floor(28 * suciedad);
    for (let i = 0; i < nManchas; i++) {
        const cx = rnd() * tam, cy = rnd() * tam, rr = 12 + rnd() * 38;
        _envolverX(tam, cx, rr, (px) => {
            const g = a.createRadialGradient(px, cy, 0, px, cy, rr);
            g.addColorStop(0, `rgba(86,60,36,${(0.20 * suciedad + 0.05).toFixed(3)})`);
            g.addColorStop(1, 'rgba(86,60,36,0)');
            a.fillStyle = g;
            a.fillRect(px - rr, cy - rr, rr * 2, rr * 2);
        });
    }

    // Franja inferior más sucia (el borde de la prenda es v=0, abajo del lienzo)
    const gr = a.createLinearGradient(0, tam, 0, tam * 0.5);
    gr.addColorStop(0, `rgba(78,54,32,${(0.55 * suciedad).toFixed(3)})`);
    gr.addColorStop(1, 'rgba(78,54,32,0)');
    a.fillStyle = gr;
    a.fillRect(0, 0, tam, tam);

    // Parches desgastados (zonas más claras)
    for (let i = 0; i < 7; i++) {
        const cx = rnd() * tam, cy = rnd() * tam, rr = 10 + rnd() * 22;
        _envolverX(tam, cx, rr, (px) => {
            const g = a.createRadialGradient(px, cy, 0, px, cy, rr);
            g.addColorStop(0, 'rgba(255,255,255,0.10)');
            g.addColorStop(1, 'rgba(255,255,255,0)');
            a.fillStyle = g;
            a.fillRect(px - rr, cy - rr, rr * 2, rr * 2);
        });
    }

    const mapa = new THREE.CanvasTexture(cA);
    const bump = new THREE.CanvasTexture(cB);
    for (const t of [mapa, bump]) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(2, 2);
    }
    mapa.colorSpace = THREE.SRGBColorSpace;
    return { mapa, bump };
}

/** Veta de madera para el mango del pico (u a lo largo del tubo). */
function _texMadera(semilla) {
    const rnd = _rng(semilla);
    const w = 256, h = 64;
    const cA = _lienzo(w, h), cB = _lienzo(w, h);
    const a = cA.getContext('2d'), b = cB.getContext('2d');
    a.fillStyle = 'rgb(214,198,180)';
    a.fillRect(0, 0, w, h);
    b.fillStyle = 'rgb(128,128,128)';
    b.fillRect(0, 0, w, h);
    for (let i = 0; i < 46; i++) {
        const y = rnd() * h, fase = rnd() * 6;
        const oscuro = rnd() < 0.7;
        const ancho = 0.6 + rnd() * 1.8;
        a.strokeStyle = oscuro ? 'rgba(60,35,15,0.30)' : 'rgba(255,230,200,0.16)';
        a.lineWidth = ancho;
        a.beginPath();
        a.moveTo(0, y);
        for (let x = 16; x <= w; x += 16) a.lineTo(x, y + Math.sin(x * 0.05 + fase) * 2 + (rnd() - 0.5) * 1.2);
        a.stroke();
        b.strokeStyle = oscuro ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.25)';
        b.lineWidth = ancho;
        b.beginPath();
        b.moveTo(0, y);
        for (let x = 16; x <= w; x += 16) b.lineTo(x, y + Math.sin(x * 0.05 + fase) * 2);
        b.stroke();
    }
    for (let i = 0; i < 3; i++) {
        const cx = rnd() * w, cy = rnd() * h;
        a.fillStyle = 'rgba(50,28,12,0.35)';
        a.beginPath(); a.arc(cx, cy, 3 + rnd() * 3, 0, TAU); a.fill();
        b.fillStyle = 'rgba(0,0,0,0.4)';
        b.beginPath(); b.arc(cx, cy, 3 + rnd() * 3, 0, TAU); b.fill();
    }
    const mapa = new THREE.CanvasTexture(cA);
    const bump = new THREE.CanvasTexture(cB);
    for (const t of [mapa, bump]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    mapa.colorSpace = THREE.SRGBColorSpace;
    return { mapa, bump };
}

/** Cráneo esculpido: deforma una esfera unitaria (mandíbula, frente, pómulos, cuencas). */
function _deformarCraneo(geo, inflar = 1) {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        let sx = x * 0.084, sy = y * 0.106, sz = z * 0.100;
        if (y < 0) {
            const k = -y;
            sx *= 1 - 0.42 * k * k;            // la mandíbula se estrecha
            sz *= 1 - 0.10 * k;
            sy *= 1 + 0.06 * k;
            if (z > 0.2) sz += 0.012 * k * k;  // mentón adelantado
        }
        if (z > 0) {
            const px = Math.abs(x);
            sz += 0.008 * Math.exp(-((y - 0.30) * (y - 0.30)) / 0.05) * z;                         // frente
            sz += 0.010 * Math.exp(-(((y + 0.05) * (y + 0.05)) / 0.04 + ((px - 0.55) * (px - 0.55)) / 0.05)) * z; // pómulos
            sz -= 0.008 * Math.exp(-(((y - 0.10) * (y - 0.10)) / 0.012 + ((px - 0.40) * (px - 0.40)) / 0.02)) * z; // cuencas
        }
        p.setXYZ(i, sx * inflar, sy * inflar, sz * inflar);
    }
    geo.computeVertexNormals();
    return geo;
}

/** Saco de lona arrugado: esfera con pliegues, cuello fruncido arriba y panza abajo. */
function _deformarSaco(geo) {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const r = 1 + 0.07 * Math.sin(x * 5.1 + y * 3.3) * Math.cos(z * 4.2 + 1.3) + 0.05 * Math.sin(y * 9 + x * 2);
        let sx = 0.17 * r * (1 + 0.15 * (-y));
        const sy = 0.23 * r;
        let sz = 0.13 * r * (1 - 0.1 * y);
        if (y > 0.65) {
            const t = (y - 0.65) / 0.35;
            sx *= 1 - 0.65 * t;
            sz *= 1 - 0.65 * t;
        }
        p.setXYZ(i, sx, sy, sz);
    }
    geo.computeVertexNormals();
    return geo;
}

// ── Fusión de geometrías estáticas por material ───────────────────────────
const _tmpObj = new THREE.Object3D();

function _transformar(geo, p, r, s) {
    _tmpObj.position.set(p ? p[0] : 0, p ? p[1] : 0, p ? p[2] : 0);
    _tmpObj.rotation.set(r ? r[0] : 0, r ? r[1] : 0, r ? r[2] : 0);
    _tmpObj.scale.set(s ? s[0] : 1, s ? s[1] : 1, s ? s[2] : 1);
    _tmpObj.updateMatrix();
    geo.applyMatrix4(_tmpObj.matrix);
    return geo;
}

function _unir(lista) {
    let nV = 0, nI = 0;
    for (const g of lista) {
        nV += g.attributes.position.count;
        nI += g.index ? g.index.count : g.attributes.position.count;
    }
    const pos = new Float32Array(nV * 3);
    const nor = new Float32Array(nV * 3);
    const uv  = new Float32Array(nV * 2);
    const idx = nV > 65535 ? new Uint32Array(nI) : new Uint16Array(nI);
    let vo = 0, io = 0;
    for (const g of lista) {
        const n = g.attributes.position.count;
        pos.set(g.attributes.position.array, vo * 3);
        nor.set(g.attributes.normal.array, vo * 3);
        if (g.attributes.uv) uv.set(g.attributes.uv.array, vo * 2);
        if (g.index) {
            const a = g.index.array;
            for (let k = 0; k < a.length; k++) idx[io++] = a[k] + vo;
        } else {
            for (let k = 0; k < n; k++) idx[io++] = vo + k;
        }
        vo += n;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    return geo;
}

/** Acumula piezas estáticas de un hueso y crea una sola malla por material. */
class Fusor {
    constructor(rig, padre, sombra = true) {
        this.rig = rig;
        this.padre = padre;
        this.sombra = sombra;
        this.porMat = new Map();
    }

    add(geo, mat, p, r, s) {
        _transformar(geo, p, r, s);
        let lista = this.porMat.get(mat);
        if (!lista) { lista = []; this.porMat.set(mat, lista); }
        lista.push(geo);
        return this;
    }

    construir() {
        const mallas = [];
        for (const [mat, lista] of this.porMat) {
            const geo = _unir(lista);
            for (const g of lista) g.dispose();
            this.rig._geoms.push(geo);
            const m = new THREE.Mesh(geo, mat);
            m.castShadow = this.sombra;
            this.padre.add(m);
            mallas.push(m);
        }
        this.porMat.clear();
        return mallas;
    }
}

// ══════════════════════════════════════════════════════════════════════════
// MINERO RIG
// ══════════════════════════════════════════════════════════════════════════

export class MineroRig {
    /**
     * @param {THREE.Scene} escena
     * @param {number}      id    - 0-based
     */
    constructor(escena, id) {
        this._escena = escena;
        this.id      = id;
        this._color  = COLORES_MINERO[id % COLORES_MINERO.length];

        // ── Registro para dispose() ───────────────────────────────────────
        this._geoms = [];
        this._mats  = [];
        this._luces = [];
        this._texs  = [];

        // ── Estado de interpolación de posición y orientación ───────────────
        this._prevPos      = new THREE.Vector3();
        this._targetPos    = new THREE.Vector3();
        this._tInterp      = 0;
        this._durInterp    = 0;
        this._interpolando = false;
        this._posWork      = new THREE.Vector3();
        this._targetYaw    = 0;
        this._distFrame    = 0;

        // ── Estado de animación de caminar ────────────────────────────────
        this._fase         = 0;
        this._faseAcum     = 0;
        this._idxPaso      = 0;
        this._nivCarga     = 0;
        this._moviendo     = false;
        this._tAnim        = 0;
        this._blendCaminar = 0;
        this._sacoEsc      = ESCALA_SACO[0];
        this._sacoInicializado = false;

        // ── Miedo / mirada hacia El Tío ───────────────────────────────────
        this._miedo        = 0;
        this._miedoObj     = 0;
        this._yawCabeza    = 0;
        this._yawCabezaObj = 0;
        this._tUltMirada   = -10;

        // ── Resorte para la linterna ──────────────────────────────────────
        this._linternaVel = new THREE.Vector3();
        this._linternaOfs = new THREE.Vector3();

        // ── Texturas procedurales ─────────────────────────────────────────
        const tela  = _texTela(id * 31 + 7, { tam: 256, paso: 4, suciedad: 0.65, arrugas: 24 });
        const lona  = _texTela(id * 31 + 91, { tam: 256, paso: 6, suciedad: 0.95, arrugas: 38, claro: 224 });
        const madera = _texMadera(id * 31 + 5);
        this._texs.push(tela.mapa, tela.bump, lona.mapa, lona.bump, madera.mapa, madera.bump);

        // ── Materiales ────────────────────────────────────────────────────
        const M = (params) => {
            const m = new THREE.MeshStandardMaterial(params);
            this._mats.push(m);
            return m;
        };
        this._matPiel       = M({ color: TONOS_PIEL[id % TONOS_PIEL.length], roughness: 0.8 });
        this._matCeja       = M({ color: 0x241810, roughness: 0.9 });
        this._matTraje      = M({ color: this._color, map: tela.mapa, bumpMap: tela.bump, bumpScale: 0.7, roughness: 0.92 });
        this._matPantalon   = M({ color: 0x4a4339, map: tela.mapa, bumpMap: tela.bump, bumpScale: 0.7, roughness: 0.95 });
        this._matPanuelo    = M({ color: 0x9a3b2c, map: tela.mapa, bumpMap: tela.bump, bumpScale: 0.5, roughness: 0.9, side: THREE.DoubleSide });
        this._matCinta      = M({ color: 0x3a3128, roughness: 0.9 });
        this._matCuero      = M({ color: 0x4a3018, roughness: 0.75 });
        this._matBota       = M({ color: 0x2b2118, roughness: 0.7 });
        this._matGoma       = M({ color: 0x151515, roughness: 0.95 });
        this._matCasco      = M({ color: 0xf5a623, roughness: 0.3, metalness: 0.12, side: THREE.DoubleSide });
        this._matBandaCasco = M({ color: this._color, roughness: 0.5 });
        this._matPlastico   = M({ color: 0x23262b, roughness: 0.55 });
        this._matMetal      = M({ color: 0x8a8f96, roughness: 0.3, metalness: 0.8 });
        this._matHierro     = M({ color: 0x4b4f55, roughness: 0.55, metalness: 0.85 });
        this._matCromo      = M({ color: 0xdddddd, roughness: 0.15, metalness: 1.0, side: THREE.DoubleSide });
        this._matReflect    = M({ color: 0xd2ee2a, roughness: 0.35, metalness: 0.2, emissive: 0x3a4400, emissiveIntensity: 0.6 });
        this._matPlata      = M({ color: 0xcfd3d8, roughness: 0.25, metalness: 0.9 });
        this._matCantimplora = M({ color: 0x5b6b3a, roughness: 0.5, metalness: 0.4 });
        this._matOjo        = M({ color: 0xf2f2f2, roughness: 0.35 });
        this._matIris       = M({ color: 0x4a2f1c, roughness: 0.3 });
        this._matPupila     = M({ color: 0x0c0c0c, roughness: 0.2 });
        this._matSaco       = M({ color: 0xb59a6a, map: lona.mapa, bumpMap: lona.bump, bumpScale: 1.2, roughness: 0.97 });
        this._matCuerda     = M({ color: 0x54401f, roughness: 0.9 });
        this._matMango      = M({ color: 0x8a5a30, map: madera.mapa, bumpMap: madera.bump, bumpScale: 0.8, roughness: 0.8 });
        this._matLampara    = M({ color: 0xfff2c0, emissive: 0xffe9a0, emissiveIntensity: 2.4 });

        // ── Construir jerarquía ───────────────────────────────────────────
        this._grupo = new THREE.Group();
        this._grupo.name = `minero_${id}`;
        this._modelo = new THREE.Group();
        this._modelo.rotation.y = Math.PI; // alinea +Z del diseño con -Z (cámara FP)
        this._grupo.add(this._modelo);

        this._buildRig();
        escena.add(this._grupo);

        // ── Estado lógico ─────────────────────────────────────────────────
        this._vivo     = true;
        this._escapado = false;
        this._grupo.visible = false;
        this._cuadrillaActual = null;
        this._dirTio = new THREE.Vector3();
    }

    // ══════════════════════════════════════════════════════════════════════
    // CONSTRUCCIÓN DEL RIG
    // ══════════════════════════════════════════════════════════════════════

    _G(geo) {
        this._geoms.push(geo);
        return geo;
    }

    _buildRig() {
        this._caderas = new THREE.Group();
        this._caderas.position.y = H_CADERAS;
        this._modelo.add(this._caderas);

        const f = new Fusor(this, this._caderas);
        f.add(new THREE.CylinderGeometry(0.165, 0.150, 0.20, 14), this._matPantalon, [0, -0.01, 0], null, [1.0, 1, 0.70]);
        f.construir();

        this._buildTorso();
        this._buildPierna('izq', -0.095);
        this._buildPierna('der',  0.095);
    }

    _buildTorso() {
        this._torso = new THREE.Group();
        this._torso.position.y = 0.10;
        this._caderas.add(this._torso);

        const T = new Fusor(this, this._torso);
        const ESC = [ESC_X_TORSO, 1, ESC_Z_TORSO];
        const V2 = (arr) => arr.map(([r, y]) => new THREE.Vector2(r, y));

        // Chaqueta / overol (tela desgastada teñida con el color del minero)
        T.add(new THREE.LatheGeometry(V2(PERFIL_TORSO), 28), this._matTraje, null, null, ESC);

        // Franjas reflectantes anulares (pecho y cintura) con hilo plateado
        T.add(new THREE.LatheGeometry(_perfilTramo(0.235, 0.285, 0.004, 3), 28), this._matReflect, null, null, ESC);
        T.add(new THREE.LatheGeometry(_perfilTramo(0.253, 0.267, 0.0065, 2), 28), this._matPlata, null, null, ESC);
        T.add(new THREE.LatheGeometry(_perfilTramo(0.115, 0.155, 0.004, 3), 28), this._matReflect, null, null, ESC);
        T.add(new THREE.LatheGeometry(_perfilTramo(0.128, 0.142, 0.0065, 2), 28), this._matPlata, null, null, ESC);

        // Tirantes reflectantes verticales: pecho (frente) y espalda (sobre el saco)
        const tirantes = [[0.30, 0.46], [-0.46, -0.30], [Math.PI - 0.46, Math.PI - 0.30], [Math.PI + 0.30, Math.PI + 0.46]];
        for (const [a0, a1] of tirantes) {
            T.add(new THREE.LatheGeometry(_perfilTramo(0.05, 0.50, 0.005, 10), 2, a0, a1 - a0), this._matReflect, null, null, ESC);
        }

        // Cuello de la chaqueta y cuello de piel
        T.add(new THREE.TorusGeometry(0.068, 0.02, 8, 18), this._matTraje, [0, 0.512, 0], [Math.PI / 2, 0, 0], [0.95, 0.85, 1]);
        T.add(new THREE.CylinderGeometry(0.044, 0.050, 0.12, 10), this._matPiel, [0, 0.54, 0]);

        // Bolsillos del pecho con solapa
        for (const lado of [-1, 1]) {
            const px = lado * 0.095, py = 0.305, pz = _zTorso(py) + 0.010;
            T.add(new THREE.BoxGeometry(0.075, 0.065, 0.018), this._matTraje, [px, py, pz], [-0.05, 0, 0]);
            T.add(new THREE.BoxGeometry(0.080, 0.022, 0.022), this._matTraje, [px, py + 0.033, pz + 0.002], [-0.05, 0, 0]);
            T.add(new THREE.SphereGeometry(0.008, 6, 5), this._matMetal, [px, py + 0.018, pz + 0.014]);
        }

        // Cinturón de cuero + hebilla metálica
        T.add(new THREE.LatheGeometry(_perfilTramo(-0.005, 0.06, 0.006, 4), 28), this._matCuero, null, null, ESC);
        const zc = _zTorso(0.03);
        T.add(new THREE.BoxGeometry(0.062, 0.046, 0.012), this._matMetal, [0, 0.03, zc + 0.010]);
        T.add(new THREE.BoxGeometry(0.040, 0.026, 0.014), this._matCuero, [0, 0.03, zc + 0.011]);

        // Bolsa de herramientas (cadera derecha) con solapa, botón y mangos asomando
        T.add(new THREE.BoxGeometry(0.052, 0.10, 0.076), this._matCuero, [0.178, -0.035, 0.02]);
        T.add(new THREE.BoxGeometry(0.058, 0.032, 0.082), this._matCuero, [0.181, 0.005, 0.02]);
        T.add(new THREE.SphereGeometry(0.009, 6, 5), this._matMetal, [0.208, 0.0, 0.03]);
        T.add(new THREE.CylinderGeometry(0.010, 0.010, 0.10, 6), this._matMango, [0.176, 0.045, 0.035], [0.20, 0, 0]);
        T.add(new THREE.CylinderGeometry(0.007, 0.007, 0.11, 6), this._matHierro, [0.186, 0.050, 0.005], [-0.15, 0, 0.1]);

        // Cantimplora (cadera izquierda) con tapa y correa
        T.add(new THREE.CylinderGeometry(0.038, 0.038, 0.15, 12), this._matCantimplora, [-0.18, -0.045, 0.02]);
        T.add(new THREE.CylinderGeometry(0.015, 0.018, 0.03, 8), this._matMetal, [-0.18, 0.04, 0.02]);
        T.add(new THREE.TorusGeometry(0.039, 0.006, 5, 12), this._matCuero, [-0.18, 0.0, 0.02], [Math.PI / 2, 0, 0]);

        // Correas del saco: espalda → hombro → pecho
        for (const lado of [-1, 1]) {
            const pts = [
                new THREE.Vector3(lado * 0.10, 0.22, -(_zTorso(0.22) + 0.012)),
                new THREE.Vector3(lado * 0.105, 0.40, -(_zTorso(0.40) + 0.012)),
                new THREE.Vector3(lado * 0.098, 0.492, -0.004),
                new THREE.Vector3(lado * 0.112, 0.43, _zTorso(0.43) + 0.012),
                new THREE.Vector3(lado * 0.118, 0.26, _zTorso(0.26) + 0.012),
                new THREE.Vector3(lado * 0.110, 0.09, _zTorso(0.09) + 0.012),
            ];
            T.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 22, 0.013, 5, false), this._matCinta, null, null, [1, 1, 1]);
        }
        T.construir();

        // Saco de botín en la espalda (crece con la carga)
        this._saco = this._buildSaco();
        this._torso.add(this._saco);

        this._buildCabeza();
        this._buildBrazo('izq', -1);
        this._buildBrazo('der',  1);
    }

    _buildCabeza() {
        this._grupoCabeza = new THREE.Group();
        this._grupoCabeza.position.y = 0.625;
        this._torso.add(this._grupoCabeza);

        const H = new Fusor(this, this._grupoCabeza);

        // ── Rostro ────────────────────────────────────────────────────────
        H.add(_deformarCraneo(new THREE.SphereGeometry(1, 28, 20)), this._matPiel);

        for (const lado of [-1, 1]) {
            // Orejas
            H.add(new THREE.SphereGeometry(1, 10, 8), this._matPiel, [lado * 0.085, -0.002, 0.002], [0, 0, lado * 0.15], [0.010, 0.026, 0.018]);
            // Cejas pobladas
            H.add(new THREE.BoxGeometry(0.036, 0.008, 0.012), this._matCeja, [lado * 0.037, 0.040, 0.082], [0, 0, -lado * 0.14]);
            // Párpados superiores (sombra de cansancio)
            H.add(new THREE.SphereGeometry(R_OJO * 1.09, 12, 6, 0, TAU, 0, 0.75), this._matPiel, [lado * 0.037, 0.012, 0.074], [0.35, 0, 0]);
            // Alas de la nariz
            H.add(new THREE.SphereGeometry(0.0075, 6, 5), this._matPiel, [lado * 0.011, -0.024, 0.098]);
        }
        // Nariz
        H.add(new THREE.ConeGeometry(0.014, 0.045, 8), this._matPiel, [0, -0.008, 0.104], [Math.PI / 2 + 0.22, 0, 0]);

        // ── Pañuelo andino contra el polvo (boca) ─────────────────────────
        const geoMasc = new THREE.SphereGeometry(1, 22, 12, Math.PI / 2 - 1.35, 2.7, Math.PI * 0.60, Math.PI * 0.33);
        _deformarCraneo(geoMasc, 1.045);
        H.add(geoMasc, this._matPanuelo);
        H.add(new THREE.SphereGeometry(0.018, 8, 6), this._matPanuelo, [0, -0.030, -0.098], null, [1.2, 0.9, 1]); // nudo
        H.add(new THREE.ConeGeometry(0.012, 0.05, 5), this._matPanuelo, [0.010, -0.058, -0.100], [Math.PI, 0, 0.2]);
        H.add(new THREE.ConeGeometry(0.010, 0.04, 5), this._matPanuelo, [-0.012, -0.055, -0.098], [Math.PI, 0, -0.25]);

        // Pañuelo del cuello (lathe elíptico)
        const perfilCuello = [[0.062, -0.160], [0.072, -0.140], [0.076, -0.120], [0.070, -0.100], [0.058, -0.090]]
            .map(([r, y]) => new THREE.Vector2(r, y));
        H.add(new THREE.LatheGeometry(perfilCuello, 20), this._matPanuelo, null, null, [1, 1, 0.92]);

        // ── Casco minero: cúpula + ala perimetral continua (Lathe) ─────────
        const PERFIL_CASCO = [
            [0.108, -0.014], [0.128, -0.012], [0.146, -0.009], [0.150, -0.004], [0.140, 0.000],
            [0.126, 0.003], [0.116, 0.012], [0.113, 0.030], [0.104, 0.052], [0.086, 0.070],
            [0.060, 0.080], [0.030, 0.084], [0.0, 0.085],
        ];
        const ESC_CASCO = [0.80, 1, 0.95];
        const Y_CASCO = 0.055;
        H.add(new THREE.LatheGeometry(PERFIL_CASCO.map(([r, y]) => new THREE.Vector2(r, y)), 30), this._matCasco,
            [0, Y_CASCO, 0], null, ESC_CASCO);

        // Banda del color del minero (distingue por id) alrededor de la cúpula
        H.add(new THREE.TorusGeometry(0.1165, 0.0055, 6, 30), this._matBandaCasco,
            [0, Y_CASCO + 0.019, 0], [Math.PI / 2, 0, 0], [0.80, 0.95, 1]);

        // Cresta central que sigue la curva de la cúpula
        const ptsCresta = [];
        for (let i = 5; i < PERFIL_CASCO.length; i++) {
            const [r, y] = PERFIL_CASCO[i];
            ptsCresta.push(new THREE.Vector3(0, y + Y_CASCO + 0.004, r * 0.95));
        }
        for (let i = PERFIL_CASCO.length - 2; i >= 5; i--) {
            const [r, y] = PERFIL_CASCO[i];
            ptsCresta.push(new THREE.Vector3(0, y + Y_CASCO + 0.004, -r * 0.95));
        }
        H.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ptsCresta), 28, 0.007, 6, false), this._matCasco);

        // Barboquejo (correa bajo el mentón)
        const ptsBarbo = [
            [-0.085, 0.045, 0.000], [-0.086, 0.000, 0.008], [-0.075, -0.050, 0.020], [-0.055, -0.095, 0.040],
            [-0.025, -0.122, 0.060], [0.000, -0.126, 0.062], [0.025, -0.122, 0.060], [0.055, -0.095, 0.040],
            [0.075, -0.050, 0.020], [0.086, 0.000, 0.008], [0.085, 0.045, 0.000],
        ].map(([x, y, z]) => new THREE.Vector3(x, y, z));
        H.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ptsBarbo), 34, 0.0045, 4, false), this._matGoma);

        // Batería trasera con costillas y clip
        H.add(new THREE.BoxGeometry(0.072, 0.082, 0.042), this._matPlastico, [0, 0.072, -0.128]);
        for (let i = -1; i <= 1; i++) {
            H.add(new THREE.BoxGeometry(0.066, 0.005, 0.046), this._matGoma, [0, 0.072 + i * 0.022, -0.128]);
        }
        H.add(new THREE.BoxGeometry(0.030, 0.014, 0.012), this._matMetal, [0, 0.118, -0.112]);

        // Cable de la batería al faro, pegado a la cúpula por el lado derecho
        const ptsCable = [];
        for (let i = 0; i <= 8; i++) {
            const th = (Math.PI - 0.35) - ((Math.PI - 0.35) - 0.12) * (i / 8);
            ptsCable.push(new THREE.Vector3(0.0894 * Math.sin(th) + 0.004, 0.100 + 0.008 * (i / 8), 0.1055 * Math.cos(th)));
        }
        H.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ptsCable), 26, 0.0045, 4, false), this._matGoma);

        // ── Faro frontal: carcasa metálica, reflector cromado y lente emisiva ─
        const YF = 0.100, ZF = 0.105;
        H.add(new THREE.CylinderGeometry(0.034, 0.038, 0.040, 14), this._matMetal, [0, YF, ZF], [Math.PI / 2, 0, 0]);
        H.add(new THREE.TorusGeometry(0.035, 0.0055, 6, 16), this._matHierro, [0, YF, ZF + 0.019]);
        H.add(new THREE.CylinderGeometry(0.031, 0.016, 0.026, 14, 1, true), this._matCromo, [0, YF, ZF + 0.012], [Math.PI / 2, 0, 0]);
        H.add(new THREE.BoxGeometry(0.012, 0.024, 0.020), this._matHierro, [0, YF - 0.030, ZF - 0.008]); // soporte

        const mallasPiel = H.construir();

        // Lente emisiva (malla propia: no se oculta la luz, solo la geometría)
        const lente = new THREE.Mesh(
            this._G(new THREE.SphereGeometry(0.022, 12, 8, 0, TAU, 0, Math.PI / 2)),
            this._matLampara
        );
        lente.position.set(0, YF, ZF + 0.010);
        lente.rotation.x = Math.PI / 2;
        lente.scale.set(1, 0.6, 1);
        this._grupoCabeza.add(lente);

        // ── Ojos con pupilas orientables ───────────────────────────────────
        this._ojos = [];
        this._pupilas = [];
        for (const lado of [-1, 1]) {
            const ojo = new THREE.Group();
            ojo.position.set(lado * 0.037, 0.012, 0.074);
            const globo = new THREE.Mesh(this._G(new THREE.SphereGeometry(R_OJO, 12, 10)), this._matOjo);
            ojo.add(globo);
            const pupila = new THREE.Group();
            pupila.position.set(0, 0, R_OJO * 0.97);
            const iris = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.0105, 10, 8)), this._matIris);
            iris.scale.set(1, 1, 0.45);
            const pup = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.0058, 8, 6)), this._matPupila);
            pup.position.z = 0.003;
            pup.scale.z = 0.5;
            pupila.add(iris, pup);
            ojo.add(pupila);
            this._grupoCabeza.add(ojo);
            this._ojos.push(ojo);
            this._pupilas.push(pupila);
        }

        // Mallas de cabeza ocultables en primera persona (la SpotLight NO se oculta)
        this._mallasCabeza = [...mallasPiel, lente];

        // ── Faro + SpotLight real ─────────────────────────────────────────
        this._grupoFaro = new THREE.Group();
        this._grupoFaro.position.set(0, YF, ZF + 0.026);
        this._grupoCabeza.add(this._grupoFaro);

        this._linterna = new THREE.SpotLight(0xFFE8C0, 5.2, LINTERNA_RANGO, LINTERNA_ANGULO, 0.45, 0.85);
        this._intensidadLinterna = 5.2;
        this._linterna.name = `linterna_${this.id}`;
        this._linterna.castShadow = false;
        this._grupoFaro.add(this._linterna);

        this._targetLinterna = new THREE.Object3D();
        this._targetLinterna.position.set(0, -0.1, 2.5);
        this._grupoFaro.add(this._targetLinterna);
        this._linterna.target = this._targetLinterna;
        this._luces.push(this._linterna);
    }

    _buildBrazo(lado, signo) {
        const hombro = new THREE.Group();
        hombro.position.set(signo * 0.205, 0.44, 0);
        this._torso.add(hombro);

        // Articulación del hombro, bíceps con brazalete reflectante
        const fH = new Fusor(this, hombro);
        fH.add(new THREE.SphereGeometry(0.058, 12, 10), this._matTraje, [0, 0, 0], null, [1, 0.95, 1]);
        fH.add(new THREE.CylinderGeometry(0.050, 0.043, 0.27, 12), this._matTraje, [0, -0.135, 0]);
        fH.add(new THREE.CylinderGeometry(0.0495, 0.0475, 0.034, 12), this._matReflect, [0, -0.175, 0]);
        fH.construir();

        const codo = new THREE.Group();
        codo.position.y = -0.27;
        hombro.add(codo);

        // Codo, antebrazo, puño de cuero y mano enguantada
        const fC = new Fusor(this, codo);
        fC.add(new THREE.SphereGeometry(0.045, 10, 8), this._matTraje, [0, 0, 0]);
        fC.add(new THREE.SphereGeometry(0.046, 10, 8), this._matCuero, [0, 0.002, -0.020], null, [1, 0.8, 0.55]); // codera
        fC.add(new THREE.CylinderGeometry(0.042, 0.036, 0.20, 12), this._matTraje, [0, -0.10, 0]);
        fC.add(new THREE.CylinderGeometry(0.040, 0.040, 0.030, 12), this._matCuero, [0, -0.205, 0]);

        // Mano: palma, pulgar y dedos curvados
        fC.add(new THREE.SphereGeometry(1, 10, 8), this._matCuero, [0, -0.272, 0.004], null, [0.036, 0.048, 0.024]);
        fC.add(new THREE.CapsuleGeometry(0.0095, 0.034, 3, 6), this._matCuero, [-signo * 0.026, -0.262, 0.026], [-0.9, 0, -signo * 0.5]);
        for (let i = 0; i < 4; i++) {
            const dx = (i - 1.5) * 0.0165;
            fC.add(new THREE.CapsuleGeometry(0.0085, 0.034, 3, 6), this._matCuero, [dx, -0.318, 0.014], [-0.55 - 0.1 * (i % 2), 0, 0]);
        }
        fC.construir();

        if (lado === 'izq') {
            this._brazoIzq = hombro;
            this._codoIzq  = codo;
        } else {
            this._brazoDer = hombro;
            this._codoDer  = codo;
            this._pico = this._buildPico();
            codo.add(this._pico);
        }
    }

    /** Pico minero: mango curvo de madera con veta + cabeza de hierro bicónica. */
    _buildPico() {
        const pico = new THREE.Group();
        pico.position.set(0, -0.285, 0.012);
        pico.rotation.x = 0.95;

        const P = new Fusor(this, pico);
        const curva = new THREE.CatmullRomCurve3([
            new THREE.Vector3(0, -0.22, 0.000),
            new THREE.Vector3(0, -0.05, 0.012),
            new THREE.Vector3(0, 0.18, 0.010),
            new THREE.Vector3(0, 0.36, -0.004),
            new THREE.Vector3(0, 0.44, 0.000),
        ]);
        P.add(new THREE.TubeGeometry(curva, 24, 0.019, 8, false), this._matMango);
        P.add(new THREE.SphereGeometry(0.025, 8, 6), this._matMango, [0, -0.225, 0], null, [1, 0.8, 1]);

        // Cabeza: buje central + dos conos (hoja bicónica) levemente caídos
        P.add(new THREE.BoxGeometry(0.058, 0.070, 0.052), this._matHierro, [0, 0.44, 0]);
        P.add(new THREE.CylinderGeometry(0.034, 0.034, 0.016, 10), this._matHierro, [0, 0.44, 0.030], [Math.PI / 2, 0, 0]);
        const caida = 0.14;
        P.add(new THREE.ConeGeometry(0.027, 0.20, 8), this._matHierro, [0.125, 0.44 - 0.012, 0], [0, 0, -(Math.PI / 2 + caida)]);
        P.add(new THREE.ConeGeometry(0.027, 0.20, 8), this._matHierro, [-0.125, 0.44 - 0.012, 0], [0, 0, (Math.PI / 2 + caida)]);
        // Filos oxidados en las puntas
        P.add(new THREE.SphereGeometry(0.010, 6, 5), this._matMetal, [0.222, 0.44 - 0.034, 0]);
        P.add(new THREE.SphereGeometry(0.010, 6, 5), this._matMetal, [-0.222, 0.44 - 0.034, 0]);
        P.construir();
        return pico;
    }

    _buildPierna(lado, offsetX) {
        const signo = lado === 'izq' ? -1 : 1;

        const muslo = new THREE.Group();
        muslo.position.set(offsetX, -0.03, 0);
        this._caderas.add(muslo);

        const fM = new Fusor(this, muslo);
        fM.add(new THREE.SphereGeometry(0.083, 10, 8), this._matPantalon, [0, 0, 0]);
        fM.add(new THREE.CylinderGeometry(0.083, 0.063, 0.37, 12), this._matPantalon, [0, -0.185, 0]);
        fM.add(new THREE.SphereGeometry(0.064, 10, 8), this._matPantalon, [0, -0.38, 0]);
        fM.add(new THREE.BoxGeometry(0.042, 0.10, 0.07), this._matPantalon, [signo * 0.078, -0.17, 0.012]); // bolsillo cargo
        fM.construir();

        const rodilla = new THREE.Group();
        rodilla.position.y = -0.39;
        muslo.add(rodilla);

        const fR = new Fusor(this, rodilla);
        fR.add(new THREE.CylinderGeometry(0.060, 0.050, 0.34, 12), this._matPantalon, [0, -0.17, 0]);
        fR.add(new THREE.SphereGeometry(0.052, 10, 8), this._matCuero, [0, 0.0, 0.040], null, [1, 0.85, 0.5]); // rodillera
        fR.add(new THREE.CylinderGeometry(0.0525, 0.0515, 0.034, 12), this._matReflect, [0, -0.25, 0]);        // franja reflectante
        fR.construir();

        // Bota minera
        const bota = new THREE.Group();
        bota.position.y = -0.34;
        rodilla.add(bota);

        const fB = new Fusor(this, bota);
        fB.add(new THREE.CylinderGeometry(0.062, 0.066, 0.15, 12), this._matBota, [0, 0.0, 0]);
        fB.add(new THREE.TorusGeometry(0.063, 0.010, 6, 14), this._matCuero, [0, 0.075, 0], [Math.PI / 2, 0, 0]);
        fB.add(new THREE.CapsuleGeometry(0.050, 0.11, 4, 10), this._matBota, [0, -0.07, 0.055], [Math.PI / 2, 0, 0], [1, 1, 0.85]);
        fB.add(new THREE.BoxGeometry(0.026, 0.012, 0.11), this._matCinta, [0, -0.020, 0.072]); // lengüeta/cordones
        fB.add(new THREE.SphereGeometry(0.054, 10, 8), this._matHierro, [0, -0.078, 0.128], null, [0.98, 0.72, 1.1]); // puntera reforzada
        fB.add(new THREE.BoxGeometry(0.112, 0.022, 0.255), this._matGoma, [0, -0.098, 0.060]); // suela
        fB.add(new THREE.BoxGeometry(0.100, 0.030, 0.070), this._matGoma, [0, -0.090, -0.045]); // tacón
        for (let i = 0; i < 7; i++) { // suela dentada
            fB.add(new THREE.BoxGeometry(0.100, 0.012, 0.020), this._matGoma, [0, -0.111, -0.045 + i * 0.037]);
        }
        fB.construir();

        if (lado === 'izq') {
            this._musloIzq       = muslo;
            this._pantorrillaIzq = rodilla;
            this._botaIzq        = bota;
        } else {
            this._musloDer       = muslo;
            this._pantorrillaDer = rodilla;
            this._botaDer        = bota;
        }
    }

    _buildSaco() {
        const saco = new THREE.Group();
        saco.position.set(0, 0.28, -0.125);

        const S = new Fusor(this, saco);
        S.add(_deformarSaco(new THREE.SphereGeometry(1, 26, 20)), this._matSaco, [0, -0.03, -0.11]);
        S.add(new THREE.ConeGeometry(0.055, 0.10, 8), this._matSaco, [0, 0.19, -0.11]);
        S.add(new THREE.TorusGeometry(0.052, 0.011, 6, 12), this._matCuerda, [0, 0.145, -0.11], [Math.PI / 2, 0, 0]);
        S.add(new THREE.SphereGeometry(0.035, 6, 6), this._matCuerda, [0.04, 0.14, -0.075]);
        S.add(new THREE.CylinderGeometry(0.010, 0.010, 0.09, 5), this._matCuerda, [0.065, 0.10, -0.075], [0, 0, 0.5]);
        S.construir();

        saco.scale.setScalar(ESCALA_SACO[0]);
        return saco;
    }

    // ══════════════════════════════════════════════════════════════════════
    // API PÚBLICA
    // ══════════════════════════════════════════════════════════════════════

    /** Cambia el color del overol y de la banda del casco (Modo Duelo por cuadrilla). */
    setColorCuadrilla(hex) {
        this._matTraje.color.setHex(hex);
        this._matBandaCasco.color.setHex(hex);
    }

    /**
     * Actualiza el rig desde los datos de un frame del servidor.
     * @param {Object} m
     * @param {number} tickMs
     */
    actualizarDesdeFrame(m, tickMs) {
        if (this._capturado) return;   // durante el jump scare el rig no sigue los frames del servidor
        if (!m.vivo || m.escapado) {
            this._grupo.visible = false;
            this._vivo     = m.vivo;
            this._escapado = m.escapado;
            return;
        }

        this._vivo     = true;
        this._escapado = false;
        this._grupo.visible = true;

        // Color por cuadrilla si viene especificado (Modo Duelo)
        if (m.cuadrilla && m.cuadrilla !== this._cuadrillaActual) {
            this._cuadrillaActual = m.cuadrilla;
            this.setColorCuadrilla(m.cuadrilla === 'b' ? COLOR_CUADRILLA_B : COLOR_CUADRILLA_A);
        }

        // Posición objetivo con separación por id
        const basePos = celdaAPos(m.fila, m.col);
        const sepX = ((this.id % 2) - 0.5) * 0.48;
        const sepZ = (Math.floor(this.id / 2) - 0.5) * 0.48;
        const x = basePos.x + sepX;
        const z = basePos.z + sepZ;

        if (this._prevFila === undefined) {
            this._grupo.position.set(x, 0, z);
            this._prevPos.set(x, 0, z);
            this._targetPos.set(x, 0, z);
            this._interpolando = false;
        } else {
            this._prevPos.copy(this._grupo.position);
            this._targetPos.set(x, 0, z);
            const dx = x - this._prevPos.x;
            const dz = z - this._prevPos.z;
            if (dx * dx + dz * dz > 0.0001) {
                this._targetYaw = Math.atan2(-dx, -dz);
            }
            const vt = (m.visual_ticks > 0) ? m.visual_ticks : 1;
            this._durInterp = (vt * tickMs) / 1000;
            this._tInterp   = 0;
            this._interpolando = true;
        }
        this._prevFila = m.fila;
        this._prevCol  = m.col;

        // Nivel de carga
        this._nivCarga = Math.max(0, Math.min(3,
            typeof m.nivel_carga === 'number' ? Math.round(m.nivel_carga) : 0
        ));

        // Linterna
        this._linterna.visible = !!m.linterna_on;

        // Saco: la escala objetivo se suaviza en tick(); la primera vez se fija directo
        if (!this._sacoInicializado) {
            this._sacoInicializado = true;
            this._sacoEsc = ESCALA_SACO[this._nivCarga];
            this._saco.scale.setScalar(this._sacoEsc);
        }
    }

    /**
     * Avanza animaciones e interpolación de posición.
     * @param {number} dt - Delta time en segundos
     */
    tick(dt) {
        this._tAnim += dt;
        if (!this._grupo.visible) return;

        if (this._capturado) { this._tickCapturado(dt); return; }

        this._tickInterpolacion(dt);
        this._tickAnimacion(dt);
    }

    // ══════════════════════════════════════════════════════════════════════
    // CAPTURA (jump scare de El Tío)
    // ══════════════════════════════════════════════════════════════════════

    /**
     * Activa/desactiva el modo "atrapado": el rig deja de seguir al servidor, se queda visible
     * y forcejea. TioRig lo posiciona entre sus manos con ponerEnMundo().
     */
    setCapturado(v) {
        this._capturado = !!v;
        if (this._capturado) {
            this._grupo.visible = true;
            this._interpolando = false;
            this._miedo = 1; this._miedoObj = 1; this._tUltMirada = this._tAnim + 1e6;
        } else {
            this._grupo.scale.setScalar(1);
        }
    }

    get capturado() { return !!this._capturado; }

    /** Coloca al minero en coordenadas del mundo (y = suelo bajo los pies). */
    ponerEnMundo(x, y, z, yaw, escala = 1) {
        this._grupo.position.set(x, y, z);
        this._grupo.rotation.y = yaw;
        this._grupo.scale.setScalar(escala);
    }

    /** Oculta al minero (ya fue devorado). */
    ocultar() {
        this._grupo.visible = false;
    }

    /** Pataleo y pánico mientras lo sostienen en el aire. */
    _tickCapturado(dt) {
        const t = this._tAnim;
        const f = 18;
        this._musloIzq.rotation.x = Math.sin(t * f) * 0.8 - 0.3;
        this._musloDer.rotation.x = -Math.sin(t * f) * 0.8 - 0.3;
        this._pantorrillaIzq.rotation.x = 0.6 + Math.sin(t * f + 1) * 0.5;
        this._pantorrillaDer.rotation.x = 0.6 + Math.sin(t * f + 3) * 0.5;
        this._botaIzq.rotation.x = 0.3;
        this._botaDer.rotation.x = 0.3;
        this._brazoIzq.rotation.x = -2.5 + Math.sin(t * 22) * 0.5;
        this._brazoDer.rotation.x = -2.5 + Math.sin(t * 22 + 2) * 0.5;
        this._brazoIzq.rotation.z = -0.6 + Math.sin(t * 19) * 0.3;
        this._brazoDer.rotation.z = 0.6 + Math.sin(t * 19 + 1) * 0.3;
        this._codoIzq.rotation.x = -0.3;
        this._codoDer.rotation.x = -0.3;
        this._torso.rotation.x = -0.2 + Math.sin(t * 15) * 0.15;
        this._torso.rotation.z = Math.sin(t * 17) * 0.2;
        this._caderas.position.y = H_CADERAS;
        this._grupoCabeza.rotation.x = -0.3;
        this._grupoCabeza.rotation.y = Math.sin(t * 13) * 0.4;
        for (let i = 0; i < this._ojos.length; i++) this._ojos[i].scale.set(1.5, 1.5, 1.5);
        this._linterna.intensity = this._intensidadLinterna * (0.3 + 0.7 * Math.random());
    }

    /** Punto de vista para la cámara FP */
    get puntoVista() {
        return {
            x: this._grupo.position.x,
            y: this._grupo.position.y + ALTURA_OJOS,
            z: this._grupo.position.z,
        };
    }

    get posicionMundo() { return this._grupo.position; }
    get estaVivo()      { return this._vivo; }
    get escapado()      { return this._escapado; }

    /**
     * Orienta ojos y cabeza hacia la posición del Tío y registra el miedo (según la distancia).
     * Se llama cada frame mientras El Tío es relevante; si deja de llamarse, el miedo decae solo.
     * @param {{x:number, z:number}|null} posTio
     */
    mirarAlTio(posTio) {
        if (!posTio || !this._ojos.length) {
            this._miedoObj = 0;
            this._yawCabezaObj = 0;
            return;
        }
        const dx = posTio.x - this._grupo.position.x;
        const dz = posTio.z - this._grupo.position.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist < 0.1) return;

        // Dirección al Tío en el marco local del modelo (+Z = frente del minero)
        const ang = this._grupo.rotation.y + Math.PI;
        const c = Math.cos(ang), s = Math.sin(ang);
        const lx = (dx * c - dz * s) / dist;
        const lz = (dx * s + dz * c) / dist;

        // Pupilas sobre la superficie del globo ocular
        const ox = Math.max(-1, Math.min(1, lx * 1.6)) * 0.0075;
        const oy = 0.0;
        const oz = Math.sqrt(Math.max(0, R_OJO * R_OJO - ox * ox - oy * oy)) * 0.97;
        for (let i = 0; i < this._pupilas.length; i++) {
            this._pupilas[i].position.set(ox, oy, oz);
        }

        // La cabeza anticipa el giro hacia El Tío cuando está razonablemente cerca
        const yaw = Math.atan2(lx, lz);
        this._yawCabezaObj = dist < 18 ? Math.max(-0.9, Math.min(0.9, yaw)) : 0;
        this._miedoObj = Math.max(0, Math.min(1, 1 - dist / 12));
        this._tUltMirada = this._tAnim;
    }

    /** Oculta/muestra todo el cuerpo en tercera persona cuando este minero está en FP. */
    setVistaPrimeraPersona(activa) {
        if (this._modelo) this._modelo.visible = !activa;
    }

    /** Oculta/muestra las mallas de cabeza, ojos y pañuelo para cámara FP sin apagar la linterna. */
    setVisibleCabeza(visible) {
        if (this._mallasCabeza) {
            this._mallasCabeza.forEach(m => { m.visible = visible; });
        }
        if (this._ojos) {
            this._ojos.forEach(o => { o.visible = visible; });
        }
    }

    /** Gira al minero en Y (usado por A/D en Modo Humano). */
    girar(deltaRad) {
        this._grupo.rotation.y += deltaRad;
    }

    get yaw() {
        return this._grupo.rotation.y;
    }

    dispose() {
        this._escena.remove(this._grupo);
        for (const g of this._geoms) g.dispose();
        for (const m of this._mats)  m.dispose();
        for (const t of this._texs)  t.dispose();
        for (const l of this._luces) l.dispose();
        this._geoms.length = 0;
        this._mats.length  = 0;
        this._texs.length  = 0;
        this._luces.length = 0;
    }

    // ══════════════════════════════════════════════════════════════════════
    // PRIVADOS — TICK
    // ══════════════════════════════════════════════════════════════════════

    _tickInterpolacion(dt) {
        // Giro suave hacia la dirección de movimiento
        let diff = this._targetYaw - this._grupo.rotation.y;
        while (diff >  Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this._grupo.rotation.y += diff * Math.min(1, dt * 12);

        this._distFrame = 0;
        if (!this._interpolando) return;
        this._tInterp += dt;
        const alpha = this._durInterp > 0
            ? Math.min(this._tInterp / this._durInterp, 1.0)
            : 1.0;

        const ox = this._grupo.position.x, oz = this._grupo.position.z;
        this._posWork.lerpVectors(this._prevPos, this._targetPos, alpha);
        this._grupo.position.copy(this._posWork);
        const ddx = this._posWork.x - ox, ddz = this._posWork.z - oz;
        this._distFrame = Math.sqrt(ddx * ddx + ddz * ddz);

        if (alpha >= 1.0) this._interpolando = false;
    }

    _tickAnimacion(dt) {
        const niv = this._nivCarga;
        const k = niv / 3;

        // ── Fase de la zancada: avanza por DISTANCIA recorrida (los pies no patinan) ──
        this._moviendo = this._distFrame > 1e-5;
        const objBlend = this._moviendo ? 1 : 0;
        this._blendCaminar += (objBlend - this._blendCaminar) * Math.min(1, dt * 6);
        const blend = this._blendCaminar;

        const longZ = niv === 0 ? LONG_ZANCADA_LIGERO
            : niv <= 2 ? LONG_ZANCADA_PESADO
            : LONG_ZANCADA_AVARICIOSO;

        let pasoNuevo = false;
        if (this._moviendo) {
            this._faseAcum += (this._distFrame / longZ) * TAU;
            this._fase = this._faseAcum % TAU;
            const idx = Math.floor(this._faseAcum / Math.PI);
            if (idx !== this._idxPaso) {
                this._idxPaso = idx;
                pasoNuevo = true;
            }
        }

        // ── Miedo y mirada (decaen si deja de llamarse mirarAlTio) ──────────
        if (this._tAnim - this._tUltMirada > 0.6) {
            this._miedoObj = 0;
            this._yawCabezaObj = 0;
        }
        this._miedo     += (this._miedoObj - this._miedo) * Math.min(1, dt * 3);
        this._yawCabeza += (this._yawCabezaObj - this._yawCabeza) * Math.min(1, dt * 5);
        const miedo = this._miedo;

        const sinF = Math.sin(this._fase);
        const cosF = Math.cos(this._fase);

        // ── Piernas ───────────────────────────────────────────────────────
        const amp   = BALANCEO_MUSLO[niv] * blend * (1 + 0.15 * miedo);
        const baseM = -0.12 * k;   // con carga: muslos adelantados
        const baseR =  0.22 * k;   // y rodillas flexionadas
        this._musloIzq.rotation.x =  sinF * amp + baseM;
        this._musloDer.rotation.x = -sinF * amp + baseM;

        // La pantorrilla flexiona solo en la fase de elevación (balanceo hacia adelante)
        const flexMax = THREE.MathUtils.degToRad(52) * (1 - 0.35 * k) * blend;
        this._pantorrillaIzq.rotation.x = Math.max(0, -cosF) * flexMax + baseR;
        this._pantorrillaDer.rotation.x = Math.max(0,  cosF) * flexMax + baseR;

        // La bota se mantiene plana al apoyar
        this._botaIzq.rotation.x = -(this._musloIzq.rotation.x + this._pantorrillaIzq.rotation.x) * 0.9;
        this._botaDer.rotation.x = -(this._musloDer.rotation.x + this._pantorrillaDer.rotation.x) * 0.9;

        // ── Brazos en contrafase ──────────────────────────────────────────
        const ampBrazo = THREE.MathUtils.lerp(0.436, 0.21, k) * blend;
        this._brazoIzq.rotation.x = -sinF * ampBrazo;
        this._brazoDer.rotation.x =  sinF * ampBrazo * (niv >= 2 ? 0.3 : 1);
        this._brazoIzq.rotation.z = -0.07 - miedo * 0.05;
        this._brazoDer.rotation.z =  0.07 + miedo * 0.05;
        this._codoIzq.rotation.x = THREE.MathUtils.lerp(-0.18, -0.45, blend) - miedo * 0.2;
        this._codoDer.rotation.x = THREE.MathUtils.lerp(-0.50, -0.75, blend) - miedo * 0.1;

        // ── Caderas, torso e inclinación por carga ────────────────────────
        const rebote = REBOTE_CADERAS[niv];
        this._caderas.position.y = H_CADERAS - 0.02 * k + Math.abs(cosF) * rebote * blend;

        this._torso.rotation.z = sinF * 0.052 * blend;          // balanceo lateral ~3°
        this._torso.rotation.y = sinF * 0.09 * blend;           // contrarrotación de hombros
        const inclinObj = INCLINACION_CARGA[niv];
        this._torso.rotation.x += (inclinObj - this._torso.rotation.x) * Math.min(1, dt * 4);

        // ── Cabeza: estabiliza la mirada, sigue a El Tío y mira a su alrededor en idle ──
        const idleLook = Math.sin(this._tAnim * 0.5) * 0.35 * (1 - miedo) * (1 - blend);
        this._grupoCabeza.rotation.y = -this._torso.rotation.y * 0.8 + this._yawCabeza + idleLook;
        this._grupoCabeza.rotation.x = -this._torso.rotation.x * 0.6;

        // ── Respiración (más agitada con miedo) y parpadeo ────────────────
        this._torso.position.y = 0.10 + Math.sin(this._tAnim * (2.2 + miedo * 2.6)) * (0.010 + 0.006 * miedo) * (1 - blend);
        const blink = (this._tAnim % 3.7) < 0.12 ? 0.15 : 1.0;
        const esc = 1 + 0.3 * miedo;     // ojos muy abiertos ante El Tío
        for (let i = 0; i < this._ojos.length; i++) {
            this._ojos[i].scale.set(esc, esc * (blend > 0.5 ? 1 : blink), esc);
        }

        // ── Saco de botín: crece y se balancea con la carga ───────────────
        this._sacoEsc += (ESCALA_SACO[niv] - this._sacoEsc) * Math.min(1, dt * 5);
        this._saco.scale.setScalar(this._sacoEsc);
        this._saco.rotation.x = 0.04 + 0.10 * k;
        this._saco.rotation.z = -this._torso.rotation.z * 1.6 + sinF * 0.03 * blend * (0.5 + k);

        // ── Resorte de la linterna (con retardo y temblor por miedo) ──────
        const dtR = Math.min(dt, 0.05);
        if (pasoNuevo) this._linternaVel.y += 1.0 + 0.6 * niv;
        this._linternaVel.x += (Math.random() - 0.5) * 30 * miedo * dtR;
        this._linternaVel.y += (Math.random() - 0.5) * 30 * miedo * dtR;
        const K = 60, C = 5;
        this._linternaVel.x += (-K * this._linternaOfs.x - C * this._linternaVel.x) * dtR;
        this._linternaVel.y += (-K * this._linternaOfs.y - C * this._linternaVel.y) * dtR;
        this._linternaOfs.x += this._linternaVel.x * dtR;
        this._linternaOfs.y += this._linternaVel.y * dtR;
        this._grupoFaro.rotation.x = this._linternaOfs.y * 0.35;
        this._grupoFaro.rotation.z = this._linternaOfs.x * 0.35;

        if (this._linterna.visible && this._linterna.intensity !== this._intensidadLinterna) {
            this._linterna.intensity += (this._intensidadLinterna - this._linterna.intensity) * Math.min(dt * 8, 1);
        }
    }
}
