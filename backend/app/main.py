import logging

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.exceptions import HTTPException
from starlette.requests import ClientDisconnect

from app.extraction import ExtractionError, MAX_IMAGE_BYTES, extract_plan, image_too_large

app = FastAPI(title="LUMIN extraction")
logger = logging.getLogger(__name__)
MAX_REQUEST_BYTES = MAX_IMAGE_BYTES + 64 * 1024


def invalid_upload() -> ExtractionError:
    return ExtractionError(422, "invalid_upload", "Upload one image in the image field.")


async def read_image(request: Request) -> bytes:
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if content_type != "multipart/form-data":
        raise invalid_upload()

    from python_multipart.exceptions import MultipartParseError

    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_REQUEST_BYTES:
            raise image_too_large()
        body.extend(chunk)

    async def receive():
        return {"type": "http.request", "body": bytes(body), "more_body": False}

    bounded_request = Request(request.scope, receive)
    try:
        async with bounded_request.form(max_files=1, max_fields=0) as form:
            upload = form.get("image")
            if not isinstance(upload, UploadFile):
                raise invalid_upload()
            image = await upload.read(MAX_IMAGE_BYTES + 1)
            if len(image) > MAX_IMAGE_BYTES:
                raise image_too_large()
            return image
    except MultipartParseError as exc:
        raise invalid_upload() from exc
    except HTTPException as exc:
        if exc.status_code == 400:
            raise invalid_upload() from exc
        raise


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/ready")
def ready():
    try:
        import cv2
        import python_multipart  # noqa: F401
    except (ImportError, OSError):
        logger.exception("LUMIN extraction dependencies are unavailable")
        return JSONResponse({"status": "unavailable"}, status_code=503)
    return {"status": "ready", "opencv": cv2.__version__}


@app.post("/extract")
async def extract(request: Request):
    try:
        image = await read_image(request)
        return await run_in_threadpool(extract_plan, image)
    except ExtractionError as exc:
        return JSONResponse({"code": exc.code, "message": str(exc)}, status_code=exc.status)
    except ClientDisconnect:
        return JSONResponse({"code": "invalid_upload", "message": "The upload was interrupted."}, status_code=400)
    except ImportError:
        logger.exception("LUMIN extraction runtime is unavailable")
        return JSONResponse(
            {"code": "service_unavailable", "message": "Image extraction is temporarily unavailable."},
            status_code=503,
        )
    except Exception:
        logger.exception("LUMIN image processing failed")
        return JSONResponse(
            {"code": "processing_failed", "message": "Could not process this floor plan."},
            status_code=500,
        )
