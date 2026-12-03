export function createInputController({ joyZone, joyKnob, interactBtn }) {
  const keys = new Set();
  const touchAxis = { x: 0, z: 0 };
  let activePointerId = null;
  let interactBuffer = 0;

  function bufferInteract() {
    interactBuffer = 0.12; // 120ms input buffer
  }

  function onKeyDown(e) {
    const k = e.key.toLowerCase();
    keys.add(k);
    if (k === "e" || e.key === " ") bufferInteract();
  }

  function onKeyUp(e) {
    keys.delete(e.key.toLowerCase());
  }

  function updateJoystick(clientX, clientY) {
    const rect = joyZone.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.4;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);

    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }

    joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    const deadzone = 0.15;
    const nx = dx / maxR;
    const nz = dy / maxR;
    touchAxis.x = Math.abs(nx) < deadzone ? 0 : nx;
    touchAxis.z = Math.abs(nz) < deadzone ? 0 : nz;
  }

  function resetJoystick() {
    activePointerId = null;
    touchAxis.x = 0;
    touchAxis.z = 0;
    joyKnob.style.transform = "translate(0px, 0px)";
  }

  function onPointerDown(e) {
    if (activePointerId !== null) return;
    activePointerId = e.pointerId;
    joyZone.setPointerCapture(e.pointerId);
    updateJoystick(e.clientX, e.clientY);
  }

  function onPointerMove(e) {
    if (e.pointerId !== activePointerId) return;
    updateJoystick(e.clientX, e.clientY);
  }

  function onPointerUp(e) {
    if (e.pointerId !== activePointerId) return;
    resetJoystick();
  }

  function onInteractDown(e) {
    e.preventDefault();
    bufferInteract();
  }

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  joyZone.addEventListener("pointerdown", onPointerDown);
  joyZone.addEventListener("pointermove", onPointerMove);
  joyZone.addEventListener("pointerup", onPointerUp);
  joyZone.addEventListener("pointercancel", onPointerUp);
  interactBtn.addEventListener("pointerdown", onInteractDown);

  function getMoveVector() {
    let x = touchAxis.x;
    let z = touchAxis.z;
    if (keys.has("arrowleft") || keys.has("a")) x -= 1;
    if (keys.has("arrowright") || keys.has("d")) x += 1;
    if (keys.has("arrowup") || keys.has("w")) z -= 1;
    if (keys.has("arrowdown") || keys.has("s")) z += 1;

    const len = Math.hypot(x, z);
    if (len > 1) {
      x /= len;
      z /= len;
    }
    return { x, z };
  }

  function consumeInteract(dt) {
    if (interactBuffer <= 0) return false;
    interactBuffer = Math.max(0, interactBuffer - dt);
    return true;
  }

  function clearInteractBuffer() {
    interactBuffer = 0;
  }

  function destroy() {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    joyZone.removeEventListener("pointerdown", onPointerDown);
    joyZone.removeEventListener("pointermove", onPointerMove);
    joyZone.removeEventListener("pointerup", onPointerUp);
    joyZone.removeEventListener("pointercancel", onPointerUp);
    interactBtn.removeEventListener("pointerdown", onInteractDown);
  }

  return { getMoveVector, consumeInteract, clearInteractBuffer, destroy };
}
