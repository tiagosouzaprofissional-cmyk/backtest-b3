export function createJuiceController(events, getReducedMotion) {
  let cameraShake = { mag: 0, duration: 0, elapsed: 0, x: 0, y: 0 };
  let hitStopRemaining = 0;
  let playerPopScale = 1;
  const particles = [];
  let audioCtx = null;

  function playTone(freq, duration, type = "sine", gainVal = 0.08) {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) return;
    if (!audioCtx) audioCtx = new AudioContextCtor();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  function triggerShake(mag, duration) {
    if (getReducedMotion()) return;
    // Keep the stronger active shake so overlapping impacts do not weaken or stack wildly.
    if (mag >= cameraShake.mag) {
      cameraShake = { mag, duration, elapsed: 0, x: 0, y: 0 };
    }
  }

  function triggerHitStop(seconds) {
    if (getReducedMotion()) return;
    // Guard against overlapping calls by taking the longer remaining freeze window.
    hitStopRemaining = Math.max(hitStopRemaining, seconds);
  }

  function spawnBurst(x, y, color, count = 10) {
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const speed = 60 + Math.random() * 140;
      particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0.35 + Math.random() * 0.2,
        maxLife: 0.55,
        color,
      });
    }
  }

  const unsubs = [
    events.on("pickup:shard", ({ x, y, count }) => {
      playerPopScale = getReducedMotion() ? 1 : 1.25;
      spawnBurst(x, y, "#ffd166", 10);
      playTone(520 + Math.min(count, 6) * 65, 0.12, "triangle", 0.07);
    }),
    events.on("player:hit", ({ x, y }) => {
      triggerShake(9, 0.22);
      triggerHitStop(0.045);
      spawnBurst(x, y, "#ef476f", 14);
      playTone(140, 0.18, "sawtooth", 0.08);
    }),
    events.on("quest:completed", ({ x, y }) => {
      triggerShake(5, 0.18);
      spawnBurst(x, y, "#06d6a0", 20);
      playTone(660, 0.22, "sine", 0.09);
    }),
  ];

  // Uses real wall-clock dt so hit-stop always decays cleanly.
  function updateRealTime(realDt) {
    if (hitStopRemaining > 0) {
      hitStopRemaining = Math.max(0, hitStopRemaining - realDt);
    }

    if (cameraShake.duration > 0) {
      cameraShake.elapsed += realDt;
      const t = Math.min(1, cameraShake.elapsed / cameraShake.duration);
      const damp = 1 - t;
      if (t >= 1) {
        cameraShake = { mag: 0, duration: 0, elapsed: 0, x: 0, y: 0 };
      } else {
        cameraShake.x = (Math.random() * 2 - 1) * cameraShake.mag * damp;
        cameraShake.y = (Math.random() * 2 - 1) * cameraShake.mag * damp;
      }
    }

    playerPopScale += (1 - playerPopScale) * Math.min(1, realDt * 18);

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= realDt;
      p.x += p.vx * realDt;
      p.y += p.vy * realDt;
      p.vx *= Math.pow(0.15, realDt);
      p.vy *= Math.pow(0.15, realDt);
      if (p.life <= 0) particles.splice(i, 1);
    }
  }

  function renderWorldEffects(ctx) {
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - 3, p.y - 3, 6, 6);
    }
    ctx.globalAlpha = 1;
  }

  function resetEffects() {
    hitStopRemaining = 0;
    cameraShake = { mag: 0, duration: 0, elapsed: 0, x: 0, y: 0 };
    playerPopScale = 1;
  }

  function destroy() {
    unsubs.forEach((fn) => fn());
    particles.length = 0;
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  }

  return {
    isSimulationPaused: () => hitStopRemaining > 0,
    getCameraOffset: () => ({ x: cameraShake.x, y: cameraShake.y }),
    getPlayerScale: () => playerPopScale,
    updateRealTime,
    renderWorldEffects,
    resetEffects,
    destroy,
  };
}
