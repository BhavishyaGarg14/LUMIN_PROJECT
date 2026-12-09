"""Start the local extractor on a socket reserved for this process."""
import errno
import os
import socket

import uvicorn


if __name__ == "__main__":
    requested = os.getenv("LUMIN_EXTRACTION_PORT")
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        try:
            listener.bind(("127.0.0.1", int(requested or 8000)))
        except OSError as error:
            if requested or error.errno != errno.EADDRINUSE:
                raise
            listener.bind(("127.0.0.1", 0))
        print(listener.getsockname()[1], flush=True)
        uvicorn.Server(uvicorn.Config("app.main:app")).run(sockets=[listener])
