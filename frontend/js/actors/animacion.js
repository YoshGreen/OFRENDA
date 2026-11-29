/**
 * animacion.js — Animaciones de evento para los mineros
 *
 * Lanza animaciones únicas (one-shot) sobre el rig de un minero
 * en respuesta a eventos del frame del servidor.
 *
 * Eventos soportados:
 *   picó         → 2-3 golpes de pico (balanceo del brazo)
 *   ofrendó      → se arrodilla brevemente
 *   soltó        → sacude los hombros (soltar saco)
 *   atrapado     → se pliega hacia el suelo
 *   sin_batería  → cae de rodillas en cámara lenta
 *   escapó       → inclinación hacia adelante, acelera
 *
 * Los eventos one-shot se encolan; si llega otro antes de que el
 * actual termine, se descarta el nuevo (una animación a la vez por minero).
 *
 * No usa THREE.AnimationMixer (Fase 5 = control manual de poses).
 */

import * as THREE from 'three';

export class GestorAnimaciones {
    /**
     * @param {import('./minero_rig.js').MineroRig[]} rigs - Array de MineroRig
     */
    constructor(rigs) {
        this._rigs = rigs;
        /** Array de {id, nombre, t, duracion, cb(rig, t01)} */
        this._activas = [];
    }

    // ────────────────────────────────────────────────────────────────────
    // API PÚBLICA
    // ────────────────────────────────────────────────────────────────────

    /**
     * Procesa la lista de eventos del frame y lanza animaciones.
     * @param {string[]} eventos - Eventos del frame del servidor
     * @param {number}   turno   - Turno actual
     */
    procesarEventos(eventos, turno) {
        if (!eventos || eventos.length === 0) return;

        for (const ev of eventos) {
            const mineroId = _extraerMineroId(ev);
            if (mineroId === null) continue;

            const tipo = _clasificarEvento(ev);
            if (!tipo) continue;

            // No apilar más de 1 animación por minero
            if (this._activas.some(a => a.id === mineroId)) continue;

            this._lanzar(mineroId, tipo);
        }
    }

    /**
     * Avanza todas las animaciones activas.
     * @param {number} dt - Delta time en segundos
     */
    tick(dt) {
        for (let i = this._activas.length - 1; i >= 0; i--) {
            const anim = this._activas[i];
            anim.t += dt;
            const t01 = Math.min(anim.t / anim.duracion, 1.0);

            const rig = this._rigs[anim.id];
            if (rig && rig.estaVivo) {
                anim.cb(rig, t01);
            }

            if (t01 >= 1.0) {
                this._activas.splice(i, 1);
            }
        }
    }

    // ────────────────────────────────────────────────────────────────────
    // PRIVADOS
    // ────────────────────────────────────────────────────────────────────

    _lanzar(id, tipo) {
        const defs = {
            pico:        { dur: 0.6, cb: _animPico       },
            ofrenda:     { dur: 1.2, cb: _animOfrenda    },
            soltar:      { dur: 0.4, cb: _animSoltar     },
            atrapado:    { dur: 0.8, cb: _animAtrapado   },
            sin_bateria: { dur: 1.5, cb: _animSinBateria },
            escapar:     { dur: 0.5, cb: _animEscapar    },
        };
        const def = defs[tipo];
        if (!def) return;

        this._activas.push({ id, t: 0, duracion: def.dur, cb: def.cb });
    }
}

// ════════════════════════════════════════════════════════════════════════
// FUNCIONES DE ANIMACIÓN (funciones puras, sin new)
// ════════════════════════════════════════════════════════════════════════

/** Golpes de pico: 2 ciclos rápidos del brazo derecho */
function _animPico(rig, t01) {
    if (!rig._brazoDer) return;
    const ang = Math.sin(t01 * Math.PI * 4) * Math.PI / 4;
    rig._brazoDer.rotation.x = ang;
}

/** Arrodillarse para ofrendar: bajar caderas, inclinar torso */
function _animOfrenda(rig, t01) {
    if (!rig._caderas || !rig._torso) return;
    const env = t01 < 0.4 ? t01 / 0.4
              : t01 < 0.8 ? 1.0
              : (1 - t01) / 0.2;
    rig._caderas.position.y = 0.95 - env * 0.25;
    rig._torso.rotation.x   = env * Math.PI / 6;
}

/** Soltar saco: sacudida de hombros */
function _animSoltar(rig, t01) {
    if (!rig._torso) return;
    rig._torso.rotation.z = Math.sin(t01 * Math.PI * 3) * 0.15 * (1 - t01);
}

/** Atrapado: se pliega al suelo (salvo si está en secuencia de jump scare) */
function _animAtrapado(rig, t01) {
    if (rig.capturado) return;
    if (!rig._caderas || !rig._torso) return;
    rig._caderas.position.y = THREE.MathUtils.lerp(0.95, 0.35, t01 * t01);
    rig._torso.rotation.x   = t01 * Math.PI / 2;
}

/** Sin batería: cae de rodillas progresivamente */
function _animSinBateria(rig, t01) {
    if (!rig._caderas) return;
    rig._caderas.position.y = THREE.MathUtils.lerp(0.95, 0.4, t01 * t01);
    if (rig._torso) rig._torso.rotation.x = t01 * Math.PI / 4;
}

/** Escapar: se inclina hacia adelante */
function _animEscapar(rig, t01) {
    if (!rig._torso) return;
    rig._torso.rotation.x = -t01 * Math.PI / 8;
}

// ════════════════════════════════════════════════════════════════════════
// HELPERS
// ════════════════════════════════════════════════════════════════════════

/** Extrae el índice (0-based) de minero de un string "M1 picó la veta" → 0 */
function _extraerMineroId(ev) {
    const m = ev.match(/M(\d+)/i);
    if (!m) return null;
    return parseInt(m[1], 10) - 1;
}

/** Clasifica el tipo de evento desde el texto */
function _clasificarEvento(ev) {
    const e = ev.toLowerCase();
    if (e.includes('picó') || e.includes('pico'))            return 'pico';
    if (e.includes('ofrendó') || e.includes('ofrenda'))      return 'ofrenda';
    if (e.includes('soltó') || e.includes('solto'))          return 'soltar';
    if (e.includes('atrapado') || e.includes('capturado'))   return 'atrapado';
    if (e.includes('sin batería') || e.includes('agotad'))   return 'sin_bateria';
    if (e.includes('escapó') || e.includes('escape'))        return 'escapar';
    return null;
}
