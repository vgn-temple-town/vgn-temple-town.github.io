// Rotating 3D model for each game on the sports dashboard. Loaded only there, because three.js is large.
import * as T from '../vendor/three.module.min.js';

const mat = (color, roughness = 0.55) => new T.MeshStandardMaterial({ color, roughness, side: T.DoubleSide });
const mesh = (geo, color, x = 0, y = 0, z = 0) => { const m = new T.Mesh(geo, mat(color)); m.position.set(x, y, z); return m; };
const group = (...parts) => { const g = new T.Group(); g.add(...parts); return g; };
const box = (...a) => new T.BoxGeometry(...a), tube = (top, bottom, h, open) => new T.CylinderGeometry(top, bottom, h, 40, 1, open), ring = (r, t) => new T.TorusGeometry(r, t, 18, 64);

const MODELS = {
  Cricket() {
    const s = new T.Shape(); // blade: square shoulders, rounded toe
    s.moveTo(-0.13, 0.62); s.lineTo(-0.34, 0.45); s.lineTo(-0.36, -1); s.quadraticCurveTo(0, -1.28, 0.36, -1); s.lineTo(0.34, 0.45); s.lineTo(0.13, 0.62);
    const blade = new T.ExtrudeGeometry(s, { depth: 0.14, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.05, bevelSegments: 3 }).translate(0, 0, -0.07);
    const bat = group(mesh(blade, 0xe3b778), mesh(box(0.14, 1.3, 0.12), 0xd3a263, 0, -0.35, -0.13), mesh(tube(0.095, 0.095, 0.85), 0x1d4ed8, 0, 1.02), mesh(tube(0.115, 0.115, 0.07), 0x1e3a8a, 0, 1.46));
    bat.rotation.z = -0.32; bat.position.set(-0.15, -0.05, 0);
    const ball = group(mesh(new T.SphereGeometry(0.33, 40, 28), 0xb91c1c), mesh(ring(0.33, 0.014), 0xfff7ed));
    ball.children[1].rotation.y = 0.5; ball.position.set(0.72, -0.85, 0.3);
    return group(bat, ball);
  },
  Badminton() {
    const g = group(mesh(new T.SphereGeometry(0.34, 36, 24), 0xf5efe2, 0, -0.92), mesh(tube(0.345, 0.345, 0.12), 0x16a34a, 0, -0.78), mesh(tube(0.9, 0.3, 1.5, true), 0xf1f5f9, 0, 0.02));
    for (let i = 0; i < 16; i++) { // feathers: a quill plus a rounded tip, leaning outwards
      const f = group(mesh(box(0.035, 1.9, 0.035), 0xcbd5e1), mesh(new T.CircleGeometry(0.21, 20).scale(0.85, 1.6, 1), 0xffffff, 0, 0.72, 0.01));
      f.rotation.x = 0.38; f.position.set(0, 0.16, 0.66);
      const arm = group(f); arm.rotation.y = (i / 16) * Math.PI * 2; g.add(arm);
    }
    const tie = mesh(ring(0.56, 0.02), 0x94a3b8, 0, -0.1); tie.rotation.x = Math.PI / 2; g.add(tie);
    g.rotation.z = 0.35; g.scale.setScalar(0.92);
    return group(g);
  },
  Chess() {
    const pts = [[0, -1.3], [0.72, -1.3], [0.74, -1.12], [0.6, -1.02], [0.62, -0.9], [0.44, -0.78], [0.3, -0.45], [0.24, 0.1], [0.27, 0.35], [0.46, 0.42], [0.46, 0.5], [0.3, 0.55], [0.34, 0.66], [0.45, 1.0], [0.3, 1.1], [0, 1.16]];
    return group(mesh(new T.LatheGeometry(pts.map(([x, y]) => new T.Vector2(x, y)), 48), 0xf0d9a8), mesh(box(0.11, 0.42, 0.11), 0xf0d9a8, 0, 1.34), mesh(box(0.32, 0.11, 0.11), 0xf0d9a8, 0, 1.38));
  },
  Carrom() {
    const g = group(mesh(box(2.3, 0.14, 2.3), 0xecc88b));
    for (const s of [-1, 1]) g.add(mesh(box(2.6, 0.28, 0.16), 0x6b3410, 0, 0.04, s * 1.22), mesh(box(0.16, 0.28, 2.6), 0x6b3410, s * 1.22, 0.04, 0));
    for (const x of [-1, 1]) for (const z of [-1, 1]) g.add(mesh(tube(0.15, 0.15, 0.02), 0x111111, x * 0.98, 0.075, z * 0.98));
    for (const r of [0.5, 0.06]) { const c = mesh(ring(r, 0.012), 0xb91c1c, 0, 0.075); c.rotation.x = Math.PI / 2; g.add(c); }
    for (const a of [0, 1, 2, 3]) { const l = mesh(box(1.3, 0.012, 0.025), 0x7f1d1d, 0, 0.075, 0.82); const arm = group(l); arm.rotation.y = (a * Math.PI) / 2; g.add(arm); }
    const coin = (c, x, z) => mesh(tube(0.115, 0.115, 0.07), c, x, 0.11, z);
    g.add(coin(0xdc2626, 0, 0));
    for (let i = 0; i < 6; i++) g.add(coin(i % 2 ? 0x1f2937 : 0xfff3d6, Math.cos((i * Math.PI) / 3) * 0.25, Math.sin((i * Math.PI) / 3) * 0.25));
    g.add(mesh(tube(0.17, 0.17, 0.08), 0x2563eb, 0.25, 0.115, 0.82));
    g.rotation.x = 0.55;
    const spin = group(g); spin.userData.axis = g; // turn the board on its own face, keeping the tilt towards the viewer
    return spin;
  },
  Tennikoit() {
    const g = group(mesh(ring(0.92, 0.27), 0xea580c));
    for (let i = 0; i < 4; i++) { const b = mesh(ring(0.275, 0.022), 0xfff7ed, 0.92); b.rotation.x = Math.PI / 2; const arm = group(b); arm.rotation.z = (i * Math.PI) / 2 + 0.4; g.add(arm); }
    g.rotation.x = -0.35;
    return group(g);
  },
};

// Draws every canvas[data-model] in el. One WebGL context is shared, since phones allow only a few.
export function show3d(el) {
  const views = [...el.querySelectorAll('canvas[data-model]')];
  if (!views.length || !views[0].isConnected) return;
  const W = 360, H = 300, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const gl = new T.WebGLRenderer({ alpha: true, antialias: true });
  gl.setSize(W, H, false);
  const cam = new T.PerspectiveCamera(32, W / H, 0.1, 50);
  cam.position.set(0, 0.5, 6.4); cam.lookAt(0, 0, 0);
  const key = new T.DirectionalLight(0xffffff, 2.6), rim = new T.DirectionalLight(0xa5b4fc, 1.4);
  key.position.set(3, 5, 5); rim.position.set(-4, 1, -3);
  const world = new T.Scene(); world.add(new T.HemisphereLight(0xffffff, 0x8b8fb0, 1.7), key, rim);

  const items = views.map((c) => {
    c.width = W; c.height = H;
    const model = MODELS[c.dataset.model](), v = { c, ctx: c.getContext('2d'), model, turn: -0.5, speed: still ? 0 : 0.55, moved: 0, dirty: true };
    model.visible = false; world.add(model);
    let x = null;
    c.onpointerdown = (e) => { x = e.clientX; v.moved = 0; c.setPointerCapture(e.pointerId); };
    c.onpointermove = (e) => { if (x === null) return; const d = e.clientX - x; x = e.clientX; v.turn += d * 0.012; v.moved += Math.abs(d); v.dirty = true; };
    c.onpointerup = c.onpointercancel = () => { x = null; };
    c.onclick = (e) => { if (v.moved > 8) e.stopPropagation(); }; // a drag turns the model, only a tap filters
    return v;
  });

  let last = performance.now();
  const frame = (now) => {
    if (!views[0].isConnected) { gl.dispose(); gl.forceContextLoss(); return; } // left the page
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    for (const v of items) {
      const r = v.c.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight || (!v.speed && !v.dirty)) continue;
      v.turn += v.speed * dt; v.dirty = false;
      (v.model.userData.axis || v.model).rotation.y = v.turn;
      v.model.visible = true; gl.render(world, cam); v.model.visible = false;
      v.ctx.clearRect(0, 0, W, H); v.ctx.drawImage(gl.domElement, 0, 0, W, H);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
