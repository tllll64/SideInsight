const STORAGE_KEY = "sideinsight-mvp-state";
const SCENE_WIDTH = 2200;
const SCENE_HEIGHT = 1400;

const state = loadState();
const canvasStage = document.querySelector("#canvas-stage");
const canvasScene = document.querySelector("#canvas-scene");
const canvasSurface = document.querySelector("#canvas-surface");
const captureDialog = document.querySelector("#capture-dialog");
const captureForm = document.querySelector("#capture-form");
const clusterTemplate = document.querySelector("#cluster-template");
const stickyNoteTemplate = document.querySelector("#sticky-note-template");
const imageInput = document.querySelector(".image-input");
const canvasViewport = document.querySelector("#canvas-viewport");
const drawLayer = document.querySelector("#draw-layer");
const drawContext = drawLayer.getContext("2d");

let currentCaptureMode = "text";
let draggedCard = null;
let dragOffset = { x: 0, y: 0 };
let activeTool = "move";
let isDrawing = false;
let lastDrawPoint = null;
let pasteFlashTimer = null;
let isPanning = false;
let panStart = null;
let activeStickyId = null;
let activeClusterId = null;
let zoomLevel = 1;

bindToolbar();
bindDrawingTools();
bindPasteCapture();
bindMiddleMousePan();
bindTrackpadZoom();
bindImageDrop();
render();
setZoom(state.ui?.zoom ?? 1);

function loadState() {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return { incoming: [], canvas: [], notes: [], ui: { zoom: 1 } };
  }

  try {
    const parsed = JSON.parse(raw);
    const legacyIncoming = parsed.incoming || [];
    const canvas = parsed.canvas || [];
    const mergedCanvas = [...canvas];

    legacyIncoming.forEach((item, index) => {
      mergedCanvas.push({
        ...item,
        x: typeof item.x === "number" ? item.x : 96,
        y: typeof item.y === "number" ? item.y : 96 + (canvas.length + index) * 28
      });
    });

    return {
      incoming: [],
      canvas: mergedCanvas,
      notes: parsed.notes || [],
      ui: {
        zoom:
          typeof parsed.ui?.zoom === "number" && Number.isFinite(parsed.ui.zoom)
            ? parsed.ui.zoom
            : 1
      }
    };
  } catch {
    return { incoming: [], canvas: [], notes: [], ui: { zoom: 1 } };
  }
}

function persist() {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function bindToolbar() {
  document.querySelectorAll("[data-action]").forEach((button) => {
    button.addEventListener("click", () => {
      const action = button.dataset.action;
      if (action === "add-note") createStickyNote();
      if (action === "add-text") openDialog("text");
      if (action === "add-code") openDialog("code");
      if (action === "zoom-in") adjustZoom(0.1);
      if (action === "zoom-out") adjustZoom(-0.1);
      if (action === "zoom-reset") setZoom(1);
      if (action === "tool-pen") setActiveTool(activeTool === "pen" ? "move" : "pen");
      if (action === "tool-eraser") setActiveTool(activeTool === "eraser" ? "move" : "eraser");
      if (action === "seed-demo") seedDemoContent();
      if (action === "reset-board") resetBoard();
      if (action === "close-dialog") captureDialog.close();
    });
  });

  imageInput.addEventListener("change", async (event) => {
    const [file] = event.target.files || [];
    if (!file) return;
    const dataUrl = await fileToDataUrl(file);
    addCluster({
      type: "image",
      content: dataUrl,
      source: "来自手动放入的截图",
      note: ""
    });
    imageInput.value = "";
  });

  captureForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const formData = new FormData(captureForm);
    const content = String(formData.get("content") || "").trim();
    const source = String(formData.get("source") || "").trim();
    const note = String(formData.get("note") || "").trim();

    if (!content) return;

    addCluster({
      type: currentCaptureMode,
      content,
      source: source || defaultSourceFor(currentCaptureMode),
      note
    });

    captureDialog.close();
    captureForm.reset();
  });
}

function openDialog(mode) {
  currentCaptureMode = mode;
  const title = document.querySelector("#dialog-title");
  const eyebrow = document.querySelector("#dialog-eyebrow");
  const contentInput = document.querySelector("#content-input");

  if (mode === "text") {
    eyebrow.textContent = "Text Capture";
    title.textContent = "放入文本";
    contentInput.placeholder = "把值得留存的文本贴进来";
  }

  if (mode === "code") {
    eyebrow.textContent = "Code Capture";
    title.textContent = "放入代码";
    contentInput.placeholder = "把这段代码贴进来";
  }

  captureDialog.showModal();
}

function defaultSourceFor(type) {
  if (type === "code") return "来自手动放入的代码片段";
  if (type === "image") return "来自手动放入的截图";
  return "来自手动放入的文本";
}

function addCluster(cluster) {
  const defaultPosition = getNextClusterPosition();
  state.canvas.push({
    id: crypto.randomUUID(),
    type: cluster.type,
    content: cluster.content,
    segments: cluster.segments || null,
    source: cluster.source,
    note: cluster.note,
    x: typeof cluster.x === "number" ? cluster.x : defaultPosition.x,
    y: typeof cluster.y === "number" ? cluster.y : defaultPosition.y
  });
  persist();
  render();
}

function deleteCluster(id) {
  const index = state.canvas.findIndex((item) => item.id === id);
  if (index === -1) return;
  state.canvas.splice(index, 1);
  if (activeClusterId === id) {
    activeClusterId = null;
  }
  persist();
  render();
}

function updateNote(id, value) {
  const cluster = state.canvas.find((item) => item.id === id);
  if (!cluster) return;
  cluster.note = value.trim();
  persist();
}

function render() {
  canvasSurface.innerHTML = "";

  state.canvas.forEach((cluster) => {
    const card = createClusterCard(cluster);
    card.style.left = `${cluster.x}px`;
    card.style.top = `${cluster.y}px`;
    canvasSurface.appendChild(card);
  });

  state.notes.forEach((note) => {
    const sticky = createStickyNoteElement(note);
    canvasSurface.appendChild(sticky);
  });

  updateZoomReadout();
}

function createClusterCard(cluster) {
  const fragment = clusterTemplate.content.cloneNode(true);
  const card = fragment.querySelector(".cluster-card");
  const deleteButton = fragment.querySelector(".cluster-delete");
  const body = fragment.querySelector(".cluster-body");
  const note = fragment.querySelector(".cluster-note");
  const toolbar = fragment.querySelector(".cluster-toolbar");

  card.dataset.id = cluster.id;
  card.classList.add(`cluster-card-${cluster.type}`);
  card.classList.toggle("is-active", cluster.id === activeClusterId);
  note.textContent = cluster.note || "";
  toolbar.hidden = cluster.id !== activeClusterId;

  if (cluster.type === "image") {
    const block = document.createElement("div");
    block.className = "cluster-block image";
    const image = document.createElement("img");
    image.src = cluster.content;
    image.alt = "Captured screenshot";
    block.appendChild(image);
    body.appendChild(block);
  } else if (cluster.type === "code") {
    const block = document.createElement("pre");
    block.className = "cluster-block code";
    block.innerHTML = renderCodeTokens(cluster.content);
    body.appendChild(block);
  } else {
    const block = document.createElement("div");
    block.className = `cluster-block ${cluster.type}`;
    if (cluster.segments?.length) {
      block.classList.add("conversation");
      cluster.segments.forEach((segment) => {
        const segmentNode = document.createElement("div");
        segmentNode.className = `conversation-segment ${segment.role}`;

        const label = document.createElement("div");
        label.className = "conversation-label";
        label.textContent = segment.role === "user" ? "你" : "AI";

        const text = document.createElement("div");
        text.textContent = segment.text;

        segmentNode.appendChild(label);
        segmentNode.appendChild(text);
        block.appendChild(segmentNode);
      });
    } else {
      block.textContent = cluster.content;
    }
    body.appendChild(block);
  }

  note.addEventListener("blur", () => {
    updateNote(cluster.id, note.textContent);
  });

  note.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
    selectCluster(cluster.id);
  });

  deleteButton.addEventListener("click", (event) => {
    event.stopPropagation();
    deleteCluster(cluster.id);
  });
  makeDraggable(card, cluster);

  return card;
}

function makeDraggable(card, cluster) {
  card.addEventListener("pointerdown", (event) => {
    selectCluster(cluster.id);
    if (event.target.closest(".cluster-note, .cluster-toolbar, .cluster-delete")) return;
    startCanvasDrag(card, cluster, event);
  });

  card.addEventListener("pointermove", (event) => {
    if (!draggedCard || draggedCard.id !== cluster.id) return;
    const point = getScenePoint(event);
    cluster.x = clamp(point.x - dragOffset.x, 0, SCENE_WIDTH - card.offsetWidth);
    cluster.y = clamp(point.y - dragOffset.y, 0, SCENE_HEIGHT - card.offsetHeight);
    card.style.left = `${cluster.x}px`;
    card.style.top = `${cluster.y}px`;
  });

  const endDrag = (event) => {
    if (!draggedCard || draggedCard.id !== cluster.id) return;
    card.classList.remove("dragging");
    draggedCard = null;
    persist();
    if (card.hasPointerCapture(event.pointerId)) {
      card.releasePointerCapture(event.pointerId);
    }
  };

  card.addEventListener("pointerup", endDrag);
  card.addEventListener("pointercancel", endDrag);
}

function startCanvasDrag(card, cluster, event) {
  if (event.button !== 0) return;
  if (activeTool !== "move") return;

  event.preventDefault();
  const point = getScenePoint(event);
  draggedCard = cluster;
  dragOffset = {
    x: point.x - cluster.x,
    y: point.y - cluster.y
  };
  card.classList.add("dragging");
  card.setPointerCapture(event.pointerId);
}

function seedDemoContent() {
  if (state.canvas.length) return;

  addCluster({
    type: "text",
    content: "这个表达方式很适合写成一个对设计师友好的 harness onboarding 开场。",
    source: "来自对话摘录",
    note: "像一个能继续扩写的 opening"
  });

  addCluster({
    type: "code",
    content: "const cluster = {\n  content,\n  source,\n  note: ''\n};",
    source: "来自代码片段",
    note: ""
  });
}

function resetBoard() {
  state.canvas = [];
  state.notes = [];
  persist();
  render();
  clearDrawLayer();
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function bindDrawingTools() {
  drawContext.lineCap = "round";
  drawContext.lineJoin = "round";

  drawLayer.addEventListener("pointerdown", (event) => {
    if (activeTool === "move") return;
    isDrawing = true;
    lastDrawPoint = getDrawPoint(event);
    drawLayer.setPointerCapture(event.pointerId);
  });

  drawLayer.addEventListener("pointermove", (event) => {
    if (!isDrawing || activeTool === "move") return;
    const point = getDrawPoint(event);
    drawSegment(lastDrawPoint, point);
    lastDrawPoint = point;
  });

  const stopDrawing = (event) => {
    if (!isDrawing) return;
    isDrawing = false;
    lastDrawPoint = null;
    if (drawLayer.hasPointerCapture(event.pointerId)) {
      drawLayer.releasePointerCapture(event.pointerId);
    }
  };

  drawLayer.addEventListener("pointerup", stopDrawing);
  drawLayer.addEventListener("pointercancel", stopDrawing);
}

function bindPasteCapture() {
  canvasViewport.addEventListener("pointerdown", (event) => {
    canvasViewport.focus();
    if (!event.target.closest(".cluster-card, .sticky-note")) {
      clearActiveCluster();
    }
  });

  canvasViewport.addEventListener("paste", (event) => {
    const pastedText = event.clipboardData?.getData("text/plain")?.trim();
    if (!pastedText) return;

    event.preventDefault();
    const type = inferPastedType(pastedText);
    const parsedConversation = type === "text" ? parseConversationSegments(pastedText) : null;
    addCluster({
      type,
      content: pastedText,
      segments: parsedConversation,
      source: "来自画布区域粘贴",
      note: ""
    });
    flashPasteTarget();
  });
}

function bindImageDrop() {
  const hasImageFiles = (dataTransfer) => {
    if (!dataTransfer) return false;
    const files = Array.from(dataTransfer.files || []);
    return files.some((file) => file.type.startsWith("image/"));
  };

  const setDropTarget = (active) => {
    canvasViewport.classList.toggle("is-drop-target", active);
  };

  canvasViewport.addEventListener("dragenter", (event) => {
    if (!hasImageFiles(event.dataTransfer)) return;
    event.preventDefault();
    setDropTarget(true);
  });

  canvasViewport.addEventListener("dragover", (event) => {
    if (!hasImageFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDropTarget(true);
  });

  canvasViewport.addEventListener("dragleave", (event) => {
    if (!canvasViewport.contains(event.relatedTarget)) {
      setDropTarget(false);
    }
  });

  canvasViewport.addEventListener("drop", async (event) => {
    if (!hasImageFiles(event.dataTransfer)) return;
    event.preventDefault();
    setDropTarget(false);

    const imageFile = Array.from(event.dataTransfer.files || []).find((file) => file.type.startsWith("image/"));
    if (!imageFile) return;

    const point = getScenePoint(event);
    const dataUrl = await fileToDataUrl(imageFile);
    addCluster({
      type: "image",
      content: dataUrl,
      source: "来自拖入画布的图片",
      note: "",
      x: clamp(point.x - 155, 0, SCENE_WIDTH - 310),
      y: clamp(point.y - 72, 0, SCENE_HEIGHT - 220)
    });
  });
}

function bindMiddleMousePan() {
  canvasViewport.addEventListener("pointerdown", (event) => {
    if (event.button !== 1) return;
    event.preventDefault();
    isPanning = true;
    panStart = {
      x: event.clientX,
      y: event.clientY,
      scrollLeft: canvasViewport.scrollLeft,
      scrollTop: canvasViewport.scrollTop
    };
    canvasViewport.classList.add("is-panning");
    canvasViewport.setPointerCapture(event.pointerId);
  });

  canvasViewport.addEventListener("pointermove", (event) => {
    if (!isPanning || !panStart) return;
    const deltaX = event.clientX - panStart.x;
    const deltaY = event.clientY - panStart.y;
    canvasViewport.scrollLeft = panStart.scrollLeft - deltaX;
    canvasViewport.scrollTop = panStart.scrollTop - deltaY;
  });

  const stopPanning = (event) => {
    if (!isPanning) return;
    isPanning = false;
    panStart = null;
    canvasViewport.classList.remove("is-panning");
    if (canvasViewport.hasPointerCapture(event.pointerId)) {
      canvasViewport.releasePointerCapture(event.pointerId);
    }
  };

  canvasViewport.addEventListener("pointerup", stopPanning);
  canvasViewport.addEventListener("pointercancel", stopPanning);

  canvasViewport.addEventListener("mousedown", (event) => {
    if (event.button === 1) {
      event.preventDefault();
    }
  });
}

function bindTrackpadZoom() {
  canvasViewport.addEventListener(
    "wheel",
    (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const zoomFactor = Math.exp(-event.deltaY * 0.0015);
      setZoom(zoomLevel * zoomFactor, {
        originClientX: event.clientX,
        originClientY: event.clientY
      });
    },
    { passive: false }
  );

  let gestureStartZoom = 1;

  canvasViewport.addEventListener(
    "gesturestart",
    (event) => {
      event.preventDefault();
      gestureStartZoom = zoomLevel;
    },
    { passive: false }
  );

  canvasViewport.addEventListener(
    "gesturechange",
    (event) => {
      event.preventDefault();
      setZoom(gestureStartZoom * event.scale, {
        originClientX: event.clientX,
        originClientY: event.clientY
      });
    },
    { passive: false }
  );
}

function setActiveTool(tool) {
  activeTool = tool;
  canvasViewport.classList.toggle("tool-pen", tool === "pen");
  canvasViewport.classList.toggle("tool-eraser", tool === "eraser");

  document.querySelectorAll('[data-action="tool-pen"], [data-action="tool-eraser"]').forEach((button) => {
    button.classList.remove("is-active");
  });

  if (tool === "pen") {
    document.querySelector('[data-action="tool-pen"]')?.classList.add("is-active");
  }

  if (tool === "eraser") {
    document.querySelector('[data-action="tool-eraser"]')?.classList.add("is-active");
  }
}

function getScenePoint(event) {
  const rect = canvasScene.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / zoomLevel,
    y: (event.clientY - rect.top) / zoomLevel
  };
}

function getDrawPoint(event) {
  const rect = drawLayer.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (drawLayer.width / rect.width),
    y: (event.clientY - rect.top) * (drawLayer.height / rect.height)
  };
}

function drawSegment(from, to) {
  if (!from || !to) return;

  drawContext.save();
  if (activeTool === "eraser") {
    drawContext.globalCompositeOperation = "destination-out";
    drawContext.strokeStyle = "rgba(0,0,0,1)";
    drawContext.lineWidth = 24;
  } else {
    drawContext.globalCompositeOperation = "source-over";
    drawContext.strokeStyle = "rgba(17, 17, 17, 0.96)";
    drawContext.lineWidth = 4;
  }
  drawContext.beginPath();
  drawContext.moveTo(from.x, from.y);
  drawContext.lineTo(to.x, to.y);
  drawContext.stroke();
  drawContext.restore();
}

function clearDrawLayer() {
  drawContext.clearRect(0, 0, drawLayer.width, drawLayer.height);
}

function createStickyNote() {
  const newNote = {
    id: crypto.randomUUID(),
    x: 240 + state.notes.length * 18,
    y: 180 + state.notes.length * 18,
    width: 220,
    height: 220,
    text: ""
  };
  state.notes.push(newNote);
  activeStickyId = newNote.id;
  persist();
  render();
}

function createStickyNoteElement(note) {
  const fragment = stickyNoteTemplate.content.cloneNode(true);
  const sticky = fragment.querySelector(".sticky-note");
  const content = fragment.querySelector(".sticky-note-content");
  const resizeHandle = fragment.querySelector(".sticky-resize");

  sticky.dataset.id = note.id;
  sticky.style.left = `${note.x}px`;
  sticky.style.top = `${note.y}px`;
  sticky.style.width = `${note.width}px`;
  sticky.style.height = `${note.height}px`;
  sticky.style.zIndex = note.id === activeStickyId ? "260" : "180";
  content.textContent = note.text || "";

  bindStickyDrag(sticky, note, resizeHandle);
  bindStickyEdit(sticky, note, content);
  bindStickyResize(sticky, note, resizeHandle);

  sticky.addEventListener("pointerdown", () => {
    activeStickyId = note.id;
    refreshStickyStacking();
  });

  return sticky;
}

function bindStickyDrag(sticky, note, resizeHandle) {
  sticky.addEventListener("pointerdown", (event) => {
    if (event.target === resizeHandle || event.target.closest(".sticky-resize")) return;
    if (sticky.classList.contains("is-editing")) return;
    if (event.button !== 0 || activeTool !== "move") return;
    event.preventDefault();
    const point = getScenePoint(event);
    draggedCard = note;
    dragOffset = {
      x: point.x - note.x,
      y: point.y - note.y
    };
    sticky.classList.add("dragging");
    sticky.setPointerCapture(event.pointerId);
  });

  sticky.addEventListener("pointermove", (event) => {
    if (!draggedCard || draggedCard.id !== note.id) return;
    const point = getScenePoint(event);
    note.x = clamp(point.x - dragOffset.x, 0, SCENE_WIDTH - sticky.offsetWidth);
    note.y = clamp(point.y - dragOffset.y, 0, SCENE_HEIGHT - sticky.offsetHeight);
    sticky.style.left = `${note.x}px`;
    sticky.style.top = `${note.y}px`;
  });

  const stopDrag = (event) => {
    if (!draggedCard || draggedCard.id !== note.id) return;
    sticky.classList.remove("dragging");
    draggedCard = null;
    persist();
    if (sticky.hasPointerCapture(event.pointerId)) {
      sticky.releasePointerCapture(event.pointerId);
    }
  };

  sticky.addEventListener("pointerup", stopDrag);
  sticky.addEventListener("pointercancel", stopDrag);
}

function bindStickyEdit(sticky, note, content) {
  content.addEventListener("dblclick", () => {
    sticky.classList.add("is-editing");
    content.setAttribute("contenteditable", "true");
    content.focus();
    placeCaretAtEnd(content);
  });

  content.addEventListener("blur", () => {
    note.text = content.textContent.trim();
    content.removeAttribute("contenteditable");
    sticky.classList.remove("is-editing");
    persist();
    render();
  });

  content.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      content.blur();
    }
  });
}

function bindStickyResize(sticky, note, handle) {
  handle.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
    const start = {
      x: event.clientX,
      y: event.clientY,
      width: note.width,
      height: note.height
    };
    handle.setPointerCapture(event.pointerId);

    const onMove = (moveEvent) => {
      note.width = Math.max(160, start.width + (moveEvent.clientX - start.x) / zoomLevel);
      note.height = Math.max(160, start.height + (moveEvent.clientY - start.y) / zoomLevel);
      sticky.style.width = `${note.width}px`;
      sticky.style.height = `${note.height}px`;
    };

    const onEnd = (endEvent) => {
      persist();
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      if (handle.hasPointerCapture(endEvent.pointerId)) {
        handle.releasePointerCapture(endEvent.pointerId);
      }
    };

    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  });
}

function placeCaretAtEnd(element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function refreshStickyStacking() {
  canvasSurface.querySelectorAll(".sticky-note").forEach((sticky) => {
    sticky.style.zIndex = sticky.dataset.id === activeStickyId ? "260" : "180";
  });
}

function selectCluster(id) {
  if (activeClusterId === id) return;
  activeClusterId = id;
  refreshClusterSelection();
}

function clearActiveCluster() {
  if (activeClusterId === null) return;
  activeClusterId = null;
  refreshClusterSelection();
}

function refreshClusterSelection() {
  canvasSurface.querySelectorAll(".cluster-card").forEach((card) => {
    const isActive = card.dataset.id === activeClusterId;
    card.classList.toggle("is-active", isActive);
    const toolbar = card.querySelector(".cluster-toolbar");
    if (toolbar) {
      toolbar.hidden = !isActive;
    }
  });
}

function getNextClusterPosition() {
  const baseX = 96;
  const baseY = 96;
  const offsetY = 28;
  return {
    x: baseX,
    y: baseY + state.canvas.length * offsetY
  };
}

function adjustZoom(delta) {
  setZoom(zoomLevel + delta);
}

function setZoom(nextZoom, options = {}) {
  const previousZoom = zoomLevel;
  const normalizedZoom = Math.max(0.5, Math.min(2, Number(nextZoom.toFixed(2))));
  const hasOrigin =
    Number.isFinite(options.originClientX) &&
    Number.isFinite(options.originClientY);

  let sceneFocusX = null;
  let sceneFocusY = null;
  let viewportOffsetX = 0;
  let viewportOffsetY = 0;

  if (hasOrigin) {
    const rect = canvasViewport.getBoundingClientRect();
    viewportOffsetX = options.originClientX - rect.left;
    viewportOffsetY = options.originClientY - rect.top;
    sceneFocusX = (canvasViewport.scrollLeft + viewportOffsetX) / previousZoom;
    sceneFocusY = (canvasViewport.scrollTop + viewportOffsetY) / previousZoom;
  }

  zoomLevel = normalizedZoom;
  state.ui = state.ui || {};
  state.ui.zoom = zoomLevel;
  canvasStage.style.width = `${SCENE_WIDTH * zoomLevel}px`;
  canvasStage.style.height = `${SCENE_HEIGHT * zoomLevel}px`;
  canvasScene.style.transform = `scale(${zoomLevel})`;
  const gridSize = 120 * zoomLevel;
  canvasViewport.style.backgroundSize = `${gridSize}px ${gridSize}px, ${gridSize}px ${gridSize}px, auto`;

  if (sceneFocusX !== null && sceneFocusY !== null) {
    canvasViewport.scrollLeft = sceneFocusX * zoomLevel - viewportOffsetX;
    canvasViewport.scrollTop = sceneFocusY * zoomLevel - viewportOffsetY;
  }

  persist();
  updateZoomReadout();
}

function updateZoomReadout() {
  const readout = document.querySelector(".zoom-readout");
  if (readout) {
    readout.textContent = `${Math.round(zoomLevel * 100)}%`;
  }
}

function inferPastedType(text) {
  const lines = text.split("\n");
  const trimmed = text.trim();
  const codeSignals = [
    /<\/?[a-z][\w-]*[^>]*>/i,
    /\b(const|let|var|function|return|class|import|export|if|else|for|while|async|await)\b/,
    /[{[\]}();]/,
    /=>/,
    /:\s*["'`\w[{]/,
    /^[ \t]{2,}\S/m
  ];

  const score = codeSignals.reduce((total, pattern) => total + (pattern.test(trimmed) ? 1 : 0), 0);
  const looksLikeCodeBlock = lines.length > 1 && lines.some((line) => /^[ \t]+/.test(line));

  return score >= 2 || looksLikeCodeBlock ? "code" : "text";
}

function parseConversationSegments(text) {
  const inlineTimestampSplit = splitInlineTimestampConversation(text);
  if (inlineTimestampSplit) {
    return inlineTimestampSplit;
  }

  const blocks = text
    .split(/\n\s*\n/)
    .map((block) => stripSystemStatusLines(block).trim())
    .filter(Boolean)
    .filter((block) => !isStatusBlock(block));

  if (blocks.length < 2) return null;

  const explicitSegments = blocks
    .map((block) => parseExplicitRoleBlock(block))
    .filter(Boolean);

  if (explicitSegments.length >= 2) {
    return explicitSegments;
  }

  const first = blocks[0];
  const remaining = blocks.slice(1).join("\n\n");
  const looksLikePromptAndReply =
    first.length <= 80 &&
    !/[。！？.!?].+[。！？.!?]/.test(first) &&
    remaining.length >= 60;

  if (!looksLikePromptAndReply) return null;

  return [
    { role: "user", text: first },
    { role: "ai", text: remaining }
  ];
}

function parseExplicitRoleBlock(block) {
  const normalized = stripSystemStatusLines(block).trim();
  const patterns = [
    { role: "user", regex: /^(你|用户|user)[:：]\s*/i },
    { role: "ai", regex: /^(ai|assistant|助手|codex)[:：]\s*/i }
  ];

  for (const pattern of patterns) {
    if (pattern.regex.test(normalized)) {
      return {
        role: pattern.role,
        text: normalized.replace(pattern.regex, "").trim()
      };
    }
  }

  return null;
}

function splitInlineTimestampConversation(text) {
  const normalized = stripSystemStatusLines(text).trim();
  const match = normalized.match(/^(.{1,120}?)\s+(\d{1,2}:\d{2})\s+(.+)$/s);
  if (!match) return null;

  const [, userPart, , aiPart] = match;
  const userText = userPart.trim();
  const assistantText = aiPart.trim();

  if (!userText || !assistantText) return null;
  if (assistantText.length < 24) return null;

  const looksLikeQuestion =
    /[？?]$/.test(userText) ||
    userText.length <= 30;

  if (!looksLikeQuestion) return null;

  return [
    { role: "user", text: userText },
    { role: "ai", text: assistantText }
  ];
}

function isStatusBlock(block) {
  const normalized = block.trim();
  return (
    /^(已处理|处理中)(\s+\d+\s*(?:s|sec|secs|秒|min|mins|分钟))?$/i.test(normalized) ||
    /^(用时|耗时)\s*[:：]?\s*\d+\s*(?:s|sec|secs|秒|min|mins|分钟)$/i.test(normalized)
  );
}

function stripSystemStatusLines(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !isStatusBlock(line))
    .join("\n")
    .trim();
}

function flashPasteTarget() {
  canvasViewport.classList.add("is-paste-target");
  window.clearTimeout(pasteFlashTimer);
  pasteFlashTimer = window.setTimeout(() => {
    canvasViewport.classList.remove("is-paste-target");
  }, 360);
}


function renderCodeTokens(source) {
  const lines = source.split("\n");

  return lines
    .map((line) => `<span class="code-line">${highlightCodeLine(line)}</span>`)
    .join("");
}

function highlightCodeLine(line) {
  const pattern = /(&lt;!--.*?--&gt;|\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|&lt;\/?[A-Za-z][\w-]*|[A-Za-z_][\w:-]*(?==)|\b(?:const|let|var|function|return|class|if|else|new|import|export|async|await)\b|\b\d+(?:\.\d+)?\b|[{}()[\].,;:=<>/]+)/gm;
  const escapedLine = escapeHtml(line);
  let cursor = 0;
  let html = "";

  for (const match of escapedLine.matchAll(pattern)) {
    const token = match[0];
    const index = match.index ?? 0;

    if (index > cursor) {
      html += escapedLine.slice(cursor, index);
    }

    html += `<span class="${codeTokenClass(token)}">${token}</span>`;
    cursor = index + token.length;
  }

  if (cursor < escapedLine.length) {
    html += escapedLine.slice(cursor);
  }

  return html || "&nbsp;";
}

function codeTokenClass(token) {
  if (/^&lt;!--.*--&gt;$/.test(token) || /^\/\/.*$/.test(token)) {
    return "code-token-comment";
  }

  if (/^"(?:\\.|[^"\\])*"$/.test(token) || /^'(?:\\.|[^'\\])*'$/.test(token) || /^`(?:\\.|[^`\\])*`$/.test(token)) {
    return "code-token-string";
  }

  if (/^&lt;\/?[A-Za-z][\w-]*$/.test(token)) {
    return "code-token-tag";
  }

  if (/^(const|let|var|function|return|class|if|else|new|import|export|async|await)$/.test(token)) {
    return "code-token-keyword";
  }

  if (/^[A-Za-z_][\w:-]*$/.test(token)) {
    return "code-token-attr";
  }

  if (/^\d+(?:\.\d+)?$/.test(token)) {
    return "code-token-number";
  }

  return "code-token-punctuation";
}

function escapeHtml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
