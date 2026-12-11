// Quadra Q-001 — the procedural machine, shared by the studio page and the two
// scene pages (q001-3d.html, q001-scene-glitter.html, q001-scene-diorama.html).
//
// A CLASSIC script on purpose, not an ES module: the guidebook is opened
// straight from disk (`open guidebook/q001-3d.html`), and Chrome refuses
// `import` of one file:// module from another (origin "null"). A classic
// <script src> loads fine from disk and runs before any module script, so each
// page's module calls `Q001.build(THREE)` with its own copy of three.
//
// 100% procedural: no meshes, textures or images are loaded. Proportions were
// checked by eye against a compact-Mac voxel model rendered locally from five
// angles (front / side / top / rear / 3-4); that model is NOT shipped or
// sampled — it has no licence we can point to, and Q-001 is Quadra's own
// machine, so it carries the Quadra badge and no one else's.
//
// Units: 1.0 ≈ 26 cm. Machine footprint W 0.94 × D 0.98, height 1.26.
// +z is the front. The rig sits on y = 0.

(function () {
  'use strict';

  function build(THREE, opts = {}) {
    const o = Object.assign({ desk: true, cables: true, shadows: true }, opts);

    // -----------------------------------------------------------------------
    // Helpers
    // -----------------------------------------------------------------------
    function rr(shape, x, y, w, h, r) {
      shape.moveTo(x + r, y);
      shape.lineTo(x + w - r, y);
      shape.quadraticCurveTo(x + w, y, x + w, y + r);
      shape.lineTo(x + w, y + h - r);
      shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      shape.lineTo(x + r, y + h);
      shape.quadraticCurveTo(x, y + h, x, y + h - r);
      shape.lineTo(x, y + r);
      shape.quadraticCurveTo(x, y, x + r, y);
      return shape;
    }

    // Soft rounded box (rounded in XY, bevelled along Z), centred on origin.
    function roundedBox(w, h, depth, radius = 0.045, bevel = 0.018) {
      const r = Math.min(radius, w / 2 - 0.002, h / 2 - 0.002);
      const shape = rr(new THREE.Shape(), -w / 2, -h / 2, w, h, r);
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: Math.max(0.005, depth - bevel * 2),
        bevelEnabled: bevel > 0,
        bevelSegments: 3,
        steps: 1,
        bevelSize: bevel,
        bevelThickness: bevel,
      });
      geo.center();
      return geo;
    }

    // Four trapezoids joining an outer rectangle to an inner one — the sloped
    // "picture frame" recess around the CRT.
    function frustumRing(ow, oh, oz, iw, ih, iz, cy) {
      const O = [[-ow, -oh], [ow, -oh], [ow, oh], [-ow, oh]].map(([x, y]) => [x / 2, cy + y / 2, oz]);
      const I = [[-iw, -ih], [iw, -ih], [iw, ih], [-iw, ih]].map(([x, y]) => [x / 2, cy + y / 2, iz]);
      const pos = [];
      for (let k = 0; k < 4; k++) {
        const n = (k + 1) % 4;
        pos.push(...O[k], ...O[n], ...I[n], ...O[k], ...I[n], ...I[k]);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      return g;
    }

    function shadowed(mesh, cast = true, receive = true) {
      if (o.shadows) {
        mesh.castShadow = cast;
        mesh.receiveShadow = receive;
      }
      return mesh;
    }

    // -----------------------------------------------------------------------
    // Screen: a 512×384 canvas behind dark CRT glass
    // -----------------------------------------------------------------------
    const screenCanvas = document.createElement('canvas');
    screenCanvas.width = 512;
    screenCanvas.height = 384;
    const sctx = screenCanvas.getContext('2d');
    const screenTex = new THREE.CanvasTexture(screenCanvas);
    screenTex.colorSpace = THREE.SRGBColorSpace;
    screenTex.minFilter = THREE.LinearFilter;
    screenTex.magFilter = THREE.LinearFilter;
    screenTex.anisotropy = 4;

    // Callers draw into a 512×384 "logical display"; `paint` shrinks it inside
    // a band of unlit black glass, which is what makes a CRT read as a CRT and
    // not as a sticker on the bezel.
    const GLASS_X = 30, GLASS_Y = 24;
    function paint(fn) {
      const w = screenCanvas.width, h = screenCanvas.height;
      sctx.setTransform(1, 0, 0, 1, 0, 0);
      sctx.fillStyle = '#0b0d14';
      sctx.fillRect(0, 0, w, h);
      sctx.save();
      sctx.translate(GLASS_X, GLASS_Y);
      sctx.scale((w - GLASS_X * 2) / w, (h - GLASS_Y * 2) / h);
      sctx.beginPath();
      sctx.rect(0, 0, w, h);
      sctx.clip();
      fn(sctx, w, h);
      sctx.restore();
      // glass curvature: darken the corners a little
      const v = sctx.createRadialGradient(w / 2, h / 2, h * 0.35, w / 2, h / 2, w * 0.62);
      v.addColorStop(0, 'rgba(0,0,0,0)');
      v.addColorStop(1, 'rgba(0,0,0,0.38)');
      sctx.fillStyle = v;
      sctx.fillRect(0, 0, w, h);
      screenTex.needsUpdate = true;
    }

    // -----------------------------------------------------------------------
    // Materials
    // -----------------------------------------------------------------------
    const M = {
      beige: new THREE.MeshStandardMaterial({ color: '#f3efe4', roughness: 0.58, metalness: 0.04 }),
      beigeDark: new THREE.MeshStandardMaterial({ color: '#dfd9ca', roughness: 0.65, metalness: 0.05 }),
      recess: new THREE.MeshStandardMaterial({ color: '#cdc6b5', roughness: 0.75, metalness: 0.03 }),
      surround: new THREE.MeshStandardMaterial({ color: '#e6e1d4', roughness: 0.7, metalness: 0.03, side: THREE.DoubleSide }),
      ink: new THREE.MeshStandardMaterial({ color: '#24221e', roughness: 0.5, metalness: 0.1 }),
      cobalt: new THREE.MeshStandardMaterial({ color: '#0a3dff', roughness: 0.32, metalness: 0.12 }),
      butter: new THREE.MeshStandardMaterial({ color: '#fdf3c6', roughness: 0.48, metalness: 0.05 }),
      pcb: new THREE.MeshStandardMaterial({ color: '#142763', roughness: 0.4, metalness: 0.35 }),
      copper: new THREE.MeshStandardMaterial({ color: '#d89b48', roughness: 0.3, metalness: 0.8 }),
      bell: new THREE.MeshStandardMaterial({ color: '#3b3a45', roughness: 0.25, metalness: 0.3, side: THREE.DoubleSide }),
      cable: new THREE.MeshStandardMaterial({ color: '#d9d3c4', roughness: 0.55 }),
      key: new THREE.MeshStandardMaterial({ color: '#a9abb0', roughness: 0.6, metalness: 0.02 }),
      keyDark: new THREE.MeshStandardMaterial({ color: '#7f838b', roughness: 0.6, metalness: 0.02 }),
      label: new THREE.MeshStandardMaterial({ color: '#b9c0c6', roughness: 0.7 }),
      rubber: new THREE.MeshStandardMaterial({ color: '#2b2926', roughness: 0.9 }),
      glass: new THREE.MeshStandardMaterial({
        map: screenTex,
        emissive: new THREE.Color('#ffffff'),
        emissiveMap: screenTex,
        emissiveIntensity: 0.55,
        roughness: 0.12,
        metalness: 0.0,
      }),
    };

    const rig = new THREE.Group();
    rig.name = 'q001';
    const parts = [];
    function registerPart(obj, explode) {
      parts.push({ obj, base: obj.position.clone(), explode });
      rig.add(obj);
    }

    // Shared frame for everything bolted to the front: bottom of the bezel at
    // y = 0.05 (just clear of the inset foot), leaning back 0.06 rad.
    const BODY_Y = 0.05;
    const FRONT_Z = 0.34;
    const LEAN = -0.06;

    // --- A. Inset foot --------------------------------------------------------
    // Narrower and shallower than the body, in a darker tone, so it reads as a
    // shadow gap under the case rather than a plinth the case stands on.
    const baseGroup = new THREE.Group();
    const foot = shadowed(new THREE.Mesh(roundedBox(0.84, BODY_Y, 0.86, 0.03, 0.01), M.recess));
    foot.position.set(0, BODY_Y / 2, -0.06);
    baseGroup.add(foot);
    registerPart(baseGroup, new THREE.Vector3(0, 0, 0));

    // --- B. Rear shell ----------------------------------------------------------
    const rearGroup = new THREE.Group();
    const side = new THREE.Shape();
    // shape.x = depth (z), shape.y = height. Front edge leans back 3.5°.
    side.moveTo(-0.54, BODY_Y);
    side.lineTo(0.28, BODY_Y);
    side.lineTo(0.22, 1.25);
    side.lineTo(-0.36, 1.18); // roof falls 0.07 toward the rear
    side.lineTo(-0.54, 1.00); // rear chamfer
    side.closePath();
    const rearGeo = new THREE.ExtrudeGeometry(side, {
      depth: 0.9, bevelEnabled: true, bevelSegments: 3, bevelSize: 0.025, bevelThickness: 0.025,
    });
    rearGeo.translate(0, 0, -0.45);
    rearGeo.rotateY(-Math.PI / 2); // x = width, z = depth
    const rearMesh = shadowed(new THREE.Mesh(rearGeo, M.beige));
    rearGroup.add(rearMesh);

    const roofY = (z) => 1.18 + 0.07 * ((z + 0.36) / 0.58) + 0.025; // outer surface
    const ROOF_TILT = -Math.PI / 2 - Math.atan2(0.07, 0.58);

    // Top grilles: two ribbed strips running front-to-back near each edge.
    const slitGeo = new THREE.BoxGeometry(0.17, 0.006, 0.014);
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 15; i++) {
        const z = -0.32 + i * 0.03;
        const slit = new THREE.Mesh(slitGeo, M.ink);
        slit.position.set(sx * 0.315, roofY(z) - 0.001, z);
        slit.rotation.x = -Math.atan2(0.07, 0.58);
        rearGroup.add(slit);
      }
    }
    // Recessed carry handle between the grilles, near the rear.
    const handle = new THREE.Mesh(roundedBox(0.34, 0.06, 0.012, 0.012, 0.003), M.ink);
    handle.rotation.x = ROOF_TILT;
    handle.position.set(0, roofY(-0.29) - 0.003, -0.29);
    rearGroup.add(handle);

    // Side vents: one low row of short horizontal slots toward the rear.
    const ventGeo = new THREE.BoxGeometry(0.02, 0.014, 0.055);
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const v = new THREE.Mesh(ventGeo, M.ink);
        v.position.set(sx * 0.472, 0.15, -0.47 + i * 0.075);
        rearGroup.add(v);
      }
    }

    // Rear panel. Viewed from behind, +x is on the viewer's LEFT.
    const BACK = -0.565; // outer surface of the rear wall
    const onBack = (mesh, x, y, dz = 0) => { mesh.position.set(x, y, BACK - dz); rearGroup.add(mesh); return mesh; };
    // Port strip: a raised frame around four connectors, low down.
    onBack(new THREE.Mesh(roundedBox(0.8, 0.13, 0.012, 0.015, 0.003), M.beigeDark), 0, 0.15, 0.004);
    [[0.27, 0.1], [0.09, 0.14], [-0.1, 0.12], [-0.26, 0.12]].forEach(([x, w]) => {
      onBack(new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, 0.06, 0.008), M.label), x, 0.15, 0.011);
      onBack(new THREE.Mesh(roundedBox(w, 0.04, 0.008, 0.008, 0.002), M.ink), x, 0.15, 0.015);
    });
    // Two thumbscrew holes above the strip.
    const screwGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.008, 16);
    screwGeo.rotateX(Math.PI / 2);
    for (const x of [-0.33, 0.33]) onBack(new THREE.Mesh(screwGeo, M.ink), x, 0.29, 0.002);
    // Power: switch over socket, in a raised block on the viewer's right.
    onBack(new THREE.Mesh(roundedBox(0.11, 0.3, 0.012, 0.012, 0.003), M.beigeDark), -0.34, 0.6, 0.004);
    onBack(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.01), M.cobalt), -0.34, 0.69, 0.012);
    onBack(new THREE.Mesh(roundedBox(0.08, 0.09, 0.01, 0.01, 0.002), M.ink), -0.34, 0.54, 0.012);
    // Blank label plate. Deliberately no text: no invented serials or approvals.
    onBack(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 0.006), M.label), 0.02, 0.6, 0.002);
    // A tall slot on the viewer's left.
    onBack(new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.2, 0.01), M.ink), 0.36, 0.55, 0.001);
    // Vent slits on the rear chamfer, under the handle, in two groups.
    const chamferSlit = new THREE.BoxGeometry(0.012, 0.08, 0.01);
    for (const gx of [-1, 1]) {
      for (let i = 0; i < 8; i++) {
        const v = new THREE.Mesh(chamferSlit, M.ink);
        v.rotation.x = Math.PI / 4;
        v.position.set(gx * (0.05 + i * 0.022), 1.1, -0.468);
        rearGroup.add(v);
      }
    }
    registerPart(rearGroup, new THREE.Vector3(0, 0.34, -0.66));

    // --- C. Logic board -------------------------------------------------------
    const pcbGroup = new THREE.Group();
    const board = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.035, 0.72), M.pcb), true, false);
    board.position.set(0, 0.14, -0.06);
    pcbGroup.add(board);
    const cpu = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 0.22), M.ink);
    cpu.position.set(-0.08, 0.175, -0.05);
    pcbGroup.add(cpu);
    const cpuBadge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.044, 0.12), M.cobalt);
    cpuBadge.position.set(-0.08, 0.178, -0.05);
    pcbGroup.add(cpuBadge);
    for (let i = 0; i < 6; i++) {
      const ram = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.12), M.ink);
      ram.position.set(0.12 + (i % 3) * 0.085, 0.17, -0.18 + Math.floor(i / 3) * 0.18);
      pcbGroup.add(ram);
    }
    for (let i = 0; i < 4; i++) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.08, 12), M.copper);
      cap.position.set(-0.28, 0.19, -0.24 + i * 0.12);
      pcbGroup.add(cap);
    }
    registerPart(pcbGroup, new THREE.Vector3(-0.8, 0.3, 0.05));

    // --- D. CRT: screen, bell, neck, yoke (shares the bezel's frame) -----------
    const SCREEN_CY = 0.83;
    const SCREEN_W = 0.64, SCREEN_H = 0.48; // 4:3, like the canvas
    const crtGroup = new THREE.Group();
    crtGroup.position.set(0, BODY_Y, FRONT_Z);
    crtGroup.rotation.x = LEAN;
    // Bulge is zero on every edge: the rim sits at z = 0.026, behind the
    // surround's inner lip (z = 0.034); the centre bows out to z = 0.048.
    const screenGeo = new THREE.PlaneGeometry(SCREEN_W, SCREEN_H, 24, 18);
    const sp = screenGeo.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const u = sp.getX(i) / (SCREEN_W / 2);
      const v = sp.getY(i) / (SCREEN_H / 2);
      sp.setZ(i, 0.022 * (1 - u * u) * (1 - v * v));
    }
    screenGeo.computeVertexNormals();
    const screenMesh = new THREE.Mesh(screenGeo, M.glass);
    screenMesh.position.set(0, SCREEN_CY, 0.026);
    crtGroup.add(screenMesh);

    // Bell: built with geometry transforms, never mesh Euler angles — the
    // first version set rotation.x and rotation.z together, which composes as
    // Rx·Rz, yawed the frustum 45° and pushed its corner through the screen.
    const bellGeo = new THREE.CylinderGeometry(Math.SQRT1_2, 0.13, 0.34, 4, 1, true);
    bellGeo.rotateY(Math.PI / 4);
    bellGeo.rotateX(Math.PI / 2); // wide end → +z
    bellGeo.scale(0.58, 0.43, 1);
    bellGeo.translate(0, 0, -0.152); // z = -0.322 .. 0.018
    const bell = new THREE.Mesh(bellGeo, M.bell);
    bell.position.set(0, SCREEN_CY, 0);
    crtGroup.add(bell);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.24, 16), M.cobalt);
    neck.geometry.rotateX(Math.PI / 2);
    neck.position.set(0, SCREEN_CY, -0.42);
    crtGroup.add(neck);
    const yoke = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.07, 0.11, 24), M.copper);
    yoke.geometry.rotateX(Math.PI / 2);
    yoke.position.set(0, SCREEN_CY, -0.33);
    crtGroup.add(yoke);
    registerPart(crtGroup, new THREE.Vector3(0, 0.46, 0.3));

    // --- E. Front bezel -----------------------------------------------------------
    const frontGroup = new THREE.Group();
    frontGroup.position.set(0, BODY_Y, FRONT_Z);
    frontGroup.rotation.x = LEAN;

    const FW = 0.94, FH = 1.21;
    // The bezel stops CHIN above the foot; under it a narrower band is set back
    // 0.05, so the face overhangs a shadowed chin (reference: close-ups of the
    // lower front, where the grille and the keyboard jack sit on that band).
    const CHIN = 0.13;
    const outer = rr(new THREE.Shape(), -FW / 2, CHIN, FW, FH - CHIN, 0.04);
    // CRT opening: 0.72 × 0.54, top edge 0.11 below the top of the bezel.
    const HW = 0.72, HH = 0.54;
    const hole = rr(new THREE.Path(), -HW / 2, SCREEN_CY - HH / 2, HW, HH, 0.05);
    outer.holes.push(hole);
    const frontGeo = new THREE.ExtrudeGeometry(outer, {
      depth: 0.14, bevelEnabled: true, bevelSegments: 3, bevelSize: 0.02, bevelThickness: 0.02,
    });
    frontGeo.translate(0, 0, -0.07); // front surface at z = +0.09
    const frontMesh = shadowed(new THREE.Mesh(frontGeo, M.beige));
    frontGroup.add(frontMesh);

    // Sloped surround from the bezel's inner wall (0.69 × 0.51 at z 0.07) to a
    // 0.61 × 0.46 lip at z 0.034, which hides the screen's edge.
    const surround = shadowed(new THREE.Mesh(frustumRing(0.69, 0.51, 0.07, 0.61, 0.46, 0.034, SCREEN_CY), M.surround), false, true);
    frontGroup.add(surround);

    // CRT spill light onto the desk. Parented here so it turns with the
    // machine; a world-fixed light washed the side panel blue on the turntable.
    const crtGlow = new THREE.SpotLight('#3a63ff', 1.4, 2.6, 0.75, 1, 2);
    crtGlow.position.set(0, SCREEN_CY, 0.06);
    crtGlow.target.position.set(0, -0.3, 1.1);
    frontGroup.add(crtGlow, crtGlow.target);

    // Quadra badge, left, level with the drive.
    const qBadge = new THREE.Mesh(roundedBox(0.075, 0.075, 0.008, 0.012, 0.002), M.cobalt);
    qBadge.position.set(-0.34, 0.31, 0.091);
    frontGroup.add(qBadge);
    const qDot = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.01), M.butter);
    qDot.position.set(-0.34, 0.31, 0.092);
    frontGroup.add(qDot);

    // 3.5" drive, right of centre below the screen.
    const DRIVE_X = 0.17, DRIVE_Y = 0.4;
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.02, 0.008), M.ink);
    slot.position.set(DRIVE_X, DRIVE_Y, 0.088);
    frontGroup.add(slot);
    const notch = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.036, 0.008), M.ink);
    notch.position.set(DRIVE_X, DRIVE_Y, 0.088);
    frontGroup.add(notch);

    // Chin band: front face at z = 0.04, 0.05 behind the bezel face.
    const chin = shadowed(new THREE.Mesh(roundedBox(0.9, CHIN, 0.12, 0.02, 0.008), M.beigeDark));
    chin.position.set(0, CHIN / 2, -0.02);
    frontGroup.add(chin);
    // Grille on the chin, left half: a long row of short vertical slits.
    const grilleGeo = new THREE.BoxGeometry(0.006, 0.05, 0.008);
    for (let i = 0; i < 26; i++) {
      const g = new THREE.Mesh(grilleGeo, M.ink);
      g.position.set(-0.36 + i * 0.016, 0.07, 0.039);
      frontGroup.add(g);
    }
    // Keyboard jack: on this class of machine the keyboard plugs in at the
    // FRONT — on the chin, right-hand side.
    const kbJack = new THREE.Mesh(roundedBox(0.05, 0.04, 0.012, 0.01, 0.002), M.ink);
    kbJack.position.set(0.3, 0.07, 0.04);
    frontGroup.add(kbJack);

    // --- F. Floppy disk (child of the bezel) ------------------------------------
    const floppyGroup = new THREE.Group();
    const diskBody = shadowed(new THREE.Mesh(roundedBox(0.27, 0.014, 0.28, 0.008, 0.002), M.cobalt), true, false);
    floppyGroup.add(diskBody);
    const diskShutter = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.017, 0.09), M.beigeDark);
    diskShutter.position.set(0.02, 0, -0.08);
    floppyGroup.add(diskShutter);
    const diskLabel = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.016, 0.13), M.butter);
    diskLabel.position.set(0, 0, 0.065);
    floppyGroup.add(diskLabel);
    const FLOPPY_IN = -0.07, FLOPPY_OUT = 0.06; // out: ~0.11 proud of the bezel
    floppyGroup.position.set(DRIVE_X, DRIVE_Y, FLOPPY_IN);
    frontGroup.add(floppyGroup);
    registerPart(frontGroup, new THREE.Vector3(0, 0.18, 0.74));

    // --- G. Keyboard, mouse, cables ---------------------------------------------
    const cables = [];
    let kbGroup = null, mouseGroup = null;
    if (o.desk) {
      const deskGroup = new THREE.Group();
      // Every row sums to exactly 15 key-units; back row first.
      const U = 0.064;
      const ROWS = [
        [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2],
        [1.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1.5],
        [1.75, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.25],
        [2.25, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.75],
        [1.5, 1.5, 9, 1.5, 1.5],
      ];
      kbGroup = new THREE.Group();
      kbGroup.position.set(-0.1, 0.012, 0.98);
      kbGroup.rotation.x = 0.07;
      // Two tiers: a wide base slab and a slightly smaller deck the keys sit in.
      const kbBase = shadowed(new THREE.Mesh(roundedBox(1.08, 0.035, 0.42, 0.03, 0.01), M.beige));
      kbBase.position.y = 0.0275;
      kbGroup.add(kbBase);
      const kbBody = shadowed(new THREE.Mesh(roundedBox(1.04, 0.03, 0.38, 0.028, 0.008), M.beige));
      kbBody.position.y = 0.055;
      kbGroup.add(kbBody);
      const footGeo = new THREE.BoxGeometry(0.06, 0.012, 0.03);
      for (const fx of [-0.46, 0.46]) for (const fz of [-0.16, 0.16]) {
        const f = new THREE.Mesh(footGeo, M.rubber);
        f.position.set(fx, 0.006, fz);
        kbGroup.add(f);
      }
      const capGeo = new Map();
      ROWS.forEach((row, r) => {
        let x = -(15 * U) / 2;
        row.forEach((units, c) => {
          const w = units * U - 0.009;
          if (!capGeo.has(w)) capGeo.set(w, roundedBox(w, 0.026, U - 0.009, 0.006, 0.003));
          const isReturn = r === 2 && c === row.length - 1;
          const isSpace = r === 4 && c === 2;
          const isMod = units > 1 && !isReturn && !isSpace;
          const cap = shadowed(new THREE.Mesh(capGeo.get(w), isReturn ? M.cobalt : isSpace || isMod ? M.keyDark : M.key), true, false);
          cap.position.set(x + (units * U) / 2, 0.083, -0.128 + r * U);
          kbGroup.add(cap);
          x += units * U;
        });
      });
      deskGroup.add(kbGroup);

      mouseGroup = new THREE.Group();
      mouseGroup.position.set(0.8, 0, 0.98);
      mouseGroup.rotation.y = -0.12;
      const mouseBody = shadowed(new THREE.Mesh(roundedBox(0.21, 0.045, 0.36, 0.03, 0.01), M.beige));
      mouseBody.position.y = 0.0225;
      mouseGroup.add(mouseBody);
      const mouseTop = shadowed(new THREE.Mesh(roundedBox(0.19, 0.025, 0.34, 0.026, 0.008), M.beige));
      mouseTop.position.y = 0.0575;
      mouseGroup.add(mouseTop);
      const mouseBtn = new THREE.Mesh(roundedBox(0.15, 0.012, 0.11, 0.008, 0.003), M.keyDark);
      mouseBtn.position.set(0, 0.073, -0.105);
      mouseGroup.add(mouseBtn);
      deskGroup.add(mouseGroup);

      if (o.cables) {
        // Cables join two sub-assemblies, so they hide while the machine is
        // exploded instead of stretching through the air (see `update`).
        const cable = (points, radius, coil) => {
          const spine = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
          let path = spine;
          if (coil) {
            const N = 900;
            const fr = spine.computeFrenetFrames(N, false);
            const pts = [];
            for (let i = 0; i <= N; i++) {
              const t = i / N;
              const env = Math.min(1, Math.min(t, 1 - t) / 0.12);
              const a = t * coil.turns * Math.PI * 2;
              pts.push(spine.getPointAt(t)
                .addScaledVector(fr.normals[i], Math.cos(a) * coil.r * env)
                .addScaledVector(fr.binormals[i], Math.sin(a) * coil.r * env));
            }
            path = new THREE.CatmullRomCurve3(pts);
          }
          const m = shadowed(new THREE.Mesh(new THREE.TubeGeometry(path, coil ? 1400 : 160, radius, 6, false), M.cable), true, false);
          deskGroup.add(m);
          cables.push(m);
        };
        // Front jack in world space = frontGroup ∘ kbJack ≈ (0.30, 0.12, 0.38).
        // The coil drops off the chin and runs along behind the keyboard.
        cable([[0.3, 0.12, 0.39], [0.3, 0.09, 0.43], [0.28, 0.025, 0.5], [0.18, 0.016, 0.62],
               [0.0, 0.016, 0.7], [-0.18, 0.03, 0.765], [-0.22, 0.05, 0.785]], 0.0035, { turns: 40, r: 0.011 });
        // Mouse → rightmost rear port at (0.23, 0.15, -0.585).
        cable([[0.79, 0.035, 0.8], [0.8, 0.008, 0.66], [0.72, 0.006, 0.3], [0.62, 0.006, -0.25],
               [0.46, 0.006, -0.68], [0.28, 0.06, -0.66], [0.23, 0.15, -0.585]], 0.004);
      }
      registerPart(deskGroup, new THREE.Vector3(0, 0, 0.55));
    }

    // -----------------------------------------------------------------------
    // State
    // -----------------------------------------------------------------------
    let explodeTarget = 0, explodeCurrent = 0;
    let floppyIn = true;

    return {
      rig,
      parts,
      cables,
      materials: M,
      screen: { canvas: screenCanvas, ctx: sctx, texture: screenTex, mesh: screenMesh, paint },
      // Meshes a page may scatter things over (glitter) or aim at (cameras).
      surfaces: { front: frontMesh, surround, rear: rearMesh },
      groups: { front: frontGroup, crt: crtGroup, rear: rearGroup, pcb: pcbGroup, keyboard: kbGroup, mouse: mouseGroup },
      lights: { crtGlow },
      // World-space centre of the screen when the rig is at rest.
      screenCenter: new THREE.Vector3(0, BODY_Y + SCREEN_CY * Math.cos(LEAN), FRONT_Z + 0.04 + SCREEN_CY * Math.sin(LEAN)),
      get floppyInserted() { return floppyIn; },
      setFloppy(inserted) { floppyIn = inserted; },
      setExplode(t) { explodeTarget = Math.max(0, Math.min(1, t)); },
      get explode() { return explodeTarget; },
      update(dt) {
        explodeCurrent += (explodeTarget - explodeCurrent) * Math.min(1, dt * 8);
        for (const p of parts) p.obj.position.copy(p.base).addScaledVector(p.explode, explodeCurrent);
        for (const c of cables) c.visible = explodeCurrent < 0.02;
        const fz = floppyIn ? FLOPPY_IN : FLOPPY_OUT;
        floppyGroup.position.z += (fz - floppyGroup.position.z) * Math.min(1, dt * 10);
      },
    };
  }

  window.Q001 = { build };
})();
