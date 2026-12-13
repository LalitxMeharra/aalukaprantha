from moviebox_server import app as fastapi_app

async def app(scope, receive, send):
    if scope["type"] in ("http", "websocket"):
        path = scope.get("path", "")
        if not path.startswith("/api/") and path != "/api":
            scope["path"] = "/api" + (path if path.startswith("/") else "/" + path)
    await fastapi_app(scope, receive, send)
