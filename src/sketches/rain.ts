import {
  atan,
  cos,
  dot,
  Fn,
  hash,
  If,
  instancedArray,
  instanceIndex,
  length,
  mix,
  mx_noise_float,
  smoothstep,
  storage,
  uint,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl'
import {
  Mesh,
  MeshBasicNodeMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  Sprite,
  SpriteNodeMaterial,
  StorageInstancedBufferAttribute,
  WebGPURenderer,
} from 'three/webgpu'

import type { Control } from '../lib/config-menu.ts'

// buffers are sized for MAX_COUNT; the slider picks how many are active
const MAX_COUNT = 100_000
const COUNT = 20_000
// pixels per height/trail buffer cell; 1 keeps trails as sharp as the drops
const CELL = 1
// radius in cells of the soft brush that paints a drop's trail
const TRAIL_RADIUS = 1.5
// distance in pixels between the two samples used to measure the slope
const SLOPE_STEP = 2

export interface RainConfig {
  dots: number
  dotSize: number
  // downhill acceleration per unit of slope
  gravity: number
  friction: number
  // seconds a drop keeps rolling after landing before it respawns
  lifetime: number
  // seconds a drop's trail takes to fade
  trail: number
  // how bright the terrain is under the drops, 0-1
  terrain: number
  // how fast the noise moves through its third axis, 0 = static
  drift: number
  // roll waves across the terrain that flip hills into valleys and back
  breathe: boolean
  // seconds for one wave to pass a point (normal -> inverted -> normal)
  breathPeriod: number
  // distance in pixels between wave crests
  waveSize: number
  // base hue of the drops in degrees
  hue: number
  // how much the hue changes with travel direction, 0 = one color, 1 = full rainbow
  hueSpread: number
  // height buffer generation (rebuilds the sketch)
  noiseScale: number
  octaves: number
  seed: number
  // simulation speed multiplier, 1 = normal, 0 = paused
  speed: number
  // opacity of the drops, 0-1
  opacity: number
}

export const defaultRainConfig = (): RainConfig => ({
  dots: COUNT,
  dotSize: 2,
  gravity: 40000,
  friction: 1.5,
  lifetime: 6,
  trail: 2,
  terrain: 0,
  drift: 0.1,
  breathe: false,
  breathPeriod: 20,
  waveSize: 900,
  hue: 200,
  hueSpread: 1,
  noiseScale: 220,
  octaves: 4,
  seed: 1,
  speed: 1,
  opacity: 1,
})

export const rainControls: Control<RainConfig>[] = [
  {
    type: 'range',
    key: 'dots',
    label: 'drops',
    min: 500,
    max: MAX_COUNT,
    step: 500,
    help: 'How many rain drops are alive at once.',
  },
  {
    type: 'range',
    key: 'dotSize',
    label: 'drop size',
    min: 0,
    max: 8,
    step: 0.5,
    help: 'Size of each drop in pixels.',
  },
  {
    type: 'range',
    key: 'gravity',
    label: 'gravity',
    min: 5000,
    max: 200000,
    step: 5000,
    help: 'How hard a landed drop is pulled toward the darker, lower ground.',
  },
  {
    type: 'range',
    key: 'friction',
    label: 'friction',
    min: 0,
    max: 8,
    step: 0.1,
    help: 'How quickly a rolling drop loses speed. Low values make drops overshoot and swirl around the valleys.',
  },
  {
    type: 'range',
    key: 'lifetime',
    label: 'lifetime',
    min: 0.5,
    max: 20,
    step: 0.5,
    help: 'Seconds a drop keeps rolling after it lands before it reappears somewhere else.',
  },
  {
    type: 'range',
    key: 'trail',
    label: 'trail',
    min: 0,
    max: 10,
    step: 0.25,
    help: 'Seconds the wet path behind each drop takes to fade. 0 hides trails.',
  },
  {
    type: 'range',
    key: 'terrain',
    label: 'terrain',
    min: 0,
    max: 1,
    step: 0.05,
    help: 'Brightness of the height map. Dark is low, light is high.',
  },
  {
    type: 'range',
    key: 'drift',
    label: 'drift',
    min: 0,
    max: 1,
    step: 0.01,
    help: 'How fast the terrain morphs over time. 0 keeps it still.',
  },
  {
    type: 'checkbox',
    key: 'breathe',
    label: 'breathe',
    help: 'Rolls slow waves across the terrain like ocean swells. Where a wave passes, hills sink into valleys and valleys rise into hills.',
  },
  {
    type: 'range',
    key: 'breathPeriod',
    label: 'breath length',
    min: 4,
    max: 120,
    step: 1,
    help: 'Seconds for one wave to pass, from normal to inverted and back.',
  },
  {
    type: 'range',
    key: 'waveSize',
    label: 'wave size',
    min: 200,
    max: 4000,
    step: 50,
    help: 'Distance in pixels between wave crests. Large values flip the whole screen almost at once.',
  },
  {
    type: 'range',
    key: 'noiseScale',
    label: 'noise scale',
    min: 40,
    max: 800,
    step: 10,
    rebuild: true,
    help: 'Size of the hills in pixels. Small values make a bumpy surface with many pools.',
  },
  {
    type: 'range',
    key: 'octaves',
    label: 'octaves',
    min: 1,
    max: 6,
    step: 1,
    rebuild: true,
    help: 'Layers of finer detail added on top of the big hills.',
  },
  {
    type: 'range',
    key: 'seed',
    label: 'seed',
    min: 0,
    max: 100,
    step: 1,
    rebuild: true,
    help: 'Picks a different random terrain.',
  },
  {
    type: 'range',
    key: 'hue',
    label: 'hue',
    min: 0,
    max: 360,
    step: 1,
    help: 'Base color of the drops and trails, as a hue angle.',
  },
  {
    type: 'range',
    key: 'hueSpread',
    label: 'hue spread',
    min: 0,
    max: 1,
    step: 0.01,
    help: 'How much the color changes with the direction a drop travels. 1 spans the whole rainbow, 0 makes every drop the same color.',
  },
  {
    type: 'range',
    key: 'speed',
    label: 'step speed',
    min: 0,
    max: 2,
    step: 0.05,
    help: 'Simulation speed. 1 is normal, lower is slow motion, 0 pauses.',
  },
  {
    type: 'range',
    key: 'opacity',
    label: 'opacity',
    min: 0,
    max: 1,
    step: 0.05,
    help: 'How see-through the drops are. Low values let overlapping drops build up brightness.',
  },
]

export default async (config: RainConfig) => {
  const parent = document.body
  if (!('gpu' in navigator)) {
    parent.textContent = 'WebGPU not supported in this browser'
    return { destroy: () => parent.replaceChildren() }
  }
  const width = window.innerWidth
  const height = window.innerHeight

  const renderer = new WebGPURenderer({ antialias: false })
  renderer.setPixelRatio(window.devicePixelRatio)
  renderer.setSize(width, height)
  renderer.setClearColor(0x000000)
  parent.appendChild(renderer.domElement)
  await renderer.init()

  const camera = new OrthographicCamera(
    -width / 2,
    width / 2,
    height / 2,
    -height / 2,
    0.1,
    10,
  )
  camera.position.z = 1
  const scene = new Scene()

  // height buffer: one cell per CELL pixels, row 0 at the bottom of the screen
  const cols = Math.ceil(width / CELL)
  const rows = Math.ceil(height / CELL)
  const heightBuffer = instancedArray(cols * rows, 'float')
  // how recently a drop passed over each cell (1 = just now, fades to 0)
  const trailBuffer = instancedArray(cols * rows, 'float')
  // color of the drop that last wet each cell
  const trailColorBuffer = instancedArray(cols * rows, 'vec3')

  const half = vec2(width / 2, height / 2)
  const gridMax = vec2(cols - 1, rows - 1)

  // third noise axis, advanced every frame so the terrain slowly morphs
  const noiseTime = uniform(0)
  // waves of inversion rolling across the screen: position of the wave in
  // turns, its length in pixels, and how strongly it flips the terrain (0-1)
  const wavePhase = uniform(0)
  const waveSize = uniform(1)
  const waveStrength = uniform(0)
  // direction the waves travel, a little off horizontal
  const waveDir = vec2(0.94, 0.34)

  // fractal perlin noise in 0-1 at a position in pixels from the bottom left
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const noiseHeight = (pixels: any) => {
    const p = pixels.div(config.noiseScale)
    let sum = vec3(0).x
    let amplitude = 1
    let frequency = 1
    let total = 0
    for (let o = 0; o < config.octaves; o += 1) {
      sum = sum.add(
        mx_noise_float(
          vec3(
            p.mul(frequency),
            noiseTime.mul(frequency).add(config.seed * 7.31),
          ),
        ).mul(amplitude),
      )
      total += amplitude
      amplitude *= 0.5
      frequency *= 2
    }
    const h = sum.div(total).mul(0.5).add(0.5)
    // 0 = normal, 1 = inverted, eased with a cosine so each point lingers at
    // both ends; neighbours are at different points in the wave, so the ground
    // is never flat everywhere at once and the drops keep flowing
    const inversion = cos(
      wavePhase.sub(dot(pixels, waveDir).div(waveSize)).mul(2 * Math.PI),
    )
      .mul(-0.5)
      .add(0.5)
      .mul(waveStrength)
    return mix(h, h.oneMinus(), inversion)
  }

  // 0. fill the height buffer (only used to draw the terrain)
  const initHeights = Fn(() => {
    const colF = instanceIndex.mod(uint(cols)).toFloat()
    const rowF = instanceIndex.div(uint(cols)).toFloat()
    const h = noiseHeight(vec2(colF, rowF).add(0.5).mul(CELL))
    heightBuffer.element(instanceIndex).assign(h.clamp(0, 1))
  })().compute(cols * rows)

  // bilinear value of a grid buffer at a position given in grid cells
  // (0,0 = bottom left), so nothing looks blocky when scaled up to the screen
  const bilinear = (buffer: typeof heightBuffer) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Fn(([grid]: any[]) => {
      const g = grid.sub(0.5).clamp(vec2(0, 0), gridMax)
      const i0 = g.floor()
      const f = g.fract()
      const i1 = i0.add(1).min(gridMax)
      const at = (x: typeof g.x, y: typeof g.y) =>
        buffer.element(y.mul(cols).add(x).toUint())
      return mix(
        mix(at(i0.x, i0.y), at(i1.x, i0.y), f.x),
        mix(at(i0.x, i1.y), at(i1.x, i1.y), f.x),
        f.y,
      )
    })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sampleHeight: any = bilinear(heightBuffer)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sampleTrail: any = bilinear(trailBuffer)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sampleTrailColor: any = bilinear(trailColorBuffer as any)

  // drops: position and velocity in pixels from the screen center, plus
  // the seconds each one has left before it respawns
  const positions = new Float32Array(MAX_COUNT * 2)
  const lifes = new Float32Array(MAX_COUNT)
  for (let i = 0; i < MAX_COUNT; i += 1) {
    positions[i * 2] = (Math.random() - 0.5) * width
    positions[i * 2 + 1] = (Math.random() - 0.5) * height
    lifes[i] = config.lifetime * (0.5 + Math.random())
  }
  const positionBuffer = storage(
    new StorageInstancedBufferAttribute(positions, 2),
    'vec2',
    MAX_COUNT,
  )
  const velocityBuffer = instancedArray(MAX_COUNT, 'vec2')
  const lifeBuffer = storage(
    new StorageInstancedBufferAttribute(lifes, 1),
    'float',
    MAX_COUNT,
  )

  const dt = uniform(0)
  const frame = uniform(0, 'uint')
  const activeCount = uniform(COUNT)
  const isActive = instanceIndex.toFloat().lessThan(activeCount)
  const gravity = uniform(0)
  const damping = uniform(1)
  const lifetime = uniform(0)
  const trailDecay = uniform(0)
  // hue in turns (0-1) and how far direction moves it
  const hueBase = uniform(0)
  const hueSpread = uniform(1)

  // 1. roll downhill on the height buffer; respawn when done
  // color by travel direction, like electric birds but opposite directions match
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const directionColor = (v: any) => {
    // angle doubled so opposite directions share a color: a drop sloshing
    // back and forth keeps its hue instead of flashing
    const turns = atan(v.y, v.x).div(Math.PI)
    const h = hueBase.add(turns.mul(hueSpread))
    // hue to rgb at full saturation, then softened toward white
    const rgb = h
      .mul(6)
      .add(vec3(0, 4, 2))
      .mod(6)
      .sub(3)
      .abs()
      .sub(1)
      .clamp(0, 1)
    return mix(vec3(1), rgb, 0.8).mul(0.9)
  }

  const update = Fn(() => {
    If(isActive, () => {
      const pos = positionBuffer.element(instanceIndex)
      const vel = velocityBuffer.element(instanceIndex)
      const life = lifeBuffer.element(instanceIndex)
      // mix index and frame with different large odd constants; a plain
      // index + frame sum gives drop i at frame f the same seed as drop i+1 at
      // frame f-1, so neighbors respawn on the same spot
      const seedIndex = instanceIndex
        .mul(uint(1664525))
        .add(frame.mul(uint(1013904223)))
      const random1 = hash(seedIndex)
      const random2 = hash(seedIndex.add(uint(7919)))
      const random3 = hash(seedIndex.add(uint(104729)))

      // where the drop starts this step, in grid cells measured between
      // cell centers; toVar keeps the value from before pos is updated
      const start = pos.add(half).div(CELL).sub(0.5).toVar()
      // slope in height per pixel, taken straight from the noise function
      // (not the grid) so it is smooth and paths don't follow cell edges
      const here = pos.add(half)
      const dx = noiseHeight(here.add(vec2(SLOPE_STEP, 0))).sub(
        noiseHeight(here.sub(vec2(SLOPE_STEP, 0))),
      )
      const dy = noiseHeight(here.add(vec2(0, SLOPE_STEP))).sub(
        noiseHeight(here.sub(vec2(0, SLOPE_STEP))),
      )
      // roll toward lower ground
      const slope = vec2(dx, dy).div(2 * SLOPE_STEP)
      vel.addAssign(slope.mul(gravity.negate()).mul(dt))
      vel.assign(vel.mul(damping))
      pos.addAssign(vel.mul(dt))
      life.subAssign(dt)

      // soft round brush dragged along this step's path: wet the cells near
      // the segment from start to end by their distance to it (keeping the
      // strongest value), so trails are smooth even lines instead of a chain
      // of stamps or the stair-steps a 4-cell bilinear splat gives
      const end = pos.add(half).div(CELL).sub(0.5)
      const path = end.sub(start)
      const base = start.add(end).mul(0.5).round()
      for (let oy = -2; oy <= 2; oy += 1) {
        for (let ox = -2; ox <= 2; ox += 1) {
          const cell = base.add(vec2(ox, oy))
          const along = dot(cell.sub(start), path)
            .div(dot(path, path).max(1e-6))
            .clamp(0, 1)
          const nearest = start.add(path.mul(along))
          const weight = smoothstep(TRAIL_RADIUS, 0, length(cell.sub(nearest)))
          const cellIndex0 = cell.clamp(vec2(0, 0), gridMax)
          const cellIndex = cellIndex0.y.mul(cols).add(cellIndex0.x).toUint()
          const wet = trailBuffer.element(cellIndex)
          If(weight.greaterThan(wet), () => {
            wet.assign(weight)
            trailColorBuffer.element(cellIndex).assign(directionColor(vel))
          })
        }
      }

      const outside = pos.x
        .abs()
        .greaterThan(half.x)
        .or(pos.y.abs().greaterThan(half.y))
      If(outside.or(life.lessThanEqual(0)), () => {
        pos.assign(
          vec2(random1.sub(0.5).mul(width), random2.sub(0.5).mul(height)),
        )
        vel.assign(vec2(0, 0))
        life.assign(lifetime.mul(random3.add(0.5)))
      })
    })
  })().compute(MAX_COUNT)

  // 2. fade the trails
  const fade = Fn(() => {
    const t = trailBuffer.element(instanceIndex)
    t.assign(t.mul(trailDecay))
  })().compute(cols * rows)

  // terrain: height map in grays with the wet trails tinted by the drop that made them
  const terrainBrightness = uniform(1)
  const terrainMaterial = new MeshBasicNodeMaterial()
  terrainMaterial.depthWrite = false
  const terrainGrid = uv().mul(vec2(cols, rows))
  const terrainHeight = sampleHeight(terrainGrid)
  const wet = sampleTrail(terrainGrid)
  terrainMaterial.colorNode = mix(
    vec3(terrainHeight.mul(0.9).mul(terrainBrightness)),
    sampleTrailColor(terrainGrid).mul(0.8),
    wet.mul(0.6),
  )
  const terrain = new Mesh(new PlaneGeometry(width, height), terrainMaterial)
  terrain.renderOrder = -1
  scene.add(terrain)

  // drops: colored by direction
  const material = new SpriteNodeMaterial()
  material.depthTest = false
  material.depthWrite = false
  const dotSize = uniform(2)
  const dropOpacity = uniform(1)
  material.positionNode = vec3(positionBuffer.toAttribute(), 0.5)
  // the quad is a little bigger than the drop so its anti-aliased edge has
  // room and isn't clipped into a square
  const pixel = 1 / window.devicePixelRatio
  const quadSize = dotSize.add(2 * pixel)
  material.scaleNode = quadSize
  // round drops with an edge exactly one screen pixel wide, so they stay
  // smooth at any size and pixel ratio; drops under a pixel fade out instead
  // of snapping to a whole pixel
  material.transparent = true
  const radius = dotSize.mul(0.5).max(pixel * 0.5)
  const distance = length(uv().sub(0.5)).mul(quadSize)
  const coverage = radius.sub(distance).div(pixel).add(0.5).clamp(0, 1)
  material.opacityNode = coverage
    .mul(dotSize.div(pixel).min(1))
    .mul(dropOpacity)
  material.colorNode = directionColor(velocityBuffer.toAttribute())
  const sprite = new Sprite(material)
  sprite.count = COUNT
  sprite.frustumCulled = false
  scene.add(sprite)

  renderer.compute(initHeights)

  let last = performance.now()
  renderer.setAnimationLoop(() => {
    const now = performance.now()
    const delta = Math.min((now - last) / 1000, 0.05) * config.speed
    last = now
    dt.value = delta
    frame.value = (frame.value + 1) % 1_000_000
    activeCount.value = config.dots
    sprite.count = config.dots
    dotSize.value = config.dotSize
    dropOpacity.value = config.opacity
    gravity.value = config.gravity
    damping.value = Math.exp(-config.friction * delta)
    lifetime.value = config.lifetime
    hueBase.value = config.hue / 360
    hueSpread.value = config.hueSpread
    trailDecay.value =
      config.trail > 0 ? Math.exp(-(delta * 4) / config.trail) : 0
    terrainBrightness.value = config.terrain
    noiseTime.value += delta * config.drift
    // fade the waves in and out over a couple of seconds instead of snapping
    const previousStrength = waveStrength.value
    waveStrength.value = config.breathe
      ? Math.min(previousStrength + delta / 2, 1)
      : Math.max(previousStrength - delta / 2, 0)
    if (waveStrength.value > 0) {
      wavePhase.value = (wavePhase.value + delta / config.breathPeriod) % 1
    }
    waveSize.value = config.waveSize
    // the height buffer is only for display, so skip it while terrain is hidden
    const changing =
      config.drift > 0 || waveStrength.value > 0 || previousStrength > 0
    if (config.terrain > 0 && changing) renderer.compute(initHeights)
    renderer.compute(update)
    renderer.compute(fade)
    renderer.render(scene, camera)
  })

  return {
    destroy: () => {
      renderer.setAnimationLoop(null)
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}
