/**
 * tio_rig.js — El Tío de la Mina / Supay: demonio gigante 3.6 m (Three.js r160)
 *
 * Combina el diseño detallado (musculatura, joroba, piernas digitígradas con
 * pezuña bífida, brazos con garras, barba, colmillos, cuernos retorcidos, puro
 * con brasa, capa rasgada LatheGeometry y cola articulada) con la interpolación
 * de frames, animaciones FSM (0=PATRULLANDO, 1=ALERTADO, 2=PERSIGUIENDO) y
 * sistema de terror (intensidadTerror + aura).
 *
 * Presupuesto de polígonos: ~4.000 triángulos (límite ≤ 30.000).
 */

import * as THREE from 'three';
import { celdaAPos } from '/js/world/mina_3d.js';

const H_CADERAS = 2.05;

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

        // ── Interpolación de posición y orientación ───────────────────────
        this._prevPos      = new THREE.Vector3();
        this._targetPos    = new THREE.Vector3();
        this._tInterp      = 0;
        this._durInterp    = 0;
        this._interpolando = false;
        this._posWork      = new THREE.Vector3();
        this._targetYaw    = 0;

        // ── Estado de animación y terror ──────────────────────────────────
        this._modo     = 0;   // 0=PATRULLANDO, 1=ALERTADO, 2=PERSIGUIENDO
        this._tAnim    = 0;
        this._fase     = 0;
        this._terror   = 0;
        this._destello = 0;

        // ── Materiales ────────────────────────────────────────────────────
        const M = (params) => {
            const m = new THREE.MeshStandardMaterial(params);
            this._mats.push(m);
            return m;
        };
        this._mPiel    = M({ color: 0x6e2f1d, roughness: 0.65, emissive: 0x1a0000, emissiveIntensity: 0.12 });
        this._mPielOsc = M({ color: 0x4a1f14, roughness: 0.70 });
        this._mMusculo = M({ color: 0x8a3b24, roughness: 0.55 });
        this._mCapa    = M({ color: 0x1c1410, roughness: 0.95, side: THREE.DoubleSide });
        this._mCuerno  = M({ color: 0x2e2620, roughness: 0.40 });
        this._mGarra   = M({ color: 0x1a1512, roughness: 0.35 });
        this._mBarba   = M({ color: 0x241812, roughness: 0.90 });
        this._mOjo     = M({ color: 0x330000, emissive: 0xff1a00, emissiveIntensity: 3.0 });
        this._mBrasa   = M({ color: 0xff6a00, emissive: 0xff5500, emissiveIntensity: 2.5 });
        this._mCeniza  = M({ color: 0x3a3a3a, roughness: 0.90 });
        this._mDiente  = M({ color: 0xd8cfc0, roughness: 0.30 });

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
        // Caderas
        this._caderas = new THREE.Group();
        this._caderas.position.y = H_CADERAS;
        this._modelo.add(this._caderas);

        const pelvis = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.85, 0.45, 0.55)), this._mPielOsc);
        pelvis.castShadow = true;
        this._caderas.add(pelvis);

        this._buildPiernas();
        this._buildColumnaYTorso();
        this._buildBrazos();
        this._buildCabeza();
        this._buildCapa();
        this._buildCola();
    }

    _buildPiernas() {
        this._piernas = {};
        for (const [key, lado] of [['I', -1], ['D', 1]]) {
            const muslo = new THREE.Group();
            muslo.position.set(lado * 0.42, -0.10, -0.05);
            this._caderas.add(muslo);

            const femur = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.22, 0.17, 0.95, 10)), this._mPiel);
            femur.position.y = -0.45;
            femur.rotation.x = 0.5;
            femur.castShadow = true;
            muslo.add(femur);

            const musloMus = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.24, 10, 8)), this._mMusculo);
            musloMus.position.set(0, -0.25, 0.10);
            muslo.add(musloMus);

            const corvejon = new THREE.Group();
            corvejon.position.set(0, -0.82, -0.42);
            muslo.add(corvejon);

            const bolaCorvejon = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.16, 10, 8)), this._mPielOsc);
            corvejon.add(bolaCorvejon);

            const tarso = new THREE.Group();
            tarso.position.set(0, -0.05, 0.02);
            corvejon.add(tarso);

            const canonTarso = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.11, 0.14, 0.75, 8)), this._mPiel);
            canonTarso.position.y = -0.35;
            canonTarso.castShadow = true;
            tarso.add(canonTarso);

            const pezuna = new THREE.Group();
            pezuna.position.y = -0.72;
            tarso.add(pezuna);

            for (const d of [-1, 1]) {
                const casco = new THREE.Mesh(this._G(new THREE.ConeGeometry(0.10, 0.38, 8)), this._mGarra);
                casco.position.set(d * 0.09, -0.10, 0.12);
                casco.rotation.x = 1.85;
                casco.rotation.z = d * 0.15;
                pezuna.add(casco);
            }

            this._piernas[key] = { muslo, corvejon, tarso, pezuna };
        }
    }

    _buildColumnaYTorso() {
        this._columna = new THREE.Group();
        this._columna.position.y = 0.10;
        this._caderas.add(this._columna);

        const abdomen = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.34, 0.44, 0.55, 10)), this._mPielOsc);
        abdomen.position.set(0, 0.25, 0.08);
        abdomen.rotation.x = 0.35;
        abdomen.castShadow = true;
        this._columna.add(abdomen);

        this._torso = new THREE.Group();
        this._torso.position.set(0, 0.52, 0.28);
        this._columna.add(this._torso);

        const tronco = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.55, 0.36, 1.05, 12)), this._mPiel);
        tronco.position.y = 0.45;
        tronco.castShadow = true;
        this._torso.add(tronco);

        // Joroba
        const joroba = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.42, 12, 10)), this._mPielOsc);
        joroba.position.set(0, 0.85, -0.35);
        joroba.scale.set(1.15, 0.85, 0.9);
        this._torso.add(joroba);

        // Musculatura pectoral y abdominal
        for (const lado of [-1, 1]) {
            const pectoral = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.22, 10, 8)), this._mMusculo);
            pectoral.position.set(lado * 0.24, 0.62, 0.38);
            pectoral.scale.set(1.0, 0.75, 0.55);
            this._torso.add(pectoral);
        }
        for (let i = 0; i < 3; i++) {
            for (const lado of [-1, 1]) {
                const ab = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.16, 0.11, 0.06)), this._mMusculo);
                ab.position.set(lado * 0.11, 0.34 - i * 0.16, 0.38);
                this._torso.add(ab);
            }
        }
    }

    _buildBrazos() {
        this._brazos = {};
        for (const [key, lado] of [['I', -1], ['D', 1]]) {
            const hombro = new THREE.Group();
            hombro.position.set(lado * 0.62, 0.82, 0.05);
            this._torso.add(hombro);

            const deltoides = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.24, 10, 8)), this._mMusculo);
            hombro.add(deltoides);

            const biceps = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.14, 0.11, 0.75, 8)), this._mPiel);
            biceps.position.y = -0.40;
            biceps.castShadow = true;
            hombro.add(biceps);

            const codo = new THREE.Group();
            codo.position.y = -0.78;
            hombro.add(codo);

            const antebrazo = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.10, 0.08, 0.70, 8)), this._mPielOsc);
            antebrazo.position.y = -0.35;
            antebrazo.castShadow = true;
            codo.add(antebrazo);

            const mano = new THREE.Group();
            mano.position.y = -0.72;
            codo.add(mano);

            const palma = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.16, 0.22, 0.06)), this._mPielOsc);
            mano.add(palma);

            for (let d = 0; d < 3; d++) {
                const garra = new THREE.Mesh(this._G(new THREE.ConeGeometry(0.03, 0.22, 6)), this._mGarra);
                garra.position.set((d - 1) * 0.055, -0.18, 0);
                garra.rotation.x = Math.PI;
                mano.add(garra);
            }

            this._brazos[key] = { hombro, codo, mano };
        }
    }

    _buildCabeza() {
        this._cabeza = new THREE.Group();
        this._cabeza.position.set(0, 1.12, 0.18);
        this._torso.add(this._cabeza);

        const craneo = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.32, 14, 10)), this._mPiel);
        craneo.scale.set(1.0, 1.15, 1.05);
        craneo.castShadow = true;
        this._cabeza.add(craneo);

        // Mandíbula articulada (se abre al rugir/alertar)
        this._mandibula = new THREE.Group();
        this._mandibula.position.set(0, -0.22, 0.12);
        this._cabeza.add(this._mandibula);

        const mandibulaMesh = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.30, 0.14, 0.22)), this._mPielOsc);
        this._mandibula.add(mandibulaMesh);

        const menton = new THREE.Mesh(this._G(new THREE.ConeGeometry(0.10, 0.16, 6)), this._mPielOsc);
        menton.position.set(0, -0.10, 0.06);
        menton.rotation.x = Math.PI;
        this._mandibula.add(menton);

        // Barba / chiva puntiaguda adjunta a la mandíbula
        this._barba = new THREE.Group();
        this._barba.position.set(0, -0.08, 0.08);
        this._mandibula.add(this._barba);

        const mechonCentral = new THREE.Mesh(this._G(new THREE.ConeGeometry(0.10, 0.42, 8)), this._mBarba);
        mechonCentral.position.y = -0.18;
        mechonCentral.rotation.x = 0.15;
        this._barba.add(mechonCentral);

        for (const lado of [-1, 1]) {
            const mechon = new THREE.Mesh(this._G(new THREE.ConeGeometry(0.07, 0.30, 6)), this._mBarba);
            mechon.position.set(lado * 0.14, -0.10, 0.02);
            mechon.rotation.z = lado * 0.35;
            this._barba.add(mechon);
        }

        // Ojos rojos brillantes + cuencas + cejas óseas
        this._ojos = [];
        for (const lado of [-1, 1]) {
            const cuenca = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.10, 10, 8)), this._mPielOsc);
            cuenca.position.set(lado * 0.13, 0.05, 0.22);
            this._cabeza.add(cuenca);

            const ojo = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.055, 10, 8)), this._mOjo);
            ojo.position.set(lado * 0.13, 0.05, 0.28);
            this._cabeza.add(ojo);
            this._ojos.push(ojo);

            const ceja = new THREE.Mesh(this._G(new THREE.ConeGeometry(0.045, 0.18, 6)), this._mCuerno);
            ceja.position.set(lado * 0.14, 0.16, 0.24);
            ceja.rotation.z = lado * 1.9;
            ceja.rotation.x = -0.4;
            this._cabeza.add(ceja);
        }

        // Boca abierta + colmillos
        const boca = new THREE.Mesh(this._G(new THREE.BoxGeometry(0.26, 0.10, 0.10)), this._mGarra);
        boca.position.set(0, -0.16, 0.26);
        this._cabeza.add(boca);

        for (const lado of [-1, 1]) {
            for (const fila of [[0, 0.05], [1, -0.02]]) {
                const colmillo = new THREE.Mesh(this._G(new THREE.ConeGeometry(0.035, 0.14, 6)), this._mDiente);
                colmillo.position.set(lado * 0.11, -0.14 + fila[1], 0.30);
                colmillo.rotation.x = fila[0] === 0 ? Math.PI : 0;
                this._cabeza.add(colmillo);
            }
        }

        // Cuernos grandes y retorcidos (TubeGeometry + CatmullRomCurve3)
        const upVec = new THREE.Vector3(0, 1, 0);
        for (const lado of [-1, 1]) {
            const pts = [
                new THREE.Vector3(lado * 0.14, 0.22, 0.0),
                new THREE.Vector3(lado * 0.34, 0.42, -0.05),
                new THREE.Vector3(lado * 0.55, 0.55, -0.18),
                new THREE.Vector3(lado * 0.68, 0.72, -0.10),
                new THREE.Vector3(lado * 0.62, 0.92,  0.06),
            ];
            const curva = new THREE.CatmullRomCurve3(pts);
            const tubo = new THREE.Mesh(
                this._G(new THREE.TubeGeometry(curva, 20, 0.055, 8, false)),
                this._mCuerno
            );
            tubo.castShadow = true;
            this._cabeza.add(tubo);

            const punta = new THREE.Mesh(this._G(new THREE.ConeGeometry(0.05, 0.18, 8)), this._mCuerno);
            punta.position.copy(pts[4]);
            const dir = new THREE.Vector3().subVectors(pts[4], pts[3]).normalize();
            punta.quaternion.setFromUnitVectors(upVec, dir);
            this._cabeza.add(punta);
        }

        // Puro encendido + brasa pulsante
        const puro = new THREE.Group();
        puro.position.set(0.16, -0.18, 0.32);
        puro.rotation.z = -0.5;
        puro.rotation.x = 0.3;
        this._cabeza.add(puro);

        const cuerpoPuro = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.035, 0.045, 0.30, 8)), this._mCeniza);
        cuerpoPuro.rotation.x = Math.PI / 2;
        puro.add(cuerpoPuro);

        const anillo = new THREE.Mesh(this._G(new THREE.CylinderGeometry(0.046, 0.046, 0.05, 8)), this._mPielOsc);
        anillo.rotation.x = Math.PI / 2;
        anillo.position.z = 0.06;
        puro.add(anillo);

        this._brasa = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.042, 8, 6)), this._mBrasa);
        this._brasa.position.z = 0.16;
        this._brasa.scale.z = 0.6;
        puro.add(this._brasa);
    }

    _buildCapa() {
        const perfilCapa = [];
        const rag = [0.34, 0.42, 0.38, 0.50, 0.44, 0.58, 0.46, 0.62, 0.52, 0.66, 0.56, 0.62, 0.60, 0.68, 0.64, 0.60];
        const n = rag.length;
        for (let i = 0; i < n; i++) {
            const y = 0.95 - (i / (n - 1)) * 2.85;
            perfilCapa.push(new THREE.Vector2(rag[i] * (1 + i * 0.12), y));
        }
        perfilCapa.push(new THREE.Vector2(0.02, 0.95));

        this._capa = new THREE.Mesh(this._G(new THREE.LatheGeometry(perfilCapa, 14)), this._mCapa);
        this._capa.position.set(0, 0.55, -0.30);
        this._capa.rotation.x = 0.22;
        this._torso.add(this._capa);

        const broche = new THREE.Mesh(this._G(new THREE.SphereGeometry(0.06, 8, 8)), this._mCuerno);
        broche.position.set(0, 0.78, 0.42);
        this._torso.add(broche);
    }

    _buildCola() {
        this._cola = [];
        let padre = this._torso;
        let posX = 0, posY = -0.05, posZ = -0.45;
        for (let i = 0; i < 4; i++) {
            const eslabon = new THREE.Group();
            eslabon.position.set(posX, posY, posZ);
            const radio = 0.09 - i * 0.012;
            const hueso = new THREE.Mesh(this._G(new THREE.ConeGeometry(radio, 0.55, 8)), this._mPielOsc);
            hueso.position.y = -0.27;
            hueso.rotation.x = Math.PI;
            eslabon.add(hueso);
            padre.add(eslabon);
            this._cola.push(eslabon);
            padre = eslabon;
            posX = 0; posY = -0.52; posZ = -0.06;
        }

        const puntaCola = new THREE.Mesh(this._G(new THREE.ConeGeometry(0.09, 0.28, 4)), this._mGarra);
        puntaCola.position.y = -0.62;
        puntaCola.rotation.y = Math.PI / 4;
        this._cola[3].add(puntaCola);
    }

    _buildLuces() {
        // El aura se monta en _grupo para mantenerse activa aunque _modelo se oculte en FP
        this._luzAura = new THREE.PointLight(0xFF2200, 2.0, 8.0, 1.8);
        this._luzAura.position.y = 2.4;
        this._grupo.add(this._luzAura);
        this._luces.push(this._luzAura);

        this._luzBrasa = new THREE.PointLight(0xff6a00, 2.2, 3.5, 2.0);
        this._luzBrasa.position.set(0.16, -0.20, 0.52);
        this._cabeza.add(this._luzBrasa);
        this._luces.push(this._luzBrasa);
    }

    // ══════════════════════════════════════════════════════════════════════
    // API PÚBLICA
    // ══════════════════════════════════════════════════════════════════════

    /**
     * Actualiza el rig desde los datos del frame del servidor.
     * @param {Object} tio     - {fila, col, modo, charge_cd}
     * @param {number} tickMs  - Duración del tick en ms
     */
    actualizarDesdeFrame(tio, tickMs) {
        this._grupo.visible = true;

        const { x, z } = celdaAPos(tio.fila, tio.col);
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
            if (dx * dx + dz * dz > 0.0001) {
                this._targetYaw = Math.atan2(-dx, -dz);
            }
            this._durInterp = tickMs / 1000;
            this._tInterp   = 0;
            this._interpolando = true;
        }

        const modoAnterior = this._modo;
        this._modo = tio.modo !== undefined ? tio.modo : 0;

        if (modoAnterior !== 1 && this._modo === 1) {
            this._destello = 1.0;
        }

        this._terror = [0.2, 0.6, 1.0][this._modo] ?? 0.2;
        this._luzAura.intensity = [1.5, 2.8, 4.5][this._modo] ?? 1.5;
        this._luzAura.color.setHex(this._modo === 2 ? 0xFF0000 : 0xFF2200);
    }

    /**
     * Avanza animaciones e interpolación.
     * @param {number} dt - Delta time en segundos
     */
    tick(dt) {
        this._tAnim += dt;
        if (!this._grupo.visible) return;

        this._tickInterpolacion(dt);
        this._tickAnimacion(dt);
    }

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
        this._grupo.rotation.y += diff * Math.min(1, dt * 10);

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
        const t   = this._tAnim;
        const agg = this._terror;

        // Fase de caminar según modo FSM
        const velFase = this._modo === 2 ? 2.4 : this._modo === 1 ? 1.0 : 0.6;
        this._fase = (this._fase + velFase * dt * Math.PI * 2) % (Math.PI * 2);
        const sinF = Math.sin(this._fase);

        // Piernas digitígradas
        const ampMuslo = this._modo === 2
            ? THREE.MathUtils.degToRad(30)
            : THREE.MathUtils.degToRad(16);
        this._piernas.I.muslo.rotation.x =  sinF * ampMuslo;
        this._piernas.D.muslo.rotation.x = -sinF * ampMuslo;
        this._piernas.I.tarso.rotation.x = -Math.max(0, sinF) * 0.25;
        this._piernas.D.tarso.rotation.x = -Math.max(0, -sinF) * 0.25;

        // Rebote pesado de caderas
        const rebote = this._modo === 2 ? 0.12 : 0.05;
        this._caderas.position.y = H_CADERAS + Math.abs(sinF) * rebote - rebote;
        this._caderas.rotation.z = Math.sin(t * 0.5) * 0.025;

        // Columna y torso (encorvado hacia adelante en persecución)
        const incAcecho = this._modo === 2 ? 0.42 : 0.08;
        this._torso.rotation.x = THREE.MathUtils.lerp(this._torso.rotation.x, incAcecho, Math.min(1, dt * 3));
        this._torso.position.y = 0.52 + Math.sin(t * (1.2 + agg)) * (0.025 + agg * 0.03);
        this._columna.rotation.y = Math.sin(t * 0.4) * 0.07;

        // Brazos largos en contrafase
        const ampBrazo = this._modo === 2 ? 0.72 : 0.35;
        const tensado  = agg * 0.45;
        this._brazos.I.hombro.rotation.x = -sinF * ampBrazo - tensado;
        this._brazos.D.hombro.rotation.x =  sinF * ampBrazo - tensado;
        this._brazos.I.hombro.rotation.z =  0.22 - tensado * 0.35;
        this._brazos.D.hombro.rotation.z = -0.22 + tensado * 0.35;
        this._brazos.I.codo.rotation.x   = -0.35 - agg * 0.4;
        this._brazos.D.codo.rotation.x   = -0.35 - agg * 0.4;

        // Cabeza (patrulla barre, alerta se yergue, persecución acecha)
        const targetCabezaX = this._modo === 1
            ? THREE.MathUtils.degToRad(-20)
            : this._modo === 2
              ? THREE.MathUtils.degToRad(15)
              : THREE.MathUtils.degToRad(8) + Math.sin(t * 0.4) * 0.12;
        const targetCabezaY = this._modo === 0 ? Math.sin(t * 0.5) * 0.45 : 0;
        this._cabeza.rotation.x += (targetCabezaX - this._cabeza.rotation.x) * Math.min(1, dt * 3);
        this._cabeza.rotation.y += (targetCabezaY - this._cabeza.rotation.y) * Math.min(1, dt * 2);

        // Mandíbula y barba
        const apertMand = this._modo === 1
            ? THREE.MathUtils.degToRad(24)
            : THREE.MathUtils.degToRad(4) + Math.abs(sinF) * 0.05;
        this._mandibula.rotation.x += (apertMand - this._mandibula.rotation.x) * Math.min(1, dt * 4);
        this._barba.rotation.x = Math.sin(t * 1.1) * 0.08;

        // Cola serpenteante
        for (let i = 0; i < 4; i++) {
            const fase = t * 1.6 - i * 0.7;
            this._cola[i].rotation.x = Math.sin(fase) * 0.22;
            this._cola[i].rotation.z = Math.cos(fase * 0.8) * 0.25;
        }

        // Capa rasgada
        this._capa.rotation.z = Math.sin(t * 0.9) * 0.04;
        this._capa.rotation.x = 0.22 + Math.sin(t * 0.6) * 0.03;

        // Ojos: pulso emissivo + destello de alerta
        this._destello = Math.max(0, this._destello - dt * 2.5);
        const baseEmissive = this._modo === 2 ? 3.5 : 2.0;
        this._mOjo.emissiveIntensity = baseEmissive + Math.sin(t * 3.5) * 0.6 + this._destello * 4.0;

        // Brasa del puro
        const brasaPulso = 1.6 + Math.sin(t * (2.0 + agg * 3)) * 0.8 + Math.sin(t * 7.3) * 0.3;
        this._mBrasa.emissiveIntensity = Math.max(0.4, brasaPulso);
        this._luzBrasa.intensity = Math.max(0.5, brasaPulso * 0.8);
        this._brasa.scale.x = this._brasa.scale.y = 1 + Math.sin(t * 3.1) * 0.06;

        // Aura roja
        const baseAura = [1.5, 2.8, 4.5][this._modo] ?? 1.5;
        this._luzAura.intensity = baseAura + Math.sin(t * 2.2) * 0.4;

        // Terror suavizado
        const targetTerror = [0.2, 0.65, 1.0][this._modo] ?? 0.2;
        this._terror += (targetTerror - this._terror) * Math.min(1, dt * 1.5);
    }
}
