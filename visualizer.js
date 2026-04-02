/**
 * Waveform / frequency visualiser tied to the audio engine analyser node.
 * Draws a smooth, pulsing circle that responds to the amplitude modulation.
 */

class Visualizer {
  constructor(canvas, engine) {
    this.canvas = canvas;
    this.engine = engine;
    this.ctx = canvas.getContext('2d');
    this.animId = null;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.canvas.width = rect.width * dpr;
    this.canvas.height = rect.height * dpr;
    this.ctx.scale(dpr, dpr);
    this.w = rect.width;
    this.h = rect.height;
  }

  start() {
    if (this.animId) return;
    this._draw();
  }

  stop() {
    if (this.animId) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
    // Draw idle state
    this._drawIdle();
  }

  _draw() {
    this.animId = requestAnimationFrame(() => this._draw());

    const analyser = this.engine.getAnalyser();
    const bufLen = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufLen);
    analyser.getByteTimeDomainData(dataArray);

    const freqArray = new Uint8Array(bufLen);
    analyser.getByteFrequencyData(freqArray);

    const ctx = this.ctx;
    const w = this.w;
    const h = this.h;
    const cx = w / 2;
    const cy = h / 2;

    ctx.clearRect(0, 0, w, h);

    // Average amplitude for pulse
    let sum = 0;
    for (let i = 0; i < bufLen; i++) {
      sum += Math.abs(dataArray[i] - 128);
    }
    const avg = sum / bufLen;
    const pulse = 0.6 + (avg / 128) * 1.5;

    // Ambient glow rings
    const baseR = Math.min(w, h) * 0.18;
    const time = performance.now() / 1000;

    for (let ring = 3; ring >= 0; ring--) {
      const r = baseR * pulse + ring * 18 + Math.sin(time * 0.5 + ring) * 5;
      const alpha = 0.08 - ring * 0.015;
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, `rgba(99, 102, 241, ${alpha + 0.05})`);
      grad.addColorStop(0.5, `rgba(139, 92, 246, ${alpha})`);
      grad.addColorStop(1, 'rgba(139, 92, 246, 0)');
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
    }

    // Waveform circle
    const waveR = baseR * pulse * 0.8;
    const points = 180;

    ctx.beginPath();
    for (let i = 0; i <= points; i++) {
      const angle = (i / points) * Math.PI * 2 - Math.PI / 2;
      const idx = Math.floor((i / points) * bufLen);
      const val = (dataArray[idx] - 128) / 128;
      const r = waveR + val * 30;
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(139, 92, 246, 0.6)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Inner filled circle
    const innerGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, waveR * 0.6);
    innerGrad.addColorStop(0, 'rgba(99, 102, 241, 0.15)');
    innerGrad.addColorStop(1, 'rgba(139, 92, 246, 0.02)');
    ctx.beginPath();
    ctx.arc(cx, cy, waveR * 0.6, 0, Math.PI * 2);
    ctx.fillStyle = innerGrad;
    ctx.fill();

    // Frequency bars (subtle, bottom)
    const barCount = 48;
    const barWidth = (w * 0.6) / barCount;
    const barStartX = w * 0.2;
    for (let i = 0; i < barCount; i++) {
      const idx = Math.floor((i / barCount) * bufLen * 0.5);
      const val = freqArray[idx] / 255;
      const barH = val * h * 0.12;
      const x = barStartX + i * barWidth;
      ctx.fillStyle = `rgba(139, 92, 246, ${0.15 + val * 0.3})`;
      ctx.fillRect(x, h - barH - 4, barWidth - 1, barH);
    }
  }

  _drawIdle() {
    const ctx = this.ctx;
    const w = this.w;
    const h = this.h;
    const cx = w / 2;
    const cy = h / 2;
    ctx.clearRect(0, 0, w, h);

    const baseR = Math.min(w, h) * 0.15;
    for (let ring = 2; ring >= 0; ring--) {
      const r = baseR + ring * 15;
      const alpha = 0.06 - ring * 0.015;
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, `rgba(99, 102, 241, ${alpha + 0.03})`);
      grad.addColorStop(1, 'rgba(99, 102, 241, 0)');
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
    }
  }
}
