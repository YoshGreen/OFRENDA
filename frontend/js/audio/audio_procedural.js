/**
 * audio_procedural.js — Sistema de audio de El Tío de la Mina / OFRENDA
 *
 * Sin archivos externos: todo se sintetiza con Web Audio API.
 * Un solo AudioContext iniciado tras la primera interacción del usuario.
 *
 * Escenas de ambiente (con transición suave):
 *  - 'menu'    : drone místico andino + viento frío de altura + crepitar de vela
 *  - 'juego'   : caverna profunda con reverberación, sub-bajo opresivo, goteos y susurros
 *  - 'pausa'   : ambiente atenuado
 *  - 'informe' : calma tras la expedición
 *
 * Efectos (SFX):
 *  - pasoMinero(nivelCarga, corriendo)
 *  - pisadaTio()
 *  - picarPlata() / obtenerOro() / picarVeta()
 *  - ofrendaChalla()
 *  - rugidoTio()
 *  - jumpscareSupay()
 *  - muerteMinero(causa)
 *  - campanillaEscape()
 *  - victoria() / derrota()
 *  - crepitoVela()
 *
 * REGLAS (AGENTS.md):
 *  - Sin archivos de audio externos
 *  - Un solo AudioContext, iniciado tras gesto del usuario
 *  - Dispose limpio al llamar dispose()
 */

export class AudioProcedural {
    constructor() {
        this._ctx      = null;
        this._iniciado = false;
        this._escena   = 'menu';

        // ── Grafo de ganancia y efectos ──────────────────────────────────
        this._masterGain = null;
        this._compressor = null;
        this._ambGain    = null;
        this._sfxGain    = null;
        this._terrorGain = null;
        this._reverbNode = null;
        this._reverbGain = null;

        // ── Capas de ambiente (Menú vs Juego) ────────────────────────────
        this._menuAmbGain  = null;
        this._juegoAmbGain = null;
        this._nodosAmbiente = [];

        // ── Estado dinámico ──────────────────────────────────────────────
        this._terror   = 0;
        this._tLatido  = 0;
        this._tGoteo   = 0;
        this._tSusurro = 0;

        // ── Audio real (MP3 en /assets/audio/) ───────────────────────────
        this._buffers              = new Map();
        this._caverna1Src          = null;
        this._caverna1Gain         = null;
        this._cavernaExtraSrc      = null;
        this._victoriaSrc          = null;
        this._tSiguienteCaverna    = 6;
        this._colaCaverna3Pendiente = false;
        this._ultimoCavernaExtra   = '';

        // Volúmenes configurables (0-1)
        this.volMaster   = 0.9;
        this.volAmbiente = 0.2;
        this.volSfx      = 0.85;
        this.volTerror   = 0.75;
    }

    // ══════════════════════════════════════════════════════════════════════
    // API PÚBLICA
    // ══════════════════════════════════════════════════════════════════════

    /**
     * Inicializa el AudioContext. Debe llamarse dentro de un gesto del usuario.
     * Es seguro llamarlo varias veces (solo inicializa una vez).
     */
    iniciar() {
        if (this._iniciado) {
            if (this._ctx && this._ctx.state === 'suspended') {
                this._ctx.resume().catch(() => {});
            }
            return;
        }
        this._iniciado = true;

        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this._ctx = new AudioCtx();

        // Compresor suave para evitar distorsión/clipping en jumpscares
        this._compressor = this._ctx.createDynamicsCompressor();
        this._compressor.threshold.value = -14;
        this._compressor.knee.value      = 18;
        this._compressor.ratio.value     = 6;
        this._compressor.attack.value    = 0.005;
        this._compressor.release.value   = 0.2;
        this._compressor.connect(this._ctx.destination);

        // Master
        this._masterGain = this._ctx.createGain();
        this._masterGain.gain.value = this.volMaster;
        this._masterGain.connect(this._compressor);

        // Bus de reverberación de caverna (ConvolverNode procedural)
        this._reverbNode = this._ctx.createConvolver();
        this._reverbNode.buffer = this._crearImpulseResponseCaverna(2.2, 2.8);

        this._reverbGain = this._ctx.createGain();
        this._reverbGain.gain.value = 0.42;
        this._reverbNode.connect(this._reverbGain);
        this._reverbGain.connect(this._masterGain);

        // Capas principales
        this._ambGain = this._ctx.createGain();
        this._ambGain.gain.value = this.volAmbiente;
        this._ambGain.connect(this._masterGain);

        this._sfxGain = this._ctx.createGain();
        this._sfxGain.gain.value = this.volSfx;
        this._sfxGain.connect(this._masterGain);

        this._terrorGain = this._ctx.createGain();
        this._terrorGain.gain.value = 0; // modulado dinámicamente en tick()
        this._terrorGain.connect(this._masterGain);

        // Sub-buses de ambiente por escena
        this._menuAmbGain = this._ctx.createGain();
        this._menuAmbGain.gain.value = 0;
        this._menuAmbGain.connect(this._ambGain);

        this._juegoAmbGain = this._ctx.createGain();
        this._juegoAmbGain.gain.value = 0;
        this._juegoAmbGain.connect(this._ambGain);

        this._iniciarAmbienteMenu();
        this._iniciarAmbienteCaverna();
        this._precargarAudios();

        // Pre-generar curvas y ruidos usados en rugidos/jumpscares para evitar picos de CPU
        this._curva90  = this._curvaDistorsion(90);
        this._curva140 = this._curvaDistorsion(140);
        this._bufRuidoRugido    = this._crearRuido(1.3);
        this._bufRuidoJumpscare = this._crearRuido(0.5);

        // Aplicar escena actual inmediatamente
        this.setEscena(this._escena);
    }

    /**
     * Cambia la atmósfera sonora según la pantalla activa.
     * @param {'menu'|'juego'|'pausa'|'informe'} escena
     */
    setEscena(escena) {
        const escenaAnterior = this._escena;
        this._escena = escena;
        if (!this._iniciado || !this._ctx) return;

        const t = this._ctx.currentTime;
        const fade = 1.0;

        const targetMenu  = (escena === 'menu') ? 1.0 : 0.0;
        const targetJuego = (escena === 'juego') ? 0.35
                          : (escena === 'pausa') ? 0.12
                          : 0.0;

        if (this._menuAmbGain) {
            this._menuAmbGain.gain.cancelScheduledValues(t);
            this._menuAmbGain.gain.setValueAtTime(this._menuAmbGain.gain.value, t);
            this._menuAmbGain.gain.linearRampToValueAtTime(targetMenu, t + fade);
        }
        if (this._juegoAmbGain) {
            this._juegoAmbGain.gain.cancelScheduledValues(t);
            this._juegoAmbGain.gain.setValueAtTime(this._juegoAmbGain.gain.value, t);
            this._juegoAmbGain.gain.linearRampToValueAtTime(targetJuego, t + fade);
        }
        if (this._terrorGain && escena !== 'juego') {
            this._terrorGain.gain.cancelScheduledValues(t);
            this._terrorGain.gain.setValueAtTime(this._terrorGain.gain.value, t);
            this._terrorGain.gain.linearRampToValueAtTime(0, t + 0.4);
        }

        // Control de caverna1.mp3 (bucle constante de partida) y sonidos intercalados
        if (escena === 'juego') {
            this._detenerVictoria();
            this._iniciarCaverna1();
            if (this._caverna1Gain) {
                this._caverna1Gain.gain.cancelScheduledValues(t);
                this._caverna1Gain.gain.setValueAtTime(this._caverna1Gain.gain.value, t);
                this._caverna1Gain.gain.linearRampToValueAtTime(0.36, t + 0.8);
            }
            if (escenaAnterior !== 'pausa' && escenaAnterior !== 'juego') {
                this._tSiguienteCaverna     = 4 + Math.random() * 5;
                this._colaCaverna3Pendiente = false;
                this._ultimoCavernaExtra    = '';
            }
        } else if (escena === 'pausa') {
            if (this._caverna1Gain) {
                this._caverna1Gain.gain.cancelScheduledValues(t);
                this._caverna1Gain.gain.setValueAtTime(this._caverna1Gain.gain.value, t);
                this._caverna1Gain.gain.linearRampToValueAtTime(0.12, t + 0.4);
            }
        } else {
            this._detenerCaverna1();
            this._detenerCavernaExtra();
            this._colaCaverna3Pendiente = false;
            if (escena === 'menu') {
                this._detenerVictoria();
            }
        }
    }

    /**
     * Avanza el sistema de audio. Llamar en el bucle de render.
     * @param {number} dt     - Delta time en segundos
     * @param {number} terror - Intensidad de terror del TioRig (0-1)
     */
    tick(dt, terror) {
        if (!this._iniciado || !this._ctx) return;
        if (this._ctx.state === 'suspended') {
            this._ctx.resume().catch(() => {});
        }
        if (this._escena !== 'juego') return;

        this._terror = terror;
        this._tickLatido(dt);
        this._tickGoteo(dt);
        this._tickSusurros(terror, dt);
        this._tickCavernaExtras(dt);
    }

    /**
     * Efecto: minero da un paso (caminando o corriendo).
     * @param {number}  nivelCarga - 0, 1, 2 ó 3 (más grave y lento con carga)
     * @param {boolean} corriendo  - true cuando va ligero/rápido
     */
    pasoMinero(nivelCarga = 0, corriendo = false) {
        if (!this._iniciado || !this._ctx) return;
        const ctx = this._ctx;
        const t   = ctx.currentTime;

        // Variación aleatoria sutil para naturalidad
        const jitter = 0.9 + Math.random() * 0.2;
        const freq   = (corriendo ? 115 : 88 - nivelCarga * 13) * jitter;
        const dur    = corriendo ? 0.055 : 0.075 + nivelCarga * 0.025;
        const vol    = corriendo ? 0.22 : 0.14 + nivelCarga * 0.05;

        // 1) Golpe de bota
        this._golpePercusion(freq, dur, vol, this._sfxGain, 0.25);

        // 2) Crujido de grava/piedrilla bajo el pie
        const buf = this._crearRuido(dur);
        const src = ctx.createBufferSource();
        src.buffer = buf;

        const flt = ctx.createBiquadFilter();
        flt.type = 'bandpass';
        flt.frequency.value = (corriendo ? 1600 : 950 - nivelCarga * 120) * jitter;
        flt.Q.value = 1.4;

        const env = ctx.createGain();
        env.gain.setValueAtTime(corriendo ? 0.16 : 0.09, t);
        env.gain.exponentialRampToValueAtTime(0.001, t + dur);

        src.connect(flt);
        flt.connect(env);
        env.connect(this._sfxGain);
        env.connect(this._reverbNode);
        src.start(t);
        src.stop(t + dur + 0.01);
    }

    /**
     * Efecto: pisada pesada del Tío (sub-grave con eco de caverna).
     */
    pisadaTio() {
        if (!this._iniciado || !this._ctx) return;
        this._golpePercusion(44, 0.22, 0.55, this._sfxGain, 0.6);
        this._golpePercusion(26, 0.34, 0.38, this._sfxGain, 0.3);
    }

    /**
     * Efecto genérico de picar roca (usado como base para plata/oro).
     */
    picarVeta() {
        if (!this._iniciado || !this._ctx) return;
        const ctx = this._ctx;
        const t   = ctx.currentTime;

        // Golpe metálico del pico en roca
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1450, t);
        osc.frequency.exponentialRampToValueAtTime(520, t + 0.08);

        const envOsc = ctx.createGain();
        envOsc.gain.setValueAtTime(0.32, t);
        envOsc.gain.exponentialRampToValueAtTime(0.001, t + 0.09);

        osc.connect(envOsc);
        envOsc.connect(this._sfxGain);
        envOsc.connect(this._reverbNode);
        osc.start(t);
        osc.stop(t + 0.1);

        // Chispazo de roca
        const buf = this._crearRuido(0.11);
        const src = ctx.createBufferSource();
        src.buffer = buf;

        const flt = ctx.createBiquadFilter();
        flt.type = 'bandpass';
        flt.frequency.value = 2100;
        flt.Q.value = 0.8;

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.45, t);
        env.gain.exponentialRampToValueAtTime(0.001, t + 0.11);

        src.connect(flt);
        flt.connect(env);
        env.connect(this._sfxGain);
        env.connect(this._reverbNode);
        src.start(t);
        src.stop(t + 0.12);
    }

    /**
     * Efecto: picar y obtener Plata (pico + destello metálico limpio).
     */
    picarPlata() {
        if (!this._iniciado || !this._ctx) return;
        this.picarVeta();
        const ctx = this._ctx;
        const t   = ctx.currentTime + 0.06;

        [659.25, 987.77].forEach((freq, i) => { // E5 -> B5
            const osc = ctx.createOscillator();
            osc.type = 'sine';
            osc.frequency.value = freq;

            const env = ctx.createGain();
            env.gain.setValueAtTime(0, t + i * 0.07);
            env.gain.linearRampToValueAtTime(0.18, t + i * 0.07 + 0.015);
            env.gain.exponentialRampToValueAtTime(0.001, t + i * 0.07 + 0.28);

            osc.connect(env);
            env.connect(this._sfxGain);
            env.connect(this._reverbNode);
            osc.start(t + i * 0.07);
            osc.stop(t + i * 0.07 + 0.3);
        });
    }

    /**
     * Efecto: obtener Oro (pico + arpegio dorado brillante).
     */
    obtenerOro() {
        if (!this._iniciado || !this._ctx) return;
        this.picarVeta();
        const ctx   = this._ctx;
        const t     = ctx.currentTime + 0.07;
        const notas = [523.25, 659.25, 783.99, 1046.5]; // C5 - E5 - G5 - C6

        notas.forEach((freq, i) => {
            const osc = ctx.createOscillator();
            osc.type = i % 2 === 0 ? 'triangle' : 'sine';
            osc.frequency.value = freq;

            const env = ctx.createGain();
            const ini = t + i * 0.055;
            env.gain.setValueAtTime(0, ini);
            env.gain.linearRampToValueAtTime(0.22, ini + 0.015);
            env.gain.exponentialRampToValueAtTime(0.001, ini + 0.38);

            osc.connect(env);
            env.connect(this._sfxGain);
            env.connect(this._reverbNode);
            osc.start(ini);
            osc.stop(ini + 0.4);
        });
    }

    /**
     * Efecto: realizar ofrenda (ch'alla) al Tío en el altar.
     */
    ofrendaChalla() {
        if (!this._iniciado || !this._ctx) return;
        const ctx = this._ctx;
        const t   = ctx.currentTime;

        // Acorde ritual cálido (Re2 + La2 + Fa#3)
        [146.83, 220.0, 369.99].forEach((freq, i) => {
            const osc = ctx.createOscillator();
            osc.type = 'sine';
            osc.frequency.value = freq;

            const env = ctx.createGain();
            env.gain.setValueAtTime(0, t + i * 0.08);
            env.gain.linearRampToValueAtTime(0.2, t + i * 0.08 + 0.12);
            env.gain.exponentialRampToValueAtTime(0.001, t + 1.4);

            osc.connect(env);
            env.connect(this._sfxGain);
            env.connect(this._reverbNode);
            osc.start(t + i * 0.08);
            osc.stop(t + 1.45);
        });
    }

    /**
     * Efecto: rugido / alerta del Tío (usa caverna3.mp3 si está cargado).
     */
    rugidoTio() {
        if (!this._iniciado || !this._ctx) return;

        if (this._reproducirBuffer('caverna3', 0.85, this._sfxGain, 0.25)) {
            return;
        }

        const ctx = this._ctx;
        const t   = ctx.currentTime;

        const osc1 = ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc1.frequency.setValueAtTime(62, t);
        osc1.frequency.exponentialRampToValueAtTime(34, t + 1.2);

        const osc2 = ctx.createOscillator();
        osc2.type = 'sine';
        osc2.frequency.value = 11;

        const modGain = ctx.createGain();
        modGain.gain.value = 22;
        osc2.connect(modGain);
        modGain.connect(osc1.frequency);

        const distorsion = ctx.createWaveShaper();
        distorsion.curve = this._curva90 || this._curvaDistorsion(90);
        distorsion.oversample = '2x';

        const bufNoise = this._bufRuidoRugido || this._crearRuido(1.3);
        const srcNoise = ctx.createBufferSource();
        srcNoise.buffer = bufNoise;

        const filtNoise = ctx.createBiquadFilter();
        filtNoise.type = 'lowpass';
        filtNoise.frequency.value = 480;

        const env = ctx.createGain();
        env.gain.setValueAtTime(0, t);
        env.gain.linearRampToValueAtTime(0.55, t + 0.12);
        env.gain.setValueAtTime(0.5, t + 0.55);
        env.gain.exponentialRampToValueAtTime(0.001, t + 1.45);

        osc1.connect(distorsion);
        distorsion.connect(env);
        srcNoise.connect(filtNoise);
        filtNoise.connect(env);
        env.connect(this._sfxGain);
        env.connect(this._reverbNode);

        osc1.start(t);
        osc2.start(t);
        srcNoise.start(t);
        osc1.stop(t + 1.5);
        osc2.stop(t + 1.5);
        srcNoise.stop(t + 1.5);
    }

    /**
     * Efecto: Jumpscare del Supay (usa jumpscare.mp3 cuando atrapa a un minero).
     */
    jumpscareSupay() {
        if (!this._iniciado || !this._ctx) return;

        // Priorizar archivo jumpscare.mp3 si está cargado
        if (this._reproducirBuffer('jumpscare', 0.95, this._sfxGain, 0.2)) {
            return;
        }

        const ctx = this._ctx;
        const t   = ctx.currentTime;

        // 1) Impacto sub-grave inmediato
        const sub = ctx.createOscillator();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(140, t);
        sub.frequency.exponentialRampToValueAtTime(24, t + 0.55);

        const envSub = ctx.createGain();
        envSub.gain.setValueAtTime(0.9, t);
        envSub.gain.exponentialRampToValueAtTime(0.001, t + 0.65);

        sub.connect(envSub);
        envSub.connect(this._sfxGain);
        sub.start(t);
        sub.stop(t + 0.7);

        // 2) Disonancia demoníaca saturada
        const dist = ctx.createWaveShaper();
        dist.curve = this._curva140 || this._curvaDistorsion(140);
        dist.oversample = '2x';

        const lfo = ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = 28;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 35;
        lfo.connect(lfoGain);

        const envGrito = ctx.createGain();
        envGrito.gain.setValueAtTime(0.01, t);
        envGrito.gain.linearRampToValueAtTime(0.65, t + 0.025);
        envGrito.gain.exponentialRampToValueAtTime(0.001, t + 0.95);

        [138, 151, 217, 311].forEach(f => {
            const osc = ctx.createOscillator();
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(f * 1.15, t);
            osc.frequency.exponentialRampToValueAtTime(f * 0.7, t + 0.9);
            lfoGain.connect(osc.frequency);
            osc.connect(dist);
            osc.start(t);
            osc.stop(t + 0.98);
        });

        dist.connect(envGrito);
        envGrito.connect(this._sfxGain);
        envGrito.connect(this._reverbNode);
        lfo.start(t);
        lfo.stop(t + 0.98);

        // 3) Estallido de aire / estridencia
        const buf = this._bufRuidoJumpscare || this._crearRuido(0.5);
        const src = ctx.createBufferSource();
        src.buffer = buf;

        const flt = ctx.createBiquadFilter();
        flt.type = 'bandpass';
        flt.frequency.setValueAtTime(3400, t);
        flt.frequency.exponentialRampToValueAtTime(380, t + 0.45);
        flt.Q.value = 1.2;

        const envN = ctx.createGain();
        envN.gain.setValueAtTime(0.75, t);
        envN.gain.exponentialRampToValueAtTime(0.001, t + 0.48);

        src.connect(flt);
        flt.connect(envN);
        envN.connect(this._sfxGain);
        envN.connect(this._reverbNode);
        src.start(t);
        src.stop(t + 0.5);
    }

    /**
     * Efecto: muerte de un minero (apagón / derrumbe descendente).
     * @param {'atrapado'|'bateria'} causa
     */
    muerteMinero(causa = 'atrapado') {
        if (!this._iniciado || !this._ctx) return;
        const ctx = this._ctx;
        const t   = ctx.currentTime;

        if (causa === 'atrapado') {
            this.jumpscareSupay();
        }

        // Acorde menor descendente con filtro cerrándose (sensación de apagón)
        const flt = ctx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.setValueAtTime(1800, t);
        flt.frequency.exponentialRampToValueAtTime(75, t + 1.4);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.001, t);
        env.gain.linearRampToValueAtTime(0.35, t + 0.08);
        env.gain.exponentialRampToValueAtTime(0.001, t + 1.5);

        flt.connect(env);
        env.connect(this._sfxGain);
        env.connect(this._reverbNode);

        [220, 261.63, 311.13].forEach(f => {
            const osc = ctx.createOscillator();
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(f, t);
            osc.frequency.exponentialRampToValueAtTime(f * 0.55, t + 1.4);
            osc.connect(flt);
            osc.start(t);
            osc.stop(t + 1.55);
        });
    }

    /**
     * Efecto: campanilla al escapar por la bocamina (con reverb de salida).
     */
    campanillaEscape() {
        if (!this._iniciado || !this._ctx) return;
        const ctx = this._ctx;
        const t   = ctx.currentTime;

        [587.33, 880.0, 1174.66].forEach((freq, i) => { // D5 - A5 - D6
            const osc = ctx.createOscillator();
            osc.type = 'sine';
            osc.frequency.value = freq;

            const env = ctx.createGain();
            const ini = t + i * 0.1;
            env.gain.setValueAtTime(0, ini);
            env.gain.linearRampToValueAtTime(0.28, ini + 0.02);
            env.gain.exponentialRampToValueAtTime(0.001, ini + 0.75);

            osc.connect(env);
            env.connect(this._sfxGain);
            env.connect(this._reverbNode);
            osc.start(ini);
            osc.stop(ini + 0.8);
        });
    }

    /**
     * Efecto: música de Victoria al terminar la expedición con éxito (usa victoria.mp3).
     */
    victoria() {
        if (!this._iniciado || !this._ctx) return;
        this._detenerVictoria();

        const src = this._reproducirBuffer('victoria', 0.85, this._sfxGain, 0.2);
        if (src) {
            this._victoriaSrc = src;
            src.onended = () => {
                if (this._victoriaSrc === src) this._victoriaSrc = null;
            };
            return;
        }

        const ctx = this._ctx;
        const t   = ctx.currentTime;

        // Motivo ascendente luminoso (Re mayor: D4 - F#4 - A4 - D5)
        const notas = [
            { f: 293.66, dt: 0.00, dur: 0.35 },
            { f: 369.99, dt: 0.14, dur: 0.35 },
            { f: 440.00, dt: 0.28, dur: 0.35 },
            { f: 587.33, dt: 0.44, dur: 1.40 },
            { f: 440.00, dt: 0.44, dur: 1.40 },
            { f: 369.99, dt: 0.44, dur: 1.40 },
        ];

        notas.forEach(n => {
            const osc = ctx.createOscillator();
            osc.type = 'triangle';
            osc.frequency.value = n.f;

            const env = ctx.createGain();
            const ini = t + n.dt;
            env.gain.setValueAtTime(0, ini);
            env.gain.linearRampToValueAtTime(0.22, ini + 0.03);
            env.gain.exponentialRampToValueAtTime(0.001, ini + n.dur);

            osc.connect(env);
            env.connect(this._sfxGain);
            env.connect(this._reverbNode);
            osc.start(ini);
            osc.stop(ini + n.dur + 0.05);
        });
    }

    /**
     * Efecto: música breve de Derrota cuando toda la cuadrilla cae en la mina.
     */
    derrota() {
        if (!this._iniciado || !this._ctx) return;
        const ctx = this._ctx;
        const t   = ctx.currentTime;

        // Progresión lúgubre descendente (F4 -> E4 -> D4 -> A3)
        const notas = [
            { f: 349.23, dt: 0.00, dur: 0.45 },
            { f: 329.63, dt: 0.35, dur: 0.45 },
            { f: 293.66, dt: 0.70, dur: 0.55 },
            { f: 220.00, dt: 1.10, dur: 1.50 },
            { f: 146.83, dt: 1.10, dur: 1.50 },
        ];

        notas.forEach(n => {
            const osc = ctx.createOscillator();
            osc.type = 'sine';
            osc.frequency.value = n.f;

            const env = ctx.createGain();
            const ini = t + n.dt;
            env.gain.setValueAtTime(0, ini);
            env.gain.linearRampToValueAtTime(0.24, ini + 0.05);
            env.gain.exponentialRampToValueAtTime(0.001, ini + n.dur);

            osc.connect(env);
            env.connect(this._sfxGain);
            env.connect(this._reverbNode);
            osc.start(ini);
            osc.stop(ini + n.dur + 0.05);
        });
    }

    /**
     * Efecto: vela crepitando (ruido ligero, breve).
     */
    crepitoVela() {
        if (!this._iniciado || !this._ctx) return;
        const ctx = this._ctx;
        const t   = ctx.currentTime;

        const buf = this._crearRuido(0.045);
        const src = ctx.createBufferSource();
        src.buffer = buf;

        const flt = ctx.createBiquadFilter();
        flt.type = 'highpass';
        flt.frequency.value = 3200;

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.06, t);
        env.gain.exponentialRampToValueAtTime(0.001, t + 0.045);

        src.connect(flt);
        flt.connect(env);
        env.connect(this._ambGain);
        src.start(t);
        src.stop(t + 0.05);
    }

    /** Ajusta el volumen general (0-1). */
    setVolMaster(v) {
        this.volMaster = v;
        if (this._masterGain) this._masterGain.gain.value = v;
    }

    /** Libera todos los recursos de audio. */
    dispose() {
        if (!this._ctx) return;
        this._detenerCaverna1();
        this._detenerCavernaExtra();
        this._detenerVictoria();
        this._nodosAmbiente.forEach(n => {
            try { n.stop(); } catch (_) {}
        });
        this._nodosAmbiente = [];
        this._buffers.clear();
        try { this._ctx.close(); } catch (_) {}
        this._ctx          = null;
        this._masterGain   = null;
        this._compressor   = null;
        this._ambGain      = null;
        this._sfxGain      = null;
        this._terrorGain   = null;
        this._reverbNode   = null;
        this._reverbGain   = null;
        this._menuAmbGain  = null;
        this._juegoAmbGain = null;
        this._iniciado     = false;
    }

    // ══════════════════════════════════════════════════════════════════════
    // PRIVADOS — INICIALIZACIÓN DE AMBIENTES
    // ══════════════════════════════════════════════════════════════════════

    _iniciarAmbienteMenu() {
        const ctx = this._ctx;

        // 1) Drone místico andino en Re menor (D2 = 73.42 Hz, A2 = 110 Hz, F3 = 174.61 Hz)
        const voces = [
            { f: 73.42,  tipo: 'sine',     vol: 0.16, detune: -4 },
            { f: 110.00, tipo: 'triangle', vol: 0.07, detune:  5 },
            { f: 146.83, tipo: 'sine',     vol: 0.05, detune: -3 },
        ];
        voces.forEach(v => {
            const osc = ctx.createOscillator();
            osc.type = v.tipo;
            osc.frequency.value = v.f;
            osc.detune.value = v.detune;

            const flt = ctx.createBiquadFilter();
            flt.type = 'lowpass';
            flt.frequency.value = 340;

            const g = ctx.createGain();
            g.gain.value = v.vol;

            osc.connect(flt);
            flt.connect(g);
            g.connect(this._menuAmbGain);
            osc.start();
            this._nodosAmbiente.push(osc);
        });

        // 2) Viento frío del Cerro Rico (ruido modulado por LFO lento)
        const src = ctx.createBufferSource();
        src.buffer = this._crearRuido(4);
        src.loop   = true;

        const fltViento = ctx.createBiquadFilter();
        fltViento.type = 'bandpass';
        fltViento.frequency.value = 420;
        fltViento.Q.value = 2.8;

        const lfo = ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = 0.12;
        const lfoG = ctx.createGain();
        lfoG.gain.value = 180;
        lfo.connect(lfoG);
        lfoG.connect(fltViento.frequency);

        const gViento = ctx.createGain();
        gViento.gain.value = 0.12;

        src.connect(fltViento);
        fltViento.connect(gViento);
        gViento.connect(this._menuAmbGain);
        src.start();
        lfo.start();
        this._nodosAmbiente.push(src, lfo);
    }

    _iniciarAmbienteCaverna() {
        const ctx = this._ctx;

        // 1) Ruido grave de profundidad minera
        const src = ctx.createBufferSource();
        src.buffer = this._crearRuido(4);
        src.loop   = true;

        const flt1 = ctx.createBiquadFilter();
        flt1.type = 'lowpass';
        flt1.frequency.value = 160;
        flt1.Q.value = 0.9;

        const flt2 = ctx.createBiquadFilter();
        flt2.type = 'bandpass';
        flt2.frequency.value = 290;
        flt2.Q.value = 2.2;

        const mezcla1 = ctx.createGain();
        mezcla1.gain.value = 0.22;

        const mezcla2 = ctx.createGain();
        mezcla2.gain.value = 0.08;

        src.connect(flt1);
        flt1.connect(mezcla1);
        mezcla1.connect(this._juegoAmbGain);

        src.connect(flt2);
        flt2.connect(mezcla2);
        mezcla2.connect(this._juegoAmbGain);

        src.start();
        this._nodosAmbiente.push(src);

        // 2) Sub-bajo opresivo (48 Hz)
        const sub = ctx.createOscillator();
        sub.type = 'sine';
        sub.frequency.value = 48;
        const gSub = ctx.createGain();
        gSub.gain.value = 0.09;
        sub.connect(gSub);
        gSub.connect(this._juegoAmbGain);
        sub.start();
        this._nodosAmbiente.push(sub);
    }

    // ══════════════════════════════════════════════════════════════════════
    // PRIVADOS — TICK
    // ══════════════════════════════════════════════════════════════════════

    _tickLatido(dt) {
        if (!this._ctx) return;

        const intervalo = 1.45 - this._terror * 1.05;
        this._tLatido += dt;

        if (this._tLatido >= intervalo) {
            this._tLatido = 0;
            if (this._terror > 0.08) {
                this._latidoSimple();
            }
        }
    }

    _tickGoteo(dt) {
        this._tGoteo += dt;
        const intervalo = 2.2 + Math.abs(Math.sin(this._ctx.currentTime * 0.37)) * 4.8;
        if (this._tGoteo >= intervalo) {
            this._tGoteo = 0;
            this._gota();
        }
    }

    _tickSusurros(terror, dt) {
        const targetGain = terror > 0.35 ? (terror - 0.35) * 1.4 * 0.6 : 0;
        if (this._terrorGain) {
            const actual = this._terrorGain.gain.value;
            this._terrorGain.gain.value = actual + (targetGain - actual) * Math.min(dt * 2.5, 1);
        }

        // Susurro espectral ocasional cuando el Tío está muy cerca
        if (terror > 0.55) {
            this._tSusurro += dt;
            if (this._tSusurro >= 2.4) {
                this._tSusurro = 0;
                this._susurroEspectral();
            }
        }
    }

    // ══════════════════════════════════════════════════════════════════════
    // PRIVADOS — AUDIO REAL (MP3 EN /assets/audio/)
    // ══════════════════════════════════════════════════════════════════════

    _precargarAudios() {
        // Decodificar los MP3 de forma escalonada en segundo plano para no congelar
        // la entrada a partida ni causar stuttering en el hilo principal.
        const cola = [
            'caverna1', 'jumpscare', 'victoria', 'caverna2', 'caverna3', 'caverna4', 'caverna5'
        ];
        const cargarSiguiente = async (idx) => {
            if (idx >= cola.length || !this._ctx) return;
            const nombre = cola[idx];
            if (!this._buffers.has(nombre)) {
                try {
                    const resp = await fetch(`/assets/audio/${nombre}.mp3`);
                    if (resp.ok && this._ctx) {
                        const ab = await resp.arrayBuffer();
                        if (this._ctx) {
                            const buf = await this._ctx.decodeAudioData(ab);
                            this._buffers.set(nombre, buf);
                            if (nombre === 'caverna1' && this._escena === 'juego' && !this._caverna1Src) {
                                this._iniciarCaverna1();
                            }
                        }
                    }
                } catch (_) {
                    // Silencioso: si falta algún archivo, se mantiene el respaldo procedural
                }
            }
            setTimeout(() => cargarSiguiente(idx + 1), 350);
        };
        setTimeout(() => cargarSiguiente(0), 1600);
    }

    _reproducirBuffer(nombre, vol = 0.8, destino = null, reverbMix = 0) {
        const buf = this._buffers.get(nombre);
        if (!buf || !this._ctx) return null;

        const src = this._ctx.createBufferSource();
        src.buffer = buf;

        const g = this._ctx.createGain();
        g.gain.value = vol;

        src.connect(g);
        g.connect(destino || this._sfxGain);

        if (reverbMix > 0 && this._reverbNode) {
            const gRev = this._ctx.createGain();
            gRev.gain.value = reverbMix;
            g.connect(gRev);
            gRev.connect(this._reverbNode);
        }

        src.start();
        return src;
    }

    _iniciarCaverna1() {
        if (!this._ctx || this._caverna1Src) return;
        const buf = this._buffers.get('caverna1');
        if (!buf) return;

        const t = this._ctx.currentTime;
        const g = this._ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.36, t + 1.0); // volumen medio constante de fondo
        g.connect(this._ambGain);

        const src = this._ctx.createBufferSource();
        src.buffer = buf;
        src.loop   = true;
        src.connect(g);
        src.start(t);

        this._caverna1Src  = src;
        this._caverna1Gain = g;
    }

    _detenerCaverna1() {
        if (!this._caverna1Src) return;
        const src  = this._caverna1Src;
        const gain = this._caverna1Gain;
        this._caverna1Src  = null;
        this._caverna1Gain = null;

        if (this._ctx && gain) {
            const t = this._ctx.currentTime;
            gain.gain.cancelScheduledValues(t);
            gain.gain.setValueAtTime(gain.gain.value, t);
            gain.gain.linearRampToValueAtTime(0.001, t + 0.5);
            try { src.stop(t + 0.55); } catch (_) {}
        } else {
            try { src.stop(); } catch (_) {}
        }
    }

    _detenerCavernaExtra() {
        if (!this._cavernaExtraSrc) return;
        try { this._cavernaExtraSrc.stop(); } catch (_) {}
        this._cavernaExtraSrc = null;
    }

    _detenerVictoria() {
        if (!this._victoriaSrc) return;
        try { this._victoriaSrc.stop(); } catch (_) {}
        this._victoriaSrc = null;
    }

    _tickCavernaExtras(dt) {
        if (this._cavernaExtraSrc) return; // esperar a que termine el actual

        this._tSiguienteCaverna -= dt;
        if (this._tSiguienteCaverna > 0) return;

        let elegido = '';
        if (this._colaCaverna3Pendiente && this._buffers.has('caverna3')) {
            // caverna3 siempre aparece 10-18 s después de caverna2
            elegido = 'caverna3';
            this._colaCaverna3Pendiente = false;
        } else {
            const pool = ['caverna2', 'caverna4', 'caverna5'].filter(n => this._buffers.has(n));
            if (pool.length === 0) {
                this._tSiguienteCaverna = 6;
                return;
            }
            const sinRepetir = pool.length > 1
                ? pool.filter(n => n !== this._ultimoCavernaExtra)
                : pool;
            elegido = sinRepetir[Math.floor(Math.random() * sinRepetir.length)];
        }

        const buf = this._buffers.get(elegido);
        if (!buf) {
            this._tSiguienteCaverna = 8;
            return;
        }

        const vol = elegido === 'caverna2' ? 0.58
                  : elegido === 'caverna5' ? 0.55
                  : 0.50;

        const src = this._reproducirBuffer(elegido, vol, this._ambGain, 0.25);
        if (!src) {
            this._tSiguienteCaverna = 8;
            return;
        }

        this._cavernaExtraSrc    = src;
        this._ultimoCavernaExtra = elegido;

        src.onended = () => {
            if (this._cavernaExtraSrc === src) {
                this._cavernaExtraSrc = null;
            }
        };

        if (elegido === 'caverna2') {
            // Programar caverna3 en un rango aleatorio de 10 a 18 segundos tras caverna2
            this._colaCaverna3Pendiente = true;
            this._tSiguienteCaverna = 10 + Math.random() * 8;
        } else {
            // Pausa aleatoria entre sonidos intercalados
            this._tSiguienteCaverna = 8 + Math.random() * 10;
        }
    }

    // ══════════════════════════════════════════════════════════════════════
    // PRIVADOS — EFECTOS INTERNOS
    // ══════════════════════════════════════════════════════════════════════

    _latidoSimple() {
        const ctx = this._ctx;
        const t   = ctx.currentTime;
        const vol = 0.16 + this._terror * 0.28;

        this._golpeLatido(t,        vol * 1.0, 56);
        this._golpeLatido(t + 0.17, vol * 0.72, 46);
    }

    _golpeLatido(t, vol, freq) {
        const ctx = this._ctx;

        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * 1.65, t);
        osc.frequency.exponentialRampToValueAtTime(freq, t + 0.08);

        const env = ctx.createGain();
        env.gain.setValueAtTime(vol, t);
        env.gain.exponentialRampToValueAtTime(0.001, t + 0.14);

        osc.connect(env);
        env.connect(this._terrorGain);
        osc.start(t);
        osc.stop(t + 0.15);
    }

    _susurroEspectral() {
        const ctx = this._ctx;
        const t   = ctx.currentTime;

        const buf = this._crearRuido(0.9);
        const src = ctx.createBufferSource();
        src.buffer = buf;

        const flt = ctx.createBiquadFilter();
        flt.type = 'bandpass';
        flt.frequency.setValueAtTime(600, t);
        flt.frequency.linearRampToValueAtTime(1400, t + 0.45);
        flt.frequency.linearRampToValueAtTime(480, t + 0.9);
        flt.Q.value = 6.0;

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.001, t);
        env.gain.linearRampToValueAtTime(0.18, t + 0.25);
        env.gain.exponentialRampToValueAtTime(0.001, t + 0.9);

        src.connect(flt);
        flt.connect(env);
        env.connect(this._terrorGain);
        env.connect(this._reverbNode);
        src.start(t);
        src.stop(t + 0.92);
    }

    _gota() {
        const ctx = this._ctx;
        const t   = ctx.currentTime;

        const fBase = 950 + Math.random() * 550;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(fBase, t);
        osc.frequency.exponentialRampToValueAtTime(fBase * 1.55, t + 0.06);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0, t);
        env.gain.linearRampToValueAtTime(0.055, t + 0.008);
        env.gain.exponentialRampToValueAtTime(0.001, t + 0.09);

        osc.connect(env);
        env.connect(this._juegoAmbGain);
        env.connect(this._reverbNode);
        osc.start(t);
        osc.stop(t + 0.1);
    }

    _golpePercusion(freq, dur, vol, destino, reverbMix = 0) {
        const ctx = this._ctx;
        const t   = ctx.currentTime;

        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * 1.5, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.55, t + dur);

        const env = ctx.createGain();
        env.gain.setValueAtTime(vol, t);
        env.gain.exponentialRampToValueAtTime(0.001, t + dur);

        osc.connect(env);
        env.connect(destino);
        if (reverbMix > 0 && this._reverbNode) {
            const gRev = ctx.createGain();
            gRev.gain.value = reverbMix;
            env.connect(gRev);
            gRev.connect(this._reverbNode);
        }
        osc.start(t);
        osc.stop(t + dur + 0.01);
    }

    // ══════════════════════════════════════════════════════════════════════
    // PRIVADOS — UTILIDADES
    // ══════════════════════════════════════════════════════════════════════

    _crearRuido(dur) {
        const ctx    = this._ctx;
        const sr     = ctx.sampleRate;
        const frames = Math.ceil(sr * dur);
        const buf    = ctx.createBuffer(1, frames, sr);
        const data   = buf.getChannelData(0);
        for (let i = 0; i < frames; i++) data[i] = Math.random() * 2 - 1;
        return buf;
    }

    /**
     * Genera un Impulse Response procedural para simular eco de caverna rocosa.
     * @param {number} duracion - Segundos de cola
     * @param {number} decay    - Exponente de decaimiento
     */
    _crearImpulseResponseCaverna(duracion, decay) {
        const ctx    = this._ctx;
        const sr     = ctx.sampleRate;
        const length = Math.floor(sr * duracion);
        const buf    = ctx.createBuffer(2, length, sr);

        for (let ch = 0; ch < 2; ch++) {
            const data = buf.getChannelData(ch);
            let prev = 0;
            for (let i = 0; i < length; i++) {
                const env = Math.pow(1 - i / length, decay);
                const raw = (Math.random() * 2 - 1) * env;
                // Filtro pasa-bajos simple para que el eco suene a roca y no a estática
                prev = prev * 0.72 + raw * 0.28;
                data[i] = prev;
            }
        }
        return buf;
    }

    _curvaDistorsion(cantidad) {
        const n     = 256;
        const curva = new Float32Array(n);
        const k     = typeof cantidad === 'number' ? cantidad : 50;
        for (let i = 0; i < n; i++) {
            const x = (i * 2) / n - 1;
            curva[i] = ((Math.PI + k) * x) / (Math.PI + k * Math.abs(x));
        }
        return curva;
    }
}
