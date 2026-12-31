const VIDEOS = [
{ title: 'Регги в ночи 1993', src: '../video/Lada Dens Reggi.mp4' },
{ title: 'Не буду с тобой 1996', src: '../video/Lada Dens Ne budu s toboy.mp4' },
{ title: 'Танцы у моря 1994', src: '../video/Lada Dens Tanci u mora.mp4' },
{ title: 'Ла-ла-ла 2004', src: '../video/Zanna Friske La-la-la.mp4' },
{ title: 'Новый герой 1989', src: '../video/Ovseenko Noviy geroy.mp4' },
{ title: 'Малиновка 1980', src: '../video/Verasi Malinovka.mp4' },
{ title: 'Я у бабушки живу 1981', src: '../video/Verasi U babushki.mp4' },
{ title: 'Завируха 1982', src: '../video/Verasi Zaviruha.mp4' },
{ title: 'Карнавал 1984', src: '../video/Verasi Karnaval.mp4' },
{ title: 'Уж я к ней и так и этак 1984', src: '../video/Verasi Uz ya s ney.mp4' },
{ title: 'Звезда любви 1986', src: '../video/Verasi Zvezda.mp4' },
{ title: 'Караван 1986', src: '../video/Verasi Karavan.mp4' },
{ title: 'Музыка для всех 1986', src: '../video/Verasi Muzika dlay vseh.mp4' },
{ title: 'Прощальный бал 1986', src: '../video/Verasi Proshalniy bal.mp4' },
{ title: 'Вологда 1976', src: '../video/Pesnari Vologda.mp4' },
{ title: 'Ксюша 1991', src: '../video/Apina Ksusha.mp4' },
{ title: 'Улица Любви 1992', src: '../video/Apina Ulitsa lubvi.mp4' },
{ title: 'Ты выбираешь сам 1999', src: '../video/Strelki Vibiraesh sam.mp4' },
{ title: 'Я буду жить 2007', src: '../video/Dayneko Ya budu zhit.mp4' },
{ title: 'Полосатая жизнь 1977', src: '../video/Polosataya zhizn.mp4' },
{ title: 'Доктор Петров 1993', src: '../video/Senchukova Doktor Petrov.mp4' },
{ title: 'Девочка-Ночь 1993', src: '../video/Lada Dens Devochka-noch.mp4' },
{ title: 'Ночь 1995', src: '../video/NochGubin.mp4' }
];
const LOOP_PLAYLIST    = true;
const PREVIEW_W        = 90;   // ширина canvas превью (размер превью-кадра)
const PREVIEW_THROTTLE = 80;    // мс между seek'ами
const CACHE_BUCKET_SEC = 2;     // гранулярность кэша (сек)
const CACHE_MAX        = 250;   // макс. кадров в кэше
// === ЭЛЕМЕНТЫ ===
const player      = document.getElementById('player');
const status      = document.getElementById('status');
const playlist    = document.getElementById('playlist');
const progressBar = document.getElementById('progressBar');
const countdown   = document.getElementById('countdown');
const prevBtn     = document.getElementById('prevBtn');
const nextBtn     = document.getElementById('nextBtn');
// === СОСТОЯНИЕ ===
let index = 0;
const progressMap   = VIDEOS.map(() => 0);
const durations     = VIDEOS.map(() => null);
const playlistItems = [];
const barSegments   = [];
let pendingSeek = null;   // отложенный seek основного player
// --- Скрытый видео-элемент для генерации превью ---
const previewVideo = document.createElement('video');
previewVideo.preload = 'auto';
previewVideo.muted = true;
previewVideo.playsInline = true;
previewVideo.style.display = 'none';
document.body.appendChild(previewVideo);
let previewVideoIndex = -1;    // какое видео сейчас загружено в previewVideo
let previewSeekTarget = null;  // {videoIdx, time, canvas, previewEl}
let previewTimer = null;       // таймер троттлинга
let previewLastSeek = 0;       // timestamp последнего seek
let pendingPreviewRequest = null; // {videoIdx, frac, canvas, previewEl} — ждёт duration
let pendingSeekForPreview = null; // {videoIdx, time, canvas, previewEl} — ждёт metadata
// --- Кэш кадров: key `${videoIdx}:${bucket}` > ImageBitmap ---
const frameCache = new Map();
// --- Активный drag ---
let drag = null; // {videoIdx, wrap, bar, canvas, previewEl, timeEl, pointerId}
// === УТИЛИТЫ ===
function formatTime(s) {
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
    return `${m}:${String(sec).padStart(2,'0')}`;
}
function fractionFromEvent(e, bar) {
    const rect = bar.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
}
// === ПРЕДЗАГРУЗКА ДЛИТЕЛЬНОСТЕЙ ===
VIDEOS.forEach((v, i) => {
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    probe.src = v.src;
    probe.addEventListener('loadedmetadata', () => {
    if (isFinite(probe.duration) && probe.duration > 0) durations[i] = probe.duration;
    });
    probe.addEventListener('error', () => {});
});
// === КЭШ КАДРОВ ===
function bucketFor(videoIdx, time) {
    return `${videoIdx}:${Math.floor(time / CACHE_BUCKET_SEC)}`;
}
function getCachedFrame(videoIdx, time) {
    const key = bucketFor(videoIdx, time);
    const val = frameCache.get(key);
    if (val) {   // LRU: перемещаем в конец
    frameCache.delete(key);
    frameCache.set(key, val);
    }
    return val;
}
function putCachedFrame(videoIdx, time, bitmap) {
    const key = bucketFor(videoIdx, time);
    if (frameCache.has(key)) { if (bitmap.close) bitmap.close(); return; }
    if (frameCache.size >= CACHE_MAX) {
    const firstKey = frameCache.keys().next().value;
    const old = frameCache.get(firstKey);
    if (old && old.close) old.close();
    frameCache.delete(firstKey);
    }
    frameCache.set(key, bitmap);
}
// === ПОСТРОЕНИЕ СПИСКА И СЕГМЕНТОВ ===
VIDEOS.forEach((v, i) => {
    const li = document.createElement('li');
    li.innerHTML = `
    <div class="item-label">
        <span>${v.title}</span>
        <span class="item-pct">0%</span>
    </div>
    <div class="item-bar-wrap">
        <div class="item-bar"><div class="item-fill"></div></div>
        <div class="item-preview">
        <canvas width="${PREVIEW_W}" height="90"></canvas>
        <div class="preview-time"></div>
        </div>
    </div>
    `;
    li.addEventListener('click', () => load(i, true));
    playlist.appendChild(li);
    playlistItems.push(li);
    const wrap    = li.querySelector('.item-bar-wrap');
    const bar     = li.querySelector('.item-bar');
    const preview = li.querySelector('.item-preview');
    const canvas  = preview.querySelector('canvas');
    const timeEl  = preview.querySelector('.preview-time');
    // Общий помощник: показать превью в позиции курсора
    const showPreviewAt = (e) => {
    const frac = fractionFromEvent(e, bar);
    preview.style.left = (frac * 100) + '%';
    preview.style.opacity = '1';
    const dur = durations[i];
    timeEl.textContent = dur ? formatTime(dur * frac) : Math.round(frac * 100) + '%';
    requestPreview(i, frac, canvas, preview);
    return frac;
    };
    // --- Hover (не drag) ---
    wrap.addEventListener('pointermove', (e) => {
    if (drag && drag.videoIdx === i) return; // drag обрабатывается ниже
    showPreviewAt(e);
    });
    wrap.addEventListener('pointerleave', () => {
    if (!drag) preview.style.opacity = '0';
    });
    // --- Drag ---
    wrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return; // только левая кнопка (или тач)
    e.preventDefault();
    e.stopPropagation();
    try { wrap.setPointerCapture(e.pointerId); } catch {}
    wrap.classList.add('dragging');
    drag = { videoIdx: i, wrap, bar, canvas, previewEl: preview, timeEl, pointerId: e.pointerId };
    showPreviewAt(e);
    });
    wrap.addEventListener('pointermove', (e) => {
    if (!drag || drag.videoIdx !== i) return;
    showPreviewAt(e);
    });
    wrap.addEventListener('pointerup', (e) => {
    if (!drag || drag.videoIdx !== i) return;
    const frac = fractionFromEvent(e, bar);
    drag = null;
    wrap.classList.remove('dragging');
    try { wrap.releasePointerCapture(e.pointerId); } catch {}
    preview.style.opacity = '0';
    seekTo(i, frac);
    });
    wrap.addEventListener('pointercancel', () => {
    if (!drag || drag.videoIdx !== i) return;
    drag = null;
    wrap.classList.remove('dragging');
    preview.style.opacity = '0';
    });
    // Клик по полосе не должен запускать загрузку карточки с начала
    wrap.addEventListener('click', (e) => e.stopPropagation());
    // --- Сегмент общего прогресс-бара ---
    const seg = document.createElement('div');
    seg.className = 'segment';
    seg.title = v.title;
    const fill = document.createElement('div');
    fill.className = 'fill';
    seg.appendChild(fill);
    seg.addEventListener('click', () => load(i, true));
    progressBar.appendChild(seg);
    barSegments.push(seg);
});
// === PREVIEW: загрузка источника, seek, отрисовка, кэш ===
function ensurePreviewSource(videoIdx) {
    if (previewVideoIndex === videoIdx) return;
    previewVideoIndex = videoIdx;
    previewVideo.src = VIDEOS[videoIdx].src;
    previewVideo.load();
    previewLastSeek = 0;
    if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; }
}
function getDuration(videoIdx) {
    if (durations[videoIdx] > 0 && isFinite(durations[videoIdx])) return durations[videoIdx];
    if (previewVideoIndex === videoIdx &&
        previewVideo.duration > 0 && isFinite(previewVideo.duration)) {
    durations[videoIdx] = previewVideo.duration;
    return previewVideo.duration;
    }
    return null;
}
function requestPreview(videoIdx, frac, canvas, previewEl) {
    const dur = getDuration(videoIdx);
    if (!dur) {
    // ждём duration (probe или metadata previewVideo)
    pendingPreviewRequest = { videoIdx, frac, canvas, previewEl };
    ensurePreviewSource(videoIdx);
    return;
    }
    const time = frac * dur;
    const cached = getCachedFrame(videoIdx, time);
    if (cached) {
    drawBitmap(canvas, previewEl, cached);
    return;
    }
    ensurePreviewSource(videoIdx);
    scheduleSeek(videoIdx, time, canvas, previewEl);
}
function scheduleSeek(videoIdx, time, canvas, previewEl) {
    if (previewVideoIndex !== videoIdx ||
        !isFinite(previewVideo.duration) || !previewVideo.duration) {
    pendingSeekForPreview = { videoIdx, time, canvas, previewEl };
    previewEl.classList.add('loading');
    return;
    }
    const now  = performance.now();
    const wait = PREVIEW_THROTTLE - (now - previewLastSeek);
    if (wait > 0) {
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
        previewTimer = null;
        commitSeek(videoIdx, time, canvas, previewEl);
    }, wait);
    return;
    }
    commitSeek(videoIdx, time, canvas, previewEl);
}
function commitSeek(videoIdx, time, canvas, previewEl) {
    if (previewVideoIndex !== videoIdx ||
        !isFinite(previewVideo.duration) || !previewVideo.duration) {
    pendingSeekForPreview = { videoIdx, time, canvas, previewEl };
    previewEl.classList.add('loading');
    return;
    }
    previewLastSeek = performance.now();
    previewSeekTarget = { videoIdx, time, canvas, previewEl };
    if (Math.abs(previewVideo.currentTime - time) < 0.05) {
    drawPreviewDirect(canvas, previewEl);
    return;
    }
    previewEl.classList.add('loading');
    previewVideo.currentTime = time;
}
// --- Отрисовка ---
function fitCanvas(canvas, vw, vh) {
    if (!vw || !vh) return;
    const h = Math.round(canvas.width / (vw / vh));
    if (canvas.height !== h) canvas.height = h;
}
function drawBitmap(canvas, previewEl, bitmap) {
    fitCanvas(canvas, bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (previewEl) previewEl.classList.remove('loading');
}
function drawPreviewDirect(canvas, previewEl) {
    if (!previewVideo.videoWidth) return;
    fitCanvas(canvas, previewVideo.videoWidth, previewVideo.videoHeight);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(previewVideo, 0, 0, canvas.width, canvas.height);
    if (previewEl) previewEl.classList.remove('loading');
}
// --- События previewVideo ---
previewVideo.addEventListener('seeked', () => {
    if (!previewSeekTarget) return;
    const target = previewSeekTarget;
    previewSeekTarget = null;

    drawPreviewDirect(target.canvas, target.previewEl);
    // Кэшируем кадр асинхронно (ImageBitmap — лёгкий и быстрый)
    if (typeof createImageBitmap === 'function') {
    createImageBitmap(previewVideo)
        .then(bmp => putCachedFrame(target.videoIdx, target.time, bmp))
        .catch(() => {});
    }
});
previewVideo.addEventListener('loadedmetadata', () => {
    if (!isFinite(previewVideo.duration) || !previewVideo.duration) return;
    durations[previewVideoIndex] = previewVideo.duration;
    // Отложенный запрос превью (ждал duration)
    if (pendingPreviewRequest && pendingPreviewRequest.videoIdx === previewVideoIndex) {
    const req = pendingPreviewRequest;
    pendingPreviewRequest = null;
    requestPreview(req.videoIdx, req.frac, req.canvas, req.previewEl);
    }
    // Отложенный seek (ждал metadata)
    if (pendingSeekForPreview && pendingSeekForPreview.videoIdx === previewVideoIndex) {
    const t = pendingSeekForPreview;
    pendingSeekForPreview = null;
    commitSeek(t.videoIdx, t.time, t.canvas, t.previewEl);
    }
});
// === ПЕРЕХОД К ПОЗИЦИИ ===
function seekTo(i, frac) {
    if (i === index) {
    if (player.duration && isFinite(player.duration) && player.duration > 0) {
        player.currentTime = frac * player.duration;
    } else {
        pendingSeek = { index: i, frac };
    }
    } else {
    pendingSeek = { index: i, frac };
    load(i, true);
    }
}
// === ЗАГРУЗКА ВИДЕО ===
function load(i, autoplay = true) {
    index = i;
    player.src = VIDEOS[index].src;
    player.load();

    playlistItems.forEach((li, k) => li.classList.toggle('active', k === index));
    status.textContent = `Видео ${index + 1} из ${VIDEOS.length} — ${VIDEOS[index].title}`;
    updateNavButtons();
    renderProgress(0);
    updateCountdown();

    if (autoplay) {
    const p = player.play();
    if (p && p.catch) p.catch(() => { status.textContent += ' — нажмите ▶'; });
    }
}
// === НАВИГАЦИЯ ===
function updateNavButtons() {
    const isFirst = index === 0;
    const isLast  = index === VIDEOS.length - 1;
    prevBtn.disabled = isFirst && !LOOP_PLAYLIST;
    nextBtn.disabled = isLast  && !LOOP_PLAYLIST;
}
function next() {
    const isLast = index === VIDEOS.length - 1;
    if (isLast && !LOOP_PLAYLIST) { status.textContent = 'Плейлист завершён'; updateNavButtons(); return; }
    load((index + 1) % VIDEOS.length);
}
function prev() {
    const isFirst = index === 0;
    if (isFirst && !LOOP_PLAYLIST) { status.textContent = 'Начало плейлиста'; updateNavButtons(); return; }
    load((index - 1 + VIDEOS.length) % VIDEOS.length);
}
// === ПРОГРЕСС ===
function renderProgress(frac) {
    if (frac > progressMap[index]) progressMap[index] = frac;

    barSegments.forEach((seg, i) => {
    seg.querySelector('.fill').style.width = (progressMap[i] * 100) + '%';
    });

    playlistItems.forEach((li, i) => {
    const p = progressMap[i];
    li.querySelector('.item-fill').style.width = (p * 100) + '%';
    li.querySelector('.item-pct').textContent = Math.round(p * 100) + '%';
    li.classList.toggle('done', p >= 0.98);
    });
}
function updateCountdown() {
    if (!player.duration || isNaN(player.duration)) {
    countdown.textContent = 'До следующего: --:--';
    return;
    }
    countdown.textContent = `До следующего: ${formatTime(player.duration - player.currentTime)}`;
}
// === СОБЫТИЯ ОСНОВНОГО ВИДЕО ===
player.addEventListener('ended', () => {
    progressMap[index] = 1;
    renderProgress(1);
    next();
});
player.addEventListener('error', () => {
    console.warn('Ошибка загрузки:', VIDEOS[index].src);
    next();
});
player.addEventListener('loadedmetadata', () => {
    if (isFinite(player.duration) && player.duration > 0) durations[index] = player.duration;
    if (pendingSeek && pendingSeek.index === index) {
    const f = pendingSeek.frac;
    pendingSeek = null;
    if (player.duration) {
        player.currentTime = f * player.duration;
        renderProgress(f);
        updateCountdown();
        return;
    }
    }
    renderProgress(0);
    updateCountdown();
});
player.addEventListener('timeupdate', () => {
    const frac = player.duration ? player.currentTime / player.duration : 0;
    renderProgress(frac);
    updateCountdown();
});
player.addEventListener('seeked', () => {
    const frac = player.duration ? player.currentTime / player.duration : 0;
    renderProgress(frac);
    updateCountdown();
});
// === КНОПКИ ===
nextBtn.addEventListener('click', next);
prevBtn.addEventListener('click', prev);
// === ГОРЯЧИЕ КЛАВИШИ ===
document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && t.closest && t.closest('input, textarea, [contenteditable]')) return;

    const onVideo  = t && t.tagName === 'VIDEO';
    const onButton = t && t.tagName === 'BUTTON';

    switch (e.key) {
    case 'ArrowRight': case 'n': case 'N': e.preventDefault(); next(); break;
    case 'ArrowLeft':  case 'p': case 'P': e.preventDefault(); prev(); break;
    case ' ':
        if (onVideo || onButton) return;
        e.preventDefault();
        if (player.paused) player.play().catch(() => {});
        else player.pause();
        break;
    case 'm': case 'M': e.preventDefault(); player.muted = !player.muted; break;
    case 'Home': e.preventDefault(); load(0, true); break;
    case 'End':  e.preventDefault(); load(VIDEOS.length - 1, true); break;
    }
});
// === СТАРТ ===
load(0);

