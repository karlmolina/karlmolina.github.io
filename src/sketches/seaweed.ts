import {
  atan,
  cos,
  Fn,
  If,
  instancedArray,
  instanceIndex,
  length,
  Loop,
  mix,
  mx_noise_float,
  sin,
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

// an experiment on the rain sketch: instead of drops rolling downhill, each
// strand is anchored to one spot and streams downhill like seaweed in a
// current, swaying and jittering so you see the flow without anything moving

// buffers are sized for MAX_COUNT; the slider picks how many are active
const MAX_COUNT = 20_000
const COUNT = 4_000
// distance in pixels between the two samples used to measure the slope
const SLOPE_STEP = 2
// pixels per cell of the precomputed flow field
const FLOW_CELL = 4
// pixels between the dots that make up a strand, small enough that they
// overlap into a continuous line
const POINT_SPACING = 1.25

export interface SeaweedConfig {
  strands: number
  // length of a strand in pixels (rebuilds the sketch)
  length: number
  // thickness of a strand at its root in pixels
  thickness: number
  // 0 = strands stick straight out from their anchor, 1 = each part of the
  // strand follows the downhill direction where it is, so strands curve
  follow: number
  // radians the strand swings side to side
  sway: number
  // swings per second
  swaySpeed: number
  // radians of random shake on top of the sway
  jitter: number
  // how bright the terrain is under the strands, 0-1
  terrain: number
  // how fast the noise moves through its third axis, 0 = static
  drift: number
  hue: number
  hueSpread: number
  noiseScale: number
  octaves: number
  seed: number
  speed: number
  opacity: number
}

export const defaultSeaweedConfig = (): SeaweedConfig => ({
  strands: COUNT,
  length: 24,
  thickness: 2,
  follow: 1,
  sway: 0.35,
  swaySpeed: 0.8,
  jitter: 0.3,
  terrain: 0,
  drift: 0.1,
  hue: 200,
  hueSpread: 1,
  noiseScale: 220,
  octaves: 4,
  seed: 1,
  speed: 1,
  opacity: 1,
})

export const seaweedControls: Control<SeaweedConfig>[] = [
  {
    type: 'range',
    key: 'strands',
    label: 'strands',
    min: 100,
    max: MAX_COUNT,
    step: 100,
    help: 'How many strands are anchored on the screen.',
  },
  {
    type: 'range',
    key: 'length',
    label: 'length',
    min: 4,
    max: 120,
    step: 1,
    rebuild: true,
    help: 'Length of each strand in pixels.',
  },
  {
    type: 'range',
    key: 'thickness',
    label: 'thickness',
    min: 0.5,
    max: 8,
    step: 0.25,
    help: 'Width of a strand at its root. Strands taper toward the tip.',
  },
  {
    type: 'range',
    key: 'follow',
    label: 'follow flow',
    min: 0,
    max: 1,
    step: 0.05,
    help: 'At 0 strands stick straight out downhill from their anchor. At 1 every part of a strand bends to follow the downhill direction where it is, so long strands curve along the terrain.',
  },
  {
    type: 'range',
    key: 'sway',
    label: 'sway',
    min: 0,
    max: 2,
    step: 0.05,
    help: 'How far strands swing side to side, as a wave running from root to tip.',
  },
  {
    type: 'range',
    key: 'swaySpeed',
    label: 'sway speed',
    min: 0,
    max: 4,
    step: 0.05,
    help: 'Side to side swings per second.',
  },
  {
    type: 'range',
    key: 'jitter',
    label: 'jitter',
    min: 0,
    max: 2,
    step: 0.05,
    help: 'Random shaking on top of the sway, so each strand moves a little differently.',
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
    help: 'How fast the terrain morphs over time, turning the strands with it. 0 keeps it still.',
  },
  {
    type: 'range',
    key: 'noiseScale',
    label: 'noise scale',
    min: 40,
    max: 800,
    step: 10,
    rebuild: true,
    help: 'Size of the hills in pixels.',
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
    help: 'Picks a different random terrain and anchor spots.',
  },
  {
    type: 'range',
    key: 'hue',
    label: 'hue',
    min: 0,
    max: 360,
    step: 1,
    help: 'Base color of the strands, as a hue angle.',
  },
  {
    type: 'range',
    key: 'hueSpread',
    label: 'hue spread',
    min: 0,
    max: 1,
    step: 0.01,
    help: 'How much the color changes with the direction a strand points. 1 spans the whole rainbow.',
  },
  {
    type: 'range',
    key: 'speed',
    label: 'step speed',
    min: 0,
    max: 2,
    step: 0.05,
    help: 'Animation speed. 1 is normal, 0 pauses.',
  },
  {
    type: 'range',
    key: 'opacity',
    label: 'opacity',
    min: 0,
    max: 1,
    step: 0.05,
    help: 'How see-through the strands are.',
  },
]

export default async (config: SeaweedConfig) => {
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

  const half = vec2(width / 2, height / 2)
  const noiseTime = uniform(0)

  // fractal perlin noise in 0-1 at a position in pixels from the bottom left,
  // the same terrain the rain sketch uses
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
    return sum.div(total).mul(0.5).add(0.5)
  }

  // flow field: the downhill direction and height at the center of every
  // FLOW_CELL pixel cell, refreshed only when the terrain drifts, so strands
  // read a cheap grid instead of evaluating the noise for every point
  const cols = Math.ceil(width / FLOW_CELL)
  const rows = Math.ceil(height / FLOW_CELL)
  const gridMax = vec2(cols - 1, rows - 1)
  const flowBuffer = instancedArray(cols * rows, 'vec2')
  const heightBuffer = instancedArray(cols * rows, 'float')
  const updateField = Fn(() => {
    const cell = vec2(
      instanceIndex.mod(uint(cols)).toFloat(),
      instanceIndex.div(uint(cols)).toFloat(),
    )
    const pixels = cell.add(0.5).mul(FLOW_CELL)
    const dx = noiseHeight(pixels.add(vec2(SLOPE_STEP, 0))).sub(
      noiseHeight(pixels.sub(vec2(SLOPE_STEP, 0))),
    )
    const dy = noiseHeight(pixels.add(vec2(0, SLOPE_STEP))).sub(
      noiseHeight(pixels.sub(vec2(0, SLOPE_STEP))),
    )
    const slope = vec2(dx, dy).negate()
    flowBuffer.element(instanceIndex).assign(slope.div(length(slope).max(1e-9)))
    heightBuffer.element(instanceIndex).assign(noiseHeight(pixels))
  })().compute(cols * rows)

  // bilinear value of a grid buffer at a position in pixels from the bottom left
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bilinear = (buffer: any, pixels: any) => {
    const g = pixels.div(FLOW_CELL).sub(0.5).clamp(vec2(0, 0), gridMax)
    const i0 = g.floor()
    const f = g.fract()
    const i1 = i0.add(1).min(gridMax)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const at = (x: any, y: any) => buffer.element(y.mul(cols).add(x).toUint())
    return mix(
      mix(at(i0.x, i0.y), at(i1.x, i0.y), f.x),
      mix(at(i0.x, i1.y), at(i1.x, i1.y), f.x),
      f.y,
    )
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const downhill = (pixels: any): any => {
    const v = bilinear(flowBuffer, pixels)
    return v.div(length(v).max(1e-6))
  }

  const points = Math.max(3, Math.ceil(config.length / POINT_SPACING))
  const segment = config.length / points

  // anchors in pixels from the screen center, spread by a seeded random so
  // the same seed always plants the same spots
  let state = (config.seed * 2654435761 + 1) >>> 0
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
  const anchors = new Float32Array(MAX_COUNT * 2)
  const phases = new Float32Array(MAX_COUNT)
  for (let i = 0; i < MAX_COUNT; i += 1) {
    anchors[i * 2] = (random() - 0.5) * width
    anchors[i * 2 + 1] = (random() - 0.5) * height
    phases[i] = random() * Math.PI * 2
  }
  const anchorBuffer = storage(
    new StorageInstancedBufferAttribute(anchors, 2),
    'vec2',
    MAX_COUNT,
  )
  const phaseBuffer = storage(
    new StorageInstancedBufferAttribute(phases, 1),
    'float',
    MAX_COUNT,
  )
  // one dot per point along every strand, root first
  const pointBuffer = instancedArray(MAX_COUNT * points, 'vec2')
  // direction each point's strand piece points, for coloring
  const pointAngleBuffer = instancedArray(MAX_COUNT * points, 'float')

  const time = uniform(0)
  const activeCount = uniform(COUNT)
  const follow = uniform(1)
  const sway = uniform(0)
  const jitter = uniform(0)
  const hueBase = uniform(0)
  const hueSpread = uniform(1)

  // 1. lay out every strand from its anchor, one step at a time
  const update = Fn(() => {
    If(instanceIndex.toFloat().lessThan(activeCount), () => {
      const anchor = anchorBuffer.element(instanceIndex)
      const phase = phaseBuffer.element(instanceIndex)
      const rootDirection = downhill(anchor.add(half)).toVar()
      const p = anchor.toVar()
      Loop(points, ({ i }) => {
        const along = i.toFloat().div(points - 1)
        // direction of the flow where this piece of the strand is; blend
        // vectors, not angles, so it doesn't flip where the angle wraps
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const direction: any = mix(rootDirection, downhill(p.add(half)), follow)
        const local = atan(direction.y, direction.x)
        // a wave running from root to tip, growing toward the tip, plus
        // noise shake unique to each strand
        const wave = sin(time.add(phase).sub(along.mul(2.5))).mul(sway)
        const shake = mx_noise_float(
          vec3(anchor.mul(0.05), time.mul(1.7).add(along.mul(1.5))),
        ).mul(jitter)
        const angle = local.add(wave.add(shake).mul(along)).toVar()
        const index = instanceIndex.mul(uint(points)).add(i.toUint())
        pointBuffer.element(index).assign(p)
        pointAngleBuffer.element(index).assign(angle)
        p.addAssign(vec2(cos(angle), sin(angle)).mul(segment))
      })
    })
  })().compute(MAX_COUNT)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const directionColor = (angle: any) => {
    const h = hueBase.add(angle.div(2 * Math.PI).mul(hueSpread))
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

  // terrain drawn straight from the noise, dark is low and light is high
  const terrainBrightness = uniform(0)
  const terrainMaterial = new MeshBasicNodeMaterial()
  terrainMaterial.depthWrite = false
  terrainMaterial.colorNode = vec3(
    noiseHeight(uv().mul(vec2(width, height)))
      .mul(0.9)
      .mul(terrainBrightness),
  )
  const terrain = new Mesh(new PlaneGeometry(width, height), terrainMaterial)
  terrain.renderOrder = -1
  scene.add(terrain)

  // strands: overlapping round dots, thinning from root to tip
  const material = new SpriteNodeMaterial()
  material.depthTest = false
  material.depthWrite = false
  material.transparent = true
  const thickness = uniform(2)
  const strandOpacity = uniform(1)
  const along = instanceIndex
    .mod(uint(points))
    .toFloat()
    .div(points - 1)
  const size = thickness.mul(along.mul(-0.7).add(1))
  const pixel = 1 / window.devicePixelRatio
  const quadSize = size.add(2 * pixel)
  material.positionNode = vec3(pointBuffer.toAttribute(), 0.5)
  material.scaleNode = quadSize
  const radius = size.mul(0.5).max(pixel * 0.5)
  const distance = length(uv().sub(0.5)).mul(quadSize)
  const coverage = radius.sub(distance).div(pixel).add(0.5).clamp(0, 1)
  material.opacityNode = coverage.mul(size.div(pixel).min(1)).mul(strandOpacity)
  material.colorNode = directionColor(pointAngleBuffer.toAttribute())
  const sprite = new Sprite(material)
  sprite.count = COUNT * points
  sprite.frustumCulled = false
  scene.add(sprite)

  let first = true
  let last = performance.now()
  renderer.setAnimationLoop(() => {
    const now = performance.now()
    const delta = Math.min((now - last) / 1000, 0.05) * config.speed
    last = now
    time.value += delta * config.swaySpeed * Math.PI * 2
    noiseTime.value += delta * config.drift
    activeCount.value = config.strands
    sprite.count = config.strands * points
    follow.value = config.follow
    sway.value = config.sway
    jitter.value = config.jitter
    thickness.value = config.thickness
    strandOpacity.value = config.opacity
    hueBase.value = config.hue / 360
    hueSpread.value = config.hueSpread
    terrainBrightness.value = config.terrain
    if (first || config.drift > 0) renderer.compute(updateField)
    first = false
    renderer.compute(update)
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
