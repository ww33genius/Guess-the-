const JUNK_REGEX = /\b(karaoke|tribute|ringtone|8-bit|lullaby|instrumental cover|made famous by|originally performed|workout remix|cover version|soundalike|nightcore|slowed|reverb|sped up|en silencio)\b/i;

// Detecta artistas genéricos de compilaciones spam (ej. "Mix Reggaeton Antiguo")
const SPAM_ARTIST_REGEX = /\b(mix\s|exitos|clasicos|antiguo|hits\s20|top\s\d+|varios artistas|various artists|party mix|workout)\b/i;

// Descriptores conceptuales sin nombres de artistas
const CONCEPT_MAP = [
  { pattern: /\b(opening|openings)\b/, baseQuery: "anime opening" },
  { pattern: /\b(ending|endings)\b/, baseQuery: "anime ending" },
  { pattern: /\b(videojuegos|gaming|juegos|gamer)\b/, baseQuery: "video game soundtrack" },
  { pattern: /\b(peliculas|cine|soundtrack|bandas sonoras)\b/, baseQuery: "movie soundtrack" },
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

  // Analiza la búsqueda para detectar restricciones de época/año y limpiar el género base
  parseQueryIntent(rawQuery) {
    let norm = normalizeText(rawQuery);
    let minYear = null;
    let maxYear = null;

    // 1. Detectar palabras de antigüedad ("antiguo", "viejo", "clasico", "old school", "retro")
    if (/\b(antiguo|antigua|antiguos|antiguas|viejo|vieja|viejos|viejas|old school|oldschool)\b/.test(norm)) {
      minYear = 1970;
      maxYear = 2013;
      norm = norm.replace(/\b(antiguo|antigua|antiguos|antiguas|viejo|vieja|viejos|viejas|old school|oldschool)\b/g, "");
    } else if (/\b(clasico|clasica|clasicos|clasicas|retro)\b/.test(norm)) {
      minYear = 1960;
      maxYear = 2010;
      norm = norm.replace(/\b(clasico|clasica|clasicos|clasicas|retro)\b/g, "");
    }

    // 2. Detectar décadas explícitas ("80s", "90s", "2000s", "2010s", "ochentas", "noventas")
    if (/\b(70s|setentas|anos 70)\b/.test(norm)) {
      minYear = 1970;
      maxYear = 1979;
      norm = norm.replace(/\b(70s|setentas|anos 70)\b/g, "");
    } else if (/\b(80s|ochentas|anos 80)\b/.test(norm)) {
      minYear = 1980;
      maxYear = 1989;
      norm = norm.replace(/\b(80s|ochentas|anos 80)\b/g, "");
    } else if (/\b(90s|noventas|anos 90)\b/.test(norm)) {
      minYear = 1990;
      maxYear = 1999;
      norm = norm.replace(/\b(90s|noventas|anos 90)\b/g, "");
    } else if (/\b(2000s|dosmil|anos 2000)\b/.test(norm)) {
      minYear = 2000;
      maxYear = 2009;
      norm = norm.replace(/\b(2000s|dosmil|anos 2000)\b/g, "");
    } else if (/\b(2010s|anos 2010)\b/.test(norm)) {
      minYear = 2010;
      maxYear = 2019;
      norm = norm.replace(/\b(2010s|anos 2010)\b/g, "");
    }

    // 3. Detectar año exacto de 4 dígitos (ej. "2016", "1998")
    const exactYearMatch = norm.match(/\b(19\d{2}|20\d{2})\b/);
    if (exactYearMatch) {
      const y = Number(exactYearMatch[1]);
      minYear = y;
      maxYear = y;
      norm = norm.replace(exactYearMatch[0], "");
    }

    // Limpiar conectores sobrantes ("de", "los", "las", "del", "musica", "canciones")
    let coreQuery = norm
      .replace(/\b(de|los|las|del|el|la|musica|canciones|temas|hits)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (!coreQuery) {
      coreQuery = "hits";
    }

    // Mapear conceptos generales si aplican
    for (const rule of CONCEPT_MAP) {
      if (rule.pattern.test(coreQuery)) {
        coreQuery = rule.baseQuery;
        break;
      }
    }

    return {
      coreQuery,
      hasEraFilter: minYear !== null || maxYear !== null,
      minYear: minYear || 1900,
      maxYear: maxYear || new Date().getFullYear(),
    };
  }

  isYearValid(year, intent) {
    if (!intent.hasEraFilter) return true;
    if (!year || Number.isNaN(year)) return false;
    return year >= intent.minYear && year <= intent.maxYear;
  }

  async fillBuffer() {
    if (this.isFetching) return;
    this.isFetching = true;

    try {
      const candidates = this.customQuery
        ? await this.discoverPopularTracks(this.customQuery)
        : await this.searchGlobalCharts();

      this.buffer.push(...shuffleList(candidates));
    } finally {
      this.isFetching = false;
    }
  }

  // Motor principal: 100% basado en popularidad individual de canción (rank) + verificación de año real
  async discoverPopularTracks(rawQuery) {
    const intent = this.parseQueryIntent(rawQuery);
    const allowJunk = JUNK_REGEX.test(rawQuery);
    const trackMap = new Map();

    const registerCandidate = (raw, source) => {
      if (!raw.title || !raw.artist) return;
      if (!allowJunk && (JUNK_REGEX.test(raw.title) || JUNK_REGEX.test(raw.artist))) return;
      if (SPAM_ARTIST_REGEX.test(raw.artist)) return;

      const cleanTitle = cleanTrackTitle(raw.title);
      if (!cleanTitle) return;

      const uniqueKey = `${normalizeKey(cleanTitle)}|${normalizeKey(raw.artist)}`;
      if (this.playedKeys.has(uniqueKey)) return;

      const rank = Number(raw.rank || 0);
      const year = raw.year ? Number(raw.year) : null;
      let entry = trackMap.get(uniqueKey);

      if (!entry) {
        entry = {
          deezerId: raw.deezerId || null,
          uniqueKey,
          title: cleanTitle,
          rawTitle: raw.title,
          artist: raw.artist,
          genre: raw.genre || rawQuery,
          year,
          previewUrl: raw.previewUrl || "",
          artwork: raw.artwork || "",
          rank,
          inItunes: source === "itunes",
        };
        trackMap.set(uniqueKey, entry);
      } else {
        if (rank > entry.rank) entry.rank = rank;
        if (raw.deezerId && !entry.deezerId) entry.deezerId = raw.deezerId;
        if (!entry.previewUrl && raw.previewUrl) entry.previewUrl = raw.previewUrl;
        if (!entry.artwork && raw.artwork) entry.artwork = raw.artwork;
        if (source === "itunes") entry.inItunes = true;
        // Conservar siempre el año original más antiguo entre fuentes (evita reediciones en compilatorios)
        if (year && (!entry.year || year < entry.year)) {
          entry.year = year;
        }
      }
    };

    // 1. Consultar ranking individual de canciones en Deezer (sin playlists) + catálogo iTunes con fecha
    const encodedCore = encodeURIComponent(intent.coreQuery);
    const deezerUrls = [
      `https://api.deezer.com/search?q=${encodedCore}&order=RANKING&limit=100&index=0`,
      `https://api.deezer.com/search?q=${encodedCore}&order=RANKING&limit=100&index=100`,
    ];

    // Si busca música antigua/clásica, añadir una búsqueda con año ancla para rescatar clásicos históricos
    if (intent.hasEraFilter && intent.maxYear <= 2013) {
      const anchorYear = Math.min(intent.maxYear, 2006);
      deezerUrls.push(
        `https://api.deezer.com/search?q=${encodeURIComponent(`${intent.coreQuery} ${anchorYear}`)}&order=RANKING&limit=80`
      );
    }

    const [itunesTracks, ...deezerResponses] = await Promise.all([
      this.fetchItunesTracks(intent.coreQuery),
      ...deezerUrls.map((u) => fetchJsonp(u).catch(() => ({ data: [] }))),
    ]);

    deezerResponses.forEach((res) => {
      (res?.data || []).forEach((t) =>
        registerCandidate(
          {
            deezerId: t.id,
            title: t.title,
            artist: t.artist?.name || "",
            previewUrl: t.preview || "",
            artwork: t.album?.cover_medium || "",
            rank: t.rank || 0,
            genre: rawQuery,
          },
          "deezer"
        )
      );
    });

    itunesTracks.forEach((t) => registerCandidate(t, "itunes"));

    // 2. Ordenar por popularidad real de la canción (rank) de mayor a menor
    let candidates = Array.from(trackMap.values()).sort((a, b) => {
      const scoreA = a.rank + (a.inItunes ? 90000 : 0);
      const scoreB = b.rank + (b.inItunes ? 90000 : 0);
      return scoreB - scoreA;
    });

    // 3. Si hay filtro de época (ej. "antiguo", "90s", "2016"), verificar la fecha real de cada pista
    if (intent.hasEraFilter) {
      // Descartar de inmediato las que ya sabemos por iTunes que son de otro año
      const preFiltered = candidates.filter((c) => !c.year || this.isYearValid(c.year, intent));

      // Verificar en paralelo el release_date exacto en Deezer para los 55 candidatos más populares
      const toVerify = preFiltered.slice(0, 55);
      await Promise.allSettled(
        toVerify.map(async (item) => {
          if (!item.deezerId) return;
          const details = await fetchJsonp(`https://api.deezer.com/track/${item.deezerId}`, 4500);
          if (details?.release_date) {
            const dzYear = Number(details.release_date.slice(0, 4));
            if (!Number.isNaN(dzYear)) {
              item.year = item.year ? Math.min(item.year, dzYear) : dzYear;
            }
          }
          if (details?.rank && details.rank > item.rank) {
            item.rank = details.rank;
          }
        })
      );

      // Aplicar el filtro estricto de año: ninguna canción fuera de época puede pasar
      candidates = toVerify.filter((item) => this.isYearValid(item.year, intent));
    }

    // 4. Filtro de popularidad mínima para evitar canciones desconocidas ("de mil visitas")
    const popularOnly = candidates.filter((c) => c.rank >= 420000);
    if (popularOnly.length >= 10) {
      return popularOnly.slice(0, 55);
    }

    // Si es un género de nicho, quedarse con las 25 pistas más reproducidas que cumplan la época
    return candidates.slice(0, 25);
  }

  async fetchItunesTracks(term) {
    try {
      const encoded = encodeURIComponent(term);
      const [resUS, resMX] = await Promise.all([
        fetch(`https://itunes.apple.com/search?term=${encoded}&media=music&entity=song&country=US&limit=150`).then((r) => r.json()),
        fetch(`https://itunes.apple.com/search?term=${encoded}&media=music&entity=song&country=MX&limit=150`).then((r) => r.json()),
      ]);

      const combined = [...(resUS.results || []), ...(resMX.results || [])];
      return combined.map((t, index) => ({
        title: t.trackName,
        artist: t.artistName,
        previewUrl: t.previewUrl,
        artwork: t.artworkUrl100 ? t.artworkUrl100.replace("100x100bb", "300x300bb") : "",
        rank: Math.max(250000, 520000 - (index % 150) * 2000),
        genre: t.primaryGenreName || "Música",
        year: t.releaseDate ? new Date(t.releaseDate).getFullYear() : null,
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
        rank: t.rank || 850000,
        genre: "Top Global",
        year: "",
      }));
    } catch (_) {
      return this.fetchItunesTracks("top hits");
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
