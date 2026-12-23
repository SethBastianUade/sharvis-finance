// Radial shader background, adapted from a 21st.dev community component (radial-shader.tsx) for Preact.
// Changes: loop counter initialised, unused mouse input dropped, pauses while the tab is hidden,
// a single still frame under prefers-reduced-motion, a navy/blue tint, and a plain CSS background when WebGL2 is missing.
import { useEffect, useRef } from "preact/hooks";

const FRAG = `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 iResolution;
uniform float iTime;

void main(){
  vec2 r = iResolution;
  float t = iTime;
  vec4 o = vec4(0.0);
  vec2 p = gl_FragCoord.xy - r * 0.5;
  for (float i = 0.0, a; i++ < 7.0; ) {
    a = length(p) / r.y - (i * i) / 50.0;
    float denom = max(a, -a * 4.0) + 2.0 / r.y;
    a = atan(p.y, p.x) * 3.0 + t * sin(i * i) + i * i;
    float gate = smoothstep(0.0, 0.6, cos(a));
    o += 0.02 / denom * gate * (1.0 + sin(a - i + vec4(0.0, 0.2, 0.5, 0.0)));
  }
  float l = dot(tanh(o).rgb, vec3(1.0 / 3.0));
  vec3 c = mix(vec3(0.016, 0.024, 0.043), vec3(0.118, 0.227, 0.541), smoothstep(0.0, 0.35, l)); // #04060b -> #1e3a8a
  c = mix(c, vec3(0.141, 0.337, 0.847), smoothstep(0.35, 0.65, l)); // #2456d8
  c = mix(c, vec3(0.663, 0.741, 0.902), smoothstep(0.65, 1.0, l)); // #a9bde6
  c = mix(c, vec3(0.93, 0.95, 0.98), smoothstep(0.93, 1.0, l)); // bright core, towards --ink
  fragColor = vec4(c, 1.0);
}`;

const VERT = `#version 300 es
layout(location=0) in vec2 a_pos;
void main(){ gl_Position = vec4(a_pos, 0.0, 1.0); }`;

export function RadialShader() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const gl = canvas.getContext("webgl2", { antialias: false });
    if (!gl) return; // the CSS background of .shader-bg stays visible

    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(s));
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn(gl.getProgramInfoLog(prog));
      return;
    }
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.useProgram(prog);
    const uRes = gl.getUniformLocation(prog, "iResolution");
    const uTime = gl.getUniformLocation(prog, "iTime");

    // Phones get a lower pixel ratio: the shader is per-pixel and the effect is soft anyway.
    const dpr = Math.min(window.devicePixelRatio || 1, window.innerWidth < 768 ? 1.5 : 2);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    let raf = 0;

    const draw = (now: number) => {
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.uniform2f(uRes, w, h);
      gl.uniform1f(uTime, reduced ? 4 : (now - start) / 1000);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const tick = (now: number) => {
      draw(now);
      raf = requestAnimationFrame(tick);
    };
    const play = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      if (reduced) draw(performance.now());
      else if (document.visibilityState === "visible") raf = requestAnimationFrame(tick);
    };
    const ro = new ResizeObserver(play);
    ro.observe(canvas);
    document.addEventListener("visibilitychange", play);
    play();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener("visibilitychange", play);
      gl.deleteBuffer(vbo);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
    };
  }, []);

  return <canvas ref={ref} class="shader-bg" aria-hidden="true" />;
}
