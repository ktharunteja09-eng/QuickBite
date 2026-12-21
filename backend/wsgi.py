from gevent import monkey

monkey.patch_all()

from app import create_app  # noqa: E402
from app.extensions import socketio  # noqa: E402

application = create_app()

if __name__ == "__main__":
    socketio.run(application, host="0.0.0.0", port=5000)
