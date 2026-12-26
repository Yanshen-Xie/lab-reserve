import { useEffect, useRef } from 'react';
import './motion.css';

const controls = 'a, button, [role="tab"], [role="menuitem"], .ws-block, .ant-select, .ant-table-row';
const surfaces = '.login-art, .booking-entry, .device-card, .detail-illustration, .suggestions-list button, .stat-card, .cert-card, .demo-account, .ant-menu-item, .ant-btn';

export default function PointerMotion() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const context = canvas.getContext('2d');
    if (!context) return;
    const ctx = context;
    const allowed = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    let surface: HTMLElement | null = null;
    let x = 0, y = 0, lastX = 0, lastY = 0;
    let active = false, frame = 0, lastMove = 0, lastFrame = 0;
    const sparks: { x: number; y: number; vx: number; vy: number; age: number; burst: boolean }[] = [];
    const size = 300;
    const ratio = Math.min(devicePixelRatio, 2);
    canvas.width = canvas.height = size * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    function resetSurface() {
      surface?.style.removeProperty('--mx');
      surface?.style.removeProperty('--my');
      surface = null;
    }
    function clear() {
      cancelAnimationFrame(frame);
      frame = lastMove = 0;
      sparks.length = 0;
      canvas.hidden = true;
      resetSurface();
    }
    function draw(time: number) {
      frame = 0;
      const dt = Math.min(2, (time - lastFrame) / 16.67);
      lastFrame = time;
      const fade = Math.max(0, Math.min(1, (lastMove + 670 - time) / 270));
      const center = size / 2;
      canvas.style.transform = `translate3d(${x - center}px,${y - center}px,0)`;
      canvas.hidden = false;
      ctx.clearRect(0, 0, size, size);
      ctx.save();
      ctx.translate(center, center);
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i];
        p.age += dt / (p.burst ? 27 : 19);
        if (p.age >= 1) {
          sparks.splice(i, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.92;
        p.vy *= 0.92;
        ctx.globalAlpha = (1 - p.age) * 0.82;
        ctx.fillStyle = p.burst ? '#0caa89' : '#38cda5';
        ctx.beginPath();
        ctx.arc(p.x - x, p.y - y, (p.burst ? 2.6 : 1.8) * (1 - p.age), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = fade;
      ctx.beginPath();
      ctx.arc(0, 0, active ? 17 : 10, 0, Math.PI * 2);
      ctx.strokeStyle = active ? '#1ab890cc' : '#27c49b88';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
      if (fade || sparks.length) frame = requestAnimationFrame(draw);
      else canvas.hidden = true;
    }
    function track(event: PointerEvent) {
      if (!allowed.matches || event.pointerType !== 'mouse' || !(event.target instanceof Element)) return;
      x = event.clientX;
      y = event.clientY;
      const current = event.target.closest<HTMLElement>(surfaces);
      if (current !== surface) resetSurface();
      surface = current;
      if (surface) {
        const rect = surface.getBoundingClientRect();
        surface.style.setProperty('--mx', String((x - rect.left) / rect.width - 0.5));
        surface.style.setProperty('--my', String((y - rect.top) / rect.height - 0.5));
      }
      active = !!event.target.closest(controls);
      const time = performance.now();
      const burst = event.type === 'pointerdown';
      const distance = time - lastMove > 100 ? 0 : Math.hypot(x - lastX, y - lastY);
      const count = burst ? 18 : Math.min(8, Math.floor(distance / 4));
      for (let i = 0; i < count; i++) {
        const angle = (i + Math.random()) * Math.PI * 2 / count;
        const speed = burst ? 3 + Math.random() * 3 : Math.random() * 1.4;
        const f = burst ? 0 : i / count;
        sparks.push({ x: x + (lastX - x) * f, y: y + (lastY - y) * f,
          vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), age: 0, burst });
      }
      lastX = x;
      lastY = y;
      lastMove = time;
      if (!frame) frame = requestAnimationFrame(draw);
    }
    document.addEventListener('pointermove', track, { passive: true });
    document.addEventListener('pointerdown', track, { passive: true });
    document.addEventListener('pointerleave', clear);
    window.addEventListener('blur', clear);
    allowed.addEventListener('change', clear);
    return () => {
      document.removeEventListener('pointermove', track);
      document.removeEventListener('pointerdown', track);
      document.removeEventListener('pointerleave', clear);
      window.removeEventListener('blur', clear);
      allowed.removeEventListener('change', clear);
      clear();
    };
  }, []);
  return <canvas ref={ref} className="pointer-motion" hidden aria-hidden="true" />;
}
