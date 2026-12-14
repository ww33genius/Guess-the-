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

    if (this.buffer.length < 10 && !this.isFetching) {
      this.fillBuffer();
    }

    if (!song.previewUrl) {
      const fallback = await this.fetchItunesFallback(`${song.title} ${song.artist}`);
      if (fallback) {
        song.previewUrl = fallback.previewUrl;
        if (!song.artwork) song.artwork = fallback.artwork;
      } else if (retryDepth < 8 && this.buffer.length > 0) {
        return this.getNextSong(retryDepth + 1);
      } else {
        throw new Error("NO_RESULTS");
      }
    }

    return song;
  }

  parseQueryIntent(rawQuery) {
    let norm = normalizeText(rawQuery);
    let minYear = null;
    let maxYear = null;

    if (/\b(antiguo|antigua|antiguos|antiguas|viejo|vieja|viejos|viejas|old school|oldschool)\b/.test(norm)) {
      minYear = 1970;
      maxYear = 2013;
      norm = norm.replace(/\b(antiguo|antigua|antiguos|antiguas|viejo|vieja|viejos|viejas|old school|oldschool)\b/g, "");
    } else if (/\b(clasico|clasica|clasicos|clasicas|retro)\b/.test(norm)) {
      minYear = 1960;
      maxYear = 2010;
      norm = norm.replace(/\b(clasico|clasica|clasicos|clasicas|retro)\b/g, "");
    }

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

    const exactYearMatch = norm.match(/\b(19\d{2}|20\d{2})\b/);
    if (exactYearMatch) {
      const y = Number(exactYearMatch[1]);
      minYear = y;
      maxYear = y;
      norm = norm.replace(exactYearMatch[0], "");
    }

    let coreQuery = norm
      .replace(/\b(de|los|las|del|el|la|musica|canciones|temas|hits)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (!coreQuery) {
      coreQuery = "hits";
    }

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

  // Elige años representativos dentro del rango para ampliar el catálogo histórico
  getEraAnchorYears(intent) {
    if (!intent.hasEraFilter) return [];
    const span = intent.maxYear - intent.minYear;
    if (span === 0) return [intent.minYear];

    const candidates = [];
    for (let y = intent.minYear; y <= intent.maxYear; y += 2) {
      candidates.push(y);
    }
    return shuffleList(candidates).slice(0, 4);
  }

  async fillBuffer() {
    if (this.isFetching) return;
    this.isFetching = true;

    try {
      const candidates = this.customQuery
        ? await this.discoverPopularTracks(this.customQuery)
        : await this.searchGlobalCharts();

      const existingKeys = new Set(this.buffer.map((s) => s.uniqueKey));
      const fresh = candidates.filter((c) => !existingKeys.has(c.uniqueKey));
      this.buffer.push(...shuffleList(fresh));
    } finally {
      this.isFetching = false;
    }
  }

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
        if (year && (!entry.year || year < entry.year)) {
          entry.year = year;
        }
      }
    };

    const encodedCore = encodeURIComponent(intent.coreQuery);
    const offsetBase = Math.floor(Math.random() * 120);
    const deezerUrls = [
      `https://api.deezer.com/search?q=${encodedCore}&order=RANKING&limit=100&index=0`,
      `https://api.deezer.com/search?q=${encodedCore}&order=RANKING&limit=100&index=${offsetBase}`,
    ];

    if (intent.hasEraFilter) {
      const anchorYears = this.getEraAnchorYears(intent);
      anchorYears.forEach((yr) => {
        deezerUrls.push(
          `https://api.deezer.com/search?q=${encodeURIComponent(`${intent.coreQuery} ${yr}`)}&order=RANKING&limit=75`
        );
      });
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

    let candidates = Array.from(trackMap.values()).sort((a, b) => {
      const scoreA = a.rank + (a.inItunes ? 90000 : 0);
      const scoreB = b.rank + (b.inItunes ? 90000 : 0);
      return scoreB - scoreA;
    });

    if (intent.hasEraFilter) {
      const preFiltered = candidates.filter((c) => !c.year || this.isYearValid(c.year, intent));
      // Revisar hasta 140 candidatos mezclando los más populares con otros del lote
      const topSlice = preFiltered.slice(0, 80);
      const extraSlice = shuffleList(preFiltered.slice(80, 220)).slice(0, 60);
      const toVerify = [...topSlice, ...extraSlice];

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

      candidates = toVerify.filter((item) => this.isYearValid(item.year, intent));
    }

    const minRankThreshold = intent.hasEraFilter ? 240000 : 400000;
    const popularOnly = candidates.filter((c) => c.rank >= minRankThreshold);

    if (popularOnly.length >= 12) {
      return popularOnly.slice(0, 100);
    }

    return candidates.slice(0, 50);
  }

  async fetchItunesTracks(term) {
    try {
      const encoded = encodeURIComponent(term);
      const [resUS, resMX] = await Promise.all([
        fetch(`https://itunes.apple.com/search?term=${encoded}&media=music&entity=song&country=US&limit=200`).then((r) => r.json()),
        fetch(`https://itunes.apple.com/search?term=${encoded}&media=music&entity=song&country=MX&limit=200`).then((r) => r.json()),
      ]);

      const combined = [...(resUS.results || []), ...(resMX.results || [])];
      return combined.map((t, index) => ({
        title: t.trackName,
        artist: t.artistName,
        previewUrl: t.previewUrl,
        artwork: t.artworkUrl100 ? t.artworkUrl100.replace("100x100bb", "300x300bb") : "",
        rank: Math.max(220000, 520000 - (index % 200) * 1500),
        genre: t.primaryGenreName || "Música",
        year: t.releaseDate ? new Date(t.releaseDate).getFullYear() : null,
      }));
    } catch (_) {
      return [];
    }
  }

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