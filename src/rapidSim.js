// RAPID player: replays an ABB RAPID program on the robot inside a RobotStudio .glb.
// The .glb carries the robot's kinematics (DH table, joint limits, cable weights) in node "extras".
// We read the RAPID text, solve inverse kinematics for every target, and animate Link1..Link6.
import * as THREE from 'three';

const DT = 1 / 30;           // sample step of the pre-computed motion (s)
const MAX_TIME = 900;        // never plan more than this many seconds
const ACC = 5;               // m/s^2 used for Cartesian moves

/* ---------------------------------------------------------------- robot model */

const rx = a => new THREE.Matrix4().makeRotationX(a);
const tr = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
function setRz(m, a) {
  const c = Math.cos(a), s = Math.sin(a);
  m.set(c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
  return m;
}

export function findRobot(root) {
  let node = null;
  root.traverse(o => { if (!node && o.userData && o.userData.ABB_ro_int_kinematics) node = o; });
  if (!node) return null;
  try {
    const xml = String(node.userData.ABB_ro_int_kinematics);
    const arr = v => Array.isArray(v) ? v.map(Number) : String(v).replace(/[\[\]]/g, '').split(/[\s,]+/).filter(Boolean).map(Number);
    const q0 = arr(node.userData.ABB_ro_int_jointvalues);
    const infos = [...xml.matchAll(/<JointInfo[^>]*>([\s\S]*?)<\/JointInfo>/g)].slice(0, 6);
    if (infos.length < 6) return null;
    const dh = infos.map(m => {
      const d = m[1].match(/<DH [^>]*twist="([^"]+)" length="([^"]+)" rotation="([^"]+)" offset="([^"]+)"/);
      return d.slice(1, 5).map(Number);
    });
    const lv = xml.match(/<JointLimitsVector[^>]*>\[([\s\S]*?)\]/)[1].trim().split(/\s+/).map(Number);
    const lo = [], hi = [];
    for (let i = 0; i < 6; i++) { hi.push(lv[2 * i]); lo.push(-lv[2 * i + 1]); }
    // base frame: the first link already includes the base height; read it from the Link1 node
    const links = [];
    for (let i = 1; i <= 6; i++) {
      const l = node.children.find(c => new RegExp('^Link' + i + '(_\\d+)?$').test(c.name) && c.children.length > 0);
      if (!l) return null;
      links.push(l);
    }
    const base = new THREE.Matrix4();
    {   // base = Link1 matrix at q0 with joint 1 undone (Rz(q1 + rot) in the DH chain)
      const l1 = links[0].matrix.clone();
      const [tw, ln, rot, off] = dh[0];
      const inner = rx(tw).multiply(tr(ln, 0, 0)).multiply(setRz(new THREE.Matrix4(), q0[0] + rot)).multiply(tr(0, 0, off));
      base.copy(l1.multiply(inner.invert()));
    }
    const mount = new THREE.Matrix4();
    try { mount.fromArray(arr(node.userData.ABB_ro_int_mountOffset)); } catch { mount.makeTranslation(0, 0, 0.135); }
    const pre = dh.map(([tw, ln]) => rx(tw).multiply(tr(ln, 0, 0)));
    const post = dh.map(([, , , off]) => tr(0, 0, off));
    const rb = { node, links, q0, dh, lo, hi, base, mount, pre, post, cables: [] };
    // cable nodes c1..cN follow joint 5 with a weight taken from the dependency matrix
    const dm = xml.match(/<JointDependencyMatrix rows="(\d+)" cols="(\d+)">\[([\s\S]*?)\]/);
    if (dm) {
      const rows = +dm[1], arr = dm[3].trim().split(/\s+/).map(Number);
      const frames0 = frames(rb, q0);
      for (const n of node.children) {
        const k = /^c(\d+)$/.exec(n.name);
        if (!k) continue;
        const row = 5 + +k[1];
        if (row >= rows) continue;
        let j = 4, w = 0;
        for (let jj = 5; jj >= 0; jj--) { const v = arr[jj * rows + row]; if (Math.abs(v) > 1e-9) { j = jj; w = v; break; } }
        const P0 = preJoint(rb, frames0, j);
        rb.cables.push({ node: n, j, w, X: P0.clone().invert().multiply(n.matrix.clone()) });
      }
    }
    try { rb.pos = findPositioner(root, node); mountParts(rb, root); } catch (e) { console.warn('positioner/tool mounting failed', e); rb.pos = rb.pos || null; }
    return rb;
  } catch (e) { console.warn('robot kinematics not readable', e); return null; }
}

const numArr = v => Array.isArray(v) ? v.map(Number) : String(v).replace(/[\[\]]/g, '').split(/[\s,]+/).filter(Boolean).map(Number);

// An external-axis mechanism in the same file (a positioner): read its DH table, base frame and links
function findPositioner(root, robotNode) {
  let node = null;
  root.traverse(o => {
    if (node || o === robotNode || !o.userData || !o.userData.ABB_ro_int_kinematics) return;
    const x = String(o.userData.ABB_ro_int_kinematics);
    const n = +(/<NumActiveJoints>(\d+)/.exec(x) || [0, 0])[1];
    if (n >= 1 && n <= 3) node = o;
  });
  if (!node) return null;
  const xml = String(node.userData.ABB_ro_int_kinematics);
  const infos = [...xml.matchAll(/<JointInfo[^>]*>([\s\S]*?)<\/JointInfo>/g)];
  const n = infos.length;
  const dh = infos.map(m => numArr(m[1].match(/<DH [^>]*twist="([^"]+)" length="([^"]+)" rotation="([^"]+)" offset="([^"]+)"/).slice(1, 5).join(',')));
  const kb = xml.match(/<KinematicBaseFrame>\[([\s\S]*?)\]<\/KinematicBaseFrame>/);
  const kbf = new THREE.Matrix4();
  if (kb) kbf.fromArray(numArr(kb[1]));
  const links = [];
  for (let i = 1; i <= n; i++) {
    const l = node.children.find(c => new RegExp('^Link' + i + '(_\\d+)?$').test(c.name) && c.children.length > 0);
    if (!l) return null;
    links.push(l);
  }
  const lv = (xml.match(/<JointLimitsVector[^>]*>\[([\s\S]*?)\]/) || [0, ''])[1].trim().split(/\s+/).map(Number);
  const pos = { node, links, dh, kbf, n, lim: dh.map((_, i) => [-(lv[2 * i + 1] || 6.3), lv[2 * i] || 6.3]) };
  pos.pre = dh.map(([tw, ln]) => rx(tw).multiply(tr(ln, 0, 0)));
  pos.post = dh.map(([, , , off]) => tr(0, 0, off));
  // the model must agree with the glb's own pose, otherwise leave the positioner alone
  const q0 = numArr(node.userData.ABB_ro_int_jointvalues || '[]');
  const fr = posFrames(pos, Array.from({ length: n }, (_, i) => q0[i] || 0));
  for (let i = 0; i < n; i++) {
    const d = fr[i].elements.reduce((m, v, k) => Math.max(m, Math.abs(v - links[i].matrix.elements[k])), 0);
    if (d > 2e-3) { console.warn('positioner model does not match the glb pose, not animated', i, d); return null; }
  }
  return pos;
}
function posFrames(pos, q) {
  const T = pos.kbf.clone(), rz = new THREE.Matrix4(), out = [];
  for (let i = 0; i < pos.n; i++) {
    T.multiply(pos.pre[i]).multiply(setRz(rz, (q[i] || 0) + pos.dh[i][2])).multiply(pos.post[i]);
    out.push(T.clone());
  }
  return out;
}

// RobotStudio keeps the torch and the work piece beside the robot and the positioner. Fix them to the links they belong to,
// so the torch travels with the wrist and the work piece turns with the positioner's plate.
function mountParts(rb, root) {
  const parent = rb.node.parent;
  if (!parent) return;
  root.updateMatrixWorld(true);
  const sib = parent.children.filter(o => o !== rb.node && !(rb.pos && o === rb.pos.node));
  const isTool = o => /binzel|torch|weld ?gun/i.test(o.name) || /toolName/.test(JSON.stringify(o.userData && o.userData.ABB_ro_int_tools || ''));
  const arcNode = o => /^(weld_arc|show|hide|trace|logic)/i.test(o.name);
  for (const o of sib) if (arcNode(o)) o.visible = false;        // we draw our own arc and bead
  for (const o of sib.filter(isTool)) rb.links[5].attach(o);
  if (rb.pos && rb.pos.n >= 2) {
    const plat = rb.pos.links[rb.pos.n - 1].getWorldPosition(new THREE.Vector3());
    const box = new THREE.Box3(), c = new THREE.Vector3(), sz = new THREE.Vector3();
    for (const o of sib.filter(o => !isTool(o) && !arcNode(o))) {
      box.setFromObject(o);
      if (box.isEmpty()) continue;
      box.getCenter(c); box.getSize(sz);
      if (Math.hypot(c.x - plat.x, c.y - plat.y) < 0.5 && box.min.z > plat.z - 0.35 && box.max.z < plat.z + 0.8 && Math.max(sz.x, sz.y) < 1.6)
        rb.pos.links[rb.pos.n - 1].attach(o);
    }
  }
}

// frames[i] = pose after joint i (base frame of the robot node), 0-based; frames[-1] is the base
function frames(rb, q, out = null) {
  out = out || [];
  const T = rb.base.clone(), rz = new THREE.Matrix4();
  for (let i = 0; i < 6; i++) {
    T.multiply(rb.pre[i]).multiply(setRz(rz, q[i] + rb.dh[i][2])).multiply(rb.post[i]);
    out[i] = T.clone();
  }
  return out;
}
function preJoint(rb, fr, j) {   // frame just before joint j turns
  const prev = j === 0 ? rb.base : fr[j - 1];
  return prev.clone().multiply(rb.pre[j]);
}
const _fl = new THREE.Matrix4();
function flange(rb, q) {
  const T = _fl.copy(rb.base), rz = new THREE.Matrix4();
  for (let i = 0; i < 6; i++) T.multiply(rb.pre[i]).multiply(setRz(rz, q[i] + rb.dh[i][2])).multiply(rb.post[i]);
  return T.multiply(rb.mount).clone();
}

function poseError(M, Tt) {
  const a = M.elements, b = Tt.elements, e = new Array(6);
  e[0] = b[12] - a[12]; e[1] = b[13] - a[13]; e[2] = b[14] - a[14];
  const R = (m, r, c) => m[c * 4 + r];
  const Rr = (i, j) => R(b, i, 0) * R(a, j, 0) + R(b, i, 1) * R(a, j, 1) + R(b, i, 2) * R(a, j, 2);
  e[3] = 0.5 * (Rr(2, 1) - Rr(1, 2));
  e[4] = 0.5 * (Rr(0, 2) - Rr(2, 0));
  e[5] = 0.5 * (Rr(1, 0) - Rr(0, 1));
  return e;
}
function solve6(A, b) {            // Gaussian elimination
  const n = 6;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c];
    x[i] = s / A[i][i];
  }
  return x;
}
// damped least squares, started from the previous joint values so the arm keeps its configuration
export function solveIK(rb, target, qs) {
  const q = qs.slice();
  let ok = false;
  for (let it = 0; it < 120; it++) {
    const M = flange(rb, q), e = poseError(M, target);
    if (Math.hypot(e[0], e[1], e[2]) < 2e-5 && Math.hypot(e[3], e[4], e[5]) < 2e-4) { ok = true; break; }
    const J = [[], [], [], [], [], []];
    for (let k = 0; k < 6; k++) {
      const dq = q.slice(); dq[k] += 1e-6;
      const e2 = poseError(flange(rb, dq), target);
      for (let r = 0; r < 6; r++) J[r][k] = (e[r] - e2[r]) / 1e-6;
    }
    const A = [], b = [];
    for (let i = 0; i < 6; i++) {
      A.push([]); let s = 0;
      for (let j = 0; j < 6; j++) { let v = 0; for (let r = 0; r < 6; r++) v += J[r][i] * J[r][j]; A[i].push(v + (i === j ? 0.02 : 0)); }
      for (let r = 0; r < 6; r++) s += J[r][i] * e[r];
      b.push(s);
    }
    const dq = solve6(A, b);
    for (let k = 0; k < 6; k++) q[k] = Math.min(rb.hi[k], Math.max(rb.lo[k], q[k] + dq[k]));
  }
  if (!ok) { const e = poseError(flange(rb, q), target); ok = Math.hypot(e[0], e[1], e[2]) < 1e-3 && Math.hypot(e[3], e[4], e[5]) < 3e-3; }
  return { q, ok };
}

/* ---------------------------------------------------------------- RAPID parsing */

const nums = s => s.split(',').map(v => parseFloat(v));
const quatOf = a => new THREE.Quaternion(a[1], a[2], a[3], a[0]).normalize();   // RAPID is [w, x, y, z]
function frameOf(pos, q) {
  return new THREE.Matrix4().compose(new THREE.Vector3(pos[0] / 1000, pos[1] / 1000, pos[2] / 1000), quatOf(q), new THREE.Vector3(1, 1, 1));
}

function splitArgs(s) {
  const out = []; let d = 0, cur = '';
  for (const ch of s) {
    if ('([{'.includes(ch)) d++;
    if (')]}'.includes(ch)) d--;
    if (ch === ',' && d === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function parseRapid(text) {
  const clean = text.replace(/"[^"\n]*"/g, s => s.replace(/!/g, '\u0001')).replace(/!.*$/gm, '').replace(/\u0001/g, '!');
  const P = { targets: {}, joints: {}, tools: {}, wobjs: {}, procs: {} };
  for (const m of clean.matchAll(/\brobtarget\s+(\w+)\s*:=\s*\[\s*\[([^\]]*)\]\s*,\s*\[([^\]]*)\]/gi)) P.targets[m[1].toLowerCase()] = { pos: nums(m[2]), q: nums(m[3]) };
  for (const m of clean.matchAll(/\bjointtarget\s+(\w+)\s*:=\s*\[\s*\[([^\]]*)\]\s*,\s*\[([^\]]*)\]/gi)) P.joints[m[1].toLowerCase()] = { q: nums(m[2]), e: nums(m[3]) };
  P.speeds = {};
  for (const m of clean.matchAll(/\bspeeddata\s+(\w+)\s*:=\s*\[\s*([^\],]+)\s*,\s*([^\],]+)\s*,\s*([^\],]+)\s*,\s*([^\],]+)\s*\]/gi)) P.speeds[m[1].toLowerCase()] = { tcp: parseFloat(m[2]), reax: parseFloat(m[5]) };
  for (const m of clean.matchAll(/\btooldata\s+(\w+)\s*:=\s*\[\s*\w+\s*,\s*\[\s*\[([^\]]*)\]\s*,\s*\[([^\]]*)\]\s*\]/gi)) P.tools[m[1].toLowerCase()] = frameOf(nums(m[2]), nums(m[3]));
  for (const m of clean.matchAll(/\bwobjdata\s+(\w+)\s*:=\s*\[\s*\w+\s*,\s*\w+\s*,\s*"[^"]*"\s*,\s*\[\s*\[([^\]]*)\]\s*,\s*\[([^\]]*)\]\s*\]\s*,\s*\[\s*\[([^\]]*)\]\s*,\s*\[([^\]]*)\]\s*\]/gi))
    P.wobjs[m[1].toLowerCase()] = frameOf(nums(m[2]), nums(m[3])).multiply(frameOf(nums(m[4]), nums(m[5])));
  for (const m of clean.matchAll(/\bPROC\s+(\w+)\s*\([^)]*\)([\s\S]*?)\bENDPROC\b/gi)) P.procs[m[1].toLowerCase()] = buildTree(statements(m[2]));
  return P;
}

function statements(body) {
  const out = [];
  for (let s of body.split(';')) {
    s = s.trim();
    while (s) {
      let m = s.match(/^(IF\b[\s\S]*?\bTHEN|ELSEIF\b[\s\S]*?\bTHEN|FOR\b[\s\S]*?\bDO|WHILE\b[\s\S]*?\bDO)\s*/i);
      if (m) { out.push(m[1].replace(/\s+/g, ' ')); s = s.slice(m[0].length); continue; }
      m = s.match(/^(ELSE|ENDIF|ENDFOR|ENDWHILE)\b\s*/i);
      if (m) { out.push(m[1].toUpperCase()); s = s.slice(m[0].length); continue; }
      out.push(s.replace(/\s+/g, ' ')); break;
    }
  }
  return out;
}
function buildTree(st) {
  let i = 0;
  const word = s => s.toUpperCase().split(/[\s(]/)[0];
  function blk(ends) {
    const out = [];
    while (i < st.length) {
      const s = st[i], w = word(s);
      if (ends.includes(w)) return out;
      i++;
      if (w === 'IF') {            // the condition is unknown (it depends on signals), so follow the THEN branch
        const b = blk(['ELSEIF', 'ELSE', 'ENDIF']);
        while (i < st.length && ['ELSEIF', 'ELSE'].includes(word(st[i]))) { i++; blk(['ELSEIF', 'ELSE', 'ENDIF']); }
        i++; out.push({ t: 'seq', b });
      } else if (w === 'FOR') {
        const m = s.match(/FOR\s+\w+\s+FROM\s+(-?\d+)\s+TO\s+(-?\d+)/i);
        const b = blk(['ENDFOR']); i++;
        out.push({ t: 'for', n: m ? Math.max(0, Math.min(50, +m[2] - +m[1] + 1)) : 1, b });
      } else if (w === 'WHILE') { const b = blk(['ENDWHILE']); i++; out.push({ t: 'seq', b }); }
      else out.push({ t: 's', s });
    }
    return out;
  }
  return blk([]);
}

/* ---------------------------------------------------------------- motion planning */

const SPEEDS = { vmax: 2500 };
function speedOf(arg, whole, P) {
  if (arg && P && P.speeds && P.speeds[arg.toLowerCase()]) return P.speeds[arg.toLowerCase()].tcp / 1000;
  const v = whole.match(/\\V\s*:=\s*([\d.]+)/i);
  if (v) return parseFloat(v[1]) / 1000;
  const m = /^v(\d+)$/i.exec(arg || '');
  if (m) return +m[1] / 1000;
  if (arg && SPEEDS[arg.toLowerCase()]) return SPEEDS[arg.toLowerCase()] / 1000;
  const lit = /^\[\s*([\d.]+)/.exec(arg || '');
  return lit ? parseFloat(lit[1]) / 1000 : 0.5;
}
function trapezoid(D, vm) {      // returns [T, s(t) -> 0..1]
  if (D < 1e-9) return [0.04, () => 1];
  const ramp = vm * vm / ACC;
  if (D <= ramp) {
    const ta = Math.sqrt(D / ACC), T = 2 * ta;
    return [T, t => (t < ta ? 0.5 * ACC * t * t : D - 0.5 * ACC * (T - t) * (T - t)) / D];
  }
  const ta = vm / ACC, T = D / vm + ta;
  return [T, t => (t < ta ? 0.5 * ACC * t * t : t > T - ta ? D - 0.5 * ACC * (T - t) * (T - t) : 0.5 * ACC * ta * ta + vm * (t - ta)) / D];
}

export function planProgram(rb, P, entry = 'main') {
  const samples = [];            // {q:[6], tcp:[3], arc:bool}
  const warn = [];
  let q = rb.q0.slice();
  let first = true, arc = false, stop = false, count = 0, toolMain = null;
  const sig = {};
  const ext = (rb.pos ? Array.from({ length: rb.pos.n }, () => 0) : [0, 0]);
  const id = new THREE.Matrix4();
  let lastTool = id;
  const tcpPos = (qq, tool) => { const m = flange(rb, qq).multiply(tool); return [m.elements[12], m.elements[13], m.elements[14]]; };
  const push = (qq, tool) => samples.push({ q: qq.slice(), tcp: tcpPos(qq, tool), arc, ext: ext.slice() });
  const arcNow = () => {
    for (const [k, v] of Object.entries(sig)) if (v && /arc|weld|torch|spark/i.test(k) && !/hide|off/i.test(k)) return true;
    return false;
  };
  const hold = (sec, tool) => { for (let i = 0; i < Math.max(1, Math.round(sec / DT)); i++) push(q, tool); };

  function targetFrame(arg, wobj) {
    arg = arg.trim();
    let off = null, m = arg.match(/^Offs\s*\(\s*(\w+)\s*,\s*([^,]+),\s*([^,]+),\s*([^)]+)\)/i);
    if (m) { arg = m[1]; off = [m[2], m[3], m[4]].map(parseFloat); }
    const t = P.targets[arg.toLowerCase()];
    if (!t) return null;
    const p = t.pos.slice();
    if (off) for (let i = 0; i < 3; i++) p[i] += off[i];
    return wobj.clone().multiply(frameOf(p, t.q));
  }

  function exec(s) {
    if (samples.length > MAX_TIME / DT) { stop = true; warn.push('program longer than ' + MAX_TIME + ' s - cut off'); return; }
    let m = s.match(/^(MoveL|MoveJ|MoveC|MoveAbsJ)\w*\s+([\s\S]*)$/i);
    if (m) {
      const kind = m[1].toLowerCase(), rest = m[2];
      const a = splitArgs(rest.replace(/\\(Conc|ID|Time|NoEOffs)\b(\s*:=\s*[\w.]+)?\s*,?/gi, ''));
      const last = a[a.length - 1] || '';
      const wm = rest.match(/\\WObj\s*:=\s*(\w+)/i);
      const wobj = wm && P.wobjs[wm[1].toLowerCase()] || id;
      const tool = P.tools[last.split('\\')[0].trim().toLowerCase()] || (kind === 'moveabsj' ? lastTool : id);
      lastTool = tool; toolMain = toolMain || tool;
      if (kind === 'moveabsj') {
        const jt = P.joints[(a[0] || '').toLowerCase()];
        if (!jt) { warn.push('unknown joint target ' + a[0]); return; }
        const qe = jt.q.slice(0, 6).map(d => d * Math.PI / 180);
        moveJoint(qe, speedOf(a[1], rest, P), tool);
        return;
      }
      const ti = kind === 'movec' ? 2 : 1;
      const vm = speedOf(a[ti], rest, P);
      const end = targetFrame(kind === 'movec' ? a[1] : a[0], wobj);
      if (!end) { warn.push('unknown target ' + (kind === 'movec' ? a[1] : a[0])); return; }
      const mid = kind === 'movec' ? targetFrame(a[0], wobj) : null;
      const want = end.clone().multiply(tool.clone().invert());   // flange pose
      if (first) {
        const r = solveIK(rb, want, q);
        if (!r.ok) warn.push('first target out of reach');
        q = r.q; first = false; push(q, tool); return;
      }
      if (kind === 'movej') {
        const r = solveIK(rb, want, q);
        if (!r.ok) { warn.push('target out of reach'); return; }
        moveJoint(r.q, vm, tool);
      } else moveCart(end, mid, vm, tool);
      return;
    }
    m = s.match(/^MoveExtJ\w*\s+([\s\S]*)$/i);
    if (m) {
      const a = splitArgs(m[1].replace(/\\(Conc|ID|Time)\b(\s*:=\s*[\w.]+)?\s*,?/gi, ''));
      const jt = P.joints[(a[0] || '').toLowerCase()];
      if (!jt) { warn.push('unknown joint target ' + a[0]); return; }
      const target = ext.map((v, i) => { const e = jt.e[i]; return Math.abs(e) > 8e8 || Number.isNaN(e) ? v : e * Math.PI / 180; });
      const sp = P.speeds[(a[1] || '').toLowerCase()];
      const rate = Math.max(2, sp && sp.reax > 0 ? sp.reax : 30) * Math.PI / 180;    // rad/s
      let d = 0;
      for (let i = 0; i < ext.length; i++) d = Math.max(d, Math.abs(target[i] - ext[i]));
      const T = Math.max(0.1, d / rate * 1.4), n = Math.max(1, Math.ceil(T / DT)), e0 = ext.slice();
      for (let k = 1; k <= n; k++) {
        const f = k / n, sm = f * f * (3 - 2 * f);
        for (let i = 0; i < ext.length; i++) ext[i] = e0[i] + (target[i] - e0[i]) * sm;
        push(q, lastTool);
      }
      return;
    }
    m = s.match(/^WaitTime\s+(?:\\InPos\s*,\s*)?([\d.]+)/i);
    if (m) { hold(parseFloat(m[1]), lastTool); return; }
    m = s.match(/^(SetDO|Set|Reset|PulseDO)\b\s*([\s\S]*)$/i);
    if (m) {
      const a = splitArgs(m[2].replace(/\\\w+(\s*:=\s*[\w.]+)?\s*,?/g, ''));
      const k = m[1].toLowerCase(), name = a[0];
      if (!name) return;
      const val = k === 'set' ? 1 : k === 'reset' ? 0 : k === 'pulsedo' ? 1 : /^(1|TRUE|high)$/i.test(a[1] || '') ? 1 : 0;
      sig[name] = val; arc = arcNow();
      return;
    }
    if (/^(Stop|Exit|EXIT)\b/i.test(s)) { stop = true; return; }
    if (/^RETURN\b/i.test(s)) return;
    m = s.match(/^(\w+)\s*(\(.*\))?$/);
    if (m && P.procs[m[1].toLowerCase()]) { run(P.procs[m[1].toLowerCase()], 0); }
  }
  let depth = 0;
  function run(tree) {
    if (++depth > 24) { depth--; return; }
    const go = list => {
      for (const n of list) {
        if (stop || ++count > 20000) return;
        if (n.t === 's') exec(n.s);
        else if (n.t === 'seq') go(n.b);
        else for (let k = 0; k < n.n; k++) go(n.b);
      }
    };
    go(tree); depth--;
  }
  function moveJoint(qe, vm, tool) {
    let d = 0;
    for (let i = 0; i < 6; i++) d = Math.max(d, Math.abs(qe[i] - q[i]));
    const rate = Math.min(3.2, Math.max(0.15, vm * 2.5));          // rad/s of the fastest joint
    const [T, s] = trapezoid(d, rate), T2 = Math.max(T, 0.05);
    const q1 = q.slice();
    const n = Math.max(1, Math.ceil(T2 / DT));
    for (let k = 1; k <= n; k++) {
      const f = s(Math.min(T2, k * T2 / n));
      push(q1.map((v, i) => v + (qe[i] - v) * f), tool);
    }
    q = qe.slice();
  }
  function moveCart(end, mid, vm, tool) {
    const start = flange(rb, q).multiply(tool);
    const p0 = new THREE.Vector3().setFromMatrixPosition(start), p1 = new THREE.Vector3().setFromMatrixPosition(end);
    const q0 = new THREE.Quaternion().setFromRotationMatrix(start), q1 = new THREE.Quaternion().setFromRotationMatrix(end);
    let pathAt, D;
    if (mid) {                    // circular arc through p0, pm, p1
      const pm = new THREE.Vector3().setFromMatrixPosition(mid);
      const a = pm.clone().sub(p0), b = p1.clone().sub(p0), nrm = a.clone().cross(b);
      const n2 = nrm.lengthSq();
      if (n2 < 1e-12) { D = p0.distanceTo(p1); pathAt = f => p0.clone().lerp(p1, f); }
      else {
        const c = p0.clone().add(nrm.clone().cross(a).multiplyScalar(b.lengthSq()).add(b.clone().cross(nrm).multiplyScalar(a.lengthSq())).divideScalar(2 * n2));
        const r = c.distanceTo(p0), ax = nrm.clone().normalize();
        const ang = v => { const u = v.clone().sub(c), u0 = p0.clone().sub(c); return Math.atan2(ax.dot(u0.clone().cross(u)), u0.dot(u)); };
        let tot = ang(p1); const am = ang(pm);
        if (tot * am < 0 || Math.abs(am) > Math.abs(tot)) tot += tot > 0 ? -2 * Math.PI : 2 * Math.PI;
        D = Math.abs(tot) * r;
        pathAt = f => p0.clone().sub(c).applyAxisAngle(ax, tot * f).add(c);
      }
    } else { D = p0.distanceTo(p1); pathAt = f => p0.clone().lerp(p1, f); }
    const angle = q0.angleTo(q1);
    const [T0, s] = trapezoid(D, vm);
    const T = Math.max(T0, angle / 6, 0.05);
    const n = Math.max(1, Math.ceil(T / DT));
    const toolInv = tool.clone().invert();
    for (let k = 1; k <= n; k++) {
      const t = k * T / n, f = s(Math.min(T0, t * T0 / T));
      const pose = new THREE.Matrix4().compose(pathAt(f), q0.clone().slerp(q1, k / n), new THREE.Vector3(1, 1, 1));
      const r = solveIK(rb, pose.multiply(toolInv), q);
      if (!r.ok && k === n) warn.push('a point on the path is out of reach');
      q = r.q; push(q, tool);
    }
  }
  const main = P.procs[entry.toLowerCase()];
  if (!main) return { samples: [], warn: ['no PROC ' + entry + ' found'], duration: 0 };
  run(main);
  if (!samples.length) return { samples, warn: warn.length ? warn : ['no moves found'], duration: 0 };
  // return to the first pose so the loop restarts smoothly
  return { samples, warn, duration: samples.length * DT, tool: toolMain || id };
}

/* ---------------------------------------------------------------- player */

let glowTex = null;
function glow() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(160,200,255,0.9)'); gr.addColorStop(1, 'rgba(80,120,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c); glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

export class RobotPlayer {
  constructor(rb, plan) {
    this.rb = rb; this.plan = plan; this.t = 0; this.pause = 0;
    const S = plan.samples;
    // weld bead: the line the torch tip leaves while the arc is on
    const segs = [], upTo = new Uint32Array(S.length);
    let cnt = 0;
    for (let i = 0; i < S.length; i++) {
      if (i > 0 && S[i].arc && S[i - 1].arc) { segs.push(...S[i - 1].tcp, ...S[i].tcp); cnt++; }
      upTo[i] = cnt;
    }
    this.upTo = upTo;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(segs.length ? segs : [0, 0, 0, 0, 0, 0]), 3));
    g.setDrawRange(0, 0);
    this.bead = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xff7a1a }));
    this.bead.frustumCulled = false;
    this.spark = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.spark.scale.set(0.12, 0.12, 1);
    this.spark.visible = false;
    rb.node.add(this.bead, this.spark);
    this.apply(0);
  }
  get duration() { return this.plan.duration; }
  phase() {   // what the cell is doing right now, in words
    const S = this.plan.samples, i = Math.min(S.length - 1, Math.floor(this.t / DT)), k = Math.min(S.length - 1, i + 4);
    if (this.pause > 0) return 'Cycle complete';
    if (S[i].arc) return 'Welding - arc on';
    const de = S[i].ext && S[k].ext ? S[i].ext.reduce((m, v, n) => Math.max(m, Math.abs(S[k].ext[n] - v)), 0) : 0;
    if (de > 1e-4) return S[i].ext[0] > 0.05 ? 'Positioner tilting and turning' : 'Positioner moving';
    const dq = S[i].q.reduce((m, v, n) => Math.max(m, Math.abs(S[k].q[n] - v)), 0);
    return dq > 1e-4 ? 'Robot moving' : 'Waiting';
  }
  reset() { this.t = 0; this.pause = 0; this.apply(0); }
  step(dt) {
    if (this.pause > 0) { this.pause -= dt; if (this.pause <= 0) this.reset(); return; }
    this.t += dt;
    if (this.t >= this.plan.duration) { this.t = this.plan.duration; this.pause = 1.5; }
    this.apply(this.t);
  }
  apply(t) {
    const S = this.plan.samples, rb = this.rb;
    const f = Math.min(S.length - 1, Math.max(0, t / DT)), i = Math.floor(f), j = Math.min(S.length - 1, i + 1), u = f - i;
    const q = S[i].q.map((v, k) => v + (S[j].q[k] - v) * u);
    const fr = frames(rb, q);
    const p = new THREE.Vector3(), r = new THREE.Quaternion(), sc = new THREE.Vector3();
    for (let k = 0; k < 6; k++) {
      const L = rb.links[k];
      fr[k].decompose(p, r, sc);
      L.position.copy(p); L.quaternion.copy(r); L.scale.copy(sc);
    }
    const rz = new THREE.Matrix4();
    for (const c of rb.cables) {
      const P = preJoint(rb, fr, c.j).multiply(setRz(rz, c.w * (q[c.j] - rb.q0[c.j]))).multiply(c.X);
      P.decompose(c.node.position, c.node.quaternion, c.node.scale);
    }
    if (rb.pos && S[i].ext) {
      const e = S[i].ext.map((v, k) => v + ((S[j].ext[k] ?? v) - v) * u);
      const pf = posFrames(rb.pos, e);
      for (let k = 0; k < rb.pos.n; k++) { pf[k].decompose(p, r, sc); const L = rb.pos.links[k]; L.position.copy(p); L.quaternion.copy(r); L.scale.copy(sc); }
    }
    const tcp = S[i].tcp;
    this.spark.visible = S[i].arc;
    this.spark.position.set(tcp[0], tcp[1], tcp[2]);
    this.bead.geometry.setDrawRange(0, this.upTo[i] * 2);
  }
}
