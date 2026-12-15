// Draw a single still frame at the display's pixel density.
const canvas = document.querySelector("#wave");
const context = canvas.getContext("2d");

function paintWave() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const density = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  context.scale(density, density);

  const mobile = width < 831;
  const start = mobile
    ? Math.max(175, width * 0.38)
    : Math.max(width * 0.24, width / 2 - 400);
  const span = width - start;
  const gap = mobile ? 3.6 : 4.8;
  const rows = mobile ? 56 : 74;
  const fade = context.createLinearGradient(start, 0, width, 0);
  fade.addColorStop(0, "rgba(255,139,53,0)");
  fade.addColorStop(0.23, "rgba(255,140,67,0.36)");
  fade.addColorStop(0.56, "rgba(254,106,33,0.71)");
  fade.addColorStop(0.85, "rgba(254,87,15,0.87)");
  fade.addColorStop(1, "rgba(255,132,38,0.62)");
  context.fillStyle = fade;
  for (let row = 0; row < rows; row++) {
    const v = row / (rows - 1);
    context.globalAlpha = Math.sin(Math.PI * v) ** 0.7;
    context.beginPath();
    for (let column = 0; column * gap < span + 40; column++) {
      const t = (column * gap) / span;
      const x = start + t * span + 34 * Math.sin(4 * t + 2 * v) * v;
      const phase = (mobile ? 6 : 10) * t;
      const crest = Math.sin(phase - 2.9 * v - 1.5);
      const ripple = Math.sin(1.35 * phase + 3.2 * v - 1.3);
      const y = height * (0.035 + 0.61 * v + 0.175 * crest + 0.075 * ripple);
      const radius = gap * (0.09 + 0.15 * Math.sin(v * Math.PI) + 0.04 * crest);
      context.moveTo(x + radius, y);
      context.arc(x, y, radius, 0, 2 * Math.PI);
    }
    context.fill();
  }
}

new ResizeObserver(paintWave).observe(canvas);
