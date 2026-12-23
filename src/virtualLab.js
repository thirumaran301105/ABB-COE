import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import JSZip from 'jszip';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { findRobot, parseRapid, planProgram, RobotPlayer } from './rapidSim.js';

export function initVirtualLab() {

const $ = id => document.getElementById(id);
const say = t => $('msg').textContent = t;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);
const vrBtn = VRButton.createButton(renderer);
document.body.appendChild(vrBtn);

renderer.toneMapping = THREE.NeutralToneMapping;   // film-like highlights and colours
renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fb3c8);
{ const pm = new THREE.PMREMGenerator(renderer);   // soft room lighting and reflections on floors, glass and metal
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.3; }
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 500);
camera.position.set(0, 1.65, 0);
camera.rotation.order = 'YXZ';
const rig = new THREE.Group();
rig.add(camera);
rig.position.set(-7.1, 0, 10.4);
scene.add(rig);

const hemi = new THREE.HemisphereLight(0xffffff, 0x556070, 1.3);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 1.5);
sun.position.set(5, 10, 3);
scene.add(sun);

const floor = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), new THREE.MeshStandardMaterial({ color: 0x6b7078 }));
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.005;
scene.add(floor, new THREE.GridHelper(100, 100, 0x444444, 0x585d64));

// ---------- cells ----------
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);   // lets compressed (smaller) .glb files load
const cells = [];
let playing = true;
let saved = {};
try { saved = JSON.parse(localStorage.getItem('vrlab-layout3')) || {}; } catch {}

const layoutData = () => Object.fromEntries(cells.map(c => [c.name, c.t]));

// ---------- the lab, traced from the layout drawing ----------
// Positions are in the drawing's own units (x 10-717, y 17-783). The real size comes from the lab-width
// box, and the cell columns stretch to fit whatever cells are imported.
let WALL_H = 3;
const BOX = { x0: 10, x1: 717, y0: 17, y1: 783 };
const LABV = 5;   // v2: every section made about 20% bigger
if (saved.__lab && saved.__lab.v !== LABV) { delete saved.__lab.w; delete saved.__lab.edgeFence; delete saved.__lab.h; delete saved.__lab.clear; }
const labSet = { w: 36, clear: 0.25, h: 4.8, edgeFence: false, ...saved.__lab, v: LABV };
let visitor = false;
const lab = new THREE.Group();
const slotMarks = [];
scene.add(lab);

// stretchable bands: the two cell columns (x) and the strips between the cell dividers (y)
const COLS = [[10, 148], [588, 717]];
const YB = [17, 88, 112, 187, 188, 212, 253, 277, 286, 310, 353, 396, 420, 560.4, 580];   // band edges follow every cell slot, so each cell's own band can grow to fit its model
const segX = [1, 1], segY = Array(YB.length - 1).fill(1);
const stretch = (v, edges, scale) => {
  let m = v;
  for (let k = 0; k < scale.length; k++) {
    const [a, b] = edges(k);
    m += (scale[k] - 1) * (v >= b ? b - a : v > a ? v - a : 0);
  }
  return m;
};
const PW = { p1: 1, p2: 1, p3: 2.6, get p4() { return 2.4 / (61 * K()); } };   // Pathway 4 is exactly as wide as the shutter (2.4 m)   // only Pathway 3 is widened   // pathway width multipliers (Pathway 1/4 across, Pathway 2/3 along); everything else shifts to follow
const grow = (v, a, b, f) => (f - 1) * (v >= b ? b - a : v > a ? v - a : 0);
const mapX = v => stretch(v, k => COLS[k], segX) + grow(v, 148, 208, PW.p1) + grow(v, 527, 588, PW.p4) + grow(v, 525, 527, 1.0 / K());   // 2 m gap between the AR/VR room's east wall and Pathway 4
const NEXT = 3.0;   // metres of extra depth added to the Training Room, Inspection Area and Pantry on their north side (Pathway 2 keeps its width)
const mapY = v => stretch(v, k => [YB[k], YB[k + 1]], segY) - (v <= 62 ? NEXT / K() : 0) + grow(v, 17, 62, PW.p2) + grow(v, 253, 311, PW.p3);
const K = () => labSet.w / (BOX.x1 - BOX.x0);
const X = v => (mapX(v) - (mapX(BOX.x0) + mapX(BOX.x1)) / 2) * K();
const Z = v => (mapY(v) - (mapY(BOX.y0) + mapY(BOX.y1)) / 2) * K();

// wall lines: [x1, y1, x2, y2, doors]; a door is a position, or [position, width in m, 'shutter']
const WALLS = [
  // outer shell, and the entrance hall below the building
  [10, 17, 717, 17, [[178, 2]]], [10, 580, 10, 783],   // the gap at the top of the left pathway is the door you drew there
  [717, 17, 717, 62], [717, 432, 717, 580],   // the stretches between are glass (see GLASS)
  [10, 783, 209, 783, [[110, 3.4, 'sliding']], 2], [209, 580, 209, 783],
  [10, 580, 148, 580], [208, 580, 717, 580], [148, 580, 208, 580, [[178, 2.8, 'glassdbl']]],   // black-framed glass double door into the hallway
  // training room (the inspection area beside it is open)
  [208, 62, 406, 62], [208, 17, 208, 62, [[48, 1.0, 'bdoor']]], [406, 62, 588, 62, [[560, 1.8, 'ddoor']]], [208, 62, 208, 253, [[90, 1.6, 'glassdbl']], 3], [208, 253, 406, 253, [], 5], [406, 62, 406, 253, [], 3],
  // simulation room, AR/VR space, ABB office
  [208, 311, 208, 580, [510], 3], [208, 311, 525, 311, [325, 428], 1], [364, 311, 364, 463, [], 3],
  [208, 463, 525, 463], [525, 311, 525, 580, [], 1],
  // store room and pantry
  [525, 432, 717, 432, [[557.5, 2.4, 'shutter']]],   // the store-room door has the roller shutter
  [588, 62, 717, 62], [588, 62, 588, 150, [[126, 1.0, 'glass']], 3], [588, 150, 717, 150],
  // door across the top pathway
  [492, 17, 492, 62, [40]],
  // no walls beside the cells; fences are uploaded between them
];
// glass outer walls beside the cells: the whole left side, and the right side from the pantry down to the store room
const GLASS = [[10, 17, 10, 580], [717, 62, 717, 432]];
const ROOMS = [
  ['Training Room', 307, 155], ['Inspection Area', 466, 155],
  ['Simulation Room', 286, 388], ['AR / VR space', 445, 388],
  ['ABB Office', 367, 520], ['Stores', 621, 506], ['Pantry', 652, 106], ['ABB Entrance', 122, 680],
  ['Pathway 2', 415, 40], ['Pathway 1', 178, 300], ['Pathway 3', 367, 282], ['Pathway 4', 557, 250],
];
const PATHS = [[148, 17, 208, 580], [148, 17, 717, 62], [208, 253, 527, 311], [527, 62, 588, 432]];
// cells 1-7: [left, top, right, bottom] - the full band each cell occupies
const SLOTS = [
  [10, 420, 148, 560.4], [10, 310, 148, 396], [10, 212, 148, 286], [10, 112, 148, 188], [10, 17, 148, 88],
  [588, 187, 717, 253], [588, 277, 717, 353],
];
// gaps between neighbouring cells, each holds one table: [left, top, right, bottom]
const GAPS = [[10, 396, 148, 420], [10, 286, 148, 310], [10, 188, 148, 212], [10, 88, 148, 112], [588, 253, 717, 277]];
const NCELLS = 7;
// names as shown in the 360 tour; the order along the walls is my reading of it
const CELLNAMES = ['3D Bin Picking cell', 'Palletizing cell', 'Spot Welding Cell', 'Arc Welding Cell', '3DQI cell ', 'Sanding cell', 'Cell 7'];
const previews = {};   // picture of an uploaded .rspag, standing in a cell space

function labelAt(text, x, z, height, flat) {
  const cv = document.createElement('canvas');
  const g = cv.getContext('2d');
  g.font = 'bold 64px system-ui, sans-serif';
  cv.width = Math.ceil(g.measureText(text).width) + 40;
  cv.height = 96;
  g.fillStyle = '#11151b';
  g.fillRect(0, 0, cv.width, cv.height);
  g.fillStyle = '#fff';
  g.font = 'bold 64px system-ui, sans-serif';
  g.textBaseline = 'middle';
  g.fillText(text, 20, 50);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex }));
  sp.scale.set(0.42 * cv.width / cv.height, 0.42, 1);
  sp.position.set(x, flat ? 1.2 : height, z);
  lab.add(sp);
  return sp;
}
const label = (text, px, py, height, flat) => labelAt(text, X(px), Z(py), height, flat);

function slab(w, h, d, x, y, z, color) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color }));
  m.position.set(x, y, z);
  lab.add(m);
  return m;
}

const frostMat = new THREE.MeshStandardMaterial({ color: 0xcfe0dc, transparent: true, opacity: 0.8, roughness: 0.6, side: THREE.DoubleSide });
frostMat.userData.keep = true;
const glassMat = new THREE.MeshStandardMaterial({ color: 0xa8dcff, transparent: true, opacity: 0.25,
  roughness: 0.05, side: THREE.DoubleSide, depthWrite: false });
const frameMat = new THREE.MeshStandardMaterial({ color: 0x2a2e33 });
// a floor-to-ceiling glass wall with a metal frame, along one of the drawing's straight lines
function glassWall(x1, y1, x2, y2) {
  const across = y1 === y2;
  const a = across ? X(x1) : Z(y1), b = across ? X(x2) : Z(y2), f = across ? Z(y1) : X(x1);
  const put = (len, h, th, at, y, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(across ? len : th, h, across ? th : len), mat);
    m.position.set(across ? at : f, y, across ? f : at);
    lab.add(m);
  };
  const len = b - a, mid = (a + b) / 2;
  put(len, WALL_H, 0.03, mid, WALL_H / 2, glassMat);
  for (const y of [0.04, WALL_H - 0.04]) put(len, 0.08, 0.16, mid, y, frameMat);   // bottom and top rails
  const panels = Math.max(1, Math.round(len / 1.5));
  for (const i of [0, panels]) put(0.08, WALL_H, 0.1, a + len * i / panels, WALL_H / 2, frameMat);   // end posts only
}

// the main street entrance: curved sliding-door canopy, glass transom above, frosted logos on the glass, rubber mats
const piece_ = (sx, sy, sz, x, y, z, color) => bx(sx, sy, sz, x, y, z, color);
function mainEntrance(across, fixed, c, w) {
  const out = 1;   // the street side is +z for the south wall
  piece_(0.06, 2.55, 0.12, c - w / 2, 1.27, fixed, 0xe9e2d0);
  piece_(0.06, 2.55, 0.12, c + w / 2, 1.27, fixed, 0xe9e2d0);
  const n = 9;
  for (let k = 0; k < n; k++) {      // curved canopy (stepped), bulging into the room
    const t = (k / (n - 1)) * 2 - 1, len = (w + 0.7) / n + 0.04;
    piece_(len, 0.3, 0.28, c + t * (w / 2 + 0.3), 2.7, fixed - 0.5 * (1 - t * t), 0xe6dfd0);
  }
  const tg = new THREE.Mesh(new THREE.BoxGeometry(w + 0.7, WALL_H - 0.9 - 2.85, 0.04), glassMat);
  tg.position.set(c, (WALL_H - 0.9 + 2.85) / 2, fixed); lab.add(tg);
  for (const t of [-1, -1 / 3, 1 / 3, 1]) piece_(0.06, WALL_H - 0.9 - 2.85, 0.1, c + t * (w / 2 + 0.2), (WALL_H - 0.9 + 2.85) / 2, fixed, 0xe9e2d0);
  const mkDecal = (draw) => {
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 640;
    draw(cv.getContext('2d'));
    const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.1), new THREE.MeshBasicMaterial({ map: tx, transparent: true, depthWrite: false }));
    m.rotation.y = Math.PI; return m;
  };
  const frost = (g) => { g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillRect(0, 0, 512, 640); g.fillStyle = 'rgba(60,70,60,0.8)'; };
  const left = mkDecal(g => { frost(g); g.beginPath(); g.arc(256, 190, 110, 0, 7); g.lineWidth = 10; g.strokeStyle = 'rgba(40,90,60,0.85)'; g.stroke(); g.font = 'bold 66px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('EASWARI', 256, 400); g.font = '38px system-ui, sans-serif'; g.fillText('ENGINEERING COLLEGE', 256, 450); });
  const right = mkDecal(g => { frost(g); g.fillStyle = 'rgba(190,40,40,0.85)'; g.font = 'bold 150px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('ABB', 256, 280); g.fillStyle = 'rgba(60,70,60,0.85)'; g.font = 'bold 84px system-ui, sans-serif'; g.fillText('Robotics', 256, 390); });
  left.position.set(c - 0.95, 1.4, fixed - 0.03); right.position.set(c + 0.95, 1.4, fixed - 0.03); lab.add(left, right);
  for (const dx of [-0.85, 0.85]) piece_(1.5, 0.02, 1.1, c + dx, 0.011, fixed + 1.6 * out, 0x1a1a1a);   // rubber mats outside
}
function shutter(across, fixed, c, w) {   // a roller shutter, rolled up: housing above the door, guide rails at the sides
  const x = across ? c : fixed, z = across ? fixed : c;
  const put = (dx, dz, h, y, color) => slab(across ? dx : dz, h, across ? dz : dx, x, y, z, color);
  put(w + 0.3, 0.3, 0.4, 2.4, 0x9aa1a9);                      // roll housing
  for (const side of [-1, 1]) {
    const m = slab(across ? 0.08 : 0.2, 2.2, across ? 0.2 : 0.08, x + (across ? side * w / 2 : 0), 1.1, z + (across ? 0 : side * w / 2), 0x59636e);
  }
  // the roller shutter itself: slats that roll up into the housing when a visitor comes close
  const slatTex = (() => { const cv = document.createElement('canvas'); cv.width = 8; cv.height = 128; const g = cv.getContext('2d');
    g.fillStyle = '#aeb5bd'; g.fillRect(0, 0, 8, 128); g.fillStyle = '#7f8892'; for (let i = 0; i < 128; i += 8) g.fillRect(0, i, 8, 2);
    const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 2.2 * 2); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const grp = new THREE.Group();
  grp.position.set(x, 2.2, z); grp.rotation.y = across ? 0 : Math.PI / 2;
  const geo = new THREE.BoxGeometry(w, 2.2, 0.05); geo.translate(0, -1.1, 0);
  const panel = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: slatTex, roughness: 0.6, metalness: 0.3 }));
  grp.add(panel); lab.add(grp);
  DOORS.push({ x, z, w, leaves: [], roll: grp, t: 0, s: 1, nx: 0, nz: 0 });
  labelAt('Shutter', across ? x : x + 0.9, across ? z + 0.9 : z, 2.9);
}

// ---------- finishes, furniture and ceiling ----------
// Everything below is built from merged boxes (one draw call per colour) so it stays light enough for a headset.
const matCache = new Map();
function stdMat(color, basic) {
  const k = color + (basic ? 'b' : 's');
  if (!matCache.has(k)) matCache.set(k, basic ? new THREE.MeshBasicMaterial({ color })
    : new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
  return matCache.get(k);
}
let B = new Map();
function bx(w, h, d, x, y, z, color, rot = 0, basic = false) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rot) g.rotateY(rot);
  g.translate(x, y, z);
  const k = color + (basic ? 'b' : 's');
  if (!B.has(k)) B.set(k, { color, basic, list: [] });
  B.get(k).list.push(g);
}
function flush(parent) {
  for (const { color, basic, list } of B.values()) {
    const geo = mergeGeometries(list);
    list.forEach(g => g.dispose());
    parent.add(new THREE.Mesh(geo, stdMat(color, basic)));
  }
  B = new Map();
}

const FLOORS = {
  tile:      { tile: 0.6, rough: 0.3, draw: (g, n) => { g.fillStyle = '#c3c6ca'; g.fillRect(0, 0, n, n); g.strokeStyle = '#a2a7ad'; g.lineWidth = 4; g.strokeRect(0, 0, n, n); } },
  green:     { tile: 4, rough: 0.22, draw: (g, n) => { g.fillStyle = '#6dbf2f'; g.fillRect(0, 0, n, n); } },
  yellow:    { tile: 4, rough: 0.5, draw: (g, n) => { g.fillStyle = '#f0b52a'; g.fillRect(0, 0, n, n); } },
  grey:      { tile: 4, rough: 0.28, draw: (g, n) => { g.fillStyle = '#b9bdbc'; g.fillRect(0, 0, n, n); g.strokeStyle = '#aeb2b1'; g.lineWidth = 2; g.strokeRect(0, 0, n, n); } },
  epoxy:     { tile: 4, rough: 0.25, draw: (g, n) => { g.fillStyle = '#7d848c'; g.fillRect(0, 0, n, n); g.strokeStyle = '#6f767e'; g.lineWidth = 3; g.strokeRect(0, 0, n, n); } },
  wood:      { tile: 1.2, draw: (g, n) => {
    g.fillStyle = '#b68d63'; g.fillRect(0, 0, n, n); g.strokeStyle = '#8d6a46'; g.lineWidth = 2;
    for (let i = 0; i < 4; i++) { g.strokeRect(0, i * n / 4, n, n / 4); g.beginPath(); g.moveTo((i % 2 ? 0.3 : 0.7) * n, i * n / 4); g.lineTo((i % 2 ? 0.3 : 0.7) * n, (i + 1) * n / 4); g.stroke(); } } },
  carpet:    { tile: 2, rough: 0.95, draw: (g, n) => { g.fillStyle = '#4a4e55'; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 500; i++) { g.fillStyle = i % 2 ? '#4d5a70' : '#657289'; g.fillRect(Math.random() * n, Math.random() * n, 2, 2); } } },
  concrete:  { tile: 2.5, draw: (g, n) => { g.fillStyle = '#9b9b96'; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 600; i++) { g.fillStyle = i % 2 ? '#8c8c88' : '#a8a8a3'; g.fillRect(Math.random() * n, Math.random() * n, 2, 2); }
    g.strokeStyle = '#818180'; g.lineWidth = 3; g.strokeRect(0, 0, n, n); } },
  whitetile: { tile: 0.3, rough: 0.18, draw: (g, n) => { g.fillStyle = '#eceef0'; g.fillRect(0, 0, n, n); g.strokeStyle = '#c7ccd0'; g.lineWidth = 4; g.strokeRect(0, 0, n, n); } },
  stone:     { tile: 0.8, draw: (g, n) => { g.fillStyle = '#b3aea6'; g.fillRect(0, 0, n, n); g.strokeStyle = '#9a958d'; g.lineWidth = 4; g.strokeRect(0, 0, n, n); } },
};
const floorMats = {};
function floorMat(type) {
  if (!floorMats[type]) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    FLOORS[type].draw(cv.getContext('2d'), 128);
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    floorMats[type] = new THREE.MeshStandardMaterial({ map: t, roughness: FLOORS[type].rough ?? 0.75 });
    floorMats[type].userData.keep = true;
  }
  return floorMats[type];
}
function floorSlab(x1, y1, x2, y2, type, y = 0.002) {
  const a = X(x1), b = X(x2), c = Z(y1), d = Z(y2), size = FLOORS[type].tile;
  const geo = new THREE.PlaneGeometry(b - a, d - c), uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (b - a) / size, uv.getY(i) * (d - c) / size);
  const m = new THREE.Mesh(geo, floorMat(type));
  m.rotation.x = -Math.PI / 2;
  m.position.set((a + b) / 2, y, (c + d) / 2);
  lab.add(m);
}
// what each area is floored with, in drawing units
const FLOORLIST = [
  [10, 17, 148, 580, 'grey'], [588, 150, 717, 432, 'grey'], [406, 62, 527, 253, 'grey'],
  [208, 62, 406, 253, 'carpet'], [208, 311, 364, 463, 'carpet'], [364, 311, 525, 463, 'whitetile'], [208, 463, 525, 580, 'grey'],
  [525, 432, 717, 580, 'grey'], [525, 311, 527, 432, 'grey'], [588, 62, 717, 150, 'whitetile'], [10, 580, 209, 783, 'stone'],
];

// ---- furniture ----
const FACE = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
let aoOn = true;
const AO = [];   // soft contact shadows on the floor under furniture, merged into one mesh
const aoTex = (() => { const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 4, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(0.6, 'rgba(0,0,0,0.25)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(cv); })();
const aoMat = new THREE.MeshBasicMaterial({ map: aoTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
aoMat.userData.keep = true;
function aoAt(x, z, w, d) {
  const g = new THREE.PlaneGeometry(w * 1.5, d * 1.5); g.rotateX(-Math.PI / 2); g.translate(x, 0.0085, z); AO.push(g);
}
function flushAO(parent) {
  if (AO.length) { const m = new THREE.Mesh(mergeGeometries(AO), aoMat); m.name = 'ao'; m.renderOrder = 1; m.visible = aoOn; parent.add(m); AO.forEach(g => g.dispose()); AO.length = 0; }
}
function desk(x, z, w = 1.4, d = 0.7, alongX = true) {
  const [sx, sz] = alongX ? [w, d] : [d, w];
  aoAt(x, z, sx, sz);
  bx(sx, 0.04, sz, x, 0.74, z, 0xc9b89a);
  for (const a of [-1, 1]) for (const b of [-1, 1]) bx(0.05, 0.72, 0.05, x + a * (sx / 2 - 0.05), 0.36, z + b * (sz / 2 - 0.05), 0x3a3f45);
}
function chair(x, z, face) {
  const [dx, dz] = FACE[face];
  aoAt(x, z, 0.55, 0.55);
  bx(0.45, 0.05, 0.45, x, 0.46, z, 0x1b1d20);
  bx(0.06, 0.44, 0.06, x, 0.22, z, 0x222222);
  bx(0.5, 0.03, 0.5, x, 0.03, z, 0x222222);
  if (dz) bx(0.45, 0.5, 0.05, x, 0.74, z - dz * 0.22, 0x1b1d20); else bx(0.05, 0.5, 0.45, x - dx * 0.22, 0.74, z, 0x1b1d20);
}
function monitor(x, z, face) {
  const [, dz] = FACE[face];
  bx(0.22, 0.01, 0.16, x, 0.765, z, 0x222222);
  bx(0.05, 0.2, 0.05, x, 0.86, z, 0x222222);
  if (dz) bx(0.56, 0.33, 0.03, x, 1.02, z, 0x1c2a3a, 0, true); else bx(0.03, 0.33, 0.56, x, 1.02, z, 0x1c2a3a, 0, true);
}
function workstation(x, z, face, noChair) {   // desk, monitor and chair; the person faces `face`
  const [dx, dz] = FACE[face];
  desk(x, z, 1.4, 0.7, !!dz);
  monitor(x + dx * 0.1, z + dz * 0.1, face === 'N' ? 'S' : face === 'S' ? 'N' : face === 'E' ? 'W' : 'E');
  if (!noChair) chair(x - dx * 0.9, z - dz * 0.9, face);
}
function rack(x0, z0, len, alongX, rnd) {
  const put = (u, v, w, h, d, y, color) => alongX ? bx(w, h, d, x0 + u, y, z0 + v, color) : bx(d, h, w, x0 + v, y, z0 + u, color);
  for (let u = 0; u <= len + 0.01; u += 1.5) for (const v of [-0.3, 0.3]) put(u, v, 0.05, 2.4, 0.05, 1.2, 0x2f5f9c);
  [0.12, 0.82, 1.52, 2.22].forEach(y => {
    put(len / 2, 0, len, 0.04, 0.62, y, 0x7d8791);
    for (let u = 0.3; u < len - 0.3; u += 0.55) if (rnd() > 0.15) {
      const h = 0.25 + rnd() * 0.3, c = [0xb08850, 0xa07a45, 0xc39a5f, 0xcdb07d, 0x8f6b3f, 0x2f5fa8][Math.floor(rnd() * 6)];
      put(u, 0, 0.42 + rnd() * 0.08, h, 0.4 + rnd() * 0.1, y + 0.02 + h / 2, c);
    }
  });
}
const RM = (x1, y1, x2, y2) => ({ x1: X(x1) + 0.2, z1: Z(y1) + 0.2, x2: X(x2) - 0.2, z2: Z(y2) - 0.2 });

// the real Easwari Engineering College emblem (supplied by the lab), drawn onto signs once it has loaded
const logoImg = new Image(), logoWaiters = [];
logoImg.onload = () => logoWaiters.forEach(f => f());
logoImg.src = 'data:image/png;base64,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';
const drawLogo = (g, x, y, size) => { if (logoImg.complete && logoImg.naturalWidth) g.drawImage(logoImg, x, y, size, size); };
const mkPlane = (w, h, draw, cw, ch) => {
  const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
  const g = cv.getContext('2d');
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  const paint = () => { g.clearRect(0, 0, cw, ch); draw(g, cw, ch); t.needsUpdate = true; };
  paint(); logoWaiters.push(paint);
  const m = new THREE.MeshBasicMaterial({ map: t, transparent: true }); m.userData.keep = false;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
};

function furnish() {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  { // training room, after the four tour photos: burgundy robot-mural wall with a curved TV, white desk with two office chairs, black tablet-arm chairs in two blocks
    const r = RM(208, 62, 406, 253), W = r.x2 - r.x1, D = r.z2 - r.z1, cx = (r.x1 + r.x2) / 2;
    const mural = mkPlane(W - 0.4, 3.4, (g, w, h) => {
      const bg = g.createLinearGradient(0, 0, w, 0); bg.addColorStop(0, '#5c1320'); bg.addColorStop(0.55, '#7d1a2b'); bg.addColorStop(1, '#6a2a52');
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      const bl = g.createLinearGradient(w * 0.62, 0, w, h); bl.addColorStop(0, 'rgba(40,120,255,0.0)'); bl.addColorStop(0.5, 'rgba(60,150,255,0.8)'); bl.addColorStop(1, 'rgba(30,60,160,0.5)');
      g.fillStyle = bl; g.fillRect(w * 0.62, 0, w * 0.38, h);
      g.fillStyle = '#e9ecef'; g.beginPath(); g.roundRect(w * 0.7, h * 0.05, w * 0.07, h * 0.5, 40); g.fill();        // GoFa arm
      g.save(); g.translate(w * 0.74, h * 0.5); g.rotate(-1.15); g.beginPath(); g.roundRect(0, -w * 0.035, w * 0.17, w * 0.07, 40); g.fill(); g.restore();
      g.fillStyle = '#d4272f'; g.fillRect(w * 0.705, h * 0.3, w * 0.065, h * 0.08);
      g.fillStyle = '#fff'; g.font = 'bold ' + Math.round(h * 0.07) + 'px system-ui, sans-serif'; g.fillText('ABB', w * 0.71, h * 0.36);
    }, 1600, 540);
    mural.position.set(cx, 1.8, r.z1 + 0.085); lab.add(mural);
    bx(W - 0.4, 0.06, 0.1, cx, 3.55, r.z1 + 0.13, 0xffb36b, 0, true);                       // warm cove light above the mural
    const tvx = cx - 0.4;                                                                     // curved TV on a stand, white table under it
    bx(2.0, 1.2, 0.08, tvx, 1.65, r.z1 + 0.2, 0xe9e9e6); bx(1.9, 1.1, 0.03, tvx, 1.65, r.z1 + 0.25, 0x0b0d10, 0, true);
    for (const a of [-0.6, 0.6]) bx(0.06, 1.1, 0.06, tvx + a, 0.55, r.z1 + 0.3, 0x2a2a2a);
    bx(1.0, 0.04, 0.6, tvx, 0.72, r.z1 + 0.65, 0xf4f4f2);
    for (const a of [-1, 1]) for (const c of [-1, 1]) bx(0.05, 0.7, 0.05, tvx + a * 0.45, 0.35, r.z1 + 0.65 + c * 0.25, 0xf4f4f2);
    { const dxx = r.x2 - 1.0, dzz = r.z1 + 2.0;                                              // white desk with monitor and two office chairs
      bx(0.8, 0.04, 2.2, dxx, 0.74, dzz, 0xf4f4f2); bx(0.04, 0.7, 2.2, dxx + 0.38, 0.37, dzz, 0xf4f4f2); bx(0.04, 0.7, 0.7, dxx, 0.37, dzz + 1.05, 0xf4f4f2);
      monitor(dxx + 0.1, dzz - 0.5, 'W');
      for (const o of [-0.55, 0.55]) chair(dxx - 1.0, dzz + o, 'E'); }
    const sc = (x, z) => {                                                                    // black mesh chair with a writing tablet on the right arm, facing north
      bx(0.46, 0.07, 0.46, x, 0.46, z, 0x141517); bx(0.46, 0.5, 0.06, x, 0.8, z + 0.22, 0x1d1f22);
      for (const a of [-1, 1]) for (const c of [-1, 1]) bx(0.035, 0.44, 0.035, x + a * 0.2, 0.22, z + c * 0.2, 0x141517);
      bx(0.4, 0.03, 0.3, x + 0.36, 0.72, z - 0.02, 0x4a4c50); bx(0.04, 0.26, 0.04, x + 0.22, 0.6, z - 0.02, 0x141517);
    };
    const rows = 7, zA = r.z1 + 3.6, zB = r.z2 - 1.0, pitch = (zB - zA) / (rows - 1);   // rows spread from behind the front table to the back of the room
    for (let i = 0; i < rows; i++) for (let j = 0; j < 4; j++) {
      const z = zA + i * pitch;
      const pl = Math.min(1.1, (cx - 1.2 - (r.x1 + 1.6)) / 3), pr = Math.min(1.1, (r.x2 - 2.0 - (cx + 1.0)) / 3);   // columns spread to fill the width
      sc(cx - 1.2 - j * pl, z); sc(cx + 1.0 + j * pr, z);
    }
    { const cz = Z(175);                                                                      // white column on the west glass wall, pedal bin and extinguisher beside it
      bx(0.5, WALL_H, 0.5, r.x1 + 0.3, WALL_H / 2, cz, 0xf3f1ec);
      bx(0.3, 0.45, 0.3, r.x1 + 0.35, 0.22, cz + 0.65, 0xeeeeee); bx(0.3, 0.05, 0.3, r.x1 + 0.35, 0.47, cz + 0.65, 0x2a2a2a);
      bx(0.14, 0.4, 0.14, r.x1 + 0.3, 0.3, cz - 0.45, 0xc8281e); }
  }
  { // simulation room, after the 360 tour: desks with monitors and black mesh chairs along the west window, the south wall and the north glass
    const r = RM(208, 311, 364, 463);
    for (let i = 0; i < 3; i++) workstation(r.x1 + 0.45, r.z1 + 1.9 + i * 1.5, 'W');
    for (let i = 0; i < 3; i++) workstation(r.x1 + 2.3 + i * 1.5, r.z2 - 0.45, 'S');
    for (const dx of [1.9, 3.4]) workstation(r.x1 + dx, r.z1 + 0.45, 'N');
    bx(0.4, 0.3, 0.4, r.x1 + 0.4, 0.15, r.z2 - 0.5, 0xd9c9a3);   // small bin in the corner
  }
  { // AR / VR room, after the 360 tour: glossy white floor, desks with blue dividers on one side, black PC desks on the other, TV on a black stand
    const r = RM(364, 311, 525, 463), cx = (r.x1 + r.x2) / 2, W_ARVR = r.x2 - r.x1;
    workstation(r.x1 + 0.45, r.z1 + 1.7 + 2 * 1.5, 'W');   // one black PC desk left on the west wall (south end)
    // 3 rows x 2 columns of separate desks (tables only, no PCs) facing the TV, one properly aligned seat each, blue divider behind
    for (let i = 0; i < 3; i++) for (const dx of [W_ARVR - 2.3, W_ARVR - 0.7]) {
      const x = r.x1 + dx, z = r.z1 + 1.25 + i * 1.9;
      desk(x, z, 1.4, 0.7, true);
      chair(x, z - 0.95, 'S');
      bx(1.35, 0.4, 0.04, x, 1.0, z - 0.37, 0x1d4fa3);
    }
    workstation(r.x2 - 1.3, r.z2 - 0.45, 'S');   // the single PC in the south-east corner, turned 90 degrees clockwise to face the south wall
    bx(2.0, 1.1, 0.05, cx, 1.45, r.z2 - 0.2, 0x0e1114, 0, true);   // wall TV
    for (const dx of [-0.55, 0.55]) { bx(0.05, 1.25, 0.05, cx + dx, 0.62, r.z2 - 0.28, 0x16191d); bx(0.05, 0.05, 0.5, cx + dx, 0.03, r.z2 - 0.5, 0x16191d); }
    for (let i = 0; i < 3; i++) bx(0.1, 0.14, 0.03, r.x1 - 0.05 + 0.2 + i * 0.16, 0.5, r.z1 + 0.1, 0xe8ecf2);   // wall sockets
    bx(0.25, 0.3, 0.25, r.x1 + 0.3, 0.15, r.z2 - 0.3, 0xd9c9a3);   // small bin
  }
  { // ABB office: a row of workstations along the north wall, a meeting table, filing cabinets
    const r = RM(208, 463, 525, 580), W = r.x2 - r.x1, cz = (r.z1 + r.z2) / 2;
    const n = Math.max(1, Math.floor((W - 3.2) / 2.3));
    for (let i = 0; i < n; i++) workstation(r.x1 + 2.2 + i * 2.3, r.z1 + 0.45, 'S');
    bx(2.4, 0.05, 1.1, r.x1 + 4.5, 0.75, cz + 0.9, 0xc9b89a);
    for (const a of [-1, 1]) for (const b of [-1, 1]) bx(0.06, 0.73, 0.06, r.x1 + 4.5 + a * 1.1, 0.37, cz + 0.9 + b * 0.45, 0x3a3f45);
    for (const a of [-0.7, 0.7]) { chair(r.x1 + 4.5 + a, cz + 0.9 - 0.9, 'S'); chair(r.x1 + 4.5 + a, cz + 0.9 + 0.9, 'N'); }
    for (let i = 0; i < 5; i++) bx(0.5, 1.3, 0.6, r.x2 - 0.5 - i * 0.55, 0.65, r.z2 - 0.35, 0x8d949b);
  }
  { // store room: steel racks with cartons and crates
    const r = RM(525, 432, 717, 580), W = r.x2 - r.x1, D = r.z2 - r.z1;
    rack(r.x1 + 0.3, r.z2 - 0.4, W - 0.6, true, rnd);
    rack(r.x2 - 0.4, r.z1 + 1.3, D - 1.9, false, rnd);
    rack(r.x1 + 2.2, r.z1 + D / 2, Math.max(1.5, W - 5), true, rnd);
    { const sx = X(600), sz = r.z1 + 0.9;   // pallet stacker
      bx(0.5, 0.15, 1.1, sx, 0.1, sz, 0xf2c200); bx(0.45, 1.9, 0.5, sx, 0.95, sz + 0.5, 0xf2c200); bx(0.45, 0.05, 0.3, sx, 0.05, sz - 0.3, 0x333333); }
  }
  { // pantry, after the photo from inside: glass door in the west wall, terracotta cabinets on the south wall, wooden bar with green stools on the north wall
    const r = RM(588, 62, 717, 150), W = r.x2 - r.x1, D = r.z2 - r.z1, cx = (r.x1 + r.x2) / 2, cz = (r.z1 + r.z2) / 2;
    const len = W - 1.6, cxm = r.x1 + 0.5 + len / 2, zs = r.z2 - 0.3;
    bx(len, 0.88, 0.6, cxm, 0.44, zs, 0xc9552b);
    bx(len, 0.04, 0.62, cxm, 0.9, zs - 0.01, 0xeeeeea);
    bx(0.5, 0.02, 0.4, cxm + 1.2, 0.915, zs, 0x9aa4ad);
    bx(len * 0.5, 0.7, 0.35, cxm + len * 0.25, 1.9, r.z2 - 0.18, 0xc9552b);        // wall cupboards
    bx(0.6, 0.35, 0.4, r.x1 + 1.3, 1.1, zs, 0x15171a);                               // microwave on the shelf
    bx(0.8, 1.8, 0.7, r.x2 - 0.5, 0.9, r.z2 - 0.45, 0xe9ecef);                       // fridge
    const bx0 = r.x1 + 1.6, bl = W - 3.0;                                          // bar along the north wall
    bx(bl, 0.05, 0.5, bx0 + bl / 2, 1.0, r.z1 + 0.3, 0xb98c5f);
    bx(bl, 1.0, 0.08, bx0 + bl / 2, 0.5, r.z1 + 0.06, 0x8d6a46);
    for (let k = 0; k < 4; k++) { const x = bx0 + 0.5 + k * (bl - 1.0) / 3; bx(0.4, 0.05, 0.4, x, 0.7, r.z1 + 0.95, 0x5a9a86); bx(0.05, 0.7, 0.05, x, 0.35, r.z1 + 0.95, 0x333333); }
    desk(cx, cz + 0.2, 1.0, 0.7, true);                                              // low table and two green chairs in the middle
    for (const s of [-1, 1]) { bx(0.5, 0.05, 0.5, cx + s * 0.4, 0.45, cz + 1.0, 0x5a9a86); bx(0.5, 0.45, 0.06, cx + s * 0.4, 0.7, cz + 1.25, 0x5a9a86); }
  }
  { // small table with the water cans at the end of Pathway 4, in front of the pantry door
    const x = X(588) - 0.4, z = Z(100);   // against the pantry's west wall, turned 90 degrees clockwise
    desk(x, z, 0.8, 0.5, false);
    bx(0.22, 0.4, 0.22, x, 0.96, z - 0.15, 0xe0457b); bx(0.22, 0.4, 0.22, x, 0.96, z + 0.15, 0x4caf50);
  }
  { // entrance, after the 360 tour: logo wall, curved white reception desk, taupe tub chairs, dark cobot wall, black glass door
    const r = RM(10, 580, 209, 783), zc = (r.z1 + r.z2) / 2, doorX = X(110), westX = X(10) + 0.07, northZ = Z(580) + 0.07;
    // logo wall (west): ABB Robotics, SRM Easwari Global Excellence Center, college name
    const logo = mkPlane(4.6, 2.3, (g, w, h) => {
      g.textBaseline = 'alphabetic';
      g.fillStyle = '#d6231a'; g.font = 'bold 150px system-ui, sans-serif'; g.fillText('ABB', 20, 150);
      g.fillStyle = '#222'; g.font = '600 150px system-ui, sans-serif'; g.fillText('Robotics', 360, 150);
      g.fillStyle = '#333'; g.font = '600 58px system-ui, sans-serif'; g.fillText('ABB Robotics \u2013 SRM Easwari', 20, 260);
      g.font = '54px system-ui, sans-serif'; g.fillText('Global Excellence Center', 20, 330);
      drawLogo(g, 10, 370, 120);
      g.fillStyle = '#222'; g.font = 'bold 84px system-ui, sans-serif'; g.fillText('EASWARI', 150, 440);
      g.font = '600 38px system-ui, sans-serif'; g.fillText('ENGINEERING COLLEGE', 152, 485);
    }, 1024, 512);
    logo.position.set(X(78), 2.0, northZ); lab.add(logo);
    // dark GoFa picture on the right-hand (east) wall, which starts 10 cm from the door frame; ribbed wood panel with the TV beside it
    const cw = 6.0, ch = WALL_H;   // cobot picture: more than half of the right wall, full height
    const cobot = mkPlane(cw, ch, (g, W, H) => {
      const sc = 1.45, w = W / sc, h = H / sc; g.scale(sc, sc);
      const bg = g.createLinearGradient(0, 0, w, h); bg.addColorStop(0, '#0d1013'); bg.addColorStop(1, '#232930');
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      const lin = (x0, x1) => { const q = g.createLinearGradient(x0, 0, x1, 0); q.addColorStop(0, '#1b1f25'); q.addColorStop(0.35, '#8a919b'); q.addColorStop(0.6, '#4d535c'); q.addColorStop(1, '#14171b'); return q; };
      const ex = w * 0.5, ey = h * 0.62;                                   // elbow
      g.save(); g.translate(ex + 40, ey); g.rotate(-0.28);                // upper arm, hanging from the top, leaning right
      g.fillStyle = lin(-130, 130); g.beginPath(); g.roundRect(-130, -h * 0.95, 260, h * 0.95 + 40, 130); g.fill();
      g.fillStyle = '#c3c8ce'; g.font = '600 34px system-ui, sans-serif'; g.save(); g.translate(-8, -h * 0.35); g.rotate(-Math.PI / 2); g.fillText('GoFa', 0, 0); g.font = '24px system-ui, sans-serif'; g.fillText('COLLABORATIVE', 100, 0); g.restore();
      g.restore();
      g.save(); g.translate(ex, ey); g.rotate(1.3);                       // forearm going left
      g.fillStyle = lin(-115, 115); g.beginPath(); g.roundRect(-115, -20, 230, 430, 115); g.fill(); g.restore();
      const rg = g.createRadialGradient(ex - 40, ey - 50, 20, ex, ey, 190); rg.addColorStop(0, '#9aa1ab'); rg.addColorStop(0.6, '#4b515a'); rg.addColorStop(1, '#16191d');
      g.fillStyle = rg; g.beginPath(); g.arc(ex, ey, 175, 0, 7); g.fill();   // elbow joint
      g.fillStyle = '#d4d8dd'; g.font = 'bold 84px system-ui, sans-serif'; g.save(); g.translate(ex + 30, ey + 30); g.rotate(-Math.PI / 2); g.fillText('ABB', -80, 0); g.restore();
    }, 1200, 960);
    const eastX = X(209) - 0.07, z0 = Z(580) + 0.1;
    cobot.rotation.y = -Math.PI / 2; cobot.position.set(eastX, ch / 2, z0 + cw / 2); lab.add(cobot);
    { const pz0 = z0 + cw, pz1 = Math.min(Z(783) - 0.06, pz0 + 2.6), len = pz1 - pz0, zm = (pz0 + pz1) / 2, ex = X(209) - 0.04;   // wood panel only as wide as the TV unit
      bx(0.05, WALL_H, len, ex, WALL_H / 2, zm, 0x3b2418);
      for (let sz = pz0 + 0.07; sz < pz1; sz += 0.14) bx(0.03, WALL_H, 0.05, ex - 0.03, WALL_H / 2, sz, 0x4d2f20);
      bx(0.03, 0.95, Math.min(1.7, len - 0.4), ex - 0.05, 1.6, zm, 0x12151a, 0, true);   // TV screen
      bx(0.05, 0.03, Math.min(1.7, len - 0.4) + 0.06, ex - 0.04, 1.1, zm, 0x2a2a2a); }
    // curved white reception desk in front of the logo wall, with a raised 'Welcome' panel
    const dx = X(78), dz = Z(580) + 2.3;
    for (let k = -3; k <= 3; k++) {
      const a = k * 0.2, px = dx + Math.sin(a) * 2.4, pz = dz - (1 - Math.cos(a)) * 1.6, rot = Math.atan2(Math.sin(a) * 1.6, Math.cos(a) * 2.4);
      bx(0.8, 1.05, 0.7, px, 0.525, pz, 0xf3f3f0, rot);
      bx(0.86, 0.04, 0.76, px, 1.07, pz, 0xe4e4e0, rot);
    }
    bx(1.5, 0.4, 0.45, dx + 0.7, 1.3, dz - 0.35, 0xf3f3f0);
    const wel = mkPlane(1.4, 0.3, (g, w, h) => { g.fillStyle = '#c8281e'; g.fillRect(0, 0, w, 8); g.fillStyle = '#222'; g.font = 'bold 86px system-ui, sans-serif'; g.fillText('Welcome', 20, 110); }, 512, 128);
    wel.position.set(dx + 0.7, 1.3, dz - 0.11); lab.add(wel);
    // lounge by the street window: three-seat sofa, armchair, nested round tables, two taupe tub chairs
    { const sofa = 0xb09a8a, sx = r.x1 + 0.6, sz = r.z2 - 2.6;   // lounge on the west side, clear of the street door
      bx(0.85, 0.42, 2.0, sx, 0.21, sz, sofa); bx(0.2, 0.5, 2.0, sx - 0.33, 0.67, sz, sofa);
      for (const a of [-1, 1]) bx(0.85, 0.3, 0.2, sx, 0.57, sz + a * 0.9, sofa);
      bx(0.85, 0.42, 0.85, sx, 0.21, sz - 2.0, sofa); bx(0.2, 0.5, 0.85, sx - 0.33, 0.67, sz - 2.0, sofa);
      const tb = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.04, 24), stdMat(0x2b3034, false)); tb.position.set(sx + 1.3, 0.45, sz - 0.5); lab.add(tb);
      bx(0.05, 0.43, 0.05, sx + 1.3, 0.22, sz - 0.5, 0x222222);
      const tb2 = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.04, 24), stdMat(0xe8e6e0, false)); tb2.position.set(sx + 1.15, 0.3, sz - 0.3); lab.add(tb2);
      const chairMat = stdMat(0xb4a091, false);
      for (const [cx, cz, ry] of [[r.x2 - 1.0, r.z2 - 0.9, 0.2], [r.x2 - 1.0, r.z2 - 1.8, 0.5]]) {
        const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.3, 0.42, 20), chairMat); seat.position.set(cx, 0.4, cz); lab.add(seat);
        const back = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.4, 20, 1, true, 0, Math.PI), chairMat); back.position.set(cx, 0.78, cz); back.rotation.y = ry + Math.PI / 2; lab.add(back);
        bx(0.04, 0.2, 0.04, cx, 0.1, cz, 0xc9a24a);
      } }
    // dark mat in front of the glass door, mat at the street door, fire extinguisher beside the desk, plants
    bx(2.8, 0.012, 1.2, X(178), 0.012, Z(580) + 0.8, 0x2b2b2d);   // door mat, as wide as the door
    bx(2.4, 0.015, 1.2, doorX, 0.012, r.z2 - 0.9, 0x2b2b2b);
  }
  { // inspection area, after the 360 tour: cream columns flush with the glass wall and the pantry wall, trolleys, painted pantry door
    const ch = labSet.h;
    const panel = () => mkPlane(0.5, 2.3, (g, w, h) => {
      g.fillStyle = '#d6231a'; g.font = 'bold 120px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('ABB', w / 2, 150);
      g.fillStyle = '#555'; g.font = '600 52px system-ui, sans-serif'; g.fillText('Robotics', w / 2, 215);
      g.fillStyle = '#777'; g.font = '17px system-ui, sans-serif'; g.fillText('ABB Robotics \u2013 SRM Easwari', w / 2, 270); g.fillText('Global Excellence Center', w / 2, 300);
      drawLogo(g, w / 2 - 105, 360, 210);
      g.fillStyle = '#777'; g.font = '15px system-ui, sans-serif'; g.fillText('EASWARI ENGINEERING COLLEGE', w / 2, 600);
    }, 256, 1178);
    const column = (x, z, faces) => {
      aoAt(x, z, 0.9, 0.9);
      bx(0.9, ch, 0.9, x, ch / 2, z, 0xf1dfc0);
      for (const [dx, dz, ry] of faces) { const p = panel(); p.position.set(x + dx, 1.9, z + dz); p.rotation.y = ry; lab.add(p); }
    };
    const wallW = X(406) + 0.06 + 0.45;   // flush against the east face of the glass wall
    const S = [0, 0.46, 0], N = [0, -0.46, Math.PI], E = [0.46, 0, Math.PI / 2];
    column(wallW, Z(62) + NEXT + 0.45, [S, E, N]);
    column(wallW, Z(253) - 0.45, [N, E]);
    const dz0 = Z(125);
    // east row: on the grey / green boundary of the right-hand pathway, in line with the yellow edge
    const ex = X(527) - 0.45 - 0.08, W = [-0.46, 0, -Math.PI / 2];
    column(ex, Z(62) + NEXT + 0.45, [S, W, E]);
    column(ex, Z(253) - 0.45, [N, W, E]);
    // trolleys against the glass wall: a glass-rack cart and a cart wrapped in white sheets
    const tx = X(406) + 0.5;
    for (const [tz, white] of [[Z(253) - 3.6, false], [Z(253) - 2.2, true]]) {
      bx(0.6, 0.08, 1.2, tx, 0.28, tz, 0xb99a6a);
      if (!white) {
        for (const [ox, oz] of [[-0.27, -0.55], [0.27, -0.55], [-0.27, 0.55], [0.27, 0.55]]) bx(0.04, 1.4, 0.04, tx + ox, 1.0, tz + oz, 0x59626b);
        for (let k = 0; k < 7; k++) bx(0.54, 1.3, 0.015, tx, 1.0, tz - 0.54 + k * 0.18, 0x7d8b93);
      } else bx(0.56, 1.1, 1.0, tx, 0.85, tz, 0xf2f1ec);
    }
    // double door in the north wall at the end of Pathway 4 (the circled spot), with EXIT sign, black mat, bin and extinguisher
    const door = mkPlane(1.7, 2.1, (g, w, h) => {
      g.fillStyle = '#cdbfa3'; g.fillRect(0, 0, w, h); g.fillStyle = '#2b2b2b'; g.fillRect(0, 0, w, 6); g.fillRect(0, 0, 6, h); g.fillRect(w - 6, 0, 6, h);
      g.fillStyle = '#b3a587'; g.fillRect(w / 2 - 2, 0, 4, h);
      g.fillStyle = '#eee'; g.fillRect(w * 0.12, h * 0.14, 20, 70); g.fillRect(w * 0.88 - 20, h * 0.14, 20, 70);
      g.fillStyle = '#777'; g.fillRect(w / 2 - 30, h * 0.5, 8, 50); g.fillRect(w / 2 + 22, h * 0.5, 8, 50);
    }, 256, 316);
    const dx0 = X(560), nz = Z(62);
    const bin = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.2, 0.75, 16), new THREE.MeshLambertMaterial({ color: 0x2f8f4e })); bin.position.set(X(527) - 1.5, 0.38, nz + 0.4); lab.add(bin);
    bx(0.14, 0.4, 0.14, dx0 - 1.15, 0.3, nz + 0.12, 0xc8281e);
  }
  // fire extinguishers and exit signs
  for (const [x, z] of [[X(208) - 0.14, Z(420)], [X(525) + 0.14, Z(380)]]) {
    bx(0.15, 0.4, 0.15, x, 1.0, z, 0xc8281e);
    bx(0.18, 0.18, 0.02, x, 1.55, z, 0xc8281e, Math.PI / 2, true);
  }
  bx(0.5, 0.2, 0.05, X(178), 2.55, Z(17) + 0.12, 0x1f9d55, 0, true);
  bx(0.5, 0.2, 0.05, X(110), 2.55, Z(783) - 0.12, 0x1f9d55, 0, true);
}

// hazard-striped border, controller cabinet and signal tower for one robot cell
function cellExtras(i, xa, xb, za, zb) {
  const ins = 0.1;
  const dash = (x, z, alongX) => bx(alongX ? 0.3 : 0.08, 0.004, alongX ? 0.08 : 0.3, x, 0.011, z, 0x222222);
  for (const z of [za + ins, zb - ins]) for (let x = xa + ins + 0.45; x < xb - ins - 0.15; x += 0.6) dash(x, z, true);
  for (const x of [xa + ins, xb - ins]) for (let z = za + ins + 0.45; z < zb - ins - 0.15; z += 0.6) dash(x, z, false);
}

let ceilGroup = null;
const ductMat = new THREE.MeshStandardMaterial({ color: 0xc9cdcf, roughness: 0.6 });
const mkLogoMat = (() => {
  let m;
  return () => {
    if (m) return m;
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 512;
    const g = cv.getContext('2d');
    g.fillStyle = '#eadfc9'; g.fillRect(0, 0, 256, 512);
    g.fillStyle = '#e1251b'; g.font = 'bold 74px system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText('ABB', 128, 190);
    g.fillStyle = '#555'; g.font = 'bold 34px system-ui, sans-serif'; g.fillText('Robotics', 128, 236);
    g.font = '18px system-ui, sans-serif'; g.fillText('ABB Robotics - SRM Easwari', 128, 280); g.fillText('Global Excellence Center', 128, 304);
    g.strokeStyle = '#1f6b3a'; g.lineWidth = 6; g.beginPath(); g.arc(128, 390, 44, 0, 7); g.stroke();
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.8 });
    m.userData.keep = true;
    return m;
  };
})();
function buildCeiling() {
  ceilGroup = new THREE.Group();
  lab.add(ceilGroup);
  for (const [x1, y1, x2, y2] of [[10, 17, 717, 580], [10, 580, 209, 783]]) {
    const a = X(x1), b = X(x2), c = Z(y1), d = Z(y2), entr = y1 === 580;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(b - a, d - c), new THREE.MeshBasicMaterial({ color: entr ? 0x3b2418 : 0x8e908a }));
    m.rotation.x = Math.PI / 2;
    m.position.set((a + b) / 2, WALL_H, (c + d) / 2);
    ceilGroup.add(m);
    if (entr) {   // wooden slat ceiling over the reception
      for (let x = a + 0.1; x < b; x += 0.28) bx(0.12, 0.06, d - c, x, WALL_H - 0.04, (c + d) / 2, 0x6a3320, 0, true);
      const dg = new THREE.CylinderGeometry(0.3, 0.3, d - c, 14); dg.rotateX(Math.PI / 2);
      const dm = new THREE.Mesh(dg, ductMat); dm.position.set(b - 1.5, WALL_H - 0.45, (c + d) / 2); ceilGroup.add(dm);
    } else {      // exposed steel deck: beams and linear lights
      for (let z = c + 1.5; z < d; z += 3) bx(b - a, 0.28, 0.12, (a + b) / 2, WALL_H - 0.16, z, 0x5b5e60);
      for (let x = a + 2; x < b - 1; x += 5) for (let z = c + 2; z < d - 1; z += 4)
        bx(2.4, 0.04, 0.07, x, WALL_H - 0.34, z, 0xffffff, 0, true);
    }
  }
  // round ducts and a blue pipe over every pathway, with a light strip along it
  for (const [x1, y1, x2, y2] of PATHS) {
    const a = X(x1), b = X(x2), c = Z(y1), d = Z(y2), alongZ = (d - c) > (b - a);
    const len = alongZ ? d - c : b - a, mid = alongZ ? (c + d) / 2 : (a + b) / 2, side = alongZ ? (a + b) / 2 : (c + d) / 2;
    const geo = new THREE.CylinderGeometry(0.26, 0.26, len, 14);
    if (alongZ) geo.rotateX(Math.PI / 2); else geo.rotateZ(Math.PI / 2);
    const duct = new THREE.Mesh(geo, ductMat);
    duct.position.set(alongZ ? side + 0.9 : mid, WALL_H - 0.55, alongZ ? mid : side + 0.9);
    ceilGroup.add(duct);
    const put = (w, h, off, y, color, basic) => alongZ ? bx(w, h, len, side + off, y, mid, color, 0, basic) : bx(len, h, w, mid, y, side + off, color, 0, basic);
    put(0.06, 0.06, -1.0, WALL_H - 0.5, 0x3d8be0, false);
    put(0.08, 0.04, 0, WALL_H - 0.3, 0xffffff, true);
  }
  { // simulation room: dark wood slat false ceiling with a warm cove, two triangular pendant lights and a cassette AC unit
    const a = X(208) + 0.1, b = X(364) - 0.1, c = Z(311) + 0.1, d = Z(463) - 0.1, y = WALL_H - 0.45, cx = (a + b) / 2, cz = (c + d) / 2;
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(b - a, d - c), new THREE.MeshBasicMaterial({ color: 0x4a2c1c }));
    pm.rotation.x = Math.PI / 2; pm.position.set(cx, y, cz); ceilGroup.add(pm);
    for (let x = a + 0.1; x < b; x += 0.24) bx(0.1, 0.03, d - c, x, y - 0.02, cz, 0x70432a, 0, true);
    for (const [w, dd, px, pz] of [[b - a, 0.14, cx, c + 0.07], [b - a, 0.14, cx, d - 0.07], [0.14, d - c, a + 0.07, cz], [0.14, d - c, b - 0.07, cz]]) bx(w, 0.05, dd, px, y - 0.03, pz, 0xffb45a, 0, true);
    const tri = (tx, tz, R, ty, rot) => {
      const P = [0, 1, 2].map(k => [tx + R * Math.cos(rot + k * 2.094), tz + R * Math.sin(rot + k * 2.094)]);
      for (let k = 0; k < 3; k++) {
        const [x1, z1] = P[k], [x2, z2] = P[(k + 1) % 3];
        bx(Math.hypot(x2 - x1, z2 - z1), 0.05, 0.06, (x1 + x2) / 2, ty, (z1 + z2) / 2, 0xffffff, -Math.atan2(z2 - z1, x2 - x1), true);
      }
    };
    tri(cx - 0.4, cz + 0.2, 0.9, y - 0.7, 0.3); tri(cx - 0.1, cz + 0.45, 0.6, y - 0.9, 1.4);
    bx(0.95, 0.12, 0.95, cx + 1.6, y - 0.07, cz - 1.0, 0xf1f1ec); bx(0.7, 0.02, 0.7, cx + 1.6, y - 0.14, cz - 1.0, 0x6b6258);
  }
  { // AR / VR room: plain cream ceiling with recessed spots, two long light strips and a cassette AC unit
    const a = X(364) + 0.1, b = X(525) - 0.1, c = Z(311) + 0.1, d = Z(463) - 0.1, y = WALL_H - 0.45, cx = (a + b) / 2, cz = (c + d) / 2;
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(b - a, d - c), new THREE.MeshBasicMaterial({ color: 0xf1e4cc }));
    pm.rotation.x = Math.PI / 2; pm.position.set(cx, y, cz); ceilGroup.add(pm);
    for (const dx of [-1.6, 1.6]) bx(0.08, 0.03, d - c - 2.0, cx + dx, y - 0.02, cz, 0xffffff, 0, true);
    for (const [sx, sz] of [[-2.4, -2], [2.4, -2], [-2.4, 2], [2.4, 2], [0, 0]]) bx(0.14, 0.02, 0.14, cx + sx, y - 0.02, cz + sz, 0xfff6e0, 0, true);
    bx(0.95, 0.12, 0.95, cx, y - 0.07, cz - 0.6, 0xf1f1ec); bx(0.7, 0.02, 0.7, cx, y - 0.14, cz - 0.6, 0x8a7f66);
  }
  { // training room: plain white ceiling, three long LED strips, a cassette AC unit and a smoke detector
    const a = X(208) + 0.1, b = X(406) - 0.1, c = Z(62) + 0.1, d = Z(253) - 0.1, y = WALL_H - 0.45, cx = (a + b) / 2, cz = (c + d) / 2;
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(b - a, d - c), new THREE.MeshBasicMaterial({ color: 0xf5f2eb }));
    pm.rotation.x = Math.PI / 2; pm.position.set(cx, y, cz); ceilGroup.add(pm);
    for (const dx of [-2.6, 0, 2.6]) bx(0.08, 0.03, d - c - 3.0, cx + dx, y - 0.02, cz - 0.3, 0xffffff, 0, true);
    bx(0.95, 0.12, 0.95, cx, y - 0.07, cz + 2.4, 0xf1f1ec); bx(0.7, 0.02, 0.7, cx, y - 0.14, cz + 2.4, 0x8a8f94);
    bx(0.12, 0.04, 0.12, cx - 1.3, y - 0.03, cz + 0.2, 0xe8e8e8);
  }
  flush(ceilGroup);
}

// yellow-post mesh fence along the edge of the cells, with a gap at each cell's middle
const meshMat = (() => {
  let m;
  return () => {
    if (m) return m;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 32;
    const g = cv.getContext('2d');
    g.strokeStyle = '#8c9298'; g.lineWidth = 4; g.strokeRect(0, 0, 32, 32);
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    m = new THREE.MeshBasicMaterial({ map: t, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide });
    m.userData.keep = true;
    return m;
  };
})();
function edgeFence(xu, y1, y2, gapsAt) {
  const x = X(xu), gaps = gapsAt.map(Z), half = 0.7, H = 2.0;
  let from = Z(y1);
  const runs = [];
  for (const g of gaps) { runs.push([from, g - half]); from = g + half; }
  runs.push([from, Z(y2)]);
  for (const [a, b] of runs) {
    if (b - a < 0.3) continue;
    const geo = new THREE.PlaneGeometry(b - a, H - 0.15), uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (b - a) / 0.09, uv.getY(i) * (H - 0.15) / 0.09);
    geo.rotateY(Math.PI / 2);
    const m = new THREE.Mesh(geo, meshMat());
    m.position.set(x, (H - 0.15) / 2 + 0.15, (a + b) / 2);
    lab.add(m);
    const n = Math.max(1, Math.ceil((b - a) / 1.5));
    for (const k of [0, n]) bx(0.08, H, 0.08, x, H / 2, a + (b - a) * k / n, 0xf2b200);
    bx(0.04, 0.05, b - a, x, 0.35, (a + b) / 2, 0x8c9298);
    bx(0.04, 0.05, b - a, x, H - 0.1, (a + b) / 2, 0x8c9298);
  }
}

let COLL = [], DOORS = [];   // walls the visitor cannot walk through, and the automatic doors
const coll = (across, fixed, p0, p1) => {
  if (p1 - p0 < 0.05) return;
  COLL.push(across ? { x0: p0, x1: p1, z0: fixed - 0.1, z1: fixed + 0.1 } : { x0: fixed - 0.1, x1: fixed + 0.1, z0: p0, z1: p1 });
};
const WALK_R = 0.28;
const inWall = (x, z) => COLL.some(b => x > b.x0 - WALK_R && x < b.x1 + WALK_R && z > b.z0 - WALK_R && z < b.z1 + WALK_R);
function slideMove(fx, fz, tx, tz) {   // returns where the visitor ends up: stops at walls, slides along them
  let x = tx, z = fz;
  if (inWall(x, z)) x = fx;
  z = tz;
  if (inWall(x, z)) z = fz;
  return [x, z];
}
function pathBlocked(fx, fz, tx, tz) {
  const n = Math.ceil(Math.hypot(tx - fx, tz - fz) / 0.15);
  for (let i = 1; i <= n; i++) if (inWall(fx + (tx - fx) * i / n, fz + (tz - fz) * i / n)) return true;
  return false;
}
function updateDoors(dt) {
  const h = camera.getWorldPosition(new THREE.Vector3());
  for (const d of DOORS) {
    const tgt = Math.hypot(h.x - d.x, h.z - d.z) < 2.0 + d.w / 2 ? 1 : 0;
    if (d.t === tgt) continue;
    if (d.t === 0) d.s = Math.sign((h.x - d.x) * d.nx + (h.z - d.z) * d.nz) || 1;   // swing away from the side you are on
    d.t += Math.sign(tgt - d.t) * Math.min(Math.abs(tgt - d.t), dt * 1.6);
    for (const l of d.leaves) l.g.rotation.y = d.s * l.ext * (Math.PI / 2) * d.t;
    if (d.roll) d.roll.scale.y = Math.max(0.001, 1 - d.t);
  }
}

function buildLab() {
  lab.traverse(o => { o.geometry?.dispose(); if (!o.material?.userData?.keep) o.material?.map?.dispose(); });
  lab.clear();
  WALL_H = labSet.h;
  B = new Map();
  COLL = []; DOORS = [];
  for (const f of FLOORLIST) floorSlab(...f);
  // the green pathways, outlined in yellow like the real floor
  // yellow edge lines only where a pathway meets the open cell floor or the Inspection Area, never inside a room
  for (const r of [[144, 13, 208, 584], [144, 13, 721, 62], [208, 253, 531, 311], [406, 249, 531, 253], [526.8, 62, 588, 432], [588, 150, 592, 432]])
    floorSlab(...r, 'yellow', 0.004);
  for (const p of PATHS) floorSlab(...p, 'green', 0.006);

  const autoDoor = (across, fixed, c, w, specs) => {   // hinged leaves, separate meshes that swing open when the visitor comes near
    const grp = new THREE.Group();
    grp.position.set(across ? c : fixed, 0, across ? fixed : c);
    grp.rotation.y = across ? 0 : -Math.PI / 2;
    const leaves = specs.map(sp => {
      const g = new THREE.Group(); g.position.x = sp.x - sp.ext * sp.lw / 2; grp.add(g);   // pivot at the hinge edge
      const add = (bw, bh, bd, px, py, pz, color, mat) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), mat || stdMat(color, false));
        m.position.set(px + sp.ext * sp.lw / 2, py, pz + (sp.z || 0)); g.add(m);
      };
      sp.make(add);
      return { g, ext: sp.ext };
    });
    lab.add(grp);
    DOORS.push({ x: grp.position.x, z: grp.position.z, w, leaves, t: 0, s: 1, nx: across ? 0 : -1, nz: across ? 1 : 0 });
  };
  for (const [x1, y1, x2, y2, doors = [], glassy] of WALLS) {
    const across = y1 === y2;
    const a0 = across ? X(x1) : Z(y1), b0 = across ? X(x2) : Z(y2), fixed = across ? Z(y1) : X(x1);
    const piece = (a, b, h, y) => {
      if (b - a < 0.001) return;
      if (a === a0) a -= 0.06;
      if (b === b0) b += 0.06;
      if (glassy && h === WALL_H) {   // frosted lower band, clear glass above, black frames - as on the real hallway rooms
        const sl = (y0, y1, mat) => {
          const m = new THREE.Mesh(new THREE.BoxGeometry(across ? b - a : 0.04, y1 - y0, across ? 0.04 : b - a), mat);
          m.position.set(across ? (a + b) / 2 : fixed, (y0 + y1) / 2, across ? fixed : (a + b) / 2);
          lab.add(m);
        };
        if (glassy === 2) {   // street-side window wall of the entrance: low sill, big glass, dark beam on top
          const mid = across ? (a + b) / 2 : fixed, midz = across ? fixed : (a + b) / 2;
          slab(across ? b - a : 0.14, 0.5, across ? 0.14 : b - a, mid, 0.25, midz, 0xf0d9b9);
          slab(across ? b - a : 0.3, 0.9, across ? 0.3 : b - a, mid, WALL_H - 0.45, midz, 0x3b3e41);
          sl(0.5, WALL_H - 0.9, glassMat);
          const n = Math.max(1, Math.round((b - a) / 2.4));
          for (const k of [0, n]) box2(0.06, WALL_H - 1.4, 0.1, a + (b - a) * k / n, 0.5 + (WALL_H - 1.4) / 2, 0, 0x1b1d1f);
          return;
        }
        if (glassy === 5) {   // concrete wall with one long window (frosted lower band, clear above) in the middle, as on the back wall of the training room
          const ww = b - a - 0.8, wc = (a + b) / 2, w0 = wc - ww / 2, w1 = wc + ww / 2, y0 = 1.0, y1 = 2.7;
          const part = (p0, p1, q0, q1) => slab(across ? p1 - p0 : 0.12, q1 - q0, across ? 0.12 : p1 - p0, across ? (p0 + p1) / 2 : fixed, (q0 + q1) / 2, across ? fixed : (p0 + p1) / 2, 0xf0d9b9);
          part(a, w0, 0, WALL_H); part(w1, b, 0, WALL_H); part(w0, w1, 0, y0); part(w0, w1, y1, WALL_H);
          const pn = (q0, q1, mat) => { const m = new THREE.Mesh(new THREE.BoxGeometry(across ? ww : 0.04, q1 - q0, across ? 0.04 : ww), mat); m.position.set(across ? wc : fixed, (q0 + q1) / 2, across ? fixed : wc); lab.add(m); };
          pn(y0, 1.6, frostMat); pn(1.6, y1, glassMat);
          for (const yy of [y0, y1]) box2(ww, 0.06, 0.14, wc, yy, 0, 0x1b1d1f);
          for (const k of [0, 1]) box2(0.06, y1 - y0, 0.14, k ? w1 : w0, (y0 + y1) / 2, 0, 0x1b1d1f);
          box2(b - a, 0.12, 0.16, (a + b) / 2, 0.06, 0, 0x6f7680);
          return;
        }
        if (glassy === 4) {   // concrete lower wall with clear glass above it, black frames
          const gt = WALL_H - 0.25, g0 = 1.0, mid = across ? (a + b) / 2 : fixed, midz = across ? fixed : (a + b) / 2;
          slab(across ? b - a : 0.14, g0, across ? 0.14 : b - a, mid, g0 / 2, midz, 0xf0d9b9);
          slab(across ? b - a : 0.14, 0.25, across ? 0.14 : b - a, mid, WALL_H - 0.125, midz, 0xf0d9b9);
          sl(g0, gt, glassMat);
          for (const yy of [g0, gt]) box2(b - a, 0.06, 0.12, (a + b) / 2, yy, 0, 0x1b1d1f);
          const n = Math.max(1, Math.round((b - a) / 1.8));
          for (const k of [0, n]) box2(0.06, gt - g0, 0.12, a + (b - a) * k / n, (gt + g0) / 2, 0, 0x1b1d1f);
          return;
        }
        if (glassy === 3) {   // full-height glass partition: frosted lower band, clear glass above, no solid wall at the bottom
          const gt = WALL_H - 0.25, mid = across ? (a + b) / 2 : fixed, midz = across ? fixed : (a + b) / 2;
          slab(across ? b - a : 0.12, 0.25, across ? 0.12 : b - a, mid, WALL_H - 0.125, midz, 0xf0d9b9);
          sl(0.04, 1.2, frostMat);
          sl(1.2, gt, glassMat);
          for (const yy of [0.04, gt]) box2(b - a, 0.05, 0.1, (a + b) / 2, yy, 0, 0x1b1d1f);
          const n = Math.max(1, Math.round((b - a) / 1.8));
          for (const k of [0, n]) box2(0.06, gt, 0.1, a + (b - a) * k / n, gt / 2, 0, 0x1b1d1f);
          return;
        }
        const top = Math.min(2.9, WALL_H - 0.3);
        slab(across ? b - a : 0.12, 0.9, across ? 0.12 : b - a, across ? (a + b) / 2 : fixed, 0.45, across ? fixed : (a + b) / 2, 0xf0d9b9);
        slab(across ? b - a : 0.12, WALL_H - top, across ? 0.12 : b - a, across ? (a + b) / 2 : fixed, (WALL_H + top) / 2, across ? fixed : (a + b) / 2, 0xf0d9b9);
        sl(0.9, 1.8, frostMat);
        sl(1.8, top, glassMat);
        for (const yy of [0.9, top]) box2(b - a, 0.05, 0.1, (a + b) / 2, yy, 0, 0x1b1d1f);
        const n = Math.max(1, Math.round((b - a) / 1.8));
        for (const k of [0, n]) box2(0.06, top - 0.9, 0.1, a + (b - a) * k / n, (top + 0.9) / 2, 0, 0x1b1d1f);
        box2(b - a, 0.12, 0.16, (a + b) / 2, 0.06, 0, 0x6f7680);
        return;
      }
      slab(across ? b - a : 0.12, h, across ? 0.12 : b - a,
        across ? (a + b) / 2 : fixed, y, across ? fixed : (a + b) / 2, 0xf0d9b9);
      if (h === WALL_H) box2(b - a, 0.12, 0.16, (a + b) / 2, 0.06, 0, 0x6f7680);   // skirting, both sides
    };
    const box2 = (len, h, th, along, y, off, color) => across
      ? bx(len, h, th, along, y, fixed + off, color) : bx(th, h, len, fixed + off, y, along, color);
    let at = a0;
    for (const d of doors) {
      const [pos, w = 1.2, type] = Array.isArray(d) ? d : [d];
      const c = across ? X(pos) : Z(pos);
      piece(at, c - w / 2, WALL_H, WALL_H / 2);
      coll(across, fixed, at, c - w / 2);
      if (type === 'shutter') { piece(c - w / 2, c + w / 2, WALL_H - 2.6, 2.6 + (WALL_H - 2.6) / 2); shutter(across, fixed, c, w); }   // concrete closes the wall above the roll housing
      else if (type === 'sliding') mainEntrance(across, fixed, c, w);
      else if (type === 'ddoor') {   // cream double door with two slit windows, pull bars and an EXIT sign; the leaves swing open when you come close
        piece(c - w / 2, c + w / 2, WALL_H - 2.15, 2.15 + (WALL_H - 2.15) / 2);
        const o = across ? 0.04 : -0.04;
        for (const k of [-1, 1]) box2(0.07, 2.15, 0.14, c + k * w / 2, 1.075, 0, 0x2a2b2d);        // frame
        box2(w + 0.07, 0.07, 0.14, c, 2.15, 0, 0x2a2b2d);
        box2(0.5, 0.2, 0.05, c, 2.45, o, 0x1f9d55);                                                      // EXIT sign
        autoDoor(across, fixed, c, w, [-1, 1].map(k => ({ x: k * w / 4, ext: -k, lw: w / 2 - 0.05, z: 0.05, make: add => {
          add(w / 2 - 0.05, 2.08, 0.05, 0, 1.04, 0, 0xcdbfa3);                                             // leaf
          add(0.24, 0.85, 0.06, k * w * 0.08, 1.5, 0, 0xf1f1ef);                                          // slit window
          add(0.05, 0.45, 0.08, k * (0.14 - w / 4), 1.0, 0, 0x80848a);                                    // pull bar
        } })));
      }
      else if (type === 'bdoor') {   // beige single door with a square glass window in its upper part; concrete beside and above
        piece(c - w / 2, c + w / 2, WALL_H - 2.1, 2.1 + (WALL_H - 2.1) / 2);
        for (const side of [-1, 1]) box2(0.06, 2.1, 0.16, c + side * (w / 2 - 0.03), 1.05, 0, 0x6e6454);
        box2(w, 0.06, 0.16, c, 2.1, 0, 0x6e6454);
        autoDoor(across, fixed, c, w, [{ x: 0, ext: 1, lw: w - 0.1, z: 0, make: add => {
          add(w - 0.1, 2.04, 0.045, 0, 1.02, 0, 0xd8c8a6);                  // beige leaf
          add(0.56, 0.56, 0.05, 0, 1.55, 0, 0x6e6454);                      // window frame
          add(0.46, 0.46, 0.06, 0, 1.55, 0, 0, glassMat);                   // square window
          add(0.04, 0.16, 0.06, (w - 0.1) / 2 - 0.1, 1.0, 0.04, 0xb9bec4);  // handle
        } }]);
      }
      else if (type === 'glassdbl') {   // tall black-framed glass double door with concrete wall above it; the leaves swing open when you come close
        const dh = 2.8, lw = w / 2;
        piece(c - w / 2, c + w / 2, WALL_H - dh, dh + (WALL_H - dh) / 2);                                // concrete wall above the door
        for (const k of [-1, 1]) box2(0.07, dh, 0.12, c + k * w / 2, dh / 2, 0, 0x1b1d1f);                // frame
        box2(w + 0.07, 0.07, 0.14, c, dh, 0, 0x1b1d1f);
        autoDoor(across, fixed, c, w, [-1, 1].map(k => ({ x: k * w / 4, ext: -k, lw: lw, z: 0, make: add => {
          add(lw - 0.08, 0.86, 0.04, 0, 0.47, 0, 0, frostMat);
          add(lw - 0.08, dh - 0.9, 0.04, 0, (0.9 + dh) / 2, 0, 0, glassMat);
          for (const yy of [0.04, 0.9, dh - 0.03]) add(lw, 0.06, 0.12, 0, yy, 0, 0x1b1d1f);
          for (const e of [-1, 1]) add(0.07, dh, 0.12, e * (lw / 2 - 0.035), dh / 2, 0, 0x1b1d1f);
          add(0.04, 0.8, 0.04, k * (0.12 - w / 4), 1.1, 0.07, 0xc8ccd0);
        } })));
      }
      else {
        if (glassy === 3) {   // glass wall: clear glass above the door too
          const gt = WALL_H - 0.25, m = new THREE.Mesh(new THREE.BoxGeometry(across ? w : 0.04, gt - 2.1, across ? 0.04 : w), glassMat);
          m.position.set(across ? c : fixed, (2.1 + gt) / 2, across ? fixed : c); lab.add(m);
          slab(across ? w : 0.12, 0.25, across ? 0.12 : w, across ? c : fixed, WALL_H - 0.125, across ? fixed : c, 0xf0d9b9);
        } else piece(c - w / 2, c + w / 2, WALL_H - 2.1, 2.1 + (WALL_H - 2.1) / 2);   // wall above the door
        for (const side of [-1, 1]) box2(0.06, 2.1, 0.16, c + side * (w / 2 - 0.03), 1.05, 0, 0x1b1d1f);   // frame
        box2(w, 0.06, 0.16, c, 2.1, 0, 0x1b1d1f);
        const col = (glassy || type === 'glass') ? 0x7fa39a : 0x8c6a4a;
        autoDoor(across, fixed, c, w, w > 1.8
          ? [-1, 1].map(k => ({ x: k * w / 4, ext: -k, lw: w / 2 - 0.06, z: 0, make: add => add(w / 2 - 0.06, 2.05, 0.04, 0, 1.025, 0, col) }))
          : [{ x: 0, ext: 1, lw: w - 0.1, z: 0, make: add => add(w - 0.1, 2.05, 0.04, 0, 1.025, 0, col) }]);   // hinged doors swing open when you come close
      }
      at = c + w / 2;
    }
    piece(at, b0, WALL_H, WALL_H / 2);
    coll(across, fixed, at, b0);
  }

  for (const g of GLASS) { glassWall(...g); coll(g[1] === g[3], g[1] === g[3] ? Z(g[1]) : X(g[0]), g[1] === g[3] ? X(g[0]) : Z(g[1]), g[1] === g[3] ? X(g[2]) : Z(g[3])); }

  SLOTS.forEach(([x1, y1, x2, y2], i) => {
    const xa = X(x1), xb = X(x2), za = Z(y1), zb = Z(y2);
    const w = xb - xa, d = zb - za, x = (xa + xb) / 2, z = (za + zb) / 2;
    const ins = 0.1, fence = i >= NCELLS;
    const mk = new THREE.Group();   // shown only while the space is empty
    const floor = slab(w - 2 * ins, 0.012, d - (fence ? 0 : 2 * ins), x, 0.006, z, fence ? 0xff7a00 : 0xffc400);
    floor.material.transparent = true;
    floor.material.opacity = fence ? 0.55 : 0.25;
    mk.add(floor);                  // (adding it here takes it out of the lab group)
    if (!fence)
      for (const side of [-1, 1]) {
        slab(w - 2 * ins, 0.01, 0.08, x, 0.008, z + side * (d / 2 - ins), 0xffc400);
        slab(0.08, 0.01, d - 2 * ins, x + side * (w / 2 - ins), 0.008, z, 0xffc400);
      }
    if (!fence) { labelAt('Cell-' + (i + 1) + ' \u00b7 ' + CELLNAMES[i], x, z, WALL_H - 0.9); cellExtras(i, xa, xb, za, zb); }
    mk.add(labelAt(fence ? '+ Upload fence ' + (i - NCELLS + 1) : '+ Upload cell ' + (i + 1), x, z + (fence ? 0 : 0.8), 0, true));
    lab.add(mk);
    slotMarks[i] = mk;
  });
  for (const [text, px, py] of ROOMS) label(text, px, py, WALL_H - 0.4);
  if (labSet.edgeFence) {
    edgeFence(148, 17, 580, SLOTS.slice(0, 5).map(r => (r[1] + r[3]) / 2));
    edgeFence(588, 187, 353, SLOTS.slice(5, 7).map(r => (r[1] + r[3]) / 2));
  }
  for (const [x1, y1, x2, y2] of GAPS) {   // one table in each gap between cells
    const x = (X(x1) + X(x2)) / 2, z = (Z(y1) + Z(y2)) / 2;
    desk(x, z + 0.22, 1.0, 0.6, true);   // small desk, PC and chair stay inside the gap (turned 90 degrees clockwise: chair on the north side, facing south)
    monitor(x, z + 0.32, 'N');
    chair(x, z - 0.3, 'S');
  }
  furnish();
  flush(lab);
  flushAO(lab);
  buildCeiling();
  refreshSlots();
}

// grow the cell columns and bands so every imported cell fits
function relayout() {
  segX.fill(1);
  segY.fill(1);
  const needX = [0, 0];
  SLOTS.forEach(([x1, y1, x2, y2], i) => {
    const c = cells.find(c => c.slot === i);
    if (!c || i >= NCELLS) return;
    c.holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(c.fix);
    if (box.isEmpty()) return;
    // the cell's space is the model's own footprint plus the clearance you set - it grows or shrinks to match, nothing more
    const size = box.getSize(new THREE.Vector3()), pad = 2 * labSet.clear;
    const col = x1 < 300 ? 0 : 1;
    needX[col] = Math.max(needX[col], (size.x + pad) / ((x2 - x1) * K()));
    const ratio = Math.min(8, Math.max(0.3, (size.z + pad) / ((y2 - y1) * K())));
    for (let k = 0; k < segY.length; k++)
      if (YB[k] >= y1 && YB[k + 1] <= y2) segY[k] = ratio;
  });
  [0, 1].forEach(col => {
    if (!needX[col]) return;
    const emptySlot = SLOTS.some(([x1], i) => i < NCELLS && (x1 < 300 ? 0 : 1) === col && !cells.some(c => c.slot === i));
    segX[col] = Math.min(8, Math.max(0.3, emptySlot ? Math.max(1, needX[col]) : needX[col]));   // other empty spaces in the column keep their normal width
  });
  buildLab();
  for (const c of cells) if (c.slot >= NCELLS && c.t.fit) {
    const [x1, , x2] = SLOTS[c.slot];
    c.t.scale = +((X(x2) - X(x1)) / Math.max(c.raw.x, c.raw.z)).toFixed(4);
  }
  cells.forEach(apply);
  cells.forEach(c => {
    c.inputs.ox.value = c.t.ox;
    c.inputs.scale.value = c.t.scale;
    c.inputs.rot.value = c.t.rot;
  });
  placePreviews();
  fitTop();
}

function syncLabUI() {
  $('labw').value = labSet.w;
  $('clear').value = labSet.clear;
  $('ceilh').value = labSet.h;
  $('edgefence').checked = !!labSet.edgeFence;
}
syncLabUI();
$('labw').onchange = e => {
  const v = parseFloat(e.target.value);
  if (!(v >= 5 && v <= 500)) { e.target.value = labSet.w; return; }
  labSet.w = v;
  remember();
  relayout();
};
$('ceilh').onchange = e => {
  const v = parseFloat(e.target.value);
  if (!(v >= 2.4 && v <= 8)) { e.target.value = labSet.h; return; }
  labSet.h = v;
  remember();
  buildLab();
};
$('edgefence').onchange = e => { labSet.edgeFence = e.target.checked; remember(); buildLab(); };
$('clear').onchange = e => {
  const v = parseFloat(e.target.value);
  if (!(v >= 0 && v <= 5)) { e.target.value = labSet.clear; return; }
  labSet.clear = v;
  remember();
  relayout();
};
buildLab();

// where a newly uploaded cell goes: the number in its file name, else the next empty cell
function slotIndex(name) {
  const f = name.match(/fence[\s_-]*0*([1-5])(?!\d)/i);
  if (f) return NCELLS + Number(f[1]) - 1;
  const n = name.match(/cell[\s_-]*0*([1-7])(?!\d)/i);
  if (n) return n[1] - 1;
  const free = SLOTS.slice(0, NCELLS).findIndex((_, i) => !cells.some(c => c.slot === i) && !previews[i]);
  return free < 0 ? 0 : free;
}
function manifestSlot(name, file) {
  const namedCell = CELLNAMES.findIndex(cell => cell.trim().toLowerCase() === name.trim().toLowerCase());
  if (namedCell >= 0) return namedCell;
  const explicitSlot = /(?:fence|cell)[\s_-]*0*([1-7])(?!\d)/i.test(name);
  if (explicitSlot) return slotIndex(name);
  const fileSlot = /(?:fence|cell)[\s_-]*0*([1-7])(?!\d)/i.test(file);
  return fileSlot ? slotIndex(file) : slotIndex(name);
}
const slotName = i => i < NCELLS ? 'Cell-' + (i + 1) : 'Fence-' + (i - NCELLS + 1);
function slotCentre(i) {
  const [x1, y1, x2, y2] = SLOTS[i];
  return { x: (X(x1) + X(x2)) / 2, z: (Z(y1) + Z(y2)) / 2 };
}
function slotAt(p) {
  const hit = ([x1, y1, x2, y2]) => p.x > X(x1) && p.x < X(x2) && p.z > Z(y1) && p.z < Z(y2);
  const f = SLOTS.findIndex((r, i) => i >= NCELLS && hit(r));   // fence strips sit on the cell borders, so they win
  return f >= 0 ? f : SLOTS.findIndex(hit);
}
function refreshSlots() {
  slotMarks.forEach((m, i) => m.visible = !visitor && !cells.some(c => c.slot === i) && !previews[i]);
}

// ---------- keep uploaded cells on this device, so they need uploading only once ----------
const db = new Promise(res => {
  try {
    const r = indexedDB.open('vrlab', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('cells');
    r.onsuccess = () => res(r.result);
    r.onerror = () => res(null);
  } catch { res(null); }
});
async function store(mode, fn) {
  const d = await db;
  if (!d) return;
  return new Promise(res => {
    const tx = d.transaction('cells', mode);
    const q = fn(tx.objectStore('cells'));
    tx.oncomplete = () => res(q?.result);
    tx.onerror = tx.onabort = () => res();
  });
}

// ---------- 2D floor plan ----------
let plan = null, planImage = null;
const planSet = { w: 10, x: 0, z: 0, rot: 0, op: 1 };
Object.assign(planSet, saved.__plan);
const planKeys = { pw: 'w', px: 'x', pz: 'z', prot: 'rot', pop: 'op' };

function applyPlan() {
  for (const [id, k] of Object.entries(planKeys)) $(id).value = +planSet[k].toFixed(3);
  if (!plan) return;
  const img = plan.material.map.image;
  plan.scale.set(planSet.w, planSet.w * img.height / img.width, 1);
  plan.position.set(planSet.x, 0.004, planSet.z);
  plan.rotation.set(-Math.PI / 2, 0, THREE.MathUtils.degToRad(planSet.rot));
  plan.material.opacity = planSet.op;
}

async function showPlan(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  // headset GPUs limit texture size
  const k = Math.min(1, 4096 / Math.max(img.width, img.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(img.width * k);
  cv.height = Math.round(img.height * k);
  const g = cv.getContext('2d');
  g.fillStyle = '#fff';  // keeps black lines visible on transparent sketches
  g.fillRect(0, 0, cv.width, cv.height);
  g.drawImage(img, 0, 0, cv.width, cv.height);
  planImage = cv.toDataURL('image/png');
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  if (plan) { scene.remove(plan); plan.material.map.dispose(); }
  plan = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  scene.add(plan);
  $('planui').hidden = false;
  applyPlan();
}

for (const [id, k] of Object.entries(planKeys)) $(id).oninput = e => {
  const v = parseFloat(e.target.value);
  if (Number.isNaN(v) || ((k === 'w' || k === 'op') && v <= 0)) return;
  planSet[k] = v;
  const typed = e.target.value;
  applyPlan();
  e.target.value = typed;
  remember();
};

$('plan').onchange = e => {
  const f = e.target.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = async () => {
    try {
      await showPlan(r.result);
      setTop(true);
      say('Plan added. Press "Set plan scale", then click two points whose real distance you know.');
    } catch { say('That image could not be read. Use PNG or JPG.'); }
  };
  r.readAsDataURL(f);
  e.target.value = '';
};
function remember() {
  Object.assign(saved, layoutData(), { __plan: { ...planSet }, __lab: { ...labSet } });
  try { localStorage.setItem('vrlab-layout3', JSON.stringify(saved)); } catch {}
}

function apply(c) {
  const ctr = slotCentre(c.slot);
  c.holder.position.set(ctr.x + c.t.ox, c.t.y, ctr.z + c.t.oz);
  c.holder.rotation.y = THREE.MathUtils.degToRad(c.t.rot);
  c.fix.scale.setScalar(c.t.scale);
  c.fix.rotation.x = c.t.zup ? -Math.PI / 2 : 0;
  // centre the model on its holder and rest its lowest point on the floor
  c.fix.position.set(0, 0, 0);
  c.holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(c.fix);
  if (box.isEmpty()) return;
  const mid = box.getCenter(new THREE.Vector3());
  mid.y = box.min.y;
  c.holder.worldToLocal(mid);
  c.fix.position.copy(mid).negate();
}

function removeCell(c, forget = true) {
  scene.remove(c.holder);
  if (c.stand) scene.remove(c.stand);
  if (c.panel) { scene.remove(c.panel); c.panel.material.map.dispose(); c.panel.material.dispose(); c.panel.geometry.dispose(); }
  cells.splice(cells.indexOf(c), 1);
  c.ui?.remove();
  if (forget) store('readwrite', o => o.delete(c.slot));
  relayout();
}

// RobotStudio exports often include a huge flat floor or ground plane: drop it so it neither overflows the cell nor shrinks the robot
function dropGround(root) {
  root.updateMatrixWorld(true);
  const items = [];
  root.traverse(o => { if (o.isMesh) items.push({ o, b: new THREE.Box3().setFromObject(o) }); });
  if (items.length < 2) return 0;
  const all = new THREE.Box3(); items.forEach(i => all.union(i.b));
  const A = all.getSize(new THREE.Vector3());
  let n = 0;
  for (const { o, b } of items) {
    const s = b.getSize(new THREE.Vector3());
    const flat = s.y < 0.03 * Math.max(s.x, s.z, 1e-6) || s.y < 0.02 * Math.max(A.x, A.z);
    const rest = new THREE.Box3(); items.forEach(i => { if (i.o !== o) rest.union(i.b); });
    const R = rest.getSize(new THREE.Vector3());
    if (flat && Math.max(s.x, s.z) > 1.5 * Math.max(R.x, R.z, 1e-6)) { o.removeFromParent(); n++; }
  }
  return n;
}
// scale (and turn 90 degrees if that fits better) so the whole cell sits inside its own yellow space
function fitToSlot(c) {
  if (c.slot >= NCELLS) return;
  const [x1, y1, x2, y2] = SLOTS[c.slot];
  const W = Math.abs(X(x2) - X(x1)) - 0.8, D = Math.abs(Z(y2) - Z(y1)) - 0.8;
  const measure = rot => {
    c.t.rot = rot; apply(c);
    const sz = new THREE.Box3().setFromObject(c.fix).getSize(new THREE.Vector3());
    return Math.min(W / sz.x, D / sz.z);
  };
  c.t.ox = 0; c.t.oz = 0;
  const f0 = measure(0), f90 = measure(90);
  let rot = 0, f = f0;
  if (f0 < 1 && f90 > f0) { rot = 90; f = f90; }   // keep it as it is when it already fits; otherwise pick the better way round
  c.t.rot = rot;
  if (f < 1) c.t.scale = +(c.t.scale * f * 0.98).toFixed(4);
  c.t.fit = false;
  apply(c);
}

async function addCell(file, slot = slotIndex(file.name), bytes, persist = true) {
  bytes = bytes || await file.arrayBuffer();
  const gltf = await loader.parseAsync(bytes.slice(0), '');
  const old = cells.find(c => c.slot === slot);
  if (old) removeCell(old, false);
  const key = slotName(slot);
  clearPreview(slot);
  dropGround(gltf.scene);
  const holder = new THREE.Group(), fix = new THREE.Group();
  fix.add(gltf.scene);
  holder.add(fix);
  scene.add(holder);

  const size = new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3());
  const t = saved[key] ? { ox: 0, oz: 0, ...saved[key] } : {
    ox: 0, oz: 0, y: 0, rot: slot >= NCELLS && size.z > size.x ? 90 : 0, zup: false,
    scale: Math.max(size.x, size.y, size.z) > 200 ? 0.001 : 1,   // looks like millimetres
    fit: slot >= NCELLS                                             // fences are stretched to the width of the column
  };
  const mixer = new THREE.AnimationMixer(gltf.scene);
  gltf.animations.forEach(a => mixer.clipAction(a).play());

  const c = { name: key, file: file.name, slot, holder, fix, mixer, t, raw: size, robot: findRobot(gltf.scene), sim: null, run: true, hasAnim: gltf.animations.length > 0 };
  cells.push(c);
  apply(c);
  addControls(c);
  makePanel(c);
  relayout();
  remember();
  if (persist) store('readwrite', o => o.put({ name: file.name, bytes }, slot));
  if (c.robot) {   // a RAPID program saved on this device for this cell
    const r = await store('readonly', o => o.get(200 + slot));
    if (r && r.text && !c.sim) setRapid(c, r.text, r.label || 'saved program', false);
  }
}


// ---------- a Play / Pause and Restart button standing in front of every cell (works in walk-only mode and in the headset) ----------
const CPW = 1024, CPH = 400;
function makePanel(c) {
  const cv = document.createElement('canvas');
  cv.width = CPW; cv.height = CPH;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6 * CPH / CPW), new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false }));
  m.renderOrder = 5;
  m.userData.cell = c;
  m.visible = false;
  scene.add(m);
  c.panel = m;
  // a stand, so the panel is not floating in the air
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0x39424d, metalness: 0.6, roughness: 0.4 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.05, 28), steel); base.position.y = 0.025;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 14), steel); pole.position.y = 0.5;
  g.add(base, pole);
  g.visible = false;
  scene.add(g);
  c.stand = g; c.pole = pole;
  paintPanel(c);
}
function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
function paintPanel(c) {
  if (!c.panel) return;
  const cv = c.panel.material.map.image, g = cv.getContext('2d');
  const running = playing && c.run, accent = running ? '#2fd37a' : '#ffb020';
  g.clearRect(0, 0, CPW, CPH);
  // card
  let gr = g.createLinearGradient(0, 0, 0, CPH);
  gr.addColorStop(0, '#202a37'); gr.addColorStop(1, '#0d1219');
  g.fillStyle = gr; rr(g, 4, 4, CPW - 8, CPH - 8, 44); g.fill();
  g.lineWidth = 6; g.strokeStyle = accent; g.stroke();
  // header
  g.textBaseline = 'middle';
  g.fillStyle = accent; g.beginPath(); g.arc(62, 62, 17, 0, 7); g.fill();
  g.globalAlpha = 0.28; g.beginPath(); g.arc(62, 62, 27, 0, 7); g.fill(); g.globalAlpha = 1;
  g.fillStyle = '#fff'; g.font = 'bold 58px system-ui, Segoe UI, sans-serif';
  g.fillText(c.name.replace(/^Cell-/, 'Cell ').slice(0, 26), 106, 60);
  // status
  const phase = running && c.sim ? c.sim.phase() : '';
  const state = !playing ? 'Paused (all cells)' : !c.run ? 'Paused' : c.sim ? phase : c.hasAnim ? 'Animation running' : c.robot ? 'No RAPID program loaded' : '';
  g.fillStyle = '#b8c7d9'; g.font = '38px system-ui, Segoe UI, sans-serif';
  g.fillText(state, 40, 138);
  // progress
  if (c.sim) {
    const f = Math.min(1, c.sim.t / c.sim.duration);
    g.fillStyle = '#2b3645'; rr(g, 40, 176, CPW - 80, 22, 11); g.fill();
    if (f > 0.005) { const bar = g.createLinearGradient(40, 0, CPW - 40, 0); bar.addColorStop(0, '#2f7dff'); bar.addColorStop(1, accent); g.fillStyle = bar; rr(g, 40, 176, Math.max(22, (CPW - 80) * f), 22, 11); g.fill(); }
    g.fillStyle = '#8fa3b8'; g.font = '28px system-ui, Segoe UI, sans-serif'; g.textAlign = 'right';
    g.fillText(Math.round(c.sim.t) + ' / ' + Math.round(c.sim.duration) + ' s', CPW - 40, 140); g.textAlign = 'left';
  }
  // buttons
  const btn = (x, w, c1, c2) => { const b = g.createLinearGradient(0, 226, 0, 372); b.addColorStop(0, c1); b.addColorStop(1, c2); g.fillStyle = b; rr(g, x, 226, w, 146, 30); g.fill(); g.fillStyle = '#fff'; };
  if (c.run) {
    btn(34, 624, '#e0503f', '#a32a1e');
    g.fillRect(100, 262, 26, 74); g.fillRect(142, 262, 26, 74);
    g.font = 'bold 56px system-ui, Segoe UI, sans-serif'; g.fillText('Pause simulation', 200, 300);
  } else {
    btn(34, 624, '#2fd37a', '#16995a');
    g.beginPath(); g.moveTo(100, 258); g.lineTo(100, 340); g.lineTo(166, 299); g.closePath(); g.fill();
    g.font = 'bold 56px system-ui, Segoe UI, sans-serif'; g.fillText('Play simulation', 200, 300);
  }
  btn(684, 306, '#3b82f6', '#1f56b8');
  g.strokeStyle = '#fff'; g.lineWidth = 10; g.lineCap = 'round'; g.beginPath(); g.arc(760, 299, 30, -2.3, 3.7); g.stroke();
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(724, 254); g.lineTo(724, 292); g.lineTo(758, 270); g.closePath(); g.fill();
  g.font = 'bold 48px system-ui, Segoe UI, sans-serif'; g.fillText('Restart', 812, 300);
  c.panel.material.map.needsUpdate = true;
}
function panelAction(hit) {
  const c = hit.object.userData.cell;
  if (hit.uv.x < 0.655) {
    c.run = !c.run;
    if (c.run && !playing) setPlaying(true);
  } else {
    c.mixer.setTime(0); if (c.sim) c.sim.reset();
    c.run = true; if (!playing) setPlaying(true);
  }
  paintPanel(c);
}
function panelsHit(origin, dir) {
  ray.set(origin, dir);
  const list = cells.filter(c => c.panel && c.panel.visible).map(c => c.panel);
  return ray.intersectObjects(list, false)[0] || null;
}
const _bk = new THREE.Box3(), _v = new THREE.Vector3();
function updatePanels() {
  const cam = camera.getWorldPosition(_v);
  const now = performance.now();
  for (const c of cells) {
    if (!c.panel) continue;
    const vis = (!top || renderer.xr.isPresenting) && (c.sim || c.hasAnim || c.robot) && c.slot < NCELLS;
    c.panel.visible = vis; c.stand.visible = vis;
    if (!vis) continue;
    const key = c.holder.position.x.toFixed(2) + c.holder.position.z.toFixed(2) + c.holder.scale.x.toFixed(3) + c.holder.rotation.y.toFixed(2) + c.t.ox + c.t.oz;
    if (c.panelKey !== key) {
      c.panelKey = key;
      c.holder.updateMatrixWorld(true);
      _bk.setFromObject(c.fix);
      c.panelPos = new THREE.Vector3((_bk.min.x + _bk.max.x) / 2, 1.45, _bk.max.z + 0.95);   // stands in the walkway, clear of the fence
    }
    const d = Math.hypot(cam.x - c.panelPos.x, cam.z - c.panelPos.z), sc = THREE.MathUtils.clamp(d / 3.2, 1, 2.4);
    c.panel.scale.set(sc, sc, 1);
    c.panel.position.set(c.panelPos.x, 1.0 + 0.45 * sc, c.panelPos.z);
    c.panel.rotation.y = Math.atan2(cam.x - c.panelPos.x, cam.z - c.panelPos.z);
    c.stand.position.set(c.panelPos.x, 0, c.panelPos.z);
    c.pole.scale.y = 1.0 + 0.45 * sc - 0.3; c.pole.position.y = c.pole.scale.y / 2;
    if (c.sim && playing && c.run && now - (c.lastPaint || 0) > 250 && d < 25) { c.lastPaint = now; paintPanel(c); }
  }
}

// Plan a RAPID program for the robot in this cell and start replaying it
function setRapid(c, text, label, keep = true, entry = 'main') {
  if (!c.robot) { say(c.name + ': this model has no robot data, so a RAPID program cannot move it.'); return; }
  try {
    const prog = parseRapid(text);
    const plan = planProgram(c.robot, prog, entry || 'main');
    if (!plan.samples.length) { say(c.name + ': ' + plan.warn.join('; ')); return; }
    if (c.sim) { c.robot.node.remove(c.sim.bead, c.sim.spark); }
    c.sim = new RobotPlayer(c.robot, plan);
    c.rapidText = text;
    const note = label + ': ' + Math.round(plan.duration) + ' s program' + (plan.warn.length ? ' (' + [...new Set(plan.warn)].join('; ') + ')' : '');
    if (c.rapidInfo) c.rapidInfo.textContent = note;
    say(c.name + ' - ' + note);
    paintPanel(c);
    if (keep) store('readwrite', o => o.put({ text, label }, 200 + c.slot));
  } catch (e) { console.error(e); say(c.name + ': could not read that RAPID program (' + (e.message || e) + ')'); }
}

// restore cells saved on this device
(async () => {
  for (let i = 0; i < SLOTS.length; i++) {
    const r = await store('readonly', o => o.get(i));
    if (r) try { await addCell({ name: r.name }, i, r.bytes); } catch (e) { console.error(e); }
    const p = await store('readonly', o => o.get(100 + i));
    if (p && !cells.some(c => c.slot === i)) try { await showPreview(i, p.name, p.dataUrl, false); } catch (e) { console.error(e); }
  }
  await loadSiteCells();
})();

// Cells that ship with the website. Put these next to index.html:
//   cells/manifest.json  ->  { "visitor": true, "layout": "layout.json",
//                              "cells": { "Cell-1": "cell-1.glb", "Cell-2": "cell-2.glb", "Fence-1": "fence-1.glb" } }
// "layout" and "visitor" are optional. Slot names can be cell names or numbered cell/fence names.
// Files are loaded from the cells/ folder. If there is no manifest, nothing happens.
async function loadSiteCells() {
  let m;
  try {
    const r = await fetch('cells/manifest.json', { cache: 'no-cache' });
    if (!r.ok) return;
    m = await r.json();
  } catch (e) {
    console.error(e);
    say('The lab manifest could not be read. Check cells/manifest.json.');
    return;
  }
  try {
    if (m.layout) await applyLayout(await (await fetch('cells/' + m.layout, { cache: 'no-cache' })).json());
    for (const [name, file] of Object.entries(m.cells || {})) {
      const slot = manifestSlot(name, file);
      say('Loading ' + file + '…');
      const resp = await fetch('cells/' + file, { cache: 'no-cache' });
      if (!resp.ok || (resp.headers.get('content-type') || '').includes('text/html')) throw new Error('cells/' + file + ' not found (HTTP ' + resp.status + ')');
      const buf = await resp.arrayBuffer();
      await addCell({ name: file }, slot, buf, false);
      // "rapid": { "Arc Welding Cell": ["CalibData.mod", "Module1.mod"] } plays a RAPID program on the robot in that cell
      const rp = m.rapid && m.rapid[name];
      const cell = cells.find(x => x.slot === slot);
      if (rp && cell) {
        const texts = [];
        for (const f of [].concat(rp)) {
          const rr = await fetch('cells/' + f, { cache: 'no-cache' });
          if (!rr.ok) throw new Error('cells/' + f + ' not found (HTTP ' + rr.status + ')');
          texts.push(await rr.text());
        }
        setRapid(cell, texts.join('\n'), [].concat(rp).join(' + '), false, m.entry && m.entry[name]);
      }
    }
    say('');
    if (m.visitor) setVisitor(true);
  } catch (e) { console.error(e); say('Could not load: ' + (e.message || 'some lab files') ); }
}

function addControls(c) {
  c.inputs = {};
  const d = document.createElement('div');
  d.className = 'cell';
  const title = document.createElement('b');
  title.textContent = c.name + ' — ' + c.file;
  d.appendChild(title);
  const field = (key, text, step) => {
    const l = document.createElement('label');
    l.textContent = text + ' ';
    const i = document.createElement('input');
    i.type = key === 'zup' ? 'checkbox' : 'number';
    i.step = step;
    if (key === 'zup') { i.checked = c.t.zup; i.style.width = 'auto'; } else i.value = c.t[key];
    i.oninput = () => {
      const v = key === 'zup' ? i.checked : parseFloat(i.value);
      if (Number.isNaN(v) || (key === 'scale' && v <= 0)) return;
      c.t[key] = v;
      if (key === 'scale') c.t.fit = false;
      if (['rot', 'scale', 'zup'].includes(key)) relayout(); else apply(c);
      remember();
    };
    l.appendChild(i);
    d.appendChild(l);
    c.inputs[key] = i;
  };
  field('ox', 'Left/right from centre (m)', 0.1);
  field('oz', 'Front/back from centre (m)', 0.1);
  field('y', 'Height (m)', 0.05);
  field('rot', 'Turn (°)', 5);
  field('scale', 'Scale', 0.001);
  field('zup', 'Model is lying down', 1);
  if (c.slot < NCELLS) {
    const fb = document.createElement('button');
    fb.textContent = 'Fit space to this model';
    fb.onclick = () => { c.t.ox = 0; c.t.oz = 0; relayout(); remember(); };   // the space grows to the model's size
    d.appendChild(fb);
  }
  if (c.robot) {
    const rl = document.createElement('label');
    rl.className = 'file';
    rl.textContent = 'RAPID program (.mod / .rspag)';
    const ri = document.createElement('input');
    ri.type = 'file'; ri.accept = '.mod,.modx,.prg,.txt,.rspag,.zip';
    ri.onchange = async () => {
      const f = ri.files[0]; ri.value = '';
      if (!f) return;
      try {
        const text = /\.(rspag|zip)$/i.test(f.name) ? (await readRspag(f)).rapid.join('\n') : await f.text();
        setRapid(c, text, f.name);
      } catch (e) { say('Could not read ' + f.name); }
    };
    rl.appendChild(ri);
    d.appendChild(rl);
    const info = document.createElement('div');
    info.className = 'rapidinfo';
    info.textContent = 'Robot found - add its RAPID program to simulate it.';
    d.appendChild(info);
    c.rapidInfo = info;
  }
  const del = document.createElement('button');
  del.textContent = 'Remove';
  del.onclick = () => removeCell(c);
  d.appendChild(del);
  c.ui = d;
  $('cells').appendChild(d);
}

async function readRspag(file) {
  // a Pack & Go file is a zip, and the station inside it (.rsstn) is another zip
  const info = { name: file.name.replace(/\.(rspag|zip)$/i, ''), glb: null, preview: null, streams: 0, rapid: [] };
  const scan = async zip => {
    for (const [path, e] of Object.entries(zip.files)) {
      if (e.dir) continue;
      if (/\.modx?$/i.test(path)) info.rapid.push(await e.async('string'));
      else if (!info.glb && /\.glb$/i.test(path)) info.glb = { name: path.split('/').pop(), bytes: await e.async('arraybuffer') };
      else if (!info.preview && /preview\.png$/i.test(path)) info.preview = 'data:image/png;base64,' + await e.async('base64');
      else if (/\.gfx$/i.test(path)) info.streams++;
    }
  };
  const outer = await JSZip.loadAsync(file);
  await scan(outer);
  for (const [path, e] of Object.entries(outer.files))
    if (!e.dir && /\.rsstn$/i.test(path)) {
      try { await scan(await JSZip.loadAsync(await e.async('arraybuffer'))); } catch (err) { console.error(err); }
    }
  return info;
}

function clearPreview(slot) {
  if (!previews[slot]) return;
  scene.remove(previews[slot]);
  delete previews[slot];
  store('readwrite', o => o.delete(100 + slot));
}
function placePreviews() {
  for (const [i, g] of Object.entries(previews)) { const c = slotCentre(+i); g.position.set(c.x, 0, c.z); }
  refreshSlots();
}
async function showPreview(slot, name, dataUrl, keep = true) {
  clearPreview(slot);
  const tex = await new THREE.TextureLoader().loadAsync(dataUrl);
  tex.colorSpace = THREE.SRGBColorSpace;
  const h = 1.8, w = h * tex.image.width / tex.image.height;
  const g = new THREE.Group();
  const board = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
  board.position.y = h / 2 + 0.4;
  g.add(board);
  const tag = slotName(slot) + ': ' + name + '.rspag (preview picture only)';
  const cv = document.createElement('canvas'), cx = cv.getContext('2d');
  cx.font = 'bold 40px system-ui, sans-serif';
  cv.width = Math.ceil(cx.measureText(tag).width) + 30; cv.height = 70;
  cx.fillStyle = '#11151b'; cx.fillRect(0, 0, cv.width, cv.height);
  cx.fillStyle = '#ffcf66'; cx.font = 'bold 40px system-ui, sans-serif'; cx.textBaseline = 'middle'; cx.fillText(tag, 15, 37);
  const lt = new THREE.CanvasTexture(cv); lt.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: lt }));
  sp.scale.set(0.3 * cv.width / cv.height, 0.3, 1);
  sp.position.y = h + 0.75;
  g.add(sp);
  previews[slot] = g;
  scene.add(g);
  placePreviews();
  if (keep) store('readwrite', o => o.put({ name, dataUrl }, 100 + slot));
}

async function uploadTo(f, slot) {
  say('Loading ' + f.name + '…');
  try {
    if (/\.rspag$/i.test(f.name)) {
      const info = await readRspag(f);
      if (info.glb) {
        await addCell({ name: info.glb.name }, slot, info.glb.bytes);
        const cc = cells.find(x => x.slot === slot);
        if (cc && cc.robot && info.rapid.length) setRapid(cc, info.rapid.join('\n'), f.name);
        return say(f.name + ': found a 3D model inside and placed it in ' + slotName(slot) + '.');
      }
      if (info.preview) await showPreview(slot, info.name, info.preview);
      return say(f.name + ' was opened: it holds the station' + (info.streams ? ' (' + info.streams + ' parts)' : '') +
        ', but RobotStudio keeps its 3D shapes in a private format that a web page cannot draw. ' +
        (info.preview ? 'Its preview picture is shown in ' + slotName(slot) + '. ' : '') +
        'To see the real 3D model and its motion, open it in RobotStudio, use File > Share > Export Viewer, and upload that .glb to the same space.');
    }
    await addCell(f, slot);
    say(f.name + ' placed in ' + slotName(slot) + '.');
  } catch (err) { console.error(err); say(f.name + ' could not be read (' + err.message + ')'); }
}

$('files').onchange = async e => {
  for (const f of [...e.target.files]) await uploadTo(f, slotIndex(f.name));
  e.target.value = '';
};

let pickSlot = 0;
$('slotfile').onchange = e => { if (e.target.files[0]) uploadTo(e.target.files[0], pickSlot); e.target.value = ''; };
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (!f) return;
  const i = top ? slotAt(floorPoint(e)) : -1;
  uploadTo(f, i >= 0 ? i : slotIndex(f.name));
});

$('play').onclick = () => setPlaying(!playing);
$('restart').onclick = restartSim;
$('speed').onchange = e => setSpeed(+e.target.value);
$('visitor').onclick = () => setVisitor(!visitor);
let gfxHigh = true;   // High = reflections, soft shadows, film tone mapping; Fast = plain look for slower phones
try { gfxHigh = localStorage.getItem('vrlab-gfx') !== 'fast'; } catch (e) {}
function setGfx(h) {
  gfxHigh = h; $('gfx').textContent = 'Graphics: ' + (h ? 'High' : 'Fast');
  scene.environmentIntensity = h ? 0.3 : 0; hemi.intensity = h ? 1.3 : 2;
  renderer.toneMapping = h ? THREE.NeutralToneMapping : THREE.NoToneMapping;
  renderer.setPixelRatio(h ? Math.min(devicePixelRatio, 2) : 1);
  aoOn = h; lab.traverse(o => { if (o.name === 'ao') o.visible = h; });
  scene.traverse(o => { if (o.material) { for (const m of [].concat(o.material)) m.needsUpdate = true; } });
  try { localStorage.setItem('vrlab-gfx', h ? 'high' : 'fast'); } catch (e) {}
}
$('gfx').onclick = () => setGfx(!gfxHigh);
if (!gfxHigh) setGfx(false);

$('save').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...layoutData(), __lab: { ...labSet }, __plan: { ...planSet, image: planImage } })], { type: 'application/json' }));
  a.download = 'lab-layout.json';
  a.click();
  URL.revokeObjectURL(a.href);
};

async function applyLayout(data) {
  const { image, ...settings } = data.__plan || {};
  Object.assign(planSet, settings);
  data.__plan = settings;
  if (data.__lab) { Object.assign(labSet, data.__lab); syncLabUI(); }
  Object.assign(saved, data);
  if (image) await showPlan(image); else applyPlan();
  for (const c of cells) if (data[c.name]) {
    c.t = { ox: 0, oz: 0, ...data[c.name] };
    apply(c);
    c.ui.remove();
    addControls(c);
  }
  relayout();
}
$('layout').onchange = async e => {
  try {
    await applyLayout(JSON.parse(await e.target.files[0].text()));
    say('Layout loaded.');
  } catch { say('That layout file could not be read.'); }
  e.target.value = '';
};

// ---------- top view: drag cells onto the plan ----------
const topCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
topCam.position.set(0, 200, 0);
topCam.up.set(0, 0, -1);
topCam.lookAt(0, 0, 0);
let top = false, span = 14, drag = null, picks = null;

function frameTop() {
  const a = innerWidth / innerHeight;
  Object.assign(topCam, { left: -span * a / 2, right: span * a / 2, top: span / 2, bottom: -span / 2 });
  topCam.updateProjectionMatrix();
}
function setTop(on) {
  top = on;
  $('top').textContent = on ? 'Walk view' : 'Top view';
  if (!on) picks = null;
  frameTop();
}
function fitTop() {
  const panel = innerWidth > 700 ? 330 : 0;
  const w = (X(BOX.x1) - X(BOX.x0)) * 1.08, h = (Z(BOX.y1) - Z(BOX.y0)) * 1.08;
  span = Math.max(h, w * innerHeight / (innerWidth - panel));
  topCam.position.set(-panel / 2 * span / innerHeight, 200, 0);
  frameTop();
}
function standAtEntrance() {
  rig.position.set(X(178), 0, Z(765));
  rig.rotation.set(0, 0, 0);
}
standAtEntrance();
fitTop();
setTop(true);
$('top').onclick = () => setTop(!top);
$('scalebtn').onclick = () => {
  if (!plan) return say('Upload a 2D plan first.');
  setTop(true);
  picks = [];
  say('Click the first point on the plan.');
};

function floorPoint(e) {
  ray.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2), topCam);
  return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
}

const el = renderer.domElement;
el.addEventListener('pointerdown', e => {
  if (!top) return;
  el.setPointerCapture(e.pointerId);
  const p = floorPoint(e);
  if (picks) {
    picks.push(p);
    if (picks.length < 2) return say('Click the second point.');
    const real = parseFloat(prompt('Real distance between the two points, in metres:'));
    const measured = picks[0].distanceTo(picks[1]);
    if (real > 0 && measured > 0) {
      planSet.w *= real / measured;
      applyPlan();
      remember();
      span = Math.max(span, planSet.w);
      frameTop();
      say('Scale set. Now drag each cell onto its marking.');
    } else say('Scale not changed.');
    picks = null;
    return;
  }
  const hit = ray.intersectObjects(cells.map(c => c.holder), true)[0];
  const cell = hit && cells.find(c => { let o = hit.object; while (o && o !== c.holder) o = o.parent; return o; });
  drag = { cell, start: p, from: cell ? { ox: cell.t.ox, oz: cell.t.oz } : null, sx: e.clientX, sy: e.clientY };
});
el.addEventListener('pointermove', e => {
  if (!top || !drag) return;
  const move = floorPoint(e).sub(drag.start);
  if (drag.cell) {
    const t = drag.cell.t;
    t.ox = +(drag.from.ox + move.x).toFixed(2);
    t.oz = +(drag.from.oz + move.z).toFixed(2);
    apply(drag.cell);
    drag.cell.inputs.ox.value = t.ox;
    drag.cell.inputs.oz.value = t.oz;
  } else topCam.position.sub(move);  // pan
});
for (const type of ['pointerup', 'pointercancel']) el.addEventListener(type, e => {
  if (drag?.cell) remember();
  if (type === 'pointerup' && drag && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 5) {
    const i = slotAt(floorPoint(e));
    if (i >= 0) { pickSlot = i; $('slotfile').click(); }   // a plain click on a space uploads into it
  }
  drag = null;
});
el.addEventListener('wheel', e => {
  if (!top) return;
  span = THREE.MathUtils.clamp(span * Math.exp(e.deltaY * 0.001), 2, 200);
  frameTop();
});
renderer.xr.addEventListener('sessionstart', () => setTop(false));

// ---------- VR movement ----------
const ray = new THREE.Raycaster();
// tap / click a button with the mouse or finger
{
  let down = null;
  el.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; });
  el.addEventListener('pointerup', e => {
    if (!down || top || renderer.xr.isPresenting) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y); down = null;
    if (moved > 8) return;
    ray.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2), camera);
    const h = ray.intersectObjects(cells.filter(c => c.panel && c.panel.visible).map(c => c.panel), false)[0];
    if (h && h.uv.y < 0.43) panelAction(h);
  });
}
const marker = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.25, 32), new THREE.MeshBasicMaterial({ color: 0x33ff99 }));
marker.rotation.x = -Math.PI / 2;
marker.visible = false;
scene.add(marker);

let aiming = null;
let speed = 1;

// wrist menu, drawn on a canvas and carried on the left controller
const MW = 512, MH = 320;
const menuCv = Object.assign(document.createElement('canvas'), { width: MW, height: MH });
const menuTex = new THREE.CanvasTexture(menuCv);
menuTex.colorSpace = THREE.SRGBColorSpace;
const menu = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.2),
  new THREE.MeshBasicMaterial({ map: menuTex, side: THREE.DoubleSide }));
menu.rotation.x = -Math.PI / 3;
menu.position.set(0, 0.07, -0.04);
menu.visible = false;
const BTN = [
  { x: 16, y: 16, w: 232, h: 110, text: () => playing ? 'Pause' : 'Play', run: () => setPlaying(!playing) },
  { x: 264, y: 16, w: 232, h: 110, text: () => 'Restart', run: () => restartSim() },
  { x: 16, y: 142, w: 112, h: 100, text: () => '−', run: () => setSpeed(speed / 2) },
  { x: 384, y: 142, w: 112, h: 100, text: () => '+', run: () => setSpeed(speed * 2) },
];
function drawMenu() {
  const g = menuCv.getContext('2d');
  g.fillStyle = '#11151b';
  g.fillRect(0, 0, MW, MH);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const b of BTN) {
    g.fillStyle = '#2f6fed';
    g.fillRect(b.x, b.y, b.w, b.h);
    g.fillStyle = '#fff';
    g.font = 'bold 56px system-ui, sans-serif';
    g.fillText(b.text(), b.x + b.w / 2, b.y + b.h / 2);
  }
  g.fillStyle = '#fff';
  g.font = 'bold 56px system-ui, sans-serif';
  g.fillText(speed + '×', 256, 192);
  g.fillStyle = '#aab4c0';
  g.font = '30px system-ui, sans-serif';
  g.fillText(playing ? 'Simulation running' : 'Simulation paused', 256, 285);
  menuTex.needsUpdate = true;
}
function setPlaying(v) {
  playing = v;
  $('play').textContent = playing ? 'Pause simulation' : 'Play simulation';
  drawMenu();
  cells.forEach(paintPanel);
}
function setSpeed(v) {
  speed = THREE.MathUtils.clamp(v, 0.25, 4);
  $('speed').value = speed;
  drawMenu();
}
function restartSim() {
  cells.forEach(c => { c.mixer.setTime(0); if (c.sim) c.sim.reset(); });
  setPlaying(true);
}
function menuButton(ctl) {
  if (!menu.visible) return null;
  menu.updateMatrixWorld(true);
  ray.set(ctl.getWorldPosition(new THREE.Vector3()),
    new THREE.Vector3(0, 0, -1).applyQuaternion(ctl.getWorldQuaternion(new THREE.Quaternion())));
  const hit = ray.intersectObject(menu)[0];
  if (!hit) return null;
  const x = hit.uv.x * MW, y = (1 - hit.uv.y) * MH;
  return BTN.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) || {};
}

for (let i = 0; i < 2; i++) {
  const ctl = renderer.xr.getController(i);
  ctl.add(new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -3)]),
    new THREE.LineBasicMaterial({ color: 0x33ff99 })));
  ctl.addEventListener('connected', e => {
    if (e.data.handedness === 'left' || !menu.parent) ctl.add(menu);   // the menu follows the left hand
  });
  ctl.addEventListener('selectstart', () => {
    const b = menuButton(ctl);
    if (b) { b.run?.(); return; }          // pressed the menu: no teleport
    const ph = panelsHit(ctl.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(0, 0, -1).applyQuaternion(ctl.getWorldQuaternion(new THREE.Quaternion())));
    if (ph && ph.uv.y < 0.43) { panelAction(ph); return; }   // pressed a cell's play button
    aiming = ctl;
  });
  ctl.addEventListener('selectend', () => {
    if (aiming === ctl && marker.visible) {
      const head = camera.getWorldPosition(new THREE.Vector3());
      if (!pathBlocked(head.x, head.z, marker.position.x, marker.position.z)) {   // no teleporting through walls
        rig.position.x += marker.position.x - head.x;
        rig.position.z += marker.position.z - head.z;
      }
    }
    if (aiming === ctl) aiming = null;
    marker.visible = false;
  });
  rig.add(ctl);
}
drawMenu();

const UP = new THREE.Vector3(0, 1, 0);
function walk(strafe, forward, dt) {
  const dir = camera.getWorldDirection(new THREE.Vector3());
  dir.y = 0;
  dir.normalize();
  const right = new THREE.Vector3().crossVectors(dir, UP);
  const from = camera.getWorldPosition(new THREE.Vector3());
  rig.position.addScaledVector(dir, forward * 1.6 * dt).addScaledVector(right, strafe * 1.6 * dt);
  const to = camera.getWorldPosition(new THREE.Vector3());
  const [x, z] = slideMove(from.x, from.z, to.x, to.z);   // walls stop you
  rig.position.x += x - to.x; rig.position.z += z - to.z;
}

let lastOK = null;
function keepOut() {   // physical walking in a headset moves your head without the rig: if your head ends up inside a wall, put it back (sliding along the wall)
  const h = camera.getWorldPosition(new THREE.Vector3());
  if (!inWall(h.x, h.z)) { lastOK = { x: h.x, z: h.z }; return; }
  if (!lastOK) return;
  let [x, z] = slideMove(lastOK.x, lastOK.z, h.x, h.z);
  if (inWall(x, z)) { x = lastOK.x; z = lastOK.z; }
  rig.position.x += x - h.x; rig.position.z += z - h.z;
  lastOK = { x, z };
}

function snapTurn(angle) {
  const head = camera.getWorldPosition(new THREE.Vector3());
  rig.position.sub(head).applyAxisAngle(UP, angle).add(head);
  rig.rotation.y += angle;
}

let canTurn = true, prevAB = [false, false];
function vrInput(dt) {
  for (const src of renderer.xr.getSession().inputSources) {
    const a = src.gamepad?.axes;
    if (src.handedness === 'right' && src.gamepad) {
      const now = [4, 5].map(i => !!src.gamepad.buttons[i]?.pressed);
      if (now[0] && !prevAB[0]) setPlaying(!playing);
      if (now[1] && !prevAB[1]) restartSim();
      prevAB = now;
    }
    if (!a || a.length < 4) continue;
    if (src.handedness === 'left') {
      if (Math.hypot(a[2], a[3]) > 0.15) walk(a[2], -a[3], dt);
    } else if (src.handedness === 'right') {
      if (canTurn && Math.abs(a[2]) > 0.7) { snapTurn(-Math.sign(a[2]) * Math.PI / 6); canTurn = false; }
      if (Math.abs(a[2]) < 0.3) canTurn = true;
    }
  }
  marker.visible = false;
  if (aiming) {
    const origin = aiming.getWorldPosition(new THREE.Vector3());
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(aiming.getWorldQuaternion(new THREE.Quaternion()));
    ray.set(origin, dir);
    const hit = ray.intersectObject(floor)[0];
    if (hit) { marker.position.copy(hit.point); marker.position.y = 0.02; marker.visible = true; }
  }
}

// ---------- desktop preview ----------
const keys = new Set();
addEventListener('keydown', e => {
  const tag = e.target.tagName;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;   // typing in a box
  if (e.code === 'Space') { if (tag !== 'BUTTON') { e.preventDefault(); setPlaying(!playing); } return; }
  keys.add(e.code);
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
// on-screen buttons (shown on touch screens): hold to walk or turn
document.querySelectorAll('#pad button').forEach(b => {
  const on = e => { e.preventDefault(); keys.add(b.dataset.k); b.classList.add('on'); };
  const off = () => { keys.delete(b.dataset.k); b.classList.remove('on'); };
  b.addEventListener('pointerdown', on);
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, off);
});
const padOn = matchMedia('(pointer: coarse)').matches || innerWidth < 800;
let lastTop = null;
if (padOn) {
  $('menubtn').style.display = 'block';
  $('menubtn').onclick = () => { $('panel').style.display = $('panel').style.display === 'none' ? '' : 'none'; };
  Object.assign(vrBtn.style, { top: '12px', bottom: 'auto', left: 'auto', right: '12px' });
}
renderer.domElement.addEventListener('pointermove', e => {
  if (top || !e.buttons || renderer.xr.isPresenting) return;
  camera.rotation.y -= e.movementX * 0.004;
  camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x - e.movementY * 0.004, -1.4, 1.4);
});
addEventListener('resize', () => {
  if (renderer.xr.isPresenting) return;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  frameTop();
});

function setVisitor(on) {
  visitor = on;
  $('edit').hidden = on;
  $('visitor').textContent = on ? 'Exit walk-only mode' : 'Walk-only mode';
  if (on) { setTop(false); standAtEntrance(); }
  if (plan) plan.visible = !on;
  refreshSlots();
  try { localStorage.setItem('vrlab-visitor', on ? '1' : ''); } catch {}
}
let startVisitor = new URLSearchParams(location.search).has('walk');
try { startVisitor ||= !!localStorage.getItem('vrlab-visitor'); } catch {}
if (startVisitor) setVisitor(true);

applyPlan();
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  if (playing) cells.forEach(c => { if (!c.run) return; c.mixer.timeScale = speed; c.mixer.update(dt); if (c.sim) c.sim.step(dt * speed); });
  updatePanels();
  menu.visible = renderer.xr.isPresenting;
  updateDoors(dt);
  if (ceilGroup) ceilGroup.visible = !(top && !renderer.xr.isPresenting);   // roof off in top view
  if (renderer.xr.isPresenting) { vrInput(dt); keepOut(); }
  else if (!top) {
    walk(keys.has('KeyD') - keys.has('KeyA'), keys.has('KeyW') - keys.has('KeyS'), dt);
    camera.rotation.y += (keys.has('ArrowLeft') - keys.has('ArrowRight')) * 1.6 * dt;
  }
  if (padOn && lastTop !== top) { lastTop = top; $('panel').style.display = top ? '' : 'none'; }   // phones: hide the big panel while walking
  $('pad').style.display = padOn && !top && !renderer.xr.isPresenting ? 'flex' : 'none';
  renderer.render(scene, top && !renderer.xr.isPresenting ? topCam : camera);
});
}