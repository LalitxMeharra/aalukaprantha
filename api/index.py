from urllib.parse import parse_qs, urlencode
from moviebox_server import app as fastapi_app

async def app(scope, receive, send):
    if scope["type"] in ("http", "websocket"):
        qs = parse_qs(scope.get("query_string", b"").decode("utf-8"), keep_blank_values=True)
        if "__path" in qs:
            real_path = qs.pop("__path")[0]
            scope["path"] = real_path
            scope["raw_path"] = real_path.encode("utf-8")
            clean_qs = urlencode(qs, doseq=True).encode("utf-8")
            scope["query_string"] = clean_qs
    await fastapi_app(scope, receive, send)
