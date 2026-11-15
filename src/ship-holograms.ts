import * as THREE from 'three';

const ice = new THREE.Color(0x75defe);

export function holographicGlobe(radius: number, color: string, detail: boolean) {
  return new THREE.Mesh(new THREE.SphereGeometry(radius, detail ? 64 : 32, detail ? 40 : 20), new THREE.ShaderMaterial({
    uniforms: {
      tint: { value: new THREE.Color(color).lerp(ice, detail ? .84 : .56) },
      time: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 surface;
      varying vec3 viewNormal;
      varying vec2 sphericalUV;
      void main() {
        surface = normalize(position);
        viewNormal = normalize(normalMatrix * normal);
        sphericalUV = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 surface;
      varying vec3 viewNormal;
      varying vec2 sphericalUV;
      uniform vec3 tint;
      uniform float time;
      float hash(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }
      float noise(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
          mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
              mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
      }
      float gridline(float p) {
        return 1.0 - smoothstep(0.015, max(0.034, fwidth(p)), abs(fract(p - 0.5) - 0.5));
      }
      void main() {
        vec3 p = normalize(surface) + vec3(3.6, 1.8, -4.0);
        float relief = noise(p * 3.8) * 0.61 + noise(p * 9.1) * 0.24 + noise(p * 23.0) * 0.11 + noise(p * 68.0) * 0.04;
        float land = smoothstep(0.43, 0.47, relief);
        float coast = 1.0 - smoothstep(0.003, 0.018, abs(relief - 0.45));
        float contours = gridline(relief * 22.0) * land;
        float grid = max(gridline(sphericalUV.x * 24.0) * smoothstep(0.01, 0.13, surface.x * surface.x + surface.z * surface.z),
                         gridline(sphericalUV.y * 12.0));
        float scan = 0.72 + 0.28 * sin(surface.y * 260.0);
        float sweep = exp(-abs(surface.y - (fract(time * 0.14 + 0.35) * 2.6 - 1.3)) * 28.0);
        float rim = pow(1.0 - normalize(viewNormal).z, 2.9);
        float emission = 0.13 + land * 0.22 + coast * 0.8 + contours * 0.36 + grid * 0.26;
        gl_FragColor = vec4(tint * (emission * scan + 1.6 * rim + 0.55 * sweep), 0.69 + rim * 0.29);
        #include <colorspace_fragment>
      }
    `,
  }));
}

export function ring(radius: number, width: number, color: number, opacity: number) {
  return new THREE.Mesh(new THREE.RingGeometry(radius - width, radius, 64), new THREE.MeshBasicMaterial({
    color, opacity, transparent: true, side: THREE.DoubleSide, depthWrite: false,
  }));
}

export function displayFrame(isTactical: boolean, isArmory: boolean) {
  const frame = new THREE.Group();
  const panels: number[] = [];
  const marks: number[] = [];
  function stroke(buffer: number[], x: number, y: number, toX: number, toY: number) {
    buffer.push(x, y, 0, toX, toY, 0);
  }
  for (const side of [-1, 1]) {
    const x = side * (isTactical ? 2.22 : 3.56);
    const outer = x + side * (isTactical ? .54 : .4);
    stroke(panels, x, 1.24, x, 3.98);
    stroke(panels, x, 3.98, outer, 4.28);
    stroke(panels, outer, 4.28, outer, 1.59);
    for (let i = 0; i < 19; i++) {
      const y = 1.68 + i * .127;
      const width = i % 5 === 0 ? .34 : .11 + (i * 7 % 9) * .024;
      stroke(marks, x + side * .06, y, x + side * (.06 + width), y);
    }
  }
  const lineGroups = [
    { vertices: panels, color: 0x4aadc8, opacity: .42 },
    { vertices: marks, color: 0xf99157, opacity: isArmory ? .73 : .58 },
  ];
  for (const { vertices, color, opacity } of lineGroups) {
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    frame.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, opacity, transparent: true, depthWrite: false })));
  }
  frame.position.z = -.05;

  const emitter = new THREE.Group();
  emitter.position.set(0, .62, .4);
  emitter.rotation.x = -Math.PI / 2;
  for (const radius of [.38, .74, 1.25, 1.34]) emitter.add(ring(radius, .017, 0x78e9fb, radius === .38 ? .86 : .55));
  frame.add(emitter);

  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.18, .26, 1.38, 32, 1, true), new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 beamUV;
      void main() {
        beamUV = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 beamUV;
      void main() {
        float rays = pow(0.5 + 0.5 * cos(beamUV.x * 150.8), 8.0);
        gl_FragColor = vec4(0.29, 0.76, 1.0, pow(1.0 - beamUV.y, 2.5) * (0.045 + rays * 0.18));
      }
    `,
  }));
  beam.position.set(0, 1.31, .4);
  frame.add(beam);
  return frame;
}

export function armoryProjection() {
  const payload = new THREE.Group();
  const shell = new THREE.MeshStandardMaterial({
    color: 0x133444, emissive: 0x24647b, emissiveIntensity: .48, roughness: .38,
    transparent: true, opacity: .87,
  });
  const strips = new THREE.MeshBasicMaterial({ color: 0x8debff });
  const contacts = new THREE.MeshBasicMaterial({ color: 0xffaa68 });
  const outline = new THREE.LineBasicMaterial({ color: 0x64d8f4, transparent: true, opacity: .52, depthWrite: false });
  function section(geometry: THREE.BufferGeometry, material: THREE.Material, y: number) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = y;
    if (material === shell) mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 15), outline));
    payload.add(mesh);
  }
  section(new THREE.CylinderGeometry(.28, .67, .55, 8), shell, 1.04);
  section(new THREE.CylinderGeometry(.68, .56, .72, 8), shell, .49);
  section(new THREE.CylinderGeometry(.53, .53, .59, 8), strips, -.15);
  section(new THREE.CylinderGeometry(.61, .71, .48, 8), shell, -.63);
  section(new THREE.CylinderGeometry(.72, .49, .26, 8), shell, -1);
  section(new THREE.CylinderGeometry(.68, .68, .055, 8), contacts, .84);
  section(new THREE.CylinderGeometry(.66, .66, .04, 8), contacts, -.86);

  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    const rib = new THREE.Mesh(new THREE.BoxGeometry(.155, .98, .28), shell);
    rib.position.set(Math.sin(angle) * .63, -.19, Math.cos(angle) * .63);
    rib.rotation.y = angle;
    const light = new THREE.Mesh(new THREE.BoxGeometry(.035, .5, .02), strips);
    light.position.set(0, .05, .149);
    rib.add(light);
    payload.add(rib);
  }
  return payload;
}
