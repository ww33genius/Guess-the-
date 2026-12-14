const JUNK_REGEX = /\b(karaoke|tribute|ringtone|8-bit|lullaby|instrumental cover|made famous by|originally performed|workout remix|cover version|soundalike|nightcore|slowed|reverb|sped up)\b/i;

// Expansión puramente conceptual (sin nombres de artistas) para ampliar búsquedas generales
const CONCEPT_EXPANSIONS = [
  {
    pattern: /\b(opening|openings)\b/,
    queries: ["anime opening", "opening anime", "anime hits", "jpop anime"],
  },
  {
    pattern: /\b(ending|endings)\b/,
    queries: ["anime ending", "ending anime", "anime ost"],
  },
  {
    pattern: /\b(reggaeton antiguo|reggaeton viejo|perreo antiguo|old school reggaeton|reggaeton clasico)\b/,
    queries: ["reggaeton antiguo", "reggaeton clasico", "old school reggaeton", "perreo clasico"],
  },
  {
    pattern: /\b(rock en espanol|rock latino|rock nacional)\b/,
    queries: ["rock en espanol", "rock latino clasico", "rock nacional"],
  },
  {
    pattern: /\b(videojuegos|gaming|juegos|gamer)\b/,
    queries: ["video game music", "video game soundtrack", "gaming music"],
  },
  {
    pattern: /\b(80s|ochentas|anos 80)\b/,
    queries: ["80s hits", "clasicos 80s", "80s classics"],
  },
  {
    pattern: /\b(90s|noventas|anos 90)\b/,
    queries: ["90s hits", "clasicos 90s", "90s classics"],
  },
  {
    pattern: /\b(2000s|dosmil|anos 2000)\b/,
    queries: ["2000s hits", "clasicos 2000", "2000s classics"],
  },
];

let jsonpCounter = 0;

function shuffleList(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function cleanTrackTitle(title) {
  return title
    .replace(/\s*[\(\[][^)\]]*(feat\.|ft\.|remaster|live|version|edit|deluxe|remix|mix|bonus|ost|from\s)[^)\]]*[\)\]]/gi, "")
    .replace(/\s+-\s+(remaster|live|single|radio|acoustic|mono|stereo|deluxe).*$/i, "")
    .trim();
}

function normalizeText(str) {
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, "")
    .trim();
}

function normalizeKey(str) {
  return normalizeText(str).replace(/\s+/g, "");
}

function fetchJsonp(url, timeoutMs = 6500) {
  return new Promise((resolve, reject) => {
    const cbName = `dz_cb_${Date.now()}_${++jsonpCounter}`;
    const script = document.createElement("script");
    let settled = false;

    const cleanup = () => {
      if (script.parentNode) script.parentNode.removeChild(script);
      delete window[cbName];
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("JSONP_TIMEOUT"));
    }, timeoutMs);

    window[cbName] = (data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(data);
    };

    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(new Error("JSONP_ERROR"));
    };

    const sep = url.includes("?") ? "&" : "?";
    script.src = `${url}${sep}output=jsonp&callback=${cbName}`;
    document.head.appendChild(script);
  });
}

class CustomCatalog {
  constructor() {
    this.customQuery = "";
    this.buffer = [];
    this.playedKeys = new Set();
    this.isFetching = false;
  }

  setCustomQuery(query) {
    this.customQuery = query.trim();
    this.buffer = [];
    this.playedKeys.clear();
  }

  reshuffleBuffer() {
    if (this.buffer.length > 1) {
      this.buffer = shuffleList(this.buffer);
    } else {
      this.buffer = [];
    }
  }

  async getNextSong(retryDepth = 0) {
    if (this.buffer.length === 0) {
      await this.fillBuffer();
    }

    if (this.buffer.length === 0) {
      throw new Error("NO_RESULTS");
    }

    const song = this.buffer.pop();
    this.playedKeys.add(song.uniqueKey);

    if (!song.previewUrl) {
      const fallback = await this.fetchItunesFallback(`${song.title} ${song.artist}`);
      if (fallback) {
        song.previewUrl = fallback.previewUrl;
        if (!song.artwork) song.artwork = fallback.artwork;
      } else if (retryDepth < 6 && this.buffer.length > 0) {
        return this.getNextSong(retryDepth + 1);
      } else {
        throw new Error("NO_RESULTS");
      }
    }

    return song;
  }

  expandConcept(query) {
    const norm = normalizeText(query);
    for (const rule of CONCEPT_EXPANSIONS) {
      if (rule.pattern.test(norm)) {
        return rule.queries;
      }
    }
    return [query];
  }

  async fillBuffer() {
    if (this.isFetching) return;
    this.isFetching = true;

    try {
      const candidates = this.customQuery
        ? await this.discoverRecognizedTracks(this.customQuery)
        : await this.searchGlobalCharts();

      this.buffer.push(...shuffleList(candidates));
    } finally {
      this.isFetching = false;
    }
  }

  // Algoritmo de descubrimiento: cruza ranking individual de pista + consenso multi-playlist + iTunes
  async discoverRecognizedTracks(query) {
    const terms = this.expandConcept(query);
    const allowJunk = JUNK_REGEX.test(query);
    const trackMap = new Map();

    const registerTrack = (raw, sourceType) => {
      if (!raw.title || !raw.artist) return;
      if (!allowJunk && (JUNK_REGEX.test(raw.title) || JUNK_REGEX.test(raw.artist))) return;

      const cleanTitle = cleanTrackTitle(raw.title);
      if (!cleanTitle) return;

      const uniqueKey = `${normalizeKey(cleanTitle)}|${normalizeKey(raw.artist)}`;
      if (this.playedKeys.has(uniqueKey)) return;

      const rank = Number(raw.rank || 0);
      let entry = trackMap.get(uniqueKey);

      if (!entry) {
        entry = {
          uniqueKey,
          title: cleanTitle,
          rawTitle: raw.title,
          artist: raw.artist,
          genre: raw.genre || query,
          year: raw.year || "",
          previewUrl: raw.previewUrl || "",
          artwork: raw.artwork || "",
          rank,
          playlistAppearances: 0,
          inItunes: false,
        };
        trackMap.set(uniqueKey, entry);
      } else {
        if (rank > entry.rank) entry.rank = rank;
        if (!entry.previewUrl && raw.previewUrl) entry.previewUrl = raw.previewUrl;
        if (!entry.artwork && raw.artwork) entry.artwork = raw.artwork;
        if (!entry.year && raw.year) entry.year = raw.year;
      }

      if (sourceType === "playlist") entry.playlistAppearances += 1;
      if (sourceType === "itunes") entry.inItunes = true;
    };

    // Ejecutar en paralelo:
    // 1. Búsqueda directa por ranking de pista para cada término conceptual
    // 2. Consenso de las 6 playlists más populares del tema
    // 3. Top 50 de iTunes para validar reconocimiento cruzado
    const rankingPromises = terms.slice(0, 3).map((t) =>
      fetchJsonp(`https://api.deezer.com/search?q=${encodeURIComponent(t)}&order=RANKING&limit=50`)
    );

    const [playlistTracks, itunesTracks, ...rankingResults] = await Promise.all([
      this.fetchMultiPlaylistConsensus(terms[0]),
      this.fetchItunesPool(terms[0]),
      ...rankingPromises,
    ]);

    rankingResults.forEach((res) => {
      (res?.data || []).forEach((t) =>
        registerTrack(
          {
            title: t.title,
            artist: t.artist?.name || "",
            previewUrl: t.preview || "",
            artwork: t.album?.cover_medium || "",
            rank: t.rank || 0,
            genre: query,
          },
          "ranking"
        )
      );
    });

    playlistTracks.forEach((t) =>
      registerTrack(
        {
          title: t.title,
          artist: t.artist?.name || "",
          previewUrl: t.preview || "",
          artwork: t.album?.cover_medium || "",
          rank: t.rank || 0,
          genre: query,
        },
        "playlist"
      )
    );

    itunesTracks.forEach((t) => registerTrack(t, "itunes"));

    // Calcular Puntaje de Reconocimiento para cada canción:
    // Combina popularidad real de la pista (rank) + repetición en playlists + presencia en iTunes
    const scored = Array.from(trackMap.values()).map((item) => {
      const consensusBonus = item.playlistAppearances * 160000;
      const crossPlatformBonus = item.inItunes ? 120000 : 0;
      return {
        ...item,
        recognitionScore: item.rank + consensusBonus + crossPlatformBonus,
      };
    });

    // Ordenar de más reconocida a menos reconocida
    scored.sort((a, b) => b.recognitionScore - a.recognitionScore);

    // Filtro anti-desconocidas ("de mil visitas"):
    // Exige que la pista tenga alto volumen real de reproducciones (rank >= 360k),
    // o consenso en múltiples playlists (2+ playlists con rank >= 240k),
    // o validación cruzada con iTunes (rank >= 260k).
    const recognized = scored.filter(
      (item) =>
        item.rank >= 360000 ||
        (item.playlistAppearances >= 2 && item.rank >= 240000) ||
        (item.inItunes && item.rank >= 260000)
    );

    if (recognized.length >= 12) {
      return recognized.slice(0, 65);
    }

    // Si es un nicho muy específico con pocas pistas masivas, tomar el top 30 más conocido
    return scored.slice(0, 30);
  }

  // Extrae canciones de las 6 playlists más seguidas para medir qué temas se repiten por consenso
  async fetchMultiPlaylistConsensus(term) {
    try {
      const plRes = await fetchJsonp(
        `https://api.deezer.com/search/playlist?q=${encodeURIComponent(term)}&limit=10`
      );
      const topPlaylists = (plRes?.data || [])
        .filter((p) => p.id && p.nb_tracks >= 10)
        .slice(0, 6);

      if (topPlaylists.length === 0) return [];

      const details = await Promise.allSettled(
        topPlaylists.map((p) => fetchJsonp(`https://api.deezer.com/playlist/${p.id}`))
      );

      const tracks = [];
      details.forEach((d) => {
        if (d.status === "fulfilled" && d.value?.tracks?.data) {
          tracks.push(...d.value.tracks.data);
        }
      });
      return tracks;
    } catch (_) {
      return [];
    }
  }

  async fetchItunesPool(term) {
    try {
      const res = await fetch(
        `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=50`
      );
      const data = await res.json();
      return (data.results || []).map((t, index) => ({
        title: t.trackName,
        artist: t.artistName,
        previewUrl: t.previewUrl,
        artwork: t.artworkUrl100 ? t.artworkUrl100.replace("100x100bb", "300x300bb") : "",
        rank: Math.max(200000, 500000 - index * 6000),
        genre: t.primaryGenreName || "Música",
        year: t.releaseDate ? new Date(t.releaseDate).getFullYear() : "",
      }));
    } catch (_) {
      return [];
    }
  }

  // Mix Global: Top 100 mundial real
  async searchGlobalCharts() {
    try {
      const chart = await fetchJsonp("https://api.deezer.com/chart/0/tracks?limit=100");
      return (chart.data || []).map((t) => ({
        uniqueKey: `${normalizeKey(cleanTrackTitle(t.title))}|${normalizeKey(t.artist?.name || "")}`,
        title: cleanTrackTitle(t.title),
        rawTitle: t.title,
        artist: t.artist?.name || "",
        previewUrl: t.preview || "",
        artwork: t.album?.cover_medium || "",
        rank: t.rank || 800000,
        genre: "Top Global",
        year: "",
      }));
    } catch (_) {
      return this.fetchItunesPool("top hits");
    }
  }

  async fetchItunesFallback(term) {
    try {
      const res = await fetch(
        `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=1`
      );
      const data = await res.json();
      const t = data.results?.[0];
      if (!t || !t.previewUrl) return null;
      return {
        previewUrl: t.previewUrl,
        artwork: t.artworkUrl100 ? t.artworkUrl100.replace("100x100bb", "300x300bb") : "",
      };
    } catch (_) {
      return null;
    }
  }

  // Autocompletado en vivo ordenado por fama
  async searchLiveSuggestions(query) {
    try {
      const res = await fetchJsonp(
        `https://api.deezer.com/search?q=${encodeURIComponent(query)}&order=RANKING&limit=6`
      );
      const seen = new Set();
      return (res.data || [])
        .map((t) => ({
          title: cleanTrackTitle(t.title),
          artist: t.artist?.name || "",
        }))
        .filter((item) => {
          const key = `${item.title.toLowerCase()}|${item.artist.toLowerCase()}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
    } catch (_) {
      const res = await fetch(
        `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=6`
      ).then((r) => r.json());
      return (res.results || []).map((t) => ({
        title: cleanTrackTitle(t.trackName),
        artist: t.artistName,
      }));
    }
  }
}
