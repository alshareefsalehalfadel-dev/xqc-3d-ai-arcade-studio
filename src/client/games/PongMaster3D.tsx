import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { createManagedEngine } from '../engine/Engine3D.ts';
import { createPingPongTableTexture, createWoodPlankTexture } from '../engine/textures.ts';
import { playSfx } from '../engine/sfx.ts';
import type { GameComponentProps } from './registry.ts';
import type { PongMasterMetadata } from '../../shared/types.ts';

const WIN_POINTS = 7;
const TABLE_Y = 0.78;
const TABLE_W = 1.92;
const TABLE_L = 3.32;
const HALF_W = TABLE_W / 2;
const HALF_L = TABLE_L / 2;
const BALL_R = 0.044;
const NET_H = 0.175;
const PADDLE_Z = HALF_L + 0.11;
const PADDLE_HALF_W = 0.25;
const GRAVITY = -9.4;

function buildPaddle(rubberHex: number): THREE.Group {
  const g = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: 0xb17b4e, roughness: 0.62 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: rubberHex, roughness: 0.45 });
  const backMat = new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.5 });

  const bladeCore = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.018, 22), woodMat);
  bladeCore.rotation.x = Math.PI / 2;
  bladeCore.scale.set(1.18, 1, 1.05);
  bladeCore.castShadow = true;

  const frontFace = new THREE.Mesh(new THREE.CylinderGeometry(0.176, 0.176, 0.008, 22), rubberMat);
  frontFace.rotation.x = Math.PI / 2;
  frontFace.scale.set(1.18, 1, 1.05);
  frontFace.position.z = -0.012;

  const backFace = new THREE.Mesh(new THREE.CylinderGeometry(0.176, 0.176, 0.008, 22), backMat);
  backFace.rotation.x = Math.PI / 2;
  backFace.scale.set(1.18, 1, 1.05);
  backFace.position.z = 0.012;

  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.22, 10), woodMat);
  handle.position.set(0, -0.24, 0.02);
  handle.rotation.x = -0.18;
  handle.castShadow = true;

  g.add(bladeCore, frontFace, backFace, handle);
  return g;
}

export function PongMaster3D({
  quality,
  muted,
  onRunComplete,
  onScoreChange,
  onFpsChange,
}: GameComponentProps<PongMasterMetadata>) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const qualityRef = useRef(quality);
  const mutedRef = useRef(muted);
  const onCompleteRef = useRef(onRunComplete);
  const onScoreRef = useRef(onScoreChange);
  const onFpsRef = useRef(onFpsChange);
  const engineQualityRef = useRef<((q: typeof quality) => void) | null>(null);

  const [playerPts, setPlayerPts] = useState(0);
  const [aiPts, setAiPts] = useState(0);
  const [rally, setRally] = useState(0);
  const [maxRally, setMaxRally] = useState(0);
  const [controlMode, setControlMode] = useState<PongMasterMetadata['controlMode']>('mouse');
  const [webcamActive, setWebcamActive] = useState(false);
  const [webcamMsg, setWebcamMsg] = useState<string>('Local motion only — zero upload');
  const [statusBanner, setStatusBanner] = useState<string>('First to 7 wins — spin curves the ball');
  const [ended, setEnded] = useState<'none' | 'win' | 'loss'>('none');
  const [restartToken, setRestartToken] = useState(0);

  const controlModeRef = useRef<PongMasterMetadata['controlMode']>('mouse');
  const targetPaddleXRef = useRef(0);
  const webcamActiveRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const prevLumaRef = useRef<Float32Array | null>(null);
  const touchSteerRef = useRef(0);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  useEffect(() => {
    onCompleteRef.current = onRunComplete;
  }, [onRunComplete]);
  useEffect(() => {
    onScoreRef.current = onScoreChange;
  }, [onScoreChange]);
  useEffect(() => {
    onFpsRef.current = onFpsChange;
  }, [onFpsChange]);
  useEffect(() => {
    qualityRef.current = quality;
    engineQualityRef.current?.(quality);
  }, [quality]);

  const stopWebcam = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => {
        track.stop();
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    prevLumaRef.current = null;
    webcamActiveRef.current = false;
    setWebcamActive(false);
    if (controlModeRef.current === 'webcam') {
      controlModeRef.current = 'mouse';
      setControlMode('mouse');
    }
  }, []);

  const toggleWebcam = useCallback(async () => {
    if (webcamActiveRef.current) {
      stopWebcam();
      setWebcamMsg('Local motion only — zero upload');
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setWebcamMsg('Webcam unavailable — using mouse/keys');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 160, height: 120 },
        audio: false,
      });
      streamRef.current = stream;
      const vid = videoRef.current;
      if (vid) {
        vid.srcObject = stream;
        await vid.play().catch(() => {});
      }
      prevLumaRef.current = null;
      webcamActiveRef.current = true;
      controlModeRef.current = 'webcam';
      setControlMode('webcam');
      setWebcamActive(true);
      setWebcamMsg('Local motion active — zero upload');
      playSfx('click', mutedRef.current);
    } catch {
      stopWebcam();
      setWebcamMsg('Camera denied — using mouse/keys');
    }
  }, [stopWebcam]);

  const handleRestart = useCallback(() => {
    setPlayerPts(0);
    setAiPts(0);
    setRally(0);
    setMaxRally(0);
    setEnded('none');
    setStatusBanner('First to 7 wins — spin curves the ball');
    setRestartToken((n) => n + 1);
  }, []);

  // Ensure webcam stops on component unmount
  useEffect(() => {
    return () => {
      stopWebcam();
    };
  }, [stopWebcam]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const engine = createManagedEngine(container, qualityRef.current);
    engineQualityRef.current = (tier) => engine.setQuality(tier);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xd8dde3);
    scene.fog = new THREE.Fog(0xd8dde3, 10, 28);

    // First-person player camera sitting slightly behind table edge
    const camera = new THREE.PerspectiveCamera(56, engine.width / engine.height, 0.08, 60);
    camera.position.set(0, TABLE_Y + 1.05, HALF_L + 1.56);
    camera.lookAt(0, TABLE_Y + 0.08, -0.45);

    // Bright architectural sports hall lighting
    const hemi = new THREE.HemisphereLight(0xf6f8fa, 0x6f685e, 1.05);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff4df, 1.45);
    sun.position.set(4.5, 8.2, 3.8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 22;
    const sd = 4.5;
    sun.shadow.camera.left = -sd;
    sun.shadow.camera.right = sd;
    sun.shadow.camera.top = sd;
    sun.shadow.camera.bottom = -sd;
    sun.shadow.bias = -0.0004;
    scene.add(sun);

    const rim = new THREE.DirectionalLight(0xaec6df, 0.52);
    rim.position.set(-4, 5, -5);
    scene.add(rim);

    // Textures
    const courtWood = createWoodPlankTexture(7, 7);
    const tableTex = createPingPongTableTexture();

    // Hall floor
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 18),
      new THREE.MeshStandardMaterial({
        map: courtWood.map,
        roughnessMap: courtWood.roughnessMap,
        bumpMap: courtWood.bumpMap,
        bumpScale: 0.03,
        color: 0xc8a47c,
        roughness: 0.65,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    // Architectural hall walls
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xcfd5dc, roughness: 0.9 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x3b4450, roughness: 0.6 });
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(16, 6.2, 0.4), wallMat);
    backWall.position.set(0, 3.1, -6.2);
    backWall.receiveShadow = true;
    scene.add(backWall);

    const sideWallL = new THREE.Mesh(new THREE.BoxGeometry(0.4, 6.2, 16), wallMat);
    sideWallL.position.set(-7.6, 3.1, 0);
    const sideWallR = new THREE.Mesh(new THREE.BoxGeometry(0.4, 6.2, 16), wallMat);
    sideWallR.position.set(7.6, 3.1, 0);
    scene.add(sideWallL, sideWallR);

    // Dado trim stripe on far wall for strong depth framing
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(15.2, 1.15, 0.44), trimMat);
    stripe.position.set(0, 0.6, -6.18);
    scene.add(stripe);

    // Overhead skylight rafters
    for (let rz = -4.5; rz <= 4.5; rz += 3) {
      const rafter = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.28, 0.26), trimMat);
      rafter.position.set(0, 5.4, rz);
      scene.add(rafter);
    }

    // Spectator benches
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x5c422f, roughness: 0.78 });
    for (const bx of [-4.4, 4.4]) {
      const bench = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.45, 4.4), benchMat);
      bench.position.set(bx, 0.225, -0.5);
      bench.castShadow = true;
      bench.receiveShadow = true;
      scene.add(bench);
    }

    // Tournament ping-pong table
    const tableGroup = new THREE.Group();
    const legMat = new THREE.MeshStandardMaterial({
      color: 0x2f3540,
      metalness: 0.55,
      roughness: 0.4,
    });
    const apronMat = new THREE.MeshStandardMaterial({ color: 0x22364a, roughness: 0.5 });

    const topSlab = new THREE.Mesh(
      new THREE.BoxGeometry(TABLE_W, 0.055, TABLE_L),
      new THREE.MeshStandardMaterial({
        map: tableTex,
        roughness: 0.34,
        metalness: 0.06,
      }),
    );
    topSlab.position.y = TABLE_Y - 0.0275;
    topSlab.castShadow = true;
    topSlab.receiveShadow = true;
    tableGroup.add(topSlab);

    const apron = new THREE.Mesh(new THREE.BoxGeometry(TABLE_W - 0.08, 0.09, TABLE_L - 0.08), apronMat);
    apron.position.y = TABLE_Y - 0.09;
    tableGroup.add(apron);

    for (const lx of [-HALF_W + 0.22, HALF_W - 0.22]) {
      for (const lz of [-HALF_L + 0.36, HALF_L - 0.36]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, TABLE_Y - 0.06, 0.08), legMat);
        leg.position.set(lx, (TABLE_Y - 0.06) / 2, lz);
        leg.castShadow = true;
        tableGroup.add(leg);
      }
    }

    // Raised net mesh + top tape + posts
    const netMat = new THREE.MeshStandardMaterial({
      color: 0x26313d,
      transparent: true,
      opacity: 0.58,
      roughness: 0.9,
      side: THREE.DoubleSide,
    });
    const netPanel = new THREE.Mesh(new THREE.PlaneGeometry(TABLE_W + 0.24, NET_H), netMat);
    netPanel.position.set(0, TABLE_Y + NET_H / 2, 0);
    tableGroup.add(netPanel);

    const netTape = new THREE.Mesh(
      new THREE.BoxGeometry(TABLE_W + 0.26, 0.022, 0.018),
      new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.5 }),
    );
    netTape.position.set(0, TABLE_Y + NET_H, 0);
    tableGroup.add(netTape);

    for (const px of [-HALF_W - 0.12, HALF_W + 0.12]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, NET_H + 0.05, 8), legMat);
      post.position.set(px, TABLE_Y + (NET_H + 0.02) / 2, 0);
      tableGroup.add(post);
    }

    scene.add(tableGroup);

    // Ball + dynamic table drop shadow
    const ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_R, 20, 20),
      new THREE.MeshStandardMaterial({ color: 0xf8f9fa, roughness: 0.22, metalness: 0.04 }),
    );
    ballMesh.castShadow = true;
    scene.add(ballMesh);

    const ballShadowMat = new THREE.MeshBasicMaterial({
      color: 0x101824,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const ballShadow = new THREE.Mesh(new THREE.CircleGeometry(BALL_R * 1.15, 20), ballShadowMat);
    ballShadow.rotation.x = -Math.PI / 2;
    ballShadow.position.y = TABLE_Y + 0.004;
    scene.add(ballShadow);

    // Pooled trail spheres (6 subtle ghost beads showing Magnus curve)
    const trailNodes: THREE.Mesh[] = [];
    const trailMatBase = new THREE.MeshBasicMaterial({
      color: 0xe3eef8,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    for (let i = 0; i < 6; i += 1) {
      const t = new THREE.Mesh(new THREE.SphereGeometry(BALL_R * (0.72 - i * 0.08), 10, 10), trailMatBase);
      t.visible = false;
      scene.add(t);
      trailNodes.push(t);
    }
    const trailHist: THREE.Vector3[] = [];

    // Paddles
    const playerPaddle = buildPaddle(0xc2433a);
    playerPaddle.position.set(0, TABLE_Y + 0.26, PADDLE_Z);
    scene.add(playerPaddle);

    const aiPaddle = buildPaddle(0x286794);
    aiPaddle.position.set(0, TABLE_Y + 0.26, -PADDLE_Z);
    scene.add(aiPaddle);

    // Simulation state
    let bx = 0;
    let by = TABLE_Y + 0.36;
    let bz = 0;
    let vx = 0;
    let vy = 0;
    let vz = 0;
    let spinY = 0; // Magnus lateral curve spin
    let spinX = 0; // Topspin dip
    let serveWait = 0.75;
    let serverIsPlayer = true;
    let playerX = 0;
    let prevPlayerX = 0;
    let playerSwing = 0;
    let aiX = 0;
    let aiPrevX = 0;
    let aiSwing = 0;
    let pScore = 0;
    let aScore = 0;
    let currentRally = 0;
    let bestRally = 0;
    let matchDone = false;
    let lastReportedFps = 0;

    const resetBall = (towardPlayer: boolean) => {
      bx = (Math.random() - 0.5) * 0.45;
      by = TABLE_Y + 0.42;
      bz = towardPlayer ? -HALF_L + 0.35 : HALF_L - 0.35;
      vx = (Math.random() - 0.5) * 0.85;
      vy = 1.65;
      vz = towardPlayer ? 3.25 : -3.25;
      spinY = (Math.random() - 0.5) * 1.1;
      spinX = 0.6;
      serveWait = 0.65;
      trailHist.length = 0;
    };

    const scorePoint = (forPlayer: boolean) => {
      if (forPlayer) {
        pScore += 1;
        setPlayerPts(pScore);
        playSfx('score', mutedRef.current);
        setStatusBanner('Point won!');
      } else {
        aScore += 1;
        setAiPts(aScore);
        playSfx('hit', mutedRef.current);
        setStatusBanner('Opponent scored — reset focus!');
      }
      currentRally = 0;
      setRally(0);

      const runningScore = pScore * 250 + bestRally * 40;
      onScoreRef.current?.(runningScore);

      if (pScore >= WIN_POINTS || aScore >= WIN_POINTS) {
        matchDone = true;
        stopWebcam();
        const won = pScore >= WIN_POINTS;
        const marginBonus = won ? Math.max(0, WIN_POINTS - aScore) * 120 : 0;
        const finalScore = pScore * 250 + bestRally * 40 + marginBonus;
        setEnded(won ? 'win' : 'loss');
        setStatusBanner(won ? 'Match victory!' : 'Match complete — rematch ready.');
        onScoreRef.current?.(finalScore);
        onCompleteRef.current(finalScore, {
          controlMode: controlModeRef.current,
          maxRally: bestRally,
          playerPoints: pScore,
          aiPoints: aScore,
        });
      } else {
        serverIsPlayer = !forPlayer;
        resetBall(serverIsPlayer);
      }
    };

    resetBall(true);

    // Input handling
    const keys = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      keys.add(e.code);
      if (e.code === 'KeyA' || e.code === 'KeyD' || e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        if (!webcamActiveRef.current && controlModeRef.current !== 'keyboard') {
          controlModeRef.current = 'keyboard';
          setControlMode('keyboard');
        }
      }
      if (e.code === 'KeyR') handleRestart();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
    };

    const canvas = engine.renderer.domElement;
    const applyPointerX = (clientX: number, isTouch: boolean) => {
      if (webcamActiveRef.current) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0) return;
      const norm = ((clientX - rect.left) / rect.width) * 2 - 1;
      targetPaddleXRef.current = THREE.MathUtils.clamp(norm * (HALF_W + 0.16), -HALF_W - 0.08, HALF_W + 0.08);
      const nextMode = isTouch ? 'touch' : 'mouse';
      if (controlModeRef.current !== nextMode) {
        controlModeRef.current = nextMode;
        setControlMode(nextMode);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      applyPointerX(e.clientX, e.pointerType === 'touch');
    };
    const onPointerDown = (e: PointerEvent) => {
      applyPointerX(e.clientX, e.pointerType === 'touch');
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerdown', onPointerDown);

    engine.onResize((w, h) => {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });

    // Helper for local-only webcam motion centroid
    const sampleWebcamMotion = () => {
      if (!webcamActiveRef.current) return;
      const vid = videoRef.current;
      const dc = diffCanvasRef.current;
      if (!vid || !dc || vid.readyState < 2) return;
      const w = 64;
      const h = 48;
      if (dc.width !== w || dc.height !== h) {
        dc.width = w;
        dc.height = h;
      }
      const ctx = dc.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(vid, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;
      const curr = new Float32Array(w * h);
      for (let i = 0; i < w * h; i += 1) {
        const idx = i * 4;
        curr[i] = (data[idx] ?? 0) * 0.299 + (data[idx + 1] ?? 0) * 0.587 + (data[idx + 2] ?? 0) * 0.114;
      }
      const prev = prevLumaRef.current;
      if (prev && prev.length === curr.length) {
        let sumX = 0;
        let sumW = 0;
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            const pIdx = y * w + x;
            const delta = Math.abs((curr[pIdx] ?? 0) - (prev[pIdx] ?? 0));
            if (delta > 18) {
              // Mirror horizontally so moving right moves paddle right
              const mx = 1 - x / w;
              sumX += mx * delta;
              sumW += delta;
            }
          }
        }
        if (sumW > 220) {
          const centroid = sumX / sumW; // 0..1
          const worldX = (centroid * 2 - 1) * (HALF_W + 0.16);
          targetPaddleXRef.current += (worldX - targetPaddleXRef.current) * 0.28;
        }
      }
      prevLumaRef.current = curr;
    };

    let rafId = 0;
    let lastNow = performance.now();
    let camTick = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min((now - lastNow) / 1000, 0.05);
      lastNow = now;

      if (!matchDone) {
        camTick += dt;
        if (camTick >= 0.06) {
          camTick = 0;
          sampleWebcamMotion();
        }

        // Keyboard / touch fallback steering
        let keySteer = touchSteerRef.current;
        if (keys.has('KeyA') || keys.has('ArrowLeft')) keySteer -= 1;
        if (keys.has('KeyD') || keys.has('ArrowRight')) keySteer += 1;
        if (Math.abs(keySteer) > 0.01) {
          targetPaddleXRef.current = THREE.MathUtils.clamp(
            targetPaddleXRef.current + keySteer * 2.8 * dt,
            -HALF_W - 0.1,
            HALF_W + 0.1,
          );
        }

        prevPlayerX = playerX;
        playerX += (targetPaddleXRef.current - playerX) * Math.min(1, dt * 16);
        const playerVx = (playerX - prevPlayerX) / Math.max(dt, 0.008);

        // AI tracking opponent paddle
        aiPrevX = aiX;
        const aiTargetX = vz < 0 ? THREE.MathUtils.clamp(bx, -HALF_W + 0.08, HALF_W - 0.08) : bx * 0.35;
        const aiMaxSpeed = 2.35;
        const aiDelta = THREE.MathUtils.clamp(aiTargetX - aiX, -aiMaxSpeed * dt, aiMaxSpeed * dt);
        aiX += aiDelta;
        const aiVx = (aiX - aiPrevX) / Math.max(dt, 0.008);

        if (serveWait > 0) {
          serveWait -= dt;
        } else {
          const prevZ = bz;

          // Magnus spin curve forces
          vx += spinY * 1.45 * dt;
          vy += (GRAVITY - spinX * 1.1) * dt;

          bx += vx * dt;
          by += vy * dt;
          bz += vz * dt;

          // Table surface bounce
          if (
            by - BALL_R <= TABLE_Y &&
            vy < 0 &&
            Math.abs(bx) <= HALF_W + BALL_R &&
            Math.abs(bz) <= HALF_L + BALL_R
          ) {
            by = TABLE_Y + BALL_R;
            vy = Math.max(1.4, -vy * 0.86);
            vz *= 1.0 + spinX * 0.04;
            vx += spinY * 0.18;
            spinY *= 0.84;
            playSfx('bounce', mutedRef.current);
          }

          // Net collision check (generous slight tape hop so rallies stay lively)
          if ((prevZ < 0 && bz >= 0) || (prevZ > 0 && bz <= 0)) {
            if (by < TABLE_Y + NET_H && Math.abs(bx) <= HALF_W + 0.1) {
              if (by > TABLE_Y + NET_H - 0.06) {
                vy = Math.max(vy, 1.8);
                vx *= 0.9;
                vz *= 0.82;
                playSfx('bounce', mutedRef.current);
              } else {
                // Hit net — point to receiving side
                scorePoint(vz < 0);
              }
            }
          }

          // Player paddle swept Z collision
          if (vz > 0 && prevZ <= PADDLE_Z && bz >= PADDLE_Z) {
            const dx = Math.abs(bx - playerX);
            const dy = by - (TABLE_Y + 0.28);
            if (dx <= PADDLE_HALF_W + BALL_R && dy >= -0.3 && dy <= 0.42) {
              bz = PADDLE_Z - BALL_R;
              const speedScale = Math.min(5.8, 3.6 + currentRally * 0.18);
              vz = -speedScale;
              vy = 2.6 + Math.max(0, (TABLE_Y + 0.28 - by) * 2.2);
              const offCenter = (bx - playerX) / PADDLE_HALF_W;
              vx = offCenter * 1.45 + THREE.MathUtils.clamp(playerVx * 0.32, -1.6, 1.6);
              spinY = THREE.MathUtils.clamp(playerVx * 1.05 + offCenter * 0.9, -4.5, 4.5);
              spinX = 1.25;
              playerSwing = 0.24;
              currentRally += 1;
              if (currentRally > bestRally) {
                bestRally = currentRally;
                setMaxRally(bestRally);
              }
              setRally(currentRally);
              playSfx('bounce', mutedRef.current);
            }
          }

          // AI paddle swept Z collision
          if (vz < 0 && prevZ >= -PADDLE_Z && bz <= -PADDLE_Z) {
            const dx = Math.abs(bx - aiX);
            if (dx <= PADDLE_HALF_W + BALL_R + 0.04) {
              bz = -PADDLE_Z + BALL_R;
              const speedScale = Math.min(5.6, 3.4 + currentRally * 0.16);
              vz = speedScale;
              vy = 2.55;
              vx = (bx - aiX) * 2.1 + (Math.random() - 0.5) * 0.95;
              spinY = THREE.MathUtils.clamp(aiVx * 0.65 + (Math.random() - 0.5) * 1.6, -3.2, 3.2);
              spinX = 0.8;
              aiSwing = 0.24;
              currentRally += 1;
              if (currentRally > bestRally) {
                bestRally = currentRally;
                setMaxRally(bestRally);
              }
              setRally(currentRally);
              playSfx('bounce', mutedRef.current);
            }
          }

          // Out of bounds scoring
          if (bz > HALF_L + 0.95 || by < 0.05) {
            scorePoint(bz < 0);
          } else if (bz < -HALF_L - 0.95) {
            scorePoint(true);
          } else if (Math.abs(bx) > HALF_W + 1.45) {
            scorePoint(vz < 0);
          }
        }
      }

      // Visual updates
      playerSwing = Math.max(0, playerSwing - dt * 1.8);
      aiSwing = Math.max(0, aiSwing - dt * 1.8);

      playerPaddle.position.set(playerX, TABLE_Y + 0.26, PADDLE_Z - playerSwing * 0.35);
      playerPaddle.rotation.z = THREE.MathUtils.clamp(-playerX * 0.18, -0.32, 0.32);
      playerPaddle.rotation.x = -0.22 - playerSwing * 1.4;

      aiPaddle.position.set(aiX, TABLE_Y + 0.26, -PADDLE_Z + aiSwing * 0.35);
      aiPaddle.rotation.z = THREE.MathUtils.clamp(aiX * 0.18, -0.32, 0.32);
      aiPaddle.rotation.x = 0.22 + aiSwing * 1.4;

      ballMesh.position.set(bx, by, bz);

      // Dynamic drop shadow on table
      const onTable = Math.abs(bx) <= HALF_W + 0.08 && Math.abs(bz) <= HALF_L + 0.08 && by >= TABLE_Y;
      ballShadow.visible = onTable;
      if (onTable) {
        const hAbove = Math.max(0, by - TABLE_Y);
        const sScale = THREE.MathUtils.clamp(1.15 - hAbove * 0.45, 0.42, 1.15);
        ballShadow.position.set(bx, TABLE_Y + 0.004, bz);
        ballShadow.scale.set(sScale, sScale, 1);
        ballShadowMat.opacity = THREE.MathUtils.clamp(0.45 - hAbove * 0.25, 0.12, 0.45);
      }

      // Subtle ball trail showing curved Magnus arc
      trailHist.unshift(ballMesh.position.clone());
      if (trailHist.length > trailNodes.length) trailHist.pop();
      for (let i = 0; i < trailNodes.length; i += 1) {
        const node = trailNodes[i];
        const pt = trailHist[i];
        if (!node) continue;
        if (pt && serveWait <= 0 && !matchDone) {
          node.visible = true;
          node.position.copy(pt);
        } else {
          node.visible = false;
        }
      }

      engine.renderer.render(scene, camera);

      const fps = engine.recordFrame(now);
      if (fps !== lastReportedFps) {
        lastReportedFps = fps;
        onFpsRef.current?.(fps);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerdown', onPointerDown);
      engineQualityRef.current = null;
      engine.dispose(scene, [], [courtWood.roughnessMap, courtWood.bumpMap, tableTex]);
    };
  }, [restartToken, handleRestart, stopWebcam]);

  return (
    <div className="game-root">
      <div className="game-toolbar">
        <div className="game-hud-row">
          <span className="game-badge">You {playerPts}</span>
          <span className="game-badge">AI {aiPts}</span>
          <span className="game-badge">Rally {rally}</span>
          <span className="game-badge">Best {maxRally}</span>
          <span className="game-badge">Mode {controlMode}</span>
        </div>

        <div className="game-hud-row">
          <button
            type="button"
            className={`game-chip ${webcamActive ? 'game-chip-active' : ''}`}
            onClick={() => {
              void toggleWebcam();
            }}
          >
            {webcamActive ? 'Stop Motion Cam' : 'Enable Motion Cam'}
          </button>
          <span className="webcam-note">{webcamMsg}</span>
          <button
            type="button"
            className="arcade-btn arcade-btn-ghost"
            onClick={handleRestart}
          >
            Rematch (R)
          </button>
        </div>
      </div>

      {/* Offscreen local-only motion tracking elements */}
      <video ref={videoRef} className="hidden-media" muted playsInline />
      <canvas ref={diffCanvasRef} className="hidden-media" />

      <div className="game-canvas-wrap">
        <div
          ref={hostRef}
          className="webgl-host"
          aria-label="Pong Master 3D viewport"
        />

        <div className="game-overlay">
          <div className="game-hud-row">
            <span className="game-badge">{statusBanner}</span>
          </div>

          {ended !== 'none' ? (
            <div className="game-end-card">
              <h3>{ended === 'win' ? 'Victory' : 'Match Complete'}</h3>
              <p>
                Final {playerPts} - {aiPts} · Max Rally {maxRally}
              </p>
              <button
                type="button"
                className="arcade-btn arcade-btn-primary"
                onClick={handleRestart}
              >
                Play Again
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="touch-controls" aria-label="Touch paddle controls">
        <div className="touch-dpad">
          <button
            type="button"
            className="touch-btn"
            onPointerDown={() => {
              touchSteerRef.current = -1;
              controlModeRef.current = 'touch';
              setControlMode('touch');
            }}
            onPointerUp={() => {
              touchSteerRef.current = 0;
            }}
            onPointerLeave={() => {
              touchSteerRef.current = 0;
            }}
          >
            Left
          </button>
          <button
            type="button"
            className="touch-btn"
            onPointerDown={() => {
              touchSteerRef.current = 1;
              controlModeRef.current = 'touch';
              setControlMode('touch');
            }}
            onPointerUp={() => {
              touchSteerRef.current = 0;
            }}
            onPointerLeave={() => {
              touchSteerRef.current = 0;
            }}
          >
            Right
          </button>
        </div>
      </div>
    </div>
  );
}
