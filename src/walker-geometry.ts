import * as THREE from 'three';
import parts from './assets/walker-concept-parts.json';

/** Flat-shaded shared meshes from build-walker-reference-model.py. */
function geometry(part: keyof typeof parts) {
  const source = parts[part], g = new THREE.BufferGeometry();
  for (const attribute of ['position', 'normal', 'color'] as const) {
    g.setAttribute(attribute, new THREE.Float32BufferAttribute(source[attribute], 3));
  }
  return g;
}
export const walkerHullGeometry = () => geometry('Hull');
export const walkerFootGeometry = () => geometry('Foot');
export const walkerLegGeometry = () => geometry('UpperLeg');
export const walkerLowerLegGeometry = () => geometry('LowerLeg');
export const walkerCannonGeometry = () => geometry('Gun');
export const walkerCanopyGeometry = () => geometry('Glass');
export const walkerMarkerGeometry = () => geometry('Markings');
