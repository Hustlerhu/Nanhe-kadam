/* Reusable GLSL programs for campus foliage, atmosphere, sky and shared-element transitions. */
(() => {
  const skyVertex = `
    varying vec3 vSkyDirection;
    void main() {
      vSkyDirection = position;
      vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_Position = clip.xyww;
    }
  `;
  const skyFragment = `
    precision highp float;
    varying vec3 vSkyDirection;
    uniform float uNight;
    uniform float uTime;
    uniform vec3 uSunsetTop;
    uniform vec3 uSunsetHorizon;
    uniform vec3 uTwilightTop;
    uniform vec3 uTwilightHorizon;
    float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
    void main() {
      vec3 d = normalize(vSkyDirection);
      float h = smoothstep(-0.42, 0.74, d.y);
      vec3 day = mix(uSunsetHorizon, uSunsetTop, h);
      vec3 night = mix(uTwilightHorizon, uTwilightTop, h);
      float horizonGlow = exp(-pow((d.y + 0.08) * 3.6, 2.0));
      day += vec3(0.19, 0.075, 0.035) * horizonGlow;
      night += vec3(0.025, 0.032, 0.095) * horizonGlow;
      vec3 sky = mix(day, night, smoothstep(0.0, 1.0, uNight));
      vec2 starCell = floor(d.xz * 360.0 + vec2(17.0, 41.0));
      float star = step(0.9978, hash21(starCell)) * smoothstep(0.08, 0.52, d.y) * uNight;
      float twinkle = 0.58 + 0.42 * sin(uTime * 1.8 + hash21(starCell) * 20.0);
      sky += vec3(0.72, 0.78, 1.0) * star * twinkle;
      gl_FragColor = vec4(sky, 1.0);
    }
  `;
  // Injected into Standard/Physical materials on leaf and flag meshes from the GLB.
  const windVertex = `
    uniform float uNKPSTime;
    uniform float uNKPSWind;
    vec3 nkpsWindDisplace(vec3 p, vec2 uv) {
      float heightMask = smoothstep(0.04, 1.0, uv.y);
      float gust = sin(uNKPSTime * 1.63 + p.y * 1.9 + p.x * 0.73) * 0.76
                 + sin(uNKPSTime * 0.71 + p.z * 2.6) * 0.24;
      p.x += gust * uNKPSWind * heightMask;
      p.z += cos(uNKPSTime * 1.17 + p.y * 2.2 + p.x) * uNKPSWind * 0.31 * heightMask;
      return p;
    }
  `;
  const foliageVertex = `
    varying vec2 vNKPSUv;
    uniform float uNKPSTime;
    uniform float uNKPSWind;
    void main() {
      vNKPSUv = uv;
      vec3 p = position;
      float mask = smoothstep(0.02, 0.96, uv.y);
      float sway = sin(uNKPSTime * 1.6 + position.y * 2.7 + position.x * 1.3);
      p.x += sway * uNKPSWind * mask;
      p.z += cos(uNKPSTime * 1.05 + position.y * 2.1) * uNKPSWind * .32 * mask;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }
  `;
  const foliageFragment = `
    varying vec2 vNKPSUv;
    uniform vec3 uLeafTint;
    uniform float uLeafAlpha;
    void main() {
      float edge = smoothstep(0.0, 0.12, vNKPSUv.y) * (1.0 - smoothstep(.92, 1.0, vNKPSUv.y));
      gl_FragColor = vec4(uLeafTint * (0.88 + 0.12 * edge), uLeafAlpha);
    }
  `;
  const cloudVertex = `
    varying vec2 vCloudUv;
    void main() { vCloudUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `;
  const cloudFragment = `
    precision highp float;
    varying vec2 vCloudUv;
    uniform sampler2D uCloudMap;
    uniform float uTime;
    uniform float uNight;
    uniform float uOpacity;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
      return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);
    }
    void main() {
      vec2 drift = vec2(uTime * 0.006, sin(uTime * .07 + vCloudUv.y * 8.0) * .012);
      vec4 sprite = texture2D(uCloudMap, vCloudUv + drift);
      float n = noise(vCloudUv * 15.0 + drift * 12.0);
      float wisps = smoothstep(.23, .82, sprite.a * .78 + n * .22);
      vec3 day = vec3(1.0, .83, .76);
      vec3 night = vec3(.35, .39, .62);
      vec3 color = mix(day, night, uNight);
      gl_FragColor = vec4(color, wisps * uOpacity * sprite.a);
    }
  `;
  // ShaderPass fragment: transition reveals the new view from screen-right to screen-left.
  const mistWipeFragment = `
    uniform sampler2D tDiffuse;
    uniform float uProgress;
    uniform float uTime;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(41.7, 289.3))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
      return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);
    }
    void main() {
      vec4 scene = texture2D(tDiffuse, vUv);
      float n = noise(vUv * vec2(13.0, 7.0) + uTime * .08);
      float edge = (1.0 - uProgress) + (n - .5) * .075;
      float mask = smoothstep(edge - .018, edge + .018, vUv.x);
      float mist = (1.0 - smoothstep(.0, .13, abs(vUv.x-edge))) * (1.0-mask);
      vec3 vapor = vec3(.99, .85, .79);
      gl_FragColor = vec4(mix(vapor, scene.rgb, mask) + vapor * mist * .27, scene.a);
    }
  `;
  window.NKPS_SHADERS = Object.freeze({ skyVertex, skyFragment, windVertex, foliageVertex, foliageFragment, cloudVertex, cloudFragment, mistWipeFragment });
})();