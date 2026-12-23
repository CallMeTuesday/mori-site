// The skull looks toward the pointer. It is a set of still pictures, 1.5 degrees apart, and this
// blends the four nearest. Before blending, each picture is shifted as if it were painted on a
// smooth ball, so the pictures line up and the movement has no steps.
(() => {
  const COLS = 11, ROWS = 7, STEP = 1.5;            // skull/row-column.avif; the middle one is at rest
  const EASE = 7;                                   // higher follows faster
  const CAMERA = 5.4, UNIT = 496.51, W = 952, H = 1140, OX = 464, OY = 570;  // how the pictures were drawn

  const details = document.querySelector('details');
  if (details) {
    addEventListener('pointerdown', e => { if (!details.contains(e.target)) details.open = false; });
    addEventListener('keydown', e => {
      if (e.key !== 'Escape' || !details.open) return;
      details.open = false;
      details.querySelector('summary').focus();
    });
  }

  const box = document.getElementById('skull');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  if (!box || (navigator.connection && navigator.connection.saveData)) return;

  let gl, canvas, uniforms, textures = [], rings = 0, started = false, frame = 0, last = 0;
  const target = { x: 0, y: 0 }, middle = { x: 0, y: 0 }, now = { x: 0, y: 0 };  // in pictures from the middle one

  const VERTEX = `#version 300 es
    out vec2 at;
    void main() { vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
      at = vec2(p.x + 1., 1. - p.y) * .5 * vec2(${W}., ${H}.); gl_Position = vec4(p, 0., 1.); }`;
  const FRAGMENT = `#version 300 es
    precision highp float;
    in vec2 at; out vec4 color;
    uniform sampler2D a, b, c, d; uniform mat3 ma, mb, mc, md; uniform vec4 weight;
    const vec2 middle = vec2(${OX}., ${OY}.);
    float look(sampler2D t, mat3 turn, vec3 p) {
      vec3 q = turn * p;
      vec2 s = q.xy / (1. - q.z / ${CAMERA}) * ${UNIT};
      return texture(t, (middle + vec2(s.x, -s.y)) / vec2(${W}., ${H}.)).r;
    }
    void main() {
      vec2 s = (at - middle) * vec2(1., -1.) / ${UNIT};
      vec2 e = (s - vec2(.04, -.42)) / vec2(.94, 1.53);
      float z = .17 + .72 * sqrt(max(0., 1. - dot(e, e)));
      vec3 p = vec3(s * (1. - z / ${CAMERA}), z);
      float g = weight.x * look(a, ma, p) + weight.y * look(b, mb, p) + weight.z * look(c, mc, p) + weight.w * look(d, md, p);
      color = vec4(g, g, g, 1.);
    }`;

  // Turn of x degrees sideways and y degrees down, as three rows.
  function turn(x, y) {
    const r = Math.PI / 180, cx = Math.cos(x * r), sx = Math.sin(x * r), cy = Math.cos(y * r), sy = Math.sin(y * r);
    return [[cx, sx * sy, sx * cy], [0, cy, -sy], [-sx, cx * sy, cx * cy]];
  }
  // From one turn to another, in the column order WebGL wants.
  function between(to, from) {
    const m = [];
    for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) m.push(to[r][0] * from[c][0] + to[r][1] * from[c][1] + to[r][2] * from[c][2]);
    return m;
  }

  function setUp() {
    canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
    if (!gl) return false;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    gl.useProgram(program);
    uniforms = { weight: gl.getUniformLocation(program, 'weight'), turns: ['ma', 'mb', 'mc', 'md'].map(n => gl.getUniformLocation(program, n)) };
    ['a', 'b', 'c', 'd'].forEach((n, i) => gl.uniform1i(gl.getUniformLocation(program, n), i));
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    canvas.addEventListener('webglcontextlost', () => { rings = 0; canvas.remove(); });
    return true;
  }

  async function load(row, col) {
    const fetchIt = () => { const image = new Image(); image.src = `skull/${row}-${col}.avif`; return image.decode().then(() => image); };
    const image = await fetchIt().catch(fetchIt);    // one more try if the connection drops
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    textures[row * COLS + col] = texture;
  }

  // From the middle outward. The skull can move as far as the pictures that have arrived.
  async function start() {
    if (started || still.matches) return;
    started = true;
    if (!setUp()) return;
    try {
      await load(3, 5);
      size();
      for (let ring = 1; ring <= 5; ring++) {
        const jobs = [];
        for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
          if (Math.max(Math.abs(r - 3), Math.abs(c - 5)) === ring) jobs.push(load(r, c));
        }
        await Promise.all(jobs);
        rings = ring;
        wake();
      }
    } catch { /* The skull keeps still, or moves as far as it can. */ }
  }

  function size() {
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.min(W, Math.round(box.clientWidth * scale));
    canvas.height = Math.min(H, Math.round(box.clientHeight * scale));
    gl.viewport(0, 0, canvas.width, canvas.height);
    draw();
  }

  function draw() {
    const x = now.x, y = now.y;
    const col = Math.min(COLS - 2, Math.floor(x) + 5), row = Math.min(ROWS - 2, Math.floor(y) + 3);
    const soft = t => t * t * (3 - 2 * t), fx = soft(x + 5 - col), fy = soft(y + 3 - row);
    const from = turn(x * STEP, y * STEP);
    [[0, 0], [0, 1], [1, 0], [1, 1]].forEach(([i, j], n) => {
      const texture = textures[(row + i) * COLS + col + j] || textures[3 * COLS + 5];
      gl.activeTexture(gl.TEXTURE0 + n);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniformMatrix3fv(uniforms.turns[n], false, between(turn((col + j - 5) * STEP, (row + i - 3) * STEP), from));
    });
    gl.uniform4f(uniforms.weight, (1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Eased twice, so it starts as gently as it stops.
  function tick(time) {
    const step = 1 - Math.exp(-EASE * (last ? Math.min(.05, (time - last) / 1000) : 1 / 120));
    last = time;
    let far = 0;
    const goal = { x: Math.max(-rings, Math.min(rings, target.x)), y: Math.max(-rings, Math.min(rings, target.y)) };
    for (const k of ['x', 'y']) {
      middle[k] += (goal[k] - middle[k]) * step;
      now[k] += (middle[k] - now[k]) * step;
      far = Math.max(far, Math.abs(goal[k] - middle[k]), Math.abs(goal[k] - now[k]));
    }
    if (far < .002) { Object.assign(now, goal); Object.assign(middle, goal); }
    draw();
    frame = far < .002 ? 0 : requestAnimationFrame(tick);
  }
  function wake() {
    if (!rings || frame) return;
    if (!canvas.isConnected) { draw(); box.append(canvas); }
    last = 0;
    frame = requestAnimationFrame(tick);
  }

  // From the eyes to the pointer, with the screen this deep.
  function look(e) {
    if (still.matches) return;
    const b = box.getBoundingClientRect(), dx = e.clientX - (b.left + b.width * .55), dy = e.clientY - (b.top + b.height * .36);
    const d = Math.hypot(dx, dy, b.height * .55);
    target.x = 5 * dx / d;
    target.y = 3 * dy / d;
    wake();
  }
  function rest() { target.x = target.y = 0; wake(); }

  let letGo;
  addEventListener('pointermove', e => { clearTimeout(letGo); look(e); }, { passive: true });
  addEventListener('pointerdown', e => { clearTimeout(letGo); look(e); }, { passive: true });
  // A finger has no resting place on the screen, so the skull looks for a moment, then turns back.
  for (const name of ['pointerup', 'pointercancel']) addEventListener(name, e => { if (e.pointerType !== 'mouse') letGo = setTimeout(rest, 900); });
  document.documentElement.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') rest(); });
  addEventListener('blur', rest);
  addEventListener('resize', () => { if (gl && textures.length) size(); });
  still.addEventListener('change', () => { if (still.matches) rest(); else start(); });
  if (document.readyState === 'complete') start(); else addEventListener('load', start);
})();
