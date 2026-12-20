import base64
import hashlib
import hmac
import json
import os
import random
import re
import time
import uuid
from urllib.parse import quote, unquote, unquote_plus, urljoin, urlparse

import requests
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

app = FastAPI(title="KINOX // Universal Media Engine")

ALLOWED_ORIGINS = os.getenv(
    "ALLOWED_ORIGINS",
    "http://127.0.0.1:8000,http://localhost:8000,https://*.vercel.app",
).split(",")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_origin_regex=r"https://.*\.vercel\.app|http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

ALLOWED_CDN_SUFFIXES = (
    ".hakunaymatata.com",
    ".aoneroom.com",
)

HOSTS = [
    "https://api4.aoneroom.com",
    "https://api3.aoneroom.com",
    "https://api6.aoneroom.com",
    "https://api4sg.aoneroom.com",
    "https://api5.aoneroom.com",
]

IN_VIEWER_IP = "117.224.0.10:443"

VIEWER_PROFILES = [
    IN_VIEWER_IP,         # IN
    "145.112.0.10:443",   # NL
    "53.128.0.10:443",    # DE
    "83.48.0.10:443",     # ES
    "114.130.128.10:443", # BD
    None,
]

SECRET_KEY = base64.b64decode("76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O")
HX_CERT_SHA256 = "03d4b741632d136bc23e2de4c6adcdb7712f1980b619c183221801730bbd0410"
BLOCKED_GENRES = ("adult", "erotic", "18+", "softcore")

SESSION_STATE = {
    "device_id": uuid.uuid4().hex,
    "gaid": str(uuid.uuid4()),
    "token": None,
    "token_exp": 0,
}

if os.path.isdir("static"):
    app.mount("/static", StaticFiles(directory="static"), name="static")


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


def make_build_tag(now_ms: int) -> str:
    ts = f"{now_ms}{random.randint(0, 999999):06d}{random.randint(0, 999)}"
    digest = hashlib.md5(f"{HX_CERT_SHA256}oneroom{ts}".encode("utf-8")).hexdigest()
    return f"{ts}.{digest}"


def make_client_info(build_tag: str, sp_code: str = "") -> str:
    return json.dumps(
        {
            "package_name": "com.community.oneroom",
            "version_name": "4.0.04.1127.03",
            "version_code": 50020134,
            "os": "android",
            "os_version": "13",
            "device_id": SESSION_STATE["device_id"],
            "install_store": "gp",
            "gaid": SESSION_STATE["gaid"],
            "brand": "samsung",
            "model": "SM-G991B",
            "system_language": "en",
            "net": "WIFI",
            "region": "IN",
            "timezone": "Asia/Kolkata",
            "sp_code": sp_code,
            "X-Client-Build": build_tag,
        },
        separators=(",", ":"),
    )


def make_client_token(ts_ms: int) -> str:
    ts_str = str(ts_ms)
    return f"{ts_str},{hashlib.md5(ts_str[::-1].encode('utf-8')).hexdigest()}"


def build_signature(method: str, url: str, accept: str, content_type: str, body_bytes: bytes, ts_ms: int) -> str:
    c_len = str(len(body_bytes)) if body_bytes else ""
    c_md5 = hashlib.md5(body_bytes[:102400]).hexdigest() if body_bytes else ""

    parsed = urlparse(url)
    canon_path = parsed.path
    if parsed.query:
        qmap = {}
        for part in parsed.query.split("&"):
            if "=" in part:
                k, v = part.split("=", 1)
                qmap[unquote_plus(k)] = unquote_plus(v)
        sorted_q = "&".join(f"{k}={qmap[k]}" for k in sorted(qmap) if k != "")
        if sorted_q:
            canon_path = f"{canon_path}?{sorted_q}"

    canonical = "\n".join([method.upper(), accept, content_type, c_len, str(ts_ms), c_md5, canon_path])
    mac = hmac.new(SECRET_KEY, canonical.encode("utf-8"), hashlib.md5).digest()
    return f"{ts_ms}|2|{base64.b64encode(mac).decode('ascii')}"


def mb_request(
    method: str,
    path: str,
    params: dict | None = None,
    json_body: dict | None = None,
    use_auth: bool = True,
    viewer_addr: str | None = IN_VIEWER_IP,
    sp_code: str = "",
) -> dict:
    token = ensure_token() if use_auth else None
    accept = "application/json"
    body_bytes = json.dumps(json_body, separators=(",", ":")).encode("utf-8") if json_body is not None else b""
    content_type = "application/json; charset=utf-8" if json_body is not None else ""

    last_err = None
    for base in HOSTS:
        full_url = requests.Request(method, f"{base}{path}", params=params).prepare().url
        ts_ms = int(time.time() * 1000)
        btag = make_build_tag(ts_ms)

        headers = {
            "Accept": accept,
            "Accept-Language": "en-IN,en;q=0.9,hi;q=0.8",
            "User-Agent": "okhttp/4.12.0",
            "x-client-info": make_client_info(btag, sp_code=sp_code),
            "X-Client-Status": "0",
            "X-Client-Build": btag,
            "x-client-token": make_client_token(ts_ms),
            "x-tr-signature": build_signature(method, full_url, accept, content_type, body_bytes, ts_ms),
            "X-Forwarded-For": "117.224.0.10",
            "X-Real-IP": "117.224.0.10",
            "CF-IPCountry": "IN",
        }
        if viewer_addr:
            headers["CloudFront-Viewer-Address"] = viewer_addr
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if content_type:
            headers["Content-Type"] = content_type

        try:
            r = requests.request(method, full_url, headers=headers, data=body_bytes or None, timeout=12)
            if r.status_code == 200:
                return r.json()
            last_err = f"HTTP {r.status_code}: {r.text[:200]}"
        except Exception as e:
            last_err = str(e)

    raise HTTPException(status_code=502, detail=f"MovieBox upstream failed: {last_err}")


def ensure_token() -> str:
    env_tok = os.getenv("MOVIEBOX_TOKEN", "").strip()
    if env_tok:
        return env_tok
    now = time.time()
    if SESSION_STATE["token"] and now < SESSION_STATE["token_exp"]:
        return SESSION_STATE["token"]
    res = mb_request("POST", "/wefeed-mobile-bff/user-api/visitor-login", json_body={}, use_auth=False)
    tok = (res.get("data") or {}).get("token")
    if not tok:
        raise HTTPException(status_code=502, detail="Failed to obtain visitor token")
    SESSION_STATE["token"] = tok
    SESSION_STATE["token_exp"] = now + 3600 * 12
    return tok


def is_valid_media_url(url: str) -> bool:
    return bool(url) and "aoneroom.com/other/" not in url


def is_safe_subject(s: dict) -> bool:
    genre = (s.get("genre") or "").lower()
    if any(bad in genre for bad in BLOCKED_GENRES):
        return False
    stype = s.get("subjectType")
    if stype not in (1, 2, None):
        return False
    return True


def format_subject(s: dict, override_banner: str = "") -> dict:
    cover = s.get("cover") or {}
    stills = s.get("stills") or {}
    return {
        "subjectId": str(s.get("subjectId") or ""),
        "title": s.get("title") or "",
        "description": s.get("description") or "",
        "type": s.get("subjectType", 1),
        "year": (s.get("releaseDate") or "")[:4] or s.get("releaseDate") or "",
        "releaseDate": s.get("releaseDate") or "",
        "genre": s.get("genre") or "",
        "country": s.get("countryName") or "",
        "rating": s.get("imdbRatingValue") or s.get("imdbRate") or "",
        "duration": s.get("duration") or s.get("seconds") or 0,
        "corner": s.get("corner") or "",
        "poster": cover.get("url") or "",
        "banner": override_banner or stills.get("url") or cover.get("url") or "",
        "hasResource": bool(s.get("hasResource", True)),
    }


def parse_tab_page(tab_id: int) -> dict:
    pg = mb_request("GET", "/wefeed-mobile-bff/tab-operating-page", params={"tabId": tab_id}, viewer_addr=IN_VIEWER_IP)
    items = (pg.get("data") or {}).get("items") or []
    banners, rows, top_items = [], [], []

    for it in items:
        itype = it.get("type")
        title = (it.get("title") or "").strip()

        if itype == "BANNER":
            for b in (it.get("banner") or {}).get("banners") or []:
                subj = b.get("subject") or {}
                sid = str(b.get("subjectId") or subj.get("subjectId") or "")
                if not sid or not is_safe_subject(subj):
                    continue
                img_url = (b.get("image") or {}).get("url") or ""
                item_obj = format_subject(subj, override_banner=img_url)
                if b.get("content") and not item_obj["title"]:
                    item_obj["title"] = b["content"]
                banners.append(item_obj)

        elif itype == "SUBJECTS_MOVIE":
            if "short tv" in title.lower():
                continue
            subjs = [format_subject(s) for s in (it.get("subjects") or []) if s.get("hasResource", True) and is_safe_subject(s)]
            if subjs:
                rows.append({"title": title, "items": subjs})
                if len(top_items) < 10:
                    for x in subjs:
                        if not any(t["subjectId"] == x["subjectId"] for t in top_items):
                            top_items.append(x)

        elif itype == "RANKING_LIST_MULTI_TAB":
            for grp in it.get("groups") or []:
                g_title = (grp.get("title") or title).strip()
                subjs = [format_subject(s) for s in (grp.get("subjects") or []) if s.get("hasResource", True) and is_safe_subject(s)]
                if subjs:
                    rows.append({"title": g_title, "items": subjs})
                    if len(top_items) < 10:
                        top_items = subjs[:10]

    return {"tabId": tab_id, "banners": banners, "rows": rows, "top10": top_items[:10]}


def resolve_resource_position(subject_id: str, resource_id: str) -> dict | None:
    if not resource_id or resource_id == "0":
        return None
    for ep_path in ("/wefeed-mobile-bff/subject-api/resource-position/v2", "/wefeed-mobile-bff/subject-api/resource-position"):
        for profile in VIEWER_PROFILES:
            for sp in ("21403", ""):
                try:
                    res = mb_request(
                        "GET", ep_path,
                        params={"subjectId": subject_id, "resourceId": resource_id, "failUrl": "", "failCode": "404", "resourceNum": 0},
                        viewer_addr=profile, sp_code=sp,
                    )
                    items = (res.get("data") or {}).get("list") or []
                    if items and is_valid_media_url(items[0].get("resourceLink") or ""):
                        return items[0]
                except Exception:
                    continue
    return None


def match_episode(it: dict, se: int, ep: int) -> bool:
    it_se, it_ep = it.get("se"), it.get("ep")
    if it_se is not None and it_ep is not None:
        return int(it_se) == se and int(it_ep) == ep
    ep_code = it.get("episode")
    if isinstance(ep_code, int) and ep_code >= 100:
        return (ep_code // 100) == se and (ep_code % 100) == ep
    title_str = f"{it.get('epTitle') or ''} {it.get('title') or ''}"
    m = re.search(r"S(\d+)\s*E[P]?(\d+)", title_str, re.IGNORECASE)
    if m:
        return int(m.group(1)) == se and int(m.group(2)) == ep
    return False


def resolve_ugc_uploads(subject_id: str, se: int, ep: int, base_host: str) -> list[dict]:
    results = []
    try:
        first_res = mb_request("GET", "/wefeed-mobile-bff/ugc/video/first-by-subject", params={"subjectId": subject_id})
        fdata = first_res.get("data") or {}
        if not fdata:
            return results

        ugc_video_id = str(fdata.get("ugcVideoId") or "")
        col_obj = fdata.get("belongToCollection")
        collection_id = str(col_obj.get("collectionId") or "") if isinstance(col_obj, dict) else (str(fdata.get("collectionId") or "") if col_obj else "")

        raw_items = []
        if collection_id:
            page = 1
            while page <= 15:
                col_res = mb_request("GET", "/wefeed-mobile-bff/ugc/collection/download-list", params={"collectionId": collection_id, "page": page, "perPage": 50})
                cdata = col_res.get("data") or {}
                for it in cdata.get("items") or []:
                    if match_episode(it, se, ep):
                        raw_items.append(it)
                if raw_items or not (cdata.get("pager") or {}).get("hasMore"):
                    break
                page += 1
        elif ugc_video_id and ugc_video_id != "0" and se <= 1 and ep <= 1:
            vid_res = mb_request("GET", "/wefeed-mobile-bff/ugc/video/download", params={"ugcVideoId": ugc_video_id})
            raw_items = (vid_res.get("data") or {}).get("items") or []

        for it in raw_items:
            resources = it.get("resources") or []
            if resources:
                for r in resources:
                    u = r.get("url") or r.get("resourceLink") or ""
                    if is_valid_media_url(u):
                        results.append({
                            "se": se, "ep": ep,
                            "resolution": r.get("resolution") or r.get("resolutions"),
                            "codec": r.get("codecName", "mp4"),
                            "sizeBytes": str(r.get("size") or "0"),
                            "duration": it.get("duration"),
                            "source": "ugc",
                            "url": u,
                            "directUrl": u,
                            "proxyPlayUrl": f"{base_host}/api/proxy?url={quote(u, safe='')}",
                        })
            else:
                u = it.get("url") or it.get("resourceLink") or ""
                if is_valid_media_url(u):
                    results.append({
                        "se": se, "ep": ep,
                        "resolution": it.get("resolution"),
                        "codec": it.get("codecName", "mp4"),
                        "sizeBytes": str(it.get("size") or "0"),
                        "duration": it.get("duration"),
                        "source": "ugc",
                        "url": u,
                        "directUrl": u,
                        "proxyPlayUrl": f"{base_host}/api/proxy?url={quote(u, safe='')}",
                    })
    except Exception:
        pass
    return results


@app.get("/api/home")
def get_home_feeds():
    t_trend = parse_tab_page(1)
    t_movie = parse_tab_page(2)
    t_tv = parse_tab_page(5)
    t_anime = parse_tab_page(8)

    trending_items = [x for r in t_trend["rows"] for x in r["items"]]
    movie_items = [x for r in t_movie["rows"][:2] for x in r["items"]]
    series_items = [x for r in t_tv["rows"][:2] for x in r["items"]]
    anime_items = [x for r in t_anime["rows"][:2] for x in r["items"]]

    return {
        "hero": (t_trend["banners"] + t_anime["banners"][:2])[:6],
        "trending": trending_items[:12],
        "movies": movie_items[:12],
        "series": series_items[:12],
        "anime": anime_items[:12],
        "top10": t_trend["top10"][:10],
    }


@app.get("/api/tab/{tab_id}")
def get_category_tab(tab_id: int):
    if tab_id not in (1, 2, 5, 8):
        raise HTTPException(status_code=403, detail="Invalid category tab")
    return parse_tab_page(tab_id)


@app.get("/api/suggest")
def search_suggest(q: str = Query(..., min_length=1)):
    suggestions = []
    try:
        r = mb_request("POST", "/wefeed-mobile-bff/subject-api/search-suggest", json_body={"keyword": q})
        data = r.get("data") or {}
        for item in data.get("items") or data.get("list") or []:
            if isinstance(item, str):
                suggestions.append({"title": item, "subjectId": ""})
            elif isinstance(item, dict):
                suggestions.append({
                    "title": item.get("word") or item.get("title") or item.get("keyword") or "",
                    "subjectId": str(item.get("subjectId") or ""),
                })
    except Exception:
        pass

    quick_titles = []
    try:
        sr = mb_request("POST", "/wefeed-mobile-bff/subject-api/search/v2", json_body={"keyword": q, "page": 1, "perPage": 8, "subjectType": 0})
        for grp in (sr.get("data") or {}).get("results") or []:
            for s in grp.get("subjects") or []:
                if s.get("hasResource") and is_safe_subject(s):
                    quick_titles.append(format_subject(s))
    except Exception:
        pass

    return {"query": q, "words": suggestions[:6], "titles": quick_titles[:6]}


@app.get("/api/search")
def search_titles(q: str = Query(..., min_length=1), page: int = 1, per_page: int = 24, subject_type: int = 0):
    res = mb_request(
        "POST", "/wefeed-mobile-bff/subject-api/search/v2",
        json_body={"keyword": q, "page": page, "perPage": per_page, "subjectType": subject_type},
    )
    items = []
    for grp in (res.get("data") or {}).get("results") or []:
        for s in grp.get("subjects") or []:
            if s.get("hasResource") and is_safe_subject(s):
                items.append(format_subject(s))
    return {"query": q, "count": len(items), "results": items}


@app.get("/api/detail/{subject_id}")
def get_full_detail(subject_id: str):
    detail_obj = {}
    try:
        d_res = mb_request("GET", "/wefeed-mobile-bff/subject-api/get", params={"subjectId": subject_id})
        d_data = d_res.get("data") or {}
        detail_obj = format_subject(d_data.get("subject") or d_data)
    except Exception:
        pass

    dubs, seasons, related = [], [], []
    try:
        dub_res = mb_request("GET", "/wefeed-mobile-bff/subject-api/dub-info", params={"subjectId": subject_id})
        dubs = (dub_res.get("data") or {}).get("dubs") or []
    except Exception:
        pass

    try:
        se_res = mb_request("GET", "/wefeed-mobile-bff/subject-api/season-info/v2", params={"subjectId": subject_id, "isVip": "true"})
        seasons = (se_res.get("data") or {}).get("seasons") or []
    except Exception:
        pass

    for rec_path in ("/wefeed-mobile-bff/subject-api/detail-rec", "/wefeed-mobile-bff/subject-api/play-related-rec"):
        try:
            r_res = mb_request("POST", rec_path, json_body={"subjectId": str(subject_id), "page": 1, "perPage": 16})
            r_data = r_res.get("data") or {}
            cand = r_data.get("items") or r_data.get("subjectList") or r_data.get("list") or []
            for s in cand:
                if s.get("hasResource", True) and is_safe_subject(s) and str(s.get("subjectId")) != str(subject_id):
                    related.append(format_subject(s))
            if related:
                break
        except Exception:
            continue

    return {"subjectId": subject_id, "detail": detail_obj, "dubs": dubs, "seasons": seasons, "related": related[:16]}


@app.get("/api/play/{subject_id}")
def get_playable_stream(subject_id: str, se: int = 1, ep: int = 1, request: Request = None):
    pairs_to_try = [(se, ep)]
    if se == 0 and ep == 1:
        pairs_to_try.append((0, 0))
    elif se == 0 and ep == 0:
        pairs_to_try.append((0, 1))

    best_data = None
    used_se, used_ep = se, ep
    for try_se, try_ep in pairs_to_try:
        for profile in VIEWER_PROFILES:
            try:
                res = mb_request(
                    "GET", "/wefeed-mobile-bff/subject-api/play-info/v2",
                    params={"subjectId": subject_id, "se": try_se, "ep": try_ep, "isVip": "true"},
                    viewer_addr=profile,
                )
            except Exception:
                continue
            data = res.get("data") or {}
            streams = data.get("streams") or []
            if not streams:
                continue
            url = streams[0].get("url") or ""
            if not is_valid_media_url(url):
                continue
            best_data = data
            used_se, used_ep = try_se, try_ep
            if "/preview/" not in url and "/low/" not in url and data.get("cdnThrottleLevel", 0) == 0:
                break
        if best_data:
            break

    if not best_data or not best_data.get("streams"):
        return {"subjectId": subject_id, "se": se, "ep": ep, "streams": []}

    base_host = str(request.base_url).rstrip("/") if request else "http://127.0.0.1:8000"
    formatted = []
    for st in best_data["streams"]:
        raw_url = st.get("url", "")
        cookie = st.get("signCookie", "")
        proxy_url = f"{base_host}/api/proxy?url={quote(raw_url, safe='')}&cookie={quote(cookie, safe='')}"
        dur = st.get("duration") or 0
        is_preview = "/preview/" in raw_url or (0 < dur <= 900)
        res_label = st.get("resolutions") or "AUTO"
        formatted.append({
            "streamId": str(st.get("id") or ""),
            "format": st.get("format"),
            "resolutions": f"{res_label} • 15m Preview" if is_preview else res_label,
            "duration": dur,
            "isPreview": is_preview,
            "codec": st.get("codecName"),
            "proxyPlayUrl": proxy_url,
        })

    return {"subjectId": subject_id, "se": used_se, "ep": used_ep, "streams": formatted}


@app.get("/api/downloads/{subject_id}")
def get_direct_mp4_downloads(subject_id: str, se: int = 1, ep: int = 1, resolution: int = 1080, request: Request = None):
    base_host = str(request.base_url).rstrip("/") if request else "http://127.0.0.1:8000"
    resolved_files, seen_keys = [], set()

    def add_file(item_dict: dict):
        dedupe_key = (str(item_dict.get("resolution") or ""), str(item_dict.get("sizeBytes") or ""))
        url_key = item_dict.get("directUrl") or ""
        if url_key and dedupe_key not in seen_keys:
            seen_keys.add(dedupe_key)
            resolved_files.append(item_dict)

    pairs_to_try = [(se, ep)]
    if se == 0 and ep == 1:
        pairs_to_try.append((0, 0))

    for try_se, try_ep in pairs_to_try:
        for ugc_item in resolve_ugc_uploads(subject_id, try_se, try_ep, base_host):
            add_file(ugc_item)

        # Auto-paginate resource/v2 so Ep 11+, Season 2, Season 3+ are always found
        for page_num in range(1, 31):
            res = None
            for profile in VIEWER_PROFILES[:2]:
                try:
                    res = mb_request(
                        "GET",
                        "/wefeed-mobile-bff/subject-api/resource/v2",
                        params={
                            "subjectId": subject_id,
                            "page": str(page_num),
                            "perPage": 10,
                            "all": 0,
                            "startPosition": 0,
                            "endPosition": 10,
                            "pagerMode": 0,
                            "se": try_se,
                            "epFrom": try_ep,
                            "epTo": try_ep,
                        },
                        viewer_addr=profile,
                    )
                    break
                except Exception:
                    continue

            if not res:
                break

            rdata = res.get("data") or {}
            lst = rdata.get("list") or []
            if not lst:
                break

            found_on_page = False
            for item in lst:
                if not match_episode(item, try_se, try_ep):
                    continue
                found_on_page = True
                rid = str(item.get("resourceId") or "0")
                link = item.get("resourceLink") or ""
                size = str(item.get("size") or "0")
                if not is_valid_media_url(link) and rid != "0":
                    pos_item = resolve_resource_position(subject_id, rid)
                    if pos_item:
                        link = pos_item.get("resourceLink") or ""
                        size = str(pos_item.get("size") or size)
                if is_valid_media_url(link):
                    add_file({
                        "se": try_se, "ep": try_ep,
                        "resolution": item.get("resolution", resolution),
                        "codec": item.get("codecName"),
                        "sizeBytes": size,
                        "duration": item.get("duration"),
                        "source": "resource",
                        "url": link,
                        "directUrl": link,
                        "proxyPlayUrl": f"{base_host}/api/proxy?url={quote(link, safe='')}",
                    })

            has_more = bool((rdata.get("pager") or {}).get("hasMore"))
            if (found_on_page and resolved_files) or not has_more:
                break

        if resolved_files:
            break

    return {"subjectId": subject_id, "se": se, "ep": ep, "count": len(resolved_files), "files": resolved_files}


@app.get("/api/captions/{subject_id}")
def get_episode_captions(subject_id: str, se: int = 1, ep: int = 1, request: Request = None):
    base_host = str(request.base_url).rstrip("/") if request else "http://127.0.0.1:8000"
    captions, seen_langs = [], set()

    def add_tracks(tracks):
        for tr in tracks or []:
            sub_url = tr.get("url") or tr.get("subUrl") or tr.get("captionUrl") or ""
            lang = tr.get("lan") or tr.get("language") or tr.get("lang") or ""
            label = tr.get("lanName") or tr.get("label") or tr.get("title") or lang
            key = f"{lang}:{label}"
            if sub_url and key not in seen_langs:
                seen_langs.add(key)
                captions.append({
                    "id": str(tr.get("id") or ""),
                    "language": lang,
                    "label": label,
                    "format": "vtt" if ".vtt" in sub_url else "srt",
                    "proxyUrl": f"{base_host}/api/proxy?url={quote(sub_url, safe='')}",
                })

    try:
        play_res = mb_request("GET", "/wefeed-mobile-bff/subject-api/play-info/v2", params={"subjectId": subject_id, "se": se, "ep": ep, "isVip": "true"}, viewer_addr=IN_VIEWER_IP)
        streams = (play_res.get("data") or {}).get("streams") or []
        if streams and streams[0].get("id"):
            sc_res = mb_request("GET", "/wefeed-mobile-bff/subject-api/get-stream-captions", params={"streamId": str(streams[0]["id"]), "subjectId": subject_id})
            add_tracks((sc_res.get("data") or {}).get("extCaptions"))
    except Exception:
        pass

    try:
        est_page = str(max(1, ((ep - 1) // 10) + 1)) if se == 1 and ep > 10 else "1"
        r_res = mb_request(
            "GET", "/wefeed-mobile-bff/subject-api/resource/v2",
            params={"subjectId": subject_id, "page": est_page, "perPage": 10, "all": 0, "startPosition": 0, "endPosition": 10, "pagerMode": 0, "se": se, "epFrom": ep, "epTo": ep},
            viewer_addr=IN_VIEWER_IP,
        )
        for it in (r_res.get("data") or {}).get("list") or []:
            if not match_episode(it, se, ep):
                continue
            add_tracks(it.get("extCaptions"))
            rid = str(it.get("resourceId") or "0")
            if rid != "0":
                ec_res = mb_request("GET", "/wefeed-mobile-bff/subject-api/get-ext-captions", params={"resourceId": rid, "subjectId": subject_id})
                add_tracks((ec_res.get("data") or {}).get("extCaptions"))
                if captions:
                    break
    except Exception:
        pass

    return {"subjectId": subject_id, "se": se, "ep": ep, "count": len(captions), "captions": captions}


@app.get("/api/proxy")
def proxy_cdn(url: str, cookie: str = "", download: int = 0, filename: str = "KINOX_PRO.mp4", request: Request = None):
    target_url = unquote(url)
    cookie_val = unquote(cookie)

    host = (urlparse(target_url).hostname or "").lower()
    if not any(host.endswith(sfx) for sfx in ALLOWED_CDN_SUFFIXES):
        raise HTTPException(status_code=403, detail="Blocked non-whitelisted upstream domain")

    clean_path = target_url.split("?")[0].lower()
    is_manifest_or_sub = clean_path.endswith((".mpd", ".srt", ".vtt"))

    range_header = ""
    if not download and not is_manifest_or_sub:
        raw_range = request.headers.get("range", "") if request else ""
        m = re.match(r"bytes=(\d+)-(\d*)", raw_range)
        if m:
            start_b = int(m.group(1))
            end_b = int(m.group(2)) if m.group(2) else (start_b + 4 * 1024 * 1024 - 1)
            if end_b - start_b > 4 * 1024 * 1024:
                end_b = start_b + 4 * 1024 * 1024 - 1
            range_header = f"bytes={start_b}-{end_b}"
        else:
            range_header = f"bytes=0-{4 * 1024 * 1024 - 1}"

    header_profiles = [
        {"User-Agent": "okhttp/4.12.0", "Accept": "*/*", "Accept-Encoding": "identity", "Connection": "keep-alive"},
        {"User-Agent": "Dalvik/2.1.0 (Linux; U; Android 13; SM-G991B Build/TP1A.220624.014)", "Referer": "https://api4.aoneroom.com/", "Accept": "*/*", "Accept-Encoding": "identity"},
        {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", "Referer": "https://h5.aoneroom.com/", "Accept": "*/*"},
    ]

    upstream = None
    last_status = 502
    for base_headers in header_profiles:
        req_headers = dict(base_headers)
        if cookie_val:
            req_headers["Cookie"] = cookie_val
        if range_header:
            req_headers["Range"] = range_header

        try:
            r = requests.get(target_url, headers=req_headers, stream=True, timeout=(8, 25))
            last_status = r.status_code
            if r.status_code in (200, 206):
                upstream = r
                break
            r.close()
        except Exception:
            last_status = 504
            continue

    if upstream is None:
        raise HTTPException(status_code=last_status, detail=f"CDN rejected stream request (HTTP {last_status})")

    if clean_path.endswith(".srt"):
        srt_text = upstream.content.decode("utf-8", errors="replace")
        vtt_text = "WEBVTT\n\n" + re.sub(r"(\d{2}:\d{2}:\d{2}),(\d{3})", r"\1.\2", srt_text)
        return Response(content=vtt_text, media_type="text/vtt; charset=utf-8")

    if clean_path.endswith(".mpd"):
        mpd_text = upstream.text
        base_host = str(request.base_url).rstrip("/")

        def rewrite_url(match):
            tag, inner = match.group(1), match.group(2).strip()
            abs_u = urljoin(target_url, inner)
            proxied = f"{base_host}/api/proxy?url={quote(abs_u, safe='')}&cookie={quote(cookie_val, safe='')}"
            return f"<{tag}>{proxied}</{tag}>"

        mpd_text = re.sub(r"<(BaseURL)>([^<]+)</BaseURL>", rewrite_url, mpd_text)

        def rewrite_attr(match):
            attr, val = match.group(1), match.group(2)
            if not val.startswith("data:"):
                abs_u = urljoin(target_url, val)
                encoded_u = quote(abs_u, safe="$%")
                proxied = f"{base_host}/api/proxy?url={encoded_u}&cookie={quote(cookie_val, safe='')}"
                return f'{attr}="{proxied}"'
            return match.group(0)

        mpd_text = re.sub(r'\b(media|initialization)="([^"]+)"', rewrite_attr, mpd_text)
        return Response(content=mpd_text, media_type="application/dash+xml")

    resp_headers = {"Accept-Ranges": "bytes"}
    for h in ("Content-Type", "Content-Length", "Content-Range"):
        if h in upstream.headers:
            resp_headers[h] = upstream.headers[h]

    if download:
        safe_name = re.sub(r'[^a-zA-Z0-9._ -]', '', filename).strip() or "KINOX_PRO.mp4"
        if not safe_name.lower().endswith(".mp4"):
            safe_name += ".mp4"
        resp_headers["Content-Disposition"] = f'attachment; filename="{safe_name}"'

    return StreamingResponse(upstream.iter_content(chunk_size=131072), status_code=upstream.status_code, headers=resp_headers)


@app.get("/")
def serve_player():
    if os.path.exists("static/index.html"):
        return FileResponse("static/index.html")
    return FileResponse("index.html")


for route in list(app.routes):
    if hasattr(route, "path") and route.path.startswith("/api/"):
        alt_path = route.path[4:]
        app.add_api_route(alt_path, route.endpoint, methods=list(route.methods))

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", "8000"))
    uvicorn.run(app, host="0.0.0.0", port=port)
    
