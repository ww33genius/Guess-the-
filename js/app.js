const TIME_STEPS = [1, 2, 4, 7, 12, 20]; // Segundos desbloqueados por intento
const MAX_DURATION = TIME_STEPS[TIME_STEPS.length - 1];

const state = {
  category: "songs",
  items: [],
  playedIds: new Set(),
  currentItem: null,
  trackData: null,
  attempt: 0,
  history: [], // 'wrong' | 'skipped' | 'correct'
  isRoundOver: false,
  isPlaying: false,
  streak: Number(localStorage.getItem("guess_streak") || 0),
};

const audio = new Audio();
let rafId = null;

// Elementos del DOM
const els = {
  categorySelect: document.getElementById("categorySelect"),
  streakBadge: document.getElementById("streakBadge"),
  attemptsGrid: document.getElementById("attemptsGrid"),
  unlockedRange: document.getElementById("unlockedRange"),
  currentProgress: document.getElementById("currentProgress"),
  stepMarkers: document.getElementById("stepMarkers"),
  currentTimeLabel: document.getElementById("currentTimeLabel"),
  maxTimeLabel: document.getElementById("maxTimeLabel"),
  playBtn: document.getElementById("playBtn"),
  guessSection: document.getElementById("guessSection"),
  guessInput: document.getElementById("guessInput"),
  suggestionsList: document.getElementById("suggestionsList"),
  skipBtn: document.getElementById("skipBtn"),
  submitBtn: document.getElementById("submitBtn"),
  resultCard: document.getElementById("resultCard"),
  resultCover: document.getElementById("resultCover"),
  resultStatus: document.getElementById("resultStatus"),
  resultTitle: document.getElementById("resultTitle"),
  resultArtist: document.getElementById("resultArtist"),
  fullPreviewAudio: document.getElementById("fullPreviewAudio"),
  shareBtn: document.getElementById("shareBtn"),
  nextBtn: document.getElementById("nextBtn"),
};

// Normaliza texto para ignorar tildes, mayúsculas y signos
function normalize(str) {
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, "")
    .trim();
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// Dibuja las marcas de segundos en la barra de progreso
function renderStepMarkers() {
  els.stepMarkers.innerHTML = TIME_STEPS.slice(0, -1)
    .map((sec) => `<div class="step-marker" style="left: ${(sec / MAX_DURATION) * 100}%"></div>`)
    .join("");
}

// Consulta iTunes Lookup API por ID (con fallback por query si cambia de región)
async function fetchTrackFromItunes(item) {
  let track = null;

  if (item.itunesId) {
    const res = await fetch(`https://itunes.apple.com/lookup?id=${encodeURIComponent(item.itunesId)}`);
    const data = await res.json();
    track = data.results?.find((r) => r.previewUrl) || null;
  }

  if (!track && item.query) {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(item.query)}&media=music&limit=1`
    );
    const data = await res.json();
    track = data.results?.[0] || null;
  }

  if (!track || !track.previewUrl) {
    throw new Error("No se encontró vista previa de audio para esta canción.");
  }

  return {
    previewUrl: track.previewUrl,
    artwork: track.artworkUrl100 ? track.artworkUrl100.replace("100x100bb", "300x300bb") : "",
  };
}

// Carga el JSON de la categoría activa
async function loadCategory(category) {
  state.category = category;
  state.playedIds.clear();
  const res = await fetch(`data/${category}.json`);
  state.items = await res.json();
  startNewRound();
}

// Inicia una nueva ronda
async function startNewRound() {
  stopAudio();
  els.fullPreviewAudio.pause();
  els.fullPreviewAudio.src = "";

  state.attempt = 0;
  state.history = [];
  state.isRoundOver = false;

  els.resultCard.classList.add("hidden");
  els.guessSection.classList.remove("hidden");
  els.guessInput.value = "";
  els.suggestionsList.innerHTML = "";
  els.playBtn.disabled = true;
  els.playBtn.textContent = "Cargando audio...";
  els.streakBadge.textContent = `🔥 Racha: ${state.streak}`;

  // Elegir una canción no repetida
  let available = state.items.filter((i) => !state.playedIds.has(i.id));
  if (available.length === 0) {
    state.playedIds.clear();
    available = state.items;
  }

  state.currentItem = available[Math.floor(Math.random() * available.length)];
  state.playedIds.add(state.currentItem.id);

  renderAttempts();
  updateProgressUI();

  try {
    state.trackData = await fetchTrackFromItunes(state.currentItem);
    audio.src = state.trackData.previewUrl;
    els.playBtn.disabled = false;
    els.playBtn.textContent = "▶ Escuchar fragmento";
  } catch (err) {
    els.playBtn.textContent = "⚠️ Error al cargar audio (reintentando...)";
    setTimeout(startNewRound, 1500);
  }
}

function renderAttempts() {
  let html = "";
  for (let i = 0; i < TIME_STEPS.length; i++) {
    const entry = state.history[i];
    if (entry) {
      html += `<div class="attempt-slot ${entry.type}">${escapeHtml(entry.label)}</div>`;
    } else if (i === state.attempt && !state.isRoundOver) {
      html += `<div class="attempt-slot active">Intento ${i + 1} (${TIME_STEPS[i]}s)</div>`;
    } else {
      html += `<div class="attempt-slot"></div>`;
    }
  }
  els.attemptsGrid.innerHTML = html;
}

function updateProgressUI() {
  const unlocked = TIME_STEPS[Math.min(state.attempt, TIME_STEPS.length - 1)];
  els.unlockedRange.style.width = `${(unlocked / MAX_DURATION) * 100}%`;
  els.maxTimeLabel.textContent = `${unlocked.toFixed(1)}s desbloqueados`;

  if (state.attempt < TIME_STEPS.length - 1) {
    const diff = TIME_STEPS[state.attempt + 1] - TIME_STEPS[state.attempt];
    els.skipBtn.textContent = `Saltar (+${diff}s)`;
  } else {
    els.skipBtn.textContent = "Rendirse";
  }
}

// Control de reproducción cronometrada
function togglePlay() {
  if (state.isPlaying) {
    stopAudio();
  } else {
    audio.currentTime = 0;
    audio.play();
    state.isPlaying = true;
    els.playBtn.textContent = "⏸ Pausar";
    trackPlayback();
  }
}

function stopAudio() {
  audio.pause();
  audio.currentTime = 0;
  state.isPlaying = false;
  cancelAnimationFrame(rafId);
  els.currentProgress.style.width = "0%";
  els.currentTimeLabel.textContent = "0.0s";
  if (!els.playBtn.disabled) {
    els.playBtn.textContent = "▶ Escuchar fragmento";
  }
}

function trackPlayback() {
  const limit = TIME_STEPS[Math.min(state.attempt, TIME_STEPS.length - 1)];
  if (audio.currentTime >= limit || audio.ended) {
    stopAudio();
    return;
  }
  els.currentProgress.style.width = `${(audio.currentTime / MAX_DURATION) * 100}%`;
  els.currentTimeLabel.textContent = `${audio.currentTime.toFixed(1)}s`;
  rafId = requestAnimationFrame(trackPlayback);
}

// Evaluación de respuestas
function handleGuess() {
  const raw = els.guessInput.value.trim();
  if (!raw || state.isRoundOver) return;

  const userNorm = normalize(raw);
  const titleNorm = normalize(state.currentItem.title);
  const fullNorm = normalize(`${state.currentItem.title} ${state.currentItem.artist}`);
  const aliases = (state.currentItem.aliases || []).map(normalize);

  const isMatch =
    userNorm === titleNorm ||
    userNorm === fullNorm ||
    aliases.includes(userNorm) ||
    (userNorm.length >= 4 && titleNorm.includes(userNorm));

  els.guessInput.value = "";
  els.suggestionsList.innerHTML = "";

  if (isMatch) {
    state.history.push({
      type: "correct",
      label: `✅ ${state.currentItem.title} - ${state.currentItem.artist}`,
    });
    endRound(true);
  } else {
    state.history.push({ type: "wrong", label: `❌ ${raw}` });
    advanceAttempt();
  }
}

function handleSkip() {
  if (state.isRoundOver) return;
  state.history.push({ type: "skipped", label: "⏭️ Saltado" });
  advanceAttempt();
}

function advanceAttempt() {
  state.attempt++;
  if (state.attempt >= TIME_STEPS.length) {
    endRound(false);
  } else {
    renderAttempts();
    updateProgressUI();
  }
}

function endRound(won) {
  state.isRoundOver = true;
  stopAudio();
  renderAttempts();

  if (won) {
    state.streak++;
    els.resultStatus.textContent = `🎉 ¡Adivinado en el intento ${state.attempt + 1}!`;
    els.resultStatus.style.color = "var(--accent)";
  } else {
    state.streak = 0;
    els.resultStatus.textContent = "💀 Se acabaron los intentos";
    els.resultStatus.style.color = "var(--danger)";
  }

  localStorage.setItem("guess_streak", state.streak);
  els.streakBadge.textContent = `🔥 Racha: ${state.streak}`;

  els.resultCover.src = state.trackData.artwork;
  els.resultTitle.textContent = state.currentItem.title;
  els.resultArtist.textContent = state.currentItem.artist;
  els.fullPreviewAudio.src = state.trackData.previewUrl;

  els.guessSection.classList.add("hidden");
  els.resultCard.classList.remove("hidden");
}

// Autocompletado dinámico desde el JSON
function updateSuggestions() {
  const query = normalize(els.guessInput.value);
  if (!query) {
    els.suggestionsList.innerHTML = "";
    return;
  }

  const matches = state.items
    .filter((item) => {
      const label = normalize(`${item.title} ${item.artist}`);
      return label.includes(query);
    })
    .slice(0, 6);

  els.suggestionsList.innerHTML = matches
    .map(
      (m) =>
        `<li data-value="${escapeHtml(m.title)}">${escapeHtml(m.title)} — <small>${escapeHtml(
          m.artist
        )}</small></li>`
    )
    .join("");
}

// Compartir resultado estilo Wordle
function shareResult() {
  const squares = Array.from({ length: TIME_STEPS.length }, (_, i) => {
    const h = state.history[i];
    if (!h) return "⬜";
    if (h.type === "correct") return "🟩";
    if (h.type === "skipped") return "🟨";
    return "🟥";
  }).join("");

  const text = `🎧 Guess Hub (${state.currentItem.title})\n${squares}\n🔥 Racha: ${state.streak}`;
  navigator.clipboard.writeText(text);
  els.shareBtn.textContent = "✅ ¡Copiado!";
  setTimeout(() => (els.shareBtn.textContent = "📋 Compartir"), 2000);
}

// Eventos
els.playBtn.addEventListener("click", togglePlay);
els.submitBtn.addEventListener("click", handleGuess);
els.skipBtn.addEventListener("click", handleSkip);
els.nextBtn.addEventListener("click", startNewRound);
els.shareBtn.addEventListener("click", shareResult);
els.guessInput.addEventListener("input", updateSuggestions);
els.guessInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") handleGuess();
});
els.suggestionsList.addEventListener("click", (e) => {
  const li = e.target.closest("li");
  if (li) {
    els.guessInput.value = li.dataset.value;
    els.suggestionsList.innerHTML = "";
    handleGuess();
  }
});
els.categorySelect.addEventListener("change", (e) => loadCategory(e.target.value));

// Inicialización
renderStepMarkers();
loadCategory("songs");
