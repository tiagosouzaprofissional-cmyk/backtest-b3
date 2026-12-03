import * as THREE from "three";

export function createJuice3D(scene, events, getReducedMotion) {
  let shake = { mag: 0, duration: 0, elapsed: 0, offset: new THREE.Vector3() };
  let hitStopRemaining = 0;
  let playerPopScale = 1;
  let audioCtx = null;

  const particleGeo = new THREE.BoxGeometry(0.16, 0.16, 0.16);
  const particles = [];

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
    if (mag >= shake.mag) {
      shake = { mag, duration, elapsed: 0, offset: new THREE.Vector3() };
    }
  }

  function triggerHitStop(seconds) {
    if (getReducedMotion()) return;
    hitStopRemaining = Math.max(hitStopRemaining, seconds);
  }

  function spawnBurst(x, y, z, colorHex, count = 12) {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 1 });
      const mesh = new THREE.Mesh(particleGeo, mat);
      mesh.position.set(x, y, z);
      scene.add(mesh);

      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const speed = 2.2 + Math.random() * 3.5;
      particles.push({
        mesh,
        mat,
        vx: Math.cos(angle) * speed,
        vy: 2.5 + Math.random() * 3.0,
        vz: Math.sin(angle) * speed,
        life: 0.45,
        maxLife: 0.45,
      });
    }
  }

  const unsubs = [
    events.on("pickup:shard", ({ x, z, count }) => {
      playerPopScale = getReducedMotion() ? 1 : 1.3;
      spawnBurst(x, 0.7, z, 0xffd166, 10);
      playTone(520 + Math.min(count, 6) * 65, 0.12, "triangle", 0.07);
    }),
    events.on("player:hit", ({ x, z }) => {
      triggerShake(0.32, 0.24);
      triggerHitStop(0.045);
      spawnBurst(x, 0.8, z, 0xef476f, 16);
      playTone(140, 0.18, "sawtooth", 0.08);
    }),
    events.on("quest:completed", ({ x, z }) => {
      triggerShake(0.18, 0.2);
      spawnBurst(x, 1.4, z, 0x06d6a0, 22);
      playTone(660, 0.22, "sine", 0.09);
    }),
  ];

  function updateRealTime(realDt) {
    if (hitStopRemaining > 0) {
      hitStopRemaining = Math.max(0, hitStopRemaining - realDt);
    }

    if (shake.duration > 0) {
      shake.elapsed += realDt;
      const t = Math.min(1, shake.elapsed / shake.duration);
      const damp = 1 - t;
      if (t >= 1) {
        shake = { mag: 0, duration: 0, elapsed: 0, offset: new THREE.Vector3() };
      } else {
        shake.offset.set(
          (Math.random() * 2 - 1) * shake.mag * damp,
          (Math.random() * 2 - 1) * shake.mag * 0.5 * damp,
          (Math.random() * 2 - 1) * shake.mag * damp
        );
      }
    }

    playerPopScale += (1 - playerPopScale) * Math.min(1, realDt * 18);

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= realDt;
      p.vy -= 9.8 * realDt;
      p.mesh.position.x += p.vx * realDt;
      p.mesh.position.y += p.vy * realDt;
      p.mesh.position.z += p.vz * realDt;
      p.mat.opacity = Math.max(0, p.life / p.maxLife);
      if (p.life <= 0) {
        scene.remove(p.mesh);
        p.mat.dispose();
        particles.splice(i, 1);
      }
    }
  }

  function destroy() {
    unsubs.forEach((fn) => fn());
    for (const p of particles) {
      scene.remove(p.mesh);
      p.mat.dispose();
    }
    particles.length = 0;
    particleGeo.dispose();
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  }

  return {
    isSimulationPaused: () => hitStopRemaining > 0,
    getCameraShakeOffset: () => shake.offset,
    getPlayerScale: () => playerPopScale,
    updateRealTime,
    destroy,
  };
}
