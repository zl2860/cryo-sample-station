import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Pause, Play, ZoomIn, ZoomOut } from "lucide-react";
import { capacity, containerSlots, positionKey } from "../shared/warehouse.mjs";

const PRECISIONS = new Set(["slot", "row", "col", "shelf", "container"]);
const LINE_MODES = new Set(["row", "col"]);
const shelfText = (shelf, index, used) =>
  `第${index + 1}层 · ${used}/${shelf.rows * shelf.cols * shelf.stacks} 盒`;
const layerText = (shelf, index) =>
  `第${index + 1}层${shelf.name && shelf.name !== `第 ${index + 1} 层` ? ` · ${shelf.name}` : ""}`;

export default function Container3D({
  container,
  boxes = [],
  preview = [],
  selected,
  onSelect,
  layer = "all",
  onLayerChange,
  precision = "slot",
  selectedShelf = "",
  onSelectShelf,
  selectedRow = null,
  selectedCol = null,
  onSelectRow,
  onSelectCol,
  hud = null,
  compact = false,
}) {
  const host = useRef(),
    commands = useRef(),
    cameraMemory = useRef(),
    callback = useRef(onSelect),
    shelfCallback = useRef(onSelectShelf),
    rowCallback = useRef(onSelectRow),
    colCallback = useRef(onSelectCol);
  callback.current = onSelect;
  shelfCallback.current = onSelectShelf;
  rowCallback.current = onSelectRow;
  colCallback.current = onSelectCol;
  const mode = PRECISIONS.has(precision) ? precision : "slot";
  const [error, setError] = useState(""),
    [opacity, setOpacity] = useState(28),
    [auto, setAuto] = useState(false);
  const fallback = !!error;
  const sceneKey = JSON.stringify({
    id: container.id,
    shelves: container.shelves,
    boxes: boxes.map((b) => ({ id: b.id, name: b.name, p: b.placement })),
    preview,
    selected,
    selectedShelf,
    selectedRow,
    selectedCol,
    layer,
    opacity,
    precision: mode,
  });
  useEffect(() => {
    const el = host.current;
    let renderer;
    try {
      const probe = document.createElement("canvas");
      if (!probe.getContext("webgl2") && !probe.getContext("webgl"))
        throw new Error("webgl unavailable");
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setError(
        mode === "slot"
          ? "此设备无法开启 3D，请使用下方逐层格位图。"
          : mode === "row"
            ? "此设备无法开启 3D，请在顺序安放第 2 步的层/行列表中选择起点。"
            : mode === "col"
              ? "此设备无法开启 3D，请在顺序安放第 2 步的层/列列表中选择起点。"
              : mode === "shelf"
                ? "此设备无法开启 3D，请使用下方层容量列表选择起始层。"
                : "此设备无法开启 3D，可在下方顺序安放面板确认安放。",
      );
      return;
    }
    setError("");
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x0f1722, 1);
    renderer.domElement.setAttribute(
      "aria-label",
      mode === "slot"
        ? "容器三维视图：拖动旋转，滚轮缩放，点击格位选择起点"
        : mode === "row"
          ? "容器三维视图：拖动旋转，双指缩放，点击行选择起始行"
          : mode === "col"
            ? "容器三维视图：拖动旋转，双指缩放，点击列选择起始列"
            : mode === "shelf"
              ? "容器三维视图：拖动旋转，双指缩放，点击层选择起始层"
              : "容器三维视图：拖动旋转，双指缩放",
    );
    renderer.domElement.setAttribute("role", "img");
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const widths = container.shelves.map((s) => s.cols),
      depths = container.shelves.map((s) => s.rows);
    const width = Math.max(...widths) + 0.65,
      depth = Math.max(...depths) + 0.65;
    let total = 0.35;
    const bases = new Map();
    container.shelves.forEach((s) => {
      bases.set(s.id, total);
      total += s.stacks * 0.7 + 0.55;
    });
    const height = total + 0.1;
    const center = new THREE.Vector3(0, height / 2, 0);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
    const distance = Math.max(width, depth, height) * 1.4;
    // 窄竖视口（手机全屏）时水平 FOV 不足：按容器+方向标签的包围尺寸与
    // 垂直/水平 FOV 计算所需相机距离，保证整箱（含门、左右箭头、最底层标签）可见。
    const halfWide = Math.max(width, depth) / 2 + 2.1;
    const halfTall = height / 2 + 0.6;
    const fitDistanceFor = (aspect) => {
      const vFov = (camera.fov * Math.PI) / 180;
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
      const distanceV = halfTall / Math.tan(vFov / 2);
      const distanceH = halfWide / Math.tan(hFov / 2);
      return Math.max(distance, distanceV, distanceH) * 1.02;
    };
    let fitDistance = distance;
    camera.position.set(
      distance * 0.9,
      center.y + distance * 0.55,
      distance * 1.1,
    );
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(center);
    controls.enableDamping = true;
    controls.dampingFactor = 0.09;
    controls.minDistance = 2;
    controls.maxDistance = distance * 5;
    controls.autoRotateSpeed = 0.7;
    controls.maxPolarAngle = Math.PI - 0.04;
    controls.minPolarAngle = 0.04;
    const frameKey = `${container.id}:${width}:${depth}:${height}`;
    if (cameraMemory.current?.frameKey === frameKey) {
      camera.position.fromArray(cameraMemory.current.position);
      controls.target.fromArray(cameraMemory.current.target);
    }
    controls.update();
    scene.add(new THREE.HemisphereLight(0xdfe9f7, 0x1a2430, 2.4));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(5, 10, 8);
    scene.add(key);
    const geometries = new Set(),
      materials = new Set(),
      textures = new Set();
    const geo = (g) => (geometries.add(g), g),
      mat = (m) => (materials.add(m), m);
    const shell = new THREE.Mesh(
      geo(new THREE.BoxGeometry(width, height, depth)),
      mat(
        new THREE.MeshBasicMaterial({
          color: 0x8ba6c1,
          transparent: true,
          opacity: opacity / 420,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      ),
    );
    shell.position.y = height / 2;
    scene.add(shell);
    const outline = new THREE.LineSegments(
      geo(new THREE.EdgesGeometry(shell.geometry)),
      mat(
        new THREE.LineBasicMaterial({
          color: 0x93aec6,
          transparent: true,
          opacity: 0.5,
        }),
      ),
    );
    outline.position.copy(shell.position);
    scene.add(outline);
    function label(text, x, y, z, options = {}) {
      // 用户反馈 3D 文字太小：默认字号放大约 46%，并提供 minWidth 避免短文字过大
      const scaleY = options.scale || 0.82;
      const minWidth = options.minWidth || 200;
      const canvas = document.createElement("canvas");
      const measure = canvas.getContext("2d");
      const font =
        '500 30px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
      measure.font = font;
      const labelWidth = Math.max(
        minWidth,
        Math.ceil(measure.measureText(text).width) + 48,
      );
      canvas.width = labelWidth;
      canvas.height = 80;
      const ctx = canvas.getContext("2d");
      ctx.font = font;
      ctx.fillStyle = "#c9d6e4";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, labelWidth / 2, 42);
      const texture = new THREE.CanvasTexture(canvas);
      textures.add(texture);
      const sprite = new THREE.Sprite(
        mat(
          new THREE.SpriteMaterial({
            map: texture,
            depthTest: false,
            transparent: true,
          }),
        ),
      );
      sprite.position.set(x, y, z);
      sprite.scale.set((labelWidth / canvas.height) * scaleY, scaleY, 1);
      scene.add(sprite);
    }
    // 正面门：门框 + 半透明门板 + 竖条把手，略在正面外侧，旋转后仍能辨认正反
    const doorZ = depth / 2 + 0.05;
    const doorWidth = width * 0.94;
    const doorHeight = height * 0.9;
    const doorPanel = new THREE.Mesh(
      geo(new THREE.BoxGeometry(doorWidth, doorHeight, 0.03)),
      mat(
        new THREE.MeshBasicMaterial({
          color: 0xa9bccd,
          transparent: true,
          opacity: 0.16,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      ),
    );
    doorPanel.position.set(0, height / 2, doorZ);
    scene.add(doorPanel);
    const frameMat = mat(
      new THREE.MeshBasicMaterial({
        color: 0xd7e2ee,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
      }),
    );
    const frameBar = 0.09;
    [
      [doorWidth, frameBar, 0, height / 2 + doorHeight / 2, doorZ + 0.02],
      [doorWidth, frameBar, 0, height / 2 - doorHeight / 2, doorZ + 0.02],
      [frameBar, doorHeight, -doorWidth / 2, height / 2, doorZ + 0.02],
      [frameBar, doorHeight, doorWidth / 2, height / 2, doorZ + 0.02],
    ].forEach(([w, h, x, y, z]) => {
      const bar = new THREE.Mesh(
        geo(new THREE.BoxGeometry(w, h, 0.06)),
        frameMat,
      );
      bar.position.set(x, y, z);
      scene.add(bar);
    });
    // 门把手：细长竖条，位于门右侧
    const handle = new THREE.Mesh(
      geo(new THREE.BoxGeometry(0.06, doorHeight * 0.3, 0.06)),
      mat(
        new THREE.MeshBasicMaterial({
          color: 0xe6eef7,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
        }),
      ),
    );
    handle.position.set(doorWidth / 2 - 0.18, height / 2, doorZ + 0.06);
    scene.add(handle);
    // 画布内方向箭头：前（门）/后/左/右 + 竖直向上，箭头与文字都在场景中，
    // 随容器一起旋转，不会随相机反向。
    // 自绘箭头（圆柱箭头杆 + 圆锥箭头），比 ArrowHelper 的细线更清晰
    const arrowOf = (dir, origin, length, color = 0x9db6cf) => {
      const headLength = Math.min(0.28, length * 0.3);
      const shaftLength = Math.max(0.08, length - headLength);
      const group = new THREE.Group();
      const shaft = new THREE.Mesh(
        geo(new THREE.CylinderGeometry(0.04, 0.04, shaftLength, 10)),
        mat(
          new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: 0.9,
            depthWrite: false,
          }),
        ),
      );
      shaft.position.y = shaftLength / 2;
      const head = new THREE.Mesh(
        geo(new THREE.ConeGeometry(0.12, headLength, 12)),
        mat(
          new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: 0.95,
            depthWrite: false,
          }),
        ),
      );
      head.position.y = shaftLength + headLength / 2;
      group.add(shaft, head);
      group.position.copy(origin);
      group.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        dir.clone().normalize(),
      );
      scene.add(group);
      return group;
    };
    arrowOf(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0.06, depth / 2 + 0.45),
      1.05,
      0x8fb8ff,
    );
    arrowOf(
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(0, 0.04, -depth / 2 - 0.45),
      0.95,
    );
    arrowOf(
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(-width / 2 - 0.45, 0.04, 0),
      0.95,
    );
    arrowOf(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(width / 2 + 0.45, 0.04, 0),
      0.95,
    );
    arrowOf(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(width / 2 + 0.55, 0.05, depth / 2 + 0.55),
      1.05,
    );
    const directionLabel = { scale: 0.92, minWidth: 200 };
    label(
      mode === "slot" ? "前（门）· 第 1 行" : "前（门）",
      0,
      0.3,
      depth / 2 + 1.7,
      directionLabel,
    );
    label("后", 0, 0.3, -depth / 2 - 1.7, directionLabel);
    label("左", -width / 2 - 1.9, -0.24, 0, directionLabel);
    label("右", width / 2 + 1.9, -0.24, 0, directionLabel);
    label(
      "上",
      width / 2 + 0.55,
      1.55,
      depth / 2 + 0.55,
      { scale: 0.8, minWidth: 160 },
    );
    container.shelves.forEach((s, i) => {
      if (mode !== "slot") return;
      if (layer !== "all" && layer !== s.id) return;
      const base = bases.get(s.id);
      const shelf = new THREE.Mesh(
        geo(new THREE.BoxGeometry(width, 0.055, depth)),
        mat(
          new THREE.MeshBasicMaterial({
            color: 0x7b95ae,
            transparent: true,
            opacity: 0.12,
            depthWrite: false,
          }),
        ),
      );
      shelf.position.y = base - 0.08;
      scene.add(shelf);
      label(`${i + 1}F · ${s.name}`, -width / 2 - 1.3, base + 0.1, 0);
    });
    const grid = new THREE.GridHelper(
      Math.max(width, depth) + 5,
      Math.max(width, depth) + 5,
      0x2c3b4c,
      0x1a2632,
    );
    grid.position.y = -0.18;
    scene.add(grid);
    geometries.add(grid.geometry);
    (Array.isArray(grid.material) ? grid.material : [grid.material]).forEach(
      (m) => materials.add(m),
    );

    // 各层已用数量（shelf / container 精度用）
    const usedByShelf = new Map();
    if (mode !== "slot")
      for (const b of boxes) {
        if (b.placement?.containerId !== container.id) continue;
        if (b.placement.shelfId)
          usedByShelf.set(
            b.placement.shelfId,
            (usedByShelf.get(b.placement.shelfId) || 0) + 1,
          );
      }
    let slotHits = null;
    const shelfHits = [];
    const lineHits = [];
    if (LINE_MODES.has(mode)) {
      // 按行/按列：层内绘制可点选的条带，颜色表示已用比例，选中高亮。
      const isRow = mode === "row";
      const fillScale = 0.55 + opacity / 100;
      container.shelves.forEach((s, i) => {
        if (layer !== "all" && layer !== s.id) return;
        const base = bases.get(s.id);
        const count = isRow ? s.rows : s.cols;
        const lineCapacity = isRow ? s.cols * s.stacks : s.rows * s.stacks;
        const used = new Map(),
          planned = new Map();
        for (const b of boxes) {
          if (b.placement?.containerId !== container.id) continue;
          if (b.placement.shelfId !== s.id) continue;
          const index = isRow ? b.placement.row : b.placement.col;
          if (Number.isInteger(index))
            used.set(index, (used.get(index) || 0) + 1);
        }
        for (const p of preview) {
          if (p.shelfId !== s.id) continue;
          const index = isRow ? p.row : p.col;
          if (Number.isInteger(index))
            planned.set(index, (planned.get(index) || 0) + 1);
        }
        const bandHeight = s.stacks * 0.7 + 0.06;
        const y = base + (s.stacks * 0.7) / 2 + 0.02;
        for (let index = 0; index < count; index++) {
          const usedCount = used.get(index) || 0;
          const plannedCount = planned.get(index) || 0;
          const chosen = isRow
            ? selectedShelf === s.id && selectedRow === index
            : selectedShelf === s.id && selectedCol === index;
          const ratio = lineCapacity
            ? Math.min(1, usedCount / lineCapacity)
            : 0;
          const color = new THREE.Color(0x3b6e9e).lerp(
            new THREE.Color(0x22a06b),
            ratio,
          );
          if (plannedCount) color.lerp(new THREE.Color(0xd1922e), 0.55);
          if (chosen) color.set(0x4f8ff7);
          const geometry = isRow
            ? new THREE.BoxGeometry(width, bandHeight, 0.94)
            : new THREE.BoxGeometry(0.94, bandHeight, depth);
          const fill = new THREE.Mesh(
            geo(geometry),
            mat(
              new THREE.MeshBasicMaterial({
                color,
                transparent: true,
                opacity:
                  Math.max(0.07, 0.12 + 0.3 * ratio) *
                  Math.min(1.15, fillScale),
                depthWrite: false,
                side: THREE.DoubleSide,
              }),
            ),
          );
          fill.position.y = y;
          if (isRow) fill.position.z = (s.rows - 1) / 2 - index;
          else fill.position.x = index - (s.cols - 1) / 2;
          scene.add(fill);
          if (chosen) {
            const highlight = new THREE.LineSegments(
              geo(new THREE.EdgesGeometry(fill.geometry)),
              mat(
                new THREE.LineBasicMaterial({
                  color: 0x8fb8ff,
                  transparent: true,
                  opacity: 0.9,
                }),
              ),
            );
            highlight.position.copy(fill.position);
            scene.add(highlight);
          }
          // 仅标注有占用 / 预览 / 选中的条带，避免空容器上文字堆叠
          if (usedCount || plannedCount || chosen) {
            if (isRow) {
              label(
                `行${index + 1} · ${usedCount}/${lineCapacity}`,
                -width / 2 - 1.35,
                base + 0.18,
                fill.position.z,
                { scale: 0.46, minWidth: 120 },
              );
            } else {
              label(
                `列${index + 1} · ${usedCount}/${lineCapacity}`,
                fill.position.x,
                base + 0.14,
                depth / 2 + 1.05,
                { scale: 0.46, minWidth: 120 },
              );
            }
          }
          const hit = new THREE.Mesh(
            geo(
              isRow
                ? new THREE.BoxGeometry(width * 1.02, bandHeight + 0.02, 0.98)
                : new THREE.BoxGeometry(0.98, bandHeight + 0.02, depth * 1.02),
            ),
            mat(
              new THREE.MeshBasicMaterial({
                transparent: true,
                opacity: 0,
                depthWrite: false,
              }),
            ),
          );
          hit.position.copy(fill.position);
          hit.userData.shelfId = s.id;
          hit.userData.index = index;
          scene.add(hit);
          lineHits.push(hit);
        }
      });
    } else if (mode === "shelf") {
      // 按层半透明填充，已用比例越高颜色越深；不渲染格位方块
      const fillScale = 0.55 + opacity / 100;
      container.shelves.forEach((s, i) => {
        if (layer !== "all" && layer !== s.id) return;
        const base = bases.get(s.id);
        const shelfCapacity = s.rows * s.cols * s.stacks;
        const used = usedByShelf.get(s.id) || 0;
        const planned = preview.filter((p) => p.shelfId === s.id).length;
        const ratio = shelfCapacity ? Math.min(1, used / shelfCapacity) : 0;
        const chosen = !!selectedShelf && selectedShelf === s.id;
        const volumeHeight = s.stacks * 0.7 + 0.06;
        const color = new THREE.Color(0x3b6e9e).lerp(
          new THREE.Color(0x22a06b),
          ratio,
        );
        if (planned) color.lerp(new THREE.Color(0xd1922e), 0.55);
        if (chosen) color.set(0x4f8ff7);
        const fill = new THREE.Mesh(
          geo(new THREE.BoxGeometry(width, volumeHeight, depth)),
          mat(
            new THREE.MeshBasicMaterial({
              color,
              transparent: true,
              opacity:
                Math.max(0.07, 0.12 + 0.3 * ratio) *
                Math.min(1.15, fillScale),
              depthWrite: false,
              side: THREE.DoubleSide,
            }),
          ),
        );
        fill.position.y = base + (s.stacks * 0.7) / 2 + 0.02;
        scene.add(fill);
        if (chosen) {
          const highlight = new THREE.LineSegments(
            geo(new THREE.EdgesGeometry(fill.geometry)),
            mat(
              new THREE.LineBasicMaterial({
                color: 0x8fb8ff,
                transparent: true,
                opacity: 0.9,
              }),
            ),
          );
          highlight.position.copy(fill.position);
          scene.add(highlight);
        }
        label(shelfText(s, i, used), -width / 2 - 1.5, base + 0.2, 0);
        const hit = new THREE.Mesh(
          geo(new THREE.BoxGeometry(width * 1.04, volumeHeight + 0.02, depth * 1.04)),
          mat(
            new THREE.MeshBasicMaterial({
              transparent: true,
              opacity: 0,
              depthWrite: false,
            }),
          ),
        );
        hit.position.copy(fill.position);
        hit.userData.shelfId = s.id;
        scene.add(hit);
        shelfHits.push(hit);
      });
    } else if (mode === "container") {
      // 只显示容器与总量标签，不提供格位/层点选
      const used = boxes.filter(
        (b) => b.placement?.containerId === container.id,
      ).length;
      label(`已放 ${used} / ${capacity(container)} 盒`, 0, height + 0.55, 0);
    } else {
      const slots = containerSlots(container).filter(
        (p) => layer === "all" || p.shelfId === layer,
      );
      const boxMap = new Map(
        boxes
          .filter((b) => b.placement?.containerId === container.id)
          .map((b) => [positionKey(b.placement), b]),
      );
      const previewMap = new Map(
        preview.map((p, i) => [positionKey(p), { ...p, order: i + 1 }]),
      );
      const cube = geo(new THREE.BoxGeometry(0.86, 0.57, 0.86));
      const freeMat = mat(
        new THREE.MeshBasicMaterial({
          color: 0x93a9bd,
          transparent: true,
          opacity: 0.018,
          depthWrite: false,
        }),
      );
      const hits = new THREE.InstancedMesh(cube, freeMat, slots.length);
      scene.add(hits);
      slotHits = { hits, slots };
      const occupiedSlots = slots.filter(
        (p) =>
          boxMap.has(positionKey(p)) ||
          previewMap.has(positionKey(p)) ||
          positionKey(p) === selected,
      );
      const filled = new THREE.InstancedMesh(
        cube,
        mat(
          new THREE.MeshStandardMaterial({
            roughness: 0.48,
            metalness: 0.12,
            transparent: true,
            opacity: 0.9,
          }),
        ),
        occupiedSlots.length,
      );
      scene.add(filled);
      const dummy = new THREE.Object3D(),
        linePositions = [];
      const edge = new THREE.EdgesGeometry(cube);
      const edgePoints = edge.attributes.position.array;
      function coords(p) {
        const s = container.shelves.find((s) => s.id === p.shelfId);
        return [
          p.col - (s.cols - 1) / 2,
          bases.get(p.shelfId) + p.stack * 0.7 + 0.32,
          (s.rows - 1) / 2 - p.row,
        ];
      }
      slots.forEach((p, i) => {
        const [x, y, z] = coords(p);
        dummy.position.set(x, y, z);
        dummy.updateMatrix();
        hits.setMatrixAt(i, dummy.matrix);
        for (let k = 0; k < edgePoints.length; k += 3)
          linePositions.push(
            edgePoints[k] + x,
            edgePoints[k + 1] + y,
            edgePoints[k + 2] + z,
          );
      });
      edge.dispose();
      occupiedSlots.forEach((p, i) => {
        dummy.position.set(...coords(p));
        dummy.updateMatrix();
        filled.setMatrixAt(i, dummy.matrix);
        filled.setColorAt(
          i,
          new THREE.Color(
            positionKey(p) === selected
              ? 0x4f8ff7
              : previewMap.has(positionKey(p))
                ? 0xd1922e
                : 0x22a06b,
          ),
        );
      });
      hits.instanceMatrix.needsUpdate = true;
      filled.instanceMatrix.needsUpdate = true;
      if (filled.instanceColor) filled.instanceColor.needsUpdate = true;
      const lines = new THREE.LineSegments(
        geo(
          new THREE.BufferGeometry().setAttribute(
            "position",
            new THREE.Float32BufferAttribute(linePositions, 3),
          ),
        ),
        mat(
          new THREE.LineBasicMaterial({
            color: 0x5f7891,
            transparent: true,
            opacity: opacity / 100,
            depthWrite: false,
          }),
        ),
      );
      scene.add(lines);
    }
    const ray = new THREE.Raycaster(),
      mouse = new THREE.Vector2();
    let down = null,
      startX = 0,
      startY = 0;
    const pointers = new Set();
    const onCancel = (e) => {
      pointers.delete(e.pointerId);
      if (down?.id === e.pointerId) down = null;
    };
    const onUp = (e) => {
      pointers.delete(e.pointerId);
      if (!down || down.id !== e.pointerId) return;
      down = null;
      // 双指缩放时任一手指抬起都不算选择
      if (pointers.size > 0) return;
      // 轻点判定：位移 < 6px 才视为点击，拖动旋转不误选
      if (Math.hypot(e.clientX - startX, e.clientY - startY) >= 6) return;
      if (mode === "container") return;
      const rect = renderer.domElement.getBoundingClientRect();
      mouse.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        (-(e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      ray.setFromCamera(mouse, camera);
      if (LINE_MODES.has(mode)) {
        const hit = ray.intersectObjects(lineHits, false)[0];
        const shelfId = hit?.object?.userData?.shelfId;
        const index = hit?.object?.userData?.index;
        if (shelfId !== undefined && index !== undefined) {
          if (mode === "row") rowCallback.current?.(shelfId, index);
          else colCallback.current?.(shelfId, index);
        }
        return;
      }
      if (mode === "shelf") {
        const hit = ray.intersectObjects(shelfHits, false)[0];
        const shelfId = hit?.object?.userData?.shelfId;
        if (shelfId) shelfCallback.current?.(shelfId);
        return;
      }
      const hit = slotHits ? ray.intersectObject(slotHits.hits)[0] : null;
      if (hit?.instanceId !== undefined)
        callback.current?.(slotHits.slots[hit.instanceId]);
    };
    // 记录按下坐标与指针；位移 < 6px 才算轻点
    const onPointerDown = (e) => {
      startX = e.clientX;
      startY = e.clientY;
      pointers.add(e.pointerId);
      down = { id: e.pointerId };
    };
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    renderer.domElement.addEventListener("pointercancel", onCancel);
    const observer = new ResizeObserver(() => {
      const w = el.clientWidth,
        h = el.clientHeight;
      renderer.setSize(w, h);
      const aspect = h > 0 ? w / h : 1;
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      // 竖屏/窄视口：沿当前观察方向拉远相机，避免左右与底部标签被裁切
      if (aspect < 1.2) {
        fitDistance = fitDistanceFor(aspect);
        const offset = camera.position.clone().sub(controls.target);
        if (offset.lengthSq() < 1e-6) offset.set(distance * 0.9, distance * 0.55, distance * 1.1);
        offset.normalize().multiplyScalar(fitDistance);
        camera.position.copy(controls.target).add(offset);
        controls.update();
        renderer.render(scene, camera);
      }
    });
    observer.observe(el);
    commands.current = {
      auto(value) {
        controls.autoRotate = value;
      },
      reset() {
        controls.target.copy(center);
        const fit = Math.max(fitDistance, distance);
        camera.position.set(
          fit * 0.9,
          center.y + fit * 0.55,
          fit * 1.1,
        );
        controls.update();
      },
      zoom(factor) {
        const delta = camera.position
          .clone()
          .sub(controls.target)
          .multiplyScalar(factor);
        camera.position.copy(controls.target).add(delta);
        controls.update();
      },
    };
    let frame;
    const animate = () => {
      frame = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();
    return () => {
      cameraMemory.current = {
        frameKey,
        position: camera.position.toArray(),
        target: controls.target.toArray(),
      };
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("pointercancel", onCancel);
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      commands.current = null;
    };
  }, [sceneKey]);
  useEffect(() => commands.current?.auto(auto), [auto, sceneKey]);
  const selectedShelfIndex = container.shelves.findIndex(
    (s) => s.id === selectedShelf,
  );
  const selectedShelfLayer =
    selectedShelfIndex >= 0 ? container.shelves[selectedShelfIndex] : null;
  // 层名允许重复，选中态带上层序号避免歧义
  const selectedShelfLabel = selectedShelfLayer
    ? layerText(selectedShelfLayer, selectedShelfIndex)
    : "";
  const lineLabel =
    mode === "row"
      ? selectedShelfLayer && Number.isInteger(selectedRow)
        ? `已选：${selectedShelfLabel} · 第 ${selectedRow + 1} 行`
        : "点击行条带选择起始行"
      : selectedShelfLayer && Number.isInteger(selectedCol)
        ? `已选：${selectedShelfLabel} · 第 ${selectedCol + 1} 列`
        : "点击列条带选择起始列";
  return (
    <section
      className={`w-3d${compact ? " is-compact" : ""}`}
      aria-label="容器三维视图"
    >
      {!compact && (
      <div className="w-3d-tools">
        <div className="w-3d-tools-left">
          {mode === "slot" && onLayerChange && (
            <label className="w-3d-layer">
              <span>显示层</span>
              <select
                aria-label="显示容器层"
                value={layer}
                onChange={(e) => onLayerChange(e.target.value)}
              >
                <option value="all">全部层</option>
                {container.shelves.map((s, i) => (
                  <option key={s.id} value={s.id}>
                    {i + 1}F · {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {mode === "shelf" && (
            <span className="w-3d-selection" aria-live="polite">
              {selectedShelf ? `已选：${selectedShelfLabel}` : "点击层选择起始层"}
            </span>
          )}
          {LINE_MODES.has(mode) && (
            <span className="w-3d-selection" aria-live="polite">
              {lineLabel}
            </span>
          )}
        </div>
        <div className="w-3d-buttons" role="group" aria-label="视图操作">
          <button
            type="button"
            disabled={fallback}
            onClick={() => commands.current?.zoom(0.8)}
            aria-label="放大"
            title="放大"
          >
            <ZoomIn size={15} />
            放大
          </button>
          <button
            type="button"
            disabled={fallback}
            onClick={() => commands.current?.zoom(1.25)}
            aria-label="缩小"
            title="缩小"
          >
            <ZoomOut size={15} />
            缩小
          </button>
          <button
            type="button"
            disabled={fallback}
            onClick={() => commands.current?.reset()}
          >
            复位
          </button>
          <button
            type="button"
            className={auto ? "on" : ""}
            aria-pressed={auto}
            disabled={fallback}
            onClick={() => setAuto(!auto)}
          >
            {auto ? <Pause size={15} /> : <Play size={15} />}
            {auto ? "停止旋转" : "自动旋转"}
          </button>
        </div>
      </div>
      )}
      <div className="w-canvas" ref={host}>
        {hud && (
          <div className="w-hud" role="status" aria-live="polite">
            <span className="w-hud-item">
              已用 <b>{hud.used}</b> / {hud.total} 盒位
            </span>
            <span className="w-hud-sep" aria-hidden="true" />
            <span className="w-hud-item">
              样本 <b>{hud.samples}</b> 管
            </span>
            <span className="w-hud-sep" aria-hidden="true" />
            <span className="w-hud-item">
              <b>{hud.layers}</b> 层
            </span>
          </div>
        )}
        {error && (
          <p className="w-3d-error" role="status">
            {error}
          </p>
        )}
      </div>
      {!compact && (
      <div className="w-3d-footer">
        <span className="w-3d-hint">
          {fallback
            ? mode === "slot"
              ? "3D 不可用，请在下方逐层格位图中选择格位"
              : mode === "row"
                ? "3D 不可用，请在「顺序安放」第 2 步的层/行列表选择起点"
                : mode === "col"
                  ? "3D 不可用，请在「顺序安放」第 2 步的层/列列表选择起点"
                  : mode === "shelf"
                    ? "3D 不可用，请在下方层容量列表选择起始层"
                    : "3D 不可用，可在下方顺序安放面板确认安放"
            : mode === "slot"
              ? "拖动旋转 · 滚轮缩放 · 点击格位选择起点"
              : mode === "row"
                ? "拖动旋转 · 双指缩放 · 点击行选择起始行"
                : mode === "col"
                  ? "拖动旋转 · 双指缩放 · 点击列选择起始列"
                  : mode === "shelf"
                    ? "拖动旋转 · 双指缩放 · 点击层选择起始层"
                    : "拖动旋转 · 双指缩放"}
        </span>
        {mode !== "container" && (
          <div className="w-legend">
            <span>
              <i className="done" />
              {mode === "slot" ? "已安放" : "已用"}
            </span>
            <span>
              <i className="planned" />
              待确认预览
            </span>
            <span>
              <i className="chosen" />
              {mode === "slot"
                ? "选中格位"
                : mode === "row" || mode === "col"
                  ? "选中行列"
                  : "选中层"}
            </span>
          </div>
        )}
        <label className="w-3d-opacity">
          {mode === "slot" || mode === "container"
            ? "线框透明度"
            : "填充透明度"}
          <input
            aria-label={
              mode === "slot" || mode === "container"
                ? "线框透明度"
                : "填充透明度"
            }
            type="range"
            min="5"
            max="60"
            disabled={fallback}
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
          />
        </label>
      </div>
      )}
    </section>
  );
}
