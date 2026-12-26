import { useEffect, useRef } from 'react';

/** 光束的截面随指针偏移。静止、离开页面或启用减弱动态时停止绘制。 */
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
    let x = 0, y = 0, targetX = 0, targetY = 0;

    function paint() {
      frame = 0;
      if (!width || !height || document.hidden) return;
      x += (targetX - x) * 0.14;
      y += (targetY - y) * 0.14;
      ctx.clearRect(0, 0, width, height);
      const columns = Math.ceil(width / 6);
      for (let column = 0; column < columns; column++) {
        const u = column / columns;
        const phase = u * 6.4 + x * 0.7;
        const axis = 0.54 + Math.sin(phase + 0.7) * 0.19 + y * 0.12;
        for (let band = 0; band < 36; band++) {
          const v = band / 35;
          const curl = Math.sin(phase * 0.76 + v * 3.7);
          const dy = (v - 0.5) * 0.34 + curl * 0.2;
          const size = 0.7 + 1.9 * Math.pow(Math.cos(v * 5 + phase), 4);
          ctx.fillStyle = band % 11 === 0 ? '#fbd98e' : '#8df5d3';
          ctx.globalAlpha = Math.min(1, u * 4) * (0.37 + 0.56 * v);
          ctx.fillRect(u * width, (axis + dy) * height, size, size);
        }
      }
      if (Math.abs(targetX - x) + Math.abs(targetY - y) > 0.003) frame = requestAnimationFrame(paint);
    }
    function aim(dx = 0, dy = 0) {
      targetX = dx;
      targetY = dy;
      if (motion.matches) x = y = targetX = targetY = 0;
      if (!frame) frame = requestAnimationFrame(paint);
    }
    function move(event: PointerEvent) {
      if (motion.matches) return;
      const rect = pane.getBoundingClientRect();
      aim((event.clientX - rect.left) / rect.width - 0.5, (event.clientY - rect.top) / rect.height - 0.5);
    }
    function reset() { aim(); }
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
    pane.addEventListener('pointerleave', reset);
    motion.addEventListener('change', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      pane.removeEventListener('pointermove', move);
      pane.removeEventListener('pointerleave', reset);
      motion.removeEventListener('change', reset);
      document.removeEventListener('visibilitychange', reset);
    };
  }, []);
  return <canvas className="diffraction" ref={ref} aria-hidden="true" />;
}
