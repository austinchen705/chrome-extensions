// 3D 地圖的繪製層（three.js）：吃 map-3d.js 的場景描述，畫出方塊世界（石板房間、路、單行道箭頭、標記房間的小房子與標記字、
// 通往別區的環、固定亂數的樹與石頭、方塊小人）。介面是 create(container, THREE, { onHover(房間鍵或 null), onSelect(房間鍵) }) → { update(scene), setVisible(visible), setMode('over'|'first'), setFacing(方向, animate), refit(), dispose() }，滑鼠指到的房間用 onHover 回報、點一下（移動不超過 5 像素，和拖曳旋轉分開）某間房用 onSelect 回報（說明與路線由 map-3d-ui.js 畫），
// map-3d-ui.js 只靠這個介面與 loadThree() 接，整合測試在載入腳本之前先定義 globalThis.CatworldMap3dRender 換成假的（這份檔案看到已存在就跳過）。
// three.js 是單一的 ES module（vendor/three/three.module.min.js），不用 addons，所以俯視的拖曳旋轉、滾輪縮放、右鍵平移自己寫在這裡。
// 不開陰影；最多每秒 30 張；沒有東西在動、視角沒變時不排下一張。
(() => {
if (globalThis.CatworldMap3dRender) return;

const THREE_FILE = 'vendor/three/three.module.min.js';
const FRAME_MS = 1000 / 30;
const MOVE_SEC = 0.22;
const TURN_SEC = 0.22;
const EYE = 0.42; // 第一人稱的眼睛高度
const SKY = '#7fb3e6';
const NIGHT = '#0d1117';
const DIRS = { n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0], nw: [-1, -1] };
const yawOf = dir => Math.atan2(-DIRS[dir][0], -DIRS[dir][1]);
const CLICK_PX = 5; // 按下到放開移動不超過這麼多像素才算點一下，再多就是拖曳旋轉或平移
// ansi.css 的 XTerm 色碼
const ANSI = { N0: '#666666', N1: '#cd0000', N2: '#00cd00', N3: '#cdcd00', N4: '#0000ee', N5: '#cd00cd', N6: '#00cdcd', N7: '#e5e5e5', H0: '#7f7f7f', H1: '#ff0000', H2: '#00ff00', H3: '#ffff00', H4: '#5c5cff', H5: '#ff00ff', H6: '#00ffff', H7: '#ffffff' };
const FONT = '600 64px "Microsoft JhengHei", "PingFang TC", sans-serif';

// 只有功能開著、第一次要畫時才載入（不從 CDN 載入，打包在擴充功能裡）
const loadThree = () => import(chrome.runtime.getURL(THREE_FILE));

function create(container, THREE, options = {}) {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(win.devicePixelRatio || 1, 2));
  const canvas = renderer.domElement;
  canvas.style.cssText = 'display:block;width:100%;height:100%';
  container.append(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(NIGHT);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 400);
  scene.add(new THREE.HemisphereLight('#cfe6ff', '#3a3226', 0.9));
  const sun = new THREE.DirectionalLight('#fff4d6', 1.4);
  sun.position.set(20, 40, 15);
  scene.add(sun);

  const materials = new Map(); // 每個顏色一份的共用材質
  let pickables = []; // 滑鼠可以指到的房間地板與房子（userData.room＝房間鍵）
  let own = []; // 只屬於這一次建出來的世界的材質與貼圖（環、文字看板），重建時一起釋放
  const material = color => {
    if (!materials.has(color)) materials.set(color, new THREE.MeshLambertMaterial({ color }));
    return materials.get(color);
  };

  // 場景裡隨區域重建的東西都放在 world；自己的小人常駐在 me
  let world = null;
  // 自己：比別的小人高大一圈的黃色方塊人，腳下一圈黃環（俯視時在一群紅色怪物裡也找得到）
  const me = new THREE.Group();
  const meBody = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.14), material('#f2cc60'));
  meBody.position.y = 0.31;
  const meHead = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.17, 0.17), material('#ffe08a'));
  meHead.position.y = 0.55;
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.4, 32), new THREE.MeshBasicMaterial({ color: '#f2cc60', side: THREE.DoubleSide }));
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.17;
  me.add(meBody, meHead, halo);
  me.visible = false;
  scene.add(me);

  // 文字貼圖（看板）
  function label(text, color, size, sink = own) {
    const textCanvas = doc.createElement('canvas');
    const ctx = textCanvas.getContext('2d');
    ctx.font = FONT;
    const width = Math.ceil(ctx.measureText(text).width) + 24;
    textCanvas.width = width;
    textCanvas.height = 84;
    ctx.font = FONT;
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.strokeStyle = 'rgba(0,0,0,.8)';
    ctx.lineWidth = 8;
    ctx.strokeText(text, width / 2, 44);
    ctx.fillText(text, width / 2, 44);
    const map = new THREE.CanvasTexture(textCanvas);
    const spriteMaterial = new THREE.SpriteMaterial({ map, depthWrite: false });
    sink.push(map, spriteMaterial);
    const sprite = new THREE.Sprite(spriteMaterial);
    sprite.scale.set(size * width / 84, size, 1);
    return sprite;
  }

  function disposeWorld() {
    if (!world) return;
    scene.remove(world);
    world.traverse(node => { if (!node.isSprite) node.geometry?.dispose(); }); // Sprite 的幾何是 three.js 共用的，不能放
    own.forEach(item => item.dispose());
    own = [];
    world = null;
  }

  // 依場景描述重建整個世界（區域或地圖畫面變了才呼叫）
  function build(data) {
    disposeWorld();
    pickables = [];
    world = new THREE.Group();
    const geometries = new Map();
    const geometry = (w, h, d) => {
      const key = `${w}|${h}|${d}`;
      if (!geometries.has(key)) geometries.set(key, new THREE.BoxGeometry(w, h, d));
      return geometries.get(key);
    };
    const box = (w, h, d, color, x, y, z) => {
      const mesh = new THREE.Mesh(geometry(w, h, d), material(color));
      mesh.position.set(x, y, z);
      world.add(mesh);
      return mesh;
    };
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(data.cols + 40, data.rows + 40), material('#3d5a2a'));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    world.add(ground);

    const used = new Set(); // 房間、路、出口標記佔掉的格子，不擺裝飾
    const byKey = Object.fromEntries(data.rooms.map(room => [room.key, room]));
    data.rooms.forEach(room => {
      used.add(`${room.row},${room.col}`);
      const floor = box(0.86, 0.16, 0.86, room.mark ? '#8a7f6a' : '#9c9488', room.x, 0.08, room.z);
      floor.userData.room = room.key;
      pickables.push(floor);
      if (room.mark) {
        const house = box(0.56, 0.5, 0.56, '#b5651d', room.x + 0.18, 0.41, room.z - 0.18);
        const roof = box(0.66, 0.12, 0.66, '#7a2e1f', room.x + 0.18, 0.72, room.z - 0.18);
        house.userData.room = roof.userData.room = room.key;
        pickables.push(house, roof);
        const sign = label(room.mark, ANSI[room.color] ?? '#ffffff', 0.42);
        sign.position.set(room.x + 0.18, 1.02, room.z - 0.18);
        world.add(sign);
      }
    });
    // 上下樓（出口行記下來的 up、down、帶方向的 northup 等）：往上是房間上的石階（單純的 up 是木梯），往下是地板的洞加往下的階梯；
    // 帶方向的畫在房間那一側、朝那個方向，單純的上下畫在房間左上角
    data.rooms.forEach(room => (room.updown ?? []).forEach(item => {
      const [dx, dz] = item.dir ? DIRS[item.dir] : [0, -1];
      const length = Math.hypot(dx, dz);
      const ux = dx / length, uz = dz / length;
      const cx = item.dir ? room.x + ux * 0.27 : room.x - 0.24, cz = item.dir ? room.z + uz * 0.27 : room.z - 0.2;
      const yaw = Math.atan2(ux, uz);
      const part = (width, height, depth, color, along, y) => {
        const mesh = box(width, height, depth, color, cx + ux * along, y, cz + uz * along);
        mesh.rotation.y = yaw;
        mesh.userData.room = room.key;
        pickables.push(mesh);
      };
      if (item.up) {
        const color = item.dir ? '#b3a88f' : '#8b5a2b';
        for (let i = 0; i < 4; i += 1) part(0.3, 0.06 * (i + 1), 0.1, color, (i - 1.5) * 0.1, 0.16 + 0.03 * (i + 1));
      } else {
        part(0.34, 0.012, 0.34, '#120f0b', 0, 0.166);
        [['#4a4338', 0.3], ['#322d25', 0.22], ['#1d1a15', 0.14]].forEach(([color, width], i) => part(width, 0.012, 0.09, color, (i - 1) * 0.1, 0.173 + 0.0 * i));
      }
    }));
    data.roads.forEach(({ from, to, oneWay }) => {
      const a = byKey[from], b = byKey[to];
      if (!a || !b) return;
      const dx = b.x - a.x, dz = b.z - a.z;
      const dist = Math.hypot(dx, dz);
      const road = box(0.24, 0.06, Math.max(0.1, dist - 0.8), '#c9b98f', (a.x + b.x) / 2, 0.03, (a.z + b.z) / 2);
      road.rotation.y = Math.atan2(dx, dz);
      const steps = Math.max(1, Math.round(dist));
      for (let k = 0; k <= steps; k += 1) used.add(`${Math.round(a.row + (b.row - a.row) * k / steps)},${Math.round(a.col + (b.col - a.col) * k / steps)}`);
      if (oneWay) {
        const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.3, 12), material('#ff8a7a'));
        arrow.position.set((a.x + b.x) / 2, 0.2, (a.z + b.z) / 2);
        arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx / dist, 0, dz / dist));
        world.add(arrow);
      }
    });
    data.portals.forEach(portal => {
      used.add(`${portal.row},${portal.col}`);
      const ringMaterial = new THREE.MeshBasicMaterial({ color: '#00cdcd' });
      own.push(ringMaterial);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.07, 10, 24), ringMaterial);
      ring.position.set(portal.x, 0.4, portal.z);
      world.add(ring);
    });

    // 空的格子擺樹與石頭（固定亂數，每次長得一樣）：用 InstancedMesh，一大片也只有四個繪製呼叫
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const trunks = [], crowns = [[], []], rocks = [];
    for (let r = -6; r < data.rows + 6; r += 1) for (let c = -6; c < data.cols + 6; c += 1) {
      if (used.has(`${r},${c}`)) continue;
      const near = [-1, 0, 1].some(dr => [-1, 0, 1].some(dc => used.has(`${r + dr},${c + dc}`)));
      const roll = rand();
      const x = c - data.cols / 2, z = r - data.rows / 2;
      if (roll < (near ? 0.12 : 0.22)) {
        const h = 0.3 + rand() * 0.3;
        trunks.push([x, h / 2, z, 0.14, h, 0.14]);
        crowns[rand() < 0.5 ? 0 : 1].push([x, h + 0.18, z, 0.5, 0.42, 0.5]);
      } else if (roll < (near ? 0.16 : 0.27)) {
        rocks.push([x, 0.1, z, 0.3, 0.2, 0.3]);
      }
    }
    const matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion();
    [[trunks, '#6b4a2b'], [crowns[0], '#2f7d32'], [crowns[1], '#3f8f3a'], [rocks, '#8d8d8d']].forEach(([list, color]) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geometry(1, 1, 1), material(color), list.length);
      list.forEach(([x, y, z, w, h, d], i) => mesh.setMatrixAt(i, matrix.compose(new THREE.Vector3(x, y, z), quaternion, new THREE.Vector3(w, h, d))));
      world.add(mesh);
    });
    scene.add(world);
  }

  // 玩家、怪物、目標房間：資料變了就整批重建（數量不多）
  let crowd = null;
  let crowdOwn = [];
  const crowdGeometries = new Map();
  const crowdGeometry = (w, h, d) => {
    const key = `${w}|${h}|${d}`;
    if (!crowdGeometries.has(key)) crowdGeometries.set(key, new THREE.BoxGeometry(w, h, d));
    return crowdGeometries.get(key);
  };
  function disposeCrowd() {
    if (!crowd) return;
    scene.remove(crowd);
    crowdOwn.forEach(item => item.dispose());
    crowdOwn = [];
    crowd = null;
  }
  function figure(x, z, bodyColor, headColor) {
    const body = new THREE.Mesh(crowdGeometry(0.1, 0.16, 0.08), material(bodyColor));
    body.position.set(x, 0.24, z);
    const head = new THREE.Mesh(crowdGeometry(0.09, 0.09, 0.09), material(headColor));
    head.position.set(x, 0.37, z);
    crowd.add(body, head);
  }
  function buildCrowd(data) {
    disposeCrowd();
    crowd = new THREE.Group();
    const byKey = Object.fromEntries(data.rooms.map(room => [room.key, room]));
    Object.entries(data.mobs ?? {}).forEach(([key, names]) => {
      const room = byKey[key];
      if (room) names.slice(0, 4).forEach((_, i) => figure(room.x - 0.28 + (i % 2) * 0.22, room.z + 0.12 + Math.floor(i / 2) * 0.2, '#c0392b', '#f0c27b'));
    });
    Object.entries(data.players ?? {}).forEach(([key, ids]) => {
      const room = byKey[key];
      if (!room || !ids.length) return;
      figure(room.x + 0.26, room.z + 0.22, '#4aa3ff', '#f0d2b0');
      if (ids.length > 1) {
        const count = label(`×${ids.length}`, '#9ecbff', 0.22, crowdOwn);
        count.position.set(room.x + 0.26, 0.58, room.z + 0.22);
        crowd.add(count);
      }
    });
    const glow = new THREE.MeshBasicMaterial({ color: '#ffb347' }); // 目標房間不受光影響，一直是亮的
    crowdOwn.push(glow);
    (data.targets ?? []).forEach(key => {
      const room = byKey[key];
      if (!room) return;
      const slab = new THREE.Mesh(crowdGeometry(1.06, 0.05, 1.06), glow);
      slab.position.set(room.x, 0.03, room.z);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.34, 4), glow);
      crowdOwn.push(cone.geometry);
      cone.rotation.x = Math.PI;
      cone.position.set(room.x, 1.45, room.z);
      crowd.add(slab, cone);
    });
    const trail = new THREE.MeshBasicMaterial({ color: '#4ad1ff' });
    crowdOwn.push(trail);
    (data.route ?? []).forEach(key => {
      const room = byKey[key];
      if (!room) return;
      const slab = new THREE.Mesh(crowdGeometry(0.98, 0.04, 0.98), trail);
      slab.position.set(room.x, 0.025, room.z);
      crowd.add(slab);
    });
    scene.add(crowd);
  }

  // ---------- 狀態與視角 ----------
  let layoutKey = '';
  let crowdKey = '';
  let rooms = {};
  let visible = false;
  let dirty = true;
  let raf = 0;
  let last = 0;
  let sizeRetried = false;
  let size = { width: 0, height: 0 };
  let mode = 'over';
  let yaw = yawOf('s'); // 第一人稱現在朝的方向
  let turning = null; // { from, to, t }：轉向的短動畫
  let lastData = null;
  let tween = null; // { from, to, t }：小人走到新房間的短動畫
  const pan = new THREE.Vector3();
  const orbit = { theta: Math.atan2(8, 12), phi: Math.acos(14 / Math.hypot(8, 14, 12)), radius: Math.hypot(8, 14, 12) };
  const target = new THREE.Vector3();

  function placeCamera() {
    if (mode === 'first') {
      const bob = tween ? Math.sin(tween.t * Math.PI * 2) * 0.015 : 0;
      camera.position.set(me.position.x, EYE + bob, me.position.z);
      camera.rotation.set(-0.06, yaw, 0, 'YXZ');
      return;
    }
    target.copy(me.position).add(pan);
    const s = Math.sin(orbit.phi);
    camera.position.set(target.x + orbit.radius * s * Math.sin(orbit.theta), target.y + orbit.radius * Math.cos(orbit.phi), target.z + orbit.radius * s * Math.cos(orbit.theta));
    camera.lookAt(target);
  }

  function resize() {
    const width = container.clientWidth, height = container.clientHeight;
    if (!width || !height) return false;
    if (width !== size.width || height !== size.height) {
      size = { width, height };
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
    return true;
  }

  const invalidate = () => {
    dirty = true;
    if (visible && !raf) raf = win.requestAnimationFrame(frame);
  };

  function frame(now) {
    raf = 0;
    if (!visible) return;
    if (now - last < FRAME_MS - 1) { raf = win.requestAnimationFrame(frame); return; }
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    // 容器還是 0×0（剛從 display:none 出來）：等 100 毫秒再試一次，還是 0×0 就放棄，下一次 update 或顯示時再畫
    if (!resize()) {
      if (!sizeRetried) { sizeRetried = true; win.setTimeout(invalidate, 100); }
      return;
    }
    sizeRetried = false;
    if (tween) {
      tween.t = Math.min(1, tween.t + dt / (mode === 'first' ? 0.45 : MOVE_SEC));
      const k = tween.t < 0.5 ? 2 * tween.t * tween.t : 1 - (-2 * tween.t + 2) ** 2 / 2;
      me.position.lerpVectors(tween.from, tween.to, k);
      if (tween.t === 1) tween = null;
      dirty = true;
    }
    if (turning) {
      turning.t = Math.min(1, turning.t + dt / TURN_SEC);
      yaw = turning.from + (turning.to - turning.from) * turning.t;
      if (turning.t === 1) turning = null;
      dirty = true;
    }
    if (dirty) {
      dirty = false;
      placeCamera();
      renderer.render(scene, camera);
    }
    if (tween || turning) raf = win.requestAnimationFrame(frame);
  }

  // 第一人稱：自己所在房間的怪物名字（只在這間房畫，標籤的貼圖不便宜）
  let tags = null;
  let tagsOwn = [];
  function buildTags() {
    if (tags) { scene.remove(tags); tagsOwn.forEach(item => item.dispose()); tagsOwn = []; tags = null; }
    const room = lastData?.self ? rooms[lastData.self] : null;
    if (mode !== 'first' || !room) return;
    tags = new THREE.Group();
    (lastData.mobs?.[room.key] ?? []).slice(0, 4).forEach((name, i) => {
      const tag = label(name.replace(/\(.*\)$/, ''), '#ffb347', 0.04, tagsOwn);
      tag.position.set(room.x - 0.28 + (i % 2) * 0.22, 0.52, room.z + 0.12 + Math.floor(i / 2) * 0.2);
      tags.add(tag);
    });
    scene.add(tags);
  }

  function setMode(next) {
    if (next === mode) return;
    mode = next;
    scene.background = new THREE.Color(mode === 'first' ? SKY : NIGHT);
    scene.fog = mode === 'first' ? new THREE.Fog(SKY, 2, 9) : null;
    camera.fov = mode === 'first' ? 70 : 50;
    camera.updateProjectionMatrix();
    me.visible = mode === 'over' && Boolean(lastData?.self);
    drag = null;
    buildTags();
    invalidate();
  }

  // 面向 dir（n、ne、e…）：animate 為 false 時直接轉過去，否則在 TURN_SEC 內轉過去（走最短的方向）
  function setFacing(dir, animate = true) {
    if (!DIRS[dir]) return;
    const to = yawOf(dir);
    const delta = ((to - yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    if (animate) turning = { from: yaw, to: yaw + delta, t: 0 };
    else { yaw = to; turning = null; }
    invalidate();
  }

  // 容器大小變了（視窗被拖曳放大）：下一張重新量大小
  function refit() {
    sizeRetried = false;
    invalidate();
  }

  function update(data) {
    const key = JSON.stringify([data.area, data.rows, data.cols, data.rooms, data.roads, data.portals]);
    const rebuilt = key !== layoutKey;
    if (rebuilt) {
      layoutKey = key;
      rooms = Object.fromEntries(data.rooms.map(room => [room.key, room]));
      build(data);
    }
    const nextCrowd = JSON.stringify([data.players, data.mobs, data.targets, data.route]);
    if (rebuilt || nextCrowd !== crowdKey) {
      crowdKey = nextCrowd;
      buildCrowd(data);
    }
    const spot = data.self ? rooms[data.self] : null;
    lastData = data;
    me.visible = Boolean(spot) && mode === 'over';
    buildTags();
    if (spot) {
      const next = new THREE.Vector3(spot.x, 0, spot.z);
      if (rebuilt || me.position.distanceTo(next) < 1e-6) { me.position.copy(next); tween = null; }
      else tween = { from: me.position.clone(), to: next, t: 0 };
    }
    if (rebuilt) pan.set(0, 0, 0);
    sizeRetried = false;
    invalidate();
  }

  function setVisible(next) {
    visible = Boolean(next);
    canvas.style.display = visible ? 'block' : 'none';
    if (visible) { sizeRetried = false; invalidate(); }
    else if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
  }

  // ---------- 俯視的滑鼠操作：左鍵拖曳旋轉、右鍵拖曳平移、滾輪縮放 ----------
  let drag = null;
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('pointerdown', event => {
    if (mode === 'first') return;
    drag = { x: event.clientX, y: event.clientY, x0: event.clientX, y0: event.clientY, button: event.button };
    canvas.setPointerCapture?.(event.pointerId);
  });
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  // 滑鼠底下的房間鍵（地板或房子），沒有或畫布還沒有大小回 null
  const pick = event => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.intersectObjects(pickables)[0]?.object.userData.room ?? null;
  };
  let hoverKey = null;
  let hoverAt = 0;
  const hoverTo = key => {
    if (key === hoverKey) return;
    hoverKey = key;
    options.onHover?.(key);
  };
  canvas.addEventListener('pointerleave', () => hoverTo(null));
  canvas.addEventListener('pointermove', event => {
    if (mode === 'first') return;
    if (!drag) {
      if (event.timeStamp - hoverAt < 50) return;
      hoverAt = event.timeStamp;
      hoverTo(pick(event));
      return;
    }
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.button === 2) {
      const k = orbit.radius * 0.0016;
      pan.x += (-Math.cos(orbit.theta) * dx - Math.sin(orbit.theta) * dy) * k;
      pan.z += (Math.sin(orbit.theta) * dx - Math.cos(orbit.theta) * dy) * k;
    } else {
      orbit.theta -= dx * 0.008;
      orbit.phi = Math.min(Math.PI * 0.45, Math.max(0.15, orbit.phi - dy * 0.006));
    }
    invalidate();
  });
  const endDrag = () => { drag = null; };
  canvas.addEventListener('pointerup', event => {
    const click = drag && drag.button === 0 && Math.hypot(event.clientX - drag.x0, event.clientY - drag.y0) <= CLICK_PX;
    drag = null;
    const key = click ? pick(event) : null;
    if (key) options.onSelect?.(key);
  });
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', event => {
    if (mode === 'first') return;
    event.preventDefault();
    orbit.radius = Math.min(60, Math.max(4, orbit.radius * (event.deltaY > 0 ? 1.1 : 1 / 1.1)));
    invalidate();
  }, { passive: false });

  function dispose() {
    visible = false;
    if (raf) win.cancelAnimationFrame(raf);
    raf = 0;
    disposeWorld();
    disposeCrowd();
    lastData = null;
    buildTags();
    crowdGeometries.forEach(item => item.dispose());
    me.traverse(node => node.geometry?.dispose());
    halo.material.dispose();
    materials.forEach(item => item.dispose());
    renderer.dispose();
    renderer.forceContextLoss?.();
    canvas.remove();
  }

  return { update, setVisible, setMode, setFacing, refit, dispose };
}

globalThis.CatworldMap3dRender = { loadThree, create };
})();
