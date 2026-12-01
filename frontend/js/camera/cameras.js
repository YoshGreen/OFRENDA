/**
 * cameras.js — Gestor de cámaras de El Tío de la Mina
 *
 * Cámaras disponibles:
 *   cam0  — Orbital panorámica (OrbitControls), niebla suave
 *   cam1-3 — Primera persona de cada minero (y=1.55 m)
 *   camT  — Primera persona de El Tío (y=3.2 m)
 *
 * Teclas (registrar listener en main.js):
 *   0 → orbital,  1/2/3 → minero id,  T → Tío,  Tab → siguiente vivo,  C → director
 *
 * Niebla:
 *   Orbital → FogExp2 density=0.02
 *   FP      → FogExp2 density=0.075
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LinternaFP } from './linterna_fp.js';

/** Altura del ojo del minero en metros */
const Y_OJO_MINERO = 1.55;
/** Altura del ojo del Tío en metros */
const Y_OJO_TIO = 3.2;
/** Densidad de niebla en modo orbital */
const NIEBLA_ORBIT = 0.02;
/** Densidad de niebla en modo primera persona */
const NIEBLA_FP = 0.075;

/** Acumuladores para head-bob (reutilizados, sin new en loop) */
const _HEAD_BOB_FREQ  = 1.6;   // Hz (ciclos por segundo)
const _HEAD_BOB_AMP_Y = 0.025; // metros arriba/abajo
const _HEAD_BOB_AMP_X = 0.012; // metros lateral

export class GestorCamaras {
    /**
     * @param {THREE.WebGLRenderer} renderer
     * @param {THREE.Scene}         escena
     * @param {import('../actors/minero_rig.js').MineroRig[]} mineros - Array de MineroRig
     * @param {import('../actors/tio_rig.js').TioRig}         tio
     * @param {import('../world/mina_3d.js').Mina3D}          mina3d
     */
    constructor(renderer, escena, mineros, tio, mina3d) {
        this._renderer = renderer;
        this._escena = escena;
        this._mineros = mineros;
        this._tio = tio;
        this._mina3d = mina3d;

        const fov = 70;
        const aspect = renderer.domElement.clientWidth / renderer.domElement.clientHeight;
        const near = 0.1;
        const nearFP = 0.04;
        const far = 300;

        // ── Cámara 0: Orbital ────────────────────────────────────────────
        this._cam0 = new THREE.PerspectiveCamera(55, aspect, near, far);
        // Perspectiva elevada con ángulo para distinguir corredores, mineros y El Tío en 3D
        this._cam0.position.set(24, 70, 24.1);
        this._controls = new OrbitControls(this._cam0, renderer.domElement);
        this._controls.enableDamping = true;
        this._controls.dampingFactor = 0.08;
        this._controls.minDistance = 4;
        this._controls.maxDistance = 110;
        this._controls.maxPolarAngle = Math.PI / 2.02;
        this._controls.target.set(24, 0, 24); // centro del mapa 24×24

        // ── Cámaras FP: minero 0, 1, 2, 3 (en escena para renderizar viewmodel/luces) ──
        this._camsFP = Array.from({ length: 4 }, () => {
            const c = new THREE.PerspectiveCamera(fov, aspect, nearFP, far);
            c.rotation.order = 'YXZ';
            escena.add(c);
            return c;
        });

        // ── Viewmodel realista de mano + linterna FP ──────────────────────
        const sombrasActivas = !!renderer.shadowMap?.enabled;
        const mapSize = renderer.getPixelRatio() > 1.6 ? 1024 : 512;
        this._linternaFP = new LinternaFP(sombrasActivas, mapSize);
        this._linternaFP.grupo.visible = false;

        // ── Cámara FP: Supay (El Tío) + visión nocturna demoníaca ─────────
        this._camTio = new THREE.PerspectiveCamera(fov, aspect, nearFP, far);
        this._camTio.rotation.order = 'YXZ';
        // Mantener siempre visible=true y modular intensity para evitar recompilar shaders en runtime
        this._luzVisionTio = new THREE.PointLight(0xff5a3a, 0, 16.0, 1.25);
        this._luzVisionTio.visible = true;
        this._camTio.add(this._luzVisionTio);
        escena.add(this._camTio);

        // ── Estado libre de cámara primera persona (Mouse / Flechas) ─────
        this._fpYaw   = 0;
        this._fpPitch = 0;
        this._arrastrando = false;
        this._ultimoMouseX = 0;
        this._ultimoMouseY = 0;
        this._ultimoGiroManualMs = 0;
        this._controlHumano = false;
        this._controlTio    = false;
        this._registrarMouseFP(renderer.domElement);

        // ── Reutilización de objetos en tick ─────────────────────────────
        this._lookWork = new THREE.Vector3();
        this._quatWork = new THREE.Quaternion();
        /** Tiempo acumulado para el head-bob */
        this._tBob = 0;

        // ── Cámara cinematográfica de Jump Scare ──────────────────────────
        this._camCaptura = new THREE.PerspectiveCamera(65, aspect, nearFP, far);
        this._capCam = { activa: false, x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, fov: 65, shake: 0, flash: 0, fade: 0 };
        this._capActivaPrev = false;
        this._camPreCaptura = null;
        this._permitirCamCaptura = false;

        // ── Estado ───────────────────────────────────────────────────────
        /** 0 = orbital, 1-3 = minero id, 't' = tío */
        this._idActual = 0;
        this._camActual = this._cam0;
        this._modoDirector = false;

        // Niebla inicial (orbital)
        mina3d.setNieblaOrbit();
    }

    // ────────────────────────────────────────────────────────────────────
    // GETTERS
    // ────────────────────────────────────────────────────────────────────

    /** Cámara activa */
    get camActual() { return this._camActual; }

    /** True si el jump scare de captura está en curso */
    get capturaActiva() { return !!this._capCam.activa; }

    /** Datos del overlay (flash, fade, shake) de captura */
    get capturaOverlay() { return this._capCam; }

    /** True si la cámara activa es la orbital */
    get esOrbit() { return this._idActual === 0; }

    /** True si el modo director está activo */
    get modoDirector() { return this._modoDirector; }

    /** Ángulo yaw actual de la cámara en primera persona (radianes) */
    get yawActual() { return this._fpYaw; }

    /** Configura qué actor controla manualmente el jugador (para no auto-orientar su cámara). */
    setModoControl(controlHumano, controlTio) {
        this._controlHumano = !!controlHumano;
        this._controlTio    = !!controlTio;
    }

    /** Define el yaw inicial en FP (ej. mirar hacia el pasillo abierto al empezar). */
    setYawInicialFP(yaw) {
        this._fpYaw = yaw;
        this._fpPitch = 0;
        this._ultimoGiroManualMs = performance.now();
    }

    /** Habilita o deshabilita el corte de cámara para la captura actual. */
    setPermitirCamCaptura(permitir) {
        this._permitirCamCaptura = !!permitir;
    }

    /** True si el corte cinemático de cámara debe tomar el control ahora */
    _debeUsarCamCaptura() {
        return this._permitirCamCaptura
            && !!(this._tio?.getCamaraCaptura?.(this._capCam) && this._capCam.activa);
    }

    /** Rota la cámara primera persona manualmente (por teclado o mouse). */
    rotarFP(dYaw, dPitch = 0) {
        this._fpYaw += dYaw;
        this._fpPitch = THREE.MathUtils.clamp(
            this._fpPitch + dPitch,
            -Math.PI * 0.44,
            Math.PI * 0.44
        );
        this._ultimoGiroManualMs = performance.now();
    }

    _registrarMouseFP(canvas) {
        this._onMouseDown = (e) => {
            if (this._controls.enabled) return;
            this._arrastrando = true;
            this._ultimoMouseX = e.clientX;
            this._ultimoMouseY = e.clientY;
            if (document.pointerLockElement !== canvas && canvas.requestPointerLock) {
                try {
                    const p = canvas.requestPointerLock();
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                } catch (_) {}
            }
        };
        this._onMouseUp = () => { this._arrastrando = false; };
        this._onMouseMove = (e) => {
            if (this._controls.enabled) return;
            const locked = (document.pointerLockElement === canvas);
            if (!locked && !this._arrastrando) return;
            const dx = locked ? (e.movementX || 0) : (e.clientX - this._ultimoMouseX);
            const dy = locked ? (e.movementY || 0) : (e.clientY - this._ultimoMouseY);
            this._ultimoMouseX = e.clientX;
            this._ultimoMouseY = e.clientY;
            const sens = 0.0028;
            this.rotarFP(-dx * sens, -dy * sens);
        };
        canvas.addEventListener('mousedown', this._onMouseDown);
        window.addEventListener('mouseup', this._onMouseUp);
        window.addEventListener('mousemove', this._onMouseMove);

        // Soporte táctil para girar la cámara en Primera Persona (celular)
        this._touchId = null;
        this._ultimoTouchX = 0;
        this._ultimoTouchY = 0;
        this._onTouchStart = (e) => {
            if (this._controls.enabled || this._touchId !== null) return;
            const t = e.changedTouches[0];
            if (!t) return;
            this._touchId = t.identifier;
            this._ultimoTouchX = t.clientX;
            this._ultimoTouchY = t.clientY;
            this._arrastrando = true;
        };
        this._onTouchMove = (e) => {
            if (this._controls.enabled || this._touchId === null) return;
            for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i];
                if (t.identifier !== this._touchId) continue;
                e.preventDefault();
                const dx = t.clientX - this._ultimoTouchX;
                const dy = t.clientY - this._ultimoTouchY;
                this._ultimoTouchX = t.clientX;
                this._ultimoTouchY = t.clientY;
                const sensTouch = 0.0042;
                this.rotarFP(-dx * sensTouch, -dy * sensTouch);
                break;
            }
        };
        this._onTouchEnd = (e) => {
            if (this._touchId === null) return;
            for (let i = 0; i < e.changedTouches.length; i++) {
                if (e.changedTouches[i].identifier === this._touchId) {
                    this._touchId = null;
                    this._arrastrando = false;
                    break;
                }
            }
        };
        canvas.addEventListener('touchstart', this._onTouchStart, { passive: true });
        canvas.addEventListener('touchmove', this._onTouchMove, { passive: false });
        canvas.addEventListener('touchend', this._onTouchEnd, { passive: true });
        canvas.addEventListener('touchcancel', this._onTouchEnd, { passive: true });
    }

    dispose() {
        const canvas = this._renderer?.domElement;
        if (canvas && this._onMouseDown) canvas.removeEventListener('mousedown', this._onMouseDown);
        if (this._onMouseUp) window.removeEventListener('mouseup', this._onMouseUp);
        if (this._onMouseMove) window.removeEventListener('mousemove', this._onMouseMove);
        if (canvas && this._onTouchStart) canvas.removeEventListener('touchstart', this._onTouchStart);
        if (canvas && this._onTouchMove) canvas.removeEventListener('touchmove', this._onTouchMove);
        if (canvas && this._onTouchEnd) {
            canvas.removeEventListener('touchend', this._onTouchEnd);
            canvas.removeEventListener('touchcancel', this._onTouchEnd);
        }
        if (document.pointerLockElement === canvas && document.exitPointerLock) {
            try { document.exitPointerLock(); } catch (_) {}
        }
        this._linternaFP?.dispose();
        this._luzVisionTio?.dispose();
        this._camsFP?.forEach(c => this._escena?.remove(c));
        if (this._camTio) this._escena?.remove(this._camTio);
        this._controls?.dispose();
    }

    /**
     * Pre-compila shaders y sube texturas a GPU para evitar stuttering al iniciar
     * partida, cambiar de cámara o disparar el jump scare de captura.
     */
    precompilar() {
        const ctx = this._iniciarPrecompilacion();
        if (!ctx) return;
        this._pasoCompileFP();
        this._pasoCompileCaptura();
        this._pasoCompileTioYOrbit();
        this._finalizarPrecompilacion(ctx);
    }

    /**
     * Versión asíncrona de precompilar(): cede un frame entre pasadas para que
     * la pantalla de carga siga animándose sin congelarse en celulares.
     * @param {() => Promise<void>} cederFrame
     */
    async precompilarAsync(cederFrame) {
        const ctx = this._iniciarPrecompilacion();
        if (!ctx) return;
        this._pasoCompileFP();
        if (cederFrame) await cederFrame();
        this._pasoCompileCaptura();
        if (cederFrame) await cederFrame();
        this._pasoCompileTioYOrbit();
        if (cederFrame) await cederFrame();
        this._finalizarPrecompilacion(ctx);
    }

    _iniciarPrecompilacion() {
        const renderer = this._renderer;
        const escena = this._escena;
        if (!renderer || !escena) return null;

        const ctx = {
            camPrevia: this._camActual,
            idPrevio: this._idActual,
            lintVisPrev: this._linternaFP.grupo.visible,
            lintParentPrev: this._linternaFP.grupo.parent,
            luzTioIntPrev: this._luzVisionTio.intensity,
            tioGrupoVisPrev: this._tio?._grupo?.visible ?? true,
            tioModVisPrev: this._tio?._modelo?.visible ?? true,
            minerosVisPrev: this._mineros.map(m => m?._grupo?.visible ?? true),
        };

        // Asegurar actores visibles para compilar sus materiales y luces
        if (this._tio?._grupo) this._tio._grupo.visible = true;
        if (this._tio?.setVistaPrimeraPersona) this._tio.setVistaPrimeraPersona(false);
        this._mineros.forEach(m => {
            if (m?._grupo) m._grupo.visible = true;
            if (m?.setVistaPrimeraPersona) m.setVistaPrimeraPersona(false);
        });
        return ctx;
    }

    _pasoCompileFP() {
        if (!this._camsFP[0]) return;
        this._camsFP[0].add(this._linternaFP.grupo);
        this._linternaFP.grupo.visible = true;
        this._luzVisionTio.intensity = 0;
        this._mina3d.setNieblaFP();
        this._renderer.compile(this._escena, this._camsFP[0]);
    }

    _pasoCompileCaptura() {
        this._linternaFP.grupo.visible = false;
        this._luzVisionTio.intensity = 0;
        this._mina3d.setNieblaTioFP();
        if (this._tio?._grupo) {
            this._camCaptura.position.set(
                this._tio._grupo.position.x,
                1.7,
                this._tio._grupo.position.z + 2.2
            );
            this._camCaptura.lookAt(this._tio._grupo.position.x, 1.8, this._tio._grupo.position.z);
        }
        this._renderer.compile(this._escena, this._camCaptura);
    }

    _pasoCompileTioYOrbit() {
        this._luzVisionTio.intensity = 1.15;
        this._renderer.compile(this._escena, this._camTio);

        this._luzVisionTio.intensity = 0;
        this._mina3d.setNieblaOrbit();
        this._renderer.compile(this._escena, this._cam0);
        // Renderizar una vez desde vista cenital para subir todas las texturas y mallas del mapa a VRAM
        this._renderer.render(this._escena, this._cam0);
    }

    _finalizarPrecompilacion(ctx) {
        if (ctx.lintParentPrev) ctx.lintParentPrev.add(this._linternaFP.grupo);
        this._linternaFP.grupo.visible = ctx.lintVisPrev;
        this._luzVisionTio.intensity = ctx.luzTioIntPrev;
        if (this._tio?._grupo) this._tio._grupo.visible = ctx.tioGrupoVisPrev;
        if (this._tio?.setVistaPrimeraPersona) this._tio.setVistaPrimeraPersona(!ctx.tioModVisPrev);
        this._mineros.forEach((m, i) => {
            if (m?._grupo) m._grupo.visible = ctx.minerosVisPrev[i];
            if (m?.setVistaPrimeraPersona) {
                m.setVistaPrimeraPersona(typeof ctx.idPrevio === 'number' && ctx.idPrevio === i + 1);
            }
        });
        this._idActual = ctx.idPrevio;
        this._camActual = ctx.camPrevia;
        if (ctx.idPrevio === 0) this._mina3d.setNieblaOrbit();
        else if (ctx.idPrevio === 't') this._mina3d.setNieblaTioFP();
        else this._mina3d.setNieblaFP();

        this._renderer.render(this._escena, this._camActual);
    }

    // ────────────────────────────────────────────────────────────────────
    // CONTROL DE CÁMARA
    // ────────────────────────────────────────────────────────────────────

    /**
     * Cambia la cámara activa.
     * @param {number|string} id - 0=orbital, 1-3=minero, 't'=Tío, 'tab'=siguiente, 'c'=director
     */
    setCamara(id) {
        if (id === 'tab') { this.siguiente(); return; }
        if (id === 'c') { this._toggleDirector(); return; }

        this._idActual = id;

        // Restaurar cuerpos visibles antes de cambiar de cámara
        this._mineros.forEach(r => {
            if (r.setVistaPrimeraPersona) r.setVistaPrimeraPersona(false);
            if (r.setVisibleCabeza) r.setVisibleCabeza(true);
        });
        if (this._tio?.setVistaPrimeraPersona) {
            this._tio.setVistaPrimeraPersona(false);
        }
        this._luzVisionTio.intensity = 0;
        this._linternaFP.grupo.visible = false;

        if (id === 0) {
            this._camActual = this._cam0;
            this._controls.enabled = true;
            this._mina3d.setNieblaOrbit();
        } else if (id === 't') {
            this._camActual = this._camTio;
            this._controls.enabled = false;
            this._mina3d.setNieblaTioFP();
            if (this._tio?.setVistaPrimeraPersona) {
                this._tio.setVistaPrimeraPersona(true);
            }
            this._luzVisionTio.intensity = 1.15;
            if (!this._controlTio && this._tio) {
                this._fpYaw = this._tio._targetYaw ?? this._tio._grupo?.rotation.y ?? 0;
                this._fpPitch = 0;
                this._ultimoGiroManualMs = 0;
            }
        } else {
            const idx = Number(id) - 1;
            const camFP = this._camsFP[idx];
            this._camActual = camFP ?? this._cam0;
            this._controls.enabled = false;
            this._mina3d.setNieblaFP();
            if (this._mineros[idx]?.setVistaPrimeraPersona) {
                this._mineros[idx].setVistaPrimeraPersona(true);
            }
            if (!this._controlHumano && this._mineros[idx]) {
                this._fpYaw = this._mineros[idx]._targetYaw ?? this._mineros[idx].yaw ?? 0;
                this._fpPitch = 0;
                this._ultimoGiroManualMs = 0;
            }
            if (camFP) {
                camFP.add(this._linternaFP.grupo);
                this._linternaFP.grupo.visible = true;
                this._linternaFP.resetearInercia();
            }
        }

        this._actualizar_aspect();
    }

    /**
     * Avanza al siguiente minero vivo (tecla Tab).
     */
    siguiente() {
        const actual = typeof this._idActual === 'number' && this._idActual >= 1
            ? this._idActual
            : 1;

        for (let i = 1; i <= this._mineros.length; i++) {
            const candidato = ((actual - 1 + i) % this._mineros.length) + 1;
            const minero = this._mineros[candidato - 1];
            if (minero && minero.estaVivo && !minero.escapado) {
                this.setCamara(candidato);
                return;
            }
        }
        // Si ninguno vivo, volver a orbital
        this.setCamara(0);
    }

    /**
     * Actualiza posición/orientación de las cámaras FP y los OrbitControls.
     * @param {Object} frame - Último frame del servidor
     * @param {number} dt    - Delta time en segundos
     */
    actualizar(frame, dt) {
        this._tBob += dt;

        // ── Jump scare de captura: toma control temporal de la cámara ────
        if (this._debeUsarCamCaptura()) {
            if (!this._capActivaPrev) {
                this._capActivaPrev = true;
                this._camPreCaptura = this._idActual;
                this._camActual = this._camCaptura;
                this._controls.enabled = false;
                this._linternaFP.grupo.visible = false;
                this._luzVisionTio.intensity = 0;
                this._mina3d.setNieblaTioFP();
                if (this._tio?.setVistaPrimeraPersona) this._tio.setVistaPrimeraPersona(false);
            }
            const c = this._capCam;
            const jx = (Math.random() - 0.5) * 0.14 * c.shake;
            const jy = (Math.random() - 0.5) * 0.14 * c.shake;
            this._camCaptura.position.set(c.x + jx, c.y + jy, c.z);
            this._camCaptura.lookAt(c.tx, c.ty, c.tz);
            if (Math.abs(this._camCaptura.fov - c.fov) > 0.2) {
                this._camCaptura.fov = c.fov;
                this._camCaptura.updateProjectionMatrix();
            }
            return;
        }
        if (this._capActivaPrev) {
            this._capActivaPrev = false;
            this._permitirCamCaptura = false;
            const prevId = this._camPreCaptura ?? 0;
            this._camPreCaptura = null;
            this.setCamara(prevId);
            const cur = typeof prevId === 'number' && prevId >= 1 ? this._mineros[prevId - 1] : null;
            if (cur && (!cur.estaVivo || cur.escapado)) {
                this.siguiente();
            }
        }

        // Orbital: solo actualizar controles
        if (this._controls.enabled) {
            this._controls.update();
            return;
        }

        // ── Cámaras FP mineros ───────────────────────────────────────────
        if (frame && frame.mineros) {
            frame.mineros.forEach((m, i) => {
                const rig = this._mineros[i];
                if (!rig || !rig.estaVivo || rig.escapado) {
                    if (this._idActual === i + 1) {
                        this._linternaFP.grupo.visible = false;
                    }
                    return;
                }
                const cam = this._camsFP[i];
                if (!cam) return;

                const pv = rig.puntoVista;

                // Head-bob: frecuencia proporcional a si el minero se mueve
                const moviendo = rig.estaMoviendo ?? false;
                const ampY = moviendo ? _HEAD_BOB_AMP_Y : _HEAD_BOB_AMP_Y * 0.15;
                const ampX = moviendo ? _HEAD_BOB_AMP_X : _HEAD_BOB_AMP_X * 0.15;
                const bobY = Math.sin(this._tBob * _HEAD_BOB_FREQ * Math.PI * 2) * ampY;
                const bobX = Math.sin(this._tBob * _HEAD_BOB_FREQ * Math.PI) * ampX;

                cam.position.set(pv.x + bobX, pv.y + bobY, pv.z);
                if (this._idActual === i + 1) {
                    const sinGiroReciente = !this._arrastrando && (performance.now() - this._ultimoGiroManualMs > 2500);
                    if (!this._controlHumano && sinGiroReciente && rig._targetYaw !== undefined) {
                        let d = rig._targetYaw - this._fpYaw;
                        while (d >  Math.PI) d -= Math.PI * 2;
                        while (d < -Math.PI) d += Math.PI * 2;
                        this._fpYaw += d * Math.min(1, dt * 6);
                    }
                    cam.rotation.set(this._fpPitch, this._fpYaw, 0);
                    // Alinear orientación del rig con la mirada del jugador para la linterna
                    if (rig._grupo) rig._grupo.rotation.y = this._fpYaw;

                    this._linternaFP.grupo.visible = true;
                    this._linternaFP.actualizar(dt, {
                        moviendo,
                        nivelCarga: rig.nivelCarga ?? 0,
                        yaw:        this._fpYaw,
                        pitch:      this._fpPitch,
                        linternaOn: rig.linternaEncendida,
                        intensidad: rig.intensidadLinterna,
                        terror:     this._tio ? this._tio.intensidadTerror : 0,
                        colorTraje: rig.colorTraje,
                    });
                } else if (rig.yaw !== undefined) {
                    cam.rotation.set(0, rig.yaw, 0);
                }
            });
        }

        // ── Cámara FP Supay (El Tío) ─────────────────────────────────────
        if (frame && frame.tio && this._tio) {
            const pv = this._tio.puntoVista;
            if (this._idActual === 't') {
                const sinGiroReciente = !this._arrastrando && (performance.now() - this._ultimoGiroManualMs > 2500);
                if (!this._controlTio && sinGiroReciente && this._tio._targetYaw !== undefined) {
                    let d = this._tio._targetYaw - this._fpYaw;
                    while (d >  Math.PI) d -= Math.PI * 2;
                    while (d < -Math.PI) d += Math.PI * 2;
                    this._fpYaw += d * Math.min(1, dt * 6);
                }
                if (this._tio._grupo) this._tio._grupo.rotation.y = this._fpYaw;
            }
            const yawTio = (this._idActual === 't')
                ? this._fpYaw
                : (this._tio._grupo ? this._tio._grupo.rotation.y : 0);
            this._camTio.position.set(pv.x, pv.y, pv.z);
            this._camTio.rotation.set(this._fpPitch, yawTio, 0);
        }
    }

    /**
     * Actualiza el aspect ratio de todas las cámaras al redimensionar ventana.
     */
    onResize() {
        this._actualizar_aspect();
    }

    // ────────────────────────────────────────────────────────────────────
    // PRIVADOS
    // ────────────────────────────────────────────────────────────────────

    _toggleDirector() {
        this._modoDirector = !this._modoDirector;
        // Director activa/desactiva automáticamente desde director.js
    }

    _actualizar_aspect() {
        const w = this._renderer.domElement.clientWidth;
        const h = this._renderer.domElement.clientHeight;
        const asp = h > 0 ? w / h : 1;

        [this._cam0, ...this._camsFP, this._camTio, this._camCaptura].forEach(c => {
            if (!c) return;
            c.aspect = asp;
            c.updateProjectionMatrix();
        });
    }
}
