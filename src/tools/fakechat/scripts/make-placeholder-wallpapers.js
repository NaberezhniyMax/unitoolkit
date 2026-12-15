// Временные пресеты обоев (градиент + мягкий узор). Замените файлы assets/wallpapers/preset-1..3.jpg своими.
const fs = require('fs');
const path = require('path');
const { createCanvas } = require('@napi-rs/canvas');

const OUT = path.join(__dirname, '../assets/wallpapers');
const PRESETS = [
  { name: 'preset-1', stops: ['#1B1730', '#2D2252', '#11101C'], dots: 'rgba(160,140,255,0.07)' },
  { name: 'preset-2', stops: ['#0F2A2A', '#1E4B45', '#0B1718'], dots: 'rgba(120,230,200,0.07)' },
  { name: 'preset-3', stops: ['#2B1A1F', '#4A2B3A', '#150E13'], dots: 'rgba(255,170,190,0.07)' },
];

fs.mkdirSync(OUT, { recursive: true });
PRESETS.forEach(({ name, stops, dots }) => {
  const canvas = createCanvas(1170, 2532);
  const ctx = canvas.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 1170, 2532);
  g.addColorStop(0, stops[0]); g.addColorStop(0.5, stops[1]); g.addColorStop(1, stops[2]);
  ctx.fillStyle = g; ctx.fillRect(0, 0, 1170, 2532);
  ctx.fillStyle = dots;
  for (let y = 40; y < 2532; y += 120) for (let x = (y / 120) % 2 ? 40 : 100; x < 1170; x += 120) { ctx.beginPath(); ctx.arc(x, y, 14, 0, Math.PI * 2); ctx.fill(); }
  fs.writeFileSync(path.join(OUT, `${name}.jpg`), canvas.toBuffer('image/jpeg', 88));
});
console.log('ok');
