import * as THREE from "three";
import { createEventBus } from "./events.js";
import { createWorldState, createQuestManager } from "./questManager.js";
import { createInputController } from "./input.js";
import { createJuice3D } from "./juice3d.js";

const appEl = document.getElementById("app");
const questHud = document.getElementById("quest-hud");
const reducedMotionInput = document.getElementById("reduced-motion");

// 1. Renderer, Scene & Camera Rig (rig follows player; camera child receives shake offset)
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
appEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x131722);

const cameraRig = new THREE.Group();
scene.add(cameraRig);

const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 100);
const baseCamLocalPos = new THREE.Vector3(0, 10.5, 9.5);
camera.position.copy(baseCamLocalPos);
camera.lookAt(0, 0, 0);
cameraRig.add(camera);

scene.add(new THREE.AmbientLight(0xffffff, 0.65));
const dirLight = new THREE.DirectionalLight(0xffffff, 0.95);
dirLight.position.set(6, 12, 8);
scene.add(dirLight);

// Ground Arena
const arenaBounds = 8.5;
const groundGeo = new THREE.PlaneGeometry(18, 18);
const groundMat = new THREE.MeshStandardMaterial({ color: 0x1d2433, roughness: 0.9 });
const groundMesh = new THREE.Mesh(groundGeo, groundMat);
groundMesh.rotation.x = -Math.PI / 2;
scene.add(groundMesh);

const gridHelper = new THREE.GridHelper(18, 18, 0x2f3952, 0x252d40);
gridHelper.position.y = 0.01;
scene.add(gridHelper);

// 2. Core Systems
const events = createEventBus();
const worldState = createWorldState();
const quests = createQuestManager(worldState, events);
const input = createInputController({
  joyZone: document.getElementById("joy-zone"),
  joyKnob: document.getElementById("joy-knob"),
  interactBtn: document.getElementById("interact-btn"),
});
const juice = createJuice3D(scene, events, () => reducedMotionInput.checked);

// 3. Simulation Entities (pure state) + Visual Meshes
const sim = {
  player: { x: -5, z: 0, radius: 0.55, speed: 6.2, invulnTimer: 0 },
  warden: { x: -5, z: -4, radius: 0.65 },
  beacon: { x: 5.5, z: 0, radius: 0.9 },
  hazard: { x: 0, z: 0, radius: 0.65, vz: 4.5, minZ: -5.5, maxZ: 5.5 },
  shards: [
    { id: 1, x: -1.8, z: -3.2, collected: false },
    { id: 2, x: 2.2, z: 3.6, collected: false },
    { id: 3, x: 3.0, z: -2.8, collected: false },
  ],
  rafId: 0,
  lastTime: performance.now(),
};

const playerGeo = new THREE.CylinderGeometry(0.45, 0.5, 1.1, 16);
const playerMat = new THREE.MeshStandardMaterial({ color: 0xf8f9fa });
const playerMesh = new THREE.Mesh(playerGeo, playerMat);
playerMesh.position.set(sim.player.x, 0.55, sim.player.z);
scene.add(playerMesh);

const wardenGeo = new THREE.ConeGeometry(0.6, 1.4, 16);
const wardenMat = new THREE.MeshStandardMaterial({ color: 0x4ea8de });
const wardenMesh = new THREE.Mesh(wardenGeo, wardenMat);
wardenMesh.position.set(sim.warden.x, 0.7, sim.warden.z);
scene.add(wardenMesh);

const beaconGeo = new THREE.CylinderGeometry(0.55, 0.85, 1.8, 8);
const beaconMat = new THREE.MeshStandardMaterial({ color: 0x5c677d, emissive: 0x000000 });
const beaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
beaconMesh.position.set(sim.beacon.x, 0.9, sim.beacon.z);
scene.add(beaconMesh);

const hazardGeo = new THREE.OctahedronGeometry(0.65);
const hazardMat = new THREE.MeshStandardMaterial({ color: 0xef476f, emissive: 0x3b0d19 });
const hazardMesh = new THREE.Mesh(hazardGeo, hazardMat);
hazardMesh.position.set(sim.hazard.x, 0.75, sim.hazard.z);
scene.add(hazardMesh);

const shardGeo = new THREE.OctahedronGeometry(0.35);
const shardMat = new THREE.MeshStandardMaterial({ color: 0xffd166, emissive: 0x4d3800 });
const shardMeshes = sim.shards.map((s) => {
  const m = new THREE.Mesh(shardGeo, shardMat);
  m.position.set(s.x, 0.6, s.z);
  scene.add(m);
  return m;
});

function syncHud() {
  questHud.textContent = quests.getStatusText();
  if (worldState.flags.beacon_lit) {
    beaconMat.color.setHex(0x06d6a0);
    beaconMat.emissive.setHex(0x035942);
  }
}

const unsubs = [
  events.on("quest:updated", syncHud),
  events.on("inventory:changed", syncHud),
  events.on("quest:completed", syncHud),
];

function distXZ(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function tryInteract() {
  if (distXZ(sim.player, sim.warden) <= sim.player.radius + sim.warden.radius + 0.9) {
    const res = quests.talkToWarden();
    if (res === "COMPLETED") {
      events.emit("quest:completed", { x: sim.beacon.x, z: sim.beacon.z });
    }
    return true;
  }
  if (distXZ(sim.player, sim.beacon) <= sim.player.radius + sim.beacon.radius + 0.9) {
    const res = quests.interactWithBeacon();
    if (res === "COMPLETED") {
      events.emit("quest:completed", { x: sim.beacon.x, z: sim.beacon.z });
    }
    return true;
  }
  return false;
}

function stepSimulation(dt) {
  if (sim.player.invulnTimer > 0) {
    sim.player.invulnTimer = Math.max(0, sim.player.invulnTimer - dt);
  }

  const move = input.getMoveVector();
  sim.player.x = THREE.MathUtils.clamp(
    sim.player.x + move.x * sim.player.speed * dt,
    -arenaBounds,
    arenaBounds
  );
  sim.player.z = THREE.MathUtils.clamp(
    sim.player.z + move.z * sim.player.speed * dt,
    -arenaBounds,
    arenaBounds
  );

  sim.hazard.z += sim.hazard.vz * dt;
  if (sim.hazard.z <= sim.hazard.minZ || sim.hazard.z >= sim.hazard.maxZ) {
    sim.hazard.vz *= -1;
  }

  for (let i = 0; i < sim.shards.length; i++) {
    const shard = sim.shards[i];
    if (!shard.collected && distXZ(sim.player, shard) <= sim.player.radius + 0.45) {
      shard.collected = true;
      shardMeshes[i].visible = false;
      quests.collectShard(1);
      events.emit("pickup:shard", {
        x: shard.x,
        z: shard.z,
        count: worldState.inventory.relic_shards,
      });
    }
  }

  if (
    sim.player.invulnTimer === 0 &&
    distXZ(sim.player, sim.hazard) <= sim.player.radius + sim.hazard.radius
  ) {
    sim.player.invulnTimer = 0.85;
    worldState.inventory.relic_shards = 0;
    events.emit("inventory:changed", { shards: 0 });
    events.emit("player:hit", { x: sim.player.x, z: sim.player.z });
  }

  if (input.consumeInteract(dt) && tryInteract()) {
    input.clearInteractBuffer();
  }
}

function syncVisuals(elapsedSec) {
  // Player mesh + squash/pop scale (simulation radius remains untouched)
  const scale = juice.getPlayerScale();
  playerMesh.position.set(sim.player.x, 0.55 * scale, sim.player.z);
  playerMesh.scale.set(scale, scale, scale);
  playerMesh.visible =
    sim.player.invulnTimer === 0 || Math.floor(sim.player.invulnTimer * 16) % 2 !== 0;

  // Hazard rotation & position
  hazardMesh.position.set(sim.hazard.x, 0.75, sim.hazard.z);
  hazardMesh.rotation.y = elapsedSec * 2.5;

  // Idle bob on uncollected shards
  for (let i = 0; i < sim.shards.length; i++) {
    if (!sim.shards[i].collected) {
      shardMeshes[i].position.y = 0.6 + Math.sin(elapsedSec * 4 + i) * 0.12;
      shardMeshes[i].rotation.y = elapsedSec * 2;
    }
  }

  // Smooth camera rig follow + isolated camera shake offset
  cameraRig.position.lerp(new THREE.Vector3(sim.player.x * 0.45, 0, sim.player.z * 0.45), 0.12);
  const shakeOffset = juice.getCameraShakeOffset();
  camera.position.copy(baseCamLocalPos).add(shakeOffset);
}

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

function frame(now) {
  const rawDt = (now - sim.lastTime) / 1000;
  sim.lastTime = now;
  const dt = Math.min(Math.max(rawDt, 0), 0.05);

  juice.updateRealTime(dt);
  if (!juice.isSimulationPaused()) {
    stepSimulation(dt);
  }
  syncVisuals(now / 1000);
  renderer.render(scene, camera);

  sim.rafId = requestAnimationFrame(frame);
}

function destroy() {
  cancelAnimationFrame(sim.rafId);
  window.removeEventListener("resize", onResize);
  unsubs.forEach((fn) => fn());
  input.destroy();
  juice.destroy();
  events.clear();

  [groundGeo, playerGeo, wardenGeo, beaconGeo, hazardGeo, shardGeo].forEach((g) => g.dispose());
  [groundMat, playerMat, wardenMat, beaconMat, hazardMat, shardMat].forEach((m) => m.dispose());
  renderer.dispose();
}

window.addEventListener("resize", onResize);
window.addEventListener("pagehide", destroy, { once: true });
syncHud();
sim.rafId = requestAnimationFrame(frame);
