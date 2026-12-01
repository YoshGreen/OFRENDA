/**
 * visor_personajes.js — Visor 3D interactivo de personajes (Minero y El Tío / Supay)
 *
 * Permite rotar 360°, hacer zoom y probar las animaciones de ambos personajes
 * (caminata ligera, carga, picar, ofrenda, patrulla, rugido, persecución y Jump Scare)
 * con iluminación de estudio o atmósfera de mina.
 *
 * Reutiliza MineroRig y TioRig directamente para reflejar cualquier rediseño.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MineroRig } from '/js/actors/minero_rig.js';
import { TioRig }    from '/js/actors/tio_rig.js';

export class VisorPersonajes {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {import('/js/audio/audio_procedural.js').AudioProcedural|null} [audio]
     */
    constructor(canvas, audio = null) {
        this._canvas = canvas;
        this._audio  = audio;
        this._activo = false;
        this._rafId  = null;
        this._tAnt   = performance.now();
        this._tAnim  = 0;

        // Estado actual
        this._personaje  = 'minero'; // 'minero' | 'tio'
        this._animacion  = 'idle';
        this._luzEstudio = true;
        this._linternaOn = true;
        this._tJump      = 0;

        // Renderer
        const esMovil = !!window.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches;
        this._renderer = new THREE.WebGLRenderer({ canvas, antialias: !esMovil, powerPreference: 'high-performance' });
        this._renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, esMovil ? 1.15 : 2));
        this._renderer.setSize(
            canvas.clientWidth || window.innerWidth,
            canvas.clientHeight || window.innerHeight,
            false
        );
        this._renderer.shadowMap.enabled = !esMovil;
        this._renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this._renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this._renderer.toneMappingExposure = 1.05;

        // Escena y niebla
        this._escena = new THREE.Scene();
        this._escena.background = new THREE.Color(0x0b0908);
        this._escena.fog = new THREE.FogExp2(0x0b0908, 0.015);

        // Cámara y OrbitControls
        const asp = (canvas.clientWidth || window.innerWidth) / Math.max(1, canvas.clientHeight || window.innerHeight);
        this._camara = new THREE.PerspectiveCamera(45, asp, 0.1, 60);
        this._camara.position.set(0, 1.5, 3.6);

        this._controls = new OrbitControls(this._camara, canvas);
        this._controls.enableDamping = true;
        this._controls.dampingFactor = 0.08;
        this._controls.minDistance = 1.4;
        this._controls.maxDistance = 11.0;
        this._controls.maxPolarAngle = Math.PI * 0.52;
        this._controls.target.set(0, 0.95, 0);

        this._disposables = [];
        this._buildEscenario();
        this._buildLuces();

        // Actores reales del juego
        this._minero = new MineroRig(this._escena, 0);
        this._tio    = new TioRig(this._escena);

        this.seleccionarPersonaje('minero');

        this._onResize = this._onResize.bind(this);
        window.addEventListener('resize', this._onResize);
        this._onResize();
    }

    _buildEscenario() {
        // Pedestal circular de piedra
        const geoPed = new THREE.CylinderGeometry(1.75, 1.95, 0.14, 32);
        const matPed = new THREE.MeshStandardMaterial({
            color: 0x26201a,
            roughness: 0.88,
            metalness: 0.05,
        });
        const ped = new THREE.Mesh(geoPed, matPed);
        ped.position.y = -0.07;
        ped.receiveShadow = true;
        this._escena.add(ped);

        // Aro metálico sutil en el borde del pedestal
        const geoAro = new THREE.TorusGeometry(1.76, 0.025, 10, 48);
        const matAro = new THREE.MeshStandardMaterial({
            color: 0x8a5a2b,
            roughness: 0.45,
            metalness: 0.7,
        });
        const aro = new THREE.Mesh(geoAro, matAro);
        aro.rotation.x = Math.PI / 2;
        aro.position.y = 0.005;
        this._escena.add(aro);

        // Suelo amplio oscuro
        const geoSuelo = new THREE.CircleGeometry(18, 32);
        const matSuelo = new THREE.MeshStandardMaterial({ color: 0x0e0c0a, roughness: 0.96 });
        const suelo = new THREE.Mesh(geoSuelo, matSuelo);
        suelo.rotation.x = -Math.PI / 2;
        suelo.position.y = -0.14;
        suelo.receiveShadow = true;
        this._escena.add(suelo);

        // Grilla de referencia sutil (1 metro)
        const grid = new THREE.GridHelper(12, 12, 0x3b2a1a, 0x1e1814);
        grid.position.y = -0.135;
        this._escena.add(grid);

        this._disposables.push(geoPed, matPed, geoAro, matAro, geoSuelo, matSuelo, grid);
    }

    _buildLuces() {
        this._luzHem = new THREE.HemisphereLight(0xcfd8ea, 0x3b2a1a, 0.95);
        this._escena.add(this._luzHem);

        this._luzClave = new THREE.DirectionalLight(0xfff1dc, 2.2);
        this._luzClave.position.set(3.5, 6.0, 4.5);
        this._luzClave.castShadow = true;
        this._luzClave.shadow.mapSize.set(1024, 1024);
        this._luzClave.shadow.camera.near = 0.5;
        this._luzClave.shadow.camera.far  = 20;
        this._luzClave.shadow.bias = -0.0005;
        this._escena.add(this._luzClave);

        // Luz trasera de contorno (rim light)
        this._luzRim = new THREE.DirectionalLight(0x88bbff, 1.1);
        this._luzRim.position.set(-3.0, 3.5, -4.0);
        this._escena.add(this._luzRim);
    }

    // ══════════════════════════════════════════════════════════════════════
    // API PÚBLICA
    // ══════════════════════════════════════════════════════════════════════

    iniciar() {
        if (this._activo) return;
        this._activo = true;
        this._tAnt = performance.now();
        this._onResize();
        const loop = (ahora) => {
            if (!this._activo) return;
            this._rafId = requestAnimationFrame(loop);
            const dt = Math.min((ahora - this._tAnt) / 1000, 0.1);
            this._tAnt = ahora;
            this._tick(dt);
            this._renderer.render(this._escena, this._camara);
        };
        this._rafId = requestAnimationFrame(loop);
    }

    detener() {
        this._activo = false;
        if (this._rafId !== null) {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
    }

    /**
     * Cambia el personaje mostrado ('minero' | 'tio').
     * @param {'minero'|'tio'} tipo
     */
    seleccionarPersonaje(tipo) {
        this._personaje = tipo;
        this._tAnim = 0;
        this._tJump = 0;

        if (tipo === 'minero') {
            this._minero._grupo.visible = true;
            this._minero._grupo.position.set(0, 0, 0);
            this._minero._grupo.rotation.set(0, Math.PI, 0);
            this._minero._targetYaw = Math.PI;
            this._tio._grupo.visible = false;

            this._camara.position.set(0, 1.35, 3.3);
            this._controls.target.set(0, 0.92, 0);
            this.setAnimacion('idle');
        } else {
            this._minero._grupo.visible = false;
            this._tio._grupo.visible = true;
            this._tio._grupo.position.set(0, 0, 0);
            this._tio._grupo.rotation.set(0, Math.PI, 0);
            this._tio._targetYaw = Math.PI;

            this._camara.position.set(0, 1.85, 5.0);
            this._controls.target.set(0, 1.40, 0);
            this.setAnimacion('patrulla');
        }
        this._controls.update();
    }

    /**
     * Selecciona la animación a reproducir en bucle o disparo único.
     * @param {string} anim
     */
    setAnimacion(anim) {
        this._animacion = anim;
        this._tAnim = 0;
        this._tJump = 0;

        if (this._personaje === 'minero') {
            const m = this._minero;
            m._grupo.position.set(0, 0, 0);
            m._caderas.position.y = 0.90;
            m._torso.rotation.set(0, 0, 0);
            m._brazoDer.rotation.set(0, 0, 0);
            m._brazoIzq.rotation.set(0, 0, 0);

            if (anim === 'caminar') {
                m._moviendo = true;
                m._durInterp = 0.45;
                m._nivCarga = 0;
                m._saco.visible = false;
                m._saco.scale.setScalar(0);
            } else if (anim === 'carga') {
                m._moviendo = true;
                m._durInterp = 0.90;
                m._nivCarga = 3;
                m._saco.visible = true;
                m._saco.scale.setScalar(1.0);
                m._saco.rotation.x = 0.12;
            } else {
                m._moviendo = false;
                m._nivCarga = 0;
                m._saco.visible = false;
                m._saco.scale.setScalar(0);
            }
            if (m.setLinternaEncendida) m.setLinternaEncendida(this._linternaOn);
        } else {
            const t = this._tio;
            t._grupo.position.set(0, 0, 0);
            if (anim === 'patrulla') {
                t._modo = 0;
                t._terror = 0.2;
            } else if (anim === 'alerta') {
                t._modo = 1;
                t._terror = 0.65;
                t._destello = 1.0;
                this._audio?.rugidoTio();
            } else if (anim === 'perseguir') {
                t._modo = 2;
                t._terror = 1.0;
            } else if (anim === 'jumpscare') {
                t._modo = 2;
                t._terror = 1.0;
                t._destello = 1.0;
                this._audio?.jumpscareSupay();
            }
        }
    }

    /** Alterna entre iluminación de estudio (clara) y atmósfera de mina (oscura). */
    setLuzEstudio(activa) {
        this._luzEstudio = activa;
        if (activa) {
            this._escena.background.setHex(0x0b0908);
            this._escena.fog.color.setHex(0x0b0908);
            this._escena.fog.density = 0.015;
            this._luzHem.intensity   = 0.95;
            this._luzClave.intensity = 2.2;
            this._luzRim.intensity   = 1.1;
            this._luzRim.color.setHex(0x88bbff);
        } else {
            this._escena.background.setHex(0x000000);
            this._escena.fog.color.setHex(0x000000);
            this._escena.fog.density = 0.065;
            this._luzHem.intensity   = 0.14;
            this._luzClave.intensity = 0.25;
            this._luzRim.intensity   = 0.7;
            this._luzRim.color.setHex(0xff3311);
        }
    }

    setLinternaMinero(encendida) {
        this._linternaOn = encendida;
        if (this._minero?.setLinternaEncendida) {
            this._minero.setLinternaEncendida(encendida);
        }
    }

    resetearVista() {
        this.seleccionarPersonaje(this._personaje);
    }

    // ══════════════════════════════════════════════════════════════════════
    // BUCLE INTERNO
    // ══════════════════════════════════════════════════════════════════════

    _tick(dt) {
        this._tAnim += dt;
        this._controls.update();

        if (this._personaje === 'minero') {
            this._minero.tick(dt);
            if (this._animacion === 'picar') {
                const cic = (this._tAnim * 2.2) % 1;
                this._minero._brazoDer.rotation.x = -0.5 + Math.sin(cic * Math.PI * 2) * 0.85;
                this._minero._codoDer.rotation.x  = -0.55;
            } else if (this._animacion === 'ofrendar') {
                const env = 0.5 - 0.5 * Math.cos(this._tAnim * 2.2);
                this._minero._caderas.position.y = 0.92 - env * 0.28;
                this._minero._torso.rotation.x   = env * 0.55;
            }
        } else {
            this._tio._distFrame = (this._animacion === 'patrulla') ? dt * 1.6
                : (this._animacion === 'perseguir') ? dt * 3.4
                : 0;
            this._tio.tick(dt);
            if (this._animacion === 'alerta') {
                // Pulso periódico de rugido
                if ((this._tAnim % 2.4) < dt * 1.5) {
                    this._tio._destello = 1.0;
                }
            } else if (this._animacion === 'jumpscare') {
                this._animarJumpScareSupay(dt);
            }
        }
    }

    /** Pose dramática de Jump Scare / Embestida del Supay en bucle de 2.2 s. */
    _animarJumpScareSupay(dt) {
        this._tJump = (this._tJump + dt) % 2.2;
        const p = this._tJump;
        const t = this._tio;

        if (p < 0.35) {
            // Fase 1: se agazapa acumulando impulso
            const k = p / 0.35;
            t._grupo.position.z = THREE.MathUtils.lerp(0, -0.45, k);
            t._torso.rotation.x = THREE.MathUtils.lerp(0.15, 0.55, k);
            t._mandibula.rotation.x = 0.1;
        } else if (p < 0.72) {
            // Fase 2: embestida rápida hacia adelante con garras extendidas y rugido
            const k = (p - 0.35) / 0.37;
            const ease = 1 - Math.pow(1 - k, 3);
            t._grupo.position.z = THREE.MathUtils.lerp(-0.45, 1.35, ease);
            t._torso.rotation.x = THREE.MathUtils.lerp(0.55, -0.12, ease);
            t._cabeza.rotation.x = THREE.MathUtils.degToRad(-24) * ease;
            t._mandibula.rotation.x = THREE.MathUtils.degToRad(34) * ease;
            t._brazos.I.hombro.rotation.x = -1.55 * ease;
            t._brazos.D.hombro.rotation.x = -1.55 * ease;
            t._brazos.I.hombro.rotation.z = -0.65 * ease;
            t._brazos.D.hombro.rotation.z =  0.65 * ease;
            t._brazos.I.codo.rotation.x = -0.35;
            t._brazos.D.codo.rotation.x = -0.35;
            t._destello = 1.0;
            t._luzAura.intensity = 6.5;
        } else {
            // Fase 3: retroceso suave al centro
            const k = (p - 0.72) / 1.48;
            t._grupo.position.z = THREE.MathUtils.lerp(1.35, 0, k);
            t._mandibula.rotation.x = THREE.MathUtils.lerp(THREE.MathUtils.degToRad(34), 0.1, k);
        }
    }

    _onResize() {
        const w = this._canvas.clientWidth  || window.innerWidth;
        const h = this._canvas.clientHeight || window.innerHeight;
        if (w <= 0 || h <= 0) return;
        this._renderer.setSize(w, h, false);
        this._camara.aspect = w / h;
        this._camara.updateProjectionMatrix();
    }

    dispose() {
        this.detener();
        window.removeEventListener('resize', this._onResize);
        this._minero?.dispose();
        this._tio?.dispose();
        this._controls?.dispose();
        for (const d of this._disposables) {
            try { d.dispose(); } catch (_) {}
        }
        this._disposables.length = 0;
        this._renderer?.dispose();
    }
}
