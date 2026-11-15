import * as THREE from 'three';

const steel = 0x314551;
const armor = 0x18262e;
const seam = 0x0b141c;
const amber = 0xe8864e;
const cyan = 0x75dff4;

const surfaceVertex = /* glsl */ `
  varying vec2 panelUV;
  void main() {
    panelUV = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

function bridgeMetal(color = 0xffffff) {
  const material = new THREE.MeshStandardMaterial({ color, roughness: .75, metalness: .23 });
  material.onBeforeCompile = shader => {
    const varyings = /* glsl */ `
      varying vec3 bridgePosition;
      varying vec3 bridgeFace;
      varying vec2 bridgeUV;
    `;
    shader.vertexShader = varyings + shader.vertexShader.replace('#include <begin_vertex>', /* glsl */ `
      #include <begin_vertex>
      vec4 bridgeVertex = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        bridgeVertex = instanceMatrix * bridgeVertex;
      #endif
      bridgePosition = (modelMatrix * bridgeVertex).xyz;
      bridgeFace = abs(normal);
      bridgeUV = uv;
    `);
    shader.fragmentShader = varyings + /* glsl */ `
      float metalHash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * 0.1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float metalNoise(vec2 p) {
        vec2 cell = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(metalHash(cell), metalHash(cell + vec2(1, 0)), f.x),
                   mix(metalHash(cell + vec2(0, 1)), metalHash(cell + vec2(1, 1)), f.x), f.y);
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', /* glsl */ `
      #include <color_fragment>
      // Sample along each box face at the same scale, including long beams and thin trim.
      vec2 surface = bridgePosition.xy * bridgeFace.z +
                     bridgePosition.xz * bridgeFace.y +
                     bridgePosition.zy * bridgeFace.x;
      float footprint = max(length(dFdx(surface)), length(dFdy(surface)));
      float mottling = metalNoise(surface * 2.6);
      float abrasion = metalNoise(surface * vec2(4.0, 52.0));
      abrasion = mix(abrasion, 0.5, smoothstep(0.009, 0.057, footprint));
      vec2 scratchUV = mat2(0.999, -0.045, 0.045, 0.999) * surface * vec2(3.3, 20.0);
      vec2 scratchCell = floor(scratchUV);
      float scratchSeed = metalHash(scratchCell);
      vec2 scratch = fract(scratchUV) - vec2(0.5, 0.31 + 0.38 * metalHash(scratchCell + 82.0));
      scratch.y += scratch.x * (scratchSeed - 0.94) * 2.2;
      float scratchWidth = max(0.03, fwidth(scratchUV.y));
      float scratchLine = (1.0 - smoothstep(0.012, scratchWidth + 0.012, abs(scratch.y)))
                          * (1.0 - smoothstep(0.08, 0.37, abs(scratch.x)));
      scratchLine *= smoothstep(0.88, 0.99, scratchSeed) * (1.0 - smoothstep(0.008, 0.065, footprint));

      vec2 toEdge = min(bridgeUV, 1.0 - bridgeUV) / max(fwidth(bridgeUV), vec2(0.00001));
      float edgeWear = (1.0 - smoothstep(0.45, 1.8, min(toEdge.x, toEdge.y)))
                       * smoothstep(0.28, 0.82, metalNoise(surface * 21.0));
      diffuseColor.rgb *= 0.65 + mottling * 0.53 + abrasion * 0.22;
      diffuseColor.rgb += vec3(0.024, 0.036, 0.046) * (scratchLine * 0.55 + edgeWear * 0.7);
    `).replace('#include <roughnessmap_fragment>', /* glsl */ `
      #include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor + mottling * 0.21 - 0.105 - edgeWear * 0.18, 0.4, 1.0);
    `);
  };
  return material;
}

export function buildBridge(scene: THREE.Scene) {
  const plates: { matrix: THREE.Matrix4; color: number }[] = [];
  const lights: typeof plates = [];
  const part = new THREE.Object3D();
  function box(x: number, y: number, z: number, w: number, h: number, d: number, color: number, angle = 0, lit = false) {
    part.position.set(x, y, z);
    part.rotation.z = angle;
    part.scale.set(w, h, d);
    part.updateMatrix();
    (lit ? lights : plates).push({ matrix: part.matrix.clone(), color });
  }

  const vista = new THREE.Mesh(new THREE.PlaneGeometry(56, 34), new THREE.ShaderMaterial({
    vertexShader: surfaceVertex,
    fragmentShader: /* glsl */ `
      varying vec2 panelUV;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        vec2 p = panelUV * vec2(56.0, 34.0);
        vec2 cell = floor(p * 12.0);
        float star = 1.0 - smoothstep(0.02, 0.20, length(fract(p * 12.0) - 0.5));
        star *= pow(hash(cell), 35.0);
        float band = exp(-abs(p.y - 16.5 - 0.5 * sin(p.x * 0.24)) * 0.46);
        vec3 color = vec3(0.003, 0.007, 0.015) + band * vec3(0.009, 0.031, 0.05);
        color += star * vec3(0.45, 0.65, 0.78);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }));
  vista.position.set(5.5, 2.6, -9);
  scene.add(vista);

  box(5.5, -.55, .6, 32, .65, 11, seam);
  box(5.5, 5.75, -.8, 32, .65, 8, armor);
  box(5.5, 12.46, -4.35, 46, 14, .5, 0x0e1b25);
  box(5.5, -8.24, -4.35, 46, 15, .5, 0x0b161f);
  box(5.5, 5.25, -2.6, 32, .33, .65, steel);
  box(5.5, 4.99, -2.25, 32, .14, .42, seam);
  box(5.5, .24, -3.5, 32, 1.03, .48, armor);
  box(5.5, .8, -3.2, 32, .13, .72, steel);

  for (let bay = -2; bay <= 4; bay++) {
    const x = bay * 5.5;
    box(x, -.18, 2, 5.42, .12, 7.9, armor);
    box(x, -.1, 3.3, 4.75, .024, .06, steel);
    box(x, 5.39, .1, 5.34, .17, 2.1, 0x23343e);
    box(x, 5.29, .28, 2.1, .03, .09, 0x5eabbc, 0, true);
    box(x + 2.7, 5.47, -.2, .2, .22, 5.5, steel);
    // Cladding above and below the viewport stays in frame on tall phone screens.
    box(x, 6.71, -3.98, 5.31, 1.58, .25, armor);
    box(x, 6.02, -3.82, 4.89, .16, .1, steel);
    box(x, 6.99, -3.81, 3.84, .19, .08, seam);
    box(x, -1.39, -3.98, 5.31, 1.17, .3, armor);
    box(x, -1.78, -3.8, 4.48, .11, .13, steel);
    for (const side of [-1, 1]) {
      box(x + side * 2.22, -.09, 3.3, .76, .026, .075, amber, 0, true);
      box(x + side * 1.9, 6.34, -3.8, .38, .055, .07, 0x537883, 0, true);
    }
  }

  const screenGeometry = new THREE.PlaneGeometry(1, 1);
  const housingGeometry = new THREE.BoxGeometry(1.25, .69, .16);
  const housingMaterial = bridgeMetal(seam);
  const screen = new THREE.ShaderMaterial({
    uniforms: { trace: { value: new THREE.Color(0xff9150) } },
    vertexShader: surfaceVertex,
    fragmentShader: /* glsl */ `
      varying vec2 panelUV;
      uniform vec3 trace;
      void main() {
        vec2 p = panelUV;
        float grid = max(step(0.94, fract(p.x * 22.0)), step(0.92, fract(p.y * 12.0)));
        float row = floor(p.y * 18.0);
        float bars = step(0.69, fract(p.y * 18.0)) * step(p.x, 0.16 + 0.29 * fract(sin(row * 61.4) * 471.4));
        vec2 center = (p - vec2(0.73, 0.49)) * vec2(1.0, 0.61);
        float radius = length(center);
        float radar = 1.0 - smoothstep(0.002, 0.008, abs(radius - 0.15));
        radar += 0.6 * (1.0 - smoothstep(0.002, 0.006, abs(radius - 0.095)));
        radar += 0.38 * step(0.57, atan(center.y, center.x) / 6.283 + 0.5) * step(radius, 0.15);
        float edge = step(0.47, abs(p.y - 0.5)) + step(0.49, abs(p.x - 0.5));
        gl_FragColor = vec4(vec3(0.014, 0.007, 0.007) + trace * (grid * 0.066 + bars * 0.53 + radar * 0.53 + edge * 0.32), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });

  for (const station of [0, 11]) {
    for (const side of [-1, 1]) {
      const x = station + side * 4.12;
      box(x + side * .38, 2.75, -3.28, .62, 4.65, .75, armor, side * .23);
      box(x + side * .34, 2.8, -2.87, .12, 4.2, .12, steel, side * .23);
      box(x - side * .37, 4.54, -2.79, .066, .8, .06, cyan, side * .23, true);
      box(x - side * .48, 4.89, -2.72, 1.64, .41, .4, steel, side * .53);
    }

    box(station, .2, .5, 5.4, .58, 2.45, armor);
    box(station, .49, .5, 6.3, .19, 2.7, steel);
    box(station, .38, 1.87, 5.77, .14, .08, seam);
    box(station, .38, 1.92, 4.6, .024, .028, cyan, 0, true);
    box(station, .58, .33, 4.48, .035, 1.69, seam);
    for (let slot = -4; slot <= 4; slot++) {
      box(station + slot * .22, .24, 1.75, .09, .16, .06, steel, -.19);
    }
    for (const side of [-1, 1]) {
      const x = station + side * 3.85;
      box(x, .27, 1.22, 1.54, .6, 1.55, seam);
      box(x, .62, 1.22, 1.88, .17, 1.72, steel);
      box(x, .54, 2.04, 1.43, .035, .055, amber, 0, true);
    }

    // The low command consoles sit in front of the projector and frame the display.
    for (const offset of [-3.83, -2.6, 2.6, 3.83]) {
      const mount = new THREE.Group();
      mount.position.set(station + offset, .92, 1.4 - (Math.abs(offset) - 2.6) * .18);
      mount.rotation.set(-.49, -offset * .09, 0);
      const housing = new THREE.Mesh(housingGeometry, housingMaterial);
      const panel = new THREE.Mesh(screenGeometry, screen);
      panel.scale.set(1.1, .55, 1);
      panel.position.z = .085;
      mount.add(housing, panel);
      scene.add(mount);
    }
  }

  const cube = new THREE.BoxGeometry();
  for (const [parts, material] of [
    [plates, bridgeMetal()],
    [lights, new THREE.MeshBasicMaterial()],
  ] as const) {
    const batch = new THREE.InstancedMesh(cube, material, parts.length);
    parts.forEach(({ matrix, color }, i) => {
      batch.setMatrixAt(i, matrix);
      batch.setColorAt(i, new THREE.Color(color));
    });
    scene.add(batch);
  }
}
