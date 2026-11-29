/**
 * minero_rig.js — Rig completo de minero boliviano procedural (Three.js r160)
 *
 * Combina el diseño detallado (casco con banda, visera, cinturón con piqueta,
 * peto de overol, botas, saco con nudo) con el sistema de animación por
 * distancia, interpolación de frames, resorte de linterna y cámara FP.
 *
 * Jerarquía de pivotes:
 *   _grupo (raíz, y=0 en el suelo, frente hacia -Z)
 *   └─ _modelo (rotado π en Y para alinear +Z del modelo con -Z de cámara FP)
 *      └─ _caderas (y=0.95)
 *         ├─ _torso
 *         │   ├─ _grupoCabeza → casco, visera, lámpara, SpotLight, ojos + pupilas
 *         │   ├─ _brazoIzq (hombro -> codo -> mano)
 *         │   ├─ _brazoDer (hombro -> codo -> mano + pico minero)
 *         │   └─ _saco (escala 0..3 con la carga)
 *         ├─ _musloIzq → _pantorrillaIzq → _botaIzq
 *         └─ _musloDer → _pantorrillaDer → _botaDer
 */

import * as THREE from 'three';
import { celdaAPos } from '/js/world/mina_3d.js';

// ── Colores por id / cuadrilla ────────────────────────────────────────────
const COLORES_MINERO = [0x3B5B7A, 0x38BDF8, 0xFB923C, 0xA78BFA];
const COLOR_CUADRILLA_A = 0x38BDF8;
const COLOR_CUADRILLA_B = 0xFB923C;

// ── Proporciones del cuerpo ────────────────────────────────────────────────
const H_CADERAS = 0.95; // m desde el suelo

// ── Parámetros de animación ────────────────────────────────────────────────
const LONG_ZANCADA_LIGERO     = 1.1;
const LONG_ZANCADA_PESADO     = 0.8;
const LONG_ZANCADA_AVARICIOSO = 0.6;

const INCLINACION_CARGA = [0, 8, 20, 35].map(g => THREE.MathUtils.degToRad(g));
const BALANCEO_MUSLO    = [35, 28, 22, 18].map(g => THREE.MathUtils.degToRad(g));

const LINTERNA_RANGO  = 16.0;
const LINTERNA_ANGULO = Math.PI / 4.8; // ~38° — guía principal en oscuridad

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

        // ── Estado de interpolación de posición y orientación ───────────────
        this._prevPos      = new THREE.Vector3();
        this._targetPos    = new THREE.Vector3();
        this._tInterp      = 0;
        this._durInterp    = 0;
        this._interpolando = false;
        this._posWork      = new THREE.Vector3();
        this._targetYaw    = 0;

        // ── Estado de animación de caminar ────────────────────────────────
        this._fase         = 0;
        this._distAcum     = 0;
        this._nivCarga     = 0;
        this._moviendo     = false;
        this._tAnim        = 0;
        this._blendCaminar = 0;

        // ── Resorte para la linterna ──────────────────────────────────────
        this._linternaVel = new THREE.Vector3();
        this._linternaOfs = new THREE.Vector3();

        // ── Materiales compartidos ────────────────────────────────────────
        const M = (params) => {
            const m = new THREE.MeshStandardMaterial(params);
            this._mats.push(m);
            return m;
        };
        this._matPiel       = M({ color: 0xb98a63, roughness: 0.85 });
        this._matTraje      = M({ color: this._color, roughness: 0.85, metalness: 0.05 });
        this._matCamisa     = M({ color: 0x6e6a5e, roughness: 0.95 });
        this._matBota       = M({ color: 0x2b2118, roughness: 0.75 });
        this._matCasco      = M({ color: 0xf5a623, roughness: 0.35, metalness: 0.15 });
        this._matCascoBanda = M({ color: 0xd97b1c, roughness: 0.5 });
        this._matMetal      = M({ color: 0x8a8f96, roughness: 0.3, metalness: 0.8 });
        this._matCinturon   = M({ color: 0x4a3018, roughness: 0.8 });
        this._matOjo        = M({ color: 0xf2f2f2, roughness: 0.4 });
        this._matPupila     = M({ color: 0x1a1a1a, roughness: 0.2 });
        this._matSaco       = M({ color: 0x7a6242, roughness: 0.95 });
        this._matCuerda     = M({ color: 0x54401f, roughness: 0.9 });
        this._matMango      = M({ color: 0x6b4423, roughness: 0.9 });
        this._matLampara    = M({ color: 0xfff2c0, emissive: 0xffe9a0, emissiveIntensity: 2.2 });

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

        const pelvis = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.34, 0.16, 0.22)), this._matTraje);
        pelvis.position.y = 0.02;
        pelvis.castShadow = true;
        this._caderas.add(pelvis);

        this._buildTorso();
        this._buildPierna('izq', -0.11);
        this._buildPierna('der',  0.11);
    }

    _buildTorso() {
        this._torso = new THREE.Group();
        this._torso.position.y = 0.10;
        this._caderas.add(this._torso);

        const pecho = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.42, 0.50, 0.26)), this._matCamisa);
        pecho.position.y = 0.30;
        pecho.castShadow = true;
        this._torso.add(pecho);

        // Peto del overol (pechera + tirantes)
        const peto = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.30, 0.30, 0.03)), this._matTraje);
        peto.position.set(0, 0.28, 0.135);
        this._torso.add(peto);

        const tiranteI = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.07, 0.34, 0.025)), this._matTraje);
        tiranteI.position.set(-0.13, 0.46, 0.135);
        tiranteI.rotation.x = -0.12;
        this._torso.add(tiranteI);

        const tiranteD = tiranteI.clone();
        tiranteD.position.x = 0.13;
        this._torso.add(tiranteD);

        // Cinturón + hebilla + piqueta + lámpara de cintura
        const cinturon = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.20, 0.21, 0.06, 10)), this._matCinturon);
        cinturon.scale.z = 0.62;
        cinturon.position.y = 0.06;
        this._torso.add(cinturon);

        const hebilla = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.07, 0.05, 0.02)), this._matMetal);
        hebilla.position.set(0, 0.06, 0.14);
        this._torso.add(hebilla);

        const piqueta = new THREE.Group();
        const mango = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.012, 0.012, 0.20, 6)), this._matCuerda);
        const punta = new THREE.Mesh(this._G(new THREE.ConeGeometry(0.03, 0.09, 4)), this._matMetal);
        punta.position.y = 0.14;
        punta.rotation.y = Math.PI / 4;
        piqueta.add(mango, punta);
        piqueta.position.set(0.19, 0.0, -0.05);
        piqueta.rotation.z = 0.35;
        this._torso.add(piqueta);

        const lamparaCinturon = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.05, 0.07, 0.03)), this._matCasco);
        lamparaCinturon.position.set(-0.18, 0.05, 0.10);
        this._torso.add(lamparaCinturon);

        // Saco de botín en la espalda (-Z en espacio local del modelo)
        this._saco = this._buildSaco();
        this._torso.add(this._saco);

        this._buildCabeza();
        this._buildBrazo('izq', -1);
        this._buildBrazo('der',  1);
    }

    _buildCabeza() {
        this._grupoCabeza = new THREE.Group();
        this._grupoCabeza.position.y = 0.62;
        this._torso.add(this._grupoCabeza);

        const craneo = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.14, 14, 10)), this._matPiel);
        craneo.castShadow = true;
        this._grupoCabeza.add(craneo);

        const nariz = new THREE.Mesh(this._G(new THREE.ConeGeometry(0.025, 0.06, 8)), this._matPiel);
        nariz.position.set(0, -0.01, 0.14);
        nariz.rotation.x = Math.PI / 2;
        this._grupoCabeza.add(nariz);

        const barbilla = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.05, 10, 8)), this._matPiel);
        barbilla.position.set(0, -0.10, 0.06);
        this._grupoCabeza.add(barbilla);

        // Ojos con pupilas
        this._ojos = [];
        this._pupilas = [];
        for (const lado of [-1, 1]) {
            const ojo = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.032, 10, 8)), this._matOjo);
            ojo.position.set(lado * 0.055, 0.02, 0.115);
            const pupila = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.014, 8, 6)), this._matPupila);
            pupila.position.set(0, 0, 0.024);
            ojo.add(pupila);
            this._grupoCabeza.add(ojo);
            this._ojos.push(ojo);
            this._pupilas.push(pupila);
        }

        // Ceños
        const cenos = [];
        for (const lado of [-1, 1]) {
            const ceno = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.055, 0.012, 0.015)), this._matPupila);
            ceno.position.set(lado * 0.055, 0.075, 0.12);
            ceno.rotation.z = lado * 0.25;
            this._grupoCabeza.add(ceno);
            cenos.push(ceno);
        }

        // Casco minero con visera y banda
        const casco = new THREE.Mesh(
            this._G(new THREE.SphereGeometry(0.155, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55)),
            this._matCasco
        );
        casco.position.y = 0.035;
        casco.castShadow = true;
        this._grupoCabeza.add(casco);

        const visera = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.185, 0.19, 0.025, 14, 1, false, -Math.PI / 2.6, Math.PI / 1.3)),
            this._matCasco
        );
        visera.position.set(0, 0.055, 0.01);
        this._grupoCabeza.add(visera);

        const cascoBanda = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.158, 0.158, 0.045, 14, 1, true)),
            this._matCascoBanda
        );
        cascoBanda.position.y = 0.02;
        this._grupoCabeza.add(cascoBanda);

        // Lámpara frontal visible
        const lampara = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.035, 0.045, 0.05, 10)),
            this._matLampara
        );
        lampara.position.set(0, 0.07, 0.16);
        lampara.rotation.x = Math.PI / 2 - 0.35;
        this._grupoCabeza.add(lampara);

        // Mallas de cabeza para ocultar en cámara FP sin apagar la linterna
        this._mallasCabeza = [craneo, nariz, barbilla, casco, visera, cascoBanda, lampara, ...cenos];

        // Faro del casco + SpotLight real
        this._grupoFaro = new THREE.Group();
        this._grupoFaro.position.set(0, 0.07, 0.16);
        this._grupoCabeza.add(this._grupoFaro);

        this._linterna = new THREE.SpotLight(0xFFE8C0, 3.8, LINTERNA_RANGO, LINTERNA_ANGULO, 0.45, 1.0);
        this._intensidadLinterna = 3.8;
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
        hombro.position.set(signo * 0.24, 0.50, 0);
        this._torso.add(hombro);

        const biceps = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.045, 0.04, 0.28, 8)), this._matCamisa);
        biceps.position.y = -0.14;
        biceps.castShadow = true;
        hombro.add(biceps);

        const codo = new THREE.Group();
        codo.position.y = -0.28;
        hombro.add(codo);

        const antebrazo = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.038, 0.034, 0.26, 8)), this._matPiel);
        antebrazo.position.y = -0.13;
        codo.add(antebrazo);

        const mano = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.045, 8, 6)), this._matPiel);
        mano.position.y = -0.28;
        mano.scale.set(0.9, 1.2, 0.9);
        codo.add(mano);

        if (lado === 'izq') {
            this._brazoIzq = hombro;
            this._codoIzq  = codo;
        } else {
            this._brazoDer = hombro;
            this._codoDer  = codo;
            // Pico minero en la mano derecha
            const mango = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.018, 0.018, 0.56, 6)), this._matMango);
            mango.rotation.x = Math.PI / 2;
            mango.position.set(0, -0.28, 0.18);
            codo.add(mango);

            const cabezaPico = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.36, 0.045, 0.045)), this._matMetal);
            cabezaPico.position.set(0, -0.28, 0.44);
            codo.add(cabezaPico);
        }
    }

    _buildPierna(lado, offsetX) {
        const muslo = new THREE.Group();
        muslo.position.set(offsetX, -0.03, 0);
        this._caderas.add(muslo);

        const femur = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.075, 0.065, 0.40, 8)), this._matTraje);
        femur.position.y = -0.20;
        femur.castShadow = true;
        muslo.add(femur);

        const rodilla = new THREE.Group();
        rodilla.position.y = -0.42;
        muslo.add(rodilla);

        const pantorrilla = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.06, 0.055, 0.36, 8)), this._matTraje);
        pantorrilla.position.y = -0.18;
        pantorrilla.castShadow = true;
        rodilla.add(pantorrilla);

        const bota = new THREE.Group();
        bota.position.y = -0.38;
        rodilla.add(bota);

        const canon = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.075, 0.085, 0.14, 10)), this._matBota);
        canon.position.y = -0.02;
        bota.add(canon);

        const pie = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.11, 0.09, 0.24)), this._matBota);
        pie.position.set(0, -0.075, 0.05);
        bota.add(pie);

        const puntera = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.06, 8, 6)), this._matBota);
        puntera.position.set(0, -0.08, 0.16);
        puntera.scale.set(0.9, 0.7, 1.0);
        bota.add(puntera);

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
        saco.position.set(0, 0.28, -0.20);

        const cuerpo = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.16, 10, 8)), this._matSaco);
        cuerpo.scale.set(1.0, 1.15, 0.75);
        cuerpo.position.y = -0.10;
        cuerpo.castShadow = true;
        saco.add(cuerpo);

        const bocaSaco = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.075, 0.095, 0.06, 8)), this._matCuerda);
        bocaSaco.position.y = 0.08;
        saco.add(bocaSaco);

        const nudo = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.035, 6, 6)), this._matCuerda);
        nudo.position.set(0.07, 0.11, 0);
        saco.add(nudo);

        saco.scale.setScalar(0);
        saco.visible = false;
        return saco;
    }

    // ══════════════════════════════════════════════════════════════════════
    // API PÚBLICA
    // ══════════════════════════════════════════════════════════════════════

    /** Cambia el color del overol (útil en Modo Duelo por cuadrilla). */
    setColorCuadrilla(hex) {
        this._matTraje.color.setHex(hex);
    }

    /**
     * Actualiza el rig desde los datos de un frame del servidor.
     * @param {Object} m
     * @param {number} tickMs
     */
    actualizarDesdeFrame(m, tickMs) {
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

        const dFila = m.fila - (this._prevFila ?? m.fila);
        const dCol  = m.col  - (this._prevCol  ?? m.col);
        const dist  = Math.sqrt(dFila * dFila + dCol * dCol) * 2.0;
        this._distAcum += dist;
        this._moviendo  = dist > 0.01;
        this._prevFila  = m.fila;
        this._prevCol   = m.col;

        // Nivel de carga
        this._nivCarga = Math.max(0, Math.min(3,
            typeof m.nivel_carga === 'number' ? m.nivel_carga : 0
        ));

        // Linterna
        this._linterna.visible = !!m.linterna_on;

        // Saco de botín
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
        if (!this._grupo.visible) return;

        this._tickInterpolacion(dt);
        this._tickAnimacion(dt);
    }

    /** Punto de vista para la cámara FP */
    get puntoVista() {
        return {
            x: this._grupo.position.x,
            y: this._grupo.position.y + 1.67,
            z: this._grupo.position.z,
        };
    }

    get posicionMundo()      { return this._grupo.position; }
    get estaVivo()           { return this._vivo; }
    get escapado()           { return this._escapado; }
    get colorTraje()         { return this._matTraje.color.getHex(); }
    get linternaEncendida()  { return this._linterna ? this._linterna.visible : false; }
    get intensidadLinterna() { return this._linterna ? this._linterna.intensity : 0; }
    get nivelCarga()         { return this._nivCarga; }
    get estaMoviendo()       { return this._interpolando || this._moviendo; }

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
        const factor = Math.min(0.012, 12 / Math.max(dist, 1) * 0.012);
        this._pupilas.forEach(p => {
            p.position.set(-this._dirTio.x * factor, this._dirTio.z * factor, 0.024);
        });
    }

    /** Oculta/muestra todo el cuerpo en tercera persona cuando este minero está en FP. */
    setVistaPrimeraPersona(activa) {
        if (this._modelo) this._modelo.visible = !activa;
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
        for (const l of this._luces) l.dispose();
        this._geoms.length = 0;
        this._mats.length  = 0;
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
        const ampBrazo = THREE.MathUtils.lerp(THREE.MathUtils.degToRad(25), THREE.MathUtils.degToRad(12), niv / 3);

        const sinFase = Math.sin(this._fase);
        const blend   = this._blendCaminar;

        // Piernas
        this._musloIzq.rotation.x =  sinFase * ampMuslo * blend;
        this._musloDer.rotation.x = -sinFase * ampMuslo * blend;

        const flex = THREE.MathUtils.degToRad(28) * blend;
        this._pantorrillaIzq.rotation.x = Math.max(0, -Math.sin(this._fase + 0.4)) * flex;
        this._pantorrillaDer.rotation.x = Math.max(0, -Math.sin(this._fase + 0.4 + Math.PI)) * flex;

        // Brazos en contrafase
        this._brazoIzq.rotation.x = -sinFase * ampBrazo * blend;
        this._brazoDer.rotation.x =  sinFase * ampBrazo * blend;
        if (niv >= 2) this._brazoDer.rotation.x *= 0.3;
        this._codoIzq.rotation.x = THREE.MathUtils.lerp(-0.15, -0.4, blend);
        this._codoDer.rotation.x = THREE.MathUtils.lerp(-0.15, -0.4, blend);

        // Rebote vertical de caderas
        const reboteAmp = niv === 0 ? 0.03 : 0.06;
        this._caderas.position.y = H_CADERAS + Math.abs(Math.cos(this._fase)) * reboteAmp * blend;

        // Balanceo lateral e inclinación por carga
        this._torso.rotation.z = Math.sin(this._fase) * THREE.MathUtils.degToRad(3) * blend;
        const inclinObj = INCLINACION_CARGA[niv];
        this._torso.rotation.x += (inclinObj - this._torso.rotation.x) * Math.min(1, dt * 4);

        // Idle: respiración y parpadeo
        if (!this._moviendo) {
            this._torso.position.y = 0.10 + Math.sin(this._tAnim * 2.2) * 0.012;
            const blink = (this._tAnim % 3.7) < 0.12 ? 0.15 : 1.0;
            this._ojos.forEach(o => { o.scale.y = blink; });
        } else {
            this._torso.position.y = 0.10;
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
