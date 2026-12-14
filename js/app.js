const SEEDS_EN = [
  "the", "you", "love", "night", "me", "in", "on", "to", "my", "all",
  "time", "day", "heart", "fire", "star", "dream", "baby", "blue", "run",
  "high", "light", "world", "back", "down", "way", "never", "one", "feel",
  "sweet", "dark", "sun", "rain", "dance", "lost", "eyes", "home", "wild"
];

const SEEDS_ES = [
  "la", "el", "te", "me", "no", "un", "de", "amor", "sol", "noche",
  "vida", "corazon", "fuego", "luz", "cielo", "mar", "beso", "alma",
  "tiempo", "luna", "baile", "calle", "sueno", "ojos", "loco", "nadie",
  "siempre", "todo", "mundo", "ella", "cuando", "quiero", "dime", "solo"
];

const SEEDS_JP = [
  "no", "ni", "wa", "to", "ka", "ko", "sa", "shi", "ai", "yume",
  "hikari", "sora", "kaze", "hoshi", "kokoro", "sekai", "mirai", "koi",
  "hana", "tsuki", "yoru", "uta", "kimi", "boku", "natsu", "ame"
];

// Temáticas conectadas a IDs de género reales de Apple Music
const THEMES = {
  all: {
    label: "🎲 Todos los géneros (Global)",
    genreIds: [14, 21, 12, 7, 18, 15, 16],
    countries: ["US", "MX", "ES", "GB"],
    seeds: [...SEEDS_EN, ...SEEDS_ES],
  },
  pop: {
    label: "🎤 Pop Internacional",
    genreIds: [14],
    countries: ["US", "GB"],
    seeds: SEEDS_EN,
  },
  rock: {
    label: "🎸 Rock",
    genreIds: [21],
    countries: ["US", "GB"],
    seeds: SEEDS_EN,
  },
  rock_es: {
    label: "⚡ Rock en Español",
    genreIds: [21, 12],
    countries: ["MX", "ES", "AR", "CL"],
    seeds: SEEDS_ES,
  },
  latino: {
    label: "💃 Pop Latino & Éxitos",
    genreIds: [12],
    countries: ["MX", "ES", "CO", "CL"],
    seeds: SEEDS_ES,
  },
  urbano: {
    label: "🔥 Urbano / Reggaeton / Trap",
    genreIds: [12, 18],
    countries: ["PR", "MX", "CO", "ES"],
    seeds: ["perreo", "reggaeton", "noche", "fuego", "bebe", "flow", "calle", "baile", "sola", "party", "bandido", "luna"],
  },
  electronic: {
    label: "🎧 Electrónica / Dance",
    genreIds: [7, 17],
    countries: ["US", "GB", "NL", "DE"],
    seeds: SEEDS_EN,
  },
  hiphop: {
    label: "🧢 Hip-Hop / Rap",
    genreIds: [18],
    countries: ["US", "GB"],
    seeds: SEEDS_EN,
  },
  classics_80s: {
    label: "📼 Clásicos de los 80s",
    genreIds: [14, 21, 15],
    countries: ["US", "GB"],
    seeds: SEEDS_EN,
    yearRange: [1980, 1989],
  },
  classics_90s: {
    label: "💿 Clásicos de los 90s",
    genreIds: [14, 21, 18],
    countries: ["US", "GB"],
    seeds: SEEDS_EN,
    yearRange: [1990, 1999],
  },
  anime: {
    label: "⛩️ Anime / J-Pop",
    genreIds: [29, 27],
    countries: ["JP", "US"],
    seeds: SEEDS_JP,
  },
  soundtracks: {
    label: "🎬 Bandas Sonoras (Cine/TV)",
    genreIds: [16],
    countries: ["US"],
    seeds: ["theme", "main", "suite", "love", "battle", "hero", "star", "dream", "final", "prologue"],
  },
};

const JUNK_REGEX = /\b(karaoke|tribute|ringtone|8-bit|lullaby|instrumental cover|made famous by|originally performed|workout remix)\b/i;

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

// Limpia ruido de metadatos de iTunes: "(Remastered 2011)", "(feat. X)", etc.
function cleanTrackTitle(title) {
  return title
    .replace(/\s*[\(\[][^)\]]*(feat\.|ft\.|remaster|live|version|edit|deluxe|remix|mix|bonus|ost|from\s)[^)\]]*[\)\]]/gi, "")
    .replace(/\s+-\s+(remaster|live|single|radio|acoustic|mono|stereo|deluxe).*$/i, "")
    .trim();
}

class InfiniteCatalog {
  constructor() {
    this.activeThemeKey = "all";
    this.buffer = [];
    this.playedTrackIds = new Set();
    this.isFetching = false;
  }

  setTheme(themeKey) {
    this.activeThemeKey = THEMES[themeKey] ? themeKey : "all";
    this.buffer = [];
  }

  // Extrae una canción aleatoria del búfer y recarga en segundo plano si baja de 15
  async getNextSong() {
    if (this.buffer.length === 0) {
      await this.fillBuffer();
    }

    if (this.buffer.length === 0) {
      throw new Error("No se pudieron obtener canciones de la API.");
    }

    const song = this.buffer.pop();
    this.playedTrackIds.add(song.trackId);

    if (this.buffer.length < 15 && !this.isFetching) {
      this.fillBuffer();
    }

    return song;
  }

  // Explora un sector aleatorio del catálogo de iTunes
  async fillBuffer() {
    if (this.isFetching) return;
    this.isFetching = true;

    const theme = THEMES[this.activeThemeKey];
    let attempts = 0;

    try {
      while (this.buffer.length < 25 && attempts < 4) {
        attempts++;
        const seed = pickRandom(theme.seeds);
        const genreId = pickRandom(theme.genreIds);
        const country = pickRandom(theme.countries);
        // Salto profundo aleatorio en el catálogo (0 a 200)
        const offset = Math.floor(Math.random() * 200);

        let tracks = await this.queryItunes({ seed, genreId, country, offset, limit: 200 });

        // Si el salto superó el total de resultados para esa semilla, reintentar desde 0
        if (tracks.length === 0 && offset > 0) {
          tracks = await this.queryItunes({ seed, genreId, country, offset: 0, limit: 200 });
        }

        const validTracks = tracks
          .filter((t) => {
            if (!t.previewUrl || !t.trackName || !t.artistName) return false;
            if (this.playedTrackIds.has(t.trackId)) return false;
            if (JUNK_REGEX.test(t.trackName) || JUNK_REGEX.test(t.artistName)) return false;

            if (theme.yearRange && t.releaseDate) {
              const year = new Date(t.releaseDate).getFullYear();
              if (year < theme.yearRange[0] || year > theme.yearRange[1]) return false;
            }
            return true;
          })
          .map((t) => ({
            trackId: t.trackId,
            title: cleanTrackTitle(t.trackName),
            rawTitle: t.trackName,
            artist: t.artistName,
            genre: t.primaryGenreName || theme.label,
            year: t.releaseDate ? new Date(t.releaseDate).getFullYear() : "",
            previewUrl: t.previewUrl,
            artwork: t.artworkUrl100 ? t.artworkUrl100.replace("100x100bb", "300x300bb") : "",
          }));

        // Mezcla Fisher-Yates del lote obtenido
        for (let i = validTracks.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [validTracks[i], validTracks[j]] = [validTracks[j], validTracks[i]];
        }

        // Evitar duplicados dentro del mismo búfer
        const existingIds = new Set(this.buffer.map((s) => s.trackId));
        validTracks.forEach((song) => {
          if (!existingIds.has(song.trackId)) {
            this.buffer.push(song);
            existingIds.add(song.trackId);
          }
        });
      }
    } finally {
      this.isFetching = false;
    }
  }

  async queryItunes({ seed, genreId, country, offset, limit }) {
    const url =
      `https://itunes.apple.com/search?term=${encodeURIComponent(seed)}` +
      `&media=music&entity=song&genreId=${genreId}&country=${country}` +
      `&limit=${limit}&offset=${offset}`;
    const res = await fetch(url);
    const data = await res.json();
    return data.results || [];
  }

  // Autocompletado en vivo contra todo el catálogo de iTunes
  async searchLiveSuggestions(query) {
    const theme = THEMES[this.activeThemeKey];
    const country = theme.countries[0] || "US";
    const url =
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}` +
      `&media=music&entity=song&country=${country}&limit=6`;

    const res = await fetch(url);
    const data = await res.json();

    const seen = new Set();
    return (data.results || [])
      .map((t) => ({
        title: cleanTrackTitle(t.trackName),
        artist: t.artistName,
      }))
      .filter((item) => {
        const key = `${item.title.toLowerCase()}|${item.artist.toLowerCase()}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }
}
