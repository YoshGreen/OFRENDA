/**
 * menu_3d.js — Fondo 3D cinematográfico de la pantalla de menú ("OFRENDA")
 *
 * Escena:
 *  - Socavón abovedado realista con roca rugosa ocre/marrón, entibado y rieles húmedos.
 *  - Lámpara minera / bombilla incandescente colgante a la derecha que se balancea y parpadea.
 *  - Ciclo de terror: la luz falla brevemente y durante los destellos aparece El Supay
 *    (TioRig) en el corredor del fondo; tras un apagón breve, desaparece en la oscuridad.
 *  - Partículas de polvo iluminadas flotando en la luz.
 *
 * REGLAS (AGENTS.md):
 *  - Three.js 0.160.0 puro, sin assets externos
 *  - Sin new THREE.* dentro del bucle _loop()
 *  - dispose() limpio al salir del menú
 */

import * as THREE from 'three';
import { TioRig } from '/js/actors/tio_rig.js';

const LARGO_TUNEL = 28;
const RADIO_TUNEL = 2.6;
const CAM_Y       = 1.65;

function _hash(n) {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
}

function _crearTexturaRocaMenu(size = 256) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d');

    ctx.fillStyle = '#5a432d';
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 220; i++) {
        const x = _hash(i * 1.3) * size;
        const y = _hash(i * 2.7) * size;
        const r = 4 + _hash(i * 4.1) * 18;
        const v = Math.floor(42 + _hash(i * 5.9) * 68);
        ctx.fillStyle = `rgb(${v + 16},${v},${Math.max(15, v - 18)})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
    }
    for (let i = 0; i < 40; i++) {
        ctx.strokeStyle = `rgba(25,18,12,${0.35 + _hash(i * 9.3) * 0.45})`;
        ctx.lineWidth = 1 + _hash(i * 7.1) * 2;
        ctx.beginPath();
        ctx.moveTo(_hash(i * 3.1) * size, _hash(i * 3.7) * size);
        ctx.lineTo(_hash(i * 6.1) * size, _hash(i * 6.7) * size);
        ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 7);
    return tex;
}

export class Menu3D {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {import('/js/audio/audio_procedural.js').AudioProcedural|null} [audio]
     */
    constructor(canvas, audio = null) {
        this._canvas     = canvas;
        this._audio      = audio;
        this._activo     = false;
        this._rafId      = null;

        this._t          = 0;
        this._tAnterior  = performance.now();
        this._tGoteo     = 2 + Math.random() * 3;
        this._disposables = [];

        const esMovil = !!window.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches;
        this._renderer = new THREE.WebGLRenderer({ canvas, antialias: !esMovil, alpha: false, powerPreference: 'high-performance' });
        this._renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, esMovil ? 1.1 : 1.5));
        this._renderer.setSize(
            canvas.clientWidth || window.innerWidth,
            canvas.clientHeight || window.innerHeight,
            false
        );
        this._renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this._renderer.toneMappingExposure = 1.05;

        this._escena = new THREE.Scene();
        this._escena.background = new THREE.Color(0x030202);
        this._escena.fog = new THREE.FogExp2(0x050302, 0.068);

        this._camara = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 45);
        // Encuadre ligeramente hacia la izquierda para dejar el túnel y la lámpara en el centro-derecha
        this._camara.position.set(-0.25, CAM_Y, 1.2);
        this._camara.lookAt(0.45, CAM_Y - 0.08, -10);

        this._buildSocavon();
        this._buildRieles();
        this._buildLamparaColgante();
        this._buildLuces();
        this._buildSupay();
        this._buildParticulasPolvo();

        this._onResize = this._onResize.bind(this);
        window.addEventListener('resize', this._onResize);
        this._onResize();
    }

    // ══════════════════════════════════════════════════════════════════════
    // CONSTRUCCIÓN
    // ══════════════════════════════════════════════════════════════════════

    _buildSocavon() {
        this._texRoca = _crearTexturaRocaMenu();
        this._matRoca = new THREE.MeshStandardMaterial({
            map:       this._texRoca,
            bumpMap:   this._texRoca,
            bumpScale: 0.18,
            color:     0xc29e7a,
            roughness: 0.88,
            metalness: 0.05,
            side:      THREE.BackSide,
        });

        // Bóveda orgánica excavada (cilindro deformado con ruido determinista)
        const gBoveda = new THREE.CylinderGeometry(RADIO_TUNEL, RADIO_TUNEL, LARGO_TUNEL, 28, 32, true);
        gBoveda.rotateX(Math.PI / 2);
        const pos = gBoveda.attributes.position;
        for (let i = 0; i < pos.count; i++) {
            const vx = pos.getX(i);
            const vy = pos.getY(i);
            const vz = pos.getZ(i);
            // Aplastar ligeramente abajo para suelo plano y deformar paredes/techo como roca excavada
            const ruido = (Math.sin(vz * 1.4 + vx * 2.1) * 0.20)
                        + (Math.cos(vy * 2.5 - vz * 0.9) * 0.16)
                        + (_hash(i * 0.37) - 0.5) * 0.12;
            pos.setX(i, vx * (1 + ruido * 0.25));
            pos.setY(i, vy < -0.6 ? -0.6 : vy * (1 + ruido * 0.22) + 1.35);
        }
        gBoveda.computeVertexNormals();

        const mBoveda = new THREE.Mesh(gBoveda, this._matRoca);
        mBoveda.position.set(0.3, 0, -LARGO_TUNEL / 2 + 1.5);
        this._escena.add(mBoveda);

        // Suelo húmedo con reflejos cálidos
        this._matSuelo = new THREE.MeshStandardMaterial({
            map:       this._texRoca,
            bumpMap:   this._texRoca,
            bumpScale: 0.12,
            color:     0x5c4632,
            roughness: 0.32,
            metalness: 0.18,
        });
        const gSuelo = new THREE.PlaneGeometry(RADIO_TUNEL * 2.1, LARGO_TUNEL);
        const mSuelo = new THREE.Mesh(gSuelo, this._matSuelo);
        mSuelo.rotation.x = -Math.PI / 2;
        mSuelo.position.set(0.3, 0.0, -LARGO_TUNEL / 2 + 1.5);
        this._escena.add(mSuelo);

        // Marcos de madera rústica espaciados
        this._matViga = new THREE.MeshStandardMaterial({ color: 0x3a2414, roughness: 0.95 });
        const gPoste = new THREE.CylinderGeometry(0.10, 0.12, 3.3, 7);
        const gDintel = new THREE.CylinderGeometry(0.11, 0.11, 3.4, 7);
        for (let z = -2; z >= -24; z -= 4.2) {
            const pIzq = new THREE.Mesh(gPoste, this._matViga);
            pIzq.position.set(-1.35, 1.65, z);
            const pDer = new THREE.Mesh(gPoste, this._matViga);
            pDer.position.set(1.95, 1.65, z);
            const dint = new THREE.Mesh(gDintel, this._matViga);
            dint.rotation.z = Math.PI / 2;
            dint.position.set(0.3, 3.25, z);
            this._escena.add(pIzq, pDer, dint);
        }

        this._disposables.push(gBoveda, gSuelo, gPoste, gDintel);
    }

    _buildRieles() {
        this._matRiel = new THREE.MeshStandardMaterial({ color: 0x5c534a, roughness: 0.45, metalness: 0.75 });
        const gRiel = new THREE.BoxGeometry(0.06, 0.07, LARGO_TUNEL);
        [-0.25, 0.85].forEach(rx => {
            const riel = new THREE.Mesh(gRiel, this._matRiel);
            riel.position.set(rx, 0.035, -LARGO_TUNEL / 2 + 1.5);
            this._escena.add(riel);
        });
        const gDurm = new THREE.BoxGeometry(1.5, 0.05, 0.14);
        for (let z = 0; z >= -24; z -= 0.75) {
            const durm = new THREE.Mesh(gDurm, this._matViga);
            durm.position.set(0.3, 0.02, z);
            this._escena.add(durm);
        }
        this._disposables.push(gRiel, gDurm);
    }

    _buildLamparaColgante() {
        // Pivote en el techo, en el tercio derecho del encuadre (como la foto de referencia)
        this._pivoteLampara = new THREE.Group();
        this._pivoteLampara.position.set(1.05, 3.45, -2.6);
        this._escena.add(this._pivoteLampara);

        this._matCable = new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.9 });
        const gCable = new THREE.CylinderGeometry(0.014, 0.014, 1.45, 6);
        const mCable = new THREE.Mesh(gCable, this._matCable);
        mCable.position.y = -0.725;
        this._pivoteLampara.add(mCable);

        // Casquillo metálico
        const gCasq = new THREE.CylinderGeometry(0.055, 0.065, 0.12, 8);
        const mCasq = new THREE.Mesh(gCasq, this._matRiel);
        mCasq.position.y = -1.48;
        this._pivoteLampara.add(mCasq);

        // Bombilla incandescente cálida con filamento brillante
        this._matBombilla = new THREE.MeshStandardMaterial({
            color:             0xffdd99,
            emissive:          0xff9922,
            emissiveIntensity: 3.2,
            roughness:         0.2,
        });
        const gBomb = new THREE.SphereGeometry(0.11, 12, 10);
        const mBomb = new THREE.Mesh(gBomb, this._matBombilla);
        mBomb.scale.set(0.88, 1.25, 0.88);
        mBomb.position.y = -1.62;
        this._pivoteLampara.add(mBomb);

        // Luz principal cálida colgada de la bombilla
        this._luzBombilla = new THREE.PointLight(0xff9c3a, 7.5, 19, 1.35);
        this._luzBombilla.position.set(0, -1.65, 0);
        this._pivoteLampara.add(this._luzBombilla);

        this._disposables.push(gCable, gCasq, gBomb);
    }

    _buildLuces() {
        // Luz ambiental tenue de cueva para que el túnel nunca quede 100% negro
        this._luzAmb = new THREE.HemisphereLight(0x3a281c, 0x120c08, 0.55);
        this._escena.add(this._luzAmb);

        // Foco lejano tenue al fondo del túnel (crea silueta a contraluz)
        this._luzFondo = new THREE.PointLight(0xff5511, 3.0, 14, 1.5);
        this._luzFondo.position.set(0.3, 2.3, -15.5);
        this._escena.add(this._luzFondo);

        this._matFocoFondo = new THREE.MeshBasicMaterial({ color: 0xffaa55 });
        const gFoco = new THREE.SphereGeometry(0.07, 8, 6);
        const mFoco = new THREE.Mesh(gFoco, this._matFocoFondo);
        mFoco.position.copy(this._luzFondo.position);
        this._escena.add(mFoco);
        this._disposables.push(gFoco);
    }

    _buildSupay() {
        // Rig real del Supay (ya viene escalado ~2.25 m en TioRig) para entrar completo bajo el dintel
        this._tioRig = new TioRig(this._escena);
        this._tioRig._grupo.position.set(0.3, 0, -8.5);
        this._tioRig._grupo.rotation.y = Math.PI; // mirando hacia la cámara (+Z)
        this._tioRig._targetYaw = Math.PI;        // evita que _tickInterpolacion lo gire de espaldas
        this._tioRig._grupo.visible = false;
        this._supayVisibleAntes = false;

        // Luz dramática para recortar la silueta y rostro del Supay cuando aparece
        this._luzSupay = new THREE.PointLight(0xff2200, 0, 8, 1.4);
        this._luzSupay.position.set(0.3, 1.9, -6.2);
        this._escena.add(this._luzSupay);
    }

    _buildParticulasPolvo() {
        const N = 110;
        const geo = new THREE.SphereGeometry(0.018, 4, 4);
        this._matPolvo = new THREE.MeshBasicMaterial({
            color: 0xffd299, transparent: true, opacity: 0.42,
        });
        this._polvoInst = new THREE.InstancedMesh(geo, this._matPolvo, N);
        this._polvoPos  = new Float32Array(N * 3);
        this._polvoVel  = new Float32Array(N * 3);
        this._polvoM4   = new THREE.Matrix4();

        for (let i = 0; i < N; i++) {
            const x = -1.4 + _hash(i * 2.1) * 3.4;
            const y = 0.25 + _hash(i * 3.3) * 2.8;
            const z = -_hash(i * 4.7) * 14.0;
            this._polvoPos[i * 3    ] = x;
            this._polvoPos[i * 3 + 1] = y;
            this._polvoPos[i * 3 + 2] = z;
            this._polvoVel[i * 3    ] = (_hash(i * 5.1) - 0.5) * 0.004;
            this._polvoVel[i * 3 + 1] = (_hash(i * 6.3) - 0.3) * 0.003;
            this._polvoVel[i * 3 + 2] = (_hash(i * 7.7) - 0.5) * 0.004;
            this._polvoM4.setPosition(x, y, z);
            this._polvoInst.setMatrixAt(i, this._polvoM4);
        }
        this._polvoInst.instanceMatrix.needsUpdate = true;
        this._escena.add(this._polvoInst);
        this._disposables.push(geo);
    }

    // ══════════════════════════════════════════════════════════════════════
    // API PÚBLICA
    // ══════════════════════════════════════════════════════════════════════

    iniciar() {
        if (this._activo) return;
        this._activo = true;
        this._tAnterior = performance.now();
        this._loop();
    }

    detener() {
        this._activo = false;
        if (this._rafId !== null) {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
    }

    dispose() {
        this.detener();
        window.removeEventListener('resize', this._onResize);

        if (this._tioRig) { this._tioRig.dispose(); this._tioRig = null; }
        this._disposables.forEach(d => { try { d.dispose(); } catch (_) {} });
        this._disposables = [];

        [this._texRoca, this._matRoca, this._matSuelo, this._matViga,
         this._matRiel, this._matCable, this._matBombilla, this._matFocoFondo,
         this._matPolvo].forEach(m => { if (m) try { m.dispose(); } catch (_) {} });

        [this._luzAmb, this._luzBombilla, this._luzFondo, this._luzSupay].forEach(l => {
            if (l) try { l.dispose(); } catch (_) {}
        });

        this._renderer.dispose();
    }

    // ══════════════════════════════════════════════════════════════════════
    // BUCLE DE ANIMACIÓN (SIN new THREE.*)
    // ══════════════════════════════════════════════════════════════════════

    _loop() {
        if (!this._activo) return;
        this._rafId = requestAnimationFrame(() => this._loop());

        const ahora = performance.now();
        const dt    = Math.min((ahora - this._tAnterior) / 1000, 0.1);
        this._tAnterior = ahora;
        this._t += dt;

        this._tickCamara();
        this._tickLamparaYSupay(dt);
        this._tickPolvo(dt);

        if (this._audio) {
            this._tGoteo -= dt;
            if (this._tGoteo <= 0) {
                this._tGoteo = 3.5 + Math.random() * 4.5;
                this._audio.crepitoVela();
            }
        }

        this._renderer.render(this._escena, this._camara);
    }

    _tickCamara() {
        // Respiración cinematográfica sutil en la entrada del socavón
        const oscX = Math.sin(this._t * 0.28) * 0.06;
        const oscY = Math.sin(this._t * 0.45) * 0.025;
        this._camara.position.set(-0.25 + oscX, CAM_Y + oscY, 1.2);
        this._camara.lookAt(0.45 + oscX * 0.4, CAM_Y - 0.06 + oscY * 0.4, -10);
    }

    _tickLamparaYSupay(dt) {
        const t = this._t;

        // Balanceo pendular realista de la bombilla colgante
        this._pivoteLampara.rotation.z = Math.sin(t * 0.95) * 0.055;
        this._pivoteLampara.rotation.x = Math.cos(t * 0.72) * 0.025;

        // Ciclo dramático de 21.0 s:
        //  0.0 -  2.0s: túnel estable vacío
        //  2.0 -  2.4s: falla eléctrica rápida
        //  2.4 -  7.4s: 1ra aparición — se queda parado un largo rato (5s) mirando al frente
        //  7.4 -  7.8s: apagón breve (desaparece)
        //  7.8 - 15.8s: largo rato sin que aparezca nada (8s)
        // 15.8 - 16.2s: falla eléctrica intensa
        // 16.2 - 17.7s: 2da aparición — aparece al fondo y corre rápido hacia adelante
        // 17.7 - 18.2s: apagón brusco (desaparece)
        // 18.2 - 21.0s: luz normal y túnel vacío
        const fase = t % 21.0;
        let factorLuz = 0.92 + 0.06 * Math.sin(t * 13.7) + 0.02 * Math.sin(t * 31.1);
        let mostrarSupay = false;
        let estadoSupay = 'quieto'; // 'quieto' | 'corre'

        if (fase >= 2.0 && fase < 2.4) {
            factorLuz = Math.abs(Math.sin(t * 48)) * 0.35;
        } else if (fase >= 2.4 && fase < 7.4) {
            // Parado un largo rato mirando de frente
            factorLuz = 0.65 + 0.25 * Math.sin(t * 7.0);
            mostrarSupay = true;
            estadoSupay = 'quieto';
        } else if (fase >= 7.4 && fase < 7.8) {
            factorLuz = 0.05; // apagón breve
        } else if (fase >= 15.8 && fase < 16.2) {
            factorLuz = Math.abs(Math.sin(t * 52)) * 0.30;
        } else if (fase >= 16.2 && fase < 17.7) {
            // Aparece al fondo y corre rápido hacia adelante con destellos
            factorLuz = 0.45 + 0.55 * Math.abs(Math.sin(t * 28.0));
            mostrarSupay = true;
            estadoSupay = 'corre';
        } else if (fase >= 17.7 && fase < 18.2) {
            factorLuz = 0.04; // apagón brusco
        }

        this._luzBombilla.intensity = 7.5 * factorLuz;
        this._matBombilla.emissiveIntensity = 3.2 * factorLuz;
        this._luzFondo.intensity = mostrarSupay ? (estadoSupay === 'corre' ? 5.8 : 4.6) : 2.6 * factorLuz;

        if (this._tioRig) {
            this._tioRig._grupo.visible = mostrarSupay;
            if (mostrarSupay) {
                let zActual;
                if (estadoSupay === 'quieto') {
                    zActual = -10.5;
                    this._tioRig._modo = 0;
                } else {
                    // Corre rápido desde el fondo (-13.5) hacia adelante (-4.2)
                    const progreso = (fase - 16.2) / 1.5;
                    zActual = -13.5 + progreso * 9.3;
                    this._tioRig._modo = 2;
                }
                this._tioRig._grupo.position.z = zActual;
                this._tioRig.tick(dt);
                if (this._luzSupay) {
                    this._luzSupay.position.z = zActual + 2.2;
                    this._luzSupay.intensity = (estadoSupay === 'corre' ? 4.0 : 2.5) * factorLuz;
                }
            } else if (this._luzSupay) {
                this._luzSupay.intensity = 0;
            }
        }
    }

    _tickPolvo(dt) {
        const N  = this._polvoInst.count;
        const m4 = this._polvoM4;
        for (let i = 0; i < N; i++) {
            this._polvoPos[i * 3    ] += this._polvoVel[i * 3    ] * dt * 60;
            this._polvoPos[i * 3 + 1] += this._polvoVel[i * 3 + 1] * dt * 60;
            this._polvoPos[i * 3 + 2] += this._polvoVel[i * 3 + 2] * dt * 60;

            const x = this._polvoPos[i * 3];
            const y = this._polvoPos[i * 3 + 1];
            const z = this._polvoPos[i * 3 + 2];
            if (x < -1.5 || x > 2.1)  this._polvoVel[i * 3    ] *= -1;
            if (y < 0.2  || y > 3.2)  this._polvoVel[i * 3 + 1] *= -1;
            if (z < -15  || z > 0.5)  this._polvoVel[i * 3 + 2] *= -1;

            m4.setPosition(
                this._polvoPos[i * 3],
                this._polvoPos[i * 3 + 1],
                this._polvoPos[i * 3 + 2]
            );
            this._polvoInst.setMatrixAt(i, m4);
        }
        this._polvoInst.instanceMatrix.needsUpdate = true;
    }

    _onResize() {
        const w = this._canvas.clientWidth  || window.innerWidth;
        const h = this._canvas.clientHeight || window.innerHeight;
        if (w === 0 || h === 0) return;
        this._renderer.setSize(w, h, false);
        this._camara.aspect = w / h;
        this._camara.updateProjectionMatrix();
    }
}
