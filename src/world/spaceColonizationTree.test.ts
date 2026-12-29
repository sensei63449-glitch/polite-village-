import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  SPACE_COLONIZATION_ARCHETYPES,
  buildSpaceColonizationArchetype,
  generateSpaceColonizationSkeleton,
} from './spaceColonizationTree';

test('Runions Space Colonization grows deterministic Pipe Model skeletons for all 4 archetypes', () => {
  const PIPE_EXP = 2.2;

  for (const id of SPACE_COLONIZATION_ARCHETYPES) {
    const a = generateSpaceColonizationSkeleton(id);
    const b = generateSpaceColonizationSkeleton(id);

    // 100% deterministic across runs
    assert.equal(a.nodes.length, b.nodes.length, `${id} node count must be deterministic`);
    assert.ok(a.nodes.length >= 40, `${id} should grow a rich branching skeleton (${a.nodes.length} nodes)`);
    assert.ok(a.heightM >= 9.0 && a.heightM <= 20.5, `${id} height ${a.heightM.toFixed(1)}m within realistic range`);

    // Verify Pipe Model tapering: parent radius >= every child radius and follows r^2.2 = sum(r_child^2.2) (unless clamped at maxRootRadius)
    for (const node of a.nodes) {
      if (node.children.length === 0) continue;
      let sumPow = 0;
      for (const cid of node.children) {
        const child = a.nodes[cid];
        assert.ok(
          node.radius >= child.radius - 1e-5,
          `${id} node ${node.id} parent radius (${node.radius}) must be >= child radius (${child.radius})`,
        );
        sumPow += Math.pow(child.radius, PIPE_EXP);
      }
      const expected = Math.pow(sumPow, 1.0 / PIPE_EXP);
      assert.ok(
        node.radius <= expected + 1e-4,
        `${id} node ${node.id} radius must not exceed Pipe Model sum`,
      );
    }

    // Verify tertiary/secondary branching exists (NOT a single pole!)
    const maxOrder = Math.max(...a.nodes.map((n) => n.branchOrder));
    assert.ok(maxOrder >= 2, `${id} must branch to at least secondary/tertiary order (got ${maxOrder})`);
  }
});

test('Pre-baked Space Colonization archetypes stay low-poly with outward spherical canopy normals and inner AO', () => {
  for (const id of SPACE_COLONIZATION_ARCHETYPES) {
    const arch = buildSpaceColonizationArchetype(id);
    assert.ok(arch.woodTriangles >= 400 && arch.woodTriangles <= 4200, `${id} bark tris=${arch.woodTriangles}`);
    assert.ok(arch.foliageTriangles >= 180 && arch.foliageTriangles <= 2200, `${id} foliage tris=${arch.foliageTriangles}`);
    assert.ok(arch.twigTipCount >= 18, `${id} should dress outer twig tips (${arch.twigTipCount})`);

    const pos = arch.foliageGeo.getAttribute('position') as THREE.BufferAttribute;
    const norm = arch.foliageGeo.getAttribute('normal') as THREE.BufferAttribute;
    const col = arch.foliageGeo.getAttribute('color') as THREE.BufferAttribute;

    let outwardHits = 0;
    let minLum = Infinity;
    let maxLum = -Infinity;
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).sub(arch.crownCenter);
      n.fromBufferAttribute(norm, i);
      if (p.lengthSq() > 0.25 && p.normalize().dot(n) > 0) outwardHits++;
      const lum = (col.getX(i) + col.getY(i) + col.getZ(i)) / 3;
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
    }

    assert.ok(
      outwardHits / pos.count > 0.85,
      `${id} canopy normals must point outward spherically (${((outwardHits / pos.count) * 100).toFixed(1)}%)`,
    );
    assert.ok(
      maxLum - minLum > 0.14,
      `${id} must bake inner-crown vertex AO gradient (span=${(maxLum - minLum).toFixed(3)})`,
    );

    arch.woodGeo.dispose();
    arch.foliageGeo.dispose();
  }
});
