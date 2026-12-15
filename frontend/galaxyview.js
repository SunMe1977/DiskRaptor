/**
 * DiskRaptor — GalaxyView main entry
 * The third view: a WebGL/Canvas3D galaxy visualization of the filesystem.
 * Renders drives as stars, folders as planets, files as moons, and more.
 *
 * Integration: Instantiated by app.js, toggled via diagram-mode buttons.
 * Runs inside Qt WebEngine WebView. Uses WebGL for 3D, Canvas 2D for overlays.
 */
(function () {
  "use strict";

  // Polyfill CanvasRenderingContext2D.roundRect if not available
  if (!CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function(x, y, w, h, r) {
      r = Math.min(r, w / 2, h / 2);
      this.moveTo(x + r, y);
      this.arcTo(x + w, y, x + w, y + h, r);
      this.arcTo(x + w, y + h, x, y + h, r);
      this.arcTo(x, y + h, x, y, r);
      this.arcTo(x, y, x + w, y, r);
      this.closePath();
      return this;
    };
  }

  const CFG = window.GalaxyViewConfig;
  const GV = window.GalaxyView || {};

  class FallbackDataMapper {
    mapData(scanResult, stats, topFiles) {
      const totalSize = (stats && stats.total_size) || 0;
      return [
        {
          type: "star",
          id: "fallback-star",
          name: "Root",
          position: [0, 0, 0],
          scale: Math.max(6, Math.min(20, Math.log10(Math.max(1, totalSize)) + 2)),
          color: [1, 0.85, 0.3],
          glow: 0.6,
          alpha: 1,
          active: true,
          data: { totalFiles: (stats && stats.total_files) || 0, totalSize: totalSize },
        },
      ];
    }
  }

  class FallbackNoop {
    constructor() {}
    initUI() {}
    update() {}
    dispose() {}
    buildClusters() {}
    simulateHistory() {}
    analyze() {}
    clear() {}
    insert() {}
    onClick() {}
    onHover() {}
    renderOverlay() {}
    updateAndRenderParticles() {}
  }

  class GalaxyView {
    /**
     * @param {string|HTMLElement} container - Container element or selector
     */
    constructor(container) {
      this.container = typeof container === "string"
        ? document.querySelector(container)
        : container;

      if (!this.container) throw new Error("GalaxyView: container not found");

      // ── Core state ──────────────────────────────────────────
      this.active = false;
      this.objects = [];
      this.scanData = null;
      this.stats = null;
      this.frameCount = 0;
      this.lastFpsTime = 0;
      this.fps = 0;

      // ── Camera state ────────────────────────────────────────
      this.camera = {
        position: new Float32Array(CFG.camera.defaultPosition),
        target: new Float32Array([0, 0, 0]),
        up: new Float32Array([0, 1, 0]),
        lookAt: function (target) {
          // Camera look-at is handled in render loop via manual matrix
        },
      };

      // ── Engine modules ──────────────────────────────────────
      const DataMapperCtor = GV.DataMapper || FallbackDataMapper;
      const EffectCtor = GV.EffectManager || FallbackNoop;
      const AnimationCtor = GV.AnimationEngine || FallbackNoop;
      const InteractionCtor = GV.InteractionController || FallbackNoop;
      const LODCtor = GV.LODManager || FallbackNoop;
      const TimelineCtor = GV.TimelineEngine || FallbackNoop;
      const LiveScanCtor = GV.LiveScanEngine || FallbackNoop;
      const InsightCtor = GV.AIInsightsEngine || FallbackNoop;
      const PluginCtor = GV.PluginAPI || FallbackNoop;
      const SpatialCtor = GV.SpatialIndex || FallbackNoop;

      this.dataMapper = new DataMapperCtor();
      this.effects = null;
      this.animation = new AnimationCtor();
      this.interaction = null;
      this.lod = new LODCtor();
      this.timeline = new TimelineCtor(this);
      this.liveScan = new LiveScanCtor(this, this.dataMapper);
      this.insights = new InsightCtor(this);
      this.pluginAPI = new PluginCtor(this);
      this.spatialIndex = new SpatialCtor(10000);

      this._EffectCtor = EffectCtor;
      this._InteractionCtor = InteractionCtor;

      // Enhanced visual engine (cached gradient sprites, dust, starfield).
      this.visuals = GV.Visuals ? new GV.Visuals(CFG) : null;
      this._lightScreen = null;
      this._extent = 0;

      // Background star field
      this.backgroundStars = [];
      this._generateBackground();

      // Custom types registry
      this.customBodyTypes = new Map();
      this.customAnimations = new Map();
      this.insightProviders = [];
      // Folder explosion drill-down: objects currently flying outward after
      // a double-click (processed in _updateExplosions, independent of the
      // paused animation engine so the burst always plays).
      this._exploding = [];

      // FPS tracking
      this._fpsValues = [];

      // Follow-target tracking: after clicking a planet the camera stays
      // glued to it (planets keep orbiting). Cleared on manual control.
      this.followTarget = null;
      this._followPrev = null;
      // While a planet is selected, ALL object motion freezes (inspection
      // mode) — camera flights keep running. Cleared together with follow.
      this._selectionFrozen = false;
    }

    /** Initialize the GalaxyView: canvas, UI, event handlers */
    init() {
      console.debug("[GalaxyView] Initializing...");

      // Remove any existing galaxy canvases from container first
      const oldCanvases = this.container.querySelectorAll('canvas.galaxy-canvas');
      for (let ci = 0; ci < oldCanvases.length; ci++) {
        oldCanvases[ci].parentNode.removeChild(oldCanvases[ci]);
      }
      const oldToolbars = this.container.querySelectorAll('.galaxy-toolbar');
      for (let ti = 0; ti < oldToolbars.length; ti++) {
        oldToolbars[ti].parentNode.removeChild(oldToolbars[ti]);
      }

      // Build UI
      this._createCanvas();
      this._createUI();
      this._createTimeline();

      // Connect renderer to canvas
      this.effects = new this._EffectCtor(this.canvas, null);

      // Connect interaction to canvas
      this.interaction = new this._InteractionCtor(this.canvas, this.camera);

      // Init Insights
      if (this.insights && typeof this.insights.initUI === "function") {
        this.insights.initUI(this.container);
      }

      // Set up interaction handlers
      if (this.interaction && typeof this.interaction.onClick === "function") {
        this.interaction.onClick((x, y, camera) => this._handleClick(x, y));
      }
      if (this.interaction && typeof this.interaction.onHover === "function") {
        this.interaction.onHover((x, y, camera) => this._handleHover(x, y));
      }
      if (this.interaction && typeof this.interaction.onContextMenu === "function") {
        this.interaction.onContextMenu((x, y, camera) => this._handleContextMenu(x, y));
      }

      // Manual camera control releases an active follow-target lock.
      // (A mousedown that turns into a planet click re-locks right after:
      // mousedown fires before the click handler.)
      this._followWheelHandler = () => this._clearFollow();
      this._followDownHandler = () => this._clearFollow();
      this.canvas.addEventListener("wheel", this._followWheelHandler, { passive: true });
      this.canvas.addEventListener("mousedown", this._followDownHandler);

      // Build the right-click context menu (Info / Delete)
      this._createContextMenu();

      // Register built-in plugins
      if (typeof GV.registerBuiltinPlugins === "function") {
        GV.registerBuiltinPlugins(this.pluginAPI);
      }

      // Init timeline
      if (this.timeline && typeof this.timeline.initUI === "function") {
        this.timeline.initUI(this.container.querySelector(".galaxy-timeline-wrap"));
      }

      console.debug("[GalaxyView] Initialized");
      return this;
    }

    // ── Canvas & UI ─────────────────────────────────────────────

    _createCanvas() {
      this.canvas = document.createElement("canvas");
      this.canvas.className = "galaxy-canvas";
      this.canvas.width = this.container.clientWidth;
      this.canvas.height = this.container.clientHeight;
      this.container.appendChild(this.canvas);

      // Canvas 2D context for rendering
      this.ctx = this.canvas.getContext("2d");

      // Resize handler
      this._resizeHandler = () => this._resize();
      window.addEventListener("resize", this._resizeHandler);
    }

    _resize() {
      if (!this.canvas || !this.container) return;
      // Use window dimensions directly (avoid container client sizing bugs)
      let w = window.innerWidth;
      let h = window.innerHeight;
      if (w <= 0 || h <= 0) {
        w = this.container.clientWidth || 800;
        h = this.container.clientHeight || 600;
      }
      this.canvas.width = w;
      this.canvas.height = h;
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
      if (this.effects) this.effects.resize();
      if (this.visuals) this.visuals.resize(this.canvas.width, this.canvas.height);
    }

    // Normalise a canvas shadow blur for the current rendering engine so the
    // glow/depth looks the same on macOS (WebKit) and Windows (Chromium).
    _shadow(px) {
      return window.canvasShadowBlur ? window.canvasShadowBlur(px) : px;
    }

    _createUI() {
      // Toolbar actions
      const toolbar = document.createElement("div");
      toolbar.className = "galaxy-toolbar";
      toolbar.innerHTML = `
        <button class="gbtn" id="g-close" title="Close Galaxy (Esc)" data-i18n-title="galaxy.close">✖</button>
        <div class="g-separator"></div>
        <button class="gbtn" id="g-reset" title="Reset Camera (R)" data-i18n-title="galaxy.reset_camera">⟲</button>
        <button class="gbtn" id="g-timeline-toggle" title="Time Travel" data-i18n-title="galaxy.timeline">⏱</button>
        <button class="gbtn" id="g-insights-toggle" title="Toggle AI Insights" data-i18n-title="galaxy.toggle_insights">💡</button>
        <button class="gbtn" id="g-fullscreen" title="Fullscreen" data-i18n-title="galaxy.fullscreen">⛶</button>
        <div class="g-separator"></div>
        <span class="g-fps" id="g-fps-display">60 FPS</span>
      `;
      this.container.appendChild(toolbar);

      // Bind toolbar buttons
      document.getElementById("g-close")?.addEventListener("click", () => this.hide());
      document.getElementById("g-timeline-toggle")?.addEventListener("click", () => {
        const wrap = this.container.querySelector(".galaxy-timeline-wrap");
        if (wrap) wrap.style.display = wrap.style.display === "none" ? "block" : "none";
      });
      document.getElementById("g-insights-toggle")?.addEventListener("click", () => {
        if (this.insights) {
          this.insights.autoShow = !this.insights.autoShow;
          if (this.insights.autoShow) this.insights.show();
          else this.insights.hide();
        }
      });
      document.getElementById("g-fullscreen")?.addEventListener("click", () => {
        if (this.container.requestFullscreen) {
          this.container.requestFullscreen();
        }
      });

      // Empty state
      this.emptyState = document.createElement("div");
      this.emptyState.className = "galaxy-empty";
      this.emptyState.innerHTML = `
        <div class="galaxy-empty-icon">🌌</div>
        <div class="galaxy-empty-text" data-i18n="galaxy.empty">Scan a directory to explore the galaxy</div>
        <button id="galaxy-demo-btn" class="btn-primary galaxy-demo-btn" data-i18n="galaxy.demo">✨ Demo Galaxy</button>
      `;
      this.container.appendChild(this.emptyState);
      document.getElementById("galaxy-demo-btn")?.addEventListener("click", () => this.loadDemo());

      // Scan stats overlay container (for LiveScanEngine)
      this.scanStatsContainer = document.createElement("div");
      this.scanStatsContainer.className = "galaxy-stats-container";
      this.container.appendChild(this.scanStatsContainer);

      // Timeline wrap
      const tlWrap = document.createElement("div");
      tlWrap.className = "galaxy-timeline-wrap";
      tlWrap.style.display = "none";
      this.container.appendChild(tlWrap);
    }

    _createTimeline() {
      // Timeline UI is created by TimelineEngine.initUI()
    }

    // ── Data Loading ────────────────────────────────────────────

    /**
     * Load scan data and build the galaxy.
     * @param {Object} scanResult - from get_scan_result
     * @param {Object} stats - {total_files, total_dirs, total_size}
     * @param {Array} topFiles - [{path, size, ...}]
     * @param {Array} duplicates - optional duplicate groups
     */
    loadData(scanResult, stats, topFiles, duplicates) {
      console.debug("[GalaxyView] Loading scan data...");
      this._clearFollow();

      // Show canvas, hide empty state
      this.canvas.style.display = "block";
      if (this.emptyState) this.emptyState.style.display = "none";

      this.scanData = scanResult;
      this.stats = stats;
      this._extent = 0;
      this._exploding = [];

      // Map data to galaxy objects
      this.objects = this.dataMapper.mapData(scanResult, stats, topFiles);

      // Rings only for the 10 largest planets — keeps the view readable.
      this._assignRings();

      // Build spatial index
      this.spatialIndex.clear();
      for (const obj of this.objects) {
        obj.active = true;
        this.spatialIndex.insert(obj);
      }

      // Auto-zoom camera to fit all objects
      this._autoFitCamera();

      // Build LOD clusters
      this.lod.buildClusters(this.objects);

      // Generate timeline snapshots
      this.timeline.simulateHistory(this.objects);

      // AI insights
      this.insights.analyze(stats, topFiles, duplicates);

      // Start render loop
      this._startRenderLoop();

      console.debug(`[GalaxyView] Galaxy created: ${this.objects.length} objects`);
    }

    // ── Camera: fit/intro/projection/follow live in galaxyview/camera.js
    // (CameraMixin, mixed into the prototype below) ──────────────

    /** Update data during live scan */
    updateLiveScan(progress) {
      if (!this.active) return;
      this.liveScan.update(progress);
    }

    // ── Render Loop ─────────────────────────────────────────────

_startRenderLoop() {
       if (this._renderLoopRunning) return;
       this._renderLoopRunning = true;
       this.lastTimestamp = performance.now();
       this.lastFpsTime = this.lastTimestamp;
       this.frameCount = 0;
       this.active = true;
       this._rafId = requestAnimationFrame((t) => this._renderFrame(t));
     }

     /** Load a built-in demo scene (no filesystem scan needed) */
      loadDemo() {
        if (!GV.buildDemoScene) return;
        console.debug("[GalaxyView] Loading demo galaxy...");
        this._clearFollow();
       const scene = GV.buildDemoScene();
       this.canvas.style.display = "block";
       if (this.emptyState) this.emptyState.style.display = "none";
        this.scanData = null;
        this.stats = scene.stats;
        this.objects = scene.objects;
        this._exploding = [];
        this._assignRings();
       this.spatialIndex.clear();
       for (const obj of this.objects) { obj.active = true; this.spatialIndex.insert(obj); }
       this._extent = 0;
       this._autoFitCamera();
       this._startRenderLoop();
     }

     _renderFrame(timestamp) {
      if (!this.active) return;

      const dt = timestamp - this.lastTimestamp;
      this.lastTimestamp = timestamp;

      // FPS calculation
      this.frameCount++;
      if (timestamp - this.lastFpsTime > 1000) {
        this.fps = Math.round(this.frameCount * 1000 / (timestamp - this.lastFpsTime));
        this.frameCount = 0;
        this.lastFpsTime = timestamp;
        this._updateFpsDisplay();
        if (this.visuals) this.visuals.adaptToFPS(this.fps);
      }

      // Skip frame if too slow (maintain at least 15 FPS)
      if (dt > 100) {
        this._rafId = requestAnimationFrame((t) => this._renderFrame(t));
        return;
      }

      // ── Update phase ─────────────────────────────────────
      // Run hook
      this.pluginAPI.runHook("beforeUpdate", this.objects, this.camera);

      // Update animations
      this.animation.update(timestamp, this.objects, this.camera);

      // Folder-explosion flights (always run, even while paused).
      this._updateExplosions(timestamp);

      // Update interaction
      this.interaction.update(dt);

      // Follow-target tracking: keep the camera glued to the selected
      // planet (it keeps orbiting) until the user grabs control again.
      this._updateFollow();

      // Update spatial index for visible objects
      this._updateVisibleObjects();

      // Run hook
      this.pluginAPI.runHook("beforeRender", this.objects, this.camera);

      // ── Render phase ─────────────────────────────────────
      this._renderScene(timestamp, dt);

      // Run hook
      this.pluginAPI.runHook("afterRender", this.fps, this.objects.filter(o => o.active).length);

      // Continue loop
      this._rafId = requestAnimationFrame((t) => this._renderFrame(t));
    }

    _renderScene(timestamp, dt) {
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      const time = timestamp * 0.001;

      // Perspective focal length (px per world unit at unit depth). Body
      // radii are scaled by focal / camera-distance below, so approaching
      // objects visibly grow and the zoom-in reads as a real fly-through
      // (previously sizes were constant pixel values — the camera moved
      // but the picture barely changed).
      const fovRad = CFG.camera.fov * Math.PI / 180;
      this._focal = (h * 0.5) / Math.max(Math.tan(fovRad / 2), 1e-3);

      ctx.clearRect(0, 0, w, h);

      // Backdrop (cached gradient + Milky Way + vignette) or flat fallback.
      if (this.visuals) {
        this.visuals.resize(w, h);
        this.visuals.paintBackdrop(ctx);
      } else {
        ctx.fillStyle = CFG.palettes.normal.background;
        ctx.fillRect(0, 0, w, h);
      }

      // Camera transforms: hoisted so dust/starfield/light can use them.
      const viewMatrix = this._calculateViewMatrix();
      const projMatrix = this._calculateProjectionMatrix(w, h);
      const lightScreen = this._project([0, 0, 0], viewMatrix, projMatrix, w, h);
      this._lightScreen = lightScreen;

      // Background starfield + drifting dust.
      if (this.visuals) {
        this.visuals.renderStarfield(ctx, w, h, time, this.camera);
        this.visuals.renderDust(ctx, (pos) => this._project(pos, viewMatrix, projMatrix, w, h), time, this._galaxyExtent());
      } else {
        this._renderBackgroundStars(ctx, time);
      }

      // Welcome overlay
      ctx.save();
      ctx.fillStyle = "rgba(180,220,255,0.35)";
      ctx.font = "bold 22px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText("✦ DiskRaptor Galaxy ✦", w/2, 16);
      ctx.fillStyle = "rgba(180,220,255,0.25)";
      ctx.font = "14px system-ui, sans-serif";
      ctx.fillText("Objects: " + (this.objects ? this.objects.length : 0) + " | " + (this.stats ? (this.stats.total_files || "") + " files, " + (this.stats.total_size ? this._fmtSize(this.stats.total_size) : "") : "loading..."), w/2, 48);
      ctx.restore();

      // Sort objects by depth (back to front)
      const visible = this._getVisibleObjects();
      visible.sort((a, b) => {
        const az = a._screenZ || 0;
        const bz = b._screenZ || 0;
        return az - bz;
      });

      // Render celestial objects
      ctx.save();
      for (const obj of visible) {
        if (!obj || !obj.active) continue;
        const screen = this._project(obj.position, viewMatrix, projMatrix, w, h);
        if (!screen) continue;
        obj._screenX = screen.x;
        obj._screenY = screen.y;
        obj._screenZ = screen.z;
        const state = this.animation.getState(obj);
        switch (obj.type) {
          case "star": this._renderStar(ctx, screen, obj, state, time); break;
          case "planet": this._renderPlanet(ctx, screen, obj, state, time); break;
          case "moon": this._renderMoon(ctx, screen, obj, state, time); break;
          case "blackHole": this._renderBlackHole(ctx, screen, obj, state, time); break;
          case "nebula": this._renderNebula(ctx, screen, obj, state, time); break;
          case "particleCloud": this._renderParticleCloud(ctx, screen, obj, state); break;
          case "comet": this._renderComet(ctx, screen, obj, state, time); break;
          case "diamond": this._renderDiamond(ctx, screen, obj, state, time); break;
          case "satellite": this._renderSatellite(ctx, screen, obj, state, time); break;
          case "meteor": this._renderMeteor(ctx, screen, obj, state); break;
          case "cluster": this._renderCluster(ctx, screen, obj, state); break;
          default: this._renderCustomBody(ctx, screen, obj, state, time); break;
        }
      }
      ctx.restore();

      if (this.effects) {
        this.effects.renderOverlay(viewMatrix, { width: w, height: h }, time);
        this.effects.compositeOverlay(ctx);
        this.effects.updateAndRenderParticles(ctx, timestamp);
      }

      if (this.hoveredObject && this.hoveredObject._screenX !== undefined) {
        const hx = this.hoveredObject._screenX;
        const hy = this.hoveredObject._screenY;
        const hr = Math.max((this.hoveredObject.scale || 5) + 6, 22);
        ctx.save();
        ctx.strokeStyle = "rgba(255,215,0,0.6)";
        ctx.lineWidth = 2;
        ctx.shadowColor = "rgba(255,215,0,0.4)";
        ctx.shadowBlur = this._shadow(12);
        ctx.beginPath();
        ctx.arc(hx, hy, hr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,0.2)";
        ctx.lineWidth = 1;
        ctx.shadowBlur = 0;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.arc(hx, hy, hr + 5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      this._renderHoverLabel(ctx);
    }

    // ── 3D Math ─────────────────────────────────────────────────

    // (CameraMixin: _perspScale/_calculateViewMatrix/
    // _calculateProjectionMatrix/_project live in galaxyview/camera.js)

    // ── Rendering: Celestial Bodies ───────────────────────────

    _renderStar(ctx, screen, star, state, time) {
      const r = star.scale * (1 + state.pulse * 0.1) * this._perspScale(star);
      if (r < 0.5) return;
      if (this.visuals) {
        this.visuals.drawStar(ctx, screen.x, screen.y, r, star.color, state.glow, time);
        return;
      }
      const c = star.color;
      const glow = state.glow;

      if (r < 1) return;

      // Outer glow
      if (glow > 0.1) {
        const gRadius = r * (2 + glow * 3);
        const grad = ctx.createRadialGradient(screen.x, screen.y, 0, screen.x, screen.y, gRadius);
        grad.addColorStop(0, `rgba(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0},${glow * 0.3})`);
        grad.addColorStop(0.5, `rgba(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0},${glow * 0.1})`);
        grad.addColorStop(1, `rgba(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0},0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, gRadius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Star body
      ctx.save();
      ctx.shadowColor = `rgba(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0},${glow})`;
      ctx.shadowBlur = this._shadow(r * 2);
      ctx.fillStyle = `rgb(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0})`;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

     _renderPlanet(ctx, screen, planet, state, time) {
       const baseScale = Math.max(planet.scale || 1, 4);
       const r = baseScale * state.pulse * this._perspScale(planet);
       if (r < 0.5) return;
       if (this.visuals) {
         if (planet.orbitRadius > 30 && planet.showOrbit && this._lightScreen) {
           const camDist = Math.max(1, Math.hypot(this.camera.position[0], this.camera.position[1], this.camera.position[2]));
           const pxPerUnit = (this.canvas.height * 0.5) / Math.max(1, Math.tan(CFG.camera.fov * Math.PI / 360) * camDist);
           const orbitR = planet.orbitRadius * pxPerUnit;
           ctx.save();
           ctx.strokeStyle = "rgba(100,120,180,0.1)";
           ctx.lineWidth = 0.6;
           ctx.setLineDash([3, 6]);
           ctx.beginPath();
           ctx.arc(this._lightScreen.x, this._lightScreen.y, orbitR, 0, Math.PI * 2);
           ctx.stroke();
           ctx.setLineDash([]);
           ctx.restore();
         }
          const lightAngle = this._lightScreen ? Math.atan2(this._lightScreen.y - screen.y, this._lightScreen.x - screen.x) : -Math.PI / 2;
          this.visuals.drawPlanet(ctx, screen.x, screen.y, r, planet.color, lightAngle, state.rotation || 0, { id: planet.id, hasRing: planet.hasRing });
         return;
       }

       // Glow
       const c = planet.color;
       const rotation = state.rotation || 0;
       if (r < 0.6) return;
       ctx.save();
      if (state.glow > 0.1) {
        ctx.shadowColor = `rgba(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0},${state.glow * 0.4})`;
        ctx.shadowBlur = this._shadow(r * 3);
      }

      // Planet body
      ctx.fillStyle = `rgb(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0})`;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, r, 0, Math.PI * 2);
      ctx.fill();

      // Saturn-like rings (only for larger planets; never on file dots)
      if (r > 6 && planet.hasRing !== false) {
        const ringInner = r * 1.4;
        const ringOuter = r * 2.2;
        // Semi-transparent ring behind planet
        ctx.save();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = `rgba(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0},0.3)`;
        ctx.lineWidth = Math.max(1.5, r * 0.35);
        ctx.beginPath();
        ctx.ellipse(screen.x, screen.y, (ringInner + ringOuter) / 2, (ringInner + ringOuter) / 6, rotation, 0, Math.PI * 2);
        ctx.stroke();
        // Outer thin ring
        ctx.strokeStyle = `rgba(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0},0.15)`;
        ctx.lineWidth = Math.max(0.5, r * 0.1);
        ctx.beginPath();
        ctx.ellipse(screen.x, screen.y, ringOuter * 1.1, ringOuter * 0.3, rotation, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    }

    _renderMoon(ctx, screen, moon, state, time) {
      const r = moon.scale * 0.8 * this._perspScale(moon);
      if (r < 0.35) return;
      if (this.visuals) {
        const lightAngle = this._lightScreen ? Math.atan2(this._lightScreen.y - screen.y, this._lightScreen.x - screen.x) : -Math.PI / 2;
        this.visuals.drawMoon(ctx, screen.x, screen.y, r, moon.color, lightAngle, state.sparkle);
        return;
      }
      const c = moon.color;
      if (r < 0.3) return;

      ctx.save();

      // Sparkle (if recently modified)
      if (moon.sparkle && state.sparkle > 0.3) {
        ctx.shadowColor = `rgba(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0},${state.sparkle * 0.5})`;
        ctx.shadowBlur = this._shadow(r * 4);
      }

      ctx.fillStyle = `rgb(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0})`;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _renderBlackHole(ctx, screen, bh, state, time) {
      const r = (state.eventHorizonScale || bh.scale) * this._perspScale(bh);
      if (r < 1) return;
      if (this.visuals) {
        this.visuals.drawBlackHole(ctx, screen.x, screen.y, r, time, state.lensing || 0);
        return;
      }
      if (r < 2) return;

      // Gravitational lensing ring
      for (let i = 3; i >= 0; i--) {
        const ringR = r + i * 2;
        const alpha = 0.15 - i * 0.03;
        ctx.save();
        ctx.strokeStyle = `rgba(100,100,200,${alpha})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, ringR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Event horizon (black disk)
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.8)";
      ctx.shadowBlur = this._shadow(r * 2);
      ctx.fillStyle = "#000";
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, r * 0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Accretion disk glow
      const grad = ctx.createRadialGradient(screen.x, screen.y, r * 0.5, screen.x, screen.y, r * 2);
      grad.addColorStop(0, "rgba(255,100,50,0)");
      grad.addColorStop(0.3, `rgba(255,150,80,${0.05 + state.lensing * 0.05})`);
      grad.addColorStop(0.7, `rgba(100,100,255,${0.03 + state.lensing * 0.03})`);
      grad.addColorStop(1, "rgba(100,100,255,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, r * 2, 0, Math.PI * 2);
      ctx.fill();
    }

    _renderNebula(ctx, screen, nebula, state, time) {
      const r = nebula.scale * state.nebulaPulse * this._perspScale(nebula);
      if (r < 2) return;
      if (this.visuals) {
        this.visuals.drawNebula(ctx, screen.x, screen.y, r, nebula.color, nebula.alpha, time, nebula.id);
        return;
      }
      if (r < 2) return;
      const c = nebula.color;

      ctx.save();
      const grad = ctx.createRadialGradient(screen.x, screen.y, 0, screen.x, screen.y, r);
      grad.addColorStop(0, `rgba(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0},${nebula.alpha * 0.5})`);
      grad.addColorStop(0.4, `rgba(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0},${nebula.alpha * 0.2})`);
      grad.addColorStop(0.7, `rgba(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0},${nebula.alpha * 0.05})`);
      grad.addColorStop(1, `rgba(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0},0)`);
      ctx.fillStyle = grad;

      // Slightly irregular shape
      ctx.beginPath();
      const points = 8;
      for (let i = 0; i <= points; i++) {
        const angle = (i / points) * Math.PI * 2;
        const noise = 0.7 + Math.sin(angle * 3 + time) * 0.15 + Math.sin(angle * 5 + time * 0.5) * 0.1;
        const px = screen.x + Math.cos(angle) * r * noise;
        const py = screen.y + Math.sin(angle) * r * noise;
        i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    _renderParticleCloud(ctx, screen, cloud, state) {
      const r = cloud.scale * 0.3 * this._perspScale(cloud);
      if (r < 1) return;
      ctx.save();
      ctx.globalAlpha = cloud.alpha * 0.3;
      ctx.fillStyle = `rgba(100,100,150,${0.1})`;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _renderComet(ctx, screen, comet, state, time) {
      const alpha = state.alpha;
      const r = state.scale * 0.5 * this._perspScale(comet);
      if (this.visuals && alpha > 0 && r > 0.4) {
        const tailLen = (comet.tailLength || 20) * (1 - alpha);
        const tailDx = comet.velocity ? -(comet.velocity[0] * tailLen) : tailLen;
        const tailDy = comet.velocity ? (comet.velocity[1] * tailLen) : 0;
        this.visuals.drawComet(ctx, screen.x, screen.y, r, alpha, tailDx, tailDy);
        return;
      }
      if (alpha <= 0 || r < 0.4) return;

      ctx.save();
      ctx.globalAlpha = alpha;

      // Tail
      const tailLen = (comet.tailLength || 20) * (1 - alpha);
      ctx.strokeStyle = `rgba(255,255,255,${alpha * 0.3})`;
      ctx.lineWidth = Math.max(1, r);
      ctx.beginPath();
      ctx.moveTo(screen.x, screen.y);

      // Tail points away from comet velocity
      if (comet.velocity) {
        ctx.lineTo(screen.x - comet.velocity[0] * tailLen, screen.y + comet.velocity[1] * tailLen);
      } else {
        ctx.lineTo(screen.x + tailLen, screen.y);
      }
      ctx.stroke();

      // Head
      ctx.shadowColor = `rgba(255,255,255,${alpha * 0.5})`;
      ctx.shadowBlur = this._shadow(r * 4);
      ctx.fillStyle = `rgba(255,255,255,${alpha})`;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _renderDiamond(ctx, screen, diamond, state, time) {
      const r = diamond.scale * (0.8 + state.shimmer * 0.2) * this._perspScale(diamond);
      if (r < 0.5) return;
      const c = diamond.color;

      ctx.save();
      // Strong glow
      ctx.shadowColor = `rgba(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0},${0.5 + state.shimmer * 0.3})`;
      ctx.shadowBlur = this._shadow(r * 8);

      // Diamond shape
      ctx.fillStyle = `rgb(${c[0]*255|0},${c[1]*255|0},${c[2]*255|0})`;
      ctx.beginPath();
      ctx.moveTo(screen.x, screen.y - r);
      ctx.lineTo(screen.x + r * 0.7, screen.y);
      ctx.lineTo(screen.x, screen.y + r);
      ctx.lineTo(screen.x - r * 0.7, screen.y);
      ctx.closePath();
      ctx.fill();

      // Inner sparkle
      ctx.fillStyle = `rgba(255,255,255,${0.3 + state.shimmer * 0.4})`;
      ctx.beginPath();
      ctx.arc(screen.x - r * 0.15, screen.y - r * 0.15, r * 0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _renderSatellite(ctx, screen, sat, state, time) {
      const r = sat.scale * 0.4 * this._perspScale(sat);
      if (r < 0.3) return;
      ctx.save();
      ctx.globalAlpha = sat.alpha;
      ctx.fillStyle = `rgba(150,150,200,${sat.alpha})`;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _renderMeteor(ctx, screen, meteor, state) {
      const alpha = state.alpha;
      if (alpha <= 0) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = `rgba(255,200,100,${alpha})`;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _renderCluster(ctx, screen, cluster, state) {
      const r = cluster.scale * this._perspScale(cluster);
      if (r < 1) return;
      ctx.save();
      ctx.globalAlpha = cluster.alpha || 0.6;
      ctx.fillStyle = `rgba(${cluster.color[0]*255|0},${cluster.color[1]*255|0},${cluster.color[2]*255|0},${cluster.alpha || 0.6})`;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, r, 0, Math.PI * 2);
      ctx.fill();

      // Count badge for very large clusters
      if (cluster.data && cluster.data.count > 1000) {
        ctx.fillStyle = "rgba(255,255,255,0.5)";
        ctx.font = "9px monospace";
        ctx.textAlign = "center";
        ctx.fillText(`~${(cluster.data.count / 1000).toFixed(0)}k`, screen.x, screen.y + 3);
      }
      ctx.restore();
    }

    _renderCustomBody(ctx, screen, obj, state, time) {
      const typeDef = this.customBodyTypes.get(obj.type);
      if (typeDef && typeDef.render) {
        typeDef.render(ctx, obj, this.camera);
      } else {
        // Fallback: generic dot
        ctx.save();
        ctx.fillStyle = `rgba(${obj.color[0]*255|0},${obj.color[1]*255|0},${obj.color[2]*255|0},${obj.alpha || 0.5})`;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // ── Background Stars ───────────────────────────────────────

    _generateBackground() {
      this.backgroundStars = [];
      const count = CFG.galaxy.particleCount;
      for (let i = 0; i < count; i++) {
        this.backgroundStars.push({
          x: (Math.random() - 0.5) * 2,
          y: (Math.random() - 0.5) * 2,
          size: 0.3 + Math.random() * 1.2,
          alpha: 0.2 + Math.random() * 0.6,
          twinklePhase: Math.random() * Math.PI * 2,
          twinkleSpeed: 0.5 + Math.random() * 2,
        });
      }
    }

    _renderBackgroundStars(ctx, time) {
      const w = this.canvas.width;
      const h = this.canvas.height;

      for (const star of this.backgroundStars) {
        const twinkle = Math.sin(time * star.twinkleSpeed + star.twinklePhase) * 0.3 + 0.7;
        const sx = star.x * w;
        const sy = star.y * h;
        const alpha = star.alpha * twinkle;

        ctx.fillStyle = `rgba(200,200,255,${alpha})`;
        ctx.beginPath();
        ctx.arc(sx, sy, star.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // ── Visibility & Culling ──────────────────────────────────

    _updateVisibleObjects() {
      // Simple distance culling
      const cam = this.camera;
      for (const obj of this.objects) {
        if (!obj || !obj.position) continue;
        const dx = obj.position[0] - cam.position[0];
        const dy = obj.position[1] - cam.position[1];
        const dz = obj.position[2] - cam.position[2];
        const dist = Math.sqrt(dx*dx + dy*dy + dz*dz);
        obj._distance = dist;

        // Hide objects too far away. Deliberately no tight distance
        // culling: with perspective sizing, far bodies shrink to a few
        // pixels and skip drawing via their radius guards — hiding them
        // would pop the whole galaxy out during the intro zoom.
        if (dist > CFG.camera.far * 0.95) {
          obj._visible = false;
        } else {
          obj._visible = true;
        }
      }
    }

_getVisibleObjects() {
       return this.objects.filter(o => o.active && o._visible !== false);
     }

     /** Rings only for the 10 largest planets — keeps the view readable. */
    _assignRings() {
      const planets = (this.objects || []).filter((o) => o && o.type === "planet");
      planets.sort((a, b) => (b.scale || 0) - (a.scale || 0));
      for (let i = 0; i < planets.length; i++) planets[i].hasRing = i < 10;
    }

    /** Extent of the galaxy for dust/depth scaling */
     _galaxyExtent() {
       if (this._extent > 0) return this._extent;
       let max = 400;
       for (const o of (this.objects || [])) {
         if (o && o.position) {
           const d = Math.hypot(o.position[0], o.position[1], o.position[2]);
           if (d > max) max = d;
         }
       }
       this._extent = max * 1.15;
       return this._extent;
     }

     // ── Interaction Helpers ────────────────────────────────────

    _handleClick(x, y) {
      const nearest = this._pickObject(x, y);
      if (!nearest) {
        // Clicked empty space: stay put, release the follow lock.
        this._clearFollow();
        return;
      }

      this.selectedObject = nearest;
      this._onObjectSelected(nearest);

      // Single click on a folder opens it in place: its subfolders become
      // planets and its files become moons. Clicking it again collapses it.
      if (this._isFolder(nearest)) {
        this._flyToObject(nearest);
        if (nearest._explodedChildren) this._collapseFolder(nearest);
        else if (!nearest._opening) this._explodeFolder(nearest);
        return;
      }

      // Files and other non-folder bodies: fly close and lock on for inspection.
      this._flyToObject(nearest);
      this._setFollow(nearest);
    }

    /** Fly the camera toward an object, stopping at a size-proportional
     *  distance. Never flies AWAY: if already closer than the focus distance,
     *  keep the distance and just re-aim. */
    _flyToObject(obj) {
      const target = (obj && obj.position) || this.camera.target;
      const focusDist = Math.min(
        Math.max(((obj && obj.scale) || 5) * 6, CFG.camera.minZoom),
        CFG.camera.maxZoom
      );
      const dir = [
        this.camera.position[0] - target[0],
        this.camera.position[1] - target[1],
        this.camera.position[2] - target[2],
      ];
      const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      const newDist = Math.min(len, focusDist);
      const flyPos = [
        target[0] + (dir[0] / len) * newDist,
        target[1] + (dir[1] / len) * newDist,
        target[2] + (dir[2] / len) * newDist,
      ];
      // Latest click wins: drop any in-flight transition before re-aiming.
      if (this.animation && typeof this.animation.cancelTransitions === "function") {
        this.animation.cancelTransitions();
      }
      this.animation.flyTo(flyPos, [...target]);
    }

    /** True for bodies that can be drilled into (folders). */
    _isFolder(obj) {
      if (!obj) return false;
      if (obj.type === "planet") {
        // File bodies also map to "planet" but carry `data.type` (an extension
        // category); real folder planets carry `data.files` and no `data.type`.
        return !(obj.data && obj.data.type);
      }
      if (obj.type === "moon") return !!(obj.data && obj.data.isDir);
      if (obj.type === "blackHole") return true;
      return false;
    }

    // ── Folder drill-down (single click) ──────────────────────

    /** Shared screen-space picking. Returns nearest object within radius or null. */
    _pickObject(x, y, radiusFn) {
      const visible = this._getVisibleObjects();
      let nearest = null;
      let nearestDist = Infinity;
      for (const obj of visible) {
        if (obj._screenX === undefined) continue;
        const dx = obj._screenX - x;
        const dy = obj._screenY - y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const hitRadius = radiusFn ? radiusFn(obj) : Math.max((obj.scale || 5) * 3, 10);
        if (dist < hitRadius && dist < nearestDist) {
          nearest = obj;
          nearestDist = dist;
        }
      }
      return nearest;
    }

    /** Second click on an already-open folder: remove its exploded children. */
    _collapseFolder(obj) {
      const kids = obj._explodedChildren || [];
      obj._explodedChildren = null;
      if (!kids.length) return;
      const gone = new Set(kids);
      this.objects = this.objects.filter((o) => !gone.has(o));
      this._exploding = this._exploding.filter((o) => !gone.has(o));
      if (this.selectedObject && gone.has(this.selectedObject)) this.selectedObject = null;
      if (this.followTarget && gone.has(this.followTarget)) this._clearFollow();
      this._rebuildSpatialIndex();
    }

    /** Open a folder (single click): particle burst + show its contents —
     *  subfolders as planets, files as moons — flying outward and settling
     *  into orbit around the folder. */
    _explodeFolder(obj) {
      const self = this;
      // Release any camera/selection freeze so the galaxy stays alive while
      // the folder bursts open. The camera flies to the folder and stays put.
      this._clearFollow();
      this.selectedObject = obj;
      // Mark the folder as opening so a rapid second click can't fire a
      // duplicate async load (the children resolve a moment later).
      obj._opening = true;

      const burstColor = Array.isArray(obj.color) ? obj.color : [0.5, 0.8, 1];
      if (this.effects && typeof this.effects.particleBurst === "function") {
        try { this.effects.particleBurst(obj.position, burstColor, 90); } catch (_) { /* cosmetic effect only */ }
      }

      const folderPath = this._contextObjPath(obj);
      const folderName = obj.name || folderPath.split(/[/\\]/).pop() || "";
      const toast = function (msg, type) {
        if (window.showToast) { try { window.showToast(msg, type || "info"); } catch (_) { /* toast is advisory */ } }
      };

      function unwrap(res) {
        if (res && typeof res === "object" && "data" in res) return res.data;
        return res;
      }
      function norm(p) {
        // Tolerate Win32 extended-device prefixes (\\?\C:\...) and case.
        return String(p || "")
          .replace(/\\\\\?\\|\\\\\.\\/g, "")
          .replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
      }
      function invoke(cmd, args) {
        if (window.__TAURI__ && typeof window.__TAURI__.invoke === "function") {
          return window.__TAURI__.invoke(cmd, args);
        }
        return Promise.reject(new Error("TAURI bridge unavailable"));
      }

      // Resolve the folder's arena index via name search + path matching,
      // then load its real children from the scan tree. Limit 300 (backend
      // max): common names like "lib" have dozens of prefix matches and the
      // exact folder would otherwise be cut off at the default limit.
      invoke("search_tree", { query: folderName, limit: 300 }).then(function (res) {
        const matches = unwrap(res) || [];
        const want = norm(folderPath);
        const wantSegs = want.split("/");
        let idx = -1;
        if (Array.isArray(matches)) {
          const dirs = matches.filter((m) => m && m.is_dir);
          // Tier 1: exact normalized path.
          for (const m of dirs) {
            if (norm(m.path) === want) { idx = m.idx; break; }
          }
          // Tier 2: longest trailing-segment match (tolerates root-form
          // drift between scan payload and tree paths). Needs ≥2 segments
          // ("diskraptor/lib") so a bare "lib" never opens the wrong folder.
          if (idx < 0 && wantSegs.length >= 2) {
            let best = null;
            let bestScore = 1;
            for (const m of dirs) {
              const segs = norm(m.path).split("/");
              let s = 0;
              while (s < segs.length && s < wantSegs.length &&
                     segs[segs.length - 1 - s] === wantSegs[wantSegs.length - 1 - s]) s++;
              if (s > bestScore) { bestScore = s; best = m; }
              else if (s === bestScore && s > 1) { best = null; } // tie: ambiguous
            }
            if (best && bestScore >= 2) idx = best.idx;
          }
          // Tier 3: unique directory among the matches.
          if (idx < 0 && dirs.length === 1) idx = dirs[0].idx;
        }
        if (idx < 0) {
          toast("Could not find folder in scan tree: " + folderName, "error");
          return null;
        }
        return invoke("get_children", { nodeIndex: idx }).then(function (cres) {
          return unwrap(cres) || [];
        });
      }).then(function (children) {
        if (!children) return; // error already toasted
        if (!Array.isArray(children) || !children.length) {
          toast("Folder is empty: " + folderName, "info");
          return;
        }
        // Cap the burst: the largest entries carry the picture.
        const top = children
          .slice()
          .sort((a, b) => (b.size || 0) - (a.size || 0))
          .slice(0, 36);
        const origin = [obj.position[0], obj.position[1], obj.position[2]];
        const baseR = Math.max((obj.scale || 6) * 2.4, 12);
        const now = (typeof performance !== "undefined" && performance.now()) || Date.now();
        const kids = [];
        for (let i = 0; i < top.length; i++) {
          const c = top[i];
          const isDir = c.node_type === 0 || c.node_type === "Directory";
          const nm = c.name || ("item-" + i);
          // Random outward direction (sphere), slightly flattened.
          const th = Math.random() * Math.PI * 2;
          const ph = Math.acos(2 * Math.random() - 1);
          const dir = [
            Math.sin(ph) * Math.cos(th),
            Math.cos(ph) * 0.45,
            Math.sin(ph) * Math.sin(th),
          ];
          const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
          const ringR = baseR + (i % 4) * (baseR * 0.28);
          const kid = {
            type: isDir ? "planet" : "moon",
            id: "burst-" + Date.now().toString(36) + "-" + i,
            name: nm,
            path: folderPath.replace(/\/+$/, "") + "/" + nm,
            position: [origin[0], origin[1], origin[2]],
            scale: Math.max(1.2, Math.min(4.5, 1.2 + Math.log10((c.size || 1) + 1) * 0.55)),
            color: isDir ? [1.0, 0.75, 0.3] : [0.55, 0.8, 1.0],
            glow: 0.4,
            alpha: 1,
            active: true,
            _visible: true,
            sparkle: !isDir,
            hasRing: false, // small sub-folders stay clean: no Saturn rings
            orbitSpeed: 0.002 + Math.random() * 0.002,
            data: { size: c.size || 0, isDir: isDir, explodedFrom: folderPath },
            lodLevel: 0,
            // Explosion flight; converted to a regular orbit on arrival.
            _explode: {
              parent: obj,
              dir: [dir[0] / dl, dir[1] / dl, dir[2] / dl],
              dist: ringR,
              angle: Math.random() * Math.PI * 2,
              t0: now + i * 18,
              dur: 1300,
            },
          };
          kid._currentScale = 0.1;
          kids.push(kid);
        }
        for (const k of kids) {
          self.objects.push(k);
          try { self.spatialIndex.insert(k); } catch (_) { /* a bad node must not abort the explode */ }
          self._exploding.push(k);
        }
        obj._explodedChildren = kids;
        toast("Opened " + folderName + ": " + kids.length + " items" +
          (children.length > kids.length ? " (largest of " + children.length + ")" : ""), "success");
      }).catch(function (e) {
        toast("Could not open folder: " + (e && e.message ? e.message : e), "error");
      }).finally(function () {
        obj._opening = false;
      });
    }

    /** Advance folder-explosion flights. Runs every frame, independent of the
     *  (possibly paused) animation engine so the burst always plays. */
    _updateExplosions(now) {
      if (!this._exploding.length) return;
      const still = [];
      for (const o of this._exploding) {
        const ex = o._explode;
        if (!ex || o.active === false) continue;
        const parent = ex.parent;
        const px = parent && parent.position ? parent.position[0] : 0;
        const py = parent && parent.position ? parent.position[1] : 0;
        const pz = parent && parent.position ? parent.position[2] : 0;
        let t = (now - ex.t0) / ex.dur;
        if (t < 0) { still.push(o); continue; }
        if (t > 1) t = 1;
        // Ease-out cubic: fast burst, soft landing on the orbit.
        const e = 1 - Math.pow(1 - t, 3);
        o.position[0] = px + ex.dir[0] * ex.dist * e;
        o.position[1] = py + ex.dir[1] * ex.dist * e;
        o.position[2] = pz + ex.dir[2] * ex.dist * e;
        o._currentScale = (o.scale || 1) * (0.1 + 0.9 * e);
        if (t >= 1) {
          // Settle into orbit: live parent reference, like regular moons.
          o.parentPosition = parent ? parent.position : [px, py, pz];
          o.orbitRadius = ex.dist;
          o.orbitAngle = ex.angle;
          o._currentScale = undefined;
          delete o._explode;
        } else {
          still.push(o);
        }
      }
      this._exploding = still;
    }

    /** Rebuild the picking index after adding/removing objects. */
    _rebuildSpatialIndex() {
      if (!this.spatialIndex || typeof this.spatialIndex.clear !== "function") return;
      try {
        this.spatialIndex.clear();
        for (const o of this.objects) {
          if (o && o.position) this.spatialIndex.insert(o);
        }
      } catch (_) { /* spatial index is an optimization; rebuild is best-effort */ }
    }

    // (CameraMixin: _setFollow/_clearFollow/_updatePauseState/_updateFollow
    // live in galaxyview/camera.js)

    // ── Context menu (Info / Delete) ───────────────────────────

    _createContextMenu() {
      if (this._contextMenu) return;
      const menu = document.createElement("div");
      menu.id = "galaxy-context-menu";
      Object.assign(menu.style, {
        position: "fixed",
        display: "none",
        zIndex: 10000,
        background: "#161b22",
        border: "1px solid #30363d",
        borderRadius: "6px",
        padding: "4px 0",
        minWidth: "180px",
        boxShadow: "0 4px 12px rgba(0,0,0,0.5)",
      });
      this._contextMenu = menu;
      this._renderContextMenu();
      document.body.appendChild(menu);

      const style = document.createElement("style");
      style.textContent =
        ".gx-ctx-item{padding:7px 16px;font-size:13px;cursor:pointer;color:#e6edf3;}" +
        ".gx-ctx-item:hover{background:#30363d;}" +
        ".gx-ctx-sep{height:1px;background:#30363d;margin:4px 8px;}" +
        ".gx-ctx-del{color:#f85149;}";
      document.head.appendChild(style);

      menu.addEventListener("click", (e) => this._onContextMenuAction(e));
      // Named handlers so dispose() can remove the document listeners
      // (anonymous ones leaked one pair per GalaxyView instance).
      this._ctxDocClick = (e) => {
        if (!menu.contains(e.target) && e.target !== this.canvas) this._hideContextMenu();
      };
      this._ctxDocKey = (e) => {
        if (e.key === "Escape") this._hideContextMenu();
      };
      document.addEventListener("click", this._ctxDocClick);
      document.addEventListener("keydown", this._ctxDocKey);
    }

    // Translate menu labels on every open so they use the current locale even
    // when the locale files finished loading after the menu was created.
    _renderContextMenu() {
      if (!this._contextMenu) return;
      const tr = window.t || function (s) { return s; };
      const gxt = function (key, fb) {
        const s = tr(key);
        return s === key ? fb : s;
      };
      this._contextMenu.innerHTML =
        '<div class="gx-ctx-item" data-action="info">\u2139\uFE0F ' + gxt("galaxy.info", "Info") + '</div>' +
        '<div class="gx-ctx-item" data-action="open">\u{1F4C2} ' + gxt("action.explorer", "Open in Explorer") + '</div>' +
        '<div class="gx-ctx-sep"></div>' +
        '<div class="gx-ctx-item gx-ctx-del" data-action="delete">\u{1F5D1}\uFE0F ' + gxt("action.move_to_trash", "Move to Trash") + '</div>';
    }

    _handleContextMenu(x, y) {
      // Hit-test like hover: fixed generous radius so tiny planets are reachable
      const visible = this._getVisibleObjects();
      let nearest = null;
      let nearestDist = 30;
      for (const obj of visible) {
        if (obj._screenX === undefined) continue;
        const dx = obj._screenX - x;
        const dy = obj._screenY - y;
        const dist = Math.sqrt(dx*dx + dy*dy);
        if (dist < 30 && dist < nearestDist) {
          nearest = obj;
          nearestDist = dist;
        }
      }
      if (!nearest) {
        this._hideContextMenu();
        return;
      }
      this.selectedObject = nearest;
      this._showContextMenu(x, y, nearest);
    }

    _showContextMenu(x, y, obj) {
      const menu = this._contextMenu;
      if (!menu) return;
      menu._obj = obj;
      this._renderContextMenu();
      menu.style.display = "block";
      const mw = menu.offsetWidth;
      const mh = menu.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = x;
      if (left + mw > vw - 8) left = vw - mw - 8;
      let top = y;
      if (top + mh > vh - 8) top = vh - mh - 8;
      menu.style.left = Math.max(0, left) + "px";
      menu.style.top = Math.max(0, top) + "px";
    }

    _hideContextMenu() {
      if (this._contextMenu) this._contextMenu.style.display = "none";
    }

    _contextObjPath(obj) {
      if (!obj) return "";
      if (typeof obj.path === "string" && obj.path) return obj.path;
      if (obj.data && typeof obj.data.path === "string" && obj.data.path) return obj.data.path;
      return "";
    }

    _onContextMenuAction(e) {
      const item = e.target.closest(".gx-ctx-item");
      if (!item) return;
      const action = item.dataset.action;
      const menu = this._contextMenu;
      const obj = menu ? menu._obj : null;
      const path = this._contextObjPath(obj);
      const t = window.t;
      const gxt = function (key, fb) {
        const s = t(key);
        return s === key ? fb : s;
      };
      const sb = document.getElementById("tree-status") || document.querySelector(".status-bar");

      switch (action) {
        case "info":
          this._showInfoDialog(obj);
          break;
        case "open":
          if (path) window.__TAURI__.invoke("open_explorer", { path }).catch(() => {});
          break;
case "delete": {
           if (!path) {
             const noPathMsg = gxt("galaxy.delete_no_path", "Kein Pfad für dieses Objekt — nichts zu löschen.");
             if (sb) sb.textContent = noPathMsg;
             if (window.showToast) window.showToast(noPathMsg, "error");
             break;
           }
           const self = this;
           const failMsg = function (reason) {
             const msg = gxt("galaxy.delete_failed", "Löschen fehlgeschlagen") + ": " + reason + " (" + path + ")";
             if (sb) sb.textContent = msg;
             if (window.showToast) window.showToast(msg, "error");
             else console.error("[GalaxyView]", msg);
           };
           const objSize = Number((obj && obj.data && obj.data.size) || (obj && obj.size) || 0);
           const isFolder = !!(obj && obj.type === "planet");
           const objFiles = isFolder ? Number((obj.data && obj.data.files) || 0) : 1;
           const objDirs = isFolder ? 1 : 0;
           window.__TAURI__.invoke("delete_path", { path }).then(function (res) {
               if (res && res.success !== false) {
                 self.objects = self.objects.filter((o) => o !== obj);
                 if (self.selectedObject === obj) self.selectedObject = null;
                 if (self.followTarget === obj) self._clearFollow();
                 if (window.app && typeof window.app.applyStatsDelta === "function") {
                   window.app.applyStatsDelta([path], { files: objFiles, dirs: objDirs, bytes: objSize }, {
                     status: t("status.moved_to_trash").replace("{name}", path),
                   });
                 }
                 if (sb) sb.textContent = t("status.moved_to_trash").replace("{name}", path);
              } else {
                failMsg((res && res.error) || "Unbekannter Fehler");
              }
             }).catch(function (err) {
               failMsg((err && (err.message || err)) || "Unbekannter Fehler");
             });
           break;
         }
      }
      this._hideContextMenu();
    }

    _showInfoDialog(obj) {
      if (!obj) return;
      const path = this._contextObjPath(obj);
      const size = (obj.data && obj.data.size) || obj.size || 0;
      const files = (obj.data && (obj.data.files || obj.data.totalFiles)) || 0;
      const name = obj.name || path.split(/[/\\]/).pop() || obj.type || "?";
      const typeLabel = String(obj.type || "").replace(/^[a-z]/, function (c) { return c.toUpperCase(); });

      const lines = [
        name + "  (" + typeLabel + ")",
        "",
        size > 0 ? "Size: " + this._fmtSize(size) : "Size: —",
        files > 0 ? "Files: " + files.toLocaleString() : "",
        path ? "Path: " + path : "",
      ].filter(function (l) { return l !== ""; });

      window.alertDialog(lines.join("\n")).catch(function () {});
    }

    _escHtml(s) {
      return String(s == null ? "" : s)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }

    _handleHover(x, y) {
      const visible = this._getVisibleObjects();
      let nearest = null;
      // Fixed larger hit radius: 30px regardless of object scale
      let nearestDist = 30;

      for (const obj of visible) {
        if (obj._screenX === undefined) continue;
        const dx = obj._screenX - x;
        const dy = obj._screenY - y;
        const dist = Math.sqrt(dx*dx + dy*dy);
        // Use a fixed, generous hit radius — makes tiny planets hoverable
        const hitRadius = 30;
        if (dist < hitRadius && dist < nearestDist) {
          nearest = obj;
          nearestDist = dist;
        }
      }

      // Hovering pauses object motion (respects an active selection freeze).
      this.hoveredObject = nearest;
      this._updatePauseState();
      this.canvas.style.cursor = nearest ? "pointer" : "grab";
    }

    _renderHoverLabel(ctx) {
      if (!this.hoveredObject || !CFG.interaction.hoverMetadata) return;

      const obj = this.hoveredObject;
      const sx = obj._screenX || 0;
      const sy = (obj._screenY || 0) - Math.max((obj.scale || 5) + 10, 15);

      const label = this._getMetadata(obj);
      if (!label) return;

      ctx.save();
      ctx.font = "11px system-ui, sans-serif";
      const metrics = ctx.measureText(label);
      const pw = metrics.width + 12;
      const ph = 22;

      ctx.fillStyle = "rgba(10,10,30,0.8)";
      ctx.beginPath();
      ctx.roundRect(sx - pw/2, sy - ph/2, pw, ph, 4);
      ctx.fill();

      ctx.strokeStyle = "rgba(100,100,200,0.3)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(sx - pw/2, sy - ph/2, pw, ph, 4);
      ctx.stroke();

      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, sx, sy);
      ctx.restore();
    }

    _getMetadata(obj) {
      if (!obj) return "";
      switch (obj.type) {
        case "star":
          return obj.name + " ★ " + (obj.data?.totalFiles?.toLocaleString() || "") + " files";
        case "planet": {
          const pSize = this._fmtSize(obj.data?.size || 0);
          // Files are mapped to small planets and carry `type` but no folder
          // file-count; never label a single file with "0 files".
          if (obj.data && obj.data.type) return obj.name + " · " + pSize;
          const pFiles = obj.data?.files || 0;
          return obj.name + " · " + pSize + (pFiles > 0 ? " · " + pFiles.toLocaleString() + " files" : "");
        }
        case "moon":
          return (obj.name || "").substring(0, 30) + " · " + this._fmtSize(obj.data?.size || 0);
        case "blackHole":
          return "🕳 " + obj.name + " · " + this._fmtSize(obj.data?.size || 0);
        case "nebula":
          return "🌌 " + (obj.dominantType || "Mixed") + " nebula · " + (obj.data?.fileCount || 0) + " files";
        case "diamond":
          return "💎 " + (obj.name || "") + " · " + this._fmtSize(obj.data?.size || 0);
        case "comet":
          return "☄ " + (obj.name || "") + " · recent";
        default:
          return obj.name || obj.type || "";
      }
    }

    _onObjectSelected(obj) {
      if (!obj) return;
      const event = new CustomEvent("galaxyview:selected", {
        detail: { object: obj },
        bubbles: true,
      });
      this.container.dispatchEvent(event);
    }

    _updateFpsDisplay() {
      const el = document.getElementById("g-fps-display");
      if (el) el.textContent = window.t("galaxy.fps").replace("{n}", this.fps);
    }

    // ── Lifecycle ─────────────────────────────────────────────

    show() {
      this.active = true;
      this.container.style.display = "flex";
      this.container.style.position = "fixed";
      this.container.style.top = "0";
      this.container.style.left = "0";
      this.container.style.width = "100vw";
      this.container.style.height = "100vh";
      this.container.style.zIndex = "9999";
      this.container.style.background = "#112233";
      this._resize();
      if (this.objects.length > 0) {
        this._startRenderLoop();
        // Slow cinematic zoom into the planets on every open.
        this._playOpenZoom();
      }
      // Don't hide main-layout - galaxy overlays on top with z-index
      // Just hide the toolbar for clean view
      const toolbar = document.getElementById("toolbar");
      if (toolbar) toolbar.style.display = "none";
      // Escape key to close
      this._escHandler = (e) => { if (e.key === "Escape") this.hide(); };
      document.addEventListener("keydown", this._escHandler);
    }

    hide() {
      this.active = false;
      if (this.animation && typeof this.animation.cancelTransitions === "function") {
        this.animation.cancelTransitions();
      }
      this.hoveredObject = null;
      this._clearFollow();
      // The RAF loop stops scheduling itself while inactive. Reset the flag so
      // a later show() can start a fresh loop instead of finding it "running".
      this._renderLoopRunning = false;
      this.container.style.display = "none";
      this.container.style.position = "";
      this.container.style.top = "";
      this.container.style.left = "";
      this.container.style.width = "";
      this.container.style.height = "";
      this.container.style.zIndex = "";
      this.container.style.background = "";
      // Restore toolbar
      const toolbar = document.getElementById("toolbar");
      if (toolbar) toolbar.style.display = "";
      // Remove Escape handler
      if (this._escHandler) {
        document.removeEventListener("keydown", this._escHandler);
        this._escHandler = null;
      }
      this._hideContextMenu();
    }

    /** Format bytes */
    _fmtSize(bytes) {
      return window.fmtSize(bytes);
    }

    dispose() {
      this.active = false;
      if (this._rafId != null) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
      if (this._ctxDocClick) document.removeEventListener("click", this._ctxDocClick);
      if (this._ctxDocKey) document.removeEventListener("keydown", this._ctxDocKey);
      this._ctxDocClick = null;
      this._ctxDocKey = null;
      this._clearFollow();
      if (this._resizeHandler) window.removeEventListener("resize", this._resizeHandler);
      if (this._followWheelHandler && this.canvas) this.canvas.removeEventListener("wheel", this._followWheelHandler);
      if (this._followDownHandler && this.canvas) this.canvas.removeEventListener("mousedown", this._followDownHandler);
      this._followWheelHandler = null;
      this._followDownHandler = null;
      if (this.effects) this.effects.dispose();
      if (this.animation) this.animation.dispose();
      if (this.interaction) this.interaction.dispose();
      if (this.lod) this.lod.dispose();
      if (this.timeline) this.timeline.dispose();
      if (this.insights) this.insights.dispose();
      if (this.liveScan) this.liveScan.dispose();
      if (this.pluginAPI) this.pluginAPI.dispose();
      if (this.canvas && this.canvas.parentElement) {
        this.canvas.parentElement.removeChild(this.canvas);
      }
      if (this._contextMenu && this._contextMenu.parentElement) {
        this._contextMenu.parentElement.removeChild(this._contextMenu);
      }
      this._contextMenu = null;
      this.objects = [];
      this._exploding = [];
      this.container.replaceChildren();
    }
  }

  // Camera fit/intro/projection/follow (galaxyview/camera.js) — mixed in
  // so galaxyview.js stays focused on scene setup + rendering.
  if (GV.CameraMixin) Object.assign(GalaxyView.prototype, GV.CameraMixin);

  window.GalaxyView = window.GalaxyView || {};
  window.GalaxyView.GalaxyView = GalaxyView;
})();
