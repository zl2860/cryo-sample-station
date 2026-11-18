import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { containerSlots, positionKey } from "../shared/warehouse.mjs";

export default function Container3D({
  container,
  boxes = [],
  preview = [],
  selected,
  onSelect,
  layer = "all",
  onLayerChange,
}) {
  const host = useRef(),
    commands = useRef(),
    cameraMemory = useRef(),
    callback = useRef(onSelect);
  callback.current = onSelect;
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
    layer,
    opacity,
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
      setError("此设备无法开启 3D，请使用下方逐层格位图。");
      return;
    }
    setError("");
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x0f1722, 1);
    renderer.domElement.setAttribute(
      "aria-label",
      "容器三维视图：拖动旋转，滚轮缩放，点击格位选择起点",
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
    function label(text, x, y, z) {
      const canvas = document.createElement("canvas");
      canvas.width = 400;
      canvas.height = 80;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#c9d6e4";
      ctx.font =
        '500 30px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(text, 200, 48);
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
      sprite.scale.set(2.8, 0.56, 1);
      scene.add(sprite);
    }
    container.shelves.forEach((s, i) => {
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
    label("正面 · 第 1 行", 0, -0.05, depth / 2 + 0.8);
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
    const ray = new THREE.Raycaster(),
      mouse = new THREE.Vector2();
    let down = null;
    const onDown = (e) => {
      down = [e.clientX, e.clientY];
    };
    const onUp = (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5)
        return;
      const rect = renderer.domElement.getBoundingClientRect();
      mouse.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        (-(e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      ray.setFromCamera(mouse, camera);
      const hit = ray.intersectObject(hits)[0];
      if (hit?.instanceId !== undefined)
        callback.current?.(slots[hit.instanceId]);
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    const observer = new ResizeObserver(() => {
      const w = el.clientWidth,
        h = el.clientHeight;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    observer.observe(el);
    commands.current = {
      auto(value) {
        controls.autoRotate = value;
      },
      view(mode) {
        controls.target.copy(center);
        if (mode === "front") camera.position.set(0, center.y, distance * 1.4);
        else if (mode === "top")
          camera.position.set(0, center.y + distance * 1.4, 0.01);
        else
          camera.position.set(
            distance * 0.9,
            center.y + distance * 0.55,
            distance * 1.1,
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
      rotate(angle) {
        const offset = camera.position.clone().sub(controls.target);
        offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
        camera.position.copy(controls.target).add(offset);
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
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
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
  return (
    <section className="w-3d" aria-label="容器三维视图">
      <div className="w-3d-tools">
        <div className="w-3d-tools-left">
          {onLayerChange && (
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
        </div>
        <div className="w-3d-buttons" role="group" aria-label="视图操作">
          <button
            type="button"
            disabled={fallback}
            onClick={() => commands.current?.rotate(-Math.PI / 4)}
            aria-label="向左旋转 45 度"
            title="向左旋转 45 度"
          >
            <RotateCcw size={15} />
            左转
          </button>
          <button
            type="button"
            disabled={fallback}
            onClick={() => commands.current?.rotate(Math.PI / 4)}
            aria-label="向右旋转 45 度"
            title="向右旋转 45 度"
          >
            <RotateCw size={15} />
            右转
          </button>
          <button
            type="button"
            disabled={fallback}
            onClick={() => commands.current?.view("front")}
          >
            正面
          </button>
          <button
            type="button"
            disabled={fallback}
            onClick={() => commands.current?.view("top")}
          >
            俯视
          </button>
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
            onClick={() => commands.current?.view("reset")}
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
      <div className="w-canvas" ref={host}>
        {error && (
          <p className="w-3d-error" role="status">
            {error}
          </p>
        )}
      </div>
      <div className="w-3d-footer">
        <span className="w-3d-hint">
          {fallback
            ? "3D 不可用，请在下方逐层格位图中选择格位"
            : "拖动旋转 · 滚轮缩放 · 点击格位选择起点"}
        </span>
        <div className="w-legend">
          <span>
            <i className="done" />
            已安放
          </span>
          <span>
            <i className="planned" />
            待确认预览
          </span>
          <span>
            <i className="chosen" />
            选中格位
          </span>
        </div>
        <label className="w-3d-opacity">
          线框透明度
          <input
            aria-label="线框透明度"
            type="range"
            min="5"
            max="60"
            disabled={fallback}
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
          />
        </label>
      </div>
    </section>
  );
}
