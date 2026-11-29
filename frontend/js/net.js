/**
 * net.js — Capa de red: REST y WebSocket con el servidor.
 *
 * Uso:
 *   import { Net } from '/js/net.js';
 *   const net = new Net();
 *   const config = await net.fetchConfig();
 *   net.connect(onFrame, onClose);
 *   net.enviarStart({mode:'observer', ...});
 *   net.enviarInput({type:'move', dir:'W'});
 *   net.disconnect();
 */
export class Net {
  constructor() {
    /** @type {WebSocket|null} */
    this._ws = null;
    /** @type {((frame: object) => void)|null} */
    this._onFrame = null;
    /** @type {(() => void)|null} */
    this._onClose = null;
    /** Datos de config cacheados */
    this._config = null;
    /** Datos del mapa cacheados */
    this._mapa = null;
  }

  // ----------------------------------------------------------------
  // REST
  // ----------------------------------------------------------------

  /** Obtiene las constantes públicas del servidor. */
  async fetchConfig() {
    if (this._config) return this._config;
    const r = await fetch('/api/config');
    if (!r.ok) throw new Error(`/api/config error: ${r.status}`);
    this._config = await r.json();
    return this._config;
  }

  /**
   * Obtiene la matriz del mapa.
   * @param {number|null} seed - Semilla opcional; null = MAPA_BASE.
   */
  async fetchMapa(seed = null) {
    const url = seed == null ? '/api/map' : `/api/map?seed=${seed}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`/api/map error: ${r.status}`);
    this._mapa = await r.json();
    return this._mapa;
  }

  /** Obtiene la lista de cerebros disponibles. */
  async fetchBrains() {
    const r = await fetch('/api/brains');
    if (!r.ok) throw new Error(`/api/brains error: ${r.status}`);
    const data = await r.json();
    return data.brains ?? [];
  }

  /** Obtiene la lista de replays disponibles en bitácora. */
  async fetchReplays() {
    const r = await fetch('/api/replays');
    if (!r.ok) throw new Error(`/api/replays error: ${r.status}`);
    const data = await r.json();
    return data.replays ?? [];
  }

  // ----------------------------------------------------------------
  // WebSocket
  // ----------------------------------------------------------------

  /**
   * Abre la conexión WebSocket.
   * @param {(frame: object) => void} onFrame - Callback por cada frame recibido.
   * @param {() => void} onClose - Callback al cerrarse.
   */
  connect(onFrame, onClose) {
    this.disconnect();
    this._onFrame = onFrame;
    this._onClose = onClose;

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this._ws = new WebSocket(`${proto}://${location.host}/ws/game`);

    this._ws.addEventListener('message', (ev) => {
      try {
        const frame = JSON.parse(ev.data);
        this._onFrame?.(frame);
      } catch (e) {
        console.warn('[Net] Frame inválido:', e);
      }
    });

    this._ws.addEventListener('error', (e) => {
      console.error('[Net] Error WS:', e);
    });

    this._ws.addEventListener('close', () => {
      this._ws = null;
      this._onClose?.();
    });
  }

  /**
   * Espera a que el WebSocket esté abierto.
   * @returns {Promise<void>}
   */
  waitOpen() {
    return new Promise((resolve, reject) => {
      if (!this._ws) { reject(new Error('Sin WebSocket')); return; }
      if (this._ws.readyState === WebSocket.OPEN) { resolve(); return; }
      this._ws.addEventListener('open', () => resolve(), { once: true });
      this._ws.addEventListener('error', reject, { once: true });
    });
  }

  /** Cierra la conexión WebSocket. */
  disconnect() {
    if (this._ws) {
      try { this._ws.close(); } catch (_) {}
      this._ws = null;
    }
  }

  // ----------------------------------------------------------------
  // Mensajes de control
  // ----------------------------------------------------------------

  _send(obj) {
    if (this._ws?.readyState === WebSocket.OPEN) {
      this._ws.send(JSON.stringify(obj));
    }
  }

  /**
   * Envía el comando start al servidor.
   * @param {{
   *   mode: string, brains: object, num_miners: number,
   *   seed: number, difficulty: string, tick_ms: number,
   *   human_slot: number, debug: boolean, speed: number
   * }} cfg
   */
  enviarStart(cfg) {
    this._send({ cmd: 'start', ...cfg });
  }

  /**
   * Envía el input del humano.
   * @param {{type: string, dir?: string}} accion
   */
  enviarInput(accion) {
    this._send({ cmd: 'input', action: accion });
  }

  enviarPausa()      { this._send({ cmd: 'pause' }); }
  enviarReanudar()   { this._send({ cmd: 'resume' }); }
  enviarQuit()       { this._send({ cmd: 'quit' }); }

  /**
   * Cambia la velocidad de la simulación.
   * @param {number} speed - Multiplicador (0.5 – 8).
   */
  enviarVelocidad(speed) {
    this._send({ cmd: 'set_speed', speed });
  }

  get conectado() {
    return this._ws?.readyState === WebSocket.OPEN;
  }
}
