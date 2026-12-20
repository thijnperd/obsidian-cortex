// WebGL2 observatory fallback for browsers without a presenting WebGPU canvas.
// Same visual language as the Shaders (WebGPU) composition: deep-space mesh
// gradient, aurora curtains, gold-violet fibre strands, grid, drifting stars.

const VERT = `#version 300 es
in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = r * p * 2.02 + 7.1;
    a *= 0.5;
  }
  return v;
}

vec3 palette(float t) {
  vec3 c0 = vec3(0.012, 0.020, 0.050);
  vec3 c1 = vec3(0.035, 0.090, 0.250);
  vec3 c2 = vec3(0.160, 0.190, 0.520);
  vec3 c3 = vec3(0.300, 0.160, 0.500);
  vec3 c4 = vec3(0.890, 0.570, 0.360);
  vec3 c5 = vec3(1.000, 0.840, 0.570);
  t = clamp(t, 0.0, 1.0) * 5.0;
  if (t < 1.0) return mix(c0, c1, t);
  if (t < 2.0) return mix(c1, c2, t - 1.0);
  if (t < 3.0) return mix(c2, c3, t - 2.0);
  if (t < 4.0) return mix(c3, c4, t - 3.0);
  return mix(c4, c5, t - 4.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
  float t = uTime;

  // Flowing mesh field
  vec2 q = vec2(
    fbm(vec2(uv.x * 2.2 + t * 0.05, uv.y * 2.0 - t * 0.035)),
    fbm(vec2(uv.x * 2.4 - t * 0.045 + 5.2, uv.y * 2.2 + t * 0.03 + 1.3))
  );
  float f = fbm(vec2(uv.x * 1.5 + q.x * 0.9 + t * 0.03, uv.y * 1.6 - q.y * 0.8));
  float g = f * 0.5 + uv.x * 0.36 + (1.0 - uv.y) * 0.16 + q.y * 0.2 - 0.08;
  vec3 col = palette(g * 0.94);
  col = mix(col, palette(fract(g * 1.3 + 0.22)), 0.2 * smoothstep(0.35, 0.8, q.x));

  // Aurora curtains, right and top
  vec2 ap = vec2(uv.x * 1.6 - 0.3, uv.y * 2.1);
  float curtain = fbm(vec2(ap.x * 1.4 + t * 0.06, ap.y * 0.5 - t * 0.035 + sin(ap.x * 4.0 + t * 0.2) * 0.35));
  float rays = 0.5 + 0.5 * sin(ap.x * 24.0 + curtain * 9.0 + sin(ap.y * 7.0 + t * 0.28) * 2.0);
  float mask = smoothstep(0.32, 0.92, uv.x) * smoothstep(1.05, 0.12, uv.y);
  float aur = smoothstep(0.53, 0.82, curtain) * (0.35 + 0.65 * rays) * mask;
  vec3 aurCol = mix(vec3(0.32, 0.27, 1.0), vec3(1.0, 0.78, 0.5), smoothstep(0.35, 0.8, curtain));
  aurCol += vec3(0.08, 0.42, 0.55) * rays * smoothstep(0.75, 0.15, uv.y) * 0.4;
  col += aurCol * aur * 0.85;

  // Fibre strands crossing the field
  float scaleY = min(uRes.y / 700.0, 1.8);
  float strands = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float y = 0.57 - 0.17 * uv.x
      + 0.055 * sin(uv.x * 4.2 + t * 0.25 + fi * 1.37)
      + 0.03 * sin(uv.x * 9.5 - t * 0.18 + fi * 2.1)
      + (fi - 1.5) * 0.03;
    float d = abs(uv.y - y);
    strands += (exp(-d * 105.0 * scaleY) * 0.95 + exp(-d * 22.0 * scaleY) * 0.24);
  }
  strands *= smoothstep(0.03, 0.3, uv.x) * smoothstep(1.02, 0.74, uv.x);
  vec3 strandCol = mix(
    mix(vec3(1.0, 0.83, 0.58), vec3(0.6, 0.46, 1.0), smoothstep(0.2, 0.62, uv.x)),
    vec3(0.36, 0.82, 1.0),
    smoothstep(0.62, 0.98, uv.x)
  );
  col += strandCol * strands * 0.5;

  // Faint survey grid
  vec2 gp = vec2(uv.x * aspect * 13.0, uv.y * 19.0);
  vec2 fg = abs(fract(gp) - 0.5);
  float grid = max(smoothstep(0.492, 0.5, fg.x), smoothstep(0.492, 0.5, fg.y));
  col += vec3(0.55, 0.68, 1.0) * grid * 0.075 * smoothstep(0.08, 0.7, uv.x);

  // Drifting star motes
  vec2 sp = vec2(uv.x * aspect, uv.y);
  vec2 sc = sp * 92.0;
  vec2 cell = floor(sc);
  vec2 cf = fract(sc);
  float h = hash21(cell);
  float tw = 0.55 + 0.45 * sin(t * (0.8 + h * 2.2) + h * 41.0);
  vec2 pos = vec2(hash21(cell + 1.7), hash21(cell + 4.3));
  float star = smoothstep(0.065, 0.0, length(cf - pos)) * step(0.84, h) * tw;
  col += vec3(1.0, 0.92, 0.8) * star * 0.62 * smoothstep(0.04, 0.42, uv.x);

  // Grain, warm core glow, vignette
  col += (hash21(gl_FragCoord.xy + t) - 0.5) * 0.016;
  vec2 core = p - vec2(aspect * 0.25, -0.03);
  col += vec3(0.24, 0.12, 0.045) * exp(-dot(core, core) * 2.8);
  float vig = smoothstep(1.18, 0.3, length(p * vec2(0.9, 1.25)));
  col *= mix(0.52, 1.0, vig);

  fragColor = vec4(col, 1.0);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function createWebGLHero(canvas) {
  if (!canvas) return null;
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'low-power',
    preserveDrawingBuffer: false,
  });
  if (!gl) return null;

  const vs = compile(gl, gl.VERTEX_SHADER, VERT);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return null;
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const posLoc = gl.getAttribLocation(program, 'aPos');
  gl.enableVertexAttribArray(posLoc);
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

  const uRes = gl.getUniformLocation(program, 'uRes');
  const uTime = gl.getUniformLocation(program, 'uTime');

  let raf = 0;
  let destroyed = false;
  let visible = true;
  let elapsed = 0;
  let last = 0;

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.min(1920, Math.round(rect.width * dpr)));
    const h = Math.max(1, Math.min(1600, Math.round(rect.height * dpr)));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
  };

  const draw = (now) => {
    raf = window.requestAnimationFrame(draw);
    if (destroyed) return;
    if (!last) last = now;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const active = visible && !document.hidden;
    if (active) elapsed += dt;
    if (!active) return;
    gl.useProgram(program);
    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uTime, elapsed * 0.65);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  resize();
  window.addEventListener('resize', resize, { passive: true });
  raf = window.requestAnimationFrame(draw);

  return {
    setVisible(value) {
      visible = value;
    },
    destroy() {
      destroyed = true;
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    },
  };
}
