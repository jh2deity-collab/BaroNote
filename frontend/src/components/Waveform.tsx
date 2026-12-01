"use client";

import { useEffect, useRef } from "react";

/**
 * Live waveform. Draws the analyser's time-domain signal when one is supplied, otherwise a gentle idle line.
 * Respects prefers-reduced-motion by drawing a static line.
 */
export function Waveform({ analyser, className }: { analyser: AnalyserNode | null; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const analyserRef = useRef<AnalyserNode | null>(analyser);

  useEffect(() => {
    analyserRef.current = analyser;
  }, [analyser]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let raf = 0;

    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    fit();
    window.addEventListener("resize", fit);

    const draw = (t: number) => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const node = analyserRef.current;
      const data = new Uint8Array(node ? node.fftSize : 256);
      if (node) node.getByteTimeDomainData(data);
      else data.fill(128);

      ctx.clearRect(0, 0, w, h);
      const gradient = ctx.createLinearGradient(0, 0, w, 0);
      gradient.addColorStop(0, "#38BDF8");
      gradient.addColorStop(1, "#818CF8");
      ctx.strokeStyle = gradient;
      ctx.lineWidth = 2;
      ctx.shadowColor = "rgba(56,189,248,0.55)";
      ctx.shadowBlur = node ? 12 : 0;
      ctx.beginPath();
      const step = w / data.length;
      for (let i = 0; i < data.length; i++) {
        const live = data[i] / 128 - 1;
        const idle = reduce ? 0 : Math.sin(t / 700 + i * 0.12) * 0.03;
        const y = h / 2 + (live * 0.9 + idle) * (h / 2);
        if (i === 0) ctx.moveTo(0, y);
        else ctx.lineTo(i * step, y);
      }
      ctx.stroke();
      if (!reduce) raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", fit);
    };
  }, []);

  return <canvas ref={canvasRef} className={className ?? "h-28 w-full"} />;
}
