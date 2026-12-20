function sample(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 36;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height).data;
}

export function enhanceLogo(image: HTMLImageElement) {
  const pixels = sample(image);
  if (!pixels) return;
  let brightness = 0;
  let count = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    brightness += pixels[i] * 0.21 + pixels[i + 1] * 0.72 + pixels[i + 2] * 0.07;
    count++;
  }
  image.classList.toggle("dark-logo", count > 0 && brightness / count < 85);
}

export function artworkColor(image: HTMLImageElement) {
  const pixels = sample(image);
  if (!pixels) return;
  const hues = new Float32Array(24);
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const high = Math.max(r, g, b);
    const range = high - Math.min(r, g, b);
    if (pixels[i + 3] < 128 || range < 16 || high < 35) continue;
    const hue = high === r ? (g - b) / range : high === g ? 2 + (b - r) / range : 4 + (r - g) / range;
    const index = (Math.round(hue * 4) + 24) % 24;
    hues[index] += range;
    hues[(index + 1) % 24] += range * 0.5;
    hues[(index + 23) % 24] += range * 0.5;
  }
  const score = Math.max(...hues);
  if (score < 300) return "hsl(215 10% 70%)";
  return `hsl(${hues.indexOf(score) * 15} ${Math.min(76, 35 + score / 450)}% 62%)`;
}
