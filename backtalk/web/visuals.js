"use strict";

// Decorative canvas only: it never captures audio or changes interview state.
const orb = document.getElementById("particle-orb");
if (orb) {
  const context = orb.getContext("2d", {alpha: true});
  const stage = orb.parentElement;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const points = [];
  const count = 1850;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  let width = 0;
  let height = 0;
  let pixelRatio = 1;
  let pointerX = 0;
  let pointerY = 0;
  let rotation = 0;
  let frame = 0;
  let visible = true;

  for (let index = 0; index < count; index += 1) {
    const y = 1 - (index / (count - 1)) * 2;
    const radius = Math.sqrt(1 - y * y);
    const angle = goldenAngle * index;
    const jitter = Math.sin(index * 12.9898) * 0.008;
    points.push({x: Math.cos(angle) * radius, y: y + jitter, z: Math.sin(angle) * radius,
      phase: Math.sin(index * 78.233) * 0.5 + 0.5, size: 0.45 + (index % 7) * 0.09});
  }

  function resize() {
    const bounds = stage.getBoundingClientRect();
    width = Math.max(1, bounds.width);
    height = Math.max(1, bounds.height);
    pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    orb.width = Math.round(width * pixelRatio);
    orb.height = Math.round(height * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    draw();
  }

  function draw() {
    if (!context || !width || !height) return;
    context.clearRect(0, 0, width, height);
    const stageBounds = stage.getBoundingClientRect();
    const scroll = Math.max(0, Math.min(1, -stageBounds.top / (window.innerHeight * 1.5)));
    const scale = Math.min(width, height) * (0.345 - scroll * 0.09);
    const centerX = width * (0.51 + pointerX * 0.018);
    const centerY = height * (0.49 + pointerY * 0.016);
    const angle = rotation + scroll * 0.8;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const tilt = -pointerY * 0.1;
    const ct = Math.cos(tilt);
    const st = Math.sin(tilt);

    const glow = context.createRadialGradient(centerX, centerY, scale * 0.04, centerX, centerY, scale * 1.04);
    glow.addColorStop(0, "rgba(107, 119, 255, 0.10)");
    glow.addColorStop(0.55, "rgba(94, 108, 209, 0.035)");
    glow.addColorStop(1, "rgba(94, 108, 209, 0)");
    context.fillStyle = glow;
    context.beginPath();
    context.arc(centerX, centerY, scale * 1.04, 0, Math.PI * 2);
    context.fill();

    const rendered = [];
    for (const point of points) {
      const x1 = point.x * cosine - point.z * sine;
      const z1 = point.x * sine + point.z * cosine;
      const y1 = point.y * ct - z1 * st;
      const z2 = point.y * st + z1 * ct;
      const perspective = 1.65 / (1.65 + z2 * 0.38);
      let x = centerX + x1 * scale * perspective;
      let y = centerY + y1 * scale * perspective;
      const dx = x - (centerX + pointerX * scale * 0.42);
      const dy = y - (centerY + pointerY * scale * 0.42);
      const distance = Math.sqrt(dx * dx + dy * dy);
      const influence = Math.max(0, 1 - distance / (scale * 0.28));
      x += (dx / (distance || 1)) * influence * 8;
      y += (dy / (distance || 1)) * influence * 8;
      rendered.push({x, y, z: z2, phase: point.phase, size: point.size * perspective});
    }

    rendered.sort((a, b) => a.z - b.z);
    for (const point of rendered) {
      const depth = (point.z + 1) * 0.5;
      const shimmer = reduceMotion.matches ? 0.8 : 0.58 + 0.42 * Math.sin(rotation * 2.5 + point.phase * 11);
      const alpha = (0.22 + depth * 0.72) * shimmer * (1 - scroll * 0.38);
      const hue = 204 + point.phase * 113 + depth * 12;
      const radius = point.size * (0.68 + depth * 0.8);
      context.fillStyle = `hsla(${hue}, 94%, ${72 + depth * 18}%, ${alpha})`;
      context.beginPath();
      context.arc(point.x, point.y, radius, 0, Math.PI * 2);
      context.fill();
    }
  }

  function animate() {
    if (!visible || reduceMotion.matches) return;
    rotation += 0.0028;
    draw();
    frame = window.requestAnimationFrame(animate);
  }

  function startAnimation() {
    window.cancelAnimationFrame(frame);
    if (reduceMotion.matches) draw();
    else frame = window.requestAnimationFrame(animate);
  }

  stage.addEventListener("pointermove", (event) => {
    const bounds = stage.getBoundingClientRect();
    pointerX = ((event.clientX - bounds.left) / bounds.width - 0.5) * 2;
    pointerY = ((event.clientY - bounds.top) / bounds.height - 0.5) * 2;
    if (reduceMotion.matches) draw();
  }, {passive: true});
  stage.addEventListener("pointerleave", () => { pointerX = 0; pointerY = 0; });
  window.addEventListener("scroll", () => { if (reduceMotion.matches) draw(); }, {passive: true});
  window.addEventListener("resize", resize, {passive: true});
  reduceMotion.addEventListener?.("change", startAnimation);
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) startAnimation();
      else window.cancelAnimationFrame(frame);
    }).observe(stage);
  }
  resize();
  startAnimation();
}

document.documentElement.classList.add("motion-ready");
if ("IntersectionObserver" in window) {
  const revealObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        revealObserver.unobserve(entry.target);
      }
    }
  }, {threshold: 0.08});
  document.querySelectorAll(".reveal, .workflow-step").forEach((section) => revealObserver.observe(section));
} else document.querySelectorAll(".reveal, .workflow-step").forEach((section) => section.classList.add("is-visible"));

// Small pointer easing on controls; touch and keyboard users keep native behavior.
if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
  document.querySelectorAll(".button, .hero-link").forEach((control) => {
    control.addEventListener("pointermove", (event) => {
      if (control.matches(":disabled")) return;
      const bounds = control.getBoundingClientRect();
      const x = ((event.clientX - bounds.left) / bounds.width - 0.5) * 5;
      const y = ((event.clientY - bounds.top) / bounds.height - 0.5) * 4;
      control.style.setProperty("--magnetic-x", `${x}px`);
      control.style.setProperty("--magnetic-y", `${y}px`);
      control.style.transform = `translate(${x}px, ${y}px)`;
    });
    control.addEventListener("pointerleave", () => { control.style.transform = ""; });
  });
}
