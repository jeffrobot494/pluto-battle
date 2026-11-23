import * as THREE from 'three';

export function makeStartTable(texture: THREE.Texture, count = 3) {
  const group = new THREE.Group();
  const display = new THREE.ShaderMaterial({
    uniforms: { mapArt: { value: texture }, time: { value: 0 } },
    vertexShader: `
      varying vec2 boardUV;
      void main() {
        boardUV = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      uniform sampler2D mapArt;
      uniform float time;
      varying vec2 boardUV;
      float grid(vec2 p, float rate) {
        vec2 f = abs(fract(p * rate - .5) - .5);
        vec2 width = max(fwidth(p * rate), vec2(.01));
        return 1. - min(smoothstep(0., width.x * 1.4, f.x), smoothstep(0., width.y * 1.4, f.y));
      }
      float marker(vec2 p, float phase) {
        float r = length(p);
        float wave = fract(time * .43 + phase);
        return (1. - smoothstep(.006, .015, r)) +
          (1. - smoothstep(.002, .007, abs(r - .022))) * .57 +
          exp(-abs(r - wave * .075) * 220.) * (1. - wave) * .68;
      }
      void main() {
        vec2 p = boardUV - .5;
        float radius = length(p);
        float land = texture2D(mapArt, boardUV).r;
        float angle = atan(p.y, p.x);
        float distanceFromSweep = fract(.16 * time - angle / 6.283185);
        float sweep = exp(-distanceFromSweep * 20.) * smoothstep(.025, .11, radius);
        float contacts = marker(p - vec2(-.16, .19), .27) + marker(p - vec2(.23, .15), .81) +
          marker(p - vec2(.065, -.04), .61) + marker(p - vec2(-.21, -.085), .15);
        vec2 ship = p - vec2(.12 + sin(time * .56) * .14, .06 + cos(time * .56) * .11);
        float enemy = 1. - smoothstep(.013, .022, abs(ship.x) + 1.6 * abs(ship.y + .008));
        float edge = smoothstep(.451, .468, radius) * (1. - smoothstep(.484, .492, radius));
        float ticks = edge * step(.58, fract(angle * 9.55 + .5));
        float value = .019 + land * .87 + grid(p, 24.) * .039 + grid(p, 6.) * .048 +
          sweep * (.13 + land * .84) + contacts * .47 + edge * .40 + ticks * .25;
        vec3 outColor = vec3(.12, .93, .31) * value + vec3(.009, .013, .024);
        outColor += enemy * vec3(1., .17, .06);
        gl_FragColor = vec4(outColor, 1.);
        #include <colorspace_fragment>
      }
    `,
  });
  const trim = new THREE.MeshStandardMaterial({ color: '#6c6195', roughness: .6, metalness: .20 });
  const body = new THREE.MeshStandardMaterial({ color: '#25253c', roughness: .86 });
  const lime = new THREE.MeshBasicMaterial({ color: '#8def6b' });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(3.73, 3.53, .48, 64, 1), body);
  base.position.set(0, -.22, .03);
  base.scale.z = .84;
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(3.78, 3.73, .15, 64, 1), trim);
  rim.position.y = .04;
  rim.scale.z = .84;
  const ring = new THREE.Mesh(new THREE.RingGeometry(3.52, 3.58, 64).rotateX(-Math.PI / 2), lime);
  ring.scale.z = .84;
  ring.position.y = .124;
  const map = new THREE.Mesh(new THREE.CircleGeometry(3.52, 64).rotateX(-Math.PI / 2), display);
  map.position.set(0, .124, 0);
  map.scale.z = .84;
  group.add(base, rim, ring, map);

  const faceGeometry = new THREE.BoxGeometry(1.96, .17, 1.40);
  const edgeGeometry = new THREE.BoxGeometry(2.06, .14, 1.47);
  const border = new THREE.MeshBasicMaterial({ color: '#4a9664' });
  const controls = Array.from({ length: count }, (_, i) => {
    const x = (i - (count - 1) / 2) * 6.36 / count;
    const plate = new THREE.Group();
    plate.scale.x = 3 / count;
    plate.position.set(x, .235, 1.54);
    const face = new THREE.Mesh(faceGeometry, new THREE.MeshStandardMaterial({
      color: i === 0 ? '#173a2e' : '#101f27', emissive: '#79ff8b', emissiveIntensity: i === 0 ? .048 : .019,
      roughness: .74,
    }));
    const edge = new THREE.Mesh(edgeGeometry, border);
    edge.position.y = -.079;
    plate.add(edge, face);
    group.add(plate);
    return { plate, face, idle: face.material.emissiveIntensity };
  });
  return { group, controls, display };
}
