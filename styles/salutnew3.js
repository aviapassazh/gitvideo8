(function () {
'use strict';
const canvas = document.getElementById('fireworks');
const ctx    = canvas.getContext('2d');
// === НАСТРОЙКИ ===
const CONFIG = {
autoLaunch:       true,
autoIntervalMin:  600,
autoIntervalMax:  1400,
gravity:          0.05,
friction:         0.985,
particlesPerBurst: 90,
maxParticles:     2500,
rocketSpeed:      8,
launchFromBottom: true,
clickToLaunch:    true,
sound:            false,
soundVolume:      0.35
};

const SHAPES = ['sphere', 'ring', 'heart', 'star'];
// === ПОДГОНКА ПОД DPR ===
let W = 0, H = 0, dpr = 1;

function resize() {
dpr = Math.min(window.devicePixelRatio || 1, 2);
W = window.innerWidth;
H = window.innerHeight;
canvas.width  = Math.floor(W * dpr);
canvas.height = Math.floor(H * dpr);
canvas.style.width  = W + 'px';
canvas.style.height = H + 'px';
ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
resize();
window.addEventListener('resize', resize);
// === ЦВЕТА ===
const PALETTE = [
'#ff3b3b', '#ff7a18', '#ffd23f', '#4ade80',
'#22d3ee', '#a78bfa', '#f472b6', '#ffffff'
];
const randColor = () => PALETTE[(Math.random() * PALETTE.length) | 0];
const rand = (a, b) => a + Math.random() * (b - a);
const randomShape = () => SHAPES[(Math.random() * SHAPES.length) | 0];
// === ЗВУК: Web Audio API ===
const AudioEngine = (function () {
let audioCtx = null;
let masterGain = null;
let enabled = CONFIG.sound;

function ensureContext() {
    if (audioCtx) return audioCtx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = CONFIG.soundVolume;
    masterGain.connect(audioCtx.destination);
    return audioCtx;
}

function resumeOnGesture() {
    const ctx = ensureContext();
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
}

function playRocketLaunch() {
    if (!enabled) return;
    const ctx = ensureContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(400, t);
    osc.frequency.exponentialRampToValueAtTime(900, t + 0.25);
    osc.frequency.exponentialRampToValueAtTime(600, t + 0.5);

    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.08, t + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.6);

    osc.connect(gain).connect(masterGain);
    osc.start(t);
    osc.stop(t + 0.65);
}

function playBurst() {
    if (!enabled) return;
    const ctx = ensureContext();
    if (!ctx) return;

    const t = ctx.currentTime;

    // «Бум»
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, t);
    osc.frequency.exponentialRampToValueAtTime(35, t + 0.35);
    oscGain.gain.setValueAtTime(0.6, t);
    oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    osc.connect(oscGain).connect(masterGain);
    osc.start(t);
    osc.stop(t + 0.55);

    // «Треск»
    const noiseLen = 0.4;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * noiseLen, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 2);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    bp.Q.value = 0.8;

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.35, t);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, t + noiseLen);

    noise.connect(bp).connect(noiseGain).connect(masterGain);
    noise.start(t);
    noise.stop(t + noiseLen);
}

return { resumeOnGesture, playRocketLaunch, playBurst };
})();
// === ФОРМЫ ВЗРЫВА ===
function getBurstDirections(shape, count) {
const dirs = [];

if (shape === 'ring') {
    for (let i = 0; i < count; i++) {
    dirs.push({ angle: (Math.PI * 2 * i) / count, speed: 5.2 + rand(-0.3, 0.3) });
    }
    return dirs;
}

if (shape === 'heart') {
    for (let i = 0; i < count; i++) {
    const t = (Math.PI * 2 * i) / count;
    const hx = 16 * Math.pow(Math.sin(t), 3);
    const hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t)
                - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    const px = hx * 0.32;
    const py = -hy * 0.32;
    dirs.push({
        vx: px + rand(-0.15, 0.15),
        vy: py + rand(-0.15, 0.15)
    });
    }
    return dirs;
}

if (shape === 'star') {
    const points = 10;
    for (let i = 0; i < count; i++) {
    const t = (Math.PI * 2 * i) / count;
    const idx = Math.floor(t / (Math.PI * 2 / points));
    const r = (idx % 2 === 0) ? 6.2 : 2.6;
    dirs.push({ angle: t, speed: r + rand(-0.2, 0.2) });
    }
    return dirs;
}

// sphere
for (let i = 0; i < count; i++) {
    dirs.push({ angle: rand(0, Math.PI * 2), speed: rand(1.5, 6.5) });
}
return dirs;
}
// === ЧАСТИЦЫ И РАКЕТЫ ===
const particles = [];
const rockets   = [];

function spawnBurst(x, y, color, shape) {
const count = CONFIG.particlesPerBurst;
const dirs = getBurstDirections(shape || 'sphere', count);
const baseColor = color || randColor();

for (const d of dirs) {
    let vx, vy;
    if (d.vx !== undefined) { vx = d.vx; vy = d.vy; }
    else { vx = Math.cos(d.angle) * d.speed; vy = Math.sin(d.angle) * d.speed; }

    particles.push({
    x, y, vx, vy,
    life: 0,
    maxLife: rand(55, 95),
    color: baseColor,
    size: rand(1.2, 2.6)
    });
}

AudioEngine.playBurst();
}

function launchRocket(tx, ty, shape) {
const startX = tx !== undefined ? tx : rand(W * 0.2, W * 0.8);
const startY = ty !== undefined ? ty : (CONFIG.launchFromBottom ? H + 10 : H * 0.8);
const targetX = tx !== undefined ? tx : startX + rand(-80, 80);
const targetY = ty !== undefined ? ty : rand(H * 0.15, H * 0.45);

const dx = targetX - startX;
const dy = targetY - startY;
const dist = Math.hypot(dx, dy);
const frames = Math.max(12, dist / CONFIG.rocketSpeed);

rockets.push({
    x: startX, y: startY,
    vx: dx / frames,
    vy: dy / frames,
    targetY,
    color: randColor(),
    shape: shape || randomShape()
});

AudioEngine.playRocketLaunch();
}
// === АНИМАЦИЯ ===
let rafId = null;

function tick() {
ctx.globalCompositeOperation = 'source-over';
ctx.fillStyle = 'rgba(5, 6, 10, 0.22)';
ctx.fillRect(0, 0, W, H);

ctx.globalCompositeOperation = 'lighter';

// Ракеты
for (let i = rockets.length - 1; i >= 0; i--) {
    const r = rockets[i];
    r.x += r.vx;
    r.y += r.vy;
    r.vy += CONFIG.gravity * 0.4;

    ctx.beginPath();
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.arc(r.x, r.y, 2.2, 0, Math.PI * 2);
    ctx.fill();

    if (r.y <= r.targetY || r.vy >= 0) {
    spawnBurst(r.x, r.y, r.color, r.shape);
    rockets.splice(i, 1);
    }
}

// Частицы
for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.vx *= CONFIG.friction;
    p.vy *= CONFIG.friction;
    p.vy += CONFIG.gravity;
    p.x  += p.vx;
    p.y  += p.vy;
    p.life++;

    const t = p.life / p.maxLife;
    const alpha = Math.max(0, 1 - t);
    const size  = p.size * (1 - t * 0.6);

    ctx.beginPath();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = p.color;
    ctx.arc(p.x, p.y, size, 0, Math.PI * 2);
    ctx.fill();

    if (p.life >= p.maxLife || p.y > H + 40) {
    particles.splice(i, 1);
    }
}

ctx.globalAlpha = 1;

if (particles.length > CONFIG.maxParticles) {
    particles.splice(0, particles.length - CONFIG.maxParticles);
}

rafId = requestAnimationFrame(tick);
}

function start() { if (rafId == null) tick(); }
// === АВТО-ЗАПУСК ===
let autoTimer = null;

function scheduleAuto() {
if (!CONFIG.autoLaunch) return;
const delay = rand(CONFIG.autoIntervalMin, CONFIG.autoIntervalMax);
autoTimer = setTimeout(() => {
    launchRocket(undefined, undefined, randomShape());
    scheduleAuto();
}, delay);
}
// === КЛИК ПО ЭКРАНУ ===
if (CONFIG.clickToLaunch) {
window.addEventListener('pointerdown', (e) => {
    AudioEngine.resumeOnGesture();
    launchRocket(e.clientX, e.clientY, randomShape());
});
}
// === СТАРТ ===
start();
scheduleAuto();

// Управление из консоли (на случай, если понадобится)
window.Fireworks = {
launch: (x, y, shape) => launchRocket(x, y, shape),
start,
stop: () => { if (rafId != null) { cancelAnimationFrame(rafId); rafId = null; } },
clear: () => { particles.length = 0; rockets.length = 0; },
config: CONFIG
};
})();

