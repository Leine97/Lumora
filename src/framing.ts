import { useEffect, useState, RefObject } from "react";

// Require a bright interior and matching dark edges. A fade to black must
// never change the crop. Sample at low resolution, only while Auto is on.
export function cropFactor(data: Uint8ClampedArray, w: number, h: number) {
  const lit = (x: number, y: number) => {
    const n = 4 * (y * w + x);
    return data[n] + data[n + 1] + data[n + 2] > 54;
  };
  let interior = 0;
  for (let y = (h / 4) | 0; y < h * 0.75; y++)
    for (let x = (w / 4) | 0; x < w * 0.75; x++) if (lit(x, y)) interior++;
  if (interior < w * h * 0.035) return;
  function margin(vertical: boolean) {
    const depth = vertical ? h : w,
      length = vertical ? w : h;
    function edge(reverse: boolean) {
      for (let i = 0; i < depth * 0.24; i++) {
        let count = 0;
        const p = reverse ? depth - 1 - i : i;
        for (let j = 0; j < length; j++)
          if (vertical ? lit(j, p) : lit(p, j)) count++;
        if (count > length * 0.04) return i;
      }
      return 0;
    }
    const a = edge(true),
      b = edge(false);
    return Math.abs(a - b) <= 1 && Math.min(a, b) >= 2
      ? Math.min(a, b) / depth
      : 0;
  }
  return 1 / (1 - 2 * Math.max(margin(true), margin(false)));
}
export function useCrop(
  active: boolean,
  native: boolean,
  video: RefObject<HTMLVideoElement>,
  canvas: RefObject<HTMLCanvasElement>,
) {
  const [scale, zoom] = useState(1);
  useEffect(() => {
    zoom(1);
    if (!active) return;
    const c = document.createElement("canvas");
    c.width = 96;
    c.height = 54;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    let last = 0;
    const timer = setInterval(() => {
      const frame = native ? canvas.current : video.current;
      if (!frame || (!native && video.current.readyState < 2)) return;
      try {
        ctx.drawImage(frame, 0, 0, c.width, c.height);
        const factor = cropFactor(
          ctx.getImageData(0, 0, c.width, c.height).data,
          c.width,
          c.height,
        );
        if (!factor) return;
        if (factor === last) zoom(factor);
        last = factor;
      } catch {
        clearInterval(timer);
      }
    }, 1200);
    return () => clearInterval(timer);
  }, [active, native]);
  return active ? scale : 1;
}
