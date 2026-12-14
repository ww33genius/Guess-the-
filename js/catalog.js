const GLOBAL_SEEDS = [
  "love", "night", "heart", "fire", "star", "dream", "world", "dance",
  "amor", "noche", "fuego", "luna", "vida", "corazon", "cielo", "baile"
];

const JUNK_REGEX = /\b(karaoke|tribute|ringtone|8-bit|lullaby|instrumental cover|made famous by|originally performed|workout remix|cover version|soundalike)\b/i;

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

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

function normalizeKey(str) {
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

class CustomCatalog {
  constructor() {
    this.customQuery = ""; // Vacío = Mix Global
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

  async getNextSong() {
    if (this.buffer.length === 0) {
      await this.fillBuffer();
    }

    if (this.buffer.length === 0) {
      throw new Error("NO_RESULTS");
    }

    const song = this.buffer.pop();
    this.playedKeys.add(song.uniqueKey);

    // Recargar automáticamente en segundo plano si quedan pocas
    if (this.buffer.length < 10 && !this.isFetching) {
      this.fillBuffer();
    }

    return song;
  }

  async fillBuffer() {
    if (this.isFetching) return;
    this.isFetching = true;

    try {
      const rawTracks = this.customQuery
        ? await this.searchCustomTopic(this.customQuery)
        : await this.searchGlobalMix();

      const allowJunk = JUNK_REGEX.test(this.customQuery);
      const seenInBatch = new Set(this.buffer.map((s) => s.uniqueKey));

      const validTracks = rawTracks
        .filter((t) => {
          if (!t.previewUrl || !t.trackName || !t.artistName) return false;
          if (!allowJunk && (JUNK_REGEX.test(t.trackName) || JUNK_REGEX.test(t.artistName))) {
            return false;
          }

          const cleanTitle = cleanTrackTitle(t.trackName);
          const uniqueKey = `${normalizeKey(cleanTitle)}|${normalizeKey(t.artistName)}`;

          if (this.playedKeys.has(uniqueKey) || seenInBatch.has(uniqueKey)) {
            return false;
          }

          seenInBatch.add(uniqueKey);
          t._cleanTitle = cleanTitle;
          t._uniqueKey = uniqueKey;
          return true;
        })
        .map((t) => ({
          trackId: t.trackId,
          uniqueKey: t._uniqueKey,
          title: t._cleanTitle,
          rawTitle: t.trackName,
          artist: t.artistName,
          genre: t.primaryGenreName || "Música",
          year: t.releaseDate ? new Date(t.releaseDate).getFullYear() : "",
          previewUrl: t.previewUrl,
          artwork: t.artworkUrl100 ? t.artworkUrl100.replace("100x100bb", "300x300bb") : "",
        }));

      this.buffer.push(...shuffleList(validTracks));
    } finally {
      this.isFetching = false;
    }
  }

  // Búsqueda personalizada: combina pistas directas (US + MX) y álbumes recopilatorios
  async searchCustomTopic(query) {
    const encoded = encodeURIComponent(query);

    const [resUS, resMX] = await Promise.all([
      fetch(`https://itunes.apple.com/search?term=${encoded}&media=music&entity=song&country=US&limit=150`).then((r) => r.json()),
      fetch(`https://itunes.apple.com/search?term=${encoded}&media=music&entity=song&country=MX&limit=150`).then((r) => r.json()),
    ]);

    let tracks = [...(resUS.results || []), ...(resMX.results || [])];

    // Si hay pocos resultados directos (ej. "TikTok Hits 2026" o "Soundtrack X"), buscar dentro de álbumes
    if (tracks.length < 25) {
      const albumRes = await fetch(
        `https://itunes.apple.com/search?term=${encoded}&media=music&entity=album&limit=10`
      ).then((r) => r.json());

      const albumIds = (albumRes.results || [])
        .filter((a) => a.collectionId && !JUNK_REGEX.test(a.collectionName || ""))
        .slice(0, 4)
        .map((a) => a.collectionId);

      if (albumIds.length > 0) {
        const lookupRes = await fetch(
          `https://itunes.apple.com/lookup?id=${albumIds.join(",")}&entity=song`
        ).then((r) => r.json());

        const albumTracks = (lookupRes.results || []).filter((item) => item.wrapperType === "track");
        tracks = [...tracks, ...albumTracks];
      }
    }

    return tracks;
  }

  // Modo inicial por defecto antes de escribir una búsqueda
  async searchGlobalMix() {
    const seed = encodeURIComponent(pickRandom(GLOBAL_SEEDS));
    const offset = Math.floor(Math.random() * 120);
    const country = pickRandom(["US", "MX", "ES"]);

    const res = await fetch(
      `https://itunes.apple.com/search?term=${seed}&media=music&entity=song&country=${country}&limit=150&offset=${offset}`
    ).then((r) => r.json());

    return res.results || [];
  }

  // Autocompletado en vivo mientras escribes tu respuesta
  async searchLiveSuggestions(query) {
    const encoded = encodeURIComponent(query);
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encoded}&media=music&entity=song&limit=6`
    ).then((r) => r.json());

    const seen = new Set();
    return (res.results || [])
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
