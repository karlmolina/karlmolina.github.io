import './style.css'

import { html } from 'htl'
import Navigo from 'navigo'
import p5 from 'p5'

import configMenu from './lib/config-menu.ts'
import { $ } from './lib/html-utils.ts'
import home from './pages/home.ts'
import blob, { blobControls, defaultBlobConfig } from './sketches/blob.ts'
import connected from './sketches/connected.ts'
import electricBirds, {
  defaultElectricBirdsConfig,
  electricBirdsControls,
} from './sketches/electric-birds.ts'
import rain, { defaultRainConfig, rainControls } from './sketches/rain.ts'
import seaweed, {
  defaultSeaweedConfig,
  seaweedControls,
} from './sketches/seaweed.ts'
import slinkyMonster from './sketches/slinky-monster.ts'
import smoke, { defaultSmokeConfig, smokeControls } from './sketches/smoke.ts'
import tornadoHole, {
  defaultTornadoHoleConfig,
} from './sketches/tornado-hole.ts'
import tree from './sketches/tree.ts'
import sketchUtils from './utils/sketch-utils.ts'

const navigo = new Navigo('/', { hash: true })

const sketchList = [
  'connected',
  'slinky monster',
  'tree',
  'tornado hole',
  'blob',
  'electric birds',
  'rain',
  'smoke',
]
const p5Sketches = {
  connected: connected,
  'slinky monster': slinkyMonster,
  tree: tree,
}
// rain and seaweed share a terrain, so their pages get a switch above the
// settings that jumps to the other one, carrying the shared settings across
const rainModes = { rain: 'rain-config', seaweed: 'seaweed-config' }
const sharedRainKeys = [
  'terrain',
  'drift',
  'hue',
  'hueSpread',
  'noiseScale',
  'octaves',
  'seed',
  'speed',
  'opacity',
]
const rainModeSwitch = (
  current: keyof typeof rainModes,
  menu: HTMLElement,
  config: object,
) => {
  const row = document.createElement('div')
  row.style.cssText =
    'display:flex;gap:4px;justify-content:flex-end;margin-bottom:6px'
  for (const mode of Object.keys(rainModes) as (keyof typeof rainModes)[]) {
    const button = row.appendChild(document.createElement('button'))
    button.textContent = mode
    const active = mode === current
    button.style.cssText = `font:inherit;font-size:14px;padding:4px 8px;border:0;border-radius:4px;cursor:${
      active ? 'default' : 'pointer'
    };color:${active ? '#000' : '#fff'};background:${
      active ? '#fff' : 'rgba(0,0,0,0.6)'
    }`
    if (active) continue
    button.addEventListener('click', () => {
      const key = rainModes[mode]
      let saved: Record<string, unknown> = {}
      try {
        saved = JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}
      } catch {
        // unreadable saved settings are replaced below
      }
      const values = config as Record<string, unknown>
      for (const shared of sharedRainKeys) saved[shared] = values[shared]
      try {
        localStorage.setItem(key, JSON.stringify(saved))
      } catch {
        // storage unavailable; the other mode just starts from its defaults
      }
      navigo.navigate(`/${mode}`)
    })
  }
  menu.prepend(row)
}
let sketch: p5 | undefined
let resize: () => void
let teardown: (() => void) | undefined
navigo
  .hooks({
    before: (done) => {
      document.body.replaceChildren()
      sketch?.remove()
      teardown?.()
      teardown = undefined
      resize && window.removeEventListener('resize', resize)
      done()
    },
  })
  .on(() => {
    document.body.replaceChildren(home(sketchList))
  })

for (const [name, sketchFunction] of Object.entries(p5Sketches)) {
  // url encode name
  const encodedName = name.replace(/ /g, '%20')
  navigo.on(`/${encodedName}`, () => {
    document.title = name
    document.body.appendChild(
      html`<div id="canvas">
        <style>
          canvas {
            width: 100% !important;
            height: 100% !important;
          }
        </style>
      </div>`,
    )
    sketch = new p5(sketchUtils.wrapSketch(sketchFunction), $('#canvas'))
  })
}
navigo.on('/tornado%20hole', () => {
  document.title = 'tornado hole'
  const config = defaultTornadoHoleConfig()
  const menu = configMenu(
    'tornado-hole-config',
    [
      { type: 'checkbox', key: 'lockTop', label: 'lock top', rebuild: true },
      {
        type: 'checkbox',
        key: 'lockBottom',
        label: 'lock bottom',
        rebuild: true,
      },
      { type: 'checkbox', key: 'lockLeft', label: 'lock left', rebuild: true },
      {
        type: 'checkbox',
        key: 'lockRight',
        label: 'lock right',
        rebuild: true,
      },
      {
        type: 'range',
        key: 'dots',
        label: 'dots',
        min: 1000,
        max: 1000000,
        step: 1000,
        rebuild: true,
      },
      {
        type: 'range',
        key: 'dotSize',
        label: 'dot size',
        min: 1,
        max: 30,
        step: 1,
      },
      {
        type: 'range',
        key: 'spring',
        label: 'spring',
        min: 0.01,
        max: 0.5,
        step: 0.01,
      },
      {
        type: 'range',
        key: 'damping',
        label: 'damping',
        min: 0.9,
        max: 1,
        step: 0.001,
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
        help: 'How see-through the dots are. Low values let overlapping dots build up brightness.',
      },
      {
        type: 'range',
        key: 'pushRadius',
        label: 'push radius',
        min: 20,
        max: 400,
        step: 10,
        help: 'How far from a held dot the pointer pushes other dots away, in pixels.',
      },
      {
        type: 'range',
        key: 'pushStrength',
        label: 'push strength',
        min: 0,
        max: 5,
        step: 0.1,
        help: 'How hard a held pointer shoves nearby dots outward. 0 turns the push off.',
      },
    ],
    config,
    () => restart(),
  )
  let current = tornadoHole(config)
  const restart = () => {
    current.then((s) => {
      s.destroy()
      current = tornadoHole(config)
    })
  }
  resize = restart
  window.addEventListener('resize', resize)
  teardown = () => {
    menu.element.remove()
    current.then((s) => s.destroy())
  }
})
navigo.on('/blob', () => {
  document.title = 'blob'
  const config = defaultBlobConfig()
  const menu = configMenu('blob-config', blobControls, config, () => resize())
  // the page is white, so the menu text needs to be dark
  menu.element.style.color = '#000'
  let app = blob(config)
  document.body.appendChild(app.view)
  resize = () => {
    app.destroy(true)
    app = blob(config)
    document.body.appendChild(app.view)
  }
  window.addEventListener('resize', resize)
  teardown = () => {
    menu.element.remove()
  }
})
navigo.on('/electric%20birds', () => {
  document.title = 'electric birds'
  const config = defaultElectricBirdsConfig()
  const menu = configMenu(
    'electric-birds-config',
    electricBirdsControls,
    config,
    () => restart(),
  )
  let current = electricBirds(config)
  const restart = () => {
    current.then((s) => {
      s.destroy()
      current = electricBirds(config)
    })
  }
  resize = restart
  window.addEventListener('resize', resize)
  teardown = () => {
    menu.element.remove()
    current.then((s) => s.destroy())
  }
})
navigo.on('/rain', () => {
  document.title = 'rain'
  const config = defaultRainConfig()
  const menu = configMenu('rain-config', rainControls, config, () => restart())
  rainModeSwitch('rain', menu.element, config)
  let current = rain(config)
  const restart = () => {
    current.then((s) => {
      s.destroy()
      current = rain(config)
    })
  }
  resize = restart
  window.addEventListener('resize', resize)
  teardown = () => {
    menu.element.remove()
    current.then((s) => s.destroy())
  }
})
navigo.on('/seaweed', () => {
  document.title = 'seaweed'
  const config = defaultSeaweedConfig()
  const menu = configMenu('seaweed-config', seaweedControls, config, () =>
    restart(),
  )
  rainModeSwitch('seaweed', menu.element, config)
  let current = seaweed(config)
  const restart = () => {
    current.then((s) => {
      s.destroy()
      current = seaweed(config)
    })
  }
  resize = restart
  window.addEventListener('resize', resize)
  teardown = () => {
    menu.element.remove()
    current.then((s) => s.destroy())
  }
})
navigo.on('/smoke', () => {
  document.title = 'smoke'
  const config = defaultSmokeConfig()
  const menu = configMenu('smoke-config', smokeControls, config, () =>
    restart(),
  )
  let current = smoke(config)
  const restart = () => {
    current.then((s) => {
      s.destroy()
      current = smoke(config)
    })
  }
  resize = restart
  window.addEventListener('resize', resize)
  teardown = () => {
    menu.element.remove()
    current.then((s) => s.destroy())
  }
})
navigo.on('/github', () => {
  window.location.href = 'https://github.com/karlmolina'
})
navigo.resolve()
export default navigo
