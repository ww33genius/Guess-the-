const TIME_STEPS = [1, 2, 4, 7, 12, 20];
const MAX_DURATION = TIME_STEPS[TIME_STEPS.length - 1];

const catalog = new InfiniteCatalog();
const audio = new Audio();
let rafId = null;
let searchDebounce = null;

const state = {
  currentSong: null,
  attempt: 0,
  history: [],
  isRoundOver: false,
  isPlaying: false,
  streak: Number(localStorage.getItem("guess_streak") || 0),
};

const els = {
  genreSelect: document.getElementById("genreSelect"),
  newPoolBtn: document.getElementById("newPoolBtn"),
  poolBadge: document.getElementById("poolBadge"),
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
  resultMeta: document.getElementById("resultMeta"),
  fullPreviewAudio: document.getElementById("fullPreviewAudio"),
  shareBtn: document.getElementById("shareBtn"),
  nextBtn: document.getElementById("nextBtn"),
};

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

function populateThemes() {
  els.genreSelect.innerHTML = Object.entries(THEMES)
    .map(([key, cfg]) => `<option value="${key}">${cfg.label}</option>`)
    .join("");
}

function renderStepMarkers() {
  els.stepMarkers.innerHTML = TIME_STEPS.slice(0, -1)
    .map((sec) => `<div class="step-marker" style="left: ${(sec / MAX_DURATION) * 100}%"></div>`)
    .join("");
}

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
  els.playBtn.textContent = "Buscando canción aleatoria...";
  els.streakBadge.textContent = `🔥 Racha: ${state.streak}`;

  renderAttempts();
  updateProgressUI();

  try {
    state.currentSong = await catalog.getNextSong();
    audio.src = state.currentSong.previewUrl;
    els.poolBadge.textContent = `∞ Búfer: ${catalog.buffer.length}`;
    els.playBtn.disabled = false;
    els.playBtn.textContent = "▶ Escuchar fragmento";
  } catch (err) {
    els.playBtn.textContent = "⚠️ Reintentando conexión...";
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

function handleGuess() {
  const raw = els.guessInput.value.trim();
  if (!raw || state.isRoundOver || !state.currentSong) return;

  const userNorm = normalize(raw);
  const titleNorm = normalize(state.currentSong.title);
  const rawTitleNorm = normalize(state.currentSong.rawTitle);
  const fullNorm = normalize(`${state.currentSong.title} ${state.currentSong.artist}`);

  const isMatch =
    userNorm === titleNorm ||
    userNorm === rawTitleNorm ||
    userNorm === fullNorm ||
    (userNorm.length >= 4 && titleNorm.includes(userNorm));

  els.guessInput.value = "";
  els.suggestionsList.innerHTML = "";

  if (isMatch) {
    state.history.push({
      type: "correct",
      label: `✅ ${state.currentSong.title} — ${state.currentSong.artist}`,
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

  els.resultCover.src = state.currentSong.artwork;
  els.resultTitle.textContent = state.currentSong.title;
  els.resultArtist.textContent = state.currentSong.artist;
  els.resultMeta.textContent = `${state.currentSong.genre}${
    state.currentSong.year ? ` • ${state.currentSong.year}` : ""
  }`;
  els.fullPreviewAudio.src = state.currentSong.previewUrl;

  els.guessSection.classList.add("hidden");
  els.resultCard.classList.remove("hidden");
}

// Autocompletado en tiempo real sobre todo iTunes
function handleInputAutocomplete() {
  clearTimeout(searchDebounce);
  const query = els.guessInput.value.trim();

  if (query.length < 2) {
    els.suggestionsList.innerHTML = "";
    return;
  }

  searchDebounce = setTimeout(async () => {
    try {
      const suggestions = await catalog.searchLiveSuggestions(query);

      // Asegurar que si la canción actual coincide con lo escrito, aparezca en la lista
      if (
        state.currentSong &&
        normalize(`${state.currentSong.title} ${state.currentSong.artist}`).includes(normalize(query))
      ) {
        const alreadyIncluded = suggestions.some(
          (s) => normalize(s.title) === normalize(state.currentSong.title)
        );
        if (!alreadyIncluded) {
          suggestions.unshift({
            title: state.currentSong.title,
            artist: state.currentSong.artist,
          });
        }
      }

      els.suggestionsList.innerHTML = suggestions
        .slice(0, 6)
        .map(
          (s) =>
            `<li data-value="${escapeHtml(s.title)}">${escapeHtml(s.title)} — <small>${escapeHtml(
              s.artist
            )}</small></li>`
        )
        .join("");
    } catch (_) {
      els.suggestionsList.innerHTML = "";
    }
  }, 250);
}

function shareResult() {
  const squares = Array.from({ length: TIME_STEPS.length }, (_, i) => {
    const h = state.history[i];
    if (!h) return "⬜";
    if (h.type === "correct") return "🟩";
    if (h.type === "skipped") return "🟨";
    return "🟥";
  }).join("");

  const themeLabel = THEMES[catalog.activeThemeKey].label;
  const text = `🎧 Guess Hub [${themeLabel}]\n${squares}\n🔥 Racha: ${state.streak}`;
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

els.genreSelect.addEventListener("change", (e) => {
  catalog.setTheme(e.target.value);
  startNewRound();
});

els.newPoolBtn.addEventListener("click", () => {
  catalog.setTheme(catalog.activeThemeKey);
  startNewRound();
});

els.guessInput.addEventListener("input", handleInputAutocomplete);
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

// Inicio
populateThemes();
renderStepMarkers();
startNewRound();
