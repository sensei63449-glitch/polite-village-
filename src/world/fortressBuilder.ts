import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldMaterialBank } from '../engine/materials';
import {
  SPIKE_LEDGE_Y,
  SPIKE_LENGTH,
  TOWN_APOTHEM,
  TOWER_HEIGHT,
  WALL_HEIGHT,
  WALL_INNER_APOTHEM,
  WALL_THICKNESS,
  registerSolidFootprint,
} from '../engine/spatialLock';

/**
 * Pass 4.5 Overhauled Octagonal Fortress Wall (~28 total draw calls, down from ~680!):
 * - Static wall segments, 8 corner watchtowers (+128 merlons), West & East gatehouse masonry/voussoirs,
 *   rampart staircases, locked security gates, and watchtower climber catwalks are merged by material.
 * - Repeating elements (outer buttresses, outer merlons, rampart steps, watchtower ladder rungs,
 *   and massive 4.0m forged-iron barbed palisade spears) use strictly InstancedMesh.
 * - Preserves all named Blender hierarchy groups & worldAudit.ts audit anchors cleanly.
 */

export interface FortressBuildResult {
  fortressGroup: THREE.Group;
  lanternLights: THREE.PointLight[];
  setEastGateOpenFactor: (open01: number) => void;
}

export interface SpikeAuditSample {
  wallName: string;
  position: [number, number, number];
  tipVector: [number, number, number];
  inwardTargetDir: [number, number, number];
}

function normalizeGeometry(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

class MaterialBucketMerger {
  private buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  public addGeometry(
    raw: THREE.BufferGeometry,
    material: THREE.Material,
    matrix: THREE.Matrix4,
    disposeRaw = true,
  ): void {
    const g = normalizeGeometry(raw);
    g.applyMatrix4(matrix);
    let arr = this.buckets.get(material);
    if (!arr) {
      arr = [];
      this.buckets.set(material, arr);
    }
    arr.push(g);
    if (disposeRaw) raw.dispose();
  }

  public addMeshParts(root: THREE.Object3D): void {
    root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4();
    if (root.parent) {
      invRoot.copy(root.parent.matrixWorld).invert();
    }
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !(obj instanceof THREE.InstancedMesh)) {
        const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        const m = new THREE.Matrix4().multiplyMatrices(invRoot, obj.matrixWorld);
        this.addGeometry(obj.geometry, mat, m, true);
      }
    });
  }

  public flushInto(
    parent: THREE.Object3D,
    namePrefix: string,
    castShadow = true,
    receiveShadow = true,
  ): void {
    let idx = 0;
    for (const [mat, geos] of this.buckets.entries()) {
      if (geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = `${namePrefix}_${idx++}`;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      parent.add(mesh);
    }
    this.buckets.clear();
  }
}

/**
 * Builds a single thick, lethal 4.0m forged-iron palisade spear geometry:
 * - Bolted square forged-iron wall mounting collar at base (y = 0..0.42m)
 * - Thick square-section tapered iron shaft (0.21m base -> razor pyramidal tip at y = 4.0m)
 * - Two staggered pairs of angled jagged side barbs (y = 2.35m & y = 3.05m)
 * Pivoted cleanly at base y = 0 pointing strictly along +Y so quaternion alignment to 45° inward is exact!
 */
function buildMassiveBarbedSpearGeometry(length: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const mat = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler();

  // 1. Heavy bolted forged-iron wall mounting bracket plate, beveled flange & riveted socket collar at y = 0..0.48m
  const bracketPlate = new THREE.BoxGeometry(0.52, 0.24, 0.52);
  mat.makeTranslation(0, 0.08, 0);
  parts.push(normalizeGeometry(bracketPlate).applyMatrix4(mat));
  bracketPlate.dispose();

  for (const rx of [-0.18, 0.18]) {
    for (const rz of [-0.18, 0.18]) {
      const boltHead = new THREE.BoxGeometry(0.08, 0.10, 0.08);
      mat.makeTranslation(rx, 0.21, rz);
      parts.push(normalizeGeometry(boltHead).applyMatrix4(mat));
      boltHead.dispose();
    }
  }

  const socketCollar = new THREE.CylinderGeometry(0.17, 0.23, 0.50, 6);
  mat.makeTranslation(0, 0.26, 0);
  parts.push(normalizeGeometry(socketCollar).applyMatrix4(mat));
  socketCollar.dispose();

  // 2. Thick square-section tapered forged-iron palisade shaft (y = 0.2..length - 0.85)
  const shaftLen = length - 0.85;
  const shaft = new THREE.CylinderGeometry(0.085, 0.145, shaftLen, 4);
  mat.makeRotationY(Math.PI * 0.25);
  mat.setPosition(0, 0.18 + shaftLen * 0.5, 0);
  parts.push(normalizeGeometry(shaft).applyMatrix4(mat));
  shaft.dispose();

  // 3. Long aggressive faceted pyramidal spearhead blade (y = length - 0.90..length)
  const bladeH = 1.02;
  const blade = new THREE.ConeGeometry(0.165, bladeH, 4);
  mat.makeRotationY(Math.PI * 0.25);
  mat.setPosition(0, length - bladeH * 0.5, 0);
  parts.push(normalizeGeometry(blade).applyMatrix4(mat));
  blade.dispose();

  // 4. Forged iron collar ring beneath the spearhead
  const collarRing = new THREE.BoxGeometry(0.26, 0.14, 0.26);
  mat.makeTranslation(0, length - 0.98, 0);
  parts.push(normalizeGeometry(collarRing).applyMatrix4(mat));
  collarRing.dispose();

  // 5. Two pairs of brutal backward-swept jagged side barbs so the spikes look unmistakably lethal!
  const barbSpecs: Array<{ y: number; rotY: number; len: number }> = [
    { y: length - 1.18, rotY: 0, len: 0.58 },
    { y: length - 1.18, rotY: Math.PI, len: 0.58 },
    { y: length - 1.88, rotY: Math.PI * 0.5, len: 0.52 },
    { y: length - 1.88, rotY: Math.PI * 1.5, len: 0.52 },
  ];
  for (const b of barbSpecs) {
    const barb = new THREE.ConeGeometry(0.075, b.len, 4);
    // Point barb downward-and-outward at 42° off the spear shaft
    euler.set(0, b.rotY, Math.PI - 0.72);
    q.setFromEuler(euler);
    const outX = Math.cos(b.rotY) * 0.19;
    const outZ = -Math.sin(b.rotY) * 0.19;
    mat.compose(new THREE.Vector3(outX, b.y, outZ), q, new THREE.Vector3(1, 1, 1));
    parts.push(normalizeGeometry(barb).applyMatrix4(mat));
    barb.dispose();
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged ?? new THREE.ConeGeometry(0.16, length, 4);
}

function addWallLanternToMerger(
  merger: MaterialBucketMerger,
  materials: WorldMaterialBank,
  worldPos: THREE.Vector3,
  rotY: number,
  addPointLight: boolean,
  lightParent: THREE.Object3D,
  lanternLights: THREE.PointLight[],
): void {
  const g = new THREE.Group();
  g.position.copy(worldPos);
  g.rotation.y = rotY;

  const wallPlate = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.42, 0.06),
    materials.rustedIron,
  );
  g.add(wallPlate);

  const arm = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.06, 0.52),
    materials.rustedIron,
  );
  arm.position.set(0, 0.14, 0.26);
  g.add(arm);

  const cap = new THREE.Mesh(
    new THREE.ConeGeometry(0.2, 0.16, 4),
    materials.rustedIron,
  );
  cap.position.set(0, 0.04, 0.46);
  cap.rotation.y = Math.PI / 4;
  g.add(cap);

  const bulb = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.08, 0.24, 6),
    materials.lanternEmissive,
  );
  bulb.position.set(0, -0.14, 0.46);
  g.add(bulb);

  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.07, 0.08, 6),
    materials.rustedIron,
  );
  base.position.set(0, -0.28, 0.46);
  g.add(base);

  merger.addMeshParts(g);

  if (addPointLight) {
    const light = new THREE.PointLight(0xffb84d, 24, 24, 2);
    const localOff = new THREE.Vector3(0, -0.16, 0.56).applyAxisAngle(
      new THREE.Vector3(0, 1, 0),
      rotY,
    );
    light.position.copy(worldPos).add(localOff);
    light.castShadow = false;
    lightParent.add(light);
    lanternLights.push(light);
  }
}

/**
 * Builds the vaulted West Gatehouse portal (consolidated into ~6 clean merged meshes!):
 * - WEST_GATE_PORTCULLIS (1 merged iron mesh)
 * - WEST_GATE_SIDE_DOOR (arched oak door with straps + carved stone voussoirs, merged cleanly)
 * - WEST_GUARD_SHACK (3.5m x 3.5m walkable stone guard room merged by material)
 */
function buildWestGatehouse(
  materials: WorldMaterialBank,
  lanternLights: THREE.PointLight[],
  fortressMerger: MaterialBucketMerger,
): THREE.Group {
  const gateGroup = new THREE.Group();
  gateGroup.name = 'WEST_GATEHOUSE';

  const wallCenterX = -(TOWN_APOTHEM - WALL_THICKNESS * 0.5); // -155.75
  const outerFaceX = -TOWN_APOTHEM; // -160.0
  const innerFaceX = -WALL_INNER_APOTHEM; // -151.5

  // 1. Twin flanking barbican gatehouse towers (33.5m tall) + upper wall + arch voussoirs -> merged into fortressMerger!
  const masonTemp = new THREE.Group();
  const pierDepthX = WALL_THICKNESS + 3.8;
  const pierWidthZ = 6.2;
  const pierHeight = 33.5;

  for (const side of [-1, 1]) {
    const pierZ = side * 9.8;
    const shaft = new THREE.Mesh(
      new RoundedBoxGeometry(pierDepthX, pierHeight + 1.5, pierWidthZ, 2, 0.14),
      materials.fortressStone,
    );
    shaft.position.set(wallCenterX - 0.5, (pierHeight - 1.5) * 0.5, pierZ);
    masonTemp.add(shaft);

    const plinth = new THREE.Mesh(
      new RoundedBoxGeometry(pierDepthX + 0.7, 5.2, pierWidthZ + 0.7, 2, 0.1),
      materials.fortressStoneDark,
    );
    plinth.position.set(wallCenterX - 0.5, 1.8, pierZ);
    masonTemp.add(plinth);

    const crown = new THREE.Mesh(
      new RoundedBoxGeometry(pierDepthX + 0.9, 1.3, pierWidthZ + 0.9, 2, 0.08),
      materials.fortressStoneDark,
    );
    crown.position.set(wallCenterX - 0.5, pierHeight - 0.4, pierZ);
    masonTemp.add(crown);

    for (let mz = -2.2; mz <= 2.25; mz += 2.2) {
      for (const mx of [-pierDepthX * 0.44, pierDepthX * 0.44]) {
        const merlon = new THREE.Mesh(
          new THREE.BoxGeometry(1.1, 1.5, 1.2),
          materials.fortressStone,
        );
        merlon.position.set(wallCenterX - 0.5 + mx, pierHeight + 0.95, pierZ + mz);
        masonTemp.add(merlon);
      }
    }
  }

  const overGateH = WALL_HEIGHT - 7.5;
  const overGate = new THREE.Mesh(
    new THREE.BoxGeometry(WALL_THICKNESS + 0.4, overGateH, 13.6),
    materials.fortressStone,
  );
  overGate.position.set(wallCenterX, 7.5 + overGateH * 0.5, 0);
  masonTemp.add(overGate);

  const archSpan = 11.0;
  const springY = 5.4;
  const archRadius = archSpan * 0.5;
  const voussoirCount = 13;
  for (const faceX of [outerFaceX - 0.35, innerFaceX + 0.35]) {
    for (let i = 0; i < voussoirCount; i++) {
      const t = (i + 0.5) / voussoirCount;
      const ang = t * Math.PI;
      const vz = Math.cos(ang) * archRadius;
      const vy = springY + Math.sin(ang) * 2.25;
      const vMesh = new THREE.Mesh(
        new RoundedBoxGeometry(0.95, 0.95, 1.05, 1, 0.05),
        materials.fortressStoneDark,
      );
      vMesh.position.set(faceX, vy, vz);
      vMesh.rotation.x = ang - Math.PI * 0.5;
      masonTemp.add(vMesh);
    }
  }

  for (const side of [-1, 1]) {
    const jamb = new THREE.Mesh(
      new THREE.BoxGeometry(WALL_THICKNESS + 0.6, 7.5, 1.3),
      materials.fortressStoneDark,
    );
    jamb.position.set(wallCenterX, 3.75, side * 6.15);
    masonTemp.add(jamb);
  }

  // Side-door masonry surround & upper wall
  const sideDoorZ = 14.4;
  const overSideDoor = new THREE.Mesh(
    new THREE.BoxGeometry(WALL_THICKNESS, WALL_HEIGHT - 2.6, 3.2),
    materials.fortressStone,
  );
  overSideDoor.position.set(wallCenterX, 2.6 + (WALL_HEIGHT - 2.6) * 0.5, sideDoorZ);
  masonTemp.add(overSideDoor);

  const sdHalfW = 0.80;
  const sdSpringY = 1.92;
  const sdArchR = 0.80;
  for (const fx of [outerFaceX - 0.16, innerFaceX + 0.16]) {
    for (const s of [-1, 1]) {
      const sideJamb = new THREE.Mesh(
        new RoundedBoxGeometry(0.48, sdSpringY + 0.08, 0.34, 1, 0.04),
        materials.fortressStoneDark,
      );
      sideJamb.position.set(fx, sdSpringY * 0.5, sideDoorZ + s * (sdHalfW + 0.17));
      masonTemp.add(sideJamb);
    }
    const archSegs = 9;
    for (let i = 0; i < archSegs; i++) {
      const ang = ((i + 0.5) / archSegs) * Math.PI;
      const vz = sideDoorZ + Math.cos(ang) * (sdArchR + 0.16);
      const vy = sdSpringY + Math.sin(ang) * (sdArchR + 0.16);
      const vStone = new THREE.Mesh(
        new RoundedBoxGeometry(0.52, 0.36, 0.34, 1, 0.03),
        materials.fortressStoneDark,
      );
      vStone.position.set(fx, vy, vz);
      vStone.rotation.x = ang - Math.PI * 0.5;
      masonTemp.add(vStone);
    }
  }
  fortressMerger.addMeshParts(masonTemp);

  // 2. WEST_GATE_PORTCULLIS — Consolidated into 1 single iron mesh (down from 84 draw calls!)
  const portcullisGroup = new THREE.Group();
  portcullisGroup.name = 'WEST_GATE_PORTCULLIS';
  const portMerger = new MaterialBucketMerger();
  const portTemp = new THREE.Group();
  const portX = outerFaceX + 1.35;

  const barCount = 17;
  const vBarGeo = new THREE.BoxGeometry(0.16, 7.45, 0.16);
  const spikeTipGeo = new THREE.ConeGeometry(0.11, 0.42, 4);
  for (let i = 0; i < barCount; i++) {
    const bz = -5.2 + (i / (barCount - 1)) * 10.4;
    const bar = new THREE.Mesh(vBarGeo, materials.rustedIron);
    bar.position.set(portX, 3.82, bz);
    portTemp.add(bar);

    const tip = new THREE.Mesh(spikeTipGeo, materials.rustedIron);
    tip.position.set(portX, 0.21, bz);
    tip.rotation.x = Math.PI;
    portTemp.add(tip);
  }

  const crossYs = [1.1, 2.55, 4.05, 5.55, 7.05];
  const hBarGeo = new THREE.BoxGeometry(0.24, 0.24, 11.0);
  const boltGeo = new THREE.BoxGeometry(0.32, 0.3, 0.3);
  for (const cy of crossYs) {
    const beam = new THREE.Mesh(hBarGeo, materials.rustedIron);
    beam.position.set(portX, cy, 0);
    portTemp.add(beam);

    for (let i = 0; i < barCount; i += 2) {
      const bz = -5.2 + (i / (barCount - 1)) * 10.4;
      const bolt = new THREE.Mesh(boltGeo, materials.rustedIron);
      bolt.position.set(portX, cy, bz);
      portTemp.add(bolt);
    }
  }
  portMerger.addMeshParts(portTemp);
  portMerger.flushInto(portcullisGroup, 'WEST_PORTCULLIS_IRON', true, true);
  gateGroup.add(portcullisGroup);

  // 3. WEST_GATE_SIDE_DOOR — Arched oak door leaf merged cleanly by material (~3 draw calls)
  const sideDoorGroup = new THREE.Group();
  sideDoorGroup.name = 'WEST_GATE_SIDE_DOOR';
  const doorPivot = new THREE.Group();
  doorPivot.name = 'WEST_SIDE_DOOR_LEAF';
  doorPivot.position.set(outerFaceX + 0.65, 0, sideDoorZ + 0.78);
  doorPivot.rotation.y = -0.58;

  const doorTemp = new THREE.Group();
  const archedLeafShape = new THREE.Shape();
  archedLeafShape.moveTo(0, 0);
  archedLeafShape.lineTo(1.54, 0);
  archedLeafShape.lineTo(1.54, 1.90);
  archedLeafShape.absellipse(0.77, 1.90, 0.77, 0.66, 0, Math.PI, false, 0);
  archedLeafShape.closePath();

  const archedLeafGeo = new THREE.ExtrudeGeometry(archedLeafShape, {
    depth: 0.14,
    bevelEnabled: false,
    curveSegments: 10,
  });
  archedLeafGeo.rotateY(Math.PI * 0.5);
  archedLeafGeo.translate(-0.07, 0, 0);
  doorTemp.add(new THREE.Mesh(archedLeafGeo, materials.barrelOak));

  for (let p = 1; p <= 4; p++) {
    const seam = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 1.95, 0.025),
      materials.houseTimberDark,
    );
    seam.position.set(0, 1.0, -p * 0.31);
    doorTemp.add(seam);
  }
  for (const hy of [0.52, 1.72]) {
    const strap = new THREE.Mesh(
      new THREE.BoxGeometry(0.20, 0.12, 1.24),
      materials.rustedIron,
    );
    strap.position.set(0, hy, -0.64);
    doorTemp.add(strap);
    for (let rv = 0; rv < 4; rv++) {
      const rivet = new THREE.Mesh(
        new THREE.BoxGeometry(0.23, 0.05, 0.05),
        materials.rustedIron,
      );
      rivet.position.set(0, hy, -0.22 - rv * 0.28);
      doorTemp.add(rivet);
    }
  }
  const ringPull = new THREE.Mesh(
    new THREE.TorusGeometry(0.085, 0.022, 6, 14),
    materials.rustedIron,
  );
  ringPull.position.set(-0.11, 1.18, -1.32);
  ringPull.rotation.y = Math.PI / 2;
  doorTemp.add(ringPull);

  const doorMerger = new MaterialBucketMerger();
  doorMerger.addMeshParts(doorTemp);
  doorMerger.flushInto(doorPivot, 'WEST_SIDE_DOOR_PART', true, true);
  sideDoorGroup.add(doorPivot);
  gateGroup.add(sideDoorGroup);

  // 4. WEST_GUARD_SHACK — 3.5m x 3.5m walkable stone guard room merged cleanly into 3 meshes
  const shack = new THREE.Group();
  shack.name = 'WEST_GUARD_SHACK';
  const sx = innerFaceX + 2.35;
  const sz = 10.6;
  const shackW = 3.5;
  const shackD = 3.5;
  const shackH = 3.0;
  const wallT = 0.28;

  const shackTemp = new THREE.Group();
  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rotZ = 0,
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.z = rotZ;
    shackTemp.add(m);
  };

  addBox(shackW + 0.3, 0.14, shackD + 0.3, sx, 0.04, sz, materials.fortressStoneDark);
  addBox(wallT, shackH, shackD, sx - shackW * 0.5, shackH * 0.5, sz, materials.fortressStone);
  addBox(shackW, shackH, wallT, sx, shackH * 0.5, sz + shackD * 0.5, materials.fortressStone);
  addBox(1.1, shackH, wallT, sx - 1.2, shackH * 0.5, sz - shackD * 0.5, materials.fortressStone);
  addBox(1.05, shackH, wallT, sx + 1.22, shackH * 0.5, sz - shackD * 0.5, materials.fortressStone);
  addBox(1.4, 0.65, wallT + 0.06, sx + 0.02, 2.67, sz - shackD * 0.5, materials.weatheredTimber);
  addBox(wallT, 1.15, shackD, sx + shackW * 0.5, 0.575, sz, materials.fortressStone);
  addBox(wallT, 0.85, shackD, sx + shackW * 0.5, 2.575, sz, materials.fortressStone);
  for (const ws of [-1, 1]) {
    addBox(wallT, 1.0, 1.15, sx + shackW * 0.5, 1.65, sz + ws * 1.18, materials.fortressStone);
  }
  addBox(shackW + 0.75, 0.24, shackD + 0.75, sx + 0.1, shackH + 0.28, sz, materials.weatheredTimber, -0.16);

  // Table & stool
  addBox(1.15, 0.08, 0.72, sx - 0.85, 0.78, sz + 0.55, materials.weatheredTimber);
  for (const lx of [-0.48, 0.48]) {
    for (const lz of [-0.28, 0.28]) {
      addBox(0.08, 0.74, 0.08, sx - 0.85 + lx, 0.37, sz + 0.55 + lz, materials.weatheredTimber);
    }
  }
  const stoolTop = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 0.06, 8),
    materials.weatheredTimber,
  );
  stoolTop.position.set(sx + 0.2, 0.48, sz + 0.5);
  shackTemp.add(stoolTop);
  const stoolLeg = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.12, 0.45, 6),
    materials.weatheredTimber,
  );
  stoolLeg.position.set(sx + 0.2, 0.23, sz + 0.5);
  shackTemp.add(stoolLeg);

  const shackMerger = new MaterialBucketMerger();
  shackMerger.addMeshParts(shackTemp);
  shackMerger.flushInto(shack, 'WEST_GUARD_SHACK_MESH', true, true);

  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(sx - shackW * 0.5 + 0.16, 2.05, sz + 0.15),
    Math.PI * 0.5,
    true,
    shack,
    lanternLights,
  );
  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(outerFaceX - 2.38, 4.1, -6.9),
    -Math.PI * 0.5,
    true,
    gateGroup,
    lanternLights,
  );
  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(outerFaceX - 2.38, 4.1, 6.9),
    -Math.PI * 0.5,
    true,
    gateGroup,
    lanternLights,
  );

  gateGroup.add(shack);

  registerSolidFootprint({
    id: 'west_guard_shack',
    name: shack.name,
    box: new THREE.Box3().setFromObject(shack),
    category: 'shack',
    embedDepth: 0.05,
    allowWallContact: true,
  });

  return gateGroup;
}

/**
 * Permanent visible grounded Gate Guard Anchor marker flush on the town cobbles
 * beside each gate archway (exportable in .glb, zero clipping).
 */
function buildGateGuardAnchor(
  name: string,
  materials: WorldMaterialBank,
  x: number,
  z: number,
  facingYaw: number,
): THREE.Group {
  const anchor = new THREE.Group();
  anchor.name = name;
  anchor.position.set(x, 0, z);
  anchor.rotation.y = facingYaw;
  anchor.userData.anchorType = 'gate_guard';
  anchor.userData.groundY = 0;

  const temp = new THREE.Group();
  // Low beveled dark-stone plinth pad (y = 0..0.04m)
  const pad = new THREE.Mesh(
    new THREE.CylinderGeometry(0.62, 0.68, 0.04, 12),
    materials.fortressStoneDark,
  );
  pad.position.y = 0.02;
  temp.add(pad);

  // Inlaid weathered brass guard medallion ring & forward-facing direction pointer (+Z in local anchor space)
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.48, 0.028, 6, 16),
    materials.innKeyBrass,
  );
  ring.rotation.x = Math.PI * 0.5;
  ring.position.y = 0.045;
  temp.add(ring);

  const chevron = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 0.34, 3),
    materials.innKeyBrass,
  );
  chevron.rotation.x = Math.PI * 0.5;
  chevron.position.set(0, 0.048, 0.30);
  temp.add(chevron);

  const merger = new MaterialBucketMerger();
  merger.addMeshParts(temp);
  merger.flushInto(anchor, `${name}_MESH`, false, true);
  return anchor;
}

/**
 * Pass 5.2 Full Matching EAST_GATEHOUSE directly opposite West Gatehouse (x = +160m, z = 0):
 * - Twin buttressed 33.5m watchtowers, arched vaulted stone passage & crenellated parapet
 * - Animated EAST_GATE_PORTCULLIS + double arched oak EAST_GATE_TIMBER_DOORS
 *   (swung WIDE OPEN in Sunset Exit / Daytime; bolted shut in Dusk / Night)
 * - Warm 2800K iron wall lanterns (inner & outer faces)
 * - Recessed stone EAST_GUARD_BOOTH
 * - Grounded ANCHOR_EAST_GATE_GUARD marker flush on the cobbles beside the archway
 */
function buildEastExitGate(
  materials: WorldMaterialBank,
  lanternLights: THREE.PointLight[],
  fortressMerger: MaterialBucketMerger,
): {
  eastGateGroup: THREE.Group;
  setEastGateOpenFactor: (open01: number) => void;
} {
  const eastGateGroup = new THREE.Group();
  eastGateGroup.name = 'EAST_GATEHOUSE';

  const wallCenterX = TOWN_APOTHEM - WALL_THICKNESS * 0.5; // +155.75
  const outerFaceX = TOWN_APOTHEM; // +160.0
  const innerFaceX = WALL_INNER_APOTHEM; // +151.5

  // 1. Twin flanking 33.5m buttressed gatehouse watchtowers + vaulted stone passage + arch voussoirs
  const masonTemp = new THREE.Group();
  const pierDepthX = WALL_THICKNESS + 3.8;
  const pierWidthZ = 6.2;
  const pierHeight = 33.5;

  for (const side of [-1, 1]) {
    const pierZ = side * 9.8;
    const shaft = new THREE.Mesh(
      new RoundedBoxGeometry(pierDepthX, pierHeight + 1.5, pierWidthZ, 2, 0.14),
      materials.fortressStone,
    );
    shaft.position.set(wallCenterX + 0.5, (pierHeight - 1.5) * 0.5, pierZ);
    masonTemp.add(shaft);

    const plinth = new THREE.Mesh(
      new RoundedBoxGeometry(pierDepthX + 0.7, 5.2, pierWidthZ + 0.7, 2, 0.1),
      materials.fortressStoneDark,
    );
    plinth.position.set(wallCenterX + 0.5, 1.8, pierZ);
    masonTemp.add(plinth);

    const crown = new THREE.Mesh(
      new RoundedBoxGeometry(pierDepthX + 0.9, 1.3, pierWidthZ + 0.9, 2, 0.08),
      materials.fortressStoneDark,
    );
    crown.position.set(wallCenterX + 0.5, pierHeight - 0.4, pierZ);
    masonTemp.add(crown);

    // Outer stepped stone buttress framing the East Escape road silhouette
    const buttress = new THREE.Mesh(
      new RoundedBoxGeometry(1.6, 22.0, 2.0, 1, 0.08),
      materials.fortressStoneDark,
    );
    buttress.position.set(outerFaceX + 2.55, 10.5, pierZ);
    masonTemp.add(buttress);

    for (let mz = -2.2; mz <= 2.25; mz += 2.2) {
      for (const mx of [-pierDepthX * 0.44, pierDepthX * 0.44]) {
        const merlon = new THREE.Mesh(
          new THREE.BoxGeometry(1.1, 1.5, 1.2),
          materials.fortressStone,
        );
        merlon.position.set(wallCenterX + 0.5 + mx, pierHeight + 0.95, pierZ + mz);
        masonTemp.add(merlon);
      }
    }
  }

  // Vaulted upper stone bridge over the 11.0m × 7.5m East Exit archway
  const overGateH = WALL_HEIGHT - 7.5;
  const overGate = new THREE.Mesh(
    new THREE.BoxGeometry(WALL_THICKNESS + 0.4, overGateH, 13.6),
    materials.fortressStone,
  );
  overGate.position.set(wallCenterX, 7.5 + overGateH * 0.5, 0);
  masonTemp.add(overGate);

  const archSpan = 11.0;
  const springY = 5.4;
  const archRadius = archSpan * 0.5;
  const voussoirCount = 13;
  for (const faceX of [outerFaceX + 0.35, innerFaceX - 0.35]) {
    for (let i = 0; i < voussoirCount; i++) {
      const t = (i + 0.5) / voussoirCount;
      const ang = t * Math.PI;
      const vz = Math.cos(ang) * archRadius;
      const vy = springY + Math.sin(ang) * 2.25;
      const vMesh = new THREE.Mesh(
        new RoundedBoxGeometry(0.95, 0.95, 1.05, 1, 0.05),
        materials.fortressStoneDark,
      );
      vMesh.position.set(faceX, vy, vz);
      vMesh.rotation.x = ang - Math.PI * 0.5;
      masonTemp.add(vMesh);
    }
  }

  for (const side of [-1, 1]) {
    const jamb = new THREE.Mesh(
      new THREE.BoxGeometry(WALL_THICKNESS + 0.6, 7.5, 1.3),
      materials.fortressStoneDark,
    );
    jamb.position.set(wallCenterX, 3.75, side * 6.15);
    masonTemp.add(jamb);
  }
  fortressMerger.addMeshParts(masonTemp);

  // 2. Animated EAST_GATE_PORTCULLIS (1 merged iron mesh — lifts cleanly into upper vault when open!)
  const eastPortcullis = new THREE.Group();
  eastPortcullis.name = 'EAST_GATE_PORTCULLIS';
  const portMerger = new MaterialBucketMerger();
  const portTemp = new THREE.Group();
  const portX = outerFaceX - 1.35;

  const barCount = 17;
  const vBarGeo = new THREE.BoxGeometry(0.16, 7.45, 0.16);
  const spikeTipGeo = new THREE.ConeGeometry(0.11, 0.42, 4);
  for (let i = 0; i < barCount; i++) {
    const bz = -5.2 + (i / (barCount - 1)) * 10.4;
    const bar = new THREE.Mesh(vBarGeo, materials.rustedIron);
    bar.position.set(portX, 3.82, bz);
    portTemp.add(bar);

    const tip = new THREE.Mesh(spikeTipGeo, materials.rustedIron);
    tip.position.set(portX, 0.21, bz);
    tip.rotation.x = Math.PI;
    portTemp.add(tip);
  }
  const hBarGeo = new THREE.BoxGeometry(0.24, 0.24, 11.0);
  for (const cy of [1.1, 2.55, 4.05, 5.55, 7.05]) {
    const beam = new THREE.Mesh(hBarGeo, materials.rustedIron);
    beam.position.set(portX, cy, 0);
    portTemp.add(beam);
  }
  portMerger.addMeshParts(portTemp);
  portMerger.flushInto(eastPortcullis, 'EAST_PORTCULLIS_IRON', true, true);
  eastGateGroup.add(eastPortcullis);

  // 3. Animated Double Arched Oak EAST_GATE_TIMBER_DOORS (swing WIDE OPEN along passage in Sunset/Daytime!)
  const doorsGroup = new THREE.Group();
  doorsGroup.name = 'EAST_GATE_TIMBER_DOORS';
  eastGateGroup.add(doorsGroup);

  const buildEastDoorLeaf = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.name = side < 0 ? 'EAST_GATE_DOOR_NORTH' : 'EAST_GATE_DOOR_SOUTH';
    // Hinge sits flush at the inner gate jambs (z = ±5.45) so open doors fold neatly against the tunnel walls!
    pivot.position.set(innerFaceX + 1.15, 0, side * 5.45);

    const leafTemp = new THREE.Group();
    const leafW = 5.42;
    const leafH = 6.95;
    const dirZ = -side; // extends from hinge (0) toward center (z = 0) when closed

    const slab = new THREE.Mesh(
      new RoundedBoxGeometry(0.28, leafH, leafW, 1, 0.04),
      materials.barrelOak,
    );
    slab.position.set(0, leafH * 0.5, dirZ * leafW * 0.5);
    leafTemp.add(slab);

    // Heavy iron hinge bands & studs
    for (const hy of [1.15, 3.45, 5.65]) {
      const strap = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.24, leafW * 0.86),
        materials.rustedIron,
      );
      strap.position.set(0, hy, dirZ * leafW * 0.45);
      leafTemp.add(strap);
    }

    const ringPull = new THREE.Mesh(
      new THREE.TorusGeometry(0.22, 0.045, 6, 12),
      materials.rustedIron,
    );
    ringPull.position.set(-0.20, 2.25, dirZ * (leafW - 0.65));
    ringPull.rotation.y = Math.PI * 0.5;
    leafTemp.add(ringPull);

    const leafMerger = new MaterialBucketMerger();
    leafMerger.addMeshParts(leafTemp);
    leafMerger.flushInto(pivot, side < 0 ? 'EAST_DOOR_N_MESH' : 'EAST_DOOR_S_MESH', true, true);
    return pivot;
  };

  const doorNorth = buildEastDoorLeaf(-1);
  const doorSouth = buildEastDoorLeaf(1);
  doorsGroup.add(doorNorth, doorSouth);

  // 4. Recessed Stone EAST_GUARD_BOOTH tucked inside the North-East inner gate wall
  const booth = new THREE.Group();
  booth.name = 'EAST_GUARD_BOOTH';
  const bx = innerFaceX - 2.15;
  const bz = -10.4;
  const bw = 3.2;
  const bd = 3.2;
  const bh = 2.95;
  const wt = 0.26;
  const boothTemp = new THREE.Group();
  const addBBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rotZ = 0,
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.z = rotZ;
    boothTemp.add(m);
  };

  addBBox(bw + 0.28, 0.14, bd + 0.28, bx, 0.04, bz, materials.fortressStoneDark);
  addBBox(wt, bh, bd, bx + bw * 0.5, bh * 0.5, bz, materials.fortressStone);
  addBBox(bw, bh, wt, bx, bh * 0.5, bz - bd * 0.5, materials.fortressStone);
  // Open archway side (+Z facing East passage) + watch window facing town (-X)
  addBBox(1.0, bh, wt, bx - 1.1, bh * 0.5, bz + bd * 0.5, materials.fortressStone);
  addBBox(1.0, bh, wt, bx + 1.1, bh * 0.5, bz + bd * 0.5, materials.fortressStone);
  addBBox(1.3, 0.65, wt + 0.06, bx, 2.62, bz + bd * 0.5, materials.weatheredTimber);
  addBBox(wt, 1.15, bd, bx - bw * 0.5, 0.575, bz, materials.fortressStone);
  addBBox(wt, 0.85, bd, bx - bw * 0.5, 2.525, bz, materials.fortressStone);
  for (const ws of [-1, 1]) {
    addBBox(wt, 1.0, 1.05, bx - bw * 0.5, 1.62, bz + ws * 1.08, materials.fortressStone);
  }
  addBBox(bw + 0.7, 0.22, bd + 0.7, bx - 0.08, bh + 0.26, bz, materials.weatheredTimber, 0.15);
  // Guard desk inside booth
  addBBox(1.1, 0.08, 0.68, bx + 0.65, 0.78, bz - 0.45, materials.weatheredTimber);

  const boothMerger = new MaterialBucketMerger();
  boothMerger.addMeshParts(boothTemp);
  boothMerger.flushInto(booth, 'EAST_GUARD_BOOTH_MESH', true, true);
  eastGateGroup.add(booth);

  registerSolidFootprint({
    id: 'east_guard_booth',
    name: booth.name,
    box: new THREE.Box3().setFromObject(booth),
    category: 'shack',
    embedDepth: 0.05,
    allowWallContact: true,
  });

  // 5. Warm 2800K Iron Wall Lanterns (inner town side & outer East sunset side + booth)
  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(outerFaceX + 2.38, 4.1, -6.9),
    Math.PI * 0.5,
    true,
    eastGateGroup,
    lanternLights,
  );
  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(outerFaceX + 2.38, 4.1, 6.9),
    Math.PI * 0.5,
    true,
    eastGateGroup,
    lanternLights,
  );
  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(innerFaceX - 0.32, 4.1, -6.2),
    -Math.PI * 0.5,
    true,
    eastGateGroup,
    lanternLights,
  );
  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(innerFaceX - 0.32, 4.1, 6.2),
    -Math.PI * 0.5,
    true,
    eastGateGroup,
    lanternLights,
  );

  // 6. Permanent Grounded Gate Guard Marker beside East Gate archway facing incoming travelers (-X)
  eastGateGroup.add(
    buildGateGuardAnchor('ANCHOR_EAST_GATE_GUARD', materials, innerFaceX - 3.6, -5.8, -Math.PI * 0.5),
  );

  const setEastGateOpenFactor = (open01: number): void => {
    const f = Math.max(0, Math.min(1, open01));
    // Lift iron portcullis cleanly into the upper gatehouse vault when open
    eastPortcullis.position.y = f * 6.35;
    // Swing double timber doors WIDE OPEN outward into the gate tunnel walls (+X side)
    // doorNorth extends +Z from hinge -> rotating -1.52 rad swings it toward +X (into tunnel)
    // doorSouth extends -Z from hinge -> rotating +1.52 rad swings it toward +X (into tunnel)
    doorNorth.rotation.y = -f * 1.52;
    doorSouth.rotation.y = f * 1.52;
  };
  // Default open in Daytime / Sunset Exit!
  setEastGateOpenFactor(1.0);

  return { eastGateGroup, setEastGateOpenFactor };
}

export function buildOctagonalFortress(
  materials: WorldMaterialBank,
): FortressBuildResult {
  const fortressGroup = new THREE.Group();
  fortressGroup.name = 'FORTRESS_WALL';
  const lanternLights: THREE.PointLight[] = [];
  const fortressMerger = new MaterialBucketMerger();

  const sideFullLen = 2 * TOWN_APOTHEM * Math.tan(Math.PI / 8); // 132.548m
  const wallCenterApothem = TOWN_APOTHEM - WALL_THICKNESS * 0.5; // 155.75m
  const cornerRadius = TOWN_APOTHEM / Math.cos(Math.PI / 8); // 173.183m
  const embedDepth = 1.5;

  const buttressMatrices: THREE.Matrix4[] = [];
  const merlonMatrices: THREE.Matrix4[] = [];
  const spikeMatrices: THREE.Matrix4[] = [];
  const wallDefenseSpikeMatrices: THREE.Matrix4[] = [];
  const spikeAuditSamples: SpikeAuditSample[] = [];

  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const spikeDir = new THREE.Vector3();
  const qAlign = new THREE.Quaternion();

  const wallNames = [
    'WALL_EAST',
    'WALL_SE',
    'WALL_SOUTH',
    'WALL_SW',
    'WALL_WEST',
    'WALL_NW',
    'WALL_NORTH',
    'WALL_NE',
  ];

  // 1. Build all 8 octagonal wall segments (merged by material into fortressMerger!)
  for (let k = 0; k < 8; k++) {
    const normalAngle = (k * Math.PI) / 4;
    const outX = Math.cos(normalAngle);
    const outZ = Math.sin(normalAngle);
    const tanX = -outZ;
    const tanZ = outX;

    const spans: Array<[number, number]> = [];
    if (k === 4) {
      spans.push([-sideFullLen * 0.5, -16.0]);
      spans.push([12.8, sideFullLen * 0.5]);
    } else if (k === 0) {
      spans.push([-sideFullLen * 0.5, -12.8]);
      spans.push([12.8, sideFullLen * 0.5]);
    } else {
      spans.push([-sideFullLen * 0.5, sideFullLen * 0.5]);
    }

    for (let sIdx = 0; sIdx < spans.length; sIdx++) {
      const [sStart, sEnd] = spans[sIdx];
      const segLen = sEnd - sStart;
      const sMid = (sStart + sEnd) * 0.5;
      const cx = outX * wallCenterApothem + tanX * sMid;
      const cz = outZ * wallCenterApothem + tanZ * sMid;

      const segGroup = new THREE.Group();
      segGroup.name = `${wallNames[k]}_SEG_${sIdx + 1}`;
      segGroup.position.set(cx, 0, cz);
      segGroup.rotation.y = Math.atan2(outX, outZ);

      const bodyH = WALL_HEIGHT - 1.5 + embedDepth;
      const bodyMesh = new THREE.Mesh(
        new THREE.BoxGeometry(segLen, bodyH, WALL_THICKNESS),
        materials.fortressStone,
      );
      bodyMesh.position.y = bodyH * 0.5 - embedDepth;
      segGroup.add(bodyMesh);

      const plinthMesh = new THREE.Mesh(
        new THREE.BoxGeometry(segLen, 5.2 + embedDepth, WALL_THICKNESS + 0.65),
        materials.fortressStoneDark,
      );
      plinthMesh.position.y = (5.2 + embedDepth) * 0.5 - embedDepth;
      segGroup.add(plinthMesh);

      const cornice = new THREE.Mesh(
        new THREE.BoxGeometry(segLen, 1.15, WALL_THICKNESS + 0.72),
        materials.fortressStoneDark,
      );
      cornice.position.y = 28.1;
      segGroup.add(cornice);

      const outerParapet = new THREE.Mesh(
        new THREE.BoxGeometry(segLen, 1.35, 1.15),
        materials.fortressStone,
      );
      outerParapet.position.set(0, 29.18, WALL_THICKNESS * 0.5 - 0.58);
      segGroup.add(outerParapet);

      const innerLedge = new THREE.Mesh(
        new THREE.BoxGeometry(segLen, 1.15, 0.95),
        materials.fortressStoneDark,
      );
      innerLedge.position.set(0, 29.08, -WALL_THICKNESS * 0.5 + 0.48);
      segGroup.add(innerLedge);

      segGroup.updateMatrixWorld(true);
      registerSolidFootprint({
        id: segGroup.name,
        name: segGroup.name,
        box: new THREE.Box3().setFromObject(segGroup),
        category: 'wall',
        embedDepth,
        allowWallContact: true,
      });

      fortressMerger.addMeshParts(segGroup);

      // Outer structural buttresses
      const buttressSpacing = 13.5;
      for (let s = sStart + 6.5; s < sEnd - 6.5; s += buttressSpacing) {
        const bx = outX * (TOWN_APOTHEM + 0.65) + tanX * s;
        const bz = outZ * (TOWN_APOTHEM + 0.65) + tanZ * s;
        dummy.position.set(bx, 12.2, bz);
        dummy.rotation.set(0, Math.atan2(outX, outZ), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        buttressMatrices.push(dummy.matrix.clone());
      }

      // Outer crenellated merlons
      const merlonSpacing = 3.2;
      for (let s = sStart + 1.6; s < sEnd - 1.6; s += merlonSpacing) {
        const mx = outX * (TOWN_APOTHEM - 0.58) + tanX * s;
        const mz = outZ * (TOWN_APOTHEM - 0.58) + tanZ * s;
        dummy.position.set(mx, 30.42, mz);
        dummy.rotation.set(0, Math.atan2(outX, outZ), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        merlonMatrices.push(dummy.matrix.clone());
      }
    }

    // Inner fortress wall-face anti-climb spike tiers (strictly INWARD facing the town; ZERO spikes on the outside!)
    const innerUpperDir = new THREE.Vector3(
      -outX * Math.cos(0.60),
      -Math.sin(0.60), // ~34° inward & downward anti-climb tier facing town
      -outZ * Math.cos(0.60),
    ).normalize();
    const qInnerUpper = new THREE.Quaternion().setFromUnitVectors(up, innerUpperDir);

    const innerMidDir = new THREE.Vector3(
      -outX * Math.cos(0.54),
      -Math.sin(0.54), // ~31° inward & downward anti-climb tier facing town
      -outZ * Math.cos(0.54),
    ).normalize();
    const qInnerMid = new THREE.Quaternion().setFromUnitVectors(up, innerMidDir);

    const innerLowerDir = new THREE.Vector3(
      -outX * Math.cos(0.48),
      -Math.sin(0.48), // ~28° inward & downward tier clearing town roofs
      -outZ * Math.cos(0.48),
    ).normalize();
    const qInnerLower = new THREE.Quaternion().setFromUnitVectors(up, innerLowerDir);

    for (let sIdx = 0; sIdx < spans.length; sIdx++) {
      const [sStart, sEnd] = spans[sIdx];
      const safeStart = Math.max(sStart + 1.8, -sideFullLen * 0.455);
      const safeEnd = Math.min(sEnd - 1.8, sideFullLen * 0.455);

      // Three Dense Inner Wall-Face Anti-Climb Tiers (y = 13.4m, 18.6m, 23.8m facing strictly inward toward town)
      const innerWallBelts: Array<{
        y: number;
        step: number;
        offset: number;
        quat: THREE.Quaternion;
        sx: number;
        sy: number;
      }> = [
        { y: 23.8, step: 1.36, offset: 0.4, quat: qInnerUpper, sx: 0.94, sy: 0.88 },
        { y: 18.6, step: 1.42, offset: 1.05, quat: qInnerMid, sx: 0.92, sy: 0.84 },
        { y: 13.4, step: 1.48, offset: 0.55, quat: qInnerLower, sx: 0.88, sy: 0.78 },
      ];
      for (const belt of innerWallBelts) {
        for (let s = safeStart + belt.offset; s <= safeEnd - 0.4; s += belt.step) {
          if (k === 4 && s >= 12.0 && s <= 68.0) continue; // Clear West Wall inner rampart staircase
          if (k === 2 && s >= 40.0) continue; // Clear South Wall inner rampart staircase
          const bx = outX * (WALL_INNER_APOTHEM + 0.08) + tanX * s;
          const bz = outZ * (WALL_INNER_APOTHEM + 0.08) + tanZ * s;
          dummy.position.set(bx, belt.y, bz);
          dummy.quaternion.copy(belt.quat);
          dummy.scale.set(belt.sx, belt.sy, belt.sx);
          dummy.updateMatrix();
          wallDefenseSpikeMatrices.push(dummy.matrix.clone());
        }
      }
    }

    // PASS 4.5 #6: Massive 4.0m forged-iron barbed palisade spears angled strictly 45° INWARD!
    const inwardX = -outX;
    const inwardZ = -outZ;
    spikeDir.set(inwardX * Math.SQRT1_2, Math.SQRT1_2, inwardZ * Math.SQRT1_2).normalize();
    qAlign.setFromUnitVectors(up, spikeDir);

    const spikeSpacing = 1.08;
    const innerEdgeApothem = WALL_INNER_APOTHEM + 0.25;
    let recordedSample = false;

    for (let s = -sideFullLen * 0.48; s <= sideFullLen * 0.48; s += spikeSpacing) {
      const baseX = outX * innerEdgeApothem + tanX * s;
      const baseZ = outZ * innerEdgeApothem + tanZ * s;
      // Spear geometry is pivoted cleanly at base y = 0 pointing along +Y -> mounts flush on inner top lip!
      dummy.position.set(baseX, SPIKE_LEDGE_Y, baseZ);
      dummy.quaternion.copy(qAlign);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      spikeMatrices.push(dummy.matrix.clone());

      if (!recordedSample && Math.abs(s) < 1.5) {
        recordedSample = true;
        spikeAuditSamples.push({
          wallName: wallNames[k],
          position: [baseX, SPIKE_LEDGE_Y, baseZ],
          tipVector: [spikeDir.x, spikeDir.y, spikeDir.z],
          inwardTargetDir: [inwardX, 0, inwardZ],
        });
      }
    }
  }

  // Instanced Outer Buttresses (1 draw call)
  const buttressGeo = new RoundedBoxGeometry(2.1, 26.8, 1.8, 1, 0.08);
  const instButtresses = new THREE.InstancedMesh(
    buttressGeo,
    materials.fortressStoneDark,
    buttressMatrices.length,
  );
  instButtresses.name = 'FORTRESS_OUTER_BUTTRESSES';
  instButtresses.castShadow = true;
  instButtresses.receiveShadow = true;
  for (let i = 0; i < buttressMatrices.length; i++) {
    instButtresses.setMatrixAt(i, buttressMatrices[i]);
  }
  instButtresses.instanceMatrix.needsUpdate = true;
  instButtresses.computeBoundingSphere();
  fortressGroup.add(instButtresses);

  // Instanced Outer Merlons (1 draw call)
  const merlonGeo = new RoundedBoxGeometry(1.75, 1.28, 1.15, 1, 0.05);
  const instMerlons = new THREE.InstancedMesh(
    merlonGeo,
    materials.fortressStone,
    merlonMatrices.length,
  );
  instMerlons.name = 'FORTRESS_OUTER_MERLONS';
  instMerlons.castShadow = true;
  instMerlons.receiveShadow = true;
  for (let i = 0; i < merlonMatrices.length; i++) {
    instMerlons.setMatrixAt(i, merlonMatrices[i]);
  }
  instMerlons.instanceMatrix.needsUpdate = true;
  instMerlons.computeBoundingSphere();
  fortressGroup.add(instMerlons);

  // Instanced 4.0m Thick Barbed Forged-Iron Palisade Spears (1 draw call — unmistakable silhouette!)
  const spikeGeo = buildMassiveBarbedSpearGeometry(SPIKE_LENGTH);
  const instSpikes = new THREE.InstancedMesh(
    spikeGeo,
    materials.rustedIron,
    spikeMatrices.length,
  );
  instSpikes.name = 'FORTRESS_INWARD_IRON_SPIKES_45DEG';
  instSpikes.castShadow = true;
  instSpikes.receiveShadow = true;
  instSpikes.userData.spikeAuditSamples = spikeAuditSamples;
  instSpikes.userData.spikeLengthM = SPIKE_LENGTH;
  for (let i = 0; i < spikeMatrices.length; i++) {
    instSpikes.setMatrixAt(i, spikeMatrices[i]);
  }
  instSpikes.instanceMatrix.needsUpdate = true;
  instSpikes.computeBoundingSphere();
  fortressGroup.add(instSpikes);

  // 2. Build 8 Square 36.0m Corner Watchtowers (all 152 sub-meshes merged into fortressMerger!)
  const towerNames = [
    'WATCHTOWER_ESE',
    'WATCHTOWER_SSE',
    'WATCHTOWER_SSW',
    'WATCHTOWER_WSW',
    'WATCHTOWER_WNW',
    'WATCHTOWER_NNW',
    'WATCHTOWER_NNE',
    'WATCHTOWER_ENE',
  ];

  const towerWidth = 14.5;
  const towerEmbed = 2.0;

  for (let k = 0; k < 8; k++) {
    const cornerAng = ((k + 0.5) * Math.PI) / 4;
    const tx = Math.cos(cornerAng) * (cornerRadius - 3.6);
    const tz = Math.sin(cornerAng) * (cornerRadius - 3.6);

    const tower = new THREE.Group();
    tower.name = towerNames[k];
    tower.position.set(tx, 0, tz);
    tower.rotation.y = -cornerAng + Math.PI / 4;

    const tPlinth = new THREE.Mesh(
      new RoundedBoxGeometry(towerWidth + 1.3, 6.2 + towerEmbed, towerWidth + 1.3, 1, 0.14),
      materials.fortressStoneDark,
    );
    tPlinth.position.y = (6.2 + towerEmbed) * 0.5 - towerEmbed;
    tower.add(tPlinth);

    const shaftH = TOWER_HEIGHT - 1.2;
    const tShaft = new THREE.Mesh(
      new RoundedBoxGeometry(towerWidth, shaftH, towerWidth, 1, 0.16),
      materials.fortressStone,
    );
    tShaft.position.y = shaftH * 0.5;
    tower.add(tShaft);

    const tCrown = new THREE.Mesh(
      new RoundedBoxGeometry(towerWidth + 1.6, 1.8, towerWidth + 1.6, 1, 0.1),
      materials.fortressStoneDark,
    );
    tCrown.position.y = TOWER_HEIGHT - 1.1;
    tower.add(tCrown);

    const halfT = (towerWidth + 0.5) * 0.5;
    const merlonOffsets = [-5.2, -1.75, 1.75, 5.2];
    for (const mo of merlonOffsets) {
      for (const s of [-1, 1]) {
        const m1 = new THREE.Mesh(
          new THREE.BoxGeometry(2.0, 1.65, 1.15),
          materials.fortressStone,
        );
        m1.position.set(mo, TOWER_HEIGHT + 0.5, s * halfT);
        tower.add(m1);

        const m2 = new THREE.Mesh(
          new THREE.BoxGeometry(1.15, 1.65, 2.0),
          materials.fortressStone,
        );
        m2.position.set(s * halfT, TOWER_HEIGHT + 0.5, mo);
        tower.add(m2);
      }
    }

    tower.updateMatrixWorld(true);
    registerSolidFootprint({
      id: tower.name,
      name: tower.name,
      box: new THREE.Box3().setFromObject(tower),
      category: 'tower',
      embedDepth: towerEmbed,
      allowWallContact: true,
    });

    fortressMerger.addMeshParts(tower);

  }

  // Inner town-facing below-parapet spikes ONLY on the 4 West & East Gatehouse Barbican Towers (100% hidden from outside!)
  const gatePierShaftHalfX = (WALL_THICKNESS + 3.8 - 0.16) * 0.5;
  for (const gateSide of [-1, 1]) {
    const cx = gateSide * (TOWN_APOTHEM - WALL_THICKNESS * 0.5 + 0.5);
    const outDirX = gateSide;

    const gDirInDown = new THREE.Vector3(
      -outDirX * Math.cos(0.54),
      -Math.sin(0.54),
      0,
    ).normalize();
    const qGateInDown = new THREE.Quaternion().setFromUnitVectors(up, gDirInDown);

    for (const pierSide of [-1, 1]) {
      const cz = pierSide * 9.8;
      // Three anti-climb shaft rows strictly on the inner town-facing X face below the 30m wall line
      for (const gy of [26.2, 19.6, 13.0]) {
        for (const oz of [-2.2, 0.0, 2.2]) {
          dummy.position.set(cx - outDirX * gatePierShaftHalfX, gy, cz + oz);
          dummy.quaternion.copy(qGateInDown);
          dummy.scale.set(0.86, 0.78, 0.86);
          dummy.updateMatrix();
          wallDefenseSpikeMatrices.push(dummy.matrix.clone());
        }
      }
    }
  }

  // Single GPU InstancedMesh for ALL Inner Fortress Wall & Tower Anti-Climb Defense Spikes (+1 draw call!)
  const instWallDefenseSpikes = new THREE.InstancedMesh(
    spikeGeo,
    materials.rustedIron,
    wallDefenseSpikeMatrices.length,
  );
  instWallDefenseSpikes.name = 'FORTRESS_WALL_DEFENSE_SPIKES';
  instWallDefenseSpikes.castShadow = true;
  instWallDefenseSpikes.receiveShadow = true;
  for (let i = 0; i < wallDefenseSpikeMatrices.length; i++) {
    instWallDefenseSpikes.setMatrixAt(i, wallDefenseSpikeMatrices[i]);
  }
  instWallDefenseSpikes.instanceMatrix.needsUpdate = true;
  instWallDefenseSpikes.computeBoundingSphere();
  fortressGroup.add(instWallDefenseSpikes);

  // 3. West Gatehouse (+ Grounded West Gate Guard Anchor) + Full Matching East Gatehouse + Inner Rampart Access
  const westGate = buildWestGatehouse(materials, lanternLights, fortressMerger);
  westGate.add(
    buildGateGuardAnchor(
      'ANCHOR_WEST_GATE_GUARD',
      materials,
      -WALL_INNER_APOTHEM + 3.6,
      5.8,
      Math.PI * 0.5,
    ),
  );
  fortressGroup.add(westGate);

  const { eastGateGroup, setEastGateOpenFactor } = buildEastExitGate(
    materials,
    lanternLights,
    fortressMerger,
  );
  fortressGroup.add(eastGateGroup);

  fortressGroup.add(
    buildRampartAccessAndWatchtowerClimbers(materials, cornerRadius, fortressMerger),
  );

  // Flush all merged fortress stone/timber/iron/lantern geometry into ~6 total draw calls!
  fortressMerger.flushInto(fortressGroup, 'FORTRESS_MERGED_SHELL', true, true);

  return { fortressGroup, lanternLights, setEastGateOpenFactor };
}

/**
 * Pass 4.5 Consolidated Rampart Access & Watchtower Climbers (~6 draw calls total, down from ~260!):
 * - Merges all stone stair ramps/landings/parapets, timber catwalks/rails, and locked iron security gates
 *   into fortressMerger while keeping named anchor groups (`RAMPART_SECURITY_GATE_WEST`, `RAMPART_SECURITY_GATE_SOUTH`)
 *   and single InstancedMeshes for stair steps and ladder rungs.
 */
function buildRampartAccessAndWatchtowerClimbers(
  materials: WorldMaterialBank,
  cornerRadius: number,
  fortressMerger: MaterialBucketMerger,
): THREE.Group {
  const accessGroup = new THREE.Group();
  accessGroup.name = 'INNER_RAMPART_ACCESS_AND_CLIMBERS';

  const stepMatrices: THREE.Matrix4[] = [];
  const ladderRungMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  const buildLockedGateGeometry = (
    parentGroup: THREE.Group,
    localX: number,
    localY: number,
    localZ: number,
    localRotY: number,
    width = 2.0,
    height = 2.65,
  ) => {
    const g = new THREE.Group();
    g.position.set(localX, localY, localZ);
    g.rotation.y = localRotY;

    for (const sx of [-width * 0.5 - 0.16, width * 0.5 + 0.16]) {
      const post = new THREE.Mesh(
        new RoundedBoxGeometry(0.32, height + 0.2, 0.42, 1, 0.03),
        materials.fortressStoneDark,
      );
      post.position.set(sx, (height + 0.2) * 0.5, 0);
      g.add(post);
    }
    const lintel = new THREE.Mesh(
      new RoundedBoxGeometry(width + 0.72, 0.36, 0.46, 1, 0.03),
      materials.fortressStoneDark,
    );
    lintel.position.set(0, height + 0.18, 0);
    g.add(lintel);

    const barCount = 7;
    const vBarGeo = new THREE.BoxGeometry(0.06, height - 0.08, 0.06);
    for (let i = 0; i < barCount; i++) {
      const bx = -width * 0.44 + (i / (barCount - 1)) * (width * 0.88);
      const bar = new THREE.Mesh(vBarGeo, materials.rustedIron);
      bar.position.set(bx, height * 0.5, 0);
      g.add(bar);
    }
    for (const cy of [0.35, height * 0.5, height - 0.28]) {
      const cross = new THREE.Mesh(
        new THREE.BoxGeometry(width - 0.04, 0.09, 0.09),
        materials.rustedIron,
      );
      cross.position.set(0, cy, 0);
      g.add(cross);
    }
    const lockBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.28, 0.16),
      materials.castIronDark,
    );
    lockBox.position.set(width * 0.34, height * 0.48, 0.04);
    g.add(lockBox);

    parentGroup.add(g);
  };

  const buildInnerStoneStaircase = (
    name: string,
    gateName: string,
    worldPos: THREE.Vector3,
    rotY: number,
  ) => {
    // Keep named security gate anchor for audit & Blender semantic tree
    const gateAnchor = new THREE.Group();
    gateAnchor.name = gateName;
    gateAnchor.position.copy(worldPos);
    gateAnchor.rotation.y = rotY;
    accessGroup.add(gateAnchor);

    const sg = new THREE.Group();
    sg.name = name;
    sg.position.copy(worldPos);
    sg.rotation.y = rotY;

    const stairW = 2.4;
    const totalRise = 28.5;
    const flightCount = 3;
    const flightRise = totalRise / flightCount;
    const flightRun = 13.0;
    const landingRun = 2.8;

    let curX = 0;
    let curY = 0;

    buildLockedGateGeometry(sg, curX - 0.35, 0.0, stairW * 0.5, Math.PI * 0.5, 2.05, 2.7);

    const parentMat = new THREE.Matrix4().compose(
      worldPos,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
      new THREE.Vector3(1, 1, 1),
    );

    for (let f = 0; f < flightCount; f++) {
      const rampBase = new THREE.Mesh(
        new THREE.BoxGeometry(flightRun, curY + flightRise * 0.5 + 0.4, stairW),
        materials.fortressStone,
      );
      rampBase.position.set(
        curX + flightRun * 0.5,
        (curY + flightRise * 0.5 - 0.4) * 0.5,
        stairW * 0.5,
      );
      sg.add(rampBase);

      const stepCount = 26;
      const stepRise = flightRise / stepCount;
      const stepTread = flightRun / stepCount;
      for (let i = 0; i < stepCount; i++) {
        dummy.position.set(
          curX + (i + 0.5) * stepTread,
          curY + (i + 0.5) * stepRise,
          stairW * 0.5,
        );
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        stepMatrices.push(new THREE.Matrix4().multiplyMatrices(parentMat, dummy.matrix));
      }

      const slopeLen = Math.hypot(flightRun, flightRise);
      const slopeAng = Math.atan2(flightRise, flightRun);
      const railWall = new THREE.Mesh(
        new THREE.BoxGeometry(slopeLen, 1.05, 0.28),
        materials.fortressStoneDark,
      );
      railWall.position.set(
        curX + flightRun * 0.5,
        curY + flightRise * 0.5 + 0.65,
        stairW - 0.12,
      );
      railWall.rotation.z = slopeAng;
      sg.add(railWall);

      curX += flightRun;
      curY += flightRise;

      const landH = curY + 0.4;
      const landing = new THREE.Mesh(
        new THREE.BoxGeometry(landingRun, landH, stairW + 0.1),
        materials.fortressStone,
      );
      landing.position.set(curX + landingRun * 0.5, (curY - 0.4) * 0.5, stairW * 0.5);
      sg.add(landing);

      const landRail = new THREE.Mesh(
        new THREE.BoxGeometry(landingRun + 0.2, 1.05, 0.28),
        materials.fortressStoneDark,
      );
      landRail.position.set(curX + landingRun * 0.5, curY + 0.52, stairW - 0.12);
      sg.add(landRail);

      if (f === 0) {
        buildLockedGateGeometry(
          sg,
          curX + landingRun * 0.5,
          curY,
          stairW * 0.5,
          Math.PI * 0.5,
          2.0,
          2.55,
        );
      }

      curX += landingRun;
    }

    fortressMerger.addMeshParts(sg);
  };

  buildInnerStoneStaircase(
    'RAMPART_STAIRS_WEST_WALL',
    'RAMPART_SECURITY_GATE_WEST',
    new THREE.Vector3(-WALL_INNER_APOTHEM, 0, -17.5),
    Math.PI * 0.5,
  );
  buildInnerStoneStaircase(
    'RAMPART_STAIRS_SOUTH_WALL',
    'RAMPART_SECURITY_GATE_SOUTH',
    new THREE.Vector3(-48.0, 0, WALL_INNER_APOTHEM),
    Math.PI,
  );

  // Single InstancedMesh for ALL rampart stair stone treads across both walls (1 draw call!)
  const stepGeo = new THREE.BoxGeometry(0.54, 0.42, 2.46);
  const instSteps = new THREE.InstancedMesh(
    stepGeo,
    materials.fortressStoneDark,
    stepMatrices.length,
  );
  instSteps.name = 'RAMPART_STEPS_INSTANCED';
  instSteps.castShadow = true;
  instSteps.receiveShadow = true;
  for (let i = 0; i < stepMatrices.length; i++) {
    instSteps.setMatrixAt(i, stepMatrices[i]);
  }
  instSteps.instanceMatrix.needsUpdate = true;
  instSteps.computeBoundingSphere();
  accessGroup.add(instSteps);

  // 8 Watchtower Climber Catwalks & Locked Climber Gates (all merged into fortressMerger!)
  for (let k = 0; k < 8; k++) {
    const cornerAng = ((k + 0.5) * Math.PI) / 4;
    const tx = Math.cos(cornerAng) * (cornerRadius - 3.6);
    const tz = Math.sin(cornerAng) * (cornerRadius - 3.6);
    const inX = -Math.cos(cornerAng);
    const inZ = -Math.sin(cornerAng);
    const tanX = -inZ;
    const tanZ = inX;

    const climber = new THREE.Group();
    const cx = tx + inX * 8.15;
    const cz = tz + inZ * 8.15;
    const faceInYaw = Math.atan2(inX, inZ);
    climber.position.set(cx, 28.5, cz);
    climber.rotation.y = faceInYaw;

    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(6.8, 0.24, 2.1),
      materials.weatheredTimber,
    );
    deck.position.set(0, 0.12, 0.35);
    climber.add(deck);

    const subDeck = new THREE.Mesh(
      new THREE.BoxGeometry(5.6, 0.22, 1.85),
      materials.weatheredTimber,
    );
    subDeck.position.set(0.4, -4.3, 0.45);
    climber.add(subDeck);

    for (const px of [-2.8, 0, 2.8]) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 7.6, 0.24),
        materials.houseTimberDark,
      );
      post.position.set(px, -2.5, 1.25);
      climber.add(post);
    }

    const handRail = new THREE.Mesh(
      new THREE.BoxGeometry(6.8, 0.14, 0.14),
      materials.weatheredTimber,
    );
    handRail.position.set(0, 1.25, 1.28);
    climber.add(handRail);

    buildLockedGateGeometry(climber, -1.8, 0.24, 0.35, Math.PI * 0.5, 1.45, 2.25);

    const ladderH = 8.4;
    const ladderTilt = -0.22;
    for (const sx of [-0.36, 0.36]) {
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, ladderH, 0.14),
        materials.houseTimberDark,
      );
      rail.position.set(1.55 + sx, ladderH * 0.48, 0.15);
      rail.rotation.x = ladderTilt;
      climber.add(rail);
    }

    fortressMerger.addMeshParts(climber);

    const rungCount = 20;
    for (let r = 0; r < rungCount; r++) {
      const frac = (r + 0.5) / rungCount;
      const ry = 28.8 + frac * 7.8;
      const localZ = 0.95 - frac * 1.65;
      const wx = cx + tanX * 1.55 + inX * localZ;
      const wz = cz + tanZ * 1.55 + inZ * localZ;
      dummy.position.set(wx, ry, wz);
      dummy.rotation.set(0, faceInYaw, Math.PI * 0.5);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      ladderRungMatrices.push(dummy.matrix.clone());
    }
  }

  const rungGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.76, 6);
  const instRungs = new THREE.InstancedMesh(
    rungGeo,
    materials.rustedIron,
    ladderRungMatrices.length,
  );
  instRungs.name = 'WATCHTOWER_LADDER_RUNGS_INSTANCED';
  instRungs.castShadow = false;
  for (let i = 0; i < ladderRungMatrices.length; i++) {
    instRungs.setMatrixAt(i, ladderRungMatrices[i]);
  }
  instRungs.instanceMatrix.needsUpdate = true;
  instRungs.computeBoundingSphere();
  accessGroup.add(instRungs);

  return accessGroup;
}
