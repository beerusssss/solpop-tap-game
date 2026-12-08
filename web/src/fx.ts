interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  rot: number;
  spin: number;
}

const COLORS = ['#3dffb0', '#14f195', '#e9d5ff', '#ffe08a', '#c084fc', '#ffffff'];

export function createFx(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { burst: () => undefined, tick: () => undefined };
  let particles: Particle[] = [];
  let width = 0;
  let height = 0;
  let dpr = 1;

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }
  resize();
  window.addEventListener('resize', resize);

  function burst(x: number, y: number) {
    const count = 18;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.35;
      const speed = 90 + Math.random() * 240;
      particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40,
        life: 0.45 + Math.random() * 0.28,
        max: 0.73,
        size: 3 + Math.random() * 3.5,
        color: COLORS[i % COLORS.length],
        rot: Math.random() * Math.PI,
        spin: Math.random() * 8 - 4,
      });
    }
  }

  function tick(dt: number) {
    if (particles.length === 0) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const next: Particle[] = [];
    for (const particle of particles) {
      particle.life -= dt;
      if (particle.life <= 0) continue;
      particle.vy += 320 * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.rot += particle.spin * dt;
      const alpha = Math.max(0, particle.life / particle.max);
      ctx.save();
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.rot);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = particle.color;
      ctx.shadowColor = particle.color;
      ctx.shadowBlur = 10;
      ctx.fillRect(-particle.size / 2, -particle.size / 2, particle.size, particle.size * 0.62);
      ctx.restore();
      next.push(particle);
    }
    particles = next;
    if (particles.length === 0) ctx.clearRect(0, 0, width, height);
  }

  return { burst, tick };
}
