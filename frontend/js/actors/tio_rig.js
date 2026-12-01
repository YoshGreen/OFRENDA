/**
 * tio_rig.js — El Tío de la Mina / El Supay: demonio gigante ~3,6 m (Three.js r160)
 *
 * Rediseño monstruoso y anatómico. Mantiene la API pública que usan main.js, cameras.js
 * y animacion.js: constructor(escena), actualizarDesdeFrame(tio, tickMs), tick(dt),
 * get puntoVista / intensidadTerror / posicionMundo, dispose(), propiedades _grupo y _luzAura.
 *
 * Añadidos opcionales (no rompen nada si no se usan):
 *   - onPisada(intensidad, x, z): callback en cada pisada (sacudida de cámara, polvo, sonido grave).
 *   - rugir(), iniciarCaptura(), setCalma(bool): disparan rugido, captura y ofrenda/calma.
 *   - actualizarDesdeFrame también reconoce campos opcionales del servidor:
 *       tio.embistiendo | tio.charge_cd (sube al embestir), tio.calmado | tio.ofrenda_activa,
 *       tio.captura | tio.atrapando. La embestida también se infiere si avanza >1 celda por tick.
 *
 * Arte 100 % procedural y SIN assets externos:
 *   - Piel de carbón/roca volcánica agrietada: CanvasTexture albedo + bumpMap + emissiveMap
 *     (venas de brasa que laten más fuerte en ALERTADO y PERSIGUIENDO).
 *   - Torso encorvado, costillas visibles, clavículas, espina con púas óseas, hombreras de roca.
 *   - Cráneo alargado con pómulos hundidos, arcos superciliares, ojos de brasa con pupila vertical,
 *     doble hilera de colmillos desiguales, puro encendido con brasa y humo sin allocations.
 *   - Cuernos retorcidos (TubeGeometry de radio decreciente con anillos transversales).
 *   - Poncho ritual desgarrado en jirones animados, brazos largos con garras, piernas digitígradas
 *     con pezuñas hendidas, cola articulada con aguijón.
 *
 * Presupuesto: ≤ 30.000 triángulos (una sola instancia). Sin new THREE.* dentro de tick().
 *
 * Jerarquía (frente del modelo = +Z; _modelo rotado π para mirar a -Z):
 *   _grupo → _modelo → _caderas
 *     ├─ piernas: muslo → rodilla → corvejón → pezuña (×2)
 *     ├─ _cola[0..5] (encadenada, con aguijón)
 *     └─ _columna → _torso ─ hombro → codo → mano (×2), _cabeza → _mandibula, jirones del poncho
 */

import * as THREE from 'three';
import { celdaAPos } from '/js/world/mina_3d.js';

const TAU = Math.PI * 2;

// ── Proporciones (Supay alto, delgado y fibroso ~2.7 m en túneles) ──────────
const H_CADERAS = 1.66;
const L_FEMUR = 0.72, L_TIBIA = 0.72, L_META = 0.16;
const A_FEMUR = -0.12, A_TIBIA = 0.24, A_META = -0.12;   // pierna larga levemente flexionada
const N_JIRONES = 7;   // serpentinas de ch'alla colgando del cuello
const N_COLA = 5;

// ── Duraciones de estados visuales (s) ────────────────────────────────────
const DUR_RUGIDO    = 1.8;
const DUR_EMBESTIDA = 1.0;
const DUR_CAPTURA   = 3.8;
// Fases del jump scare de captura (fracción 0..1 de DUR_CAPTURA)
const FASES_CAP = [[0.0, 'alcance'], [0.18, 'agarre'], [0.30, 'alzar'], [0.60, 'mordida'], [0.74, 'masticar']];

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

const _lerp = (a, b, t) => a + (b - a) * t;
const _clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Progreso 0..1 de u dentro del tramo [a,b]. */
const _seg = (u, a, b) => _clamp01((u - a) / (b - a));

/** Pseudo-ruido 3D barato y determinista (suma de senos), rango ≈ [-1, 1]. */
function _ruido(x, y, z) {
    return (Math.sin(x * 1.7 + y * 2.3) * Math.cos(z * 1.9 + x * 0.7)
        + 0.5 * Math.sin(y * 3.1 + z * 1.3 + 1.7)
        + 0.25 * Math.sin(x * 5.3 + z * 4.1 + y * 2.0)) / 1.75;
}

/** Desplaza los vértices a lo largo de su normal con ruido (musculatura, roca, hueso). */
function _organico(geo, amp, freq, sem = 0) {
    const p = geo.attributes.position, n = geo.attributes.normal;
    for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const d = amp * _ruido(x * freq + sem, y * freq, z * freq - sem);
        p.setXYZ(i, x + n.getX(i) * d, y + n.getY(i) * d, z + n.getZ(i) * d);
    }
    geo.computeVertexNormals();
    return geo;
}

/** Miembro cónico con bulto muscular (Lathe de y=-largo a y=0, extremo superior = articulación). */
function _limbo(rTop, rBot, largo, bulto = 0, nSeg = 10, radial = 14) {
    const pts = [];
    for (let k = 0; k <= nSeg; k++) {
        const s = k / nSeg;
        pts.push(new THREE.Vector2(_lerp(rBot, rTop, s) + bulto * Math.sin(Math.PI * s), -largo + s * largo));
    }
    return new THREE.LatheGeometry(pts, radial);
}

/** Cráneo demoníaco: alargado, pómulos hundidos, arcos superciliares agresivos, cuencas hondas. */
function _deformarCraneo(geo) {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const px = Math.abs(x);
        let sx = x * 0.25, sy = y * 0.33, sz = z * 0.31;
        if (z < 0) sz *= 1.20;                                  // nuca alargada hacia atrás
        if (y > 0.3) sy *= 1.05 + 0.10 * (y - 0.3);             // cúpula alta
        if (z > 0 && y > 0.2) sz *= 1 - 0.18 * (y - 0.2);       // frente inclinada
        if (y < -0.35) sx *= 1 - 0.25 * ((-y - 0.35) / 0.65);   // quijada estrecha
        // Pómulos hundidos
        const d = Math.exp(-(((px - 0.65) * (px - 0.65)) / 0.06 + ((y + 0.10) * (y + 0.10)) / 0.05));
        if (z > 0.15) { sx *= 1 - 0.22 * d; sz *= 1 - 0.10 * d; }
        if (z > 0) {
            // Arcos superciliares
            sz += 0.05 * Math.exp(-(((y - 0.22) * (y - 0.22)) / 0.01)) * z * (px > 0.15 ? 1 : 0.5);
            // Cuencas oculares
            sz -= 0.05 * Math.exp(-(((px - 0.42) * (px - 0.42)) / 0.02 + ((y - 0.10) * (y - 0.10)) / 0.015)) * z;
        }
        p.setXYZ(i, sx, sy, sz);
    }
    geo.computeVertexNormals();
    return geo;
}

/** Cuerno curvo grueso con anillos transversales (estilo Supay de referencia). */
function _geoCuerno(lado) {
    const pts = [
        new THREE.Vector3(lado * 0.13, 0.22,  0.04),
        new THREE.Vector3(lado * 0.28, 0.42,  0.02),
        new THREE.Vector3(lado * 0.48, 0.48, -0.06),
        new THREE.Vector3(lado * 0.58, 0.32, -0.18),
        new THREE.Vector3(lado * 0.52, 0.14, -0.10),
        new THREE.Vector3(lado * 0.62, 0.20,  0.08),
        new THREE.Vector3(lado * 0.74, 0.34,  0.18),
    ];
    const curva = new THREE.CatmullRomCurve3(pts);
    const TS = 56, RS = 10;
    const geo = new THREE.TubeGeometry(curva, TS, 1, RS, false);
    const p = geo.attributes.position;
    for (let i = 0; i <= TS; i++) {
        const t = i / TS;
        const c = curva.getPointAt(t);
        const radio = (0.115 * Math.pow(1 - t * 0.85, 1.05) + 0.010) * (1 + 0.12 * Math.sin(i * 1.6));
        for (let j = 0; j <= RS; j++) {
            const idx = i * (RS + 1) + j;
            p.setXYZ(idx,
                c.x + (p.getX(idx) - c.x) * radio,
                c.y + (p.getY(idx) - c.y) * radio,
                c.z + (p.getZ(idx) - c.z) * radio);
        }
    }
    geo.computeVertexNormals();
    return geo;
}

/** Jirón de poncho: trapecio irregular que se estrecha hacia abajo (origen arriba). */
function _geoJiron(rnd, w, largo, punta) {
    const g = new THREE.PlaneGeometry(w, largo, 2, 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
        let x = p.getX(i);
        let y = p.getY(i);
        const fila = y < -largo * 0.25 ? 2 : y > largo * 0.25 ? 0 : 1;
        if (fila === 2) { x *= punta ? 0.15 : 0.55 + rnd() * 0.3; y -= rnd() * 0.10; }
        if (fila === 1) x *= 0.9 + rnd() * 0.2;
        p.setXYZ(i, x, y - largo / 2, p.getZ(i));
    }
    g.computeVertexNormals();
    return g;
}

// ── Texturas ──────────────────────────────────────────────────────────────

/** Red de grietas por caminatas aleatorias con ramificación. */
function _grietas(rnd, tam) {
    const lineas = [];
    const cola = [];
    for (let i = 0; i < 22; i++) {
        cola.push({ x: rnd() * tam, y: rnd() * tam, ang: rnd() * TAU, vida: 26 + Math.floor(rnd() * 34), brillo: rnd() < 0.6 });
    }
    let total = 0;
    while (cola.length && total < 1300) {
        const w = cola.pop();
        const pts = [[w.x, w.y]];
        let x = w.x, y = w.y, ang = w.ang;
        for (let s = 0; s < w.vida; s++) {
            ang += (rnd() - 0.5) * 0.9;
            x += Math.cos(ang) * 7;
            y += Math.sin(ang) * 7;
            pts.push([x, y]);
            total++;
            if (rnd() < 0.06 && cola.length < 60) {
                cola.push({ x, y, ang: ang + (rnd() < 0.5 ? 1 : -1) * (0.6 + rnd() * 0.7), vida: 10 + Math.floor(rnd() * 18), brillo: w.brillo });
            }
        }
        lineas.push({ pts, brillo: w.brillo });
    }
    return lineas;
}

function _trazar(ctx, lineas, estilo, soloBrillo) {
    ctx.strokeStyle = estilo.color;
    ctx.lineWidth = estilo.ancho;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const l of lineas) {
        if (soloBrillo === true && !l.brillo) continue;
        if (soloBrillo === false && l.brillo) continue;
        ctx.beginPath();
        ctx.moveTo(l.pts[0][0], l.pts[0][1]);
        for (let i = 1; i < l.pts.length; i++) ctx.lineTo(l.pts[i][0], l.pts[i][1]);
        ctx.stroke();
    }
}

function _manchas(ctx, rnd, tam, n, rMin, rMax, colorFn) {
    for (let i = 0; i < n; i++) {
        const cx = rnd() * tam, cy = rnd() * tam, rr = rMin + rnd() * (rMax - rMin);
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr);
        g.addColorStop(0, colorFn(rnd));
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - rr, cy - rr, rr * 2, rr * 2);
    }
}

/** Piel rojo vino / carmesí fibrosa y venosa del Supay: albedo + bump + emisiva sutil. */
function _texCarbon(semilla, tam = 512) {
    const rnd = _rng(semilla);
    const cA = _lienzo(tam), cB = _lienzo(tam), cE = _lienzo(tam);
    const a = cA.getContext('2d'), b = cB.getContext('2d'), e = cE.getContext('2d');
    const lineas = _grietas(rnd, tam);

    // Albedo rojo vino oscuro con fibras musculares
    a.fillStyle = '#4e1416';
    a.fillRect(0, 0, tam, tam);
    _manchas(a, rnd, tam, 220, 10, 48, (r) => {
        const v = r();
        return v < 0.45 ? 'rgba(32,6,8,0.42)' : v < 0.85 ? 'rgba(98,26,28,0.34)' : 'rgba(130,38,38,0.22)';
    });
    // Fibras musculares longitudinales
    for (let i = 0; i < 160; i++) {
        a.strokeStyle = rnd() < 0.5 ? 'rgba(26,5,6,0.35)' : 'rgba(120,34,34,0.22)';
        a.lineWidth = 1 + rnd() * 2.2;
        const x = rnd() * tam;
        a.beginPath();
        a.moveTo(x, 0);
        a.bezierCurveTo(x + (rnd() - 0.5) * 30, tam * 0.33, x + (rnd() - 0.5) * 30, tam * 0.66, x + (rnd() - 0.5) * 18, tam);
        a.stroke();
    }
    _trazar(a, lineas, { color: 'rgba(22,4,6,0.45)', ancho: 1.4 });

    // Bump de relieve muscular y venas
    b.fillStyle = 'rgb(128,128,128)';
    b.fillRect(0, 0, tam, tam);
    _manchas(b, rnd, tam, 180, 8, 32, (r) => (r() < 0.5 ? 'rgba(255,255,255,0.20)' : 'rgba(0,0,0,0.24)'));
    _trazar(b, lineas, { color: 'rgba(255,255,255,0.25)', ancho: 3.5 });
    _trazar(b, lineas, { color: 'rgba(0,0,0,0.55)', ancho: 1.8 });

    // Emisiva sutil en venas profundas
    e.fillStyle = '#080101';
    e.fillRect(0, 0, tam, tam);
    _trazar(e, lineas, { color: 'rgba(110,16,8,0.32)', ancho: 2.2 }, true);

    const mapa = new THREE.CanvasTexture(cA);
    const bump = new THREE.CanvasTexture(cB);
    const emi  = new THREE.CanvasTexture(cE);
    for (const t of [mapa, bump, emi]) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(1.5, 1.5);
    }
    mapa.colorSpace = THREE.SRGBColorSpace;
    emi.colorSpace = THREE.SRGBColorSpace;
    return { mapa, bump, emi };
}

/** Textura radial de ojo demoníaco: fondo negro, iris amarillo brillante y pupila negra redonda. */
function _texOjoSupay(tam = 128) {
    const c = _lienzo(tam);
    const ctx = c.getContext('2d');
    const mid = tam / 2;
    ctx.fillStyle = '#030202';
    ctx.fillRect(0, 0, tam, tam);

    const grad = ctx.createRadialGradient(mid, mid, tam * 0.08, mid, mid, tam * 0.48);
    grad.addColorStop(0.00, '#020202');               // pupila negra redonda
    grad.addColorStop(0.18, '#050402');
    grad.addColorStop(0.28, '#e8c418');               // borde interior amarillo
    grad.addColorStop(0.55, '#ffe82a');               // iris amarillo intenso
    grad.addColorStop(0.78, '#c8920a');               // halo ámbar exterior
    grad.addColorStop(0.94, 'rgba(20, 10, 0, 0.2)');
    grad.addColorStop(1.00, '#030202');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(mid, mid, tam * 0.48, 0, TAU);
    ctx.fill();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/** Hueso agrietado y manchado. */
function _texHueso(semilla, tam = 256) {
    const rnd = _rng(semilla);
    const cA = _lienzo(tam), cB = _lienzo(tam);
    const a = cA.getContext('2d'), b = cB.getContext('2d');
    a.fillStyle = '#cfc2a2';
    a.fillRect(0, 0, tam, tam);
    _manchas(a, rnd, tam, 90, 8, 34, (r) => (r() < 0.6 ? 'rgba(96,68,40,0.30)' : 'rgba(255,245,220,0.18)'));
    b.fillStyle = 'rgb(128,128,128)';
    b.fillRect(0, 0, tam, tam);
    _manchas(b, rnd, tam, 90, 6, 26, (r) => (r() < 0.5 ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)'));
    const lineas = _grietas(rnd, tam).slice(0, 16);
    _trazar(a, lineas, { color: 'rgba(40,24,12,0.8)', ancho: 1.4 });
    _trazar(b, lineas, { color: 'rgba(0,0,0,0.9)', ancho: 2.2 });
    const mapa = new THREE.CanvasTexture(cA);
    const bump = new THREE.CanvasTexture(cB);
    for (const t of [mapa, bump]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    mapa.colorSpace = THREE.SRGBColorSpace;
    return { mapa, bump };
}

/** Cuerno: u a lo largo; anillos transversales y gradiente de base oscura/rojiza a punta clara. */
function _texCuerno(semilla) {
    const rnd = _rng(semilla);
    const w = 512, h = 64;
    const cA = _lienzo(w, h), cB = _lienzo(w, h);
    const a = cA.getContext('2d'), b = cB.getContext('2d');
    const g = a.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, '#2a1410');
    g.addColorStop(0.25, '#3a2a20');
    g.addColorStop(1, '#d8cdb0');
    a.fillStyle = g;
    a.fillRect(0, 0, w, h);
    b.fillStyle = 'rgb(128,128,128)';
    b.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 9) {
        a.fillStyle = 'rgba(0,0,0,0.30)';
        a.fillRect(x, 0, 2, h);
        b.fillStyle = 'rgba(255,255,255,0.55)';
        b.fillRect(x, 0, 3, h);
        b.fillStyle = 'rgba(0,0,0,0.55)';
        b.fillRect(x + 4, 0, 2, h);
    }
    for (let i = 0; i < 90; i++) {
        const y = rnd() * h;
        a.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.18)' : 'rgba(255,240,210,0.12)';
        a.fillRect(rnd() * w, y, 20 + rnd() * 70, 1 + rnd() * 1.5);
    }
    const mapa = new THREE.CanvasTexture(cA);
    const bump = new THREE.CanvasTexture(cB);
    for (const t of [mapa, bump]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    mapa.colorSpace = THREE.SRGBColorSpace;
    return { mapa, bump };
}

/** Poncho ritual andino: lana oscura con franjas gastadas y agujeros (alphaTest). */
function _texPoncho(semilla, tam = 256) {
    const rnd = _rng(semilla);
    const cA = _lienzo(tam), cB = _lienzo(tam);
    const a = cA.getContext('2d'), b = cB.getContext('2d');
    a.fillStyle = '#17120e';
    a.fillRect(0, 0, tam, tam);
    const colores = ['#3a1410', '#2a2118', '#4a2a14', '#20160f'];
    for (let x = 0; x < tam; x += 18 + Math.floor(rnd() * 10)) {
        a.fillStyle = colores[Math.floor(rnd() * colores.length)];
        a.fillRect(x, 0, 6 + Math.floor(rnd() * 8), tam);
    }
    for (let i = 0; i < (tam * tam) >> 4; i++) {
        a.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.18)' : 'rgba(120,100,80,0.08)';
        a.fillRect(rnd() * tam, rnd() * tam, 1 + rnd() * 2, 1);
    }
    _manchas(a, rnd, tam, 40, 10, 34, () => 'rgba(60,44,30,0.35)');
    b.fillStyle = 'rgb(128,128,128)';
    b.fillRect(0, 0, tam, tam);
    for (let y = 0; y < tam; y += 3) {
        b.fillStyle = 'rgba(255,255,255,0.18)';
        b.fillRect(0, y, tam, 1);
    }
    // Desgarros: se borran zonas del canal alfa
    a.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 14; i++) {
        const cx = rnd() * tam, cy = rnd() * tam, rr = 6 + rnd() * 20;
        a.fillStyle = 'rgba(0,0,0,1)';
        a.beginPath();
        a.ellipse(cx, cy, rr, rr * (0.4 + rnd() * 0.8), rnd() * Math.PI, 0, TAU);
        a.fill();
    }
    a.globalCompositeOperation = 'source-over';
    const mapa = new THREE.CanvasTexture(cA);
    const bump = new THREE.CanvasTexture(cB);
    for (const t of [mapa, bump]) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    mapa.colorSpace = THREE.SRGBColorSpace;
    return { mapa, bump };
}

/** Sprite suave para partículas de humo y brasas. */
function _texSprite() {
    const c = _lienzo(64);
    const g = c.getContext('2d');
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.4, 'rgba(255,255,255,0.45)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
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

    /** org = [amplitud, frecuencia, semilla] para relieve orgánico (tras transformar). */
    add(geo, mat, p, r, s, org) {
        _transformar(geo, p, r, s);
        if (org) _organico(geo, org[0], org[1], org[2] || 0);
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

// ── Partículas sin allocations (humo, brasas, polvo) ──────────────────────
class Particulas {
    constructor(escena, n, tam, sprite) {
        this.n = n;
        this.pos = new Float32Array(n * 3);
        this.col = new Float32Array(n * 3);
        this.base = new Float32Array(n * 3);
        this.vel = new Float32Array(n * 3);
        this.vida = new Float32Array(n);
        this.vidaMax = new Float32Array(n);
        this.sig = 0;
        for (let i = 0; i < n; i++) this.pos[i * 3 + 1] = -1000;

        this.geo = new THREE.BufferGeometry();
        this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
        this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
        this.mat = new THREE.PointsMaterial({
            size: tam, map: sprite, vertexColors: true, transparent: true,
            depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
        });
        this.puntos = new THREE.Points(this.geo, this.mat);
        this.puntos.frustumCulled = false;
        escena.add(this.puntos);
    }

    emitir(x, y, z, vx, vy, vz, vida, r, g, b) {
        const i = this.sig;
        this.sig = (i + 1) % this.n;
        const k = i * 3;
        this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
        this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
        this.base[k] = r; this.base[k + 1] = g; this.base[k + 2] = b;
        this.vida[i] = vida;
        this.vidaMax[i] = vida;
    }

    tick(dt, gravedad, arrastre) {
        const damp = Math.max(0, 1 - arrastre * dt);
        for (let i = 0; i < this.n; i++) {
            const k = i * 3;
            if (this.vida[i] <= 0) continue;
            this.vida[i] -= dt;
            if (this.vida[i] <= 0) {
                this.col[k] = this.col[k + 1] = this.col[k + 2] = 0;
                this.pos[k + 1] = -1000;
                continue;
            }
            this.vel[k + 1] += gravedad * dt;
            this.vel[k] *= damp; this.vel[k + 1] *= damp; this.vel[k + 2] *= damp;
            this.pos[k] += this.vel[k] * dt;
            this.pos[k + 1] += this.vel[k + 1] * dt;
            this.pos[k + 2] += this.vel[k + 2] * dt;
            const f = this.vida[i] / this.vidaMax[i];
            const fade = f * f;
            this.col[k] = this.base[k] * fade;
            this.col[k + 1] = this.base[k + 1] * fade;
            this.col[k + 2] = this.base[k + 2] * fade;
        }
        this.geo.attributes.position.needsUpdate = true;
        this.geo.attributes.color.needsUpdate = true;
    }

    dispose(escena) {
        escena.remove(this.puntos);
        this.geo.dispose();
        this.mat.dispose();
    }
}

// ══════════════════════════════════════════════════════════════════════════
// TIO RIG
// ══════════════════════════════════════════════════════════════════════════

export class TioRig {
    /**
     * @param {THREE.Scene} escena
     * @param {{ ligero?: boolean, sombras?: boolean }} [opts]
     */
    constructor(escena, opts = {}) {
        this._escena = escena;
        this._ligero = !!opts.ligero;
        this._sombras = opts.sombras !== undefined ? !!opts.sombras : !this._ligero;

        // ── Registro para dispose() ───────────────────────────────────────
        this._geoms = [];
        this._mats  = [];
        this._luces = [];
        this._texs  = [];

        // ── Interpolación de posición y orientación ───────────────────────
        this._prevPos      = new THREE.Vector3();
        this._targetPos    = new THREE.Vector3();
        this._tInterp      = 0;
        this._durInterp    = 0;
        this._interpolando = false;
        this._posWork      = new THREE.Vector3();
        this._targetYaw    = 0;
        this._distFrame    = 0;
        this._vTmp         = new THREE.Vector3();
        this._vA           = new THREE.Vector3();
        this._vB           = new THREE.Vector3();

        // ── Captura / jump scare ──────────────────────────────────────────
        this._mineroCap  = null;
        this._capIni     = { x: 0, z: 0 };   // posición del minero al ser atrapado
        this._camIni     = { x: 0, y: 1.6, z: 0 };
        this._faseCap    = 0;
        this._capOculto  = false;
        /** Callback opcional (nombre): 'alcance' | 'agarre' | 'alzar' | 'mordida' | 'masticar' | 'fin'. */
        this.onCapturaFase = null;

        // ── Estado de animación y terror ──────────────────────────────────
        this._modo     = 0;   // 0=PATRULLANDO, 1=ALERTADO, 2=PERSIGUIENDO
        this._tAnim    = 0;
        this._fase     = 0;
        this._faseAcum = 0;
        this._idxPaso  = 0;
        this._blendMov = 0;
        this._terror   = 0;
        this._destello = 0;
        this._tRugido  = 0;
        this._tEmbestida = 0;
        this._tCaptura = 0;
        this._calmaObj = 0;
        this._calma    = 0;
        this._embS     = 0;
        this._chargeCdPrev = undefined;
        this._capturaPrev  = false;

        // Pose suavizada
        this._pTorso = 0.20;
        this._pCabX  = 0.30;
        this._pCabY  = 0;
        this._pMand  = 0.14;

        // Emisión de partículas
        this._acumHumo = 0;
        this._acumBrasa = 0;

        /** Callback opcional: (intensidad 0..1, x, z) en cada pisada. */
        this.onPisada = null;

        // ── Texturas (tamaño reducido en modo ligero / móvil) ─────────────
        const tamCarbon = this._ligero ? 256 : 512;
        const tamMed    = this._ligero ? 128 : 256;
        const piel   = _texCarbon(1337, tamCarbon);
        const hueso  = _texHueso(77, tamMed);
        const cuerno = _texCuerno(21);
        const poncho = _texPoncho(404, tamMed);
        const texOjo = _texOjoSupay(128);
        this._sprite = _texSprite();
        this._texs.push(piel.mapa, piel.bump, piel.emi, hueso.mapa, hueso.bump,
            cuerno.mapa, cuerno.bump, poncho.mapa, poncho.bump, texOjo, this._sprite);

        // ── Materiales ────────────────────────────────────────────────────
        const M = (params) => {
            const m = new THREE.MeshStandardMaterial(params);
            this._mats.push(m);
            return m;
        };
        this._mPiel    = M({ color: 0xffffff, map: piel.mapa, bumpMap: this._ligero ? null : piel.bump, bumpScale: 2.8,
                             emissive: 0x1a0303, emissiveMap: piel.emi, emissiveIntensity: 0.16, roughness: 0.72, metalness: 0.04 });
        this._mPielOsc = M({ color: 0x2d090a, map: piel.mapa, roughness: 0.78, metalness: 0.04 });
        this._mCabello = M({ color: 0x100d0f, roughness: 0.90, side: THREE.DoubleSide });
        this._mHueso   = M({ color: 0x6b1d1e, map: piel.mapa, roughness: 0.68 }); // costillas marcadas bajo piel
        this._mCuerno  = M({ color: 0x452d26, map: cuerno.mapa, bumpMap: this._ligero ? null : cuerno.bump, bumpScale: 2.5, roughness: 0.68 });
        this._mRoca    = M({ color: 0x3a0e10, roughness: 0.75 });
        this._mCapa    = M({ color: 0xffffff, map: poncho.mapa, bumpMap: this._ligero ? null : poncho.bump, bumpScale: 0.6, alphaTest: 0.5,
                             side: THREE.DoubleSide, roughness: 0.97 });
        this._mGarra   = M({ color: 0x160a0a, roughness: 0.35, metalness: 0.10 });
        this._mOjo     = M({ color: 0xffffff, map: texOjo, emissive: 0xffffff, emissiveMap: texOjo, emissiveIntensity: 2.6, roughness: 0.20 });
        this._mPupila  = M({ color: 0x040202, roughness: 0.12, metalness: 0.10 }); // esclerótica negra húmeda
        this._mCuenca  = M({ color: 0x120303, roughness: 0.92 });
        this._mBoca    = M({ color: 0x140303, roughness: 0.85 });
        this._mDiente  = M({ color: 0xd8cfb8, roughness: 0.38 });
        this._mBrasa   = M({ color: 0xff6a00, emissive: 0xff5500, emissiveIntensity: 2.2 });
        this._mCeniza  = M({ color: 0x3a3a3a, roughness: 0.9 });
        this._mPuro    = M({ color: 0x73522f, roughness: 0.85 });
        this._mHoja    = M({ color: 0x2a3a1a, roughness: 0.8, side: THREE.DoubleSide });
        this._mSerp    = [0xb0302c, 0xc9af38, 0x3d7da1, 0x3c7844].map(c =>
            M({ color: c, roughness: 0.80, side: THREE.DoubleSide })
        );

        // ── Construir jerarquía ───────────────────────────────────────────
        this._grupo = new THREE.Group();
        this._grupo.name = 'el_tio';
        this._modelo = new THREE.Group();
        this._modelo.rotation.y = Math.PI; // alinea +Z del modelo con -Z (cámara FP)
        // Escala ~0.68 para que el Supay esbelto (~2.65 m con cuernos) entre holgado en túneles
        this._modelo.scale.setScalar(0.68);
        this._grupo.add(this._modelo);

        this._buildRig();
        if (!this._sombras) {
            this._modelo.traverse(o => { if (o.isMesh) o.castShadow = false; });
        }
        this._buildLuces();
        this._buildParticulas();

        escena.add(this._grupo);
        // Mantener _grupo siempre visible=true (con luces en intensity=0 al inicio) para no recompilar shaders
        this._grupo.visible = true;
        this._modelo.visible = true;
        this._enFP = false;
        if (this._luzAura)  this._luzAura.intensity = 0;
        if (this._luzBrasa) this._luzBrasa.intensity = 0;
    }

    // ══════════════════════════════════════════════════════════════════════
    // CONSTRUCCIÓN
    // ══════════════════════════════════════════════════════════════════════

    _G(geo) {
        this._geoms.push(geo);
        return geo;
    }

    _buildRig() {
        this._caderas = new THREE.Group();
        this._caderas.position.y = H_CADERAS;
        this._modelo.add(this._caderas);

        // Pelvis estrecha y fibrosa
        const fP = new Fusor(this, this._caderas);
        fP.add(new THREE.SphereGeometry(1, 18, 12), this._mPiel, [0, 0, 0], null, [0.27, 0.19, 0.20], [0.015, 3.5, 1]);
        fP.construir();

        this._buildPiernas();
        this._buildColumnaYTorso();
        this._buildCola();
    }

    _buildPiernas() {
        this._piernas = {};
        for (const [key, lado] of [['I', -1], ['D', 1]]) {
            // Muslo largo y delgado fibroso
            const muslo = new THREE.Group();
            muslo.position.set(lado * 0.21, -0.05, 0);
            this._caderas.add(muslo);
            const fM = new Fusor(this, muslo);
            fM.add(new THREE.SphereGeometry(0.13, 12, 9), this._mPiel, [0, 0, 0], null, null, [0.012, 4, lado]);
            fM.add(_limbo(0.13, 0.082, L_FEMUR, 0.025, 10, 14), this._mPiel, [0, 0, 0], null, null, [0.014, 5, lado]);
            fM.construir();

            // Rodilla huesuda / tibia larga y delgada
            const rodilla = new THREE.Group();
            rodilla.position.y = -L_FEMUR;
            muslo.add(rodilla);
            const fR = new Fusor(this, rodilla);
            fR.add(new THREE.SphereGeometry(0.088, 12, 9), this._mPiel, [0, 0, 0.01]);
            fR.add(_limbo(0.082, 0.052, L_TIBIA, 0.015, 10, 14), this._mPiel, [0, 0, 0], null, null, [0.010, 5, lado + 3]);
            fR.construir();

            // Tobillo delgado
            const corvejon = new THREE.Group();
            corvejon.position.y = -L_TIBIA;
            rodilla.add(corvejon);
            const fC = new Fusor(this, corvejon);
            fC.add(new THREE.SphereGeometry(0.058, 10, 8), this._mPiel);
            fC.add(_limbo(0.054, 0.048, L_META, 0.0, 6, 10), this._mPiel);
            fC.construir();

            // Pie ancho demoníaco con 4 dedos largos y garras
            const pezuna = new THREE.Group();
            pezuna.position.y = -L_META;
            corvejon.add(pezuna);
            const fZ = new Fusor(this, pezuna);
            fZ.add(new THREE.SphereGeometry(1, 10, 8), this._mPiel, [0, -0.02, 0.08], null, [0.095, 0.045, 0.14]);
            for (let d = 0; d < 4; d++) {
                const dx = (d - 1.5) * 0.046;
                fZ.add(new THREE.CapsuleGeometry(0.018, 0.14, 4, 6), this._mPiel, [dx, -0.03, 0.21], [Math.PI / 2 + 0.10, 0, 0]);
                fZ.add(new THREE.ConeGeometry(0.018, 0.10, 5), this._mGarra, [dx, -0.042, 0.32], [Math.PI / 2 + 0.22, 0, 0]);
            }
            fZ.construir();

            this._piernas[key] = { muslo, rodilla, corvejon, pezuna };
        }
    }

    _buildColumnaYTorso() {
        this._columna = new THREE.Group();
        this._columna.position.y = 0.08;
        this._caderas.add(this._columna);

        // Abdomen estrecho y demacrado
        const fA = new Fusor(this, this._columna);
        const perfilAbd = [[0.20, 0.0], [0.18, 0.16], [0.17, 0.30], [0.21, 0.44], [0.25, 0.52]]
            .map(([r, y]) => new THREE.Vector2(r, y));
        fA.add(new THREE.LatheGeometry(perfilAbd, 20), this._mPiel, null, null, [1, 1, 0.68], [0.015, 4, 2]);
        fA.construir();

        this._torso = new THREE.Group();
        this._torso.position.set(0, 0.40, 0.04);
        this._columna.add(this._torso);

        // ── Tórax delgado y huesudo (costillas marcadas bajo piel) ────────
        const PERFIL_TORAX = [[0.23, 0.0], [0.27, 0.20], [0.34, 0.48], [0.38, 0.72], [0.35, 0.90], [0.22, 1.02], [0.12, 1.08]];
        const rTorax = (y) => {
            const p = PERFIL_TORAX;
            if (y <= p[0][1]) return p[0][0];
            for (let i = 1; i < p.length; i++) {
                if (y <= p[i][1]) {
                    const t = (y - p[i - 1][1]) / (p[i][1] - p[i - 1][1]);
                    return _lerp(p[i - 1][0], p[i][0], t);
                }
            }
            return p[p.length - 1][0];
        };
        const SZ = 0.62;
        const fT = new Fusor(this, this._torso);
        fT.add(new THREE.LatheGeometry(PERFIL_TORAX.map(([r, y]) => new THREE.Vector2(r, y)), 28), this._mPiel,
            null, null, [1, 1, SZ], [0.016, 4.0, 5]);

        // Costillas delgadas marcadas bajo la piel (6 pares) + esternón
        for (let i = 0; i < 6; i++) {
            const yi = 0.18 + i * 0.072;
            for (const lado of [-1, 1]) {
                const pts = [];
                for (let s = 0; s <= 5; s++) {
                    const phi = 0.28 + (1.45 - 0.28) * (s / 5);
                    const y = yi - 0.055 * (1 - s / 5);
                    const r = rTorax(y) + 0.008;
                    pts.push(new THREE.Vector3(lado * r * Math.sin(phi), y, r * Math.cos(phi) * SZ));
                }
                fT.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.014, 5, false), this._mHueso);
            }
        }
        fT.add(new THREE.CapsuleGeometry(0.020, 0.34, 3, 6), this._mHueso, [0, 0.42, rTorax(0.42) * SZ + 0.012]);

        // Clavículas finas marcadas
        for (const lado of [-1, 1]) {
            const pts = [
                new THREE.Vector3(lado * 0.03, 0.94, 0.18),
                new THREE.Vector3(lado * 0.18, 0.96, 0.15),
                new THREE.Vector3(lado * 0.34, 0.92, 0.07),
                new THREE.Vector3(lado * 0.44, 0.88, 0.0),
            ];
            fT.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.020, 6, false), this._mHueso);
        }

        // Cuello delgado y tenso
        fT.add(new THREE.CylinderGeometry(0.095, 0.125, 0.32, 12), this._mPiel, [0, 1.02, 0.08], [0.22, 0, 0], null, [0.010, 5, 9]);
        fT.construir();

        this._buildBrazos();
        this._buildCabeza();
        this._buildCapa();
    }

    _buildBrazos() {
        this._brazos = {};
        for (const [key, lado] of [['I', -1], ['D', 1]]) {
            const hombro = new THREE.Group();
            hombro.position.set(lado * 0.44, 0.86, 0.0);
            this._torso.add(hombro);

            // Hombro huesudo + brazo superior largo con relieve fibroso
            const fH = new Fusor(this, hombro);
            fH.add(new THREE.SphereGeometry(0.11, 12, 9), this._mPiel, [0, 0, 0], null, [1.1, 0.95, 0.95], [0.015, 5, lado]);
            fH.add(_limbo(0.090, 0.062, 0.96, 0.026, 12, 14), this._mPiel, [0, 0, 0], null, null, [0.018, 4.5, lado + 7]);
            fH.construir();

            // Codo + antebrazo largo fibroso
            const codo = new THREE.Group();
            codo.position.y = -0.96;
            hombro.add(codo);
            const fC = new Fusor(this, codo);
            fC.add(new THREE.SphereGeometry(0.068, 10, 8), this._mPiel);
            fC.add(_limbo(0.068, 0.042, 1.04, 0.020, 12, 12), this._mPiel, [0, 0, 0], null, null, [0.014, 5, lado]);
            fC.construir();

            // Mano grande y huesuda con garras abiertas amenazantes
            const mano = new THREE.Group();
            mano.position.y = -1.04;
            mano.rotation.y = lado * -0.55; // palmas orientadas hacia adelante/adentro
            codo.add(mano);
            const fN = new Fusor(this, mano);
            fN.add(new THREE.SphereGeometry(1, 12, 9), this._mPiel, [0, -0.11, 0], null, [0.095, 0.14, 0.048], [0.012, 6, lado]);
            // Pulgar abierto hacia adentro
            fN.add(new THREE.CapsuleGeometry(0.018, 0.18, 4, 6), this._mPiel, [-lado * 0.095, -0.15, 0.045], [0.35, 0, lado * 0.72]);
            fN.add(new THREE.ConeGeometry(0.018, 0.14, 5), this._mGarra, [-lado * 0.16, -0.25, 0.095], [Math.PI - 0.5, 0, lado * 0.5]);
            // Cuatro dedos largos separados y curvados en garra
            for (let d = 0; d < 4; d++) {
                const x = (d - 1.5) * 0.048;
                const spreadZ = (d - 1.5) * -0.14;
                const l = d === 1 || d === 2 ? 1.05 : 0.88;
                fN.add(new THREE.CapsuleGeometry(0.017, 0.20 * l, 4, 6), this._mPiel, [x, -0.27, 0.03], [-0.42, 0, spreadZ]);
                fN.add(new THREE.ConeGeometry(0.017, 0.17 * l, 5), this._mGarra, [x * 1.15, -0.40 * l - 0.02, 0.11], [Math.PI - 0.85, 0, spreadZ]);
            }
            fN.construir();

            this._brazos[key] = { hombro, codo, mano };
        }
    }

    _buildCabeza() {
        this._cabeza = new THREE.Group();
        this._cabeza.position.set(0, 1.18, 0.14);
        this._torso.add(this._cabeza);

        const rnd = _rng(909);
        const H = new Fusor(this, this._cabeza);

        // Cráneo humanoide demacrado con pómulos y arcos marcados
        H.add(_deformarCraneo(new THREE.SphereGeometry(1, 32, 24)), this._mPiel, [0, 0.02, 0], null, [0.78, 0.94, 0.80]);
        // Puente nasal, punta y aletas nasales esculpidas
        H.add(new THREE.CapsuleGeometry(0.017, 0.068, 4, 8), this._mPiel, [0, 0.005, 0.235], [-0.30, 0, 0]);
        H.add(new THREE.SphereGeometry(0.022, 8, 6), this._mPiel, [0, -0.032, 0.260], null, [1.0, 0.85, 1.1]);
        for (const lado of [-1, 1]) {
            H.add(new THREE.SphereGeometry(0.016, 8, 6), this._mPiel, [lado * 0.018, -0.042, 0.245]);
            // Cuencas profundas oscuras y ceño fruncido en V
            H.add(new THREE.SphereGeometry(1, 12, 9), this._mCuenca, [lado * 0.072, 0.055, 0.192], null, [0.052, 0.044, 0.045]);
            H.add(new THREE.CapsuleGeometry(0.020, 0.095, 4, 8), this._mPiel,
                [lado * 0.074, 0.105, 0.215], [0, 0.22 * lado, Math.PI / 2 - lado * 0.34]);
            // Pómulos marcados
            H.add(new THREE.SphereGeometry(1, 10, 8), this._mPiel,
                [lado * 0.105, -0.015, 0.175], null, [0.052, 0.036, 0.055]);
            // Orejas puntiagudas asomando entre el pelo
            H.add(new THREE.ConeGeometry(0.038, 0.14, 5), this._mPiel,
                [lado * 0.19, 0.04, -0.02], [0.15, 0, lado * -1.15]);
        }

        // Cabello negro con raya al medio en V y mechones curvos orgánicos cayendo por los lados
        for (const lado of [-1, 1]) {
            const curvaFleco = new THREE.CatmullRomCurve3([
                new THREE.Vector3(lado * 0.01,  0.24,  0.14),
                new THREE.Vector3(lado * 0.10,  0.18,  0.16),
                new THREE.Vector3(lado * 0.16,  0.04,  0.13),
                new THREE.Vector3(lado * 0.18, -0.16,  0.08),
                new THREE.Vector3(lado * 0.16, -0.34,  0.02),
            ]);
            const fleco = new THREE.TubeGeometry(curvaFleco, 16, 0.032, 6, false);
            fleco.scale(0.85, 1.0, 1.35);
            H.add(fleco, this._mCabello);

            for (let m = 0; m < 4; m++) {
                const zOff = 0.07 - m * 0.065;
                const curvaMechon = new THREE.CatmullRomCurve3([
                    new THREE.Vector3(lado * (0.04 + m * 0.025), 0.26, zOff + 0.04),
                    new THREE.Vector3(lado * (0.16 - m * 0.01),  0.14, zOff),
                    new THREE.Vector3(lado * (0.20 - m * 0.01), -0.06, zOff - 0.02),
                    new THREE.Vector3(lado * (0.19 - m * 0.01), -0.28 - m * 0.04, zOff - 0.05),
                ]);
                const gMechon = new THREE.TubeGeometry(curvaMechon, 14, 0.036 - m * 0.003, 6, false);
                H.add(gMechon, this._mCabello);
            }
        }
        // Casquete de cabello superior y mechones traseros curvos
        H.add(new THREE.SphereGeometry(0.198, 16, 12, 0, TAU, 0, Math.PI * 0.52), this._mCabello,
            [0, 0.09, -0.03], [-0.32, 0, 0], [0.92, 1.02, 1.04]);
        for (let b = -2; b <= 2; b++) {
            const curvaAtras = new THREE.CatmullRomCurve3([
                new THREE.Vector3(b * 0.055,  0.20, -0.14),
                new THREE.Vector3(b * 0.068,  0.00, -0.21),
                new THREE.Vector3(b * 0.080, -0.24, -0.23),
                new THREE.Vector3(b * 0.085, -0.44, -0.20),
            ]);
            H.add(new THREE.TubeGeometry(curvaAtras, 12, 0.038, 6, false), this._mCabello);
        }

        // Labio superior / comisuras + dientes superiores y colmillos
        H.add(new THREE.TorusGeometry(0.085, 0.018, 6, 12, Math.PI), this._mPiel, [0, -0.115, 0.19], [0.3, 0, 0]);
        this._dientes(H, [
            [-0.075, -0.125, 0.12], [-0.082, -0.13, 0.19], [-0.045, -0.135, 0.24], [0, -0.138, 0.255],
            [0.045, -0.135, 0.24], [0.082, -0.13, 0.19], [0.075, -0.125, 0.12],
        ], 11, 1, 0.042, rnd);
        for (const lado of [-1, 1]) {
            H.add(new THREE.ConeGeometry(0.018, 0.088, 6), this._mDiente, [lado * 0.054, -0.165, 0.235], [Math.PI + lado * 0.06, 0, 0]);
        }
        H.add(new THREE.SphereGeometry(1, 10, 7), this._mBoca, [0, -0.155, 0.17], null, [0.08, 0.032, 0.11]);
        H.construir();

        // Cuernos grandes y curvos (anillados marrón-oscuro mate como la referencia)
        const fCu = new Fusor(this, this._cabeza);
        for (const lado of [-1, 1]) fCu.add(_geoCuerno(lado), this._mCuerno);
        fCu.construir();

        // ── Mandíbula articulada ───────────────────────────────────────────
        this._mandibula = new THREE.Group();
        this._mandibula.position.set(0, -0.13, 0.04);
        this._cabeza.add(this._mandibula);
        const fJ = new Fusor(this, this._mandibula);
        fJ.add(new THREE.SphereGeometry(1, 16, 10), this._mPiel, [0, -0.075, 0.13], null, [0.088, 0.052, 0.152], [0.008, 8, 6]);
        fJ.add(new THREE.SphereGeometry(0.040, 8, 6), this._mPiel, [0, -0.105, 0.225], null, [1.05, 1.0, 0.9]);
        fJ.add(new THREE.SphereGeometry(1, 8, 6), this._mBoca, [0, -0.035, 0.14], null, [0.065, 0.010, 0.11]);
        this._dientes(fJ, [
            [-0.068, -0.042, 0.09], [-0.072, -0.042, 0.17], [-0.04, -0.042, 0.22], [0, -0.042, 0.235],
            [0.04, -0.042, 0.22], [0.072, -0.042, 0.17], [0.068, -0.042, 0.09],
        ], 9, -1, 0.038, rnd);
        for (const lado of [-1, 1]) {
            fJ.add(new THREE.ConeGeometry(0.016, 0.076, 5), this._mDiente, [lado * 0.048, -0.012, 0.215]);
        }
        fJ.construir();

        // ── Ojos: esclerótica negra húmeda + iris amarillo brillante con pupila redonda ──
        this._ojos = [];
        for (const lado of [-1, 1]) {
            const esclerotica = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.030, 14, 10)), this._mPupila);
            esclerotica.scale.set(1.15, 0.85, 0.80);
            esclerotica.position.set(lado * 0.072, 0.055, 0.200);
            this._cabeza.add(esclerotica);

            const iris = new THREE.Mesh(this._G(new THREE.CircleGeometry(0.020, 20)), this._mOjo);
            iris.position.set(lado * 0.072, 0.055, 0.226);
            this._cabeza.add(iris);
            this._ojos.push(iris);
        }

        // ── Puro encendido en la boca (sin quemar la cara con luz excesiva) ─
        const puro = new THREE.Group();
        puro.position.set(0.050, -0.155, 0.23);
        puro.rotation.set(0.18, -0.35, 0);
        this._cabeza.add(puro);
        const fP = new Fusor(this, puro, false);
        fP.add(new THREE.CylinderGeometry(0.020, 0.025, 0.28, 8), this._mPuro, [0, 0, 0.10], [Math.PI / 2, 0, 0]);
        fP.add(new THREE.CylinderGeometry(0.026, 0.026, 0.030, 8), this._mCeniza, [0, 0, 0.02], [Math.PI / 2, 0, 0]);
        fP.add(new THREE.CylinderGeometry(0.022, 0.020, 0.040, 8), this._mCeniza, [0, 0, 0.235], [Math.PI / 2, 0, 0]);
        fP.construir();
        this._brasa = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.026, 8, 6)), this._mBrasa);
        this._brasa.position.z = 0.265;
        this._brasa.scale.z = 0.6;
        puro.add(this._brasa);
        this._puro = puro;

        // Marcador de la boca (donde desaparece el minero)
        this._bocaRef = new THREE.Object3D();
        this._bocaRef.position.set(0, -0.15, 0.22);
        this._cabeza.add(this._bocaRef);
    }

    /** Hilera de dientes irregulares siguiendo una curva (sentido +1: hacia abajo, -1: hacia arriba). */
    _dientes(fus, puntos, n, sentido, tamBase, rnd) {
        const curva = new THREE.CatmullRomCurve3(puntos.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
        for (let k = 0; k < n; k++) {
            const p = curva.getPointAt(k / (n - 1));
            const tam = tamBase * (0.55 + rnd() * 0.9);
            const r = 0.017 + rnd() * 0.012;
            fus.add(new THREE.ConeGeometry(r, tam, 5), this._mDiente,
                [p.x, p.y - sentido * tam / 2, p.z],
                [(sentido > 0 ? Math.PI : 0) + (rnd() - 0.5) * 0.3, 0, (rnd() - 0.5) * 0.3]);
        }
    }

    _buildCapa() {
        // 7 serpentinas de ch'alla coloridas rizadas colgando del cuello/hombros por el pecho
        this._jirones = [];
        const rnd = _rng(2024);
        const configs = [
            { x: -0.22, z: 0.17, largo: 1.05, col: 0 },
            { x: -0.16, z: 0.20, largo: 0.92, col: 1 },
            { x: -0.09, z: 0.21, largo: 0.78, col: 2 },
            { x:  0.00, z: 0.22, largo: 0.68, col: 0 },
            { x:  0.09, z: 0.21, largo: 0.86, col: 2 },
            { x:  0.16, z: 0.20, largo: 1.04, col: 1 },
            { x:  0.22, z: 0.17, largo: 0.96, col: 3 },
        ];
        for (let i = 0; i < N_JIRONES; i++) {
            const cfg = configs[i % configs.length];
            const raiz = new THREE.Group();
            raiz.position.set(cfg.x, 0.95, cfg.z);
            this._torso.add(raiz);

            const mat = this._mSerp[cfg.col % this._mSerp.length];
            const segs = [];
            let padre = raiz;
            const segLen = cfg.largo / 3;
            for (let j = 0; j < 3; j++) {
                const seg = new THREE.Group();
                seg.position.y = j === 0 ? 0 : -segLen;
                const pts = [];
                for (let k = 0; k <= 8; k++) {
                    const u = k / 8;
                    const ang = (j * 3.4 + u * 4.2) + i * 1.1;
                    pts.push(new THREE.Vector3(Math.sin(ang) * 0.038, -u * segLen, Math.cos(ang) * 0.022));
                }
                const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.011, 4, false);
                geo.scale(1.8, 1.0, 0.28);
                const malla = new THREE.Mesh(this._G(geo), mat);
                seg.add(malla);
                padre.add(seg);
                segs.push(seg);
                padre = seg;
            }
            this._jirones.push({ segs, fase: rnd() * TAU });
        }
    }

    _buildCola() {
        // Cola delgada y oscura trasera (discreta, mantiene animación de _cola)
        this._cola = [];
        let padre = this._caderas;
        for (let i = 0; i < N_COLA; i++) {
            const eslabon = new THREE.Group();
            eslabon.position.set(0, i === 0 ? -0.02 : -0.28, i === 0 ? -0.18 : 0);
            const r0 = 0.045 - i * 0.006, r1 = 0.045 - (i + 1) * 0.006;
            const f = new Fusor(this, eslabon);
            f.add(new THREE.CylinderGeometry(r0, r1, 0.28, 7), this._mPielOsc, [0, -0.14, 0]);
            f.construir();
            padre.add(eslabon);
            this._cola.push(eslabon);
            padre = eslabon;
        }
        const aguijon = new THREE.Group();
        aguijon.position.y = -0.28;
        padre.add(aguijon);
        const fS = new Fusor(this, aguijon);
        fS.add(new THREE.ConeGeometry(0.025, 0.16, 5), this._mGarra, [0, -0.08, 0.02], [0.25, 0, 0]);
        fS.construir();
        this._aguijon = aguijon;
    }

    _buildLuces() {
        // Montada en _grupo para mantenerse activa aunque _modelo se oculte en FP
        this._luzAura = new THREE.PointLight(0xFF2200, 2.0, 8.0, 1.8);
        this._luzAura.position.y = 2.0;
        this._luzAura.visible = true;
        this._grupo.add(this._luzAura);
        this._luces.push(this._luzAura);

        if (!this._ligero) {
            this._luzBrasa = new THREE.PointLight(0xff6a00, 0.38, 1.2, 2.0);
            this._luzBrasa.position.set(0.08, -0.16, 0.38);
            this._luzBrasa.visible = true;
            this._grupo.add(this._luzBrasa);
            this._luces.push(this._luzBrasa);
        } else {
            this._luzBrasa = null;
        }
    }

    _buildParticulas() {
        // Humo tenue del puro + vapor/brasas del cuerpo y polvo de pisadas (pools fijos)
        this._humo   = new Particulas(this._escena, this._ligero ? 24 : 48, 0.40, this._sprite);
        this._brasas = new Particulas(this._escena, this._ligero ? 48 : 96, 0.14, this._sprite);
    }

    // ══════════════════════════════════════════════════════════════════════
    // API PÚBLICA
    // ══════════════════════════════════════════════════════════════════════

    /**
     * Actualiza el rig desde los datos del frame del servidor.
     * @param {Object} tio     - {fila, col, modo, charge_cd, [embistiendo], [calmado], [captura]}
     * @param {number} tickMs  - Duración del tick en ms
     */
    actualizarDesdeFrame(tio, tickMs) {
        this._grupo.visible = true;
        this._modelo.visible = !this._enFP;
        if (this._tCaptura > 0) {
            // Guardar el último frame recibido para reanudar la caminata apenas termine el jumpscare
            this._framePendiente = { tio, tickMs };
            return;
        }

        const { x, z } = celdaAPos(tio.fila, tio.col);
        let embestidaInferida = false;
        if (!this._posInicializada) {
            this._posInicializada = true;
            this._grupo.position.set(x, 0, z);
            this._prevPos.set(x, 0, z);
            this._targetPos.set(x, 0, z);
            this._interpolando = false;
        } else {
            this._prevPos.copy(this._grupo.position);
            this._targetPos.set(x, 0, z);
            const dx = x - this._prevPos.x;
            const dz = z - this._prevPos.z;
            const d2 = dx * dx + dz * dz;
            if (d2 > 0.0001) {
                this._targetYaw = Math.atan2(-dx, -dz);
            }
            if (d2 > 6.25) embestidaInferida = true;   // más de una celda por tick
            this._durInterp = tickMs / 1000;
            this._tInterp   = 0;
            this._interpolando = true;
        }

        const modoAnterior = this._modo;
        this._modo = tio.modo !== undefined ? tio.modo : 0;

        if (modoAnterior !== 1 && this._modo === 1) {
            this.rugir();
        }

        // Embestida: bandera explícita, salto de carga o desplazamiento > 1 celda
        const cargoSube = this._chargeCdPrev !== undefined && typeof tio.charge_cd === 'number' && tio.charge_cd > this._chargeCdPrev;
        if (typeof tio.charge_cd === 'number') this._chargeCdPrev = tio.charge_cd;
        if (tio.embistiendo === true || cargoSube || embestidaInferida) {
            this._tEmbestida = DUR_EMBESTIDA;
        }

        // Ofrenda activa / calma
        this._calmaObj = (tio.calmado === true || tio.ofrenda_activa === true || tio.ofrenda === true) ? 1 : 0;

        // Captura (flanco de subida)
        const captura = tio.captura === true || tio.atrapando === true;
        if (captura && !this._capturaPrev) this.iniciarCaptura();
        this._capturaPrev = captura;

        this._terror = [0.2, 0.6, 1.0][this._modo] ?? 0.2;
        this._luzAura.intensity = [1.5, 2.8, 4.5][this._modo] ?? 1.5;
        this._luzAura.color.setHex(this._modo === 2 ? 0xFF0000 : 0xFF2200);
    }

    /** Rugido: se yergue, cabeza atrás, boca abierta y destello de ojos. */
    rugir() {
        this._tRugido = DUR_RUGIDO;
        this._destello = 1.0;
    }

    /**
     * Jump scare de captura: El Tío agarra al minero con ambas manos, lo alza a la boca,
     * abre las fauces y lo devora acercándose rápido.
     * @param {import('./minero_rig.js').MineroRig|null} minero - víctima (se sujeta a las manos)
     */
    iniciarCaptura(minero = null) {
        this._tCaptura = DUR_CAPTURA;
        this._destello = 1.0;
        this._faseCap = 0;
        this._capOculto = false;
        this._interpolando = false;
        this._mineroCap = minero;

        const px = this._grupo.position.x, pz = this._grupo.position.z;
        if (minero) {
            const mp = minero.posicionMundo;
            this._capIni.x = mp.x;
            this._capIni.z = mp.z;
            const pv = minero.puntoVista;      // se calcula una sola vez, al iniciar
            this._camIni.x = pv.x; this._camIni.y = pv.y; this._camIni.z = pv.z;
            // El Tío se gira hacia la víctima
            this._targetYaw = Math.atan2(-(mp.x - px), -(mp.z - pz));
            minero.setCapturado(true);
        } else {
            this._camIni.x = px - Math.sin(this._grupo.rotation.y) * 2.4;
            this._camIni.y = 1.6;
            this._camIni.z = pz - Math.cos(this._grupo.rotation.y) * 2.4;
        }
    }

    /**
     * Cámara del jump scare. Rellena `o` sin crear objetos:
     * {activa, x,y,z (posición), tx,ty,tz (mirar a), fov, shake 0..1, flash 0..1, fade 0..1}.
     * @returns {boolean} true mientras dura la captura
     */
    getCamaraCaptura(o) {
        if (this._tCaptura <= 0) { o.activa = false; return false; }
        const u = 1 - this._tCaptura / DUR_CAPTURA;
        this._grupo.updateMatrixWorld(true);
        this._cabeza.getWorldPosition(this._vA);
        this._bocaRef.getWorldPosition(this._vB);
        const a = _seg(u, 0.30, 0.72);
        const e = a * a;                                   // aceleración: la cara se abalanza
        const ePos = e * 0.72;                             // se detiene frente a la boca sin meterse al cuerpo
        o.activa = true;
        o.x = _lerp(this._camIni.x, this._vB.x, ePos);
        o.y = _lerp(this._camIni.y, this._vB.y + 0.04, ePos);
        o.z = _lerp(this._camIni.z, this._vB.z, ePos);
        o.tx = _lerp(this._vA.x, this._vB.x, e);
        o.ty = _lerp(this._vA.y, this._vB.y, e);
        o.tz = _lerp(this._vA.z, this._vB.z, e);
        o.fov = _lerp(65, 92, e);                          // efecto de zoom sin deformar en exceso
        o.shake = 0.15 + 0.85 * _seg(u, 0.0, 0.62) * (1 - _seg(u, 0.85, 1.0));
        o.flash = _seg(u, 0.58, 0.62) * (1 - _seg(u, 0.62, 0.74));
        o.fade = _seg(u, 0.86, 1.0);
        return true;
    }

    /** Ofrenda activa: El Tío se encoge, mira el altar y baja la agresividad. */
    setCalma(activa) {
        this._calmaObj = activa ? 1 : 0;
    }

    /**
     * Avanza animaciones e interpolación.
     * @param {number} dt - Delta time en segundos
     */
    tick(dt) {
        this._tAnim += dt;
        if (!this._posInicializada && !this._modelo?.visible && !this._enFP) {
            this._humo.puntos.visible = false;
            this._brasas.puntos.visible = false;
            return;
        }
        this._humo.puntos.visible = true;
        this._brasas.puntos.visible = true;

        const estabaEnCaptura = this._tCaptura > 0;
        this._tickInterpolacion(dt);
        this._tickAnimacion(dt);
        if (estabaEnCaptura && this._tCaptura <= 0 && this._framePendiente) {
            const p = this._framePendiente;
            this._framePendiente = null;
            this.actualizarDesdeFrame(p.tio, p.tickMs);
        }
        this._tickParticulas(dt);
    }

    /** Punto de vista de la cámara en primera persona (centrado en la celda). */
    get puntoVista() {
        return {
            x: this._grupo.position.x,
            y: this._grupo.position.y + 1.88,
            z: this._grupo.position.z,
        };
    }

    /** Oculta/muestra el cuerpo de El Tío para que no obstruya la cámara en primera persona. */
    setVistaPrimeraPersona(activa) {
        this._enFP = !!activa;
        if (this._modelo) this._modelo.visible = !this._enFP;
    }

    get posicionMundo() { return this._grupo.position; }
    get intensidadTerror() { return this._terror; }

    dispose() {
        this._escena.remove(this._grupo);
        this._humo.dispose(this._escena);
        this._brasas.dispose(this._escena);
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
        this._grupo.rotation.y += diff * Math.min(1, dt * 10);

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
        const t = this._tAnim;
        const modo = this._modo;

        // ── Temporizadores de estados visuales ────────────────────────────
        this._tRugido    = Math.max(0, this._tRugido - dt);
        this._tEmbestida = Math.max(0, this._tEmbestida - dt);
        this._tCaptura   = Math.max(0, this._tCaptura - dt);
        this._calma += (this._calmaObj - this._calma) * Math.min(1, dt * 2.5);
        this._embS  += ((this._tEmbestida > 0 ? 1 : 0) - this._embS) * Math.min(1, dt * 6);
        const calma = this._calma, emb = this._embS;

        let rug = 0;
        if (this._tRugido > 0) {
            const u = 1 - this._tRugido / DUR_RUGIDO;
            rug = u < 0.2 ? u / 0.2 : u < 0.75 ? 1 : (1 - u) / 0.25;
        }
        const capU = this._tCaptura > 0 ? 1 - this._tCaptura / DUR_CAPTURA : -1;

        // ── Fase de zancada por DISTANCIA recorrida (pisadas sin patinar) ──
        const moviendo = this._distFrame > 1e-5;
        this._blendMov += ((moviendo ? 1 : 0) - this._blendMov) * Math.min(1, dt * 5);
        const blend = this._blendMov;
        const zancada = (modo === 2 || emb > 0.3) ? 3.8 : 3.0;
        if (moviendo) {
            this._faseAcum += (this._distFrame / zancada) * TAU;
            this._fase = this._faseAcum % TAU;
            // Una pisada cada vez que un pie llega al extremo delantero (φ = π/2 y 3π/2)
            const idx = Math.floor((this._faseAcum + Math.PI / 2) / Math.PI);
            if (idx !== this._idxPaso) {
                this._idxPaso = idx;
                this._pisada(idx);
            }
        }
        const sinF = Math.sin(this._fase);
        const cosF = Math.cos(this._fase);
        const agg = this._terror;

        // ── Objetivos de pose por modo (patrulla / alerta / persecución) ────
        let tTorso, tCabX, tCabY, tMand;
        if (modo === 2) {
            tTorso = 0.36; tCabX = 0.28; tCabY = 0; tMand = 0.28 + Math.abs(sinF) * 0.05;
        } else if (modo === 1) {
            tTorso = 0.16; tCabX = 0.20 + Math.sin(t * 7) * 0.04; tCabY = Math.sin(t * 1.3) * 0.6; tMand = 0.12;   // olfatea
        } else {
            tTorso = 0.08 + Math.sin(t * 0.9) * 0.02; tCabX = 0.06 + Math.sin(t * 0.4) * 0.05;
            tCabY = Math.sin(t * 0.5) * 0.45; tMand = 0.08 + Math.abs(sinF) * 0.03;
        }
        // Calma (ofrenda): se encoge, mira el altar, baja la agresividad
        tTorso = _lerp(tTorso, 0.12, calma); tCabX = _lerp(tCabX, 0.18, calma); tMand = _lerp(tMand, 0.04, calma);
        // Embestida: pose de carga
        tTorso = _lerp(tTorso, 0.88, emb); tCabX = _lerp(tCabX, 0.80, emb); tMand = _lerp(tMand, 0.20, emb); tCabY = tCabY * (1 - emb);
        // Rugido: se yergue, cabeza atrás, boca abierta
        tTorso = _lerp(tTorso, -0.32, rug); tCabX = _lerp(tCabX, -0.55, rug); tMand = _lerp(tMand, 0.62, rug); tCabY = tCabY * (1 - rug);
        // Captura: agacha el torso y abre las fauces
        let capAlc = 0, capLift = 0, capBite = 0, capChew = 0, capSuelta = 0;
        if (capU >= 0) {
            capAlc   = _seg(capU, 0.00, 0.18);   // alcanza
            capLift  = _seg(capU, 0.30, 0.58);   // lleva al minero a la boca
            capBite  = _seg(capU, 0.58, 0.74);   // mordida: la cabeza se abalanza
            capChew  = _seg(capU, 0.74, 1.00);   // mastica
            capSuelta = _seg(capU, 0.64, 0.72);  // las manos sueltan
            tTorso = _lerp(_lerp(_lerp(0.60, -0.10, capLift), 0.80, capBite), 0.40, capChew);
            tCabX  = _lerp(_lerp(_lerp(0.35, -0.25, capLift), 0.65, capBite), 0.30, capChew) + Math.sin(t * 40) * 0.08 * capChew;
            tMand  = _lerp(_lerp(_lerp(0.18, 0.95, capLift), 0.04, capBite), 0.04 + 0.25 * Math.abs(Math.sin(t * 14)), capChew);
            tCabY = 0;
        }

        const rapido = capU >= 0;
        const kp = Math.min(1, dt * (rapido ? 14 : 3.5));
        this._pTorso += (tTorso - this._pTorso) * kp;
        this._pCabX  += (tCabX  - this._pCabX)  * kp;
        this._pCabY  += (tCabY  - this._pCabY)  * Math.min(1, dt * 2);
        this._pMand  += (tMand  - this._pMand)  * Math.min(1, dt * (rapido ? 24 : 5));

        // ── Piernas digitígradas (zancada larga y pesada) ──────────────────
        const ampPierna = ((modo === 2) ? 0.50 : 0.30) * blend * (1 + 0.3 * emb);
        const liftAmp = 0.55 * blend;
        const pI = this._piernas.I, pD = this._piernas.D;
        const sI = sinF, sD = -sinF;
        const levI = Math.max(0, -cosF), levD = Math.max(0, cosF);
        pI.muslo.rotation.x    = A_FEMUR + ampPierna * sI;
        pD.muslo.rotation.x    = A_FEMUR + ampPierna * sD;
        pI.rodilla.rotation.x  = A_TIBIA - 0.5 * ampPierna * sI + levI * liftAmp;
        pD.rodilla.rotation.x  = A_TIBIA - 0.5 * ampPierna * sD + levD * liftAmp;
        pI.corvejon.rotation.x = A_META + 0.3 * ampPierna * sI - levI * liftAmp * 0.8;
        pD.corvejon.rotation.x = A_META + 0.3 * ampPierna * sD - levD * liftAmp * 0.8;
        pI.pezuna.rotation.x   = -(pI.muslo.rotation.x + pI.rodilla.rotation.x + pI.corvejon.rotation.x);
        pD.pezuna.rotation.x   = -(pD.muslo.rotation.x + pD.rodilla.rotation.x + pD.corvejon.rotation.x);

        // Rebote pesado: las caderas bajan con cada pisada
        const rebote = (modo === 2 || emb > 0.3) ? 0.12 : 0.06;
        this._caderas.position.y = H_CADERAS - rebote * (0.5 - 0.5 * Math.cos(2 * this._fase)) * blend;
        this._caderas.rotation.z = Math.sin(t * 0.5) * 0.025 + sinF * 0.03 * blend;

        // ── Columna y torso ───────────────────────────────────────────────
        this._torso.rotation.x = this._pTorso;
        this._torso.position.y = 0.40 + Math.sin(t * (1.2 + agg)) * (0.02 + agg * 0.03);
        this._columna.rotation.y = Math.sin(t * 0.4) * 0.07 + sinF * 0.10 * blend;

        // ── Brazos largos abiertos en pose depredadora amenazante ─────────
        const ampBrazo = (modo === 2 ? 0.55 : 0.28) * blend;
        const tensado  = agg * 0.25;
        const colgar   = -this._pTorso * 0.7 - 0.14;
        let bIx = colgar - sinF * ampBrazo - tensado * 0.35 - emb * (-1.1);
        let bDx = colgar + sinF * ampBrazo - tensado * 0.35 - emb * (-1.1);
        // Signo correcto: brazo I (-X) abre con Z negativo; brazo D (+X) abre con Z positivo
        let bIz = -0.52 - tensado * 0.22;
        let bDz =  0.52 + tensado * 0.22;
        let cIx = -0.42 - agg * 0.25;
        let cDx = -0.42 - agg * 0.25;
        // Rugido: brazos bien abiertos y elevados
        bIx = _lerp(bIx, -0.35, rug); bDx = _lerp(bDx, -0.35, rug);
        bIz = _lerp(bIz, -0.95, rug); bDz = _lerp(bDz,  0.95, rug);
        cIx = _lerp(cIx, -0.85, rug); cDx = _lerp(cDx, -0.85, rug);
        // Calma: brazos más caídos
        bIx = _lerp(bIx, colgar + 0.1, calma); bDx = _lerp(bDx, colgar + 0.1, calma);
        bIz = _lerp(bIz, -0.28, calma);        bDz = _lerp(bDz,  0.28, calma);
        cIx = _lerp(cIx, -0.18, calma);        cDx = _lerp(cDx, -0.18, calma);
        // Captura: ambas manos se adelantan, agarran, suben hasta la cara y sueltan al morder
        if (capU >= 0) {
            let bx = _lerp(bIx, -1.45, capAlc);
            bx = _lerp(bx, -1.95, capLift);
            bx = _lerp(bx, -0.70, capSuelta);
            let cx = _lerp(cIx, -0.20, capAlc);
            cx = _lerp(cx, -1.90, capLift);
            cx = _lerp(cx, -0.40, capSuelta);
            const cierre = capAlc * (1 - capSuelta);       // las manos se juntan para sujetarlo
            bIx = bx; bDx = bx; cIx = cx; cDx = cx;
            bIz = _lerp(bIz,  0.35, cierre);
            bDz = _lerp(bDz, -0.35, cierre);
        }
        this._brazos.I.hombro.rotation.x = bIx;
        this._brazos.D.hombro.rotation.x = bDx;
        this._brazos.I.hombro.rotation.z = bIz;
        this._brazos.D.hombro.rotation.z = bDz;
        this._brazos.I.codo.rotation.x = cIx;
        this._brazos.D.codo.rotation.x = cDx;

        // ── Cabeza y mandíbula ────────────────────────────────────────────
        const temblor = rug > 0 ? Math.sin(t * 60) * 0.02 * rug : 0;
        this._cabeza.rotation.x = this._pCabX - this._pTorso * 0.6 + temblor;
        this._cabeza.rotation.y = this._pCabY;
        const aperturaCap = capU >= 0 ? _seg(capU, 0.20, 0.65) * 0.85 : 0;
        this._mandibula.rotation.x = Math.max(this._pMand, aperturaCap);

        // ── Cola serpenteante con aguijón ─────────────────────────────────
        for (let i = 0; i < N_COLA; i++) {
            const fase = t * 1.6 - i * 0.7;
            const base = i === 0 ? 1.1 : i < 3 ? 0.12 : -0.25 - (i - 3) * 0.12;
            this._cola[i].rotation.x = base + Math.sin(fase) * 0.16 + blend * 0.10 + rug * 0.2;
            this._cola[i].rotation.z = Math.cos(fase * 0.8) * 0.22;
        }
        this._aguijon.rotation.x = -0.4 + Math.sin(t * 2.1) * 0.12;

        // ── Jirones del poncho ────────────────────────────────────────────
        const viento = 0.5 + blend * 0.8 + agg * 0.3 + rug * 0.6;
        for (let i = 0; i < N_JIRONES; i++) {
            const j = this._jirones[i];
            for (let s = 0; s < 3; s++) {
                j.segs[s].rotation.x = 0.06 + blend * 0.18 + Math.sin(t * 1.7 + j.fase + s * 0.8) * 0.10 * viento;
                j.segs[s].rotation.z = Math.sin(t * 1.1 + j.fase * 1.7 + s) * 0.06 * viento;
            }
        }

        // ── Ojos: pulso emissivo + destello de alerta ─────────────────────
        this._destello = Math.max(0, this._destello - dt * 2.5);
        const baseOjo = modo === 2 ? 3.5 : 2.0;
        this._mOjo.emissiveIntensity = _lerp(baseOjo + Math.sin(t * 3.5) * 0.6, 1.4, calma) + this._destello * 4.0;

        // ── Venas de brasa: laten más fuerte en ALERTADO y PERSIGUIENDO ────
        const baseVena = modo === 2 ? 1.7 : modo === 1 ? 1.1 : 0.55;
        const frecVena = modo === 2 ? 2.6 : modo === 1 ? 1.6 : 0.9;
        const latido = Math.pow(0.5 + 0.5 * Math.sin(t * TAU * frecVena), 4);
        this._mPiel.emissiveIntensity = _lerp(baseVena + latido * (0.5 + agg * 0.7), 0.35, calma)
            + this._destello * 1.2 + rug * 0.8 + emb * 0.5;

        // ── Brasa del puro ────────────────────────────────────────────────
        const brasaPulso = 1.6 + Math.sin(t * (2.0 + agg * 3)) * 0.8 + Math.sin(t * 7.3) * 0.3;
        this._mBrasa.emissiveIntensity = Math.max(0.4, brasaPulso);
        if (this._luzBrasa) this._luzBrasa.intensity = Math.max(0.5, brasaPulso * 0.8);
        const esc = 1 + Math.sin(t * 3.1) * 0.06;
        this._brasa.scale.x = this._brasa.scale.y = esc;

        // ── Aura roja (baja en la ofrenda, sube al rugir/embestir) ─────────
        const baseAura = [1.5, 2.8, 4.5][modo] ?? 1.5;
        this._luzAura.intensity = _lerp(baseAura, 0.6, calma) + Math.sin(t * 2.2) * 0.4 + rug * 2.0 + emb * 1.5;

        // ── Terror suavizado ──────────────────────────────────────────────
        const targetTerror = calma > 0.5 ? 0.1 : emb > 0.5 ? 1.0 : ([0.2, 0.65, 1.0][modo] ?? 0.2);
        this._terror += (targetTerror - this._terror) * Math.min(1, dt * 1.5);

        // El minero capturado debe seguir a las manos DESPUÉS de fijar la pose de este frame
        this._tickCapturaMinero(capU);
    }

    /** Sujeta al minero a las manos, lo lleva a la boca y lo hace desaparecer al morder. */
    _tickCapturaMinero(capU) {
        // Avisos de fase para audio/efectos
        while (capU >= 0 && this._faseCap < FASES_CAP.length && capU >= FASES_CAP[this._faseCap][0]) {
            if (this.onCapturaFase) this.onCapturaFase(FASES_CAP[this._faseCap][1]);
            this._faseCap++;
        }
        const m = this._mineroCap;

        if (capU < 0) {
            // Terminó la captura: se libera al minero (el servidor lo marca muerto y lo oculta)
            if (this._faseCap > 0) {
                this._faseCap = 0;
                if (this.onCapturaFase) this.onCapturaFase('fin');
                if (m) { m.setCapturado(false); this._mineroCap = null; }
            }
            return;
        }
        if (!m) return;

        this._grupo.updateMatrixWorld(true);
        this._brazos.I.mano.getWorldPosition(this._vA);
        this._brazos.D.mano.getWorldPosition(this._vB);
        const mx = (this._vA.x + this._vB.x) * 0.5;
        const my = (this._vA.y + this._vB.y) * 0.5;
        const mz = (this._vA.z + this._vB.z) * 0.5;
        this._bocaRef.getWorldPosition(this._vTmp);
        const bx = this._vTmp.x, by = this._vTmp.y, bz = this._vTmp.z;

        const grab = _seg(capU, 0.18, 0.30);
        const bite = _seg(capU, 0.58, 0.74);
        const sg = grab * grab * (3 - 2 * grab);
        const yaw = this._grupo.rotation.y + Math.PI;    // el minero mira a El Tío
        let x, y, z, esc = 1;

        // Posición de los pies: el pecho del minero (~1,05 m) queda entre las manos
        x = _lerp(this._capIni.x, mx, sg);
        z = _lerp(this._capIni.z, mz, sg);
        y = _lerp(0, my - 1.05, sg);
        if (bite > 0) {                                  // la cabeza entra primero en la boca
            esc = _lerp(1, 0.5, bite);
            x = _lerp(mx, bx, bite);
            z = _lerp(mz, bz, bite);
            y = _lerp(my - 1.05, by - 1.6 * esc, bite);
        }
        m.ponerEnMundo(x, y, z, yaw, esc);

        if (capU >= 0.72 && !this._capOculto) {          // ya está dentro: desaparece
            this._capOculto = true;
            m.ocultar();
        }
    }

    /** Evento de pisada: callback para cámara/audio y polvo/brasas en la pezuña. */
    _pisada(idx) {
        const pie = (idx & 1) ? this._piernas.D.pezuna : this._piernas.I.pezuna;
        pie.getWorldPosition(this._vTmp);
        const v = this._vTmp;
        const fuerte = (this._modo === 2 || this._embS > 0.3) ? 1.0 : 0.6;
        for (let i = 0; i < 6; i++) {
            this._brasas.emitir(
                v.x + (Math.random() - 0.5) * 0.4, 0.05, v.z + (Math.random() - 0.5) * 0.4,
                (Math.random() - 0.5) * 1.6, 0.6 + Math.random() * 1.2 * fuerte, (Math.random() - 0.5) * 1.6,
                0.6 + Math.random() * 0.5, 0.9, 0.45 + Math.random() * 0.25, 0.15);
        }
        if (this.onPisada) this.onPisada(fuerte, v.x, v.z);
    }

    _tickParticulas(dt) {
        const modo = this._modo;
        const agg = this._terror;

        // Humo tenue del puro (~6/s)
        this._acumHumo += dt * (5 + 3 * agg);
        if (this._acumHumo >= 1) {
            this._acumHumo -= 1;
            this._brasa.getWorldPosition(this._vTmp);
            const v = this._vTmp;
            const g = 0.22 + Math.random() * 0.12;
            this._humo.emitir(v.x, v.y, v.z,
                (Math.random() - 0.5) * 0.15, 0.30 + Math.random() * 0.2, (Math.random() - 0.5) * 0.15,
                2.4 + Math.random() * 1.2, g, g * 0.95, g * 0.9);
        }

        // Vapor rojizo / brasas desprendidas del cuerpo (más intensas al cazar)
        this._acumBrasa += dt * (4 + 14 * agg + (this._embS > 0.3 ? 14 : 0));
        while (this._acumBrasa >= 1) {
            this._acumBrasa -= 1;
            this._torso.getWorldPosition(this._vTmp);
            const v = this._vTmp;
            this._brasas.emitir(
                v.x + (Math.random() - 0.5) * 1.0, v.y + (Math.random() - 0.3) * 0.9, v.z + (Math.random() - 0.5) * 1.0,
                (Math.random() - 0.5) * 0.3, 0.25 + Math.random() * 0.5, (Math.random() - 0.5) * 0.3,
                1.4 + Math.random() * 1.2, 0.85, 0.22 + Math.random() * 0.18, 0.04);
        }

        this._humo.tick(dt, 0.05, 0.4);
        this._brasas.tick(dt, 0.15, 0.8);
        // (modo reservado por si se quiere variar el color del vapor según el estado)
        void modo;
    }
}
