import {
  ACESFilmicToneMapping, AnimationMixer, DirectionalLight, GridHelper, Group, HemisphereLight, MathUtils,
  Mesh, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene,
  ShaderMaterial, TextureLoader, Vector3, WebGLRenderer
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

export function createViewer(canvas) {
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
  const root = new Group()
  scene.add(root, key, rim, fill, floor, grid)

  const loader = new GLTFLoader()
  let current, mixer, playing = false, wireframe = false, active = false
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

  async function show(model, bytes, isCurrent) {
    const gltf = await loader.parseAsync(bytes.buffer, '')
    if (!isCurrent()) {
      dispose(gltf.scene)
      return
    }
    const same = current === model.id
    const t = same && mixer ? mixer.time : 0
    mixer?.stopAllAction()
    dispose(root)
    root.clear()
    current = model.id
    const lo = new Vector3(...model.lo), hi = new Vector3(...model.hi)
    const size = hi.clone().sub(lo)
    const scale = 2 / Math.max(size.x, size.y, size.z)
    root.scale.setScalar(scale)
    root.position.copy(hi).add(lo).multiplyScalar(-scale / 2)
    floor.position.y = -size.y * scale / 2 - 0.001
    grid.position.y = floor.position.y
    if (!same) {
      suspended = model.category === 'Ceiling lights' ||
        ['chochin','gongdeng','furin','mosaic-lamp','fanous','punchbag','hanging-scroll'].includes(model.id)
      floor.visible = false
      const map = floor.material.uniforms.contact
      map.value?.dispose()
      map.value = null
      if (!suspended) {
        map.value = shadows.load('shadows/' + model.id + '.png', tex => {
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
    grid(value) { grid.visible = value; invalidate() }
  }
}
