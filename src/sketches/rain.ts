import {
  atan,
  dot,
  Fn,
  fwidth,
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
// side in cells of the square of the ink buffer each brush stroke repaints
const BRUSH_TILE = 128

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
  // width in pixels of the brush strokes drawn with the pointer
  brushSize: number
  // height of a drawn stroke; negative strokes dig channels instead of walls
  wallHeight: number
  // seconds a drawn stroke takes to fade away, 0 = never
  inkFade: number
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
  hue: 200,
  hueSpread: 1,
  noiseScale: 220,
  octaves: 4,
  seed: 1,
  speed: 1,
  opacity: 1,
  brushSize: 16,
  wallHeight: 1,
  inkFade: 10,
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
  {
    type: 'range',
    key: 'brushSize',
    label: 'brush size',
    min: 2,
    max: 80,
    step: 1,
    help: 'Width in pixels of the strokes you draw by dragging on the rain.',
  },
  {
    type: 'range',
    key: 'wallHeight',
    label: 'wall height',
    min: -3,
    max: 3,
    step: 0.1,
    help: 'How tall drawn strokes are. Positive strokes are walls the drops roll around and pool against, negative strokes are channels the drops fall into and follow.',
  },
  {
    type: 'range',
    key: 'inkFade',
    label: 'stroke fade',
    min: 0,
    max: 60,
    step: 1,
    help: 'Seconds a drawn stroke takes to wear away. 0 keeps strokes until the sketch restarts.',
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
  const canvas = renderer.domElement
  canvas.style.display = 'block'
  // let pointer drags draw instead of scrolling or zooming the page
  canvas.style.touchAction = 'none'
  parent.appendChild(canvas)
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
  // strokes drawn with the pointer, 0-1; added to the terrain as walls
  const inkBuffer = instancedArray(cols * rows, 'float')

  const half = vec2(width / 2, height / 2)
  const gridMax = vec2(cols - 1, rows - 1)

  // third noise axis, advanced every frame so the terrain slowly morphs
  const noiseTime = uniform(0)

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
    return sum.div(total).mul(0.5).add(0.5)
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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sampleInk: any = bilinear(inkBuffer)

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
  const wallHeight = uniform(1)
  // ink lost per frame
  const inkDecay = uniform(0)

  // 1. roll downhill on the height buffer; respawn when done
  // color by travel direction, same rule as electric birds
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const directionColor = (v: any) => {
    const turns = atan(v.y, v.x).div(2 * Math.PI)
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
      // drawn strokes add to the height, so drops roll off and around them
      const inkAt = (x: number, y: number) =>
        sampleInk(here.add(vec2(x, y)).div(CELL))
      const inkDx = inkAt(SLOPE_STEP, 0).sub(inkAt(-SLOPE_STEP, 0))
      const inkDy = inkAt(0, SLOPE_STEP).sub(inkAt(0, -SLOPE_STEP))
      // roll toward lower ground
      const slope = vec2(dx, dy)
        .add(vec2(inkDx, inkDy).mul(wallHeight))
        .div(2 * SLOPE_STEP)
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

  // 2. fade the trails and the drawn strokes
  const fade = Fn(() => {
    const t = trailBuffer.element(instanceIndex)
    t.assign(t.mul(trailDecay))
    const ink = inkBuffer.element(instanceIndex)
    ink.assign(ink.sub(inkDecay).max(0))
  })().compute(cols * rows)

  // 3. paint one brush segment into the ink buffer; only the BRUSH_TILE
  // square at tileOrigin is visited, so long drags are split into pieces
  // that fit (see paintSegment)
  const segmentStart = uniform(vec2(0, 0))
  const segmentEnd = uniform(vec2(0, 0))
  const tileOrigin = uniform(vec2(0, 0))
  const brushRadius = uniform(8)
  const paint = Fn(() => {
    const cell = tileOrigin.add(
      vec2(
        instanceIndex.mod(uint(BRUSH_TILE)).toFloat(),
        instanceIndex.div(uint(BRUSH_TILE)).toFloat(),
      ),
    )
    const inside = cell.x
      .greaterThanEqual(0)
      .and(cell.y.greaterThanEqual(0))
      .and(cell.x.lessThanEqual(cols - 1))
      .and(cell.y.lessThanEqual(rows - 1))
    If(inside, () => {
      const path = segmentEnd.sub(segmentStart)
      const along = dot(cell.sub(segmentStart), path)
        .div(dot(path, path).max(1e-6))
        .clamp(0, 1)
      const nearest = segmentStart.add(path.mul(along))
      // smooth bump, so the wall has a gentle slope for drops to roll off
      const weight = smoothstep(brushRadius, 0, length(cell.sub(nearest)))
      const ink = inkBuffer.element(cell.y.mul(cols).add(cell.x).toUint())
      ink.assign(ink.max(weight))
    })
  })().compute(BRUSH_TILE * BRUSH_TILE)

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
  // drawn strokes: the ink field is a smooth bump, so its half-height contour
  // is a clean curve; shade inside it with an edge one screen pixel wide so
  // strokes look like smooth anti-aliased paint instead of a blurry smear
  const ink = sampleInk(terrainGrid)
  const inkCoverage = ink
    .sub(0.5)
    .div(fwidth(ink).max(1e-4))
    .add(0.5)
    .clamp(0, 1)
  terrainMaterial.colorNode = mix(
    terrainMaterial.colorNode,
    vec3(0.6),
    inkCoverage.mul(0.7),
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

  // drawing: pointer drags queue segments (in grid cell indices) that are
  // painted into the ink buffer at the start of the next frame
  const segments: [number, number, number, number][] = []
  type Point = { x: number; y: number }
  // per pointer: the last raw point and the midpoint the curve has reached
  const strokes = new Map<number, { last: Point; mid: Point }>()
  // smooth the raw pointer points into a curve: from the previous midpoint to
  // the next one, bending through the raw point between them, so fast
  // strokes come out as round curves instead of straight chords with corners
  const curveTo = (from: Point, control: Point, to: Point) => {
    const span =
      Math.hypot(control.x - from.x, control.y - from.y) +
      Math.hypot(to.x - control.x, to.y - control.y)
    const pieces = Math.min(Math.max(Math.ceil(span / 4), 1), 16)
    let previous = from
    for (let i = 1; i <= pieces; i += 1) {
      const t = i / pieces
      const a = (1 - t) * (1 - t)
      const b = 2 * (1 - t) * t
      const c = t * t
      const point = {
        x: a * from.x + b * control.x + c * to.x,
        y: a * from.y + b * control.y + c * to.y,
      }
      segments.push([previous.x, previous.y, point.x, point.y])
      previous = point
    }
  }
  const toGrid = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect()
    return {
      x: (e.clientX - rect.left) / CELL - 0.5,
      y: (height - (e.clientY - rect.top)) / CELL - 0.5,
    }
  }
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    const p = toGrid(e)
    strokes.set(e.pointerId, { last: p, mid: p })
    segments.push([p.x, p.y, p.x, p.y])
  }
  const onPointerMove = (e: PointerEvent) => {
    const stroke = strokes.get(e.pointerId)
    if (!stroke) return
    // coalesced events give every sample the pointer took since the last event
    const events = e.getCoalescedEvents?.() ?? []
    for (const event of events.length > 0 ? events : [e]) {
      const p = toGrid(event)
      if (Math.hypot(p.x - stroke.last.x, p.y - stroke.last.y) < 1) continue
      const mid = { x: (stroke.last.x + p.x) / 2, y: (stroke.last.y + p.y) / 2 }
      curveTo(stroke.mid, stroke.last, mid)
      stroke.mid = mid
      stroke.last = p
    }
  }
  const onPointerUp = (e: PointerEvent) => {
    const stroke = strokes.get(e.pointerId)
    // finish the curve at the last point the pointer reached
    if (stroke) {
      segments.push([stroke.mid.x, stroke.mid.y, stroke.last.x, stroke.last.y])
    }
    strokes.delete(e.pointerId)
  }
  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerUp)

  const paintSegment = (x0: number, y0: number, x1: number, y1: number) => {
    // the bump reaches half height at half its radius, where the stroke is
    // drawn, so a radius of the full brush size draws a brushSize-wide line
    const radius = Math.max(config.brushSize / CELL, 1)
    const margin = Math.ceil(radius) + 1
    const maxLength = Math.max(BRUSH_TILE - 2 * margin, 1)
    const pieces = Math.max(
      1,
      Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) / maxLength),
    )
    brushRadius.value = radius
    for (let i = 0; i < pieces; i += 1) {
      const ax = x0 + ((x1 - x0) * i) / pieces
      const ay = y0 + ((y1 - y0) * i) / pieces
      const bx = x0 + ((x1 - x0) * (i + 1)) / pieces
      const by = y0 + ((y1 - y0) * (i + 1)) / pieces
      segmentStart.value.set(ax, ay)
      segmentEnd.value.set(bx, by)
      tileOrigin.value.set(
        Math.floor(Math.min(ax, bx)) - margin,
        Math.floor(Math.min(ay, by)) - margin,
      )
      renderer.compute(paint)
    }
  }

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
    wallHeight.value = config.wallHeight
    inkDecay.value = config.inkFade > 0 ? delta / config.inkFade : 0
    for (const [x0, y0, x1, y1] of segments) paintSegment(x0, y0, x1, y1)
    segments.length = 0
    noiseTime.value += delta * config.drift
    // the height buffer is only for display, so skip it while terrain is hidden
    if (config.terrain > 0 && config.drift > 0) renderer.compute(initHeights)
    renderer.compute(update)
    renderer.compute(fade)
    renderer.render(scene, camera)
  })

  return {
    destroy: () => {
      renderer.setAnimationLoop(null)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}
