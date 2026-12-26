// Orbit camera with inertia and a slow cinematic auto-rotation.

import { clamp, lookAt, multiply, perspective } from './math.js';

const DEG = Math.PI / 180;

export class Camera {
  constructor() {
    this.yaw = 1.05;
    this.pitch = 0.23;
    this.roll = .09;
    this.distance = 2.4;
    this.desiredDistance = 2.4;
    this.target = [0, 0, 0];
    this.desiredTarget = [0, 0, 0];
    this.sectionFocus = false;
    this.velocityYaw = 0;
    this.velocityPitch = 0;
    this.idle = 10;
    this.autoRotate = true;
    this.look = 'classic';
    this.dragging = false;
    this.eye = [0, 0, 0];
    this.view = new Float32Array(16);
    this.projection = new Float32Array(16);
    this.viewProjection = new Float32Array(16);
    this.aspect = 1;
  }

  orbit(dx, dy) {
    const scale = 0.0045;
    this.yaw -= dx * scale;
    this.pitch = clamp(this.pitch + dy * scale, -1.32, 1.32);
    this.velocityYaw = -dx * 0.0011;
    this.velocityPitch = dy * 0.0009;
    this.idle = 0;
  }

  zoom(delta) {
    // A section needs closer framing than the whole vault; the old 1.6 floor
    // stopped the camera before a single galaxy filled the view.
    this.desiredDistance = clamp(this.desiredDistance * Math.exp(delta * 0.0011), 0.45, 8.5);
    this.idle = 0;
  }

  focusOn(target, distance) {
    this.desiredTarget = [...target];
    this.desiredDistance = clamp(distance, 0.45, 3.4);
    this.sectionFocus = true;
    this.idle = 0;
  }

  frame(mode) {
    if (mode !== this.mode) this.reset(mode);
    this.desiredTarget = [0, 0, 0];
    this.desiredDistance = mode === 'brain' ? 1.97 : mode === 'replay' ? 2.4 : 2.64;
    this.sectionFocus = false;
    this.idle = 0;
  }

  reset(mode) {
    this.mode = mode;
    this.velocityYaw = this.velocityPitch = 0;
    const galaxy = this.look === 'rho' ? [.22,.46,.03]
      : this.look === 'quasar' ? [.35,.82,.04]
        : [-.43,.62,.29];
    [this.yaw, this.pitch, this.roll] = mode === 'brain' ? [1.05,.23,.09]
      : mode === 'orbits' ? [.15,.53,-.22]
      : mode === 'universe' ? galaxy : [.55,.22,0];
  }

  update(dt, { reading = false, reducedMotion = false } = {}) {
    if (reducedMotion || reading) this.velocityYaw = this.velocityPitch = 0;
    if (reducedMotion) {
      this.distance = this.desiredDistance;
      for (let axis = 0; axis < 3; axis += 1) this.target[axis] = this.desiredTarget[axis];
    }
    if (this.dragging || reading) {
      this.idle = 0;
    } else {
      this.yaw += this.velocityYaw;
      this.pitch = clamp(this.pitch + this.velocityPitch, -1.32, 1.32);
      this.velocityYaw *= 0.92;
      this.velocityPitch *= 0.92;
      this.idle += dt;
      // A section title pins the view to that folder: drifting away from it
      // after five seconds makes the camera feel like it ignored the click.
      if (!reducedMotion && this.autoRotate && !this.sectionFocus && this.idle > 5) {
        this.yaw += dt * 0.035;
      }
    }

    const follow = 1 - Math.exp(-dt * 5);
    for (let axis = 0; axis < 3; axis += 1) {
      this.target[axis] += (this.desiredTarget[axis] - this.target[axis]) * follow;
    }

    if (!this.dragging) {
      this.distance += (this.desiredDistance - this.distance) * Math.min(1, dt * 3.2);
    }

    // Narrow / portrait viewports need to back off so the universe is not
    // cropped at the sides.
    const aspectBoost = Math.pow(Math.max(0.35, Math.min(1, this.aspect)), -0.85);
    const distance = this.distance * aspectBoost;
    const cosPitch = Math.cos(this.pitch);
    this.eye[0] = this.target[0] + Math.sin(this.yaw) * cosPitch * distance;
    this.eye[1] = this.target[1] + Math.sin(this.pitch) * distance;
    this.eye[2] = this.target[2] + Math.cos(this.yaw) * cosPitch * distance;

    const bank = Math.sin(this.roll);
    lookAt(this.view, this.eye, this.target, [
      bank * Math.cos(this.yaw), Math.cos(this.roll), -bank * Math.sin(this.yaw),
    ]);
    perspective(this.projection, 45 * DEG, this.aspect, 0.05, 100);
    multiply(this.viewProjection, this.projection, this.view);
  }
}
