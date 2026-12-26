import { useEffect, useRef } from 'react';

export default function SpectrumField({ login = false }: { login?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const parent = canvas.parentElement!;
    const context = canvas.getContext('2d');
    if (!context) return;
    const ctx = context;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let width = 0, height = 0, frame = 0, last = 0, time = 0;
    let x = -1000, y = -1000, force = 0, target = 0;
    const draw = (now: number) => {
      frame = 0;
      if (document.hidden || !width || !height) return;
      if (!reduce.matches) frame = requestAnimationFrame(draw);
      if (now - last < (target ? 32 : 60) && last) return;
      time = reduce.matches ? 0 : time + Math.min(75, now - last) * .00048;
      last = now;
      force = reduce.matches ? 0 : force + (target - force) * .22;
      ctx.clearRect(0, 0, width, height);
      const glow = ctx.createRadialGradient(x, y, 3, x, y, 210);
      glow.addColorStop(0, 'rgba(255,255,255,' + force * .65 + ')');
      glow.addColorStop(.55, 'rgba(123,251,249,' + force * .25 + ')');
      glow.addColorStop(1, 'rgba(107,192,255,0)');
      if (force > .01) {
        ctx.fillStyle = glow;
        ctx.fillRect(x - 210, y - 210, 420, 420);
      }
      const color = ctx.createLinearGradient(width * .38, height, width, 0);
      color.addColorStop(0, '#088f98');
      color.addColorStop(.46, '#138feb');
      color.addColorStop(.78, '#5452c8');
      color.addColorStop(1, '#ffffff');
      const count = Math.min(184, Math.ceil(height / 6));
      for (let row = 0; row < 32; row++) {
        const v = row / 31;
        const edge = row % 8 === 0;
        ctx.fillStyle = row % 4 === 0 ? '#fff' : color;
        ctx.globalAlpha = (login ? .95 : .69) * (.68 + .32 * Math.cos(v * 6 + time) ** 2);
        ctx.beginPath();
        for (let i = 0; i <= count; i++) {
          const u = i / count;
          const phase = u * 7.4 + time * .54 + v * 1.7;
          const cx = login ? .79 : .855;
          const arc = login ? .145 : .135;
          let px = width * (cx + arc * Math.sin(phase) + (v - .5) * .32 - .55 * u ** 8);
          let py = height * (u * 1.24 - .13 + .055 * Math.sin(phase * 1.6 + v * 4));
          if (force > .01) {
            const dx = px - x, dy = py - y;
            const k = force * Math.max(0, 1 - (dx * dx + dy * dy) / 23000) ** 3;
            px += (dx - dy * .24) * k * 1.55;
            py += (dy + dx * .24) * k * 1.55;
          }
          if (edge) ctx.lineTo(px, py);
          else {
            const r = 1.6 + 1.72 * Math.sin(phase * 2 + time + v * 8) ** 4;
            ctx.fillRect(px, py, r, r);
          }
        }
        if (edge) {
          ctx.lineWidth = 1;
          ctx.strokeStyle = '#ffffffbd';
          ctx.stroke();
        }
      }
      if (login) {
        for (let band = 0; band < 17; band++) {
          ctx.fillStyle = band % 3 ? '#0087a9' : '#fff';
          ctx.globalAlpha = .42 + .28 * Math.sin(time + band * .2);
          for (let i = 0; i < 100; i++) {
            const u = i / 100;
            const px = width * (.09 + .16 * Math.cos(u * 6 + time + band * .065) + .08 * u);
            const py = (u - .11 + .012 * band) * height;
            const r = 1.35 + Math.sin(u * 7 + band * .2) ** 2;
            ctx.fillRect(px, py, r, r);
          }
        }
      }
      ctx.globalAlpha = 1;
    };
    function reset() {
      cancelAnimationFrame(frame);
      const dpr = Math.min(1.5, devicePixelRatio);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      last = target = 0;
      frame = requestAnimationFrame(draw);
    }
    function track(e: PointerEvent) {
      if (reduce.matches || e.pointerType !== 'mouse') return;
      const rect = canvas.getBoundingClientRect();
      x = e.clientX - rect.left;
      y = e.clientY - rect.top;
      target = 1;
    }
    function leave() { target = 0; }
    const observer = new ResizeObserver(reset);
    observer.observe(canvas);
    document.addEventListener('visibilitychange', reset);
    reduce.addEventListener('change', reset);
    parent.addEventListener('pointermove', track, { passive: true });
    parent.addEventListener('pointerleave', leave);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('visibilitychange', reset);
      reduce.removeEventListener('change', reset);
      parent.removeEventListener('pointermove', track);
      parent.removeEventListener('pointerleave', leave);
    };
  }, [login]);
  return <canvas className="spectrum-field" aria-hidden="true" ref={ref} />;
}
