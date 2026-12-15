const API = window.KINOX_API || (window.location.origin.startsWith("http") ? window.location.origin : "http://127.0.0.1:8000");

const GENRE_PILLS = ["All", "Hindi", "Action", "Comedy", "Romance", "Thriller", "Fantasy", "Adventure", "Horror", "Sci-Fi"];

const PAGE_QUOTES = {
  home: { text: "Cinema is a matter of what's in the frame and what's out.", author: "MARTIN SCORSESE • KINOX PRO ARCHIVE" },
  2: { text: "Movies touch our hearts and awaken our vision, and change the way we see things.", author: "KINOX PRO MOVIE VAULT" },
  5: { text: "Great stories don't end in two hours — they live across seasons.", author: "KINOX PRO SERIES COLLECTION" },
  8: { text: "Whatever you lose, you'll find it again. But what you throw away you'll never get back.", author: "KENSHIN HIMURA • ANIME ARCHIVE" },
};

let prefs = {
  quality: localStorage.getItem("zs_quality") || "1080",
  autoNext: localStorage.getItem("zs_autonext") !== "0",
  subSize: localStorage.getItem("zs_subsize") || "22",
  autoSub: localStorage.getItem("zs_autosub") !== "0",
};

let state = {
  subjectId: "",
  title: "",
  description: "",
  poster: "",
  metaLine: "",
  type: 2,
  se: 1,
  ep: 1,
  seasons: [],
  dubs: [],
  related: [],
  homeCache: null,
  dashPlayer: null,
  captions: [],
  activeSubIdx: -1,
  activeCues: [],
  subOffset: 0,
  playRequestId: 0,
  tokenRefreshedOnce: false,
};

// ================= SMART FILENAME & DOWNLOAD URL BUILDER =================
function buildDownloadFilename(resolution) {
  const cleanTitle = (state.title || "KINOX_Stream")
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const resTag = resolution ? ` (${resolution}p)` : "";
  const isMovie = state.type === 1 || state.se === 0;
  if (isMovie) {
    return `${cleanTitle}${resTag} - KINOX PRO.mp4`;
  }
  const sePad = String(state.se || 1).padStart(2, "0");
  const epPad = String(state.ep || 1).padStart(2, "0");
  return `${cleanTitle} - S${sePad}E${epPad}${resTag} - KINOX PRO.mp4`;
}

function buildDownloadUrl(fileObj) {
  const fname = buildDownloadFilename(fileObj.resolution);
  if (fileObj.proxyPlayUrl) {
    const sep = fileObj.proxyPlayUrl.includes("?") ? "&" : "?";
    return `${fileObj.proxyPlayUrl}${sep}download=1&filename=${encodeURIComponent(fname)}`;
  }
  if (fileObj.url) {
    return `${API}/api/proxy?url=${encodeURIComponent(fileObj.url)}&download=1&filename=${encodeURIComponent(fname)}`;
  }
  return "#";
}

// ================= HARD PLAYBACK STOP & LOADER =================
function setPlayerLoader(active, text = "Loading stream...") {
  const loader = document.getElementById("kpLoader");
  const label = document.getElementById("kpLoaderText");
  if (!loader) return;
  if (label) label.textContent = text;
  loader.classList.toggle("active", active);
}

function stopPlayback() {
  state.playRequestId += 1;
  const video = document.getElementById("videoPlayer");
  if (state.dashPlayer) {
    try {
      state.dashPlayer.reset();
    } catch (_) {}
    state.dashPlayer = null;
  }
  if (video) {
    try {
      video.pause();
      video.onerror = null;
      video.onloadedmetadata = null;
      video.onplaying = null;
      video.onwaiting = null;
      video.removeAttribute("src");
      video.load();
    } catch (_) {}
  }
  state.activeCues = [];
  const overlay = document.getElementById("subOverlay");
  if (overlay) overlay.innerHTML = "";
  setPlayerLoader(false);
}

// ================= CLEAN HISTORY ROUTER =================
function navigateTo(path, push = true) {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  if (push && window.location.pathname !== cleanPath) {
    window.history.pushState({ path: cleanPath }, "", cleanPath);
  }
  routePath(cleanPath);
}

function routePath(pathname) {
  const p = (pathname || "/").replace(/\/+$/, "") || "/home";

  if (!p.startsWith("/watch/")) {
    stopPlayback();
  }

  if (p === "/" || p === "/home") {
    loadHomeView();
  } else if (p === "/movies") {
    loadTabHub(2, "Movies", "nav-movies");
  } else if (p === "/series") {
    loadTabHub(5, "Series", "nav-series");
  } else if (p === "/anime") {
    loadTabHub(8, "Anime", "nav-anime");
  } else if (p.startsWith("/info/")) {
    const id = decodeURIComponent(p.split("/")[2] || "");
    if (id) openInfoPage(id);
    else loadHomeView();
  } else if (p.startsWith("/watch/")) {
    const parts = p.split("/");
    const id = decodeURIComponent(parts[2] || "");
    const se = parseInt(parts[3] || "1", 10);
    const ep = parseInt(parts[4] || "1", 10);
    if (id) openWatchPage(id, state.title || "Loading...", se, ep);
    else loadHomeView();
  } else {
    loadHomeView();
  }
}

window.addEventListener("popstate", () => {
  routePath(window.location.pathname);
});

// ================= APP PREFERENCES =================
function toggleAppSettings(open) {
  const m = document.getElementById("appSettingsModal");
  if (open) {
    document.getElementById("prefQuality").value = prefs.quality;
    document.getElementById("prefAutoNext").value = prefs.autoNext ? "1" : "0";
    document.getElementById("prefSubSize").value = prefs.subSize;
    document.getElementById("prefAutoSub").value = prefs.autoSub ? "1" : "0";
    m.classList.add("open");
  } else {
    m.classList.remove("open");
  }
}

function saveAppPrefs() {
  prefs.quality = document.getElementById("prefQuality").value;
  prefs.autoNext = document.getElementById("prefAutoNext").value === "1";
  prefs.subSize = document.getElementById("prefSubSize").value;
  prefs.autoSub = document.getElementById("prefAutoSub").value === "1";

  localStorage.setItem("zs_quality", prefs.quality);
  localStorage.setItem("zs_autonext", prefs.autoNext ? "1" : "0");
  localStorage.setItem("zs_subsize", prefs.subSize);
  localStorage.setItem("zs_autosub", prefs.autoSub ? "1" : "0");

  document.getElementById("subOverlay").style.fontSize = prefs.subSize + "px";
  document.getElementById("playerSubSizeRange").value = prefs.subSize;
  const btn = document.getElementById("autoNextBtn");
  btn.textContent = `Auto Next: ${prefs.autoNext ? "ON" : "OFF"}`;
  btn.classList.toggle("active", prefs.autoNext);
}

// ================= VIEW HELPERS & TOP 10 =================
function setActiveRail(railId) {
  document.querySelectorAll(".rail-btn").forEach((b) => b.classList.remove("active"));
  if (railId) document.getElementById(railId)?.classList.add("active");
}

function showView(name) {
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.getElementById("view-" + name).classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderTop10(items, headingText = "Top 10 Right Now") {
  document.getElementById("top10Heading").textContent = headingText;
  const top10El = document.getElementById("top10List");
  top10El.innerHTML = "";
  (items || []).slice(0, 10).forEach((item, idx) => {
    const row = document.createElement("div");
    row.className = "top10-item";
    row.innerHTML = `
      <span class="top10-rank">#${idx + 1}</span>
      <img src="${item.poster || ""}" alt="" loading="lazy" />
      <div style="min-width:0; flex:1;">
        <div class="media-title">${item.title}</div>
        <div class="media-meta"><span>${item.type === 1 ? "Movie" : "Series"}</span><span>★ ${item.rating || "8.2"}</span></div>
      </div>
    `;
    row.onclick = () => {
      state.title = item.title;
      state.poster = item.poster;
      state.description = item.description;
      state.type = item.type;
      navigateTo(`/info/${item.subjectId}`);
    };
    top10El.appendChild(row);
  });
}

function renderHero(heroItem, badgeText = "● FEATURED PREMIERE") {
  if (!heroItem) return;
  document.getElementById("heroBadge").textContent = badgeText;
  document.getElementById("heroBg").src = heroItem.banner || heroItem.poster;
  document.getElementById("heroTitle").textContent = heroItem.title;
  document.getElementById("heroDesc").textContent = heroItem.description || heroItem.genre || "Stream in Full HD with Hindi & Multi-Audio.";
  document.getElementById("heroStats").innerHTML = `<span>${heroItem.type === 1 ? "MOVIE" : "SERIES"}</span><span>•</span><span>★ ${heroItem.rating || "8.5"}</span><span>•</span><span>${heroItem.year || "2026"}</span><span>•</span><span>${heroItem.genre || ""}</span>`;
  document.getElementById("heroWatchBtn").onclick = () => {
    state.title = heroItem.title;
    state.poster = heroItem.poster;
    state.description = heroItem.description;
    state.type = heroItem.type;
    const se = heroItem.type === 1 ? 0 : 1;
    navigateTo(`/watch/${heroItem.subjectId}/${se}/1`);
  };
  document.getElementById("heroInfoBtn").onclick = () => {
    state.title = heroItem.title;
    state.poster = heroItem.poster;
    state.description = heroItem.description;
    state.type = heroItem.type;
    navigateTo(`/info/${heroItem.subjectId}`);
  };
}

function renderCards(containerId, items) {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.innerHTML = "";
  (items || []).forEach((item) => {
    const card = document.createElement("div");
    card.className = "media-card";
    const typeLabel = item.type === 1 ? "MOVIE" : "SERIES";
    card.innerHTML = `
      <div class="media-poster">
        <img src="${item.poster || ""}" alt="" loading="lazy" />
        <span class="media-badge">${item.corner || typeLabel}</span>
      </div>
      <div class="media-info">
        <div class="media-title">${item.title}</div>
        <div class="media-meta">
          <span>${item.year || ""}</span>
          <span>★ ${item.rating || "8.0"}</span>
        </div>
      </div>
    `;
    card.onclick = () => {
      state.title = item.title;
      state.poster = item.poster;
      state.description = item.description;
      state.type = item.type;
      navigateTo(`/info/${item.subjectId}`);
    };
    el.appendChild(card);
  });
}

function setPageQuote(key) {
  const q = PAGE_QUOTES[key] || PAGE_QUOTES.home;
  document.getElementById("homeQuoteText").textContent = q.text;
  document.getElementById("homeQuoteAuthor").textContent = `— ${q.author}`;
}

function buildTitleQuote(d) {
  if (d.description) {
    const firstSentence = d.description.split(".")[0].trim();
    if (firstSentence.length > 15) return `“${firstSentence}.”`;
  }
  const g = (d.genre || "").toLowerCase();
  if (g.includes("anime")) return "“Every journey begins with a single step beyond your limits.”";
  if (g.includes("action")) return "“When the odds are impossible, legends step forward.”";
  return "“Every frame tells a story worth remembering.”";
}

// ================= HOME & CATEGORY HUBS =================
async function loadHomeView() {
  showView("home");
  setActiveRail("nav-home");
  clearSearch();
  setPageQuote("home");
  document.getElementById("defaultHomeRows").style.display = "block";
  document.getElementById("tabHubRows").style.display = "none";

  if (!state.homeCache) {
    state.homeCache = await fetch(`${API}/api/home`).then((r) => r.json());
  }
  const res = state.homeCache;
  renderHero((res.hero && res.hero[0]) || (res.trending && res.trending[0]), "● TRENDING IN INDIA");
  renderCards("gridTrending", res.trending);
  renderCards("gridMovies", res.movies);
  renderCards("gridSeries", res.series);
  renderCards("gridAnime", res.anime);
  renderTop10(res.top10, "Top 10 Right Now");
}

async function loadTabHub(tabId, label, railId) {
  showView("home");
  setActiveRail(railId);
  clearSearch();
  setPageQuote(tabId);
  document.getElementById("defaultHomeRows").style.display = "none";
  const hubContainer = document.getElementById("tabHubRows");
  hubContainer.style.display = "block";
  hubContainer.innerHTML = `<div class="sec-head"><h2 class="sec-title">Loading ${label}...</h2></div>`;

  const data = await fetch(`${API}/api/tab/${tabId}`).then((r) => r.json());
  if (data.banners && data.banners.length) {
    renderHero(data.banners[0], `● ${label.toUpperCase()} SPOTLIGHT`);
  }

  renderTop10(data.top10, `Top 10 ${label}`);

  hubContainer.innerHTML = "";
  (data.rows || []).forEach((row, idx) => {
    const secId = `hub-row-${tabId}-${idx}`;
    const head = document.createElement("div");
    head.className = "sec-head";
    head.innerHTML = `<h2 class="sec-title">${row.title}</h2>`;
    const grid = document.createElement("div");
    grid.className = "card-grid";
    grid.id = secId;
    hubContainer.appendChild(head);
    hubContainer.appendChild(grid);
    renderCards(secId, row.items);
  });
}

// ================= WORD-BY-WORD LIVE SEARCH =================
let suggestTimer = null;
const searchInput = document.getElementById("searchInput");
const suggestDropdown = document.getElementById("suggestDropdown");

searchInput.addEventListener("input", () => {
  clearTimeout(suggestTimer);
  const q = searchInput.value.trim();
  if (!q) {
    suggestDropdown.classList.remove("open");
    return;
  }
  suggestTimer = setTimeout(async () => {
    const data = await fetch(`${API}/api/suggest?q=${encodeURIComponent(q)}`).then((r) => r.json());
    let html = "";
    if (data.words && data.words.length) {
      html += `<div class="suggest-words">` + data.words.map((w) => `<span class="suggest-chip" onclick="pickSuggestWord('${w.title.replace(/'/g, "\\'")}')">${w.title}</span>`).join("") + `</div>`;
    }
    (data.titles || []).forEach((t) => {
      html += `
        <div class="suggest-item" onclick="suggestDropdown.classList.remove('open'); state.title='${t.title.replace(/'/g, "\\'")}'; state.poster='${t.poster || ""}'; navigateTo('/info/${t.subjectId}')">
          <img src="${t.poster || ""}" alt="" />
          <div>
            <div style="font-size:13px; font-weight:700;">${t.title}</div>
            <div class="suggest-meta">${t.type === 1 ? "Movie" : "Series"} • ${t.year || ""} • ★ ${t.rating || "N/A"}</div>
          </div>
        </div>
      `;
    });
    suggestDropdown.innerHTML = html;
    suggestDropdown.classList.toggle("open", Boolean(html));
  }, 220);
});

searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    suggestDropdown.classList.remove("open");
    runSearch(searchInput.value.trim());
  }
});

document.addEventListener("click", (e) => {
  if (!document.getElementById("searchWrap").contains(e.target)) {
    suggestDropdown.classList.remove("open");
  }
});

function pickSuggestWord(word) {
  searchInput.value = word;
  suggestDropdown.classList.remove("open");
  runSearch(word);
}

async function runSearch(q) {
  if (!q) return;
  showView("home");
  const sec = document.getElementById("searchResultsSection");
  sec.style.display = "block";
  document.getElementById("searchResultHeading").textContent = `Searching "${q}"...`;
  const res = await fetch(`${API}/api/search?q=${encodeURIComponent(q)}`).then((r) => r.json());
  document.getElementById("searchResultHeading").textContent = `Results for "${q}" (${res.count})`;
  renderCards("searchGrid", res.results);
}

function clearSearch() {
  document.getElementById("searchResultsSection").style.display = "none";
  searchInput.value = "";
}

// ================= INFO / DETAILS PAGE =================
async function openInfoPage(subjectId) {
  showView("info");
  setActiveRail(null);
  state.subjectId = subjectId;

  document.getElementById("infoTitle").textContent = state.title || "Loading...";
  document.getElementById("infoCrumbTitle").textContent = state.title || "Details";
  document.getElementById("infoPoster").src = state.poster || "";
  document.getElementById("infoDesc").textContent = state.description || "Fetching details...";
  document.getElementById("infoDubsRow").innerHTML = "";
  document.getElementById("infoEpGrid").innerHTML = "";
  document.getElementById("infoRelatedGrid").innerHTML = "";

  const data = await fetch(`${API}/api/detail/${subjectId}`).then((r) => r.json());
  const d = data.detail || {};
  state.title = d.title || state.title || "Stream";
  state.description = d.description || state.description || "";
  state.poster = d.poster || state.poster || "";
  state.type = d.type || state.type || 2;
  state.seasons = data.seasons && data.seasons.length ? data.seasons : [{ se: state.type === 1 ? 0 : 1, maxEp: 1 }];
  state.dubs = data.dubs || [];
  state.related = data.related || [];

  const isMovie = state.type === 1 || (state.seasons.length === 1 && state.seasons[0].se === 0);
  if (isMovie) state.type = 1;

  state.metaLine = [isMovie ? "FULL MOVIE" : "SERIES", d.year, d.country, d.rating ? `★ ${d.rating}` : ""].filter(Boolean).join(" • ");

  document.getElementById("infoTitle").textContent = state.title;
  document.getElementById("infoCrumbTitle").textContent = state.title;
  if (state.poster) document.getElementById("infoPoster").src = state.poster;
  document.getElementById("infoDesc").textContent = state.description || "Available to stream in Full HD with multi-language audio and subtitles.";
  document.getElementById("infoQuoteBox").textContent = buildTitleQuote(d);

  document.getElementById("infoMetaPills").innerHTML = [isMovie ? "FULL MOVIE" : "TV / SERIES", d.year, d.country, d.genre, d.rating ? `★ ${d.rating}` : ""]
    .filter(Boolean)
    .map((x) => `<span class="info-pill">${x}</span>`)
    .join("");

  const playBtn = document.getElementById("infoPlayEp1Btn");
  playBtn.textContent = isMovie ? "▶ Watch Full Movie" : "▶ Play Episode 1";
  playBtn.onclick = () => navigateTo(`/watch/${subjectId}/${isMovie ? 0 : 1}/1`);

  const dubsRow = document.getElementById("infoDubsRow");
  dubsRow.innerHTML = "";
  (state.dubs.length ? state.dubs : [{ subjectId, lanName: "Default Audio" }]).forEach((dub) => {
    const card = document.createElement("div");
    card.className = `wo-card ${String(dub.subjectId) === String(subjectId) ? "active" : ""}`;
    card.innerHTML = `<div style="font-size:11px; color:var(--brand); font-weight:700;">AUDIO TRACK</div><div style="font-size:14px; font-weight:700; margin-top:4px;">${dub.lanName}</div>`;
    card.onclick = () => {
      state.title = `${state.title.split("[")[0].trim()} [${dub.lanName}]`;
      navigateTo(`/info/${dub.subjectId}`);
    };
    dubsRow.appendChild(card);
  });

  const seriesBlock = document.getElementById("infoSeriesBlock");
  if (isMovie) {
    seriesBlock.style.display = "none";
  } else {
    seriesBlock.style.display = "block";
    const seTabs = document.getElementById("infoSeasonTabs");
    seTabs.innerHTML = "";
    state.seasons.forEach((s, idx) => {
      const btn = document.createElement("button");
      btn.className = `cat-pill ${idx === 0 ? "active" : ""}`;
      btn.textContent = `Season ${s.se}`;
      btn.onclick = () => {
        document.querySelectorAll("#infoSeasonTabs .cat-pill").forEach((x) => x.classList.remove("active"));
        btn.classList.add("active");
        renderInfoEpisodes(s.se, s.maxEp || 1, d.banner || state.poster);
      };
      seTabs.appendChild(btn);
    });
    renderInfoEpisodes(state.seasons[0].se, state.seasons[0].maxEp || 1, d.banner || state.poster);
  }

  renderCards("infoRelatedGrid", state.related);
}

function renderInfoEpisodes(se, maxEp, thumb) {
  const grid = document.getElementById("infoEpGrid");
  grid.innerHTML = "";
  for (let i = 1; i <= maxEp; i++) {
    const card = document.createElement("div");
    card.className = "media-card";
    card.innerHTML = `
      <div class="media-poster" style="aspect-ratio:16/9;">
        <img src="${thumb || ""}" alt="" loading="lazy" />
        <span class="media-badge">EP ${i}</span>
      </div>
      <div class="media-info">
        <div class="media-title">Episode ${i}</div>
        <div class="media-meta"><span>Season ${se}</span><span>▶ Play</span></div>
      </div>
    `;
    card.onclick = () => navigateTo(`/watch/${state.subjectId}/${se}/${i}`);
    grid.appendChild(card);
  }
}

// ================= WATCH / CUSTOM CINEMA PLAYER =================
async function openWatchPage(subjectId, titleHint, se = 1, ep = 1, preserveTime = null) {
  showView("watch");
  setActiveRail(null);
  stopPlayback();

  const prevId = state.subjectId;
  state.subjectId = subjectId;
  if (titleHint && titleHint !== "Loading...") state.title = titleHint;
  state.se = se;
  state.ep = ep;

  const isMovieInitial = se === 0 || state.type === 1;
  document.getElementById("watchCrumbInfo").textContent = state.title || "Title";
  document.getElementById("watchCrumbInfo").onclick = () => navigateTo(`/info/${subjectId}`);
  document.getElementById("watchTitle").textContent = isMovieInitial ? `${state.title} (Full Movie)` : `${state.title} — Season ${se} Episode ${ep}`;
  document.getElementById("watchCrumbEp").textContent = isMovieInitial ? "Full Movie" : `Season ${se} Episode ${ep}`;
  document.getElementById("epCounterLabel").textContent = isMovieInitial ? "FULL MOVIE" : `S${se} • Ep ${ep}`;
  setPlayerLoader(true, isMovieInitial ? `Loading ${state.title}...` : `Loading Episode ${ep}...`);

  if (!state.seasons.length || String(prevId) !== String(subjectId)) {
    const meta = await fetch(`${API}/api/detail/${subjectId}`).then((r) => r.json());
    const d = meta.detail || {};
    state.title = d.title || state.title || "Stream";
    state.type = d.type || state.type || 2;
    state.description = d.description || state.description;
    state.poster = d.poster || state.poster;
    state.seasons = meta.seasons && meta.seasons.length ? meta.seasons : [{ se: state.type === 1 ? 0 : 1, maxEp: 1 }];
    state.dubs = meta.dubs || [];
    state.related = meta.related || [];
    state.metaLine = [state.type === 1 ? "FULL MOVIE" : "SERIES", d.year, d.country, d.rating ? `★ ${d.rating}` : ""].filter(Boolean).join(" • ");
    document.getElementById("watchCrumbInfo").textContent = state.title;
  }

  const isMovie = state.type === 1 || (state.seasons.length === 1 && state.seasons[0].se === 0);
  if (isMovie) {
    state.type = 1;
    state.se = 0;
    state.ep = 1;
  }

  document.getElementById("watchQuoteBox").textContent = buildTitleQuote({ description: state.description, genre: state.metaLine });
  renderWatchSidebars(isMovie);
  await loadWatchEpisode(state.se, state.ep, isMovie, preserveTime);
}

function switchDubTrack(newSubjectId, lanName) {
  const video = document.getElementById("videoPlayer");
  const currentPos = video && Number.isFinite(video.currentTime) && video.currentTime > 1 ? video.currentTime : 0;
  const cleanName = `${state.title.split("[")[0].trim()} [${lanName}]`;
  const newPath = `/watch/${newSubjectId}/${state.se}/${state.ep}`;
  window.history.pushState({ path: newPath }, "", newPath);
  openWatchPage(newSubjectId, cleanName, state.se, state.ep, currentPos);
}

function renderWatchSidebars(isMovie) {
  const dubRow = document.getElementById("watchDubRow");
  dubRow.innerHTML = `<span class="srv-label">Audio / Dubs:</span>`;
  state.dubs.forEach((d) => {
    const btn = document.createElement("button");
    btn.className = `tool-btn ${String(d.subjectId) === String(state.subjectId) ? "active" : ""}`;
    btn.textContent = d.lanName;
    btn.onclick = () => {
      if (String(d.subjectId) !== String(state.subjectId)) {
        switchDubTrack(d.subjectId, d.lanName);
      }
    };
    dubRow.appendChild(btn);
  });

  document.getElementById("seriesEpisodePane").style.display = isMovie ? "none" : "flex";
  document.getElementById("movieSidePane").style.display = isMovie ? "flex" : "none";
  document.getElementById("watchSeasonsSection").style.display = isMovie ? "none" : "block";
  document.getElementById("prevEpBtn").style.display = isMovie ? "none" : "inline-flex";
  document.getElementById("nextEpBtn").style.display = isMovie ? "none" : "inline-flex";
  document.getElementById("autoNextBtn").style.display = isMovie ? "none" : "inline-flex";

  if (isMovie) {
    document.getElementById("movieSidePoster").src = state.poster || "";
    document.getElementById("movieSideTitle").textContent = state.title;
    document.getElementById("movieSideMeta").textContent = state.metaLine || "Full HD Movie";
    document.getElementById("movieSideDesc").textContent = state.description || "Streaming in Full HD with Multi-Audio & Subtitles.";

    const sideRecs = document.getElementById("movieSideRecs");
    sideRecs.innerHTML = "";
    (state.related || []).slice(0, 6).forEach((item) => {
      const card = document.createElement("div");
      card.className = "side-rec-card";
      card.innerHTML = `
        <img src="${item.poster || ""}" alt="" />
        <div style="min-width:0; flex:1;">
          <div class="media-title">${item.title}</div>
          <div class="media-meta"><span>${item.year || ""}</span><span>★ ${item.rating || "8.0"}</span></div>
        </div>
      `;
      card.onclick = () => {
        state.title = item.title;
        state.poster = item.poster;
        navigateTo(`/info/${item.subjectId}`);
      };
      sideRecs.appendChild(card);
    });
  } else {
    const seRow = document.getElementById("watchSeasonsRow");
    seRow.innerHTML = "";
    state.seasons.forEach((s) => {
      const card = document.createElement("div");
      card.className = `wo-card ${s.se === state.se ? "active" : ""}`;
      card.innerHTML = `<div style="font-size:11px; color:var(--brand); font-weight:700;">SEASON ${s.se}</div><div style="font-size:13px; font-weight:700; margin-top:4px;">${s.maxEp || 1} Episodes</div>`;
      card.onclick = () => {
        state.se = s.se;
        renderWatchSidebars(false);
        const newPath = `/watch/${state.subjectId}/${s.se}/1`;
        window.history.pushState({ path: newPath }, "", newPath);
        loadWatchEpisode(s.se, 1, false);
      };
      seRow.appendChild(card);
    });

    const curSeasonObj = state.seasons.find((s) => s.se === state.se) || state.seasons[0];
    const maxEp = curSeasonObj ? curSeasonObj.maxEp || 1 : 1;
    const epList = document.getElementById("watchEpList");
    epList.innerHTML = "";
    for (let i = 1; i <= maxEp; i++) {
      const row = document.createElement("div");
      row.className = `ep-card-row ${i === state.ep ? "active" : ""}`;
      row.dataset.ep = i;
      row.innerHTML = `<span>Episode ${i}</span><span style="font-size:11px; color:var(--text-muted);">S${state.se}</span>`;
      row.onclick = () => {
        const newPath = `/watch/${state.subjectId}/${state.se}/${i}`;
        window.history.pushState({ path: newPath }, "", newPath);
        loadWatchEpisode(state.se, i, false);
      };
      epList.appendChild(row);
    }
  }

  renderCards("watchRelatedGrid", state.related);
}

function filterWatchEpisodes(val) {
  const q = val.trim();
  document.querySelectorAll("#watchEpList .ep-card-row").forEach((el) => {
    el.style.display = !q || el.dataset.ep.includes(q) ? "flex" : "none";
  });
}

function stepEpisode(delta) {
  if (state.type === 1) return;
  const curSeasonObj = state.seasons.find((s) => s.se === state.se) || state.seasons[0];
  const maxEp = curSeasonObj ? curSeasonObj.maxEp || 1 : 1;
  const nextEp = state.ep + delta;
  if (nextEp >= 1 && nextEp <= maxEp) {
    const newPath = `/watch/${state.subjectId}/${state.se}/${nextEp}`;
    window.history.pushState({ path: newPath }, "", newPath);
    loadWatchEpisode(state.se, nextEp, false);
  }
}

function toggleAutoNext() {
  prefs.autoNext = !prefs.autoNext;
  localStorage.setItem("zs_autonext", prefs.autoNext ? "1" : "0");
  const btn = document.getElementById("autoNextBtn");
  btn.textContent = `Auto Next: ${prefs.autoNext ? "ON" : "OFF"}`;
  btn.classList.toggle("active", prefs.autoNext);
}

function toggleSettingsSheet(force) {
  const sheet = document.getElementById("playerSheet");
  if (typeof force === "boolean") sheet.classList.toggle("open", force);
  else sheet.classList.toggle("open");
}

function attachSource(url, isDash, label, fallbackList = [], resumeAtSec = 0) {
  const video = document.getElementById("videoPlayer");
  if (state.dashPlayer) {
    try {
      state.dashPlayer.reset();
    } catch (_) {}
    state.dashPlayer = null;
  }

  let handledError = false;
  setPlayerLoader(true, resumeAtSec > 0 ? `Resuming at ${fmtTime(resumeAtSec)}...` : `Loading ${label}...`);

  video.onloadedmetadata = () => {
    if (resumeAtSec > 0 && Number.isFinite(video.duration) && resumeAtSec < video.duration - 2) {
      video.currentTime = resumeAtSec;
    }
    setPlayerLoader(false);
    video.play().catch(() => {});
  };

  video.onplaying = () => setPlayerLoader(false);
  video.onwaiting = () => setPlayerLoader(true, "Buffering...");

  video.onerror = () => {
    if (handledError) return;
    handledError = true;
    const curPos = Number.isFinite(video.currentTime) && video.currentTime > 2 ? video.currentTime : resumeAtSec;

    if (fallbackList && fallbackList.length > 0) {
      const next = fallbackList[0];
      const rest = fallbackList.slice(1);
      document.getElementById("watchStatusText").textContent = `● SWITCHING TO ${next.label}...`;
      attachSource(next.url, next.isDash, next.label, rest, curPos);
    } else if (!state.tokenRefreshedOnce && curPos > 10) {
      // Auto-refresh expired CDN token after 10+ minutes and resume seamlessly
      state.tokenRefreshedOnce = true;
      document.getElementById("watchStatusText").textContent = "● REFRESHING STREAM TOKEN...";
      loadWatchEpisode(state.se, state.ep, state.type === 1, curPos, true);
    } else {
      setPlayerLoader(false);
      document.getElementById("watchStatusText").textContent = "● STREAM INTERRUPTED — CLICK STREAM BUTTON TO RETRY";
    }
  };

  if (isDash && window.dashjs) {
    state.dashPlayer = dashjs.MediaPlayer().create();
    state.dashPlayer.initialize(video, url, true);
    if (resumeAtSec > 0) {
      state.dashPlayer.seek(resumeAtSec);
    }
  } else {
    video.preload = "auto";
    video.src = url;
    video.play().catch(() => {});
  }
  document.getElementById("watchStatusText").textContent = `● PLAYING — ${label}`;
}

async function loadWatchEpisode(se, ep, isMovie = false, resumeAtSec = 0, isTokenRefresh = false) {
  stopPlayback();
  const reqId = state.playRequestId;
  if (!isTokenRefresh) {
    state.tokenRefreshedOnce = false;
  }

  state.se = se;
  state.ep = ep;
  document.getElementById("watchTitle").textContent = isMovie ? `${state.title} (Full Movie)` : `${state.title} — Season ${se} Episode ${ep}`;
  document.getElementById("watchCrumbEp").textContent = isMovie ? "Full Movie" : `Season ${se} Episode ${ep}`;
  document.getElementById("epCounterLabel").textContent = isMovie ? "FULL MOVIE" : `S${se} • Ep ${ep}`;
  document.getElementById("watchStatusText").textContent = isMovie ? "LOADING FULL MOVIE..." : `LOADING EPISODE ${ep}...`;

  setPlayerLoader(
    true,
    resumeAtSec > 0 ? `Syncing at ${fmtTime(resumeAtSec)}...` : isMovie ? `Loading ${state.title}...` : `Loading Episode ${ep}...`
  );

  document.querySelectorAll("#watchEpList .ep-card-row").forEach((el) => {
    el.classList.toggle("active", Number(el.dataset.ep) === ep);
  });

  const qRow = document.getElementById("watchQualityRow");
  qRow.innerHTML = `<span class="srv-label">Streams:</span>`;
  const dlBtn = document.getElementById("watchDownloadBtn");
  dlBtn.style.display = "none";

  const [dlRes, playRes, capRes] = await Promise.allSettled([
    fetch(`${API}/api/downloads/${state.subjectId}?se=${se}&ep=${ep}&resolution=${prefs.quality}`).then((r) => r.json()),
    fetch(`${API}/api/play/${state.subjectId}?se=${se}&ep=${ep}`).then((r) => r.json()),
    fetch(`${API}/api/captions/${state.subjectId}?se=${se}&ep=${ep}`).then((r) => r.json()),
  ]);

  if (reqId !== state.playRequestId) return;

  const mp4Files = dlRes.status === "fulfilled" ? dlRes.value.files || [] : [];
  const dashStreams = playRes.status === "fulfilled" ? playRes.value.streams || [] : [];
  state.captions = capRes.status === "fulfilled" ? capRes.value.captions || [] : [];

  const capSelect = document.getElementById("captionSelect");
  capSelect.innerHTML = `<option value="-1">Off (${state.captions.length} available)</option>`;
  state.captions.forEach((c, idx) => {
    const opt = document.createElement("option");
    opt.value = String(idx);
    opt.textContent = c.label || c.language || `Track ${idx + 1}`;
    capSelect.appendChild(opt);
  });

  if (prefs.autoSub && state.captions.length) {
    const enIdx = state.captions.findIndex((c) => (c.language || "").toLowerCase().startsWith("en") || /english/i.test(c.label || ""));
    const pickIdx = enIdx >= 0 ? enIdx : 0;
    capSelect.value = String(pickIdx);
    selectCaptionTrack(String(pickIdx));
  } else {
    selectCaptionTrack("-1");
  }

  let started = false;
  const dashFallbackItem = dashStreams.length
    ? { url: dashStreams[0].proxyPlayUrl, isDash: true, label: `DASH (${dashStreams[0].resolutions || "AUTO"})` }
    : null;

  mp4Files.sort((a, b) => {
    if (String(a.resolution) === String(prefs.quality)) return -1;
    if (String(b.resolution) === String(prefs.quality)) return 1;
    return Number(b.resolution || 0) - Number(a.resolution || 0);
  });

  mp4Files.forEach((f, idx) => {
    const mb = f.sizeBytes && Number(f.sizeBytes) > 0 ? ` (${(Number(f.sizeBytes) / 1048576).toFixed(0)}MB)` : "";
    const label = `${f.resolution}P MP4${mb}`;
    const primaryUrl = f.url || f.proxyPlayUrl;
    const fallbacks = [];
    if (f.url && f.proxyPlayUrl) {
      fallbacks.push({ url: f.proxyPlayUrl, isDash: false, label: `${label} (PROXY)` });
    }
    if (dashFallbackItem) {
      fallbacks.push(dashFallbackItem);
    }

    const btn = document.createElement("button");
    btn.className = `tool-btn ${idx === 0 ? "active" : ""}`;
    btn.textContent = label;
    btn.onclick = () => {
      const curPos = document.getElementById("videoPlayer")?.currentTime || 0;
      document.querySelectorAll("#watchQualityRow .tool-btn").forEach((x) => x.classList.remove("active"));
      btn.classList.add("active");
      dlBtn.href = buildDownloadUrl(f);
      dlBtn.setAttribute("download", buildDownloadFilename(f.resolution));
      dlBtn.style.display = "inline-flex";
      attachSource(primaryUrl, false, label, fallbacks, curPos);
    };
    qRow.appendChild(btn);

    if (!started) {
      started = true;
      dlBtn.href = buildDownloadUrl(f);
      dlBtn.setAttribute("download", buildDownloadFilename(f.resolution));
      dlBtn.style.display = "inline-flex";
      attachSource(primaryUrl, false, label, fallbacks, resumeAtSec || 0);
    }
  });

  dashStreams.forEach((s, idx) => {
    const label = `DASH (${s.resolutions || "AUTO"})`;
    const btn = document.createElement("button");
    btn.className = `tool-btn ${!started && idx === 0 ? "active" : ""}`;
    btn.textContent = label;
    btn.onclick = () => {
      const curPos = document.getElementById("videoPlayer")?.currentTime || 0;
      document.querySelectorAll("#watchQualityRow .tool-btn").forEach((x) => x.classList.remove("active"));
      btn.classList.add("active");
      attachSource(s.proxyPlayUrl, true, label, [], curPos);
    };
    qRow.appendChild(btn);

    if (!started) {
      started = true;
      attachSource(s.proxyPlayUrl, true, label, [], resumeAtSec || 0);
    }
  });

  if (!started) {
    setPlayerLoader(false);
    document.getElementById("watchStatusText").textContent = "NO PLAYABLE STREAM FOUND";
  }
}

// ================= CUSTOM BUILT-IN CINEMA PLAYER CONTROLS =================
const playerBox = document.getElementById("kinoxPlayer");
const videoEl = document.getElementById("videoPlayer");
const kpPlayBtn = document.getElementById("kpPlayBtn");
const kpBigPlay = document.getElementById("kpBigPlay");
const kpCcBtn = document.getElementById("kpCcBtn");
const kpSeekWrap = document.getElementById("kpSeekWrap");
const kpSeekFill = document.getElementById("kpSeekFill");
const kpSeekBuf = document.getElementById("kpSeekBuf");
const kpSeekThumb = document.getElementById("kpSeekThumb");
const kpSeekTip = document.getElementById("kpSeekTip");

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function togglePlayPause() {
  if (videoEl.paused) videoEl.play().catch(() => {});
  else videoEl.pause();
}

function seekDelta(sec) {
  if (!Number.isFinite(videoEl.duration)) return;
  videoEl.currentTime = Math.min(Math.max(0, videoEl.currentTime + sec), videoEl.duration);
}

function toggleMute() {
  videoEl.muted = !videoEl.muted;
  document.getElementById("kpMuteBtn").textContent = videoEl.muted ? "🔇" : "🔊";
}

function setVolume(val) {
  videoEl.volume = Number(val) / 100;
  videoEl.muted = videoEl.volume === 0;
  document.getElementById("kpMuteBtn").textContent = videoEl.muted ? "🔇" : "🔊";
}

function togglePiP() {
  if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
  else if (document.pictureInPictureEnabled) videoEl.requestPictureInPicture().catch(() => {});
}

function toggleFullscreen() {
  if (!document.fullscreenElement) playerBox.requestFullscreen().catch(() => {});
  else document.exitFullscreen().catch(() => {});
}

videoEl.addEventListener("click", togglePlayPause);
videoEl.addEventListener("play", () => {
  playerBox.classList.remove("paused");
  kpPlayBtn.textContent = "❚❚";
  kpBigPlay.textContent = "❚❚";
});
videoEl.addEventListener("pause", () => {
  playerBox.classList.add("paused");
  kpPlayBtn.textContent = "▶";
  kpBigPlay.textContent = "▶";
});

kpSeekWrap.addEventListener("mousemove", (e) => {
  const rect = kpSeekWrap.getBoundingClientRect();
  const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  kpSeekTip.style.left = `${pct * 100}%`;
  kpSeekTip.textContent = fmtTime(pct * (videoEl.duration || 0));
});

kpSeekWrap.addEventListener("click", (e) => {
  const rect = kpSeekWrap.getBoundingClientRect();
  const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  if (Number.isFinite(videoEl.duration)) videoEl.currentTime = pct * videoEl.duration;
});

videoEl.addEventListener("progress", () => {
  if (videoEl.duration > 0 && videoEl.buffered.length > 0) {
    const end = videoEl.buffered.end(videoEl.buffered.length - 1);
    kpSeekBuf.style.width = `${Math.min(100, (end / videoEl.duration) * 100)}%`;
  }
});

// ================= SUBTITLES & DIRECT CC BUTTON =================
function parseVtt(raw) {
  const cues = [];
  const blocks = raw.replace(/\r\n/g, "\n").split(/\n\s*\n/);
  const re = /(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})/;
  for (const b of blocks) {
    const lines = b.split("\n").map((l) => l.trim()).filter(Boolean);
    const ti = lines.findIndex((l) => re.test(l));
    if (ti === -1) continue;
    const m = lines[ti].match(re);
    const toSec = (h, mn, s, ms) => (h ? parseInt(h) * 3600 : 0) + parseInt(mn) * 60 + parseInt(s) + parseInt(ms) / 1000;
    const text = lines.slice(ti + 1).join("<br>").replace(/<[^>]+>/g, "");
    if (text) cues.push({ start: toSec(m[1], m[2], m[3], m[4]), end: toSec(m[5], m[6], m[7], m[8]), text });
  }
  return cues;
}

async function selectCaptionTrack(idxStr) {
  const idx = parseInt(idxStr, 10);
  state.activeSubIdx = idx;
  const overlay = document.getElementById("subOverlay");
  if (idx < 0 || !state.captions[idx]) {
    state.activeCues = [];
    overlay.innerHTML = "";
    kpCcBtn.classList.remove("active");
    return;
  }
  kpCcBtn.classList.add("active");
  const txt = await fetch(state.captions[idx].proxyUrl).then((r) => r.text());
  state.activeCues = parseVtt(txt);
}

function quickToggleCaptions() {
  const capSelect = document.getElementById("captionSelect");
  if (state.activeSubIdx >= 0) {
    capSelect.value = "-1";
    selectCaptionTrack("-1");
  } else if (state.captions.length > 0) {
    capSelect.value = "0";
    selectCaptionTrack("0");
  }
}

function nudgeSub(delta) {
  state.subOffset = Math.round((state.subOffset + delta) * 10) / 10;
  document.getElementById("subOffsetLabel").textContent = `${state.subOffset >= 0 ? "+" : ""}${state.subOffset.toFixed(1)}s`;
}

videoEl.addEventListener("timeupdate", () => {
  if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
    const pct = (videoEl.currentTime / videoEl.duration) * 100;
    kpSeekFill.style.width = `${pct}%`;
    kpSeekThumb.style.left = `${pct}%`;
    document.getElementById("kpCurTime").textContent = fmtTime(videoEl.currentTime);
    document.getElementById("kpDurTime").textContent = fmtTime(videoEl.duration);
  }

  const overlay = document.getElementById("subOverlay");
  if (!state.activeCues.length) {
    overlay.innerHTML = "";
    return;
  }
  const t = videoEl.currentTime + state.subOffset;
  const cue = state.activeCues.find((c) => t >= c.start && t <= c.end);
  overlay.innerHTML = cue ? cue.text : "";
});

videoEl.addEventListener("ended", () => {
  if (prefs.autoNext && state.type !== 1) stepEpisode(1);
});

window.addEventListener("keydown", (e) => {
  if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
  if (!document.getElementById("view-watch").classList.contains("active")) return;
  const k = e.key.toLowerCase();
  if (k === " ") { e.preventDefault(); togglePlayPause(); }
  else if (k === "arrowleft") { e.preventDefault(); seekDelta(-10); }
  else if (k === "arrowright") { e.preventDefault(); seekDelta(10); }
  else if (k === "m") toggleMute();
  else if (k === "f") toggleFullscreen();
  else if (k === "c") quickToggleCaptions();
});

// ================= BOOT =================
(function boot() {
  document.getElementById("subOverlay").style.fontSize = prefs.subSize + "px";
  const catBar = document.getElementById("catBar");
  GENRE_PILLS.forEach((c, idx) => {
    const pill = document.createElement("button");
    pill.className = `cat-pill ${idx === 0 ? "active" : ""}`;
    pill.textContent = c;
    pill.onclick = () => {
      document.querySelectorAll(".cat-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      if (c === "All") clearSearch();
      else runSearch(c);
    };
    catBar.appendChild(pill);
  });

  const initialPath = window.location.pathname === "/" ? "/home" : window.location.pathname;
  if (window.location.pathname === "/") {
    window.history.replaceState({ path: "/home" }, "", "/home");
  }
  routePath(initialPath);
})();
