/**
 * mina_3d.js — Constructor del mundo 3D de la mina.
 *
 * Construye toda la geometría estática (paredes, suelo, techo, bocamina,
 * altares, vetas, estaciones de carburo) usando InstancedMesh para las
 * celdas repetidas. Los actores (mineros, Tío) los maneja main.js.
 *
 * Convención de coordenadas: (fila, col) → (x = col·TILE, z = fila·TILE)
 */
import * as THREE from 'three';

// ── Constantes del mundo ─────────────────────────────────────────────────────
const TILE        = 2.0;    // metros por celda (docs/03 §2)
const WALL_H      = 4.2;    // altura del túnel en metros
const HALF_TILE   = TILE / 2;
const HALF_WALL   = WALL_H / 2;

// IDs de celda (deben coincidir con backend/config.py Celda)
const CELDA = { VACIO: 0, PARED: 1, BOCAMINA: 2, PLATA: 3, ORO: 4, CARBURO: 5, ALTAR: 6 };

// Paleta de colores (docs/03 §1) — equilibrada para ser legible bajo luz hemisférica y linternas
const COLOR = {
  roca_osc:  0xd8cfc4,
  roca_med:  0xe8dfd5,
  madera:    0x6b4c2f,
  peligro:   0xFF1E1E,
  oro:       0xFFD700,
  plata:     0xC8D6E5,
  altar:     0xFF8C00,
  bocamina:  0x88CCFF,
  suelo:     0xd6cab8,
  techo:     0x26201a,
  emissive_altar: 0xFF4400,
  emissive_plata: 0x667788,
  emissive_oro:   0x886600,
  emissive_carburo: 0x004422,
};

// ── Helpers de posición ──────────────────────────────────────────────────────
/** Convierte celda (fila, col) al centro 3D (x, 0, z). */
export function celdaAPos(fila, col) {
  return new THREE.Vector3(col * TILE + HALF_TILE, 0, fila * TILE + HALF_TILE);
}

/** Variación de rugosidad procedural para las celdas de roca. */
function rndRough(seed) {
  const x = Math.sin(seed * 127.1) * 43758.5453;
  return 0.6 + 0.35 * (x - Math.floor(x));
}

// ── Texturas procedurales ────────────────────────────────────────────────────
function crearTexturaRoca(size = 128) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');

  // Base roca visible
  ctx.fillStyle = '#5c4e40';
  ctx.fillRect(0, 0, size, size);

  // Grietas y variación
  const rng = (s) => { const v = Math.sin(s) * 43758.5453; return v - Math.floor(v); };
  for (let i = 0; i < 80; i++) {
    const x = rng(i * 7.3) * size;
    const y = rng(i * 11.9) * size;
    const r = rng(i * 3.1) * 12 + 2;
    const l = Math.floor(45 + rng(i * 5.7) * 45);
    ctx.fillStyle = `rgb(${l},${Math.floor(l*0.9)},${Math.floor(l*0.8)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Venas de luz
  for (let i = 0; i < 15; i++) {
    ctx.strokeStyle = `rgba(140,115,90,${0.3 + rng(i*17)*0.4})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(rng(i*2)*size, rng(i*3)*size);
    ctx.lineTo(rng(i*5)*size, rng(i*7)*size);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, WALL_H / TILE);
  return tex;
}

function crearTexturaSuelo(size = 128) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#4a3e32';
  ctx.fillRect(0, 0, size, size);
  const rng = (s) => { const v = Math.sin(s) * 43758.5453; return v - Math.floor(v); };
  for (let i = 0; i < 50; i++) {
    const x = rng(i * 9.1) * size;
    const y = rng(i * 13.3) * size;
    const r = rng(i * 4.1) * 8 + 1;
    const l = Math.floor(40 + rng(i * 6.3) * 40);
    ctx.fillStyle = `rgb(${l},${Math.floor(l*0.85)},${Math.floor(l*0.75)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// Textura granular de roca fracturada (sin círculos ni elipses)
function crearTexturaRocaSocavon(size = 256) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const hash2 = (x, y, s) => {
    const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const vnoise = (x, y, s) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s);
    const c = hash2(xi, yi + 1, s), e = hash2(xi + 1, yi + 1, s);
    return (a + (b - a) * u) + ((c - a) + (a - b - c + e) * u) * v;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // fBm de 4 octavas + grietas angulares (ridged noise: 1 - |2n - 1|)
      let f = 0, amp = 0.5, freq = 0.04;
      for (let o = 0; o < 4; o++) {
        const n = vnoise(x * freq, y * freq, o * 19.3);
        const ridge = 1.0 - Math.abs(n * 2.0 - 1.0);
        f += ridge * amp;
        amp *= 0.52;
        freq *= 2.15;
      }
      const grano = (hash2(x, y, 91.1) - 0.5) * 0.14;
      const val = Math.max(0, Math.min(1, f * 0.95 + grano));
      const idx = (y * size + x) * 4;
      // Paleta ocre/marrón de roca de socavón
      d[idx    ] = Math.floor(42 + val * 105);
      d[idx + 1] = Math.floor(30 + val * 76);
      d[idx + 2] = Math.floor(20 + val * 50);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// Ruido fBm determinista compartido por los mapas PBR de roca y suelo.
function crearMapasPBR(size = 256, suelo = false) {
  const altura = new Float32Array(size * size);
  const hash = (x, y, octava) => {
    const v = Math.sin(x * 127.1 + y * 311.7 + octava * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let suma = 0, peso = 0;
    for (let o = 0; o < 5; o++) {
      const escala = 2 ** o, p = 1 / escala;
      suma += hash(Math.floor(x / escala), Math.floor(y / escala), o) * p;
      peso += p;
    }
    altura[y * size + x] = suma / peso;
  }
  const canvas = () => { const c = document.createElement('canvas'); c.width = c.height = size; return [c, c.getContext('2d')]; };
  const [albedo, ac] = canvas(), [normal, nc] = canvas(), [rough, rc] = canvas();
  const ai = ac.createImageData(size, size), ni = nc.createImageData(size, size), ri = rc.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, h = altura[i], left = altura[y * size + (x + size - 1) % size], right = altura[y * size + (x + 1) % size];
    const up = altura[((y + size - 1) % size) * size + x], down = altura[((y + 1) % size) * size + x];
    const k = i * 4, dark = (h - 0.5) * (suelo ? 66 : 74), wet = h < 0.27;
    ai.data[k] = (suelo ? 63 : 74) + dark; ai.data[k + 1] = (suelo ? 49 : 62) + dark * 0.88; ai.data[k + 2] = (suelo ? 39 : 53) + dark * 0.72; ai.data[k + 3] = 255;
    ni.data[k] = 128 + (left - right) * 220; ni.data[k + 1] = 128 + (up - down) * 220; ni.data[k + 2] = 250; ni.data[k + 3] = 255;
    const r = wet ? 74 : 232; ri.data[k] = ri.data[k + 1] = ri.data[k + 2] = r; ri.data[k + 3] = 255;
  }
  ac.putImageData(ai, 0, 0); nc.putImageData(ni, 0, 0); rc.putImageData(ri, 0, 0);
  const tex = c => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  return { map: tex(albedo), normalMap: tex(normal), roughnessMap: tex(rough) };
}

function crearRocaOrganica() {
  // Bloque de roca de caverna subdividido y fracturado (sin forma de elipse)
  const geo = new THREE.BoxGeometry(TILE, WALL_H, TILE, 5, 8, 5);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // Desplazamiento rocoso angular (más marcado en el centro vertical, estable en base/techo)
    const factorY = 1.0 - Math.min(1.0, Math.abs(y) / (WALL_H * 0.52)) * 0.4;
    const n1 = Math.sin(x * 3.7 + y * 2.3 + z * 4.1);
    const n2 = Math.cos(z * 5.3 - y * 3.1 + x * 2.9);
    const desp = (n1 * 0.055 + n2 * 0.035) * factorY;
    p.setXYZ(
      i,
      x + Math.sign(x || 1) * desp,
      y,
      z + Math.sign(z || 1) * desp
    );
  }
  geo.computeVertexNormals();
  return geo;
}

// Bóveda redondeada continua de túnel (eje Z, techo curvo en +Y como el menú 3D)
function crearTunelRedondeado() {
  // Con rotateX(+PI/2), y_cyl -> z y (-z_cyl) -> y, así que theta=PI apunta recto a +Y
  const geo = new THREE.CylinderGeometry(1.18, 1.18, TILE + 0.08, 16, 4, true, Math.PI * 0.36, Math.PI * 1.28);
  geo.rotateX(Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = Math.sin(z * 3.1 + x * 4.2) * 0.06 + Math.cos(y * 3.7 - z * 2.5) * 0.05;
    p.setXYZ(i, x * (1 + n * 0.35), y * 1.12 + 2.25 + n, z);
  }
  geo.computeVertexNormals();
  return geo;
}

// Media bóveda rocosa adosada al lado de una pared (-Z) para esquinas, cruces y salas sin obstruir pasos abiertos
function crearMediaBovedaPared() {
  // Con rotateZ(+PI/2), y_cyl -> -x (ancho), x_cyl -> +y (altura), z_cyl -> +z (hacia pared -Z en theta=PI/2..1.14PI)
  const geo = new THREE.CylinderGeometry(1.18, 1.18, TILE + 0.08, 8, 4, true, Math.PI * 0.5, Math.PI * 0.64);
  geo.rotateZ(Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = Math.sin(x * 3.1 + z * 4.2) * 0.05 + Math.cos(y * 3.7 - x * 2.5) * 0.04;
    p.setXYZ(i, x, y * 1.12 + 2.25 + n, z * (1 + n * 0.25));
  }
  geo.computeVertexNormals();
  return geo;
}

// Techo rocoso de cruce / sala a la altura exacta de la cumbre de la bóveda
function crearTechoCruce() {
  const geo = new THREE.PlaneGeometry(TILE + 0.14, TILE + 0.14, 3, 3);
  geo.rotateX(Math.PI / 2); // Normal apunta abajo (-Y)
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const n = Math.sin(x * 3.2 + z * 2.9) * 0.05;
    p.setXYZ(i, x, 3.56 + n, z);
  }
  geo.computeVertexNormals();
  return geo;
}

// ── Clase principal ──────────────────────────────────────────────────────────
export class Mina3D {
  /**
   * @param {THREE.Scene} escena
   * @param {object} mapaData - Respuesta de /api/map
   */
  constructor(escena, mapaData) {
    this._escena   = escena;
    this._mapa     = mapaData;
    this._filas    = mapaData.rows;
    this._cols     = mapaData.cols;
    this._grid     = mapaData.grid;

    // Referencias a objetos de juego actualizables
    /** @type {Map<string, THREE.Mesh>} */
    this._vetas    = new Map();   // "fila,col" → mesh
    /** @type {Map<string, THREE.PointLight>} */
    this._luces_altar = new Map();
    this._luces_carburo = new Map();

    // Objetos a limpiar en dispose()
    this._disposables = [];

    this._pbrRoca = crearMapasPBR(256, false);
    this._pbrSuelo = crearMapasPBR(256, true);
    this._texRocaSocavon = crearTexturaRocaSocavon(256);
    this._texRoca  = this._texRocaSocavon;
    this._texSuelo = this._texRocaSocavon.clone();
    this._texSuelo.needsUpdate = true;

    this._construir();
  }

  // ── Construcción ───────────────────────────────────────────────────────────

  _construir() {
    this._construirParedes();
    this._construirSueloCielo();
    this._construirEntibadoYRieles();
    this._construirBocamina();
    this._construirSalida();
    this._construirAltares();
    this._construirEstacionesCarburo();
    this._construirVetas();
    this._construirNiebla();
  }

  _construirEntibadoYRieles() {
    // Túneles redondeados de caverna (como en el menú 3D) y oscuridad real (sin luces extra en techo)
    const madera = new THREE.MeshStandardMaterial({ color: 0x543720, roughness: 0.92 });
    const hierro = new THREE.MeshStandardMaterial({ color: 0x5c534a, roughness: 0.45, metalness: 0.75 });
    const matBoveda = new THREE.MeshStandardMaterial({
      map:         this._texRoca,
      bumpMap:     this._texRoca,
      bumpScale:   0.22,
      color:       0xc29e7a,
      roughness:   0.92,
      metalness:   0.04,
      flatShading: true,
      side:        THREE.BackSide,
    });

    const postes = [];
    const dinteles = [];
    const viasH = [];
    const viasV = [];
    const traviesasH = [];
    const traviesasV = [];
    const tramosRectos = [];
    const mediasBovedas = [];
    const techosCruce = [];

    const pasable = (r, c) => r >= 0 && c >= 0 && r < this._filas && c < this._cols && this._grid[r][c] !== CELDA.PARED;

    for (let r = 1; r < this._filas - 1; r++) for (let c = 1; c < this._cols - 1; c++) {
      if (!pasable(r, c)) continue;
      const pos = celdaAPos(r, c);
      const vert = pasable(r - 1, c) && pasable(r + 1, c);
      const horiz = pasable(r, c - 1) && pasable(r, c + 1);
      const soloVert = !pasable(r, c - 1) && !pasable(r, c + 1) && (pasable(r - 1, c) || pasable(r + 1, c));
      const soloHoriz = !pasable(r - 1, c) && !pasable(r + 1, c) && (pasable(r, c - 1) || pasable(r, c + 1));

      if (soloVert) {
        tramosRectos.push([pos.x, 0, pos.z, 0]);
      } else if (soloHoriz) {
        tramosRectos.push([pos.x, 0, pos.z, Math.PI / 2]);
      } else {
        techosCruce.push([pos.x, 0, pos.z, 0]);
        if (!pasable(r - 1, c)) mediasBovedas.push([pos.x, 0, pos.z, 0]);            // pared Norte (-Z)
        if (!pasable(r + 1, c)) mediasBovedas.push([pos.x, 0, pos.z, Math.PI]);      // pared Sur (+Z)
        if (!pasable(r, c - 1)) mediasBovedas.push([pos.x, 0, pos.z, Math.PI / 2]);  // pared Oeste (-X)
        if (!pasable(r, c + 1)) mediasBovedas.push([pos.x, 0, pos.z, -Math.PI / 2]); // pared Este (+X)
      }

      // Rieles y durmientes continuos según orientación del corredor
      if (horiz && !vert) {
        viasH.push([pos.x, 0.035, pos.z - 0.38], [pos.x, 0.035, pos.z + 0.38]);
        traviesasH.push([pos.x - 0.5, 0.02, pos.z], [pos.x + 0.5, 0.02, pos.z]);
      } else if (vert && !horiz) {
        viasV.push([pos.x - 0.38, 0.035, pos.z], [pos.x + 0.38, 0.035, pos.z]);
        traviesasV.push([pos.x, 0.02, pos.z - 0.5], [pos.x, 0.02, pos.z + 0.5]);
      }

      // Marcos de madera rústica cada 4 celdas en tramos rectos
      if ((r + c) % 4 === 0) {
        if (soloVert) {
          postes.push([pos.x - 0.86, 1.575, pos.z], [pos.x + 0.86, 1.575, pos.z]);
          dinteles.push([pos.x, 3.16, pos.z, 0]);
        } else if (soloHoriz) {
          postes.push([pos.x, 1.575, pos.z - 0.86], [pos.x, 1.575, pos.z + 0.86]);
          dinteles.push([pos.x, 3.16, pos.z, Math.PI / 2]);
        }
      }
    }

    const instanciar = (geo, mat, datos, parent = this._escena, rotY = 0, rotZ = 0) => {
      if (!datos.length) return null;
      const mesh = new THREE.InstancedMesh(geo, mat, datos.length);
      const d = new THREE.Object3D();
      datos.forEach((item, i) => {
        const [x, y, z, yawItem] = item;
        d.position.set(x, y, z);
        d.rotation.set(0, yawItem !== undefined ? yawItem : rotY, rotZ);
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      parent.add(mesh);
      this._disposables.push(geo, mat);
      return mesh;
    };

    // Rieles y durmientes visibles siempre (incluso en Vista General [0])
    instanciar(new THREE.BoxGeometry(TILE, 0.07, 0.06), hierro, viasH);
    instanciar(new THREE.BoxGeometry(0.06, 0.07, TILE), hierro, viasV);
    instanciar(new THREE.BoxGeometry(0.14, 0.05, 1.15), madera, traviesasH);
    instanciar(new THREE.BoxGeometry(1.15, 0.05, 0.14), madera, traviesasV);

    // Postes visibles siempre
    instanciar(new THREE.CylinderGeometry(0.08, 0.10, 3.15, 7), madera, postes);

    // Bóvedas redondeadas de caverna + dinteles superiores (ocultos en Vista General [0])
    this._elementosTecho = [];
    this._grupoBovedas = new THREE.Group();
    this._grupoBovedas.name = 'bovedas_redondeadas';
    this._escena.add(this._grupoBovedas);

    const matTechoCruce = new THREE.MeshStandardMaterial({
      map:         this._texRoca,
      bumpMap:     this._texRoca,
      bumpScale:   0.20,
      color:       0xaa8663,
      roughness:   0.94,
      metalness:   0.04,
      flatShading: true,
    });

    instanciar(crearTunelRedondeado(), matBoveda, tramosRectos, this._grupoBovedas);
    instanciar(crearMediaBovedaPared(), matBoveda, mediasBovedas, this._grupoBovedas);
    instanciar(crearTechoCruce(), matTechoCruce, techosCruce, this._grupoBovedas);
    instanciar(new THREE.CylinderGeometry(0.09, 0.09, 1.85, 7), madera, dinteles, this._grupoBovedas, 0, Math.PI / 2);
  }

  _construirParedes() {
    const grid = this._grid;
    // Contar paredes para dimensionar InstancedMesh
    let nParedes = 0;
    for (let r = 0; r < this._filas; r++)
      for (let c = 0; c < this._cols; c++)
        if (grid[r][c] === CELDA.PARED) nParedes++;

    const geo  = crearRocaOrganica();
    const mat  = new THREE.MeshStandardMaterial({
      map:          this._texRoca,
      bumpMap:      this._texRoca,
      bumpScale:    0.24,
      color:        0xc8a47e,
      roughness:    0.92,
      metalness:    0.04,
      flatShading:  true,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, nParedes);
    this._mallaParedes = mesh;
    mesh.receiveShadow = true;
    mesh.castShadow    = true;

    const dummy = new THREE.Object3D();
    let idx = 0;
    for (let r = 0; r < this._filas; r++) {
      for (let c = 0; c < this._cols; c++) {
        if (grid[r][c] !== CELDA.PARED) continue;
        dummy.position.set(c * TILE + HALF_TILE, HALF_WALL, r * TILE + HALF_TILE);
        dummy.rotation.y = ((r * 17 + c * 31) % 4) * Math.PI / 2;
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
        // Variación de color muy leve por instancia
        const v = 0.85 + rndRough(r * 100 + c) * 0.15;
        mesh.setColorAt(idx, new THREE.Color(
          COLOR.roca_osc).lerp(new THREE.Color(COLOR.roca_med), v));
        idx++;
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this._escena.add(mesh);
    this._disposables.push(geo, mat, ...Object.values(this._pbrRoca));
  }

  _construirSueloCielo() {
    const ancho  = this._cols * TILE;
    const alto   = this._filas * TILE;
    const texS   = this._texSuelo;
    texS.repeat.set(this._cols, this._filas);

    // Suelo húmedo reflectante (misma estética del menú 3D)
    const geoS  = new THREE.PlaneGeometry(ancho, alto);
    const matS  = new THREE.MeshStandardMaterial({
      map:       texS,
      bumpMap:   texS,
      bumpScale: 0.12,
      roughness: 0.32,
      metalness: 0.18,
      color:     0x5c4632,
    });
    const suelo = new THREE.Mesh(geoS, matS);
    suelo.rotation.x = -Math.PI / 2;
    suelo.position.set(ancho / 2, 0, alto / 2);
    suelo.receiveShadow = true;
    this._escena.add(suelo);

    // Techo rocoso (oculto en Vista General [0])
    const geoT  = new THREE.PlaneGeometry(ancho, alto);
    const matT  = new THREE.MeshStandardMaterial({
      map:       texS,
      bumpMap:   texS,
      bumpScale: 0.16,
      color:     0x4a3624,
      roughness: 0.92,
      metalness: 0.0,
    });
    const techo = new THREE.Mesh(geoT, matT);
    techo.rotation.x = Math.PI / 2;
    techo.position.set(ancho / 2, WALL_H, alto / 2);
    this._escena.add(techo);
    this._techo = techo;

    // Luz hemisférica suave (se intensifica en vista orbital para legibilidad)
    this._luzHem = new THREE.HemisphereLight(0x8fa4c4, 0x3b2a1a, 1.35);
    this._escena.add(this._luzHem);

    // Luz direccional cenital solo para vista panorámica (apagada en FP)
    this._luzSol = new THREE.DirectionalLight(0xffe8cc, 2.2);
    this._luzSol.position.set(30, 50, 35);
    this._luzSol.target.position.set(ancho / 2, 0, alto / 2);
    this._escena.add(this._luzSol);
    this._escena.add(this._luzSol.target);

    this._disposables.push(geoS, matS, ...Object.values(this._pbrSuelo), geoT, matT);
  }

  _construirBocamina() {
    const [br, bc] = this._mapa.bocamina;
    const pos = celdaAPos(br, bc);

    // Luz fría tenue solo junto a la bocamina (sin planos rectangulares falsos flotando en el paso)
    const luzBoc = new THREE.PointLight(COLOR.bocamina, 2.0, TILE * 3.5);
    luzBoc.position.set(pos.x, 2.6, pos.z);
    this._escena.add(luzBoc);

    // Postes esquineros del portal de Bocamina (nunca obstruyen los ejes centrales del paso)
    const matMarco = new THREE.MeshStandardMaterial({
      color: 0x543720, roughness: 0.9, metalness: 0.0 });
    const hMarco = 3.15;
    [[-0.86, -0.86], [0.86, -0.86], [-0.86, 0.86], [0.86, 0.86]].forEach(([dx, dz]) => {
      const geo = new THREE.CylinderGeometry(0.09, 0.11, hMarco, 7);
      const m = new THREE.Mesh(geo, matMarco);
      m.position.set(pos.x + dx, hMarco / 2, pos.z + dz);
      this._escena.add(m);
      this._disposables.push(geo);
    });
    this._disposables.push(matMarco);
  }

  _construirSalida() {
    // Salida de escape en el extremo opuesto (22, 22)
    const salida = this._mapa.salida || [22, 22];
    const pos = celdaAPos(salida[0], salida[1]);

    const luzSalida = new THREE.PointLight(0x00ff88, 2.2, TILE * 3.8);
    luzSalida.position.set(pos.x, 2.6, pos.z);
    this._escena.add(luzSalida);

    const matArco = new THREE.MeshStandardMaterial({
      color: 0x00ff88, emissive: 0x00cc66, emissiveIntensity: 0.7, roughness: 0.4,
    });
    const hArco = 3.15;
    [[-0.86, 0], [0.86, 0], [0, 0]].forEach(([dx, dz], i) => {
      const geo = i < 2
        ? new THREE.BoxGeometry(0.18, hArco, 0.18)
        : new THREE.BoxGeometry(TILE - 0.1, 0.22, 0.22);
      const m = new THREE.Mesh(geo, matArco);
      m.position.set(pos.x + dx, i < 2 ? hArco / 2 : hArco - 0.11, pos.z + dz);
      this._escena.add(m);
      this._disposables.push(geo);
    });
    this._disposables.push(matArco);
  }

  _construirAltares() {
    const matPedestal = new THREE.MeshStandardMaterial({
      color: 0x6a4e35, roughness: 0.85, metalness: 0.0 });
    const matFigurita = new THREE.MeshStandardMaterial({
      color: 0xFF3300, roughness: 0.4, emissive: 0xFF5500, emissiveIntensity: 0.85 });

    this._mapa.altares.forEach(([ar, ac], i) => {
      const pos = celdaAPos(ar, ac);

      // Pedestal de piedra grande y visible
      const geoP = new THREE.BoxGeometry(0.75, 0.85, 0.75);
      const ped  = new THREE.Mesh(geoP, matPedestal);
      ped.position.set(pos.x, 0.425, pos.z);
      this._escena.add(ped);

      // Tótem del Supay en el altar
      const geoF = new THREE.ConeGeometry(0.16, 0.50, 6);
      const fig  = new THREE.Mesh(geoF, matFigurita);
      fig.position.set(pos.x, 1.10, pos.z);
      this._escena.add(fig);

      // Dos velas encendidas
      const matVela = new THREE.MeshStandardMaterial({
        color: 0xffee99, roughness: 0.6, emissive: 0xffcc44, emissiveIntensity: 0.9 });
      const geoV = new THREE.CylinderGeometry(0.045, 0.045, 0.24, 6);
      [[-0.2, 0.2], [0.2, -0.2]].forEach(([vx, vz]) => {
        const vela = new THREE.Mesh(geoV, matVela);
        vela.position.set(pos.x + vx, 0.97, pos.z + vz);
        this._escena.add(vela);
      });

      // Luz local de vela en el altar (corto alcance para no iluminar toda la mina)
      const luz = new THREE.PointLight(COLOR.altar, 1.8, TILE * 3.2);
      luz.position.set(pos.x, 1.35, pos.z);
      this._escena.add(luz);
      this._luces_altar.set(`${ar},${ac}`, luz);

      this._disposables.push(geoP, geoF, matFigurita, geoV, matVela);
    });
    this._disposables.push(matPedestal);
  }

  _construirEstacionesCarburo() {
    const matFarol = new THREE.MeshStandardMaterial({
      color: 0x334433, roughness: 0.6,
      emissive: COLOR.emissive_carburo, emissiveIntensity: 0.5 });

    this._mapa.carburo.forEach(([cr, cc]) => {
      const pos = celdaAPos(cr, cc);

      const geo = new THREE.SphereGeometry(0.15, 8, 6);
      const f   = new THREE.Mesh(geo, matFarol);
      f.position.set(pos.x, WALL_H - 0.4, pos.z);
      this._escena.add(f);

      const luz = new THREE.PointLight(0x44FF88, 1.2, TILE * 4);
      luz.position.copy(f.position);
      this._escena.add(luz);
      this._luces_carburo.set(`${cr},${cc}`, luz);

      this._disposables.push(geo);
    });
    this._disposables.push(matFarol);
  }

  _construirVetas() {
    this._mapa.silver.forEach(([sr, sc]) => this._crearVeta(sr, sc, 'plata'));
    this._mapa.gold.forEach(([gr, gc])   => this._crearVeta(gr, gc, 'oro'));
  }

  _crearVeta(fila, col, tipo) {
    const pos    = celdaAPos(fila, col);
    const color  = tipo === 'oro' ? COLOR.oro : COLOR.plata;
    const emissive = tipo === 'oro' ? COLOR.emissive_oro : COLOR.emissive_plata;

    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness:         0.3,
      metalness:         tipo === 'oro' ? 0.8 : 0.5,
      emissive,
      emissiveIntensity: 0.4,
    });

    // Grupo de cristales (octaedros/prismas)
    const grupo = new THREE.Group();
    const rng = (s) => { const v = Math.sin(s) * 43758.5453; return v - Math.floor(v); };
    const seed = fila * 100 + col;

    for (let k = 0; k < 4; k++) {
      const geo = new THREE.OctahedronGeometry(0.08 + rng(seed + k) * 0.1, 0);
      const c   = new THREE.Mesh(geo, mat);
      c.position.set(
        (rng(seed + k * 7) - 0.5) * 0.6,
        0.1 + rng(seed + k * 11) * 0.5,
        (rng(seed + k * 13) - 0.5) * 0.6,
      );
      c.rotation.set(
        rng(seed + k * 3) * Math.PI,
        rng(seed + k * 5) * Math.PI,
        0,
      );
      grupo.add(c);
      this._disposables.push(geo);
    }
    grupo.position.copy(pos);
    this._escena.add(grupo);
    this._vetas.set(`${fila},${col}`, grupo);
    this._disposables.push(mat);
  }

  _construirNiebla() {
    // Niebla exponencial (modo panorámica; la FP la cambia cameras.js)
    this._escena.fog = new THREE.FogExp2(0x000000, 0.02);
  }

  // ── API pública ────────────────────────────────────────────────────────────

  /** Oculta/muestra una veta (al ser recogida). */
  setVetaVisible(fila, col, visible) {
    const v = this._vetas.get(`${fila},${col}`);
    if (v) v.visible = visible;
  }

  /**
   * Actualiza el parpadeo de los altares (llamar desde el bucle de render).
   * @param {number} t - Tiempo en segundos.
   * @param {boolean} ofrendaActiva - Si hay ofrenda activa.
   */
  animarAltares(t, ofrendaActiva) {
    this._luces_altar.forEach((luz) => {
      const base = ofrendaActiva ? 2.1 : 1.1;
      const ruido = Math.sin(t * 7.3) * 0.25 + Math.sin(t * 11.1) * 0.12;
      luz.intensity = base + ruido;
    });
  }

  /**
   * Actualiza la visibilidad de las vetas según los datos del frame.
   * Oculta las vetas que ya no están en las listas restantes.
   *
   * @param {number[][]} plataRestante - Lista [[fila,col], ...] de vetas de plata activas.
   * @param {number[][]} oroRestante   - Lista [[fila,col], ...] de vetas de oro activas.
   */
  actualizarVetas(plataRestante, oroRestante) {
    // Construir set de claves activas
    const activas = new Set();
    (plataRestante || []).forEach(([r, c]) => activas.add(`${r},${c}`));
    (oroRestante   || []).forEach(([r, c]) => activas.add(`${r},${c}`));

    // Ocultar las vetas que ya no están activas
    this._vetas.forEach((grupo, clave) => {
      grupo.visible = activas.has(clave);
    });
  }

  /** Niebla densa y oscuridad real en FP (solo guían las linternas). */
  setNieblaFP() {
    if (this._escena.fog) this._escena.fog.density = 0.088;
    if (this._techo)  this._techo.visible = true;
    this._elementosTecho?.forEach(m => { m.visible = true; });
    if (this._grupoBovedas) this._grupoBovedas.visible = true;
    if (this._mallaParedes) this._mallaParedes.scale.y = 1;
    if (this._luzHem) this._luzHem.intensity = 0.04;
    if (this._luzSol) this._luzSol.intensity = 0.0;
  }

  /** Visión demoníaca para cámara FP del Supay (menor niebla y algo de claridad nocturna). */
  setNieblaTioFP() {
    if (this._escena.fog) this._escena.fog.density = 0.045;
    if (this._techo)  this._techo.visible = true;
    this._elementosTecho?.forEach(m => { m.visible = true; });
    if (this._grupoBovedas) this._grupoBovedas.visible = true;
    if (this._mallaParedes) this._mallaParedes.scale.y = 1;
    if (this._luzHem) this._luzHem.intensity = 0.22;
    if (this._luzSol) this._luzSol.intensity = 0.0;
  }
  /** Niebla reducida para cámara panorámica (techo oculto, mapa entero legible). */
  setNieblaOrbit() {
    if (this._escena.fog) this._escena.fog.density = 0.004;
    if (this._techo)  this._techo.visible = false;
    this._elementosTecho?.forEach(m => { m.visible = false; });
    if (this._grupoBovedas) this._grupoBovedas.visible = false;
    // En vista cenital los muros se muestran bajos para ver pasillos, rieles y actores.
    if (this._mallaParedes) this._mallaParedes.scale.y = 0.25;
    if (this._luzHem) this._luzHem.intensity = 1.45;
    if (this._luzSol) this._luzSol.intensity = 2.4;
  }

  /** Libera toda la geometría y materiales. */
  dispose() {
    this._disposables.forEach(obj => { try { obj.dispose(); } catch(_) {} });
    this._disposables = [];
  }
}
