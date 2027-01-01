import * as THREE from 'three';

/**
 * Procedural environment map for PBR reflections.
 *
 * Metallic hulls and specular oceans need *something* to reflect. Rather
 * than an expensive realtime cubemap, we render a tiny synthetic "space"
 * scene (deep gradient, a bright sun disc, a few nebula-tinted patches)
 * once at startup through PMREMGenerator. The result feeds
 * `scene.environment`, giving every standard material believable
 * reflections for the cost of a single 256px prefiltered texture.
 *
 * @param {THREE.WebGLRenderer} renderer
 * @param {THREE.Vector3} sunDirection direction *toward* the sun
 * @returns {THREE.Texture}
 */
export function createSpaceEnvironment(renderer, sunDirection) {
  const scene = new THREE.Scene();

  // Deep-space gradient sphere: near-black with a violet-blue cast, viewed
  // from the inside.
  const skyGeom = new THREE.SphereGeometry(50, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {},
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        float h = vDir.y * 0.5 + 0.5;
        vec3 bottom = vec3(0.004, 0.005, 0.012);
        vec3 top = vec3(0.010, 0.014, 0.030);
        vec3 color = mix(bottom, top, h);
        // Faint violet band across the "galactic plane".
        float band = exp(-abs(vDir.y + 0.15) * 6.0);
        color += vec3(0.020, 0.012, 0.030) * band;
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
  scene.add(new THREE.Mesh(skyGeom, skyMat));

  // The sun: a small very bright sphere — dominates specular highlights.
  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(2.4, 16, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(28, 24, 18) }),
  );
  sun.position.copy(sunDirection).normalize().multiplyScalar(40);
  scene.add(sun);

  // A couple of dim colored patches so reflections aren't purely monochrome.
  const patchMat1 = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.02, 0.09) });
  const patch1 = new THREE.Mesh(new THREE.SphereGeometry(8, 8, 6), patchMat1);
  patch1.position.set(-30, 10, -25);
  scene.add(patch1);

  const patchMat2 = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.02, 0.05, 0.07) });
  const patch2 = new THREE.Mesh(new THREE.SphereGeometry(6, 8, 6), patchMat2);
  patch2.position.set(25, -14, 20);
  scene.add(patch2);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(scene, 0.04).texture;

  // Cleanup: the source scene is single-use.
  skyGeom.dispose();
  skyMat.dispose();
  sun.geometry.dispose();
  sun.material.dispose();
  patch1.geometry.dispose();
  patchMat1.dispose();
  patch2.geometry.dispose();
  patchMat2.dispose();
  pmrem.dispose();

  return envMap;
}

/**
 * What ship hulls reflect. Space is too empty to light a hull turned away from
 * the sun, so ships carry their own soft surroundings: a broad cool glow
 * overhead, a warm one on the sun's side, and a thin bright strip at each
 * flank that runs along edges as the ship turns.
 */
export function createShipEnvironment(renderer, sunDirection) {
  const scene = new THREE.Scene();
  const sky = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uSun: { value: sunDirection.clone().normalize() } },
    vertexShader: `varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform vec3 uSun;
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = mix(vec3(0.035, 0.038, 0.05), vec3(0.16, 0.2, 0.27), smoothstep(-0.5, 0.9, d.y));
        float s = max(dot(d, uSun), 0.0);
        c += vec3(1.0, 0.82, 0.6) * (0.25 * s * s + 9.0 * pow(s, 220.0));
        // Overhead panel and the two flank strips.
        c += vec3(0.75, 0.9, 1.1) * 0.9 * smoothstep(0.86, 0.95, d.y);
        float strip = smoothstep(0.11, 0.05, abs(d.y - 0.22));
        c += vec3(0.55, 0.8, 1.1) * 0.8 * strip * smoothstep(0.35, 0.8, abs(d.x));
        c += vec3(0.9, 0.55, 0.35) * 0.3 * strip * smoothstep(0.6, 0.95, abs(d.z));
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
  const geometry = new THREE.SphereGeometry(50, 48, 32);
  scene.add(new THREE.Mesh(geometry, sky));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(scene, 0.01).texture;
  geometry.dispose();
  sky.dispose();
  pmrem.dispose();
  return envMap;
}
