import * as THREE from 'three';
import { applyAtmosphericHaze } from '../hazeShader.js';
import { plantHaze, plantUniforms } from './plantMaterial.js';

/**
 * Distant trees: one camera-facing quad each, all drawn in a single call.
 *
 * Each tree model is photographed once from four sides into an atlas of
 * colour and normals. Because the normals come along, far trees are lit by
 * the same sun as near ones and the change-over between them stays quiet.
 */

const CELL = 256;
const VIEWS = 4;

const BAKE_VERT = /* glsl */ `
  varying vec2 vUv2;
  varying vec3 vN;
  varying float vShade;
  attribute vec3 color;
  uniform mat3 uBasis;
  void main() {
    vUv2 = uv;
    vN = uBasis * normal;
    vShade = color.r;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const BAKE_FRAG = /* glsl */ `
  varying vec2 vUv2;
  varying vec3 vN;
  varying float vShade;
  uniform sampler2D uMap;
  uniform vec3 uTint;
  uniform bool uCut, uNormals;
  void main() {
    vec4 c = texture2D(uMap, vUv2);
    if (uCut && c.a < 0.3) discard;
    // Square-root encoding keeps detail in dark foliage at 8 bits.
    gl_FragColor = uNormals ? vec4(normalize(vN) * 0.5 + 0.5, 1.0) : vec4(sqrt(c.rgb * uTint * vShade), 1.0);
  }
`;

/**
 * @param {THREE.WebGLRenderer} renderer
 * @param {Array<{ parts: Array<{geometry, map, tint, cut}>, height: number }>} trees
 */
export function bakeImpostors(renderer, trees) {
  const width = CELL * VIEWS;
  const height = CELL * trees.length;
  const makeTarget = () => {
    const rt = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true });
    rt.texture.generateMipmaps = true;
    rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
    rt.texture.anisotropy = 4;
    return rt;
  };
  const albedo = makeTarget();
  const normals = makeTarget();
  const camera = new THREE.OrthographicCamera();
  const before = {
    target: renderer.getRenderTarget(), auto: renderer.autoClear,
    color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(),
    shadows: renderer.shadowMap.autoUpdate,
  };
  renderer.autoClear = false;
  renderer.shadowMap.autoUpdate = false;

  // Transparent texels carry a leaf colour so mips don't darken the outline.
  const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { c: { value: new THREE.Vector3() } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform vec3 c; void main() { gl_FragColor = vec4(c, 0.0); }',
  }));
  backdrop.frustumCulled = false;
  const backScene = new THREE.Scene();
  backScene.add(backdrop);

  const sizes = trees.map((tree, row) => {
    const scene = new THREE.Scene();
    const box = new THREE.Box3();
    const materials = tree.parts.map((part) => {
      box.union(part.geometry.boundingBox);
      const material = new THREE.ShaderMaterial({
        side: THREE.DoubleSide, vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG,
        uniforms: {
          uMap: { value: part.map }, uTint: { value: new THREE.Vector3(...part.tint) },
          uCut: { value: !!part.cut }, uNormals: { value: false }, uBasis: { value: new THREE.Matrix3() },
        },
      });
      const mesh = new THREE.Mesh(part.geometry, material);
      mesh.frustumCulled = false;
      scene.add(mesh);
      return material;
    });
    const reach = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z);
    const size = Math.max(tree.height * 1.03, reach * 2.04);
    for (let view = 0; view < VIEWS; view++) {
      const a = (view / VIEWS) * Math.PI * 2;
      const eye = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const right = new THREE.Vector3(-eye.z, 0, eye.x).negate();
      camera.left = -size / 2; camera.right = size / 2; camera.bottom = 0; camera.top = size;
      camera.near = 0.1; camera.far = size * 8;
      camera.position.copy(eye).multiplyScalar(size * 4);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      const basis = new THREE.Matrix3().set(right.x, right.y, right.z, 0, 1, 0, eye.x, eye.y, eye.z);
      for (const [rt, asNormals] of [[albedo, false], [normals, true]]) {
        rt.viewport.set(view * CELL, row * CELL, CELL, CELL);
        rt.scissor.copy(rt.viewport);
        rt.scissorTest = true;
        materials.forEach((m) => { m.uniforms.uNormals.value = asNormals; m.uniforms.uBasis.value.copy(basis); });
        backdrop.material.uniforms.c.value.set(...(asNormals ? [0.5, 0.8, 0.7] : [0.2, 0.24, 0.13]));
        renderer.setRenderTarget(rt);
        renderer.render(backScene, camera);
        renderer.clearDepth();
        renderer.render(scene, camera);
      }
    }
    materials.forEach((m) => m.dispose());
    return size;
  });

  for (const rt of [albedo, normals]) {
    rt.viewport.set(0, 0, width, height);
    rt.scissorTest = false;
  }
  renderer.setRenderTarget(before.target);
  renderer.autoClear = before.auto;
  renderer.shadowMap.autoUpdate = before.shadows;
  renderer.setClearColor(before.color, before.alpha);
  backdrop.geometry.dispose();
  backdrop.material.dispose();
  return { albedo, normals, sizes, rows: trees.length };
}

/** Unit quad standing on its base. */
export function impostorGeometry() {
  const g = new THREE.PlaneGeometry(1, 1);
  g.translate(0, 0.5, 0);
  return g;
}

/**
 * Instances use aInst = (atlas row, yaw, brightness, warmth) and a matrix of
 * translation and uniform scale only.
 * @param {ReturnType<typeof bakeImpostors>} atlas
 * @param {number[]} fade [inStart, inEnd, outStart, outEnd]
 */
export function createImpostorMaterial(atlas, fade) {
  const material = new THREE.MeshStandardMaterial({
    roughness: 0.95, metalness: 0, envMapIntensity: 0.15, side: THREE.DoubleSide,
    map: atlas.albedo.texture, alphaTest: 0.4, alphaToCoverage: true,
  });
  applyAtmosphericHaze(material, plantHaze);
  const hazeHook = material.onBeforeCompile;
  const own = {
    uFade: { value: new THREE.Vector4(...fade) },
    uRows: { value: atlas.rows },
    uNormalAtlas: { value: atlas.normals.texture },
  };
  material.onBeforeCompile = (shader, renderer) => {
    hazeHook(shader, renderer);
    Object.assign(shader.uniforms, plantUniforms, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uViewer;
        uniform vec4 uClear, uFade;
        uniform float uRows;
        attribute vec4 aInst;
        varying vec2 vPlantFade, vAtlas;
        varying vec3 vImpR, vImpU, vImpF, vPlantTint;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec3 iPos = instanceMatrix[3].xyz;
          vec3 iUp = normalize(iPos);
          vec3 toView = uViewer - iPos;
          float iDist = length(toView);
          toView /= iDist;
          vPlantFade = vec2(smoothstep(uFade.x, uFade.y, iDist), 1.0 - smoothstep(uFade.z, uFade.w, iDist));
          if (distance(iPos, uClear.xyz) < uClear.w) vPlantFade.y = 0.0;
          // Lean back towards a viewer overhead so forests don't vanish from the air.
          float rise = clamp(dot(toView, iUp), 0.0, 0.9);
          vec3 flatView = normalize(toView - iUp * dot(toView, iUp));
          vec3 up = normalize(iUp - toView * rise * 0.85);
          vec3 right = normalize(cross(iUp, flatView));
          transformed = (right * position.x + up * position.y) * step(0.001, vPlantFade.x) * vPlantFade.y; // the furthest sink out of sight
          // Which of the four photographs faces the viewer, given the tree's yaw.
          vec3 east = abs(iUp.y) < 0.9 ? normalize(cross(vec3(0.0, 1.0, 0.0), iUp)) : normalize(cross(vec3(1.0, 0.0, 0.0), iUp));
          vec3 north = cross(iUp, east);
          float az = atan(dot(flatView, north), dot(flatView, east)) + aInst.y;
          float view = mod(floor(az / 1.5707963 + 0.5), 4.0);
          vAtlas = vec2((view + clamp(uv.x, 0.004, 0.996)) / 4.0, (aInst.x + clamp(uv.y, 0.004, 0.996)) / uRows);
          vImpR = right; vImpU = iUp; vImpF = flatView;
          vPlantTint = aInst.z * vec3(1.0 + aInst.w, 1.0 + aInst.w * 0.35, 1.0 - aInst.w * 0.5);
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uNormalAtlas;
        varying vec2 vPlantFade, vAtlas;
        uniform float uSnow, uRows;
        varying vec3 vImpR, vImpU, vImpF, vPlantTint;`)
      .replace('#include <map_fragment>', `
        float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (ign < 1.0 - vPlantFade.x) discard;
        vec4 shot = texture2D(map, vAtlas);
        vec2 texel = vAtlas * vec2(textureSize(map, 0));
        float mip = max(0.0, 0.5 * log2(max(dot(dFdx(texel), dFdx(texel)), dot(dFdy(texel), dFdy(texel)))));
        diffuseColor = vec4(shot.rgb * shot.rgb * vPlantTint, shot.a * (1.0 + mip * 0.3));`)
      .replace('#include <normal_fragment_begin>', `
        vec3 nA = texture2D(uNormalAtlas, vAtlas).rgb * 2.0 - 1.0;
        vec3 normal = normalize((viewMatrix * vec4(vImpR * nA.x + vImpU * nA.y + vImpF * nA.z, 0.0)).xyz);
        vec3 nonPerturbedNormal = normal;
        if (uSnow > 0.0) {
          vec2 q = vAtlas * vec2(4.0, uRows);
          float clump = sin(q.x * 31.0 + q.y * 17.0) * sin(q.y * 43.0 - q.x * 12.0) + 0.5 * sin(q.x * 70.0 - q.y * 50.0) * sin(q.y * 88.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.67, 0.74), smoothstep(0.36, 0.86, nA.y + clump * 0.4) * uSnow * 0.75);
        }`);
  };
  material.customProgramCacheKey = () => 'plant-impostor';
  return material;
}
