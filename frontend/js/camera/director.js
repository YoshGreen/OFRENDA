/**
 * director.js — Director de cámara automático (modo C)
 *
 * En modo director, cada 6+ segundos calcula la tensión de cada agente activo
 * y salta a la cámara del más tenso.
 *
 * Tensión de un minero:
 *   t = (1 / (distTio + 1))        — más cerca = más tenso
 *       + 0.4 si está ofrendando    — extra drama
 *       + 0.3 si está cargado (peso > 0.5) — drama de huida
 *
 * No asigna objetos en el bucle de animación (sigue reglas AGENTS.md).
 */

/** Intervalo mínimo entre cambios automáticos (ms) */
const INTERVALO_MIN_MS = 6000;
/** Distancia mínima al Tío para considerar "tensión alta" */
const _V3_TRABAJO = { x: 0, z: 0 }; // sin Three.js para evitar import circular

export class Director {
    /**
     * @param {import('./cameras.js').GestorCamaras} gestorCamaras
     */
    constructor(gestorCamaras) {
        this._gestor = gestorCamaras;
        this._activo = false;
        this._ultimoCambioMs = 0;
    }

    // ────────────────────────────────────────────────────────────────────
    // API PÚBLICA
    // ────────────────────────────────────────────────────────────────────

    /** Activa el modo director */
    activar() { this._activo = true; }

    /** Desactiva el modo director */
    desactivar() { this._activo = false; }

    /** @returns {boolean} */
    get activo() { return this._activo; }

    /**
     * Evalúa si hay que cambiar de cámara.
     * Llamar desde el bucle de render (antes de renderer.render).
     *
     * @param {Object} frame     - Último frame del servidor
     * @param {number} ahoraMs   - Tiempo actual en ms (performance.now())
     */
    tick(frame, ahoraMs) {
        if (!this._activo || !frame) return;
        if (ahoraMs - this._ultimoCambioMs < INTERVALO_MIN_MS) return;

        const mineros = frame.mineros;
        const tio = frame.tio;
        if (!mineros || !tio) return;

        let mejorId = -1;
        let mejorTension = -1;

        for (let i = 0; i < mineros.length; i++) {
            const m = mineros[i];
            if (!m.vivo || m.escapado) continue;

            const dFila = m.fila - tio.fila;
            const dCol = m.col - tio.col;
            const dist = Math.sqrt(dFila * dFila + dCol * dCol);

            let tension = 1 / (dist + 1);
            if (frame.offering_turns > 0) tension += 0.4;
            if (m.peso > 0) tension += 0.3 * Math.min(m.peso / 60, 1.0);

            if (tension > mejorTension) {
                mejorTension = tension;
                mejorId = i + 1; // id cámara: 1-based
            }
        }

        if (mejorId !== -1) {
            this._gestor.setCamara(mejorId);
            this._ultimoCambioMs = ahoraMs;
        }
    }
}
