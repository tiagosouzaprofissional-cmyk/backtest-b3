import { createEventBus } from "./events.js";
import { createWorldState, createQuestManager } from "./questManager.js";
import { createJuiceController } from "./juice.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const questHud = document.getElementById("quest-hud");
const reducedMotionInput = document.getElementById("reduced-motion");

const events = createEventBus();
const worldState = createWorldState();
const quests = createQuestManager(worldState, events);
const juice = createJuiceController(events, () => reducedMotionInput.checked);

const sim = {
  player: { x: 140, y: 300, radius: 16, speed: 240, invulnTimer: 0 },
  warden: { x: 140, y: 150, radius: 18 },
  beacon: { x: 640, y: 300, radius: 24 },
  hazard: { x: 400, y: 300, radius: 18, vx: 0, vy: 130, minY: 120, maxY: 480 },
  shards: [
    { id: 1, x: 300, y: 210, collected: false },
    { id: 2, x: 480, y: 420, collected: false },
    { id: 3, x: 540, y: 170, collected: false },
  ],
  interactBufferTimer: 0,
  keys: new Set(),
  rafId: 0,
  lastTime: performance.now(),
};

function syncHud() {
  questHud.textContent = quests.getStatusText();
}

events.on("quest:updated", syncHud);
events.on("quest:completed", ({ questId }) => {
  if (questId === "restore_beacon") {
    juice.emitCompletedAt?.();
    events.emit("quest:completed", { x: sim.beacon.x, y: sim.beacon.y });
  }
  syncHud();
});
events.on("inventory:changed", syncHud);

// Note: avoid recursive emit on quest:completed; fire payload directly from interact logic.
events.clear();
const unsubHud1 = events.on("quest:updated", syncHud);
const unsubHud2 = events.on("inventory:changed", syncHud);
const unsubHud3 = events.on("quest:completed", syncHud);

function onKeyDown(e) {
  const key = e.key.toLowerCase();
  sim.keys.add(key);
  if (key === "e" || e.key === " ") {
    sim.interactBufferTimer = 0.12; // 120ms input buffer
  }
}

function onKeyUp(e) {
  sim.keys.delete(e.key.toLowerCase());
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function tryInteract() {
  if (dist(sim.player, sim.warden) <= sim.player.radius + sim.warden.radius + 24) {
    const result = quests.talkToWarden();
    if (result === "COMPLETED") {
      events.emit("quest:completed", { x: sim.beacon.x, y: sim.beacon.y });
    }
    return true;
  }
  if (dist(sim.player, sim.beacon) <= sim.player.radius + sim.beacon.radius + 24) {
    const result = quests.interactWithBeacon();
    if (result === "COMPLETED") {
      events.emit("quest:completed", { x: sim.beacon.x, y: sim.beacon.y });
    }
    return true;
  }
  return false;
}

function stepSimulation(dt) {
  if (sim.player.invulnTimer > 0) {
    sim.player.invulnTimer = Math.max(0, sim.player.invulnTimer - dt);
  }

  let mx = 0;
  let my = 0;
  if (sim.keys.has("arrowleft") || sim.keys.has("a")) mx -= 1;
  if (sim.keys.has("arrowright") || sim.keys.has("d")) mx += 1;
  if (sim.keys.has("arrowup") || sim.keys.has("w")) my -= 1;
  if (sim.keys.has("arrowdown") || sim.keys.has("s")) my += 1;

  if (mx !== 0 && my !== 0) {
    const inv = 1 / Math.SQRT2;
    mx *= inv;
    my *= inv;
  }

  sim.player.x = Math.max(24, Math.min(canvas.width - 24, sim.player.x + mx * sim.player.speed * dt));
  sim.player.y = Math.max(24, Math.min(canvas.height - 24, sim.player.y + my * sim.player.speed * dt));

  sim.hazard.y += sim.hazard.vy * dt;
  if (sim.hazard.y <= sim.hazard.minY || sim.hazard.y >= sim.hazard.maxY) {
    sim.hazard.vy *= -1;
  }

  for (const shard of sim.shards) {
    if (!shard.collected && dist(sim.player, shard) <= sim.player.radius + 10) {
      shard.collected = true;
      quests.collectShard(1);
      events.emit("pickup:shard", {
        x: shard.x,
        y: shard.y,
        count: worldState.inventory.relic_shards,
      });
    }
  }

  if (
    sim.player.invulnTimer === 0 &&
    dist(sim.player, sim.hazard) <= sim.player.radius + sim.hazard.radius
  ) {
    sim.player.invulnTimer = 0.8;
    worldState.inventory.relic_shards = 0;
    events.emit("inventory:changed", { shards: 0 });
    events.emit("player:hit", { x: sim.player.x, y: sim.player.y });
  }

  if (sim.interactBufferTimer > 0) {
    sim.interactBufferTimer = Math.max(0, sim.interactBufferTimer - dt);
    if (tryInteract()) {
      sim.interactBufferTimer = 0;
    }
  }
}

function render() {
  const shake = juice.getCameraOffset();
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(shake.x, shake.y);

  // Warden NPC
  ctx.fillStyle = "#4ea8de";
  ctx.beginPath();
  ctx.arc(sim.warden.x, sim.warden.y, sim.warden.radius, 0, Math.PI * 2);
  ctx.fill();

  // Beacon
  ctx.fillStyle = worldState.flags.beacon_lit ? "#06d6a0" : "#5c677d";
  ctx.beginPath();
  ctx.arc(sim.beacon.x, sim.beacon.y, sim.beacon.radius, 0, Math.PI * 2);
  ctx.fill();

  // Relic Shards
  ctx.fillStyle = "#ffd166";
  for (const shard of sim.shards) {
    if (!shard.collected) {
      ctx.beginPath();
      ctx.arc(shard.x, shard.y, 8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Hazard
  ctx.fillStyle = "#ef476f";
  ctx.beginPath();
  ctx.arc(sim.hazard.x, sim.hazard.y, sim.hazard.radius, 0, Math.PI * 2);
  ctx.fill();

  // Player (with pop scale; collider stays radius-based and unshaken)
  const scale = juice.getPlayerScale();
  const blinkSkip = sim.player.invulnTimer > 0 && Math.floor(sim.player.invulnTimer * 16) % 2 === 0;
  if (!blinkSkip) {
    ctx.save();
    ctx.translate(sim.player.x, sim.player.y);
    ctx.scale(scale, scale);
    ctx.fillStyle = "#f8f9fa";
    ctx.beginPath();
    ctx.arc(0, 0, sim.player.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  juice.renderWorldEffects(ctx);
  ctx.restore();
}

function frame(now) {
  const rawDt = (now - sim.lastTime) / 1000;
  sim.lastTime = now;
  const dt = Math.min(Math.max(rawDt, 0), 0.05);

  juice.updateRealTime(dt);
  if (!juice.isSimulationPaused()) {
    stepSimulation(dt);
  }
  render();

  sim.rafId = requestAnimationFrame(frame);
}

function destroy() {
  cancelAnimationFrame(sim.rafId);
  window.removeEventListener("keydown", onKeyDown);
  window.removeEventListener("keyup", onKeyUp);
  unsubHud1();
  unsubHud2();
  unsubHud3();
  juice.destroy();
  events.clear();
}

window.addEventListener("keydown", onKeyDown);
window.addEventListener("keyup", onKeyUp);
syncHud();
sim.rafId = requestAnimationFrame(frame);
window.addEventListener("pagehide", destroy, { once: true });
