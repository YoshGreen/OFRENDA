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

// ── Proporciones ──────────────────────────────────────────────────────────
const H_CADERAS = 1.42;
const L_FEMUR = 0.55, L_TIBIA = 0.55, L_META = 0.34;
const A_FEMUR = -0.60, A_TIBIA = 1.15, A_META = -0.90;   // pose base de pierna digitígrada
const N_JIRONES = 12;
const N_COLA = 6;

// ── Duraciones de estados visuales (s) ────────────────────────────────────
const DUR_RUGIDO    = 1.8;
const DUR_EMBESTIDA = 1.0;
const DUR_CAPTURA   = 2.8;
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

/** Cuerno retorcido: tubo con radio decreciente y anillos transversales (estrías). */
function _geoCuerno(lado) {
    const pts = [];
    const N = 14;
    for (let k = 0; k <= N; k++) {
        const t = k / N;
        const tw = Math.sin(t * TAU * 2.2) * (1 - 0.5 * t);
        const tw2 = Math.cos(t * TAU * 2.2) * (1 - 0.6 * t);
        pts.push(new THREE.Vector3(
            lado * (0.16 + 0.50 * Math.sin(t * 1.7) + 0.045 * tw),
            0.26 + 0.40 * Math.pow(t, 1.3) + 0.045 * tw2,
            -0.02 - 0.50 * Math.sin(t * 2.2)
        ));
    }
    const curva = new THREE.CatmullRomCurve3(pts);
    const TS = 56, RS = 8;
    const geo = new THREE.TubeGeometry(curva, TS, 1, RS, false);
    const p = geo.attributes.position;
    for (let i = 0; i <= TS; i++) {
        const t = i / TS;
        const c = curva.getPointAt(t);
        const radio = (0.10 * Math.pow(1 - t, 0.85) + 0.012) * (1 + 0.15 * (0.5 + 0.5 * Math.sin(i * 1.4)));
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

/** Piel de carbón/roca volcánica agrietada: albedo + bump + emisiva (venas de brasa). */
function _texCarbon(semilla, tam = 512) {
    const rnd = _rng(semilla);
    const cA = _lienzo(tam), cB = _lienzo(tam), cE = _lienzo(tam);
    const a = cA.getContext('2d'), b = cB.getContext('2d'), e = cE.getContext('2d');
    const lineas = _grietas(rnd, tam);

    // Albedo
    a.fillStyle = '#1d1713';
    a.fillRect(0, 0, tam, tam);
    _manchas(a, rnd, tam, 260, 8, 46, (r) => {
        const v = r();
        return v < 0.4 ? 'rgba(52,38,30,0.35)' : v < 0.8 ? 'rgba(8,6,5,0.45)' : 'rgba(86,66,52,0.16)';
    });
    for (let i = 0; i < (tam * tam) >> 5; i++) {
        a.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.20)' : 'rgba(110,84,66,0.10)';
        a.fillRect(rnd() * tam, rnd() * tam, 1 + rnd() * 2, 1 + rnd() * 2);
    }
    _manchas(a, rnd, tam, 28, 14, 40, () => 'rgba(120,110,100,0.10)');   // ceniza
    _trazar(a, lineas, { color: 'rgba(0,0,0,0.9)', ancho: 2.6 });
    _trazar(a, lineas, { color: 'rgba(150,80,40,0.22)', ancho: 0.8 });

    // Bump
    b.fillStyle = 'rgb(128,128,128)';
    b.fillRect(0, 0, tam, tam);
    _manchas(b, rnd, tam, 220, 6, 34, (r) => (r() < 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.26)'));
    for (let i = 0; i < (tam * tam) >> 5; i++) {
        b.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.20)';
        b.fillRect(rnd() * tam, rnd() * tam, 1 + rnd() * 2, 1 + rnd() * 2);
    }
    _trazar(b, lineas, { color: 'rgba(255,255,255,0.35)', ancho: 6 });
    _trazar(b, lineas, { color: 'rgba(0,0,0,0.95)', ancho: 3.6 });

    // Emisiva: grietas incandescentes
    e.fillStyle = '#000000';
    e.fillRect(0, 0, tam, tam);
    _trazar(e, lineas, { color: 'rgba(120,30,5,0.45)', ancho: 1.6 }, false);
    _trazar(e, lineas, { color: 'rgba(255,70,10,0.35)', ancho: 6 }, true);
    _trazar(e, lineas, { color: 'rgba(255,110,30,0.80)', ancho: 3 }, true);
    _trazar(e, lineas, { color: 'rgba(255,220,140,0.95)', ancho: 1.2 }, true);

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
     */
    constructor(escena) {
        this._escena = escena;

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

        // ── Texturas ──────────────────────────────────────────────────────
        const piel   = _texCarbon(1337, 512);
        const hueso  = _texHueso(77, 256);
        const cuerno = _texCuerno(21);
        const poncho = _texPoncho(404, 256);
        this._sprite = _texSprite();
        this._texs.push(piel.mapa, piel.bump, piel.emi, hueso.mapa, hueso.bump,
            cuerno.mapa, cuerno.bump, poncho.mapa, poncho.bump, this._sprite);

        // ── Materiales ────────────────────────────────────────────────────
        const M = (params) => {
            const m = new THREE.MeshStandardMaterial(params);
            this._mats.push(m);
            return m;
        };
        this._mPiel    = M({ color: 0xffffff, map: piel.mapa, bumpMap: piel.bump, bumpScale: 3.0,
                             emissive: 0xff5a1a, emissiveMap: piel.emi, emissiveIntensity: 0.8, roughness: 0.92 });
        this._mHueso   = M({ color: 0xffffff, map: hueso.mapa, bumpMap: hueso.bump, bumpScale: 1.5, roughness: 0.55 });
        this._mCuerno  = M({ color: 0xffffff, map: cuerno.mapa, bumpMap: cuerno.bump, bumpScale: 2.0, roughness: 0.45,
                             emissive: 0x330500, emissiveIntensity: 0.6 });
        this._mRoca    = M({ color: 0x8a8078, map: piel.mapa, bumpMap: piel.bump, bumpScale: 4.0, roughness: 0.95 });
        this._mCapa    = M({ color: 0xffffff, map: poncho.mapa, bumpMap: poncho.bump, bumpScale: 0.6, alphaTest: 0.5,
                             side: THREE.DoubleSide, roughness: 0.97 });
        this._mGarra   = M({ color: 0x15110f, roughness: 0.35 });
        this._mOjo     = M({ color: 0x220000, emissive: 0xff2a00, emissiveIntensity: 3.0 });
        this._mPupila  = M({ color: 0x000000, roughness: 0.5 });
        this._mCuenca  = M({ color: 0x050302, roughness: 1.0 });
        this._mBoca    = M({ color: 0x1a0505, emissive: 0x200404, emissiveIntensity: 0.5, roughness: 0.8 });
        this._mDiente  = M({ color: 0xd8cfb8, roughness: 0.35 });
        this._mBrasa   = M({ color: 0xff6a00, emissive: 0xff5500, emissiveIntensity: 2.5 });
        this._mCeniza  = M({ color: 0x3a3a3a, roughness: 0.9 });
        this._mPuro    = M({ color: 0x4a3322, roughness: 0.85 });
        this._mHoja    = M({ color: 0x2a3a1a, roughness: 0.8, side: THREE.DoubleSide });

        // ── Construir jerarquía ───────────────────────────────────────────
        this._grupo = new THREE.Group();
        this._grupo.name = 'el_tio';
        this._modelo = new THREE.Group();
        this._modelo.rotation.y = Math.PI; // alinea +Z del modelo con -Z (cámara FP)
        // Reducir tamaño del Supay (~2.25 m con cuernos) para que quepa holgado dentro de túneles redondeados
        this._modelo.scale.setScalar(0.62);
        this._grupo.add(this._modelo);

        this._buildRig();
        this._buildLuces();
        this._buildParticulas();

        escena.add(this._grupo);
        this._grupo.visible = false;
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

        // Pelvis musculosa
        const fP = new Fusor(this, this._caderas);
        fP.add(new THREE.SphereGeometry(1, 22, 14), this._mPiel, [0, 0, -0.02], null, [0.50, 0.30, 0.36], [0.04, 3.0, 1]);
        fP.construir();

        this._buildPiernas();
        this._buildColumnaYTorso();
        this._buildCola();
    }

    _buildPiernas() {
        this._piernas = {};
        for (const [key, lado] of [['I', -1], ['D', 1]]) {
            // Muslo
            const muslo = new THREE.Group();
            muslo.position.set(lado * 0.40, -0.08, -0.02);
            this._caderas.add(muslo);
            const fM = new Fusor(this, muslo);
            fM.add(new THREE.SphereGeometry(0.25, 14, 10), this._mPiel, [0, 0, 0], null, null, [0.025, 4, lado]);
            fM.add(_limbo(0.24, 0.15, L_FEMUR, 0.06, 8, 16), this._mPiel, [0, 0, 0], null, null, [0.03, 5, lado]);
            fM.construir();

            // Rodilla / tibia
            const rodilla = new THREE.Group();
            rodilla.position.y = -L_FEMUR;
            muslo.add(rodilla);
            const fR = new Fusor(this, rodilla);
            fR.add(new THREE.SphereGeometry(0.16, 12, 9), this._mPiel);
            fR.add(new THREE.ConeGeometry(0.06, 0.24, 6), this._mHueso, [0, 0.02, 0.17], [Math.PI / 2 - 0.2, 0, 0]);   // espolón de rótula
            fR.add(_limbo(0.15, 0.10, L_TIBIA, 0.0, 8, 14), this._mPiel, [0, 0, 0], null, null, [0.02, 5, lado + 3]);
            fR.construir();

            // Corvejón / metatarso
            const corvejon = new THREE.Group();
            corvejon.position.y = -L_TIBIA;
            rodilla.add(corvejon);
            const fC = new Fusor(this, corvejon);
            fC.add(new THREE.SphereGeometry(0.12, 12, 9), this._mPiel);
            fC.add(new THREE.ConeGeometry(0.05, 0.26, 6), this._mHueso, [0, 0.04, -0.15], [-Math.PI / 2 - 0.4, 0, 0]); // espolón del corvejón
            fC.add(_limbo(0.095, 0.075, L_META, 0.012, 6, 12), this._mPiel);
            fC.construir();

            // Pezuña hendida
            const pezuna = new THREE.Group();
            pezuna.position.y = -L_META;
            corvejon.add(pezuna);
            const fZ = new Fusor(this, pezuna);
            fZ.add(new THREE.SphereGeometry(0.085, 10, 8), this._mPiel, [0, 0.0, 0.0]);
            for (const d of [-1, 1]) {
                fZ.add(new THREE.CylinderGeometry(0.060, 0.085, 0.15, 7), this._mGarra, [d * 0.060, -0.055, 0.085], null, [1, 1, 1.45]);
                fZ.add(new THREE.ConeGeometry(0.035, 0.12, 5), this._mGarra, [d * 0.060, -0.06, 0.225], [Math.PI / 2 + 0.25, 0, 0]);
                fZ.add(new THREE.ConeGeometry(0.028, 0.10, 5), this._mGarra, [d * 0.085, -0.02, -0.07], [-Math.PI / 2 - 0.5, 0, 0]); // espolón trasero
            }
            fZ.construir();

            this._piernas[key] = { muslo, rodilla, corvejon, pezuna };
        }
    }

    _buildColumnaYTorso() {
        this._columna = new THREE.Group();
        this._columna.position.y = 0.08;
        this._caderas.add(this._columna);

        // Abdomen hundido (se ven las costillas bajas) y vértebras lumbares
        const fA = new Fusor(this, this._columna);
        const perfilAbd = [[0.30, 0.0], [0.27, 0.15], [0.26, 0.30], [0.32, 0.45], [0.38, 0.52]]
            .map(([r, y]) => new THREE.Vector2(r, y));
        fA.add(new THREE.LatheGeometry(perfilAbd, 24), this._mPiel, null, null, [1, 1, 0.72], [0.025, 4, 2]);
        for (let i = 0; i < 4; i++) {
            fA.add(new THREE.ConeGeometry(0.035, 0.12, 5), this._mHueso, [0, 0.06 + i * 0.12, -0.26 - i * 0.012], [-1.27, 0, 0]);
        }
        fA.construir();

        this._torso = new THREE.Group();
        this._torso.position.set(0, 0.40, 0.10);
        this._columna.add(this._torso);

        // ── Tórax ─────────────────────────────────────────────────────────
        const PERFIL_TORAX = [[0.34, 0.0], [0.46, 0.18], [0.56, 0.42], [0.60, 0.68], [0.55, 0.90], [0.36, 1.04], [0.20, 1.10]];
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
        const SZ = 0.70;
        const fT = new Fusor(this, this._torso);
        fT.add(new THREE.LatheGeometry(PERFIL_TORAX.map(([r, y]) => new THREE.Vector2(r, y)), 36), this._mPiel,
            null, null, [1, 1, SZ], [0.03, 3.5, 5]);

        // Pectorales musculosos
        for (const lado of [-1, 1]) {
            fT.add(new THREE.SphereGeometry(1, 16, 12), this._mPiel,
                [lado * 0.27, 0.74, rTorax(0.74) * SZ - 0.04], null, [0.27, 0.21, 0.17], [0.025, 5, lado]);
        }

        // Costillas visibles que sobresalen (7 pares) + esternón
        for (let i = 0; i < 7; i++) {
            const yi = 0.10 + i * 0.075;
            for (const lado of [-1, 1]) {
                const pts = [];
                for (let s = 0; s <= 6; s++) {
                    const phi = 0.30 + (1.55 - 0.30) * (s / 6);
                    const y = yi - 0.08 * (1 - s / 6);
                    const r = rTorax(y) + 0.018;
                    pts.push(new THREE.Vector3(lado * r * Math.sin(phi), y, r * Math.cos(phi) * SZ));
                }
                fT.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.022, 5, false), this._mHueso);
            }
        }
        fT.add(new THREE.CapsuleGeometry(0.035, 0.38, 3, 6), this._mHueso, [0, 0.36, rTorax(0.36) * SZ + 0.022]);

        // Clavículas marcadas
        for (const lado of [-1, 1]) {
            const pts = [
                new THREE.Vector3(lado * 0.04, 1.00, 0.30),
                new THREE.Vector3(lado * 0.25, 1.015, 0.27),
                new THREE.Vector3(lado * 0.46, 0.965, 0.15),
                new THREE.Vector3(lado * 0.62, 0.92, 0.0),
            ];
            fT.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, 0.032, 6, false), this._mHueso);
        }

        // Espina dorsal con vértebras/púas óseas
        for (let i = 0; i < 13; i++) {
            const y = 0.08 + i * 0.078;
            const alto = 0.14 + 0.012 * i + (i > 9 ? 0.05 : 0);
            const z = -(rTorax(y) * SZ) - 0.02 - alto * 0.45;
            fT.add(new THREE.ConeGeometry(0.045 + 0.002 * i, alto, 6), this._mHueso, [0, y, z], [-1.27, 0, 0]);
        }

        // Cuello grueso inclinado hacia adelante
        fT.add(new THREE.CylinderGeometry(0.17, 0.24, 0.46, 12), this._mPiel, [0, 0.98, 0.20], [1.1, 0, 0], null, [0.02, 5, 9]);

        // Poncho ritual (yugo sobre los hombros, el frente queda abierto para ver el torso)
        const perfilPoncho = [[0.80, -0.36], [0.76, -0.22], [0.62, -0.08], [0.40, 0.0], [0.26, 0.05], [0.22, 0.10]]
            .map(([r, y]) => new THREE.Vector2(r, y));
        fT.add(new THREE.LatheGeometry(perfilPoncho, 28, 0.9, TAU - 1.8), this._mCapa, [0, 0.98, -0.02], null, [1, 1, 0.8]);

        // Collar de hojas de coca
        for (let i = 0; i < 12; i++) {
            const a = (i / 12) * TAU;
            fT.add(new THREE.SphereGeometry(1, 6, 4), this._mHoja,
                [Math.sin(a) * 0.23, 0.90 - 0.04 * Math.cos(a), 0.26 + Math.cos(a) * 0.20], [0.7, a, 0.3], [0.05, 0.012, 0.09]);
        }
        fT.construir();

        this._buildBrazos();
        this._buildCabeza();
        this._buildCapa();
    }

    _buildBrazos() {
        this._brazos = {};
        for (const [key, lado] of [['I', -1], ['D', 1]]) {
            const hombro = new THREE.Group();
            hombro.position.set(lado * 0.64, 0.80, 0.0);
            this._torso.add(hombro);

            // Deltoides + hombrera de roca/hueso con púas
            const fH = new Fusor(this, hombro);
            fH.add(new THREE.SphereGeometry(0.22, 14, 10), this._mPiel, [0, 0, 0], null, null, [0.02, 5, lado]);
            fH.add(new THREE.IcosahedronGeometry(0.30, 1), this._mRoca, [lado * 0.05, 0.17, 0], [0.3, 0.5, 0.2],
                [1.25, 0.72, 1.05], [0.07, 4, lado * 3]);
            for (let i = 0; i < 4; i++) {
                const a = (i - 1.5) * 0.55;
                fH.add(new THREE.ConeGeometry(0.045, 0.22, 5), this._mHueso,
                    [lado * (0.12 + 0.05 * i), 0.34 - 0.03 * i, (i - 1.5) * 0.12], [a * 0.4, 0, -lado * (0.5 + 0.15 * i)]);
            }
            // Brazo superior musculoso
            fH.add(_limbo(0.16, 0.11, 0.85, 0.04, 10, 16), this._mPiel, [0, 0, 0], null, null, [0.03, 4, lado + 7]);
            fH.construir();

            // Codo + antebrazo huesudo
            const codo = new THREE.Group();
            codo.position.y = -0.85;
            hombro.add(codo);
            const fC = new Fusor(this, codo);
            fC.add(new THREE.SphereGeometry(0.115, 12, 9), this._mPiel);
            fC.add(new THREE.ConeGeometry(0.075, 0.34, 6), this._mHueso, [0, 0.0, -0.17], [-Math.PI / 2 - 0.2, 0, 0]); // espolón del codo
            fC.add(_limbo(0.10, 0.062, 1.0, -0.01, 10, 12), this._mPiel);
            for (const dz of [-1, 1]) {   // cúbito y radio salientes
                fC.add(new THREE.CapsuleGeometry(0.022, 0.82, 3, 6), this._mHueso, [dz * 0.058, -0.52, dz * 0.03]);
            }
            for (let i = 0; i < 3; i++) { // púas en el borde del antebrazo
                fC.add(new THREE.ConeGeometry(0.03, 0.16 - i * 0.03, 5), this._mHueso,
                    [lado * 0.07, -0.30 - i * 0.22, -0.04], [0, 0, -lado * 1.1]);
            }
            fC.construir();

            // Mano con garras afiladas
            const mano = new THREE.Group();
            mano.position.y = -1.0;
            codo.add(mano);
            const fN = new Fusor(this, mano);
            fN.add(new THREE.SphereGeometry(1, 12, 10), this._mPiel, [0, -0.11, 0], null, [0.12, 0.16, 0.07], [0.012, 6, lado]);
            fN.add(new THREE.ConeGeometry(0.035, 0.30, 6), this._mGarra, [-lado * 0.10, -0.22, 0.07], [Math.PI - 0.5, 0, lado * 0.4]); // pulgar
            for (let d = 0; d < 4; d++) {
                const x = (d - 1.5) * 0.058;
                const l = d === 1 || d === 2 ? 1.0 : 0.85;
                fN.add(new THREE.CapsuleGeometry(0.026, 0.12 * l, 3, 6), this._mPiel, [x, -0.28, 0.03], [-0.35, 0, 0]);
                fN.add(new THREE.ConeGeometry(0.026, 0.22 * l, 6), this._mGarra, [x, -0.40 * l - 0.03, 0.10], [Math.PI - 0.7, 0, 0]);
            }
            fN.construir();

            this._brazos[key] = { hombro, codo, mano };
        }
    }

    _buildCabeza() {
        this._cabeza = new THREE.Group();
        this._cabeza.position.set(0, 1.0, 0.38);
        this._torso.add(this._cabeza);

        const rnd = _rng(909);
        const H = new Fusor(this, this._cabeza);

        // Cráneo alargado + hocico
        H.add(_deformarCraneo(new THREE.SphereGeometry(1, 32, 24)), this._mPiel);
        H.add(new THREE.SphereGeometry(1, 20, 14), this._mPiel, [0, -0.14, 0.32], null, [0.15, 0.12, 0.26], [0.012, 8, 4]);
        H.add(new THREE.SphereGeometry(0.075, 12, 9), this._mPiel, [0, -0.075, 0.57], null, [1.2, 0.85, 1]);   // punta de la nariz
        for (const lado of [-1, 1]) {
            H.add(new THREE.SphereGeometry(1, 6, 5), this._mCuenca, [lado * 0.035, -0.085, 0.635], [0, 0, lado * 0.5], [0.014, 0.03, 0.012]); // fosas nasales
        }

        // Cuencas oscuras, arcos superciliares, pómulos y orejas
        for (const lado of [-1, 1]) {
            H.add(new THREE.SphereGeometry(1, 12, 9), this._mCuenca, [lado * 0.12, 0.08, 0.205], null, [0.078, 0.07, 0.065]);
            H.add(new THREE.CapsuleGeometry(0.036, 0.17, 3, 7), this._mHueso, [lado * 0.14, 0.175, 0.255], [0, 0.25 * lado, Math.PI / 2 + lado * 0.45]);
            const pts = [
                new THREE.Vector3(lado * 0.15, -0.04, 0.31),
                new THREE.Vector3(lado * 0.21, 0.0, 0.17),
                new THREE.Vector3(lado * 0.255, 0.03, 0.0),
            ];
            H.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.025, 5, false), this._mHueso);          // arco cigomático
            H.add(new THREE.ConeGeometry(0.085, 0.36, 5), this._mPiel, [lado * 0.27, 0.12, -0.08], [0.2, 0, lado * -1.25]); // orejas puntiagudas
            H.add(new THREE.ConeGeometry(0.045, 0.20, 5), this._mHueso, [lado * 0.19, -0.24, 0.10], [0, 0, lado * -1.9]);  // púas de la mandíbula
        }

        // Dientes superiores irregulares + colmillos
        this._dientes(H, [
            [-0.13, -0.235, 0.10], [-0.14, -0.24, 0.30], [-0.10, -0.245, 0.50], [0, -0.25, 0.56],
            [0.10, -0.245, 0.50], [0.14, -0.24, 0.30], [0.13, -0.235, 0.10],
        ], 15, 1, 0.095, rnd);
        for (const lado of [-1, 1]) {
            H.add(new THREE.ConeGeometry(0.032, 0.21, 6), this._mDiente, [lado * 0.085, -0.34, 0.52], [Math.PI + lado * 0.08, 0, 0]);
        }
        // Interior de la boca
        H.add(new THREE.SphereGeometry(1, 12, 8), this._mBoca, [0, -0.255, 0.30], null, [0.12, 0.03, 0.26]);
        H.construir();

        // Cuernos grandes y retorcidos
        const fCu = new Fusor(this, this._cabeza);
        for (const lado of [-1, 1]) fCu.add(_geoCuerno(lado), this._mCuerno);
        fCu.construir();

        // ── Mandíbula articulada (doble hilera de colmillos) ───────────────
        this._mandibula = new THREE.Group();
        this._mandibula.position.set(0, -0.20, 0.06);
        this._cabeza.add(this._mandibula);
        const fJ = new Fusor(this, this._mandibula);
        fJ.add(new THREE.SphereGeometry(1, 20, 12), this._mPiel, [0, -0.10, 0.26], null, [0.13, 0.06, 0.30], [0.012, 8, 6]);
        fJ.add(new THREE.SphereGeometry(0.05, 10, 8), this._mPiel, [0, -0.13, 0.54], null, [1.3, 1, 1]);   // mentón prominente
        fJ.add(new THREE.SphereGeometry(1, 10, 7), this._mBoca, [0, -0.045, 0.26], null, [0.09, 0.012, 0.22]); // lengua
        this._dientes(fJ, [
            [-0.11, -0.06, 0.10], [-0.12, -0.06, 0.30], [-0.085, -0.06, 0.49], [0, -0.06, 0.55],
            [0.085, -0.06, 0.49], [0.12, -0.06, 0.30], [0.11, -0.06, 0.10],
        ], 13, -1, 0.075, rnd);
        for (const lado of [-1, 1]) {
            fJ.add(new THREE.ConeGeometry(0.028, 0.16, 6), this._mDiente, [lado * 0.075, -0.0, 0.52]);
        }
        fJ.construir();

        // ── Ojos rojo-brasa con pupila vertical de reptil ──────────────────
        this._ojos = [];
        for (const lado of [-1, 1]) {
            const ojo = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.045, 12, 9)), this._mOjo);
            ojo.position.set(lado * 0.12, 0.08, 0.225);
            this._cabeza.add(ojo);
            this._ojos.push(ojo);

            const pupila = new THREE.Mesh(this._G(new THREE.SphereGeometry(1, 8, 6)), this._mPupila);
            pupila.position.set(lado * 0.12, 0.08, 0.265);
            pupila.scale.set(0.007, 0.032, 0.012);
            this._cabeza.add(pupila);
        }

        // ── Puro encendido en la comisura (brasa pulsante) ─────────────────
        const puro = new THREE.Group();
        puro.position.set(0.115, -0.285, 0.46);
        puro.rotation.set(0.12, -0.35, 0);
        this._cabeza.add(puro);
        const fP = new Fusor(this, puro, false);
        fP.add(new THREE.CylinderGeometry(0.034, 0.040, 0.34, 8), this._mPuro, [0, 0, 0.12], [Math.PI / 2, 0, 0]);
        fP.add(new THREE.CylinderGeometry(0.041, 0.041, 0.04, 8), this._mCeniza, [0, 0, 0.03], [Math.PI / 2, 0, 0]);
        fP.add(new THREE.CylinderGeometry(0.036, 0.034, 0.05, 8), this._mCeniza, [0, 0, 0.285], [Math.PI / 2, 0, 0]);
        fP.construir();
        this._brasa = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.042, 8, 6)), this._mBrasa);
        this._brasa.position.z = 0.325;
        this._brasa.scale.z = 0.6;
        puro.add(this._brasa);
        this._puro = puro;

        // Marcador de la boca (donde desaparece el minero)
        this._bocaRef = new THREE.Object3D();
        this._bocaRef.position.set(0, -0.30, 0.34);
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
        // Jirones irregulares del poncho: tres segmentos encadenados cada uno
        this._jirones = [];
        const rnd = _rng(2024);
        const arco = TAU - 1.8;
        for (let i = 0; i < N_JIRONES; i++) {
            const a = 0.9 + (i + 0.5 + (rnd() - 0.5) * 0.5) * (arco / N_JIRONES);
            const raiz = new THREE.Group();
            raiz.position.set(Math.sin(a) * 0.80, 0.62, Math.cos(a) * 0.80 * 0.8);
            raiz.rotation.y = a;
            this._torso.add(raiz);

            const w = 0.22 + rnd() * 0.12;
            const largos = [0.36 + rnd() * 0.12, 0.34 + rnd() * 0.12, 0.30 + rnd() * 0.14];
            const segs = [];
            let padre = raiz;
            for (let j = 0; j < 3; j++) {
                const seg = new THREE.Group();
                seg.position.y = j === 0 ? 0 : -largos[j - 1];
                const malla = new THREE.Mesh(this._G(_geoJiron(rnd, w * (1 - j * 0.12), largos[j], j === 2 && rnd() < 0.7)), this._mCapa);
                seg.add(malla);
                padre.add(seg);
                segs.push(seg);
                padre = seg;
            }
            this._jirones.push({ segs, fase: rnd() * TAU });
        }
    }

    _buildCola() {
        // Cola articulada que termina en un aguijón
        this._cola = [];
        let padre = this._caderas;
        for (let i = 0; i < N_COLA; i++) {
            const eslabon = new THREE.Group();
            eslabon.position.set(0, i === 0 ? -0.02 : -0.40, i === 0 ? -0.30 : 0);
            const r0 = 0.14 - i * 0.015, r1 = 0.14 - (i + 1) * 0.015;
            const f = new Fusor(this, eslabon);
            f.add(new THREE.CylinderGeometry(r0, r1, 0.40, 8), this._mPiel, [0, -0.20, 0], null, null, [0.01, 6, i]);
            f.add(new THREE.SphereGeometry(r1 * 1.15, 8, 6), this._mPiel, [0, -0.40, 0]);
            f.add(new THREE.ConeGeometry(r0 * 0.45, 0.14, 5), this._mHueso, [0, -0.12, -r0 * 0.9], [-0.9, 0, 0]);   // púa dorsal
            f.construir();
            padre.add(eslabon);
            this._cola.push(eslabon);
            padre = eslabon;
        }
        // Aguijón: bulbo de veneno con brillo + púa curva
        const aguijon = new THREE.Group();
        aguijon.position.y = -0.40;
        padre.add(aguijon);
        const fS = new Fusor(this, aguijon);
        fS.add(new THREE.SphereGeometry(0.075, 10, 8), this._mBrasa, [0, -0.04, 0], null, [1, 1.3, 1]);
        fS.add(new THREE.ConeGeometry(0.05, 0.40, 6), this._mGarra, [0, -0.30, 0.04], [0.25, 0, 0]);
        fS.construir();
        this._aguijon = aguijon;
    }

    _buildLuces() {
        this._luzAura = new THREE.PointLight(0xFF2200, 2.0, 8.0, 1.8);
        this._luzAura.position.y = 2.4;
        this._modelo.add(this._luzAura);
        this._luces.push(this._luzAura);

        this._luzBrasa = new THREE.PointLight(0xff6a00, 2.2, 3.5, 2.0);
        this._luzBrasa.position.set(0.16, -0.20, 0.52);
        this._cabeza.add(this._luzBrasa);
        this._luces.push(this._luzBrasa);
    }

    _buildParticulas() {
        // Humo tenue del puro + vapor/brasas del cuerpo y polvo de pisadas (pools fijos)
        this._humo   = new Particulas(this._escena, 48, 0.40, this._sprite);
        this._brasas = new Particulas(this._escena, 96, 0.14, this._sprite);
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
        if (this._tCaptura > 0) return;   // durante el jump scare El Tío no se mueve ni cambia de pose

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
        const a = _seg(u, 0.30, 0.66);
        const e = a * a;                                   // aceleración: la cara se abalanza
        o.activa = true;
        o.x = _lerp(this._camIni.x, this._vB.x, e);
        o.y = _lerp(this._camIni.y, this._vB.y + 0.04, e);
        o.z = _lerp(this._camIni.z, this._vB.z, e);
        o.tx = _lerp(this._vA.x, this._vB.x, e);
        o.ty = _lerp(this._vA.y, this._vB.y, e);
        o.tz = _lerp(this._vA.z, this._vB.z, e);
        o.fov = _lerp(65, 105, e);                         // efecto de zoom violento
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
        if (!this._grupo.visible) {
            this._humo.puntos.visible = false;
            this._brasas.puntos.visible = false;
            return;
        }
        this._humo.puntos.visible = true;
        this._brasas.puntos.visible = true;

        this._tickInterpolacion(dt);
        this._tickAnimacion(dt);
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
        if (this._modelo) this._modelo.visible = !activa;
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
            tTorso = 0.62; tCabX = 0.55; tCabY = 0; tMand = 0.30 + Math.abs(sinF) * 0.05;
        } else if (modo === 1) {
            tTorso = 0.30; tCabX = 0.45 + Math.sin(t * 7) * 0.05; tCabY = Math.sin(t * 1.3) * 0.7; tMand = 0.12;   // olfatea
        } else {
            tTorso = 0.20 + Math.sin(t * 0.9) * 0.02; tCabX = 0.32 + Math.sin(t * 0.4) * 0.06;
            tCabY = Math.sin(t * 0.5) * 0.5; tMand = 0.10 + Math.abs(sinF) * 0.03;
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

        // ── Brazos largos ─────────────────────────────────────────────────
        const ampBrazo = (modo === 2 ? 0.55 : 0.28) * blend;
        const tensado  = agg * 0.35;
        const colgar   = -this._pTorso * 0.8;          // los brazos cuelgan casi verticales pese a la joroba
        let bIx = colgar - sinF * ampBrazo - tensado * 0.5 - emb * (-1.1);   // embestida: brazos hacia atrás
        let bDx = colgar + sinF * ampBrazo - tensado * 0.5 - emb * (-1.1);
        let bIz = 0.18 - tensado * 0.3;
        let bDz = -0.18 + tensado * 0.3;
        let cIx = -0.25 - agg * 0.35;
        let cDx = -0.25 - agg * 0.35;
        // Rugido: brazos abiertos y flexionados
        bIx = _lerp(bIx, -0.3, rug); bDx = _lerp(bDx, -0.3, rug);
        bIz = _lerp(bIz, 0.9, rug);  bDz = _lerp(bDz, -0.9, rug);
        cIx = _lerp(cIx, -0.9, rug); cDx = _lerp(cDx, -0.9, rug);
        // Calma: brazos relajados
        bIx = _lerp(bIx, colgar, calma); bDx = _lerp(bDx, colgar, calma);
        cIx = _lerp(cIx, -0.12, calma);  cDx = _lerp(cDx, -0.12, calma);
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
            bIz = _lerp(bIz, 0.45, cierre);
            bDz = _lerp(bDz, -0.45, cierre);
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
        this._mandibula.rotation.x = this._pMand;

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
        this._luzBrasa.intensity = Math.max(0.5, brasaPulso * 0.8);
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
