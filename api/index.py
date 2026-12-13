from moviebox_server import app as fastapi_app

async def app(scope, receive, send):
    if scope["type"] in ("http", "websocket"):
        path = scope.get("path", "")
        if path == "/api" or path == "/api/":
            scope["path"] = "/"
    await fastapi_app(scope, receive, send)
