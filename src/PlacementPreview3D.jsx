import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";

/**
 * 顺序安放第 2 步的轻量 3D 选位预览。
 *
 * 与 Container3D 的区别：固定相机角度、无 OrbitControls、无工具条、无动画循环，
 * 只按当前选中/层/叠重建一次场景并渲染，用来「看清盒子在冰箱的哪个位置」。
 *
 * props:
 *  - container: 容器（shelves/name/version）
 *  - mode: slot | row | col | shelf | container
 *  - boxes: 已安放盒子数组（placement 需要 containerId）
 *  - preview: 预览安放数组（packingPlan 结果）
 *  - selection: 选中位置
 *      slot: { shelfId, row, col, stack }
 *      row:  { shelfId, row }
 *      col:  { shelfId, col }
 *      shelf:{ shelfId }
 *  - activeShelfId: 层拨盘当前层（用于「当前层清晰/其他层淡化」与选中跟随）
 *  - activeStack: 叠拨盘当前叠（slot 模式，用蓝色薄片平面标出高度）
 */
export default function PlacementPreview3D({
  container,
  mode = "slot",
  boxes = [],
  preview = [],
  selection = null,
  activeShelfId = "",
  activeStack = 0,
}) {
  const host = useRef();
  const [error, setError] = useState("");
  const sceneKey = JSON.stringify({
    id: container?.id,
    shelves: container?.shelves,
    name: container?.name,
    mode,
    boxes: boxes.map((box) => ({ id: box.id, p: box.placement })),
    preview: preview.map((item) => ({
      shelfId: item.shelfId,
      row: item.row,
      col: item.col,
      stack: item.stack,
    })),
    selection,
    activeShelfId,
    activeStack,
  });
  useEffect(() => {
    const el = host.current;
    if (!el || !container?.shelves?.length) return;
    let renderer;
    try {
      const probe = document.createElement("canvas");
      if (!probe.getContext("webgl2") && !probe.getContext("webgl"))
        throw new Error("webgl unavailable");
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setError("此设备无法显示 3D 预览，可直接使用下方座位图选位。");
      return;
    }
    setError("");
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x0f1722, 1);
    renderer.domElement.setAttribute("role", "img");
    renderer.domElement.setAttribute(
      "aria-label",
      `容器 ${container.name} 的固定视角 3D 选位预览`,
    );
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const shelves = container.shelves;
    const width = Math.max(1, ...shelves.map((s) => s.cols)) + 0.9;
    const depth = Math.max(1, ...shelves.map((s) => s.rows)) + 0.9;
    let total = 0.3;
    const bases = new Map();
    for (const shelf of shelves) {
      bases.set(shelf.id, total);
      total += shelf.stacks * 0.7 + 0.5;
    }
    const height = Math.max(total + 0.1, 1);
    const center = new THREE.Vector3(0, height / 2, 0);
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 200);
    const distance = Math.max(width, depth, height * 0.8) * 1.55;
    camera.position.set(distance * 0.85, center.y + distance * 0.5, distance * 1.05);
    camera.lookAt(center);
    scene.add(new THREE.HemisphereLight(0xdfe9f7, 0x1a2430, 2.2));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(5, 10, 8);
    scene.add(keyLight);

    const geometries = new Set(),
      materials = new Set();
    const geo = (g) => (geometries.add(g), g);
    const mat = (m) => (materials.add(m), m);
    const activeShelf =
      shelves.find((shelf) => shelf.id === activeShelfId) || shelves[0];
    const shelfActive = (shelfId) =>
      !activeShelfId || shelfId === activeShelfId;

    // 容器线框
    const shell = new THREE.Mesh(
      geo(new THREE.BoxGeometry(width, height, depth)),
      mat(
        new THREE.MeshBasicMaterial({
          color: 0x8ba6c1,
          transparent: true,
          opacity: 0.05,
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
    // 正面（门）轮廓，固定视角下用于辨认朝向
    const doorPoints = [
      new THREE.Vector3(-width * 0.42, 0.16, depth / 2 + 0.01),
      new THREE.Vector3(width * 0.42, 0.16, depth / 2 + 0.01),
      new THREE.Vector3(width * 0.42, height - 0.16, depth / 2 + 0.01),
      new THREE.Vector3(-width * 0.42, height - 0.16, depth / 2 + 0.01),
      new THREE.Vector3(-width * 0.42, 0.16, depth / 2 + 0.01),
    ];
    scene.add(
      new THREE.Line(
        geo(new THREE.BufferGeometry().setFromPoints(doorPoints)),
        mat(
          new THREE.LineBasicMaterial({
            color: 0x8fb3d9,
            transparent: true,
            opacity: 0.55,
          }),
        ),
      ),
    );

    // 每层隔板：当前层清晰 + 淡蓝填充，其他层淡化
    const plateBox = geo(new THREE.BoxGeometry(width, 0.02, depth));
    const plateEdges = geo(new THREE.EdgesGeometry(plateBox));
    for (const shelf of shelves) {
      const base = bases.get(shelf.id);
      const active = shelf.id === activeShelf.id;
      const plate = new THREE.LineSegments(
        plateEdges,
        mat(
          new THREE.LineBasicMaterial({
            color: active ? 0x4f8ff7 : 0x93aec6,
            transparent: true,
            opacity: active ? 0.65 : 0.2,
          }),
        ),
      );
      plate.position.set(0, base - 0.02, 0);
      scene.add(plate);
      if (active) {
        const fill = new THREE.Mesh(
          plateBox,
          mat(
            new THREE.MeshBasicMaterial({
              color: 0x4f8ff7,
              transparent: true,
              opacity: 0.12,
              depthWrite: false,
            }),
          ),
        );
        fill.position.set(0, base - 0.02, 0);
        scene.add(fill);
      }
    }

    const coordsOf = (shelfId, row, col, stack) => {
      const shelf = shelves.find((item) => item.id === shelfId);
      if (!shelf) return null;
      return [
        col - (shelf.cols - 1) / 2,
        bases.get(shelfId) + stack * 0.7 + 0.3,
        (shelf.rows - 1) / 2 - row,
      ];
    };
    const cubeGeo = geo(new THREE.BoxGeometry(0.74, 0.5, 0.74));
    const addCube = (position, color, opacity, scale = 1) => {
      const cube = new THREE.Mesh(
        cubeGeo,
        mat(
          new THREE.MeshStandardMaterial({
            color,
            roughness: 0.55,
            metalness: 0.08,
            transparent: true,
            opacity,
          }),
        ),
      );
      cube.position.set(...position);
      cube.scale.setScalar(scale);
      scene.add(cube);
      return cube;
    };
    const addEdges = (mesh, color, opacity = 0.95) => {
      const edges = new THREE.LineSegments(
        geo(new THREE.EdgesGeometry(mesh.geometry)),
        mat(
          new THREE.LineBasicMaterial({
            color,
            transparent: true,
            opacity,
          }),
        ),
      );
      edges.position.copy(mesh.position);
      edges.scale.copy(mesh.scale);
      scene.add(edges);
    };
    // 行/列/层的高亮条带
    const addBand = (shelfId, axis, index, color, opacity, heightScale = 1) => {
      const shelf = shelves.find((item) => item.id === shelfId);
      if (!shelf) return null;
      const base = bases.get(shelf.id);
      const bandHeight = shelf.stacks * 0.7 * heightScale;
      const bandGeo = geo(
        axis === "row"
          ? new THREE.BoxGeometry(width * 0.98, bandHeight, 0.94)
          : axis === "col"
            ? new THREE.BoxGeometry(0.94, bandHeight, depth * 0.98)
            : new THREE.BoxGeometry(width * 0.98, 0.12, depth * 0.98),
      );
      const band = new THREE.Mesh(
        bandGeo,
        mat(
          new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity,
            depthWrite: false,
          }),
        ),
      );
      band.position.set(
        axis === "col" ? index - (shelf.cols - 1) / 2 : 0,
        axis === "row"
          ? base + bandHeight / 2 + 0.01
          : base + bandHeight / 2 + 0.01,
        axis === "row" ? (shelf.rows - 1) / 2 - index : 0,
      );
      scene.add(band);
      return band;
    };

    // 已占用盒 / 预览盒
    const used = [];
    for (const box of boxes) {
      const placement = box.placement;
      if (!placement || placement.containerId !== container.id) continue;
      used.push(placement);
      if (mode === "slot") {
        if (
          !Number.isInteger(placement.row) ||
          !Number.isInteger(placement.col) ||
          !Number.isInteger(placement.stack)
        )
          continue;
        const position = coordsOf(
          placement.shelfId,
          placement.row,
          placement.col,
          placement.stack,
        );
        if (!position) continue;
        const opacity = shelfActive(placement.shelfId) ? 0.92 : 0.24;
        addCube(position, 0x2f9e6a, opacity);
      } else if (mode === "row") {
        if (Number.isInteger(placement.row))
          addBand(
            placement.shelfId,
            "row",
            placement.row,
            0x2f9e6a,
            shelfActive(placement.shelfId) ? 0.5 : 0.16,
          );
      } else if (mode === "col") {
        if (Number.isInteger(placement.col))
          addBand(
            placement.shelfId,
            "col",
            placement.col,
            0x2f9e6a,
            shelfActive(placement.shelfId) ? 0.5 : 0.16,
          );
      } else if (mode === "shelf") {
        addBand(placement.shelfId, "shelf", 0, 0x2f9e6a, 0.18);
      }
    }
    for (const placement of preview) {
      if (mode === "slot") {
        if (
          !Number.isInteger(placement.row) ||
          !Number.isInteger(placement.col) ||
          !Number.isInteger(placement.stack)
        )
          continue;
        const position = coordsOf(
          placement.shelfId,
          placement.row,
          placement.col,
          placement.stack,
        );
        if (!position) continue;
        const cube = addCube(
          position,
          0xd1922e,
          shelfActive(placement.shelfId) ? 0.85 : 0.22,
        );
        addEdges(cube, 0xf2c14e, 0.9);
      } else if (mode === "row") {
        if (Number.isInteger(placement.row))
          addBand(placement.shelfId, "row", placement.row, 0xd1922e, 0.5);
      } else if (mode === "col") {
        if (Number.isInteger(placement.col))
          addBand(placement.shelfId, "col", placement.col, 0xd1922e, 0.5);
      } else if (mode === "shelf") {
        addBand(placement.shelfId, "shelf", 0, 0xd1922e, 0.2);
      }
    }

    // 选中高亮：slot 格位 / row 行 / col 列 / shelf 层 / container 整箱
    if (selection && mode !== "container") {
      if (mode === "slot") {
        const stack = Number.isInteger(selection.stack)
          ? selection.stack
          : activeStack;
        const position = coordsOf(
          selection.shelfId,
          selection.row,
          selection.col,
          stack,
        );
        if (position) {
          const cube = addCube(position, 0x4f8ff7, 0.95, 1.06);
          addEdges(cube, 0x8fb8ff, 1);
        }
      } else if (mode === "row" && Number.isInteger(selection.row)) {
        addBand(selection.shelfId, "row", selection.row, 0x4f8ff7, 0.6);
      } else if (mode === "col" && Number.isInteger(selection.col)) {
        addBand(selection.shelfId, "col", selection.col, 0x4f8ff7, 0.6);
      } else if (mode === "shelf") {
        addBand(selection.shelfId, "shelf", 0, 0x4f8ff7, 0.28);
      }
    }
    // 叠高位置：slot 模式下用蓝色薄片平面标出当前叠，拨叠时平面上下移动
    if (mode === "slot" && activeShelf) {
      const base = bases.get(activeShelf.id);
      const plane = new THREE.Mesh(
        geo(new THREE.BoxGeometry(width * 0.98, 0.02, depth * 0.98)),
        mat(
          new THREE.MeshBasicMaterial({
            color: 0x4f8ff7,
            transparent: true,
            opacity: 0.16,
            depthWrite: false,
          }),
        ),
      );
      plane.position.set(0, base + activeStack * 0.7 + 0.02, 0);
      scene.add(plane);
    }
    if (mode === "container") {
      const fill = new THREE.Mesh(
        geo(new THREE.BoxGeometry(width * 0.99, height * 0.98, depth * 0.99)),
        mat(
          new THREE.MeshBasicMaterial({
            color: 0x4f8ff7,
            transparent: true,
            opacity: 0.08,
            depthWrite: false,
          }),
        ),
      );
      fill.position.y = height / 2;
      scene.add(fill);
      // 总量文字
      const canvas = document.createElement("canvas");
      canvas.width = 520;
      canvas.height = 96;
      const ctx = canvas.getContext("2d");
      ctx.font =
        '600 40px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillStyle = "#dbe6f5";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        `已放 ${used.length} / ${shelves.reduce(
          (sum, shelf) => sum + shelf.rows * shelf.cols * shelf.stacks,
          0,
        )} 盒位`,
        canvas.width / 2,
        canvas.height / 2,
      );
      const texture = new THREE.CanvasTexture(canvas);
      const sprite = new THREE.Sprite(
        mat(
          new THREE.SpriteMaterial({
            map: texture,
            transparent: true,
            depthTest: false,
          }),
        ),
      );
      sprite.scale.set(3.3, 0.61, 1);
      sprite.position.set(0, height + 0.42, 0);
      scene.add(sprite);
    }

    const resize = () => {
      const w = el.clientWidth || 320;
      const h = el.clientHeight || 200;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => {
      observer.disconnect();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [sceneKey]);

  return (
    <div className="w-preview-3d" ref={host}>
      {error && (
        <p className="w-preview-fallback" role="status">
          {error}
        </p>
      )}
    </div>
  );
}
