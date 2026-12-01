/**
 * linterna_fp.js — Viewmodel en primera persona: antebrazo, mano y linterna realista
 *
 * Se adjunta a la cámara FP activa del minero observado. Incluye:
 *  - Brazo con manga de overol, antebrazo, palma, pulgar y cuatro dedos envolviendo
 *    el cuerpo metálico de la linterna minera.
 *  - Haz realista mediante SpotLight con textura procedural de lente (hotspot central,
 *    anillo reflector y borde circular nítido) + sombra opcional según preset.
 *  - Cono volumétrico sutil de polvo iluminado y luz local de relleno para la mano.
 *  - Balanceo por caminata, inercia al girar la cámara y temblor por terror.
 *
 * Cero asignaciones en actualizar(); recursos limpiados en dispose().
 */

import * as THREE from 'three';

/** Genera la textura radial (cookie/gobo) para proyectar un haz de linterna realista. */
function crearTexturaHazLinterna(size = 256) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d');
    const c = size / 2;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, size, size);

    // Gradiente principal del haz: hotspot intenso, caída realista y corte circular definido
    const grad = ctx.createRadialGradient(c, c, size * 0.02, c, c, size * 0.48);
    grad.addColorStop(0.00, 'rgba(255, 252, 244, 1.00)');
    grad.addColorStop(0.22, 'rgba(255, 246, 228, 0.96)');
    grad.addColorStop(0.48, 'rgba(255, 234, 200, 0.72)');
    grad.addColorStop(0.76, 'rgba(235, 212, 178, 0.36)');
    grad.addColorStop(0.88, 'rgba(245, 224, 192, 0.42)'); // sutil anillo del reflector
    grad.addColorStop(0.95, 'rgba(200, 180, 155, 0.14)');
    grad.addColorStop(1.00, 'rgba(0, 0, 0, 0.00)');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(c, c, size * 0.49, 0, Math.PI * 2);
    ctx.fill();

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
}

export class LinternaFP {
    /**
     * @param {boolean} sombrasActivas - Si el renderer tiene shadowMap habilitado
     * @param {number}  mapSize        - Tamaño de mapa de sombras (512 o 1024)
     */
    constructor(sombrasActivas = true, mapSize = 1024) {
        this._geoms = [];
        this._mats  = [];
        this._texs  = [];

        this._raiz = new THREE.Group();
        this._raiz.name = 'viewmodel_linterna_fp';

        // Pivote animado (inercia, caminata, temblor) — siempre visible=true para no recompilar shaders de luces
        this._manoGrupo = new THREE.Group();
        this._manoGrupo.position.set(0.24, -0.22, -0.34);
        this._manoGrupo.rotation.set(0.05, 0.15, -0.05);
        this._raiz.add(this._manoGrupo);

        // Subgrupo visual de brazo + linterna (este sí puede ocultarse al salir de FP)
        this._modeloGrupo = new THREE.Group();
        this._manoGrupo.add(this._modeloGrupo);
        this._activa = true;

        // Estado de animación (sin new en actualizar)
        this._t            = 0;
        this._faseCam      = 0;
        this._walkBlend    = 0;
        this._swayX        = 0;
        this._swayY        = 0;
        this._swayVelX     = 0;
        this._swayVelY     = 0;
        this._prevYaw      = null;
        this._prevPitch    = null;
        this._intensidadSuave = 1.0;

        this._construirBrazoYLinterna();
        this._construirLuces(sombrasActivas, mapSize);
    }

    get grupo() { return this._raiz; }
    get activa() { return this._activa; }

    /**
     * Activa o desactiva visualmente el viewmodel y sus luces modulando intensity=0
     * (sin ocultar _spotLight/_luzMano para no recompilar shaders en Three.js).
     */
    setActiva(activa) {
        this._activa = !!activa;
        this._raiz.visible = true;
        if (this._modeloGrupo) this._modeloGrupo.visible = this._activa;
        if (!this._activa) {
            if (this._conoVol) this._conoVol.visible = false;
            if (this._spotLight) { this._spotLight.visible = true; this._spotLight.intensity = 0; }
            if (this._luzMano)   { this._luzMano.visible = true;   this._luzMano.intensity = 0; }
        }
    }

    _G(geo) { this._geoms.push(geo); return geo; }
    _M(params) {
        const m = new THREE.MeshStandardMaterial(params);
        this._mats.push(m);
        return m;
    }

    _construirBrazoYLinterna() {
        const matPiel = this._M({
            color: 0xb9825d,
            roughness: 0.72,
            metalness: 0.02,
            emissive: 0x1a0b05,
            emissiveIntensity: 0.14,
        });
        const matPielSombra = this._M({
            color: 0x9c6848,
            roughness: 0.78,
            metalness: 0.02,
            emissive: 0x120703,
            emissiveIntensity: 0.10,
        });
        this._matManga = this._M({
            color: 0x3b5b7a,
            roughness: 0.90,
            metalness: 0.04,
            emissive: 0x090d12,
            emissiveIntensity: 0.12,
        });
        const matPuno = this._M({
            color: 0x2a333d,
            roughness: 0.92,
            metalness: 0.05,
        });
        const matMetal = this._M({
            color: 0x1c2026,
            roughness: 0.34,
            metalness: 0.82,
        });
        const matMetalOsc = this._M({
            color: 0x121418,
            roughness: 0.48,
            metalness: 0.70,
        });
        const matBoton = this._M({
            color: 0xd9481c,
            roughness: 0.55,
            metalness: 0.1,
        });
        this._matLente = this._M({
            color: 0xfff7e6,
            emissive: 0xffebb8,
            emissiveIntensity: 2.2,
            roughness: 0.12,
            metalness: 0.05,
        });

        // ── Brazo / antebrazo entrando desde la esquina inferior derecha ──
        const brazo = new THREE.Group();
        brazo.position.set(0.032, -0.028, 0.065);
        brazo.rotation.set(0.26, -0.34, 0.18);
        this._modeloGrupo.add(brazo);

        const antebrazo = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.033, 0.042, 0.21, 18)),
            matPiel
        );
        antebrazo.rotation.x = Math.PI / 2;
        antebrazo.position.set(0, 0, 0.095);
        brazo.add(antebrazo);

        const puno = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.045, 0.047, 0.035, 18)),
            matPuno
        );
        puno.rotation.x = Math.PI / 2;
        puno.position.set(0, 0, 0.19);
        brazo.add(puno);

        const manga = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.047, 0.058, 0.24, 18)),
            this._matManga
        );
        manga.rotation.x = Math.PI / 2;
        manga.position.set(0, 0, 0.31);
        brazo.add(manga);

        // ── Mano (palma + dorso + nudillos) ──────────────────────────────
        const palma = new THREE.Mesh(
            this._G(new THREE.SphereGeometry(0.042, 16, 12)),
            matPiel
        );
        palma.scale.set(0.82, 0.72, 1.32);
        palma.position.set(0.024, -0.008, 0.012);
        palma.rotation.y = -0.15;
        this._modeloGrupo.add(palma);

        // Pulgar apoyado en el costado superior izquierdo de la linterna
        const pulgarBase = new THREE.Mesh(
            this._G(new THREE.CapsuleGeometry(0.0115, 0.030, 6, 12)),
            matPiel
        );
        pulgarBase.position.set(-0.006, 0.024, 0.004);
        pulgarBase.rotation.set(Math.PI / 2 + 0.18, 0, 0.42);
        this._modeloGrupo.add(pulgarBase);

        const pulgarPunta = new THREE.Mesh(
            this._G(new THREE.CapsuleGeometry(0.0095, 0.022, 6, 12)),
            matPiel
        );
        pulgarPunta.position.set(-0.016, 0.026, -0.028);
        pulgarPunta.rotation.set(Math.PI / 2 - 0.10, 0, 0.22);
        this._modeloGrupo.add(pulgarPunta);

        // Cuatro dedos envolviendo el cuerpo de la linterna desde la derecha
        const offsetsZ = [-0.036, -0.014, 0.008, 0.030];
        const radios   = [0.0095, 0.0098, 0.0092, 0.0082];
        for (let i = 0; i < 4; i++) {
            const zD = offsetsZ[i];
            const rD = radios[i];
            const nudillo = new THREE.Mesh(
                this._G(new THREE.CapsuleGeometry(rD, 0.026, 6, 10)),
                matPiel
            );
            nudillo.position.set(0.021, 0.015, zD);
            nudillo.rotation.z = Math.PI / 2 - 0.55;
            this._modeloGrupo.add(nudillo);

            const falange = new THREE.Mesh(
                this._G(new THREE.CapsuleGeometry(rD * 0.92, 0.026, 6, 10)),
                matPielSombra
            );
            falange.position.set(0.004, -0.021, zD);
            falange.rotation.z = Math.PI / 2 + 0.35;
            this._modeloGrupo.add(falange);
        }

        // ── Linterna metálica minera ─────────────────────────────────────
        const linterna = new THREE.Group();
        this._modeloGrupo.add(linterna);

        // Tapa trasera
        const tapa = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.022, 0.021, 0.028, 20)),
            matMetalOsc
        );
        tapa.rotation.x = Math.PI / 2;
        tapa.position.z = 0.072;
        linterna.add(tapa);

        // Cuerpo cilíndrico de agarre
        const cuerpo = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.0205, 0.0205, 0.125, 22)),
            matMetal
        );
        cuerpo.rotation.x = Math.PI / 2;
        cuerpo.position.z = -0.002;
        linterna.add(cuerpo);

        // Anillos moleteados de agarre
        for (const zRing of [-0.042, 0.044]) {
            const anillo = new THREE.Mesh(
                this._G(new THREE.TorusGeometry(0.0212, 0.0024, 8, 22)),
                matMetalOsc
            );
            anillo.position.z = zRing;
            linterna.add(anillo);
        }

        // Botón interruptor superior
        const boton = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.0055, 0.006, 0.008, 12)),
            matBoton
        );
        boton.position.set(0, 0.022, -0.048);
        linterna.add(boton);

        // Cuello / cabezal acampanado
        const cabezal = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.035, 0.022, 0.062, 24)),
            matMetal
        );
        cabezal.rotation.x = Math.PI / 2;
        cabezal.position.z = -0.094;
        linterna.add(cabezal);

        // Bisel protector frontal
        const bisel = new THREE.Mesh(
            this._G(new THREE.CylinderGeometry(0.037, 0.035, 0.018, 24)),
            matMetalOsc
        );
        bisel.rotation.x = Math.PI / 2;
        bisel.position.z = -0.132;
        linterna.add(bisel);

        // Lente frontal luminosa (mira hacia -Z)
        const lente = new THREE.Mesh(
            this._G(new THREE.CircleGeometry(0.031, 22)),
            this._matLente
        );
        lente.rotation.y = Math.PI;
        lente.position.z = -0.1415;
        linterna.add(lente);
    }

    _construirLuces(sombrasActivas, mapSize) {
        this._texHaz = crearTexturaHazLinterna(256);
        this._texs.push(this._texHaz);

        // Haz principal potente con textura de lente realista
        this._spotLight = new THREE.SpotLight(0xfff4dc, 34.0, 32.0, 0.52, 0.38, 1.15);
        this._spotLight.map = this._texHaz;
        this._spotLight.position.set(0, 0, -0.145);
        this._spotLight.castShadow = !!sombrasActivas;
        if (sombrasActivas) {
            this._spotLight.shadow.mapSize.set(mapSize, mapSize);
            this._spotLight.shadow.camera.near = 0.25;
            this._spotLight.shadow.camera.far  = 28.0;
            this._spotLight.shadow.bias        = -0.0006;
        }
        this._manoGrupo.add(this._spotLight);

        this._target = new THREE.Object3D();
        this._target.position.set(-0.22, 0.04, -10.0);
        this._manoGrupo.add(this._target);
        this._spotLight.target = this._target;

        // Cono volumétrico sutil de polvo iluminado frente a la lente
        const geoCono = this._G(new THREE.ConeGeometry(0.75, 2.8, 20, 1, true));
        geoCono.translate(0, -1.4, 0);
        geoCono.rotateX(Math.PI / 2);
        const matCono = new THREE.MeshBasicMaterial({
            color: 0xffe8c4,
            transparent: true,
            opacity: 0.026,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
        });
        this._mats.push(matCono);
        this._conoVol = new THREE.Mesh(geoCono, matCono);
        this._conoVol.position.set(0, 0, -0.14);
        this._manoGrupo.add(this._conoVol);

        // Luz local de relleno para iluminar el dorso de la mano y el metal sin afectar paredes
        this._luzMano = new THREE.PointLight(0xffdcb2, 0.65, 0.85, 2.0);
        this._luzMano.position.set(0.10, -0.08, -0.26);
        this._raiz.add(this._luzMano);
    }

    /**
     * Actualiza animación, inercia, color de manga y estado del haz en cada frame.
     * Sin asignaciones de objetos.
     *
     * @param {number} dt
     * @param {Object} estado
     */
    actualizar(dt, estado) {
        this._t += dt;

        const {
            moviendo    = false,
            nivelCarga  = 0,
            yaw         = 0,
            pitch       = 0,
            linternaOn  = true,
            intensidad  = 3.0,
            terror      = 0,
            colorTraje  = 0x3b5b7a,
        } = estado;

        if (this._matManga.color.getHex() !== colorTraje) {
            this._matManga.color.setHex(colorTraje);
        }

        // 1) Inercia al girar la cámara (sway)
        if (this._prevYaw !== null) {
            let dYaw = yaw - this._prevYaw;
            while (dYaw >  Math.PI) dYaw -= Math.PI * 2;
            while (dYaw < -Math.PI) dYaw += Math.PI * 2;
            const dPitch = pitch - this._prevPitch;

            this._swayVelX += THREE.MathUtils.clamp(-dYaw * 0.42, -0.08, 0.08);
            this._swayVelY += THREE.MathUtils.clamp(-dPitch * 0.35, -0.06, 0.06);
        }
        this._prevYaw   = yaw;
        this._prevPitch = pitch;

        const kSway = 85;
        const cSway = 14;
        this._swayVelX += (-kSway * this._swayX - cSway * this._swayVelX) * dt;
        this._swayVelY += (-kSway * this._swayY - cSway * this._swayVelY) * dt;
        this._swayX = THREE.MathUtils.clamp(this._swayX + this._swayVelX * dt, -0.045, 0.045);
        this._swayY = THREE.MathUtils.clamp(this._swayY + this._swayVelY * dt, -0.035, 0.035);

        // 2) Balanceo por caminata + respiración idle
        const targetWalk = moviendo ? 1.0 : 0.0;
        this._walkBlend += (targetWalk - this._walkBlend) * Math.min(1, dt * 8);
        const velPaso = nivelCarga >= 2 ? 6.2 : 9.4;
        this._faseCam = (this._faseCam + velPaso * dt * (0.25 + 0.75 * this._walkBlend)) % (Math.PI * 2);

        const walkX = Math.cos(this._faseCam * 0.5) * 0.011 * this._walkBlend;
        const walkY = -Math.abs(Math.sin(this._faseCam * 0.5)) * 0.015 * this._walkBlend;
        const breathY = Math.sin(this._t * 1.9) * 0.0035 * (1 - this._walkBlend);

        // 3) Temblor sutil cuando El Tío está cerca/persiguiendo
        const ampTemblor = terror > 0.35 ? (terror - 0.35) * 0.004 : 0;
        const temblorX = Math.sin(this._t * 31.0) * ampTemblor;
        const temblorY = Math.cos(this._t * 27.0) * ampTemblor;

        this._manoGrupo.position.set(
            0.24 + this._swayX + walkX + temblorX,
            -0.22 + this._swayY + walkY + breathY + temblorY,
            -0.34
        );
        this._manoGrupo.rotation.set(
            0.05 + this._swayY * 1.2 + walkY * 1.5,
            0.15 + this._swayX * 1.5,
            -0.05 - this._swayX * 0.8
        );

        // 4) Haz, parpadeo y lente
        const factorIntensidad = linternaOn ? Math.max(0.05, intensidad / 4.8) : 0;
        this._intensidadSuave += (factorIntensidad - this._intensidadSuave) * Math.min(1, dt * 20);

        this._spotLight.visible = true;
        this._luzMano.visible   = true;
        if (!this._activa) {
            this._conoVol.visible = false;
            this._spotLight.intensity = 0;
            this._luzMano.intensity   = 0;
            return;
        }
        this._conoVol.visible   = linternaOn;
        this._spotLight.intensity = linternaOn ? 34.0 * this._intensidadSuave : 0;
        this._luzMano.intensity   = linternaOn ? 0.65 * Math.min(1.1, this._intensidadSuave) : 0.06;
        this._matLente.emissiveIntensity = linternaOn ? 2.2 * this._intensidadSuave : 0.04;
    }

    /** Reinicia el rastreo angular al cambiar de cámara para evitar saltos de inercia. */
    resetearInercia() {
        this._prevYaw   = null;
        this._prevPitch = null;
        this._swayX = this._swayY = this._swayVelX = this._swayVelY = 0;
    }

    dispose() {
        if (this._raiz.parent) this._raiz.parent.remove(this._raiz);
        if (this._spotLight) this._spotLight.dispose();
        if (this._luzMano)   this._luzMano.dispose();
        for (const g of this._geoms) g.dispose();
        for (const m of this._mats)  m.dispose();
        for (const t of this._texs)  t.dispose();
        this._geoms.length = 0;
        this._mats.length  = 0;
        this._texs.length  = 0;
    }
}
