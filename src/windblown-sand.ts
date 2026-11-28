import * as THREE from 'three';

/** Stationary mineral sand and two translucent-looking gusts in one opaque draw. */
export function windblownSandMaterial(
  texture: THREE.Texture, strength: { value: number }, ground: string, rock: string, halfWidth: number, halfDepth: number,
) {
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(rock).lerp(new THREE.Color(ground), 0.38), roughness: 1,
  });
  const time = { value: 0 };
  const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const started = performance.now();
  material.onBeforeRender = () => {
    time.value = reducedMotion?.matches ? 0 : (performance.now() - started) / 1000;
  };
  material.onBeforeCompile = shader => {
    shader.uniforms.sandMap = { value: texture };
    shader.uniforms.sandStrength = strength;
    shader.uniforms.sandTime = time;
    shader.uniforms.sandBounds = { value: new THREE.Vector2(halfWidth, halfDepth) };
    shader.vertexShader = `varying vec2 vSandPosition;
${shader.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
  vSandPosition = (modelMatrix * vec4(position, 1.0)).xz;`);
    shader.fragmentShader = `uniform sampler2D sandMap;
uniform float sandStrength;
uniform float sandTime;
uniform vec2 sandBounds;
varying vec2 vSandPosition;
${shader.fragmentShader}`.replace('#include <color_fragment>', `#include <color_fragment>
  if (sandStrength > 0.0) {
    // Wind points along +x/+z. World coordinates keep the scale fixed while zooming.
    vec2 p = vec2(dot(vSandPosition, vec2(0.94, 0.342)),
                  dot(vSandPosition, vec2(-0.342, 0.94)));
    float mineral = clamp((texture2D(sandMap, p / 43.0).r - 0.3) * 2.8, 0.0, 1.0);
    float grain = texture2D(sandMap, p / 7.0 + vec2(0.23, 0.61)).r;
    float weather = texture2D(sandMap, p / 19.0 + vec2(0.57, 0.13)).r;
    float basin = clamp((texture2D(sandMap, p / 91.0 + vec2(0.17, 0.43)).r - 0.32) * 3.8, 0.0, 1.0);
    float phase = p.x * (1.6 + basin * 0.7) + mineral * 18.0 + sin(p.y * 0.22 + mineral * 4.0) * 2.0;
    // Fade subpixel ripples instead of letting them shimmer on distant/mobile views.
    float ripple = sin(phase) * (1.0 - smoothstep(0.7, 2.4, fwidth(phase)));
    float rippleShade = pow(max(0.0, -ripple), 3.0);
    diffuseColor.rgb *= 0.59 + mineral * 0.48 + basin * 0.2 + (grain - 0.5) * 0.65 + ripple * 0.045 - rippleShade * 0.08;
    // Eroded contours split into mineral seams and darker, weathered crust patches.
    float seamWidth = max(0.007, fwidth(weather) * 1.2);
    float seam = 1.0 - smoothstep(seamWidth, seamWidth + 0.014, abs(weather - 0.455));
    seam *= smoothstep(0.3, 0.62, mineral);
    float crust = smoothstep(0.45, 0.72, basin) * smoothstep(0.39, 0.52, weather);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.65, 0.6, 0.79), crust * 0.65);
    diffuseColor.rgb *= 1.0 - seam * 0.24;
    float salt = smoothstep(0.55, 0.66, weather) * (1.0 - smoothstep(0.38, 0.56, basin));
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.28, 1.24, 1.31), salt * 0.45);

    // Only the dust moves: elongated masks slide with the wind at different speeds.
    float first = clamp((texture2D(sandMap, vec2((p.x - sandTime * 6.0) / 32.0, p.y / 5.0)).r - 0.3) * 2.8, 0.0, 1.0);
    float second = clamp((texture2D(sandMap, vec2((p.x - sandTime * 8.5) / 51.0, p.y / 9.0) + vec2(0.37, 0.73)).r - 0.3) * 2.8, 0.0, 1.0);
    // Broad travelling fronts stay readable when the whole map is on a phone screen.
    float front = sin((p.x - sandTime * 7.0) * 0.23 + p.y * 0.19 + second * 2.0);
    float gust = smoothstep(0.15, 0.85, front);
    float streaks = smoothstep(0.26, 0.65, first) * 0.6 + smoothstep(0.3, 0.7, second) * 0.4;
    float dust = gust * (0.17 + streaks * 0.4);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(2.0, 1.8, 1.5), dust);

  }
  // Soft contact shading beneath the raised battlefield, with a sunward falloff.
  vec2 contactGap = max(abs(vSandPosition) - sandBounds, vec2(0.0));
  float contact = exp(-dot(contactGap, contactGap) * 0.24);
  vec2 castGap = max(abs(vSandPosition - vec2(2.8, -1.1)) - sandBounds, vec2(0.0));
  float castShadow = exp(-dot(castGap, castGap) * 0.12);
  diffuseColor.rgb *= 1.0 - contact * 0.18 - castShadow * 0.15;`);
  };
  material.customProgramCacheKey = () => 'pluto-windblown-sand-v2';
  return material;
}
