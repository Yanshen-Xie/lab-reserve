import { useEffect, useRef } from 'react';

/** 指针推开附近的粒子，弹簧阻尼使轨迹逐步复原。静止、离开页面或启用减弱动态时停止绘制。 */
export default function DiffractionField() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const pane = canvas.parentElement!;
    const context = canvas.getContext('2d');
    if (!context) return;
    const ctx = context;
    const motion = matchMedia('(prefers-reduced-motion: reduce), (pointer: coarse)');
    let width = 0, height = 0, frame = 0;
    let pointerX = -1000, pointerY = -1000;
    let pushX = 0, pushY = 0, lastMove = 0, previous = 0;
    let particles: { x: number; y: number; size: number; alpha: number; dx: number; dy: number;
      vx: number; vy: number; gold: boolean }[] = [];

    function scatter(time: number) {
      frame = 0;
      if (document.hidden || !width || !height) return;
      const dt = Math.min(1.5, Math.max(0.1, (time - previous) / 16.67));
      previous = time;
      const radius = Math.min(height * 0.43, 126);
      const strength = Math.max(0, 1 - (time - lastMove) / 350);
      let moving = false;
      ctx.clearRect(0, 0, width, height);
      for (const p of particles) {
        const x = p.x + p.dx - pointerX;
        const y = p.y + p.dy - pointerY;
        const distance2 = x * x + y * y;
        if (strength > 0 && distance2 < radius * radius) {
          const distance = Math.max(1, Math.sqrt(distance2));
          const impulse = (1 - distance / radius) ** 2 * strength * dt;
          p.vx += ((x - y * .22) * 13 / distance + pushX) * impulse;
          p.vy += ((y + x * .22) * 13 / distance + pushY) * impulse;
        }
        p.vx = (p.vx - p.dx * .036 * dt) * (0.87 ** dt);
        p.vy = (p.vy - p.dy * .036 * dt) * (0.87 ** dt);
        p.dx += p.vx * dt;
        p.dy += p.vy * dt;
        let energy = Math.abs(p.dx) + Math.abs(p.dy) + Math.abs(p.vx) + Math.abs(p.vy);
        if (energy > .12) moving = true;
        else energy = p.dx = p.dy = p.vx = p.vy = 0;
        const size = p.size + Math.min(1.6, energy / 36);
        ctx.fillStyle = p.gold ? '#ffdf9e' : energy > 36 ? '#ffffff' : p.x > width * .7 ? '#def2ff' : '#8affee';
        ctx.globalAlpha = Math.min(1, p.alpha + energy / 200);
        ctx.fillRect(p.x + p.dx, p.y + p.dy, size, size);
      }
      if (moving || strength > 0) frame = requestAnimationFrame(scatter);
    }
    function move(event: PointerEvent) {
      if (motion.matches || event.pointerType !== 'mouse') return;
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const time = performance.now();
      const speed = Math.max(8, time - lastMove);
      pushX = Math.max(-6, Math.min(6, (x - pointerX) * 4 / speed));
      pushY = Math.max(-6, Math.min(6, (y - pointerY) * 4 / speed));
      pointerX = x;
      pointerY = y;
      lastMove = time;
      if (!frame && x >= 0 && x < width && y >= 0 && y < height) frame = requestAnimationFrame(scatter);
    }
    function reset() {
      lastMove = -1000;
      particles = [];
      const columns = Math.ceil(width / 5);
      for (let col = 0; col < columns; col++) {
        const u = col / columns;
        const phase = u * 6.4;
        for (let band = 0; band < 40; band++) {
          const v = band / 39;
          const curl = Math.sin(phase * .76 + v * 3.7);
          const y = .54 + Math.sin(phase + .7) * .19 + (v - .5) * .34 + curl * .2;
          particles.push({
            x: u * width, y: y * height, size: .75 + 1.85 * Math.cos(v * 5 + phase) ** 4,
            alpha: Math.min(1, u * 4) * (.37 + .56 * v), gold: band % 11 === 0,
            dx: 0, dy: 0, vx: 0, vy: 0,
          });
        }
      }
      if (!frame) frame = requestAnimationFrame(scatter);
    }
    function release() { lastMove = -1000; }
    const observer = new ResizeObserver(() => {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      const ratio = Math.min(2, window.devicePixelRatio);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      reset();
    });
    observer.observe(canvas);
    pane.addEventListener('pointermove', move);
    pane.addEventListener('pointerleave', release);
    motion.addEventListener('change', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      pane.removeEventListener('pointermove', move);
      pane.removeEventListener('pointerleave', release);
      motion.removeEventListener('change', reset);
      document.removeEventListener('visibilitychange', reset);
    };
  }, []);
  return <canvas className="diffraction" ref={ref} aria-hidden="true" />;
}
