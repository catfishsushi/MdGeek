import artwork from './assets/clippy.png';
import { poseAtTime, type Pose } from './clippy-motion';

const { sin, cos, PI, hypot } = Math;
const sides = 14;
function model() {
  const vertices: number[] = [],
    indices: number[] = [];
  const wire: number[][] = [];
  // Join consecutive rings with triangles. The last vertex repeats the first to close each ring.
  function ring(first: boolean, steps: number, vertex: (angle: number) => number[]) {
    for (let j = 0; j <= steps; j++) {
      const i = vertices.length / 7;
      vertices.push(...vertex((2 * PI * j) / steps));
      if (!first && j) indices.push(i - steps - 2, i - 1, i, i, i - steps - 1, i - steps - 2);
    }
  }
  // The reference drawing uses image coordinates with its center at (396,225).
  function tube(start: number[], segments: number[][][], depth: number, kind: number) {
    let first = true;
    for (const [b, c, d] of segments) {
      const count = Math.max(4, Math.ceil(hypot(d[0] - start[0], d[1] - start[1]) / 6));
      for (let i = first ? 0 : 1; i <= count; i++) {
        const t = i / count,
          u = 1 - t;
        const [x, y, r] = start.map(
          (v, k) => u ** 3 * v + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k],
        );
        const [dx, dy] = start.map(
          (v, k) => u * u * (b[k] - v) + 2 * u * t * (c[k] - b[k]) + t * t * (d[k] - c[k]),
        );
        const a = Math.atan2(-dy, dx) + PI / 2;
        const center = [(x - 396) / 225, (225 - y) / 225];
        if (kind === 0) wire.push(center);
        ring(first, sides, (angle) => {
          const nx = cos(a) * cos(angle),
            ny = sin(a) * cos(angle),
            nz = sin(angle);
          return [
            center[0] + (r * nx) / 225,
            center[1] + (r * ny) / 225,
            (depth + r * nz) / 225,
            nx,
            ny,
            nz,
            kind,
          ];
        });
        first = false;
      }
      start = d;
    }
  }
  tube(
    [361, 211, 1],
    [
      [
        [361, 211, 8],
        [361, 216, 8.5],
        [361, 225, 8.5],
      ],
      [
        [361, 291, 8.5],
        [364, 342, 8.5],
        [402, 342, 8.5],
      ],
      [
        [426, 342, 8.5],
        [435, 321, 8.5],
        [432, 291, 8.5],
      ],
      [
        [428, 233, 8.5],
        [430, 159, 8.5],
        [445, 79, 8.5],
      ],
      [
        [452, 44, 8.5],
        [430, 24, 8.5],
        [400, 24, 8.5],
      ],
      [
        [360, 24, 8.5],
        [348, 55, 8.5],
        [341, 101, 8.5],
      ],
      [
        [328, 187, 8.5],
        [336, 344, 8.5],
        [366, 398, 8.5],
      ],
      [
        [380, 423, 8.5],
        [398, 432, 8.5],
        [423, 427, 8.5],
      ],
      [
        [487, 413, 8.5],
        [464, 329, 8.5],
        [463, 277, 8.5],
      ],
      [
        [463, 250, 8.5],
        [471, 227, 8.5],
        [476, 218, 8.5],
      ],
      [
        [478, 214, 8],
        [479, 211, 6],
        [480, 210, 1],
      ],
    ],
    0,
    0,
  );

  // Taper the outer ends of the eyebrows.
  tube(
    [290, 100, 0.4],
    [
      [
        [309, 76, 3],
        [338, 67, 10],
        [364, 76, 8],
      ],
      [
        [368, 77, 8],
        [371, 78, 6],
        [372, 79, 1],
      ],
    ],
    44,
    1,
  );
  tube(
    [433, 99, 1],
    [
      [
        [434, 98, 5],
        [437, 98, 8],
        [442, 98, 8],
      ],
      [
        [470, 96, 10],
        [491, 115, 4],
        [501, 140, 0.4],
      ],
    ],
    44,
    1,
  );

  function oval(cx: number, cy: number, z: number, rx: number, ry: number, rz: number, kind: number) {
    for (let i = 0; i <= 20; i++) {
      const a = (PI * i) / 20;
      ring(i === 0, 32, (b) => {
        const x = sin(a) * cos(b),
          y = cos(a),
          depth = sin(a) * sin(b);
        return [
          (cx - 396 + x * rx) / 225,
          (225 - cy + y * ry) / 225,
          (z + depth * rz) / 225,
          x,
          y,
          depth,
          kind,
        ];
      });
    }
  }
  oval(328, 138, 37, 50, 40, 36, 2);
  oval(444, 160, 37, 50, 40, 36, 2);
  const withoutPhones = indices.length;
  tube(
    [240, 150, 6],
    [
      [
        [240, -42, 6],
        [532, -42, 6],
        [532, 150, 6],
      ],
    ],
    19,
    3,
  );
  for (const side of [-1, 1]) oval(386 + side * 135, 160, 45, 28, 58, 35, 3);
  return { data: new Float32Array(vertices), indices: new Uint16Array(indices), wire, withoutPhones };
}

// Round the gallery's corners and space the wire rings evenly along the new path.
function samplePath(path: number[], count: number) {
  for (let pass = 0; pass < 3; pass++) {
    const rounded = path.slice(0, 2);
    for (let k = 2; k < path.length - 2; k += 2) {
      for (const side of [-2, 2])
        for (let axis = 0; axis < 2; axis++) {
          const weight = path.length <= 8 ? 0.035 : 0.17;
          rounded.push(path[k + axis] * (1 - weight) + path[k + side + axis] * weight);
        }
    }
    rounded.push(...path.slice(-2));
    path = rounded;
  }
  const distances = [0];
  for (let i = 2; i < path.length; i += 2)
    distances.push(distances.at(-1)! + hypot(path[i] - path[i - 2], path[i + 1] - path[i - 1]));
  let j = 1;
  return Array.from({ length: count }, (_, i) => {
    const distance = (i / (count - 1)) * distances.at(-1)!;
    while (distance > distances[j]) j++;
    const f = (distance - distances[j - 1]) / (distances[j] - distances[j - 1]);
    const k = 2 * j - 2;
    return [0, 1].map((axis) => path[k + axis] + f * (path[k + axis + 2] - path[k + axis]));
  });
}

function renderer(gl: WebGLRenderingContext) {
  const program = gl.createProgram()!;
  function shader(type: number, source: string) {
    const part = gl.createShader(type)!;
    gl.shaderSource(part, source);
    gl.compileShader(part);
    if (!gl.getShaderParameter(part, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(part) || 'Shader failed');
    gl.attachShader(program, part);
    gl.deleteShader(part);
  }
  shader(
    gl.VERTEX_SHADER,
    `
 attribute vec3 point, normal;
 attribute float part;
 attribute float endWeight;
 uniform float lift;
 uniform vec3 angles, shape;
 uniform vec4 head, face, motion, extras;
 varying mediump vec3 surface, eye;
 varying mediump float material;
 mat2 rotate(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
 vec3 turn(vec3 p){
   p.yz=rotate(-angles.y)*p.yz;
   p.xz=rotate(-angles.x)*p.xz;
   p.xy=rotate(angles.z)*p.xy;
   return p;
 }
 void main(){
   vec3 p=point,n=normal;
   material=part;
   eye=normal;
   if(part==3.){
     p.y+=.73*(1.-extras.x);
   }else if(part>0.){
     bool isLeft=p.x<-.045;
     vec3 center=isLeft?vec3(-68.,87.,37.):vec3(48.,65.,37.);
     if(part==2.){
       vec3 radius=vec3(50.,40.*head.w,36.);
       p=(center+normal*radius)/225.;
       n=normalize(normal/radius);
       eye.yz=rotate(face.y)*eye.yz;
       eye.xz=rotate(face.x)*eye.xz;
     }else p.y+=isLeft?face.z:face.w;
     vec3 local=p-center/225.;
     vec3 pivot=vec3(-.045,.335,.165);
     p=(p-pivot)*head.z;
     p.xy=rotate(extras.y)*p.xy;
     n.xy=rotate(extras.y)*n.xy;
     p+=pivot+vec3(head.xy,0.);
     float c=cos(motion.w),s=sin(motion.w);
     vec3 track=isLeft?vec3(.36*c-.2*s,.64*c+.12*s,.34*s):vec3(0.);
     p=mix(p,track+local*(isLeft?.78+.26*s:.62),extras.z);
   }else{
     p.xy+=endWeight*vec2(extras.w,lift);
   }
   p.x+=motion.y*(p.y+1.)*(p.y+1.)*.25;
   p.y+=motion.z*sin(3.*p.x+motion.w);
   vec3 q=turn(p);
   surface=turn(n);
   float w=1.-q.z*.1;
   vec2 xy=q.xy*shape.xy+vec2(motion.x,shape.z-.39)*w;
   gl_Position=vec4(xy*vec2(.88,.64706),-q.z*.65,w);
 }`,
  );
  shader(
    gl.FRAGMENT_SHADER,
    `
 precision mediump float;
 varying vec3 surface,eye;
 varying float material;
 void main(){
   vec3 n=normalize(surface);
   float diffuse=max(0.,dot(n,normalize(vec3(-.48,.69,.65))));
   float shine=pow(max(0.,dot(n,normalize(vec3(-.32,.41,1.)))),28.);
   float rim=pow(1.-abs(n.z),2.);
   vec3 color;
   if(material<.5){
     color=vec3(.32,.32,.53)+vec3(.53,.54,.47)*diffuse+.5*shine+.16*rim;
   }else if(material>1.5 && material<2.5){
     float pupil=smoothstep(.84,.88,normalize(eye).z);
     vec3 white=mix(vec3(.64,.63,.78),vec3(1.),.45*n.z+.69*diffuse);
     color=mix(white-.24*rim,vec3(.035+.09*diffuse),pupil)+.85*shine;
   }else{
     color=vec3(.045,.04,.075)+.13*diffuse+.33*shine+.21*rim;
     if(material>2.5) color+=vec3(.15,.17,.29);
   }
   gl_FragColor=vec4(color,1.);
 }`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) || 'Cannot link Clippy shaders');
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const { data, indices, wire, withoutPhones } = model();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  ['point', 'normal', 'part'].forEach((name, i) => {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, i === 2 ? 1 : 3, gl.FLOAT, false, 28, i * 12);
  });
  const [angles, shape, head, face, motion, extras] = [
    'angles',
    'shape',
    'head',
    'face',
    'motion',
    'extras',
  ].map((name) => gl.getUniformLocation(program, name));
  const liftLocation = gl.getUniformLocation(program, 'lift');
  const weight = gl.getAttribLocation(program, 'endWeight');
  const weights = new Float32Array(data.length / 7);
  for (let i = 0; i < wire.length; i++) {
    const t = Math.max(0, (i / (wire.length - 1) - 0.87) / 0.13);
    weights.fill(t * t * (3 - 2 * t), i * (sides + 1), (i + 1) * (sides + 1));
  }
  const mesh = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, weights, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(weight);
  gl.vertexAttribPointer(weight, 1, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh);
  const original = data.slice(0, wire.length * (sides + 1) * 7);
  let previousPath: number[] | undefined,
    target: number[][] = [];
  let previousAmount = 0;
  function bendWire(path: number[] | undefined, amount: number) {
    if (previousPath === path && previousAmount === amount) return;
    if (path && path !== previousPath) target = samplePath(path, wire.length);
    previousPath = path;
    previousAmount = amount;
    if (!amount) gl.bufferSubData(gl.ARRAY_BUFFER, 0, original);
    else {
      const centers = wire.map(([x, y], i) => [
        x + (target[i][0] - x) * amount,
        y + (target[i][1] - y) * amount,
      ]);
      centers.forEach(([x, y], i) => {
        const before = centers[i - 1] ?? centers[i],
          after = centers[i + 1] ?? centers[i];
        const a = Math.atan2(after[1] - before[1], after[0] - before[0]) + PI / 2;
        for (let j = 0; j <= sides; j++) {
          const k = (i * (sides + 1) + j) * 7;
          const cross = cos((2 * PI * j) / sides);
          const radius = hypot(original[k] - wire[i][0], original[k + 1] - wire[i][1], original[k + 2]);
          data[k + 3] = cos(a) * cross;
          data[k + 4] = sin(a) * cross;
          data[k] = x + radius * data[k + 3];
          data[k + 1] = y + radius * data[k + 4];
        }
      });
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, original.length));
    }
  }
  return (pose: Pose, dx: number, dy: number) => {
    const {
      phones = 0,
      orbit = 0,
      eyeAngle = 0,
      amount = 0,
      hx = 0,
      hy = 0,
      zoom = 1,
      tip = 0,
      lift = 0,
      shape: bounds = [1, 1, 0],
      gaze = 0,
      up = 0,
      brow = 0,
      left = brow,
      right = brow,
      blink = 0,
      x = 0,
      bend = 0,
      wave = 0,
      phase = 0,
      tilt = 0,
      turn = 0,
      nod = 0,
    } = pose;
    bendWire(pose.path, amount);
    gl.uniform3f(angles, turn + 0.27 * dx, nod + 0.14 * dy, tilt);
    gl.uniform3fv(shape, bounds);
    gl.uniform4f(head, hx, hy, zoom, Math.max(0.085, 1 - blink));
    gl.uniform4f(face, gaze + 0.36 * dx, up + 0.32 * dy, left, right);
    gl.uniform4f(motion, x, bend, wave, phase);
    gl.uniform4f(extras, phones, eyeAngle, orbit, tip);
    gl.uniform1f(liftLocation, lift);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawElements(gl.TRIANGLES, phones ? indices.length : withoutPhones, gl.UNSIGNED_SHORT, 0);
  };
}

export function mountClippy(button: HTMLButtonElement) {
  const image = new Image();
  image.src = artwork;
  image.alt = '';
  button.prepend(image);
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.width = 300;
  canvas.height = 408;
  const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true });
  if (!gl) return;
  let draw: ReturnType<typeof renderer>;
  try {
    draw = renderer(gl);
    draw({}, 0, 0);
  } catch (error) {
    console.warn('Using static Clippy', error);
    return;
  }
  image.replaceWith(canvas);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0,
    last = 0,
    elapsed = 0,
    x = 0,
    y = 0,
    targetX = 0,
    targetY = 0;
  function tick(now: number) {
    frame = requestAnimationFrame(tick);
    if (last && now - last < 1000 / 30 - 1) return;
    if (last) elapsed += now - last;
    last = now;
    x += (targetX - x) * 0.28;
    y += (targetY - y) * 0.28;
    draw(poseAtTime(elapsed), x, y);
  }
  function sync() {
    cancelAnimationFrame(frame);
    last = 0;
    if (reduced.matches) draw({}, 0, 0);
    else if (!button.hidden && !document.hidden) frame = requestAnimationFrame(tick);
  }
  function follow(event: PointerEvent) {
    if (button.hidden || reduced.matches) return;
    const rect = canvas.getBoundingClientRect();
    const dx = event.clientX - rect.left - rect.width / 2,
      dy = rect.top + rect.height / 2 - event.clientY;
    const distance = hypot(dx, dy, 120);
    targetX = dx / distance;
    targetY = dy / distance;
  }
  const observer = new MutationObserver(sync);
  observer.observe(button, { attributeFilter: ['hidden'] });
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pointermove', follow);
  reduced.onchange = sync;
  sync();
  canvas.addEventListener('webglcontextlost', () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    document.removeEventListener('visibilitychange', sync);
    window.removeEventListener('pointermove', follow);
    reduced.onchange = null;
    canvas.replaceWith(image);
  });
}
