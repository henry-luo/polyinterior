import {
  ACESFilmicToneMapping, AnimationMixer, CanvasTexture, Color, DirectionalLight, GridHelper, Group, HemisphereLight, MathUtils,
  Mesh, MeshStandardMaterial, Object3D, PerspectiveCamera, PlaneGeometry, PMREMGenerator, PointLight, Scene,
  ShaderMaterial, SphereGeometry, SpotLight, TextureLoader, Vector3, WebGLRenderer
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'

function dispose(root) {
  const maps = new Set()
  root.traverse(node => {
    if (!node.isMesh) return
    node.geometry.dispose()
    for (const mat of [node.material].flat()) {
      for (const prop of Object.values(mat)) if (prop?.isTexture) maps.add(prop)
      mat.dispose()
    }
  })
  for (const texture of maps) {
    texture.dispose()
    texture.image?.close?.()
  }
}

// Lamp colour by colour temperature, and the dimmer level the source lamps start at.
const KELVIN = [1800, 2200, 2700, 3000, 3500, 4000, 5000, 6500]
const COLORS = ['#ff7e35', '#ff963e', '#ffa95b', '#ffb776', '#ffc893', '#ffd9ad', '#ffe9d5', '#f9faff']
const LEVEL = 0.8
// A lit lamp lowers the studio lights to this share so its glow and light read.
const DIMMED = 0.3

// A floor and wall that catch a lit lamp's light, fading out into the backdrop.
function surface() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const g = canvas.getContext('2d')
  const fade = g.createRadialGradient(128, 128, 0, 128, 128, 128)
  fade.addColorStop(0, '#fff')
  fade.addColorStop(0.35, '#fff')
  fade.addColorStop(1, '#000')
  g.fillStyle = fade
  g.fillRect(0, 0, 256, 256)
  const material = new MeshStandardMaterial({ color: '#c9bda7', roughness: 0.87, metalness: 0, transparent: true, depthWrite: false, alphaMap: new CanvasTexture(canvas) })
  const mesh = new Mesh(new PlaneGeometry(9, 9), material)
  mesh.receiveShadow = true
  mesh.visible = false
  mesh.renderOrder = -1
  return mesh
}

export function createViewer(canvas, assets = '') {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.8
  renderer.shadowMap.enabled = true
  const scene = new Scene()
  const camera = new PerspectiveCamera(23, 1, 0.04, 50)
  const controls = new OrbitControls(camera, canvas)
  controls.autoRotateSpeed = 1.5
  controls.minDistance = 0.35
  controls.maxDistance = 28
  controls.zoomToCursor = true
  const pmrem = new PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  scene.environment = pmrem.fromScene(room, 0.045).texture
  pmrem.dispose()
  room.dispose()
  scene.environmentIntensity = 0.45
  const fill = new HemisphereLight(0xe7efff, 0xcbb699, 0.37)
  const rim = new DirectionalLight(0xfffef0, 1.17)
  rim.position.set(1.4, 2, -3.3)
  const key = new DirectionalLight(0xfff0df, 1.86)
  key.position.set(-3.5, 4.6, 2.7)
  key.castShadow = true
  Object.assign(key.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, near: 1, far: 18 })
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.normalBias = 0.002
  key.shadow.bias = -0.00012
  // The original floor renders cover three times the object's largest span.
  const shadows = new TextureLoader()
  const floor = new Mesh(new PlaneGeometry(6, 6), new ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { contact: { value: null } },
    vertexShader: `varying vec2 coord;
      void main(){ coord = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform sampler2D contact;
      varying vec2 coord;
      void main(){ gl_FragColor = vec4(0.07, 0.045, 0.025, 1.0 - texture2D(contact,coord).r); }`
  }))
  floor.rotation.x = -Math.PI / 2
  floor.visible = false
  const grid = new GridHelper(12, 60, 0x988f85, 0xb3afa7)
  grid.material.transparent = true
  grid.material.opacity = 0.37
  grid.visible = false
  const ground = surface(), wall = surface()
  ground.rotation.x = -Math.PI / 2
  const root = new Group()
  scene.add(root, key, rim, fill, floor, grid, ground, wall)
  const studio = [[key, key.intensity], [rim, rim.intensity], [fill, fill.intensity], [scene, scene.environmentIntensity]]

  const loader = new GLTFLoader()
  let current, mixer, playing = false, wireframe = false, active = false
  let gltf = null, lamp = null, lit = false, fixtures = [], back = 0
  let suspended = false, preset = 'studio', pending = 0, previous = 0, autoFit = true

  function draw(time) {
    pending = 0
    const dt = Math.min((time - previous) / 1000, 0.08)
    previous = time
    if (playing) mixer?.update(dt)
    if (controls.autoRotate) controls.update(dt)
    renderer.render(scene, camera)
    if (controls.autoRotate || (playing && mixer)) invalidate()
  }

  function invalidate() {
    if (!pending && active) pending = requestAnimationFrame(draw)
  }
  controls.addEventListener('change', invalidate)
  controls.addEventListener('start', () => { autoFit = false })

  // Fit the projected vertices so thin or diagonal objects use the stage well.
  function fit(view = 'studio') {
    preset = view
    autoFit = true
    if (!current) return
    const pitch = suspended ? -0.41 : floor.position.y > -0.22 ? 0.69 : 0.34
    const angles = { studio: [0.63, pitch], front: [0, 0], side: [Math.PI / 2, 0], top: [0, Math.PI / 2 - 0.0001] }
    const [azimuth, elevation] = angles[view]
    const axis = new Vector3().setFromSphericalCoords(1, Math.PI / 2 - elevation, azimuth)
    camera.position.copy(axis)
    controls.target.set(0, 0, 0)
    camera.lookAt(controls.target)
    const inverse = camera.quaternion.clone().invert()
    const slope = Math.tan(MathUtils.degToRad(camera.fov / 2))
    const v = new Vector3()
    let distance = 0
    root.updateMatrixWorld(true)
    root.traverse(node => {
      if (!node.isMesh) return
      const pos = node.geometry.attributes.position
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(node.matrixWorld).applyQuaternion(inverse)
        distance = Math.max(distance, v.z + Math.max(Math.abs(v.x) / (0.8 * camera.aspect), Math.abs(v.y) / 0.72) / slope)
      }
    })
    camera.position.copy(axis).multiplyScalar(Math.max(1.5, distance))
    controls.update()
    invalidate()
  }

  new ResizeObserver(() => {
    const {clientWidth: w, clientHeight: h} = canvas
    active = Boolean(w && h)
    if (!active) return
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    if (autoFit) fit(preset)
    invalidate()
  }).observe(canvas)

  function wire(value) {
    wireframe = value
    root.traverse(node => {
      if (node.isMesh) node.material.wireframe = value
    })
    invalidate()
  }

  // Turn a lamp on: its diffusers glow in the lamp's colour, each lens becomes a point
  // or spot light, candles get a flame, and the studio dims. Off restores the GLB as
  // published. Lens positions are millimetres in the frame or in the swinging joint.
  function relight() {
    for (const object of fixtures) {
      object.removeFromParent()
      object.dispose?.()
      object.geometry?.dispose()
      object.material?.dispose()
    }
    fixtures = []
    const on = lit && Boolean(lamp && gltf)
    // Pendants and sconces light a floor further down, and sconces wash their wall.
    const drop = { drop: 0.7, wall: 1.1 }[lamp?.mount] ?? 0
    ground.visible = on
    ground.position.y = floor.position.y - 0.002 - drop
    wall.visible = on && lamp.mount === 'wall'
    wall.position.set(0, 0, back - 0.002)
    floor.material.visible = !on || !drop
    const color = new Color(COLORS[Math.max(0, KELVIN.indexOf(lamp?.kelvin))])
    for (const [object, value] of studio) object[object.isScene ? 'environmentIntensity' : 'intensity'] = value * (on ? DIMMED : 1)
    gltf?.scene.traverse(node => {
      if (!node.isMesh) return
      const material = node.material
      const base = material.userData.published ??= { emissive: material.emissive.clone(), emissiveIntensity: material.emissiveIntensity, emissiveMap: material.emissiveMap }
      const glow = on && lamp.emit.includes(material.name)
      const clear = on && (lamp.pass ?? []).includes(material.name)
      node.castShadow = !glow && !clear
      node.receiveShadow = !glow
      if (glow) {
        material.emissive.set(color)
        material.emissiveIntensity = LEVEL * (lamp.halfAngle != null && lamp.halfAngle < 40 ? 2.8 : 1.45)
        material.emissiveMap = lamp.textured ? material.map : null
      } else {
        material.emissive.copy(base.emissive)
        material.emissiveIntensity = base.emissiveIntensity
        material.emissiveMap = base.emissiveMap
      }
      material.needsUpdate = true
    })
    if (!on) return invalidate()
    let parent = gltf.scene
    if (lamp.joint != null) {
      gltf.scene.traverse(node => {
        if (gltf.parser.associations.get(node)?.nodes === lamp.joint) parent = node
      })
    }
    // Lights keep their size in metres while the stage is scaled to fit the view.
    const scale = root.scale.x
    const spot = lamp.halfAngle != null
    const intensity = lamp.output * LEVEL * scale * scale
    const reach = Math.max(0.45, 5 * Math.sqrt(lamp.output)) * scale
    const slots = Math.min(3, lamp.ports.length)
    const casting = new Set(Array.from({ length: slots }, (_, j) => Math.floor(j * lamp.ports.length / slots)))
    lamp.ports.forEach((port, i) => {
      const at = new Vector3(port[0], port[1], port[2]).multiplyScalar(0.001)
      const light = spot
        ? new SpotLight(color, intensity, reach, MathUtils.degToRad(lamp.halfAngle), lamp.halfAngle < 25 ? 0.28 : 0.57, 2)
        : new PointLight(color, intensity, reach, 2)
      light.position.copy(at)
      if (spot) {
        light.target = new Object3D()
        light.target.position.copy(at).add(new Vector3(port[3], port[4], port[5]))
        parent.add(light.target)
        fixtures.push(light.target)
      }
      if (casting.has(i)) {
        light.castShadow = true
        light.shadow.mapSize.setScalar(spot ? 1024 : 512)
        light.shadow.bias = -0.0002
        light.shadow.normalBias = 0.0006 * scale
        light.shadow.radius = 2.4
        light.shadow.camera.near = 0.008 * scale
        light.shadow.camera.far = reach
      }
      parent.add(light)
      fixtures.push(light)
      if (lamp.flame) {
        const flame = new Mesh(new SphereGeometry(1, 16, 12), new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 4 * LEVEL }))
        flame.position.copy(at)
        flame.scale.set(lamp.flame * 0.00094, lamp.flame * 0.002, lamp.flame * 0.00094)
        parent.add(flame)
        fixtures.push(flame)
      }
    })
    invalidate()
  }

  async function show(model, bytes, isCurrent, light = null) {
    const parsed = await loader.parseAsync(bytes.buffer, '')
    if (!isCurrent()) {
      dispose(parsed.scene)
      return
    }
    const same = current === model.id
    const t = same && mixer ? mixer.time : 0
    mixer?.stopAllAction()
    gltf = null
    relight()
    dispose(root)
    root.clear()
    gltf = parsed
    lamp = light
    current = model.id
    const lo = new Vector3(...model.lo), hi = new Vector3(...model.hi)
    const size = hi.clone().sub(lo)
    const scale = 2 / Math.max(size.x, size.y, size.z)
    root.scale.setScalar(scale)
    root.position.copy(hi).add(lo).multiplyScalar(-scale / 2)
    floor.position.y = -size.y * scale / 2 - 0.001
    back = -size.z * scale / 2
    grid.position.y = floor.position.y
    if (!same) {
      suspended = model.category === 'Ceiling lights' ||
        ['chochin','gongdeng','furin','mosaic-lamp','fanous','punchbag','hanging-scroll'].includes(model.id)
      floor.visible = false
      const map = floor.material.uniforms.contact
      map.value?.dispose()
      map.value = null
      if (!suspended) {
        map.value = shadows.load(assets + 'shadows/' + model.id + '.png', tex => {
          if (tex !== map.value) return
          floor.visible = true
          invalidate()
        })
      }
    }
    root.add(gltf.scene)
    root.traverse(node => {
      if (node.isMesh) node.castShadow = node.receiveShadow = true
    })
    relight()
    mixer = null
    if (gltf.animations.length) {
      mixer = new AnimationMixer(gltf.scene)
      mixer.clipAction(gltf.animations[0]).play()
      mixer.setTime(t)
    }
    wire(wireframe)
    if (!same) fit()
    invalidate()
  }

  return {
    show, wire, fit,
    spin(value) { controls.autoRotate = value; invalidate() },
    play(value) { playing = value; invalidate() },
    grid(value) { grid.visible = value; invalidate() },
    light(value) { lit = value; relight() }
  }
}
