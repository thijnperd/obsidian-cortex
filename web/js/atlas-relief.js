// Bake a north-west hillshade once per height field. The map itself stays
// on Canvas 2D and only ever pans a cached image, even on a software GPU.
import { createProgram } from './gl.js';

const vertex = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = vec2(p.x, 1.0 - p.y);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const fragment = `#version 300 es
precision highp float;
uniform sampler2D elevation;
in vec2 uv;
out vec4 color;

float heightAt(vec2 offset) {
  return texture(elevation, uv + offset / vec2(textureSize(elevation, 0))).r;
}

vec2 slope(float span) {
  vec2 d = vec2(span, 0.0);
  return vec2(heightAt(d.xy) - heightAt(-d.xy),
              heightAt(d.yx) - heightAt(-d.yx)) / span;
}

void main() {
  float h = heightAt(vec2(0.0));
  vec2 grad = mix(slope(0.7), slope(2.2), 0.34);
  vec3 normal = normalize(vec3(-grad * 9.0, 1.0));
  float light = dot(normal, normalize(vec3(-0.74, -0.55, 0.75)));
  float ridge = smoothstep(0.40, 0.78, h);
  vec3 ink = mix(vec3(0.12, 0.30, 0.29), vec3(0.34, 0.24, 0.19), ridge);
  vec3 sun = vec3(1.0, 0.96, 0.78);
  float opacity = (0.12 + 0.42 * abs(light - 0.53)) * smoothstep(0.0, 0.16, h);
  color = vec4(mix(ink, sun, smoothstep(0.20, 0.88, light)), opacity);
}`;

export function bakeRelief(canvas, heights, size) {
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, premultipliedAlpha: false });
  if (!gl || gl.isContextLost()) return null;

  const texture = gl.createTexture();
  let program;
  try {
    program = createProgram(gl, vertex, fragment, 'Atlas hillshade');
    gl.useProgram(program);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const pixels = Uint8Array.from(heights, (h) => Math.round(Math.min(1, Math.max(h, 0)) * 255));
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, pixels);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) return null;
    // Copy before the compositor discards the WebGL drawing buffer.
    const image = document.createElement('canvas');
    image.width = canvas.width;
    image.height = canvas.height;
    image.getContext('2d').drawImage(canvas, 0, 0);
    return image;
  } finally {
    gl.deleteTexture(texture);
    gl.useProgram(null);
    if (program) gl.deleteProgram(program);
  }
}
