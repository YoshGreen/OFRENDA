/**
 * minero_rig.js — Rig completo de minero boliviano orgánico y estilizado (Three.js r160)
 *
 * Geometría orgánica y detallada:
 *  - Torso y pelvis con LatheGeometry anatómica (hombros anchos, cintura marcada).
 *  - Extremidades con CapsuleGeometry (bíceps/antebrazos y muslos/pantorrillas).
 *  - Cabeza esculpida (pómulos y mandíbula marcados, cuello definido) y casco elevado
 *    para que el rostro, cejas y ojos sean claramente visibles y expresivos.
 *  - Bolsillos, hebilla, placa y suelas dentadas con ExtrudeGeometry biselada.
 *  - Botas de goma húmeda (roughness 0.35) con caña, empeine curvo, puntera y suela.
 *  - Postura natural en guardia/tensión (rodillas semiflexionadas, pies abiertos,
 *    brazo izquierdo relajado y derecho flexionado sosteniendo el pico listo).
 *  - Todos los accesorios: casco marrón con linterna y mentonera, respirador con
 *    tapones verdes y cordón azul, cintas reflectantes, bandera boliviana, batería,
 *    mochila base y saco de carga expandible.
 */

import * as THREE from 'three';
import { celdaAPos } from '/js/world/mina_3d.js';

// ── Colores por id / cuadrilla (azul marino más claro y legible en penumbra) ──
const COLORES_MINERO    = [0x365572, 0x3b6c94, 0x734a2b, 0x524278];
const COLOR_CUADRILLA_A = 0x3b6c94;
const COLOR_CUADRILLA_B = 0x8c5328;

// ── Proporciones del cuerpo ──────────────────────────────────────────────────
const H_CADERAS = 0.90; // m desde el suelo (rodillas semiflexionadas, pies en y=0)

// ── Parámetros de animación ──────────────────────────────────────────────────
const LONG_ZANCADA_LIGERO     = 1.1;
const LONG_ZANCADA_PESADO     = 0.8;
const LONG_ZANCADA_AVARICIOSO = 0.6;

const INCLINACION_CARGA = [0, 8, 20, 35].map(g => THREE.MathUtils.degToRad(g));
const BALANCEO_MUSLO    = [34, 28, 22, 18].map(g => THREE.MathUtils.degToRad(g));

const LINTERNA_RANGO  = 14.0;
const LINTERNA_ANGULO = Math.PI / 5;

const _CACHE_CANVAS_MINERO = new Map();

/** Genera textura procedural de tela/goma gastada con manchas de tierra (con caché). */
function crearTexturaDesgaste(baseHex, suciedadHex, intensidad = 0.35, size = 128) {
    const key = `desgaste_${baseHex}_${suciedadHex}_${intensidad}_${size}`;
    let cv = _CACHE_CANVAS_MINERO.get(key);
    if (!cv) {
        cv = document.createElement('canvas');
        cv.width = cv.height = size;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = baseHex;
        ctx.fillRect(0, 0, size, size);

        const rng = (s) => { const v = Math.sin(s * 91.7) * 43758.5453; return v - Math.floor(v); };

        // Trama de tela
        ctx.fillStyle = 'rgba(0,0,0,0.07)';
        for (let y = 0; y < size; y += 3) {
            ctx.fillRect(0, y, size, 1);
        }
        // Manchas orgánicas de tierra y desgaste
        for (let i = 0; i < 75; i++) {
            const x = rng(i * 3.1) * size;
            const y = rng(i * 7.7) * size;
            const r = 4 + rng(i * 5.3) * 15;
            ctx.globalAlpha = 0.08 + rng(i * 11.1) * intensidad;
            ctx.fillStyle = suciedadHex;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1.0;
        _CACHE_CANVAS_MINERO.set(key, cv);
    }

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
}

/** Genera textura de la bandera boliviana para el parche del brazo derecho (con caché). */
function crearTexturaBolivia() {
    const key = 'bolivia_64x48';
    let cv = _CACHE_CANVAS_MINERO.get(key);
    if (!cv) {
        cv = document.createElement('canvas');
        cv.width = 64;
        cv.height = 48;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#d52b1e';
        ctx.fillRect(0, 0, 64, 16);
        ctx.fillStyle = '#f9e300';
        ctx.fillRect(0, 16, 64, 16);
        ctx.fillStyle = '#007934';
        ctx.fillRect(0, 32, 64, 16);
        ctx.strokeStyle = '#1d1b18';
        ctx.lineWidth = 3;
        ctx.strokeRect(1, 1, 62, 46);
        _CACHE_CANVAS_MINERO.set(key, cv);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/** Crea un rectángulo redondeado extruido con biseles (ExtrudeGeometry). */
function crearCajaBiselada(ancho, alto, prof, radio = 0.008, bevel = 0.004) {
    const hw = ancho / 2 - radio;
    const hh = alto / 2 - radio;
    const shape = new THREE.Shape();
    shape.moveTo(-hw, -alto / 2);
    shape.lineTo(hw, -alto / 2);
    shape.quadraticCurveTo(ancho / 2, -alto / 2, ancho / 2, -hh);
    shape.lineTo(ancho / 2, hh);
    shape.quadraticCurveTo(ancho / 2, alto / 2, hw, alto / 2);
    shape.lineTo(-hw, alto / 2);
    shape.quadraticCurveTo(-ancho / 2, alto / 2, -ancho / 2, hh);
    shape.lineTo(-ancho / 2, -hh);
    shape.quadraticCurveTo(-ancho / 2, -alto / 2, -hw, -alto / 2);

    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: prof,
        bevelEnabled: true,
        bevelSegments: 2,
        steps: 1,
        bevelSize: bevel,
        bevelThickness: bevel,
    });
    geo.center();
    return geo;
}

/** Esculpe una SphereGeometry para darle pómulos, mandíbula y mentón marcados. */
function crearCraneoEsculpido() {
    const geo = new THREE.SphereGeometry(0.122, 22, 18);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
        let x = p.getX(i);
        let y = p.getY(i);
        let z = p.getZ(i);

        // Alargamiento vertical y sutil estrechamiento lateral
        y *= 1.15;
        x *= 0.92;

        // Mandíbula más firme en la mitad inferior frontal
        if (y < -0.02 && z > -0.02) {
            const fac = Math.min(1, (-y - 0.02) / 0.10);
            x *= 1.0 - fac * 0.22;
            z += fac * 0.018;
        }
        // Pómulos marcados a media altura frontal
        if (y > -0.025 && y < 0.035 && z > 0.03) {
            const lado = Math.abs(x) / 0.11;
            if (lado > 0.35 && lado < 0.88) {
                z += 0.011;
                x *= 1.05;
            }
        }
        // Arcada superciliar (cejas)
        if (y > 0.035 && y < 0.068 && z > 0.04) {
            z += 0.008;
        }
        p.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
}

export class MineroRig {
    /**
     * @param {THREE.Scene} escena
     * @param {number}      id    - 0-based
     * @param {{ sombras?: boolean }} [opts]
     */
    constructor(escena, id, opts = {}) {
        this._escena = escena;
        this.id      = id;
        this._color  = COLORES_MINERO[id % COLORES_MINERO.length];
        this._sombras = opts.sombras !== undefined ? !!opts.sombras : true;

        // ── Registro para dispose() ────────────────────────────────────────
        this._geoms = [];
        this._mats  = [];
        this._texs  = [];
        this._luces = [];

        // ── Estado de interpolación de posición y orientación ───────────────
        this._prevPos      = new THREE.Vector3();
        this._targetPos    = new THREE.Vector3();
        this._tInterp      = 0;
        this._durInterp    = 0;
        this._interpolando = false;
        this._posWork      = new THREE.Vector3();
        this._targetYaw    = 0;

        // ── Estado de animación de caminar ─────────────────────────────────
        this._fase         = 0;
        this._distAcum     = 0;
        this._nivCarga     = 0;
        this._moviendo     = false;
        this._tAnim        = 0;
        this._blendCaminar = 0;

        // ── Resorte para la linterna ───────────────────────────────────────
        this._linternaVel = new THREE.Vector3();
        this._linternaOfs = new THREE.Vector3();

        // ── Texturas procedurales (tela sucia, barro, cuero, casco) ────────
        const texTela    = this._T(crearTexturaDesgaste('#ffffff', '#4a3a2b', 0.36));
        const texBarro   = this._T(crearTexturaDesgaste('#2f2721', '#5c4734', 0.45));
        const texGuante  = this._T(crearTexturaDesgaste('#968976', '#4a3d2d', 0.35));
        const texCasco   = this._T(crearTexturaDesgaste('#7b4e39', '#2b1d16', 0.28));
        const texBolivia = this._T(crearTexturaBolivia());

        // ── Materiales con rugosidad diferenciada ──────────────────────────
        const M = (params) => {
            const m = new THREE.MeshStandardMaterial(params);
            this._mats.push(m);
            return m;
        };
        this._matPiel       = M({ color: 0xb8825b, roughness: 0.72 });
        this._matPelo       = M({ color: 0x241e1a, roughness: 0.92 });
        this._matTraje      = M({ color: this._color, map: texTela, roughness: 0.90, metalness: 0.04 });
        this._matPantalon   = M({ color: 0x2c4257, map: texTela, roughness: 0.90, metalness: 0.04 });
        this._matBolsillo   = M({ color: 0x2f4f40, map: texTela, roughness: 0.90 });
        this._matReflectivo = M({ color: 0xd0e64e, roughness: 0.36, metalness: 0.16, emissive: 0x333c0a, emissiveIntensity: 0.28 });
        this._matBota       = M({ color: 0x362d26, map: texBarro, roughness: 0.35, metalness: 0.08 }); // goma húmeda
        this._matSuela      = M({ color: 0x1c1714, roughness: 0.65, metalness: 0.05 });
        this._matCasco      = M({ color: 0xffffff, map: texCasco, roughness: 0.38, metalness: 0.22 });
        this._matBarboquejo = M({ color: 0xc8c3ba, roughness: 0.78 });
        this._matMetalOsc   = M({ color: 0x262a30, roughness: 0.30, metalness: 0.82 });
        this._matMetal      = M({ color: 0x858b94, roughness: 0.30, metalness: 0.84 });
        this._matCinturon   = M({ color: 0x62462d, roughness: 0.78 });
        this._matGuante     = M({ color: 0xffffff, map: texGuante, roughness: 0.85 });
        this._matOjo        = M({ color: 0xf4efe8, roughness: 0.32 });
        this._matPupila     = M({ color: 0x1a1512, roughness: 0.18 });
        this._matResp       = M({ color: 0x545961, roughness: 0.55, metalness: 0.15 });
        this._matFiltro     = M({ color: 0x7e838a, roughness: 0.40, metalness: 0.35 });
        this._matCordonAzul = M({ color: 0x2980b9, roughness: 0.55 });
        this._matTaponVerde = M({ color: 0x4ee038, roughness: 0.42, emissive: 0x14380c, emissiveIntensity: 0.28 });
        this._matMochila    = M({ color: 0x524635, map: texTela, roughness: 0.90 });
        this._matSaco       = M({ color: 0x826947, map: texTela, roughness: 0.92 });
        this._matCuerda     = M({ color: 0x4e3b1f, roughness: 0.90 });
        this._matMango      = M({ color: 0x694526, roughness: 0.82 });
        this._matCable      = M({ color: 0x181a1c, roughness: 0.50 });
        this._matBolivia    = M({ map: texBolivia, roughness: 0.85 });
        this._matLampara    = M({ color: 0xfff3c9, emissive: 0xffe89e, emissiveIntensity: 2.3 });

        // ── Construir jerarquía ────────────────────────────────────────────
        this._grupo = new THREE.Group();
        this._grupo.name = `minero_${id}`;
        this._modelo = new THREE.Group();
        this._modelo.rotation.y = Math.PI; // alinea +Z del diseño con -Z (cámara FP)
        this._grupo.add(this._modelo);

        this._buildRig();
        if (!this._sombras) {
            this._modelo.traverse(o => { if (o.isMesh) o.castShadow = false; });
        }
        escena.add(this._grupo);

        // ── Estado lógico (mantener _grupo y _linterna siempre visible=true para evitar recompilar shaders) ──
        this._vivo      = true;
        this._escapado  = false;
        this._capturado = false;
        this._enFP      = false;
        this._ocultoCap = false;
        this._linternaOn = true;
        this._parpadeoFactor = 1.0;
        this._grupo.visible = true;
        this._modelo.visible = false;
        this._cuadrillaActual = null;
        this._dirTio = new THREE.Vector3();
        this._sincronizarVisibilidadYLuz();
    }

    // ═══════════════════════════════════════════════════════════════════════
    // CONSTRUCCIÓN DEL RIG ORGÁNICO
    // ═══════════════════════════════════════════════════════════════════════

    _G(geo) {
        this._geoms.push(geo);
        return geo;
    }

    _T(tex) {
        this._texs.push(tex);
        return tex;
    }

    _buildRig() {
        this._caderas = new THREE.Group();
        this._caderas.position.y = H_CADERAS;
        this._modelo.add(this._caderas);

        // Pelvis orgánica (LatheGeometry suave)
        const perfilPelvis = [
            new THREE.Vector2(0.02, -0.09),
            new THREE.Vector2(0.175, -0.06),
            new THREE.Vector2(0.195,  0.00),
            new THREE.Vector2(0.180,  0.08),
            new THREE.Vector2(0.02,   0.10),
        ];
        const pelvis = new THREE.Mesh(
            this._G(new THREE.LatheGeometry(perfilPelvis, 18)),
            this._matPantalon
        );
        pelvis.scale.set(1.04, 1.0, 0.72);
        pelvis.position.y = 0.01;
        pelvis.castShadow = true;
        this._caderas.add(pelvis);

        this._buildTorso();
        this._buildPierna('izq', -0.108);
        this._buildPierna('der',  0.108);
    }

    _buildTorso() {
        this._torso = new THREE.Group();
        this._torso.position.y = 0.09;
        this._caderas.add(this._torso);

        // Torso orgánico con LatheGeometry (cintura marcada -> pecho amplio -> hombros redondeados)
        const perfilTorso = [
            new THREE.Vector2(0.02,  0.00),
            new THREE.Vector2(0.185, 0.02),
            new THREE.Vector2(0.175, 0.14), // cintura marcada
            new THREE.Vector2(0.205, 0.30), // pecho
            new THREE.Vector2(0.228, 0.44), // hombros anchos
            new THREE.Vector2(0.175, 0.51),
            new THREE.Vector2(0.105, 0.54),
            new THREE.Vector2(0.02,  0.55),
        ];
        const pecho = new THREE.Mesh(
            this._G(new THREE.LatheGeometry(perfilTorso, 20)),
            this._matTraje
        );
        pecho.scale.set(1.08, 1.0, 0.68);
        pecho.castShadow = true;
        this._torso.add(pecho);

        // Cuello definido (tela + cuello anatómico)
        const cuelloChaq = new THREE.Mesh(
            this._G(new THREE.TorusGeometry(0.092, 0.026, 10, 18)),
            this._matTraje
        );
        cuelloChaq.rotation.x = Math.PI / 2;
        cuelloChaq.position.y = 0.535;
        this._torso.add(cuelloChaq);

        const cuelloPiel = new THREE.Mesh(
            this._G(new THREE.CapsuleGeometry(0.062, 0.06, 6, 14)),
            this._matPiel
        );
        cuelloPiel.position.set(0, 0.57, 0.01);
        this._torso.add(cuelloPiel);

        // Bolsillos biselados con ExtrudeGeometry
        for (const lado of [-1, 1]) {
            const bols = new THREE.Mesh(
                this._G(crearCajaBiselada(0.115, 0.125, 0.022, 0.014, 0.005)),
                this._matBolsillo
            );
            bols.position.set(lado * 0.105, 0.36, 0.142);
            bols.rotation.y = lado * 0.16;
            this._torso.add(bols);
        }

        // Placa de identificación biselada
        const placa = new THREE.Mesh(
            this._G(crearCajaBiselada(0.062, 0.026, 0.008, 0.005, 0.002)),
            this._matFiltro
        );
        placa.position.set(-0.105, 0.34, 0.160);
        placa.rotation.y = -0.16;
        this._torso.add(placa);

        // Franjas reflectantes adaptadas a la curvatura del torso
        const franjaPecho = new THREE.Mesh(
            this._G(new THREE.TorusGeometry(0.205, 0.018, 8, 22)),
            this._matReflectivo
        );
        franjaPecho.rotation.x = Math.PI / 2;
        franjaPecho.scale.set(1.09, 0.72, 1.0);
        franjaPecho.position.y = 0.27;
        this._torso.add(franjaPecho);

        const franjaBajo = new THREE.Mesh(
            this._G(new THREE.TorusGeometry(0.184, 0.018, 8, 22)),
            this._matReflectivo
        );
        franjaBajo.rotation.x = Math.PI / 2;
        franjaBajo.scale.set(1.09, 0.72, 1.0);
        franjaBajo.position.y = 0.12;
        this._torso.add(franjaBajo);

        // Tirantes reflectantes curvos sobre los hombros
        for (const lado of [-1, 1]) {
            const curvaTirante = new THREE.CatmullRomCurve3([
                new THREE.Vector3(lado * 0.125, 0.28,  0.145),
                new THREE.Vector3(lado * 0.132, 0.45,  0.115),
                new THREE.Vector3(lado * 0.130, 0.52,  0.000),
                new THREE.Vector3(lado * 0.125, 0.44, -0.125),
            ]);
            const tirante = new THREE.Mesh(
                this._G(new THREE.TubeGeometry(curvaTirante, 12, 0.018, 6, false)),
                this._matReflectivo
            );
            this._torso.add(tirante);
        }

        // Respirador industrial de doble filtro + cordón azul + tapones verdes
        const respGrupo = new THREE.Group();
        respGrupo.position.set(0, 0.40, 0.168);
        respGrupo.rotation.x = 0.22;
        this._torso.add(respGrupo);

        const cuerpoResp = new THREE.Mesh(
            this._G(new THREE.CapsuleGeometry(0.040, 0.030, 6, 12)),
            this._matResp
        );
        cuerpoResp.rotation.x = Math.PI / 2;
        respGrupo.add(cuerpoResp);

        const valvula = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.022, 0.024, 0.024, 12)),
            this._matMetalOsc
        );
        valvula.rotation.x = Math.PI / 2;
        valvula.position.z = 0.036;
        respGrupo.add(valvula);

        for (const lado of [-1, 1]) {
            const filtro = new THREE.Mesh(
                this._G(new THREE.CylinderGeometry(0.036, 0.036, 0.038, 14)),
                this._matFiltro
            );
            filtro.rotation.z = Math.PI / 2 - lado * 0.28;
            filtro.rotation.y = lado * 0.35;
            filtro.position.set(lado * 0.056, -0.008, 0.01);
            respGrupo.add(filtro);

            // Cable azul curvo alrededor del cuello hacia los tapones verdes
            const curvaCordon = new THREE.CatmullRomCurve3([
                new THREE.Vector3(lado * 0.055, 0.14, -0.09),
                new THREE.Vector3(lado * 0.085, 0.07, -0.02),
                new THREE.Vector3(lado * 0.095, -0.02, 0.01),
            ]);
            const cordon = new THREE.Mesh(
                this._G(new THREE.TubeGeometry(curvaCordon, 10, 0.005, 6, false)),
                this._matCordonAzul
            );
            respGrupo.add(cordon);

            const tapon = new THREE.Mesh(
                this._G(new THREE.CapsuleGeometry(0.009, 0.018, 4, 8)),
                this._matTaponVerde
            );
            tapon.position.set(lado * 0.095, -0.030, 0.01);
            respGrupo.add(tapon);
        }

        // Cinturón de cuero, hebilla biselada, batería y bolsa lateral
        const cinturon = new THREE.Mesh(
            this._G(new THREE.TorusGeometry(0.188, 0.026, 8, 22)),
            this._matCinturon
        );
        cinturon.rotation.x = Math.PI / 2;
        cinturon.scale.set(1.10, 0.74, 1.0);
        cinturon.position.y = 0.05;
        this._torso.add(cinturon);

        const hebilla = new THREE.Mesh(
            this._G(crearCajaBiselada(0.064, 0.054, 0.016, 0.008, 0.004)),
            this._matMetal
        );
        hebilla.position.set(0, 0.05, 0.148);
        this._torso.add(hebilla);

        // Caja de batería en la cadera izquierda (+X en modelo)
        const bateria = new THREE.Group();
        bateria.position.set(0.215, 0.04, 0.03);
        this._torso.add(bateria);

        const cajaBat = new THREE.Mesh(
            this._G(crearCajaBiselada(0.062, 0.110, 0.088, 0.010, 0.004)),
            this._matFiltro
        );
        cajaBat.castShadow = true;
        bateria.add(cajaBat);

        const tapaBat = new THREE.Mesh(
            this._G(crearCajaBiselada(0.068, 0.022, 0.094, 0.008, 0.003)),
            this._matMetalOsc
        );
        tapaBat.position.y = 0.056;
        bateria.add(tapaBat);

        const borneRojo = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.010, 0.010, 0.020, 8)),
            new THREE.MeshStandardMaterial({ color: 0xb8241c, roughness: 0.45 })
        );
        borneRojo.position.set(0, 0.072, 0.022);
        this._mats.push(borneRojo.material);
        bateria.add(borneRojo);

        // Bolsa de cuero biselada en cadera derecha (-X en modelo)
        const bolsaCadera = new THREE.Mesh(
            this._G(crearCajaBiselada(0.052, 0.090, 0.080, 0.010, 0.004)),
            this._matCinturon
        );
        bolsaCadera.position.set(-0.21, 0.035, 0.02);
        this._torso.add(bolsaCadera);

        // Mochila base con correas + saco de carga expandible
        this._mochilaBase = this._buildMochilaBase();
        this._torso.add(this._mochilaBase);

        this._saco = this._buildSaco();
        this._torso.add(this._saco);

        this._buildCabeza();
        this._buildBrazo('izq',  1);
        this._buildBrazo('der', -1);
    }

    _buildMochilaBase() {
        const mochila = new THREE.Group();
        mochila.position.set(0, 0.28, -0.17);

        const cuerpo = new THREE.Mesh(
            this._G(crearCajaBiselada(0.24, 0.33, 0.10, 0.024, 0.008)),
            this._matMochila
        );
        cuerpo.castShadow = true;
        mochila.add(cuerpo);

        const tapaSup = new THREE.Mesh(
            this._G(new THREE.CapsuleGeometry(0.058, 0.14, 6, 12)),
            this._matCinturon
        );
        tapaSup.rotation.z = Math.PI / 2;
        tapaSup.position.set(0, 0.16, 0);
        mochila.add(tapaSup);

        // Correas curvas sobre los hombros
        for (const lado of [-1, 1]) {
            const curvaCorrea = new THREE.CatmullRomCurve3([
                new THREE.Vector3(lado * 0.105,  0.14,  0.03),
                new THREE.Vector3(lado * 0.112,  0.24,  0.16),
                new THREE.Vector3(lado * 0.110,  0.04,  0.29),
                new THREE.Vector3(lado * 0.105, -0.14,  0.21),
            ]);
            const correa = new THREE.Mesh(
                this._G(new THREE.TubeGeometry(curvaCorrea, 14, 0.018, 6, false)),
                this._matCinturon
            );
            mochila.add(correa);
        }

        // Cable curvo desde la batería hasta la nuca
        const curvaCable = new THREE.CatmullRomCurve3([
            new THREE.Vector3(0.21, -0.18, 0.16),
            new THREE.Vector3(0.16,  0.02, -0.05),
            new THREE.Vector3(0.12,  0.22, -0.02),
            new THREE.Vector3(0.09,  0.35,  0.12),
        ]);
        const cable = new THREE.Mesh(
            this._G(new THREE.TubeGeometry(curvaCable, 14, 0.008, 6, false)),
            this._matCable
        );
        mochila.add(cable);

        return mochila;
    }

    _buildCabeza() {
        this._grupoCabeza = new THREE.Group();
        this._grupoCabeza.position.y = 0.66;
        this._torso.add(this._grupoCabeza);

        // Cráneo esculpido (mandíbula, pómulos y arcada superciliar)
        const craneo = new THREE.Mesh(
            this._G(crearCraneoEsculpido()),
            this._matPiel
        );
        craneo.castShadow = true;
        this._grupoCabeza.add(craneo);

        // Nariz esculpida
        const nariz = new THREE.Mesh(
            this._G(new THREE.CapsuleGeometry(0.014, 0.026, 4, 8)),
            this._matPiel
        );
        nariz.position.set(0, -0.005, 0.120);
        nariz.rotation.x = -0.24;
        this._grupoCabeza.add(nariz);

        // Orejas y cabello oscuro bajo el casco
        const orejas = [];
        for (const lado of [-1, 1]) {
            const oreja = new THREE.Mesh(
                this._G(new THREE.SphereGeometry(0.023, 10, 8)),
                this._matPiel
            );
            oreja.scale.set(0.50, 1.25, 0.85);
            oreja.position.set(lado * 0.110, -0.005, 0.0);
            this._grupoCabeza.add(oreja);
            orejas.push(oreja);
        }

        const cabello = new THREE.Mesh(
            this._G(new THREE.SphereGeometry(0.123, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62)),
            this._matPelo
        );
        cabello.position.set(0, 0.022, -0.018);
        cabello.rotation.x = -0.38;
        this._grupoCabeza.add(cabello);

        // Ojos humanos expresivos y claramente visibles
        this._ojos = [];
        this._pupilas = [];
        for (const lado of [-1, 1]) {
            const ojo = new THREE.Mesh(
                this._G(new THREE.SphereGeometry(0.019, 12, 10)),
                this._matOjo
            );
            ojo.scale.set(1.15, 0.82, 0.72);
            ojo.position.set(lado * 0.041, 0.024, 0.106);

            const pupila = new THREE.Mesh(
                this._G(new THREE.SphereGeometry(0.010, 10, 8)),
                this._matPupila
            );
            pupila.position.set(0, 0, 0.014);
            ojo.add(pupila);
            this._grupoCabeza.add(ojo);
            this._ojos.push(ojo);
            this._pupilas.push(pupila);
        }

        // Cejas pobladas
        const cenos = [];
        for (const lado of [-1, 1]) {
            const ceno = new THREE.Mesh(
                this._G(new THREE.CapsuleGeometry(0.007, 0.032, 4, 8)),
                this._matPelo
            );
            ceno.rotation.z = Math.PI / 2 + lado * 0.14;
            ceno.position.set(lado * 0.042, 0.048, 0.114);
            this._grupoCabeza.add(ceno);
            cenos.push(ceno);
        }

        // Casco marrón elevado ligeramente para despejar rostro, cejas y ojos
        const casco = new THREE.Mesh(
            this._G(new THREE.SphereGeometry(0.146, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.54)),
            this._matCasco
        );
        casco.position.y = 0.068;
        casco.castShadow = true;
        this._grupoCabeza.add(casco);

        const crestaCasco = new THREE.Mesh(
            this._G(crearCajaBiselada(0.030, 0.038, 0.24, 0.010, 0.004)),
            this._matCasco
        );
        crestaCasco.position.set(0, 0.195, -0.004);
        this._grupoCabeza.add(crestaCasco);

        // Ala curva del casco
        const ala = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.168, 0.184, 0.018, 22)),
            this._matCasco
        );
        ala.scale.set(0.95, 1.0, 1.16);
        ala.position.set(0, 0.076, 0.018);
        this._grupoCabeza.add(ala);

        // Barboquejo + mentonera biselada
        const mentonera = new THREE.Mesh(
            this._G(crearCajaBiselada(0.064, 0.032, 0.048, 0.010, 0.004)),
            this._matBarboquejo
        );
        mentonera.position.set(0, -0.122, 0.066);
        this._grupoCabeza.add(mentonera);

        const correasCasco = [];
        for (const lado of [-1, 1]) {
            const curvaBarboquejo = new THREE.CatmullRomCurve3([
                new THREE.Vector3(lado * 0.125,  0.055, 0.01),
                new THREE.Vector3(lado * 0.098, -0.045, 0.048),
                new THREE.Vector3(lado * 0.030, -0.118, 0.066),
            ]);
            const correa = new THREE.Mesh(
                this._G(new THREE.TubeGeometry(curvaBarboquejo, 10, 0.007, 6, false)),
                this._matMetalOsc
            );
            this._grupoCabeza.add(correa);
            correasCasco.push(correa);
        }

        // Lámpara frontal metálica + cable curvo lateral
        const carcasaLamp = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.034, 0.038, 0.054, 16)),
            this._matMetalOsc
        );
        carcasaLamp.rotation.x = Math.PI / 2;
        carcasaLamp.position.set(0, 0.128, 0.146);
        this._grupoCabeza.add(carcasaLamp);

        const lampara = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.027, 0.027, 0.014, 16)),
            this._matLampara
        );
        lampara.rotation.x = Math.PI / 2;
        lampara.position.set(0, 0.128, 0.171);
        this._grupoCabeza.add(lampara);

        const curvaCableCasco = new THREE.CatmullRomCurve3([
            new THREE.Vector3(0.035, 0.128, 0.146),
            new THREE.Vector3(0.126, 0.115, 0.085),
            new THREE.Vector3(0.146, 0.055, -0.020),
            new THREE.Vector3(0.095, -0.075, -0.090),
        ]);
        const cableCasco = new THREE.Mesh(
            this._G(new THREE.TubeGeometry(curvaCableCasco, 12, 0.007, 6, false)),
            this._matCable
        );
        this._grupoCabeza.add(cableCasco);

        // Mallas de cabeza para compatibilidad con setVisibleCabeza
        this._mallasCabeza = [
            craneo, nariz, cabello, ...orejas, ...cenos,
            casco, crestaCasco, ala, mentonera, ...correasCasco,
            carcasaLamp, lampara, cableCasco,
        ];

        // Faro del casco + SpotLight real montada en _grupo (siempre visible=true; se modula intensity)
        this._grupoFaro = new THREE.Group();
        this._grupoFaro.position.set(0, 1.65, -0.18);
        this._grupo.add(this._grupoFaro);

        this._linterna = new THREE.SpotLight(0xFFE8C0, 3.0, LINTERNA_RANGO, LINTERNA_ANGULO, 0.45, 1.0);
        this._intensidadLinterna = 3.0;
        this._linterna.name = `linterna_${this.id}`;
        this._linterna.castShadow = false;
        this._linterna.visible = true;
        this._grupoFaro.add(this._linterna);

        this._targetLinterna = new THREE.Object3D();
        this._targetLinterna.position.set(0, -0.12, -2.5);
        this._grupoFaro.add(this._targetLinterna);
        this._linterna.target = this._targetLinterna;
        this._luces.push(this._linterna);
    }

    _buildBrazo(lado, signo) {
        const hombro = new THREE.Group();
        hombro.position.set(signo * 0.258, 0.465, 0);
        this._torso.add(hombro);

        // Hombro redondeado + bíceps orgánico con CapsuleGeometry
        const deltoides = new THREE.Mesh(
            this._G(new THREE.SphereGeometry(0.072, 14, 12)),
            this._matTraje
        );
        hombro.add(deltoides);

        const biceps = new THREE.Mesh(
            this._G(new THREE.CapsuleGeometry(0.060, 0.15, 6, 14)),
            this._matTraje
        );
        biceps.position.y = -0.135;
        biceps.castShadow = true;
        hombro.add(biceps);

        // Bandera de Bolivia en brazo derecho (-1) o bolsillo biselado en brazo izquierdo (+1)
        if (lado === 'der') {
            const parche = new THREE.Mesh(
                this._G(crearCajaBiselada(0.010, 0.050, 0.066, 0.004, 0.002)),
                this._matBolivia
            );
            parche.position.set(-0.060, -0.10, 0);
            hombro.add(parche);
        } else {
            const bolsilloManga = new THREE.Mesh(
                this._G(crearCajaBiselada(0.018, 0.072, 0.062, 0.008, 0.003)),
                this._matTraje
            );
            bolsilloManga.position.set(0.056, -0.12, 0);
            hombro.add(bolsilloManga);
        }

        // Franja reflectante superior de manga
        const bandaMangaSup = new THREE.Mesh(
            this._G(new THREE.TorusGeometry(0.058, 0.012, 8, 16)),
            this._matReflectivo
        );
        bandaMangaSup.rotation.x = Math.PI / 2;
        bandaMangaSup.position.y = -0.205;
        hombro.add(bandaMangaSup);

        const codo = new THREE.Group();
        codo.position.y = -0.26;
        hombro.add(codo);

        // Antebrazo orgánico (CapsuleGeometry)
        const antebrazo = new THREE.Mesh(
            this._G(new THREE.CapsuleGeometry(0.052, 0.10, 6, 14)),
            this._matTraje
        );
        antebrazo.position.y = -0.085;
        antebrazo.castShadow = true;
        codo.add(antebrazo);

        const bandaMangaInf = new THREE.Mesh(
            this._G(new THREE.TorusGeometry(0.050, 0.011, 8, 16)),
            this._matReflectivo
        );
        bandaMangaInf.rotation.x = Math.PI / 2;
        bandaMangaInf.position.y = -0.115;
        codo.add(bandaMangaInf);

        // Guante orgánico: puño acampanado + palma redondeada + pulgar + dedos
        const punoGuante = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.058, 0.048, 0.085, 14)),
            this._matGuante
        );
        punoGuante.position.y = -0.175;
        codo.add(punoGuante);

        const mano = new THREE.Mesh(
            this._G(new THREE.SphereGeometry(0.044, 12, 10)),
            this._matGuante
        );
        mano.scale.set(0.85, 1.15, 1.0);
        mano.position.set(0, -0.242, 0.01);
        codo.add(mano);

        const pulgar = new THREE.Mesh(
            this._G(new THREE.CapsuleGeometry(0.014, 0.030, 4, 8)),
            this._matGuante
        );
        pulgar.position.set(-signo * 0.032, -0.232, 0.042);
        pulgar.rotation.x = 0.52;
        codo.add(pulgar);

        for (let d = 0; d < 3; d++) {
            const dedo = new THREE.Mesh(
                this._G(new THREE.CapsuleGeometry(0.011, 0.028, 4, 8)),
                this._matGuante
            );
            dedo.position.set(signo * 0.012, -0.268, -0.012 + d * 0.018);
            dedo.rotation.z = signo * 0.45;
            codo.add(dedo);
        }

        if (lado === 'izq') {
            this._brazoIzq = hombro;
            this._codoIzq  = codo;
        } else {
            this._brazoDer = hombro;
            this._codoDer  = codo;

            // Pico minero realista en la mano derecha
            const picoGrupo = new THREE.Group();
            picoGrupo.position.set(0, -0.255, 0.02);
            codo.add(picoGrupo);

            const mango = new THREE.Mesh(
                this._G(new THREE.CylinderGeometry(0.017, 0.020, 0.72, 12)),
                this._matMango
            );
            mango.rotation.x = Math.PI / 2;
            mango.position.z = 0.08;
            mango.castShadow = true;
            picoGrupo.add(mango);

            const collar = new THREE.Mesh(
                this._G(new THREE.CylinderGeometry(0.032, 0.032, 0.075, 12)),
                this._matMetal
            );
            collar.position.z = 0.37;
            picoGrupo.add(collar);

            for (const dir of [-1, 1]) {
                const hoja = new THREE.Mesh(
                    this._G(new THREE.ConeGeometry(0.025, 0.22, 8)),
                    this._matMetal
                );
                hoja.position.set(0, dir * 0.125, 0.35);
                hoja.rotation.z = dir === 1 ? 0 : Math.PI;
                hoja.rotation.x = dir * -0.22;
                picoGrupo.add(hoja);
            }
        }
    }

    _buildPierna(lado, offsetX) {
        const muslo = new THREE.Group();
        muslo.position.set(offsetX, -0.02, 0);
        this._caderas.add(muslo);

        // Muslo orgánico con CapsuleGeometry
        const femur = new THREE.Mesh(
            this._G(new THREE.CapsuleGeometry(0.090, 0.27, 6, 14)),
            this._matPantalon
        );
        femur.position.y = -0.21;
        femur.castShadow = true;
        muslo.add(femur);

        // Bolsillo cargo biselado lateral
        const signo = offsetX < 0 ? -1 : 1;
        const bolsillo = new THREE.Mesh(
            this._G(crearCajaBiselada(0.026, 0.125, 0.100, 0.010, 0.004)),
            this._matPantalon
        );
        bolsillo.position.set(signo * 0.084, -0.22, 0);
        muslo.add(bolsillo);

        const rodilla = new THREE.Group();
        rodilla.position.y = -0.43;
        muslo.add(rodilla);

        // Pantorrilla orgánica + banda reflectante
        const pantorrilla = new THREE.Mesh(
            this._G(new THREE.CapsuleGeometry(0.078, 0.11, 6, 14)),
            this._matPantalon
        );
        pantorrilla.position.y = -0.08;
        pantorrilla.castShadow = true;
        rodilla.add(pantorrilla);

        const bandaPierna = new THREE.Mesh(
            this._G(new THREE.TorusGeometry(0.078, 0.013, 8, 18)),
            this._matReflectivo
        );
        bandaPierna.rotation.x = Math.PI / 2;
        bandaPierna.position.y = -0.105;
        rodilla.add(bandaPierna);

        // Bota de goma húmeda detallada (caña, empeine curvo, puntera y suela dentada)
        const bota = new THREE.Group();
        bota.position.y = -0.37;
        rodilla.add(bota);

        const perfilCana = [
            new THREE.Vector2(0.068, 0.00),
            new THREE.Vector2(0.072, 0.12),
            new THREE.Vector2(0.082, 0.24),
            new THREE.Vector2(0.086, 0.26),
            new THREE.Vector2(0.076, 0.265),
        ];
        const canon = new THREE.Mesh(
            this._G(new THREE.LatheGeometry(perfilCana, 16)),
            this._matBota
        );
        canon.position.y = -0.02;
        canon.castShadow = true;
        bota.add(canon);

        // Empeine curvo (CapsuleGeometry inclinada)
        const empeine = new THREE.Mesh(
            this._G(new THREE.CapsuleGeometry(0.056, 0.115, 6, 12)),
            this._matBota
        );
        empeine.rotation.x = Math.PI / 2 + 0.22;
        empeine.position.set(0, -0.025, 0.065);
        bota.add(empeine);

        // Puntera redondeada
        const puntera = new THREE.Mesh(
            this._G(new THREE.SphereGeometry(0.062, 14, 10)),
            this._matBota
        );
        puntera.position.set(0, -0.036, 0.155);
        puntera.scale.set(0.98, 0.62, 1.15);
        bota.add(puntera);

        // Suela gruesa biselada + tacos dentados
        const suela = new THREE.Mesh(
            this._G(crearCajaBiselada(0.124, 0.024, 0.280, 0.036, 0.005)),
            this._matSuela
        );
        suela.position.set(0, -0.072, 0.062);
        bota.add(suela);

        for (let t = 0; t < 4; t++) {
            const taco = new THREE.Mesh(
                this._G(new THREE.BoxGeometry(0.118, 0.012, 0.026)),
                this._matSuela
            );
            taco.position.set(0, -0.086, -0.04 + t * 0.068);
            bota.add(taco);
        }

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
        saco.position.set(0, 0.26, -0.26);

        const cuerpo = new THREE.Mesh(
            this._G(new THREE.SphereGeometry(0.15, 14, 12)),
            this._matSaco
        );
        cuerpo.scale.set(1.05, 1.15, 0.72);
        cuerpo.position.y = -0.06;
        cuerpo.castShadow = true;
        saco.add(cuerpo);

        const bocaSaco = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.068, 0.088, 0.055, 12)),
            this._matCuerda
        );
        bocaSaco.position.y = 0.10;
        saco.add(bocaSaco);

        const nudo = new THREE.Mesh(
            this._G(new THREE.SphereGeometry(0.032, 8, 6)),
            this._matCuerda
        );
        nudo.position.set(0.06, 0.13, 0);
        saco.add(nudo);

        saco.scale.setScalar(0);
        saco.visible = false;
        return saco;
    }

    // ═══════════════════════════════════════════════════════════════════════
    // API PÚBLICA
    // ═══════════════════════════════════════════════════════════════════════

    /** Cambia el color del mameluco (útil en Modo Duelo por cuadrilla). */
    setColorCuadrilla(hex) {
        this._matTraje.color.setHex(hex);
    }

    /** Sincroniza visibilidad del cuerpo y la intensidad de la linterna sin cambiar light.visible. */
    _sincronizarVisibilidadYLuz() {
        const visibleCuerpo = (this._vivo && !this._escapado && !this._ocultoCap) || this._capturado;
        this._grupo.visible = true;
        if (this._modelo) {
            this._modelo.visible = visibleCuerpo && !this._enFP;
        }
        const encendida = visibleCuerpo && !this._enFP && this._linternaOn;
        if (this._linterna) {
            this._linterna.visible = true;
            this._linterna.intensity = encendida ? this._intensidadLinterna * this._parpadeoFactor : 0;
        }
        if (this._matLampara) {
            this._matLampara.emissiveIntensity = (visibleCuerpo && this._linternaOn) ? 2.3 : 0.05;
        }
    }

    /** Enciende o apaga la linterna sin recompilar shaders. */
    setLinternaEncendida(activa) {
        this._linternaOn = !!activa;
        this._sincronizarVisibilidadYLuz();
    }

    /** Modula temporalmente la intensidad de la linterna (parpadeo por rugido). */
    setParpadeo(factor) {
        this._parpadeoFactor = factor;
        this._sincronizarVisibilidadYLuz();
    }

    /**
     * Actualiza el rig desde los datos de un frame del servidor.
     * @param {Object} m
     * @param {number} tickMs
     */
    actualizarDesdeFrame(m, tickMs) {
        if (!m.vivo || m.escapado) {
            this._vivo     = m.vivo;
            this._escapado = m.escapado;
            this._sincronizarVisibilidadYLuz();
            return;
        }

        this._vivo     = true;
        this._escapado = false;
        this._ocultoCap = false;

        if (m.cuadrilla && m.cuadrilla !== this._cuadrillaActual) {
            this._cuadrillaActual = m.cuadrilla;
            this.setColorCuadrilla(m.cuadrilla === 'b' ? COLOR_CUADRILLA_B : COLOR_CUADRILLA_A);
        }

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

        const dFila = m.fila - (this._prevFila ?? m.fila);
        const dCol  = m.col  - (this._prevCol  ?? m.col);
        const dist  = Math.sqrt(dFila * dFila + dCol * dCol) * 2.0;
        this._distAcum += dist;
        this._moviendo  = dist > 0.01;
        this._prevFila  = m.fila;
        this._prevCol   = m.col;

        this._nivCarga = Math.max(0, Math.min(3,
            typeof m.nivel_carga === 'number' ? m.nivel_carga : 0
        ));

        this._linternaOn = !!m.linterna_on;
        this._sincronizarVisibilidadYLuz();

        if (this._nivCarga > 0) {
            this._saco.visible = true;
            this._saco.scale.setScalar(0.55 + 0.15 * this._nivCarga);
            this._saco.rotation.x = 0.12 * (this._nivCarga / 3);
        } else {
            this._saco.visible = false;
            this._saco.scale.setScalar(0);
        }
    }

    /**
     * Avanza animaciones e interpolación de posición.
     * @param {number} dt - Delta time en segundos
     */
    tick(dt) {
        this._tAnim += dt;
        if (!this._modelo?.visible && !this._enFP) return;
        if (this._capturado) return;

        this._tickInterpolacion(dt);
        this._tickAnimacion(dt);
    }

    /** Punto de vista para la cámara FP */
    get puntoVista() {
        return {
            x: this._grupo.position.x,
            y: this._grupo.position.y + 1.65,
            z: this._grupo.position.z,
        };
    }

    get posicionMundo()      { return this._grupo.position; }
    get estaVivo()           { return this._vivo; }
    get escapado()           { return this._escapado; }
    get capturado()          { return this._capturado; }
    get colorTraje()         { return this._matTraje.color.getHex(); }
    get linternaEncendida()  { return !!this._linternaOn; }
    get intensidadLinterna() { return this._linternaOn ? this._intensidadLinterna * this._parpadeoFactor : 0; }
    get nivelCarga()         { return this._nivCarga; }
    get estaMoviendo()       { return this._interpolando || this._moviendo; }

    /** Marca al minero como atrapado en la animación de captura de El Tío. */
    setCapturado(activo) {
        this._capturado = !!activo;
        if (this._capturado) {
            this._interpolando = false;
            this._moviendo = false;
            this._ocultoCap = false;
        } else {
            this._grupo.scale.setScalar(1);
        }
        this._sincronizarVisibilidadYLuz();
    }

    /** Posiciona y escala al minero directamente (usado por TioRig durante la captura). */
    ponerEnMundo(x, y, z, yaw, esc = 1) {
        this._grupo.position.set(x, y, z);
        this._grupo.rotation.y = yaw;
        this._grupo.scale.setScalar(esc);
    }

    /** Oculta al minero al ser devorado en la animación de captura. */
    ocultar() {
        this._ocultoCap = true;
        this._grupo.scale.setScalar(1);
        this._sincronizarVisibilidadYLuz();
    }

    /**
     * Orienta los ojos del minero hacia la posición del Tío.
     * @param {{x:number, z:number}|null} posTio
     */
    mirarAlTio(posTio) {
        if (!posTio || !this._ojos.length) return;
        this._dirTio.set(posTio.x - this._grupo.position.x, 0, posTio.z - this._grupo.position.z);
        const dist = this._dirTio.length();
        if (dist < 0.1) return;
        this._dirTio.divideScalar(dist);
        const factor = Math.min(0.008, 12 / Math.max(dist, 1) * 0.008);
        this._pupilas.forEach(p => {
            p.position.set(-this._dirTio.x * factor, this._dirTio.z * factor, 0.014);
        });
    }

    /** Oculta/muestra todo el cuerpo en tercera persona cuando este minero está en FP. */
    setVistaPrimeraPersona(activa) {
        this._enFP = !!activa;
        this._sincronizarVisibilidadYLuz();
    }

    /** Oculta/muestra las mallas de cabeza y ojos para cámara FP sin apagar la linterna. */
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

    // ═══════════════════════════════════════════════════════════════════════
    // PRIVADOS — TICK
    // ═══════════════════════════════════════════════════════════════════════

    _tickInterpolacion(dt) {
        let diff = this._targetYaw - this._grupo.rotation.y;
        while (diff >  Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this._grupo.rotation.y += diff * Math.min(1, dt * 12);

        if (!this._interpolando) return;
        this._tInterp += dt;
        const alpha = this._durInterp > 0
            ? Math.min(this._tInterp / this._durInterp, 1.0)
            : 1.0;

        this._posWork.lerpVectors(this._prevPos, this._targetPos, alpha);
        this._grupo.position.copy(this._posWork);

        if (alpha >= 1.0) this._interpolando = false;
    }

    _tickAnimacion(dt) {
        const niv = this._nivCarga;

        const targetBlend = this._moviendo ? 1 : 0;
        this._blendCaminar += (targetBlend - this._blendCaminar) * Math.min(1, dt * 6);

        const longZancada = niv === 0 ? LONG_ZANCADA_LIGERO
            : niv <= 2 ? LONG_ZANCADA_PESADO
            : LONG_ZANCADA_AVARICIOSO;

        if (this._moviendo) {
            const velEfectiva = longZancada * (1 / Math.max(this._durInterp, 0.001));
            this._fase = (this._fase + velEfectiva * dt * (Math.PI * 2)) % (Math.PI * 2);
        }

        const ampMuslo = THREE.MathUtils.lerp(BALANCEO_MUSLO[0], BALANCEO_MUSLO[niv], this._blendCaminar);
        const ampBrazo = THREE.MathUtils.lerp(THREE.MathUtils.degToRad(24), THREE.MathUtils.degToRad(12), niv / 3);

        const sinFase = Math.sin(this._fase);
        const blend   = this._blendCaminar;

        // Piernas: postura natural en guardia (rodillas semiflexionadas, pies abiertos) mezclada con caminata
        const idleMuslo = -0.14;
        const idleRodilla = 0.26;
        this._musloIzq.rotation.x = THREE.MathUtils.lerp(idleMuslo, sinFase * ampMuslo, blend);
        this._musloDer.rotation.x = THREE.MathUtils.lerp(idleMuslo * 0.85, -sinFase * ampMuslo, blend);
        this._musloIzq.rotation.z = THREE.MathUtils.lerp(-0.045, 0, blend);
        this._musloDer.rotation.z = THREE.MathUtils.lerp( 0.045, 0, blend);

        const flexWalk = THREE.MathUtils.degToRad(28);
        this._pantorrillaIzq.rotation.x = THREE.MathUtils.lerp(
            idleRodilla,
            Math.max(0, -Math.sin(this._fase + 0.4)) * flexWalk,
            blend
        );
        this._pantorrillaDer.rotation.x = THREE.MathUtils.lerp(
            idleRodilla * 0.9,
            Math.max(0, -Math.sin(this._fase + 0.4 + Math.PI)) * flexWalk,
            blend
        );

        // Pies ligeramente abiertos en guardia y nivelados con el suelo
        this._botaIzq.rotation.x = THREE.MathUtils.lerp(-0.11, 0, blend);
        this._botaDer.rotation.x = THREE.MathUtils.lerp(-0.10, 0, blend);
        this._botaIzq.rotation.y = THREE.MathUtils.lerp(-0.12, 0, blend);
        this._botaDer.rotation.y = THREE.MathUtils.lerp( 0.14, 0, blend);

        // Brazos: izquierdo relajado con codo doblado, derecho en guardia sosteniendo pico
        this._brazoIzq.rotation.x = THREE.MathUtils.lerp( 0.06, -sinFase * ampBrazo, blend);
        this._brazoIzq.rotation.z = THREE.MathUtils.lerp( 0.09,  0.04, blend);
        this._brazoDer.rotation.x = THREE.MathUtils.lerp(-0.28,  sinFase * ampBrazo * (niv >= 2 ? 0.3 : 1), blend);
        this._brazoDer.rotation.z = THREE.MathUtils.lerp(-0.08, -0.04, blend);

        this._codoIzq.rotation.x = THREE.MathUtils.lerp(-0.36, -0.42, blend);
        this._codoDer.rotation.x = THREE.MathUtils.lerp(-0.68, -0.48, blend);

        // Rebote vertical de caderas
        const reboteAmp = niv === 0 ? 0.03 : 0.055;
        this._caderas.position.y = H_CADERAS + Math.abs(Math.cos(this._fase)) * reboteAmp * blend;

        // Balanceo lateral e inclinación natural hacia adelante + carga
        this._torso.rotation.z = Math.sin(this._fase) * THREE.MathUtils.degToRad(3) * blend;
        const inclinObj = 0.09 + INCLINACION_CARGA[niv];
        this._torso.rotation.x += (inclinObj - this._torso.rotation.x) * Math.min(1, dt * 4);

        // Idle: respiración y parpadeo
        if (!this._moviendo) {
            this._torso.position.y = 0.09 + Math.sin(this._tAnim * 2.2) * 0.010;
            const blink = (this._tAnim % 3.7) < 0.12 ? 0.15 : 1.0;
            this._ojos.forEach(o => { o.scale.y = blink; });
        } else {
            this._torso.position.y = 0.09;
            this._ojos.forEach(o => { o.scale.y = 1.0; });
        }

        // Resorte de linterna
        const springK = 12, damping = 0.7;
        const acX = -springK * this._linternaOfs.x;
        const acY = -springK * this._linternaOfs.y;
        this._linternaVel.x += (acX - damping * this._linternaVel.x) * dt;
        this._linternaVel.y += (acY - damping * this._linternaVel.y) * dt;
        this._linternaOfs.x += this._linternaVel.x * dt;
        this._linternaOfs.y += this._linternaVel.y * dt;

        if (this._moviendo && Math.abs(Math.sin(this._fase)) < 0.05) {
            this._linternaVel.y += 0.4 * (niv + 1);
        }
        this._grupoFaro.rotation.x = this._linternaOfs.y * 0.08;
        this._grupoFaro.rotation.z = this._linternaOfs.x * 0.05;

        if (this._linterna.visible && this._linterna.intensity !== this._intensidadLinterna) {
            this._linterna.intensity += (this._intensidadLinterna - this._linterna.intensity) * Math.min(dt * 8, 1);
        }
    }
}
