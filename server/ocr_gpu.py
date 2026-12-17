"""Optional NVIDIA CUDA GPU backend for server-side OCR.

Supports rapidocr_onnxruntime (CUDAExecutionProvider) or easyocr (gpu=True) when
installed on a GPU host, returning plain text and region bounding boxes.
"""

from __future__ import annotations

import base64
import io
import json
import os
import sys


def probe_gpu_ocr():
    try:
        import onnxruntime as ort  # type: ignore

        cuda_ok = "CUDAExecutionProvider" in ort.get_available_providers()
    except Exception:
        cuda_ok = False
    try:
        import torch  # type: ignore

        cuda_ok = cuda_ok or bool(torch.cuda.is_available())
    except Exception:
        pass
    if not cuda_ok and os.environ.get("OCR_ALLOW_PYTHON_CPU") != "1":
        return {"available": False, "backend": None}
    for name in ("rapidocr_onnxruntime", "easyocr"):
        try:
            __import__(name)
            return {"available": True, "backend": name, "cuda": cuda_ok}
        except Exception:
            continue
    return {"available": False, "backend": None}


if __name__ == "__main__" and "--probe" in sys.argv:
    print(json.dumps(probe_gpu_ocr()))
    sys.exit(0)


def main() -> int:
    info = probe_gpu_ocr()
    if not info.get("available"):
        return 2
    backend = info["backend"]
    if backend == "rapidocr_onnxruntime":
        from rapidocr_onnxruntime import RapidOCR  # type: ignore

        engine = RapidOCR(det_use_cuda=bool(info.get("cuda")), rec_use_cuda=bool(info.get("cuda")))

        def run_ocr(img_bytes: bytes):
            result, _ = engine(img_bytes)
            lines = []
            segments = []
            for idx, item in enumerate(result or [], start=1):
                box, text, _conf = item
                clean = str(text or "").strip()
                if not clean:
                    continue
                xs = [pt[0] for pt in box]
                ys = [pt[1] for pt in box]
                x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
                lines.append(clean)
                segments.append({
                    "id": f"image:paragraph:{idx}",
                    "text": clean,
                    "locator": {
                        "kind": "image-region",
                        "x": int(round(x0)),
                        "y": int(round(y0)),
                        "width": max(1, int(round(x1 - x0))),
                        "height": max(1, int(round(y1 - y0))),
                    },
                })
            return "\n".join(lines), segments
    else:
        import easyocr  # type: ignore
        import numpy as np
        from PIL import Image  # type: ignore

        reader = easyocr.Reader(["en"], gpu=bool(info.get("cuda")))

        def run_ocr(img_bytes: bytes):
            arr = np.array(Image.open(io.BytesIO(img_bytes)).convert("RGB"))
            result = reader.readtext(arr)
            lines = []
            segments = []
            for idx, item in enumerate(result or [], start=1):
                box, text, _conf = item
                clean = str(text or "").strip()
                if not clean:
                    continue
                xs = [pt[0] for pt in box]
                ys = [pt[1] for pt in box]
                x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
                lines.append(clean)
                segments.append({
                    "id": f"image:paragraph:{idx}",
                    "text": clean,
                    "locator": {
                        "kind": "image-region",
                        "x": int(round(x0)),
                        "y": int(round(y0)),
                        "width": max(1, int(round(x1 - x0))),
                        "height": max(1, int(round(y1 - y0))),
                    },
                })
            return "\n".join(lines), segments

    print(json.dumps({"event": "ready", "backend": backend, "cuda": bool(info.get("cuda"))}), flush=True)
    for raw_line in sys.stdin:
        raw_line = raw_line.strip()
        if not raw_line:
            continue
        req = json.loads(raw_line)
        req_id = req.get("id")
        try:
            img_bytes = base64.b64decode(req["imageB64"])
            text, segments = run_ocr(img_bytes)
            print(json.dumps({"id": req_id, "text": text, "segments": segments}), flush=True)
        except Exception as exc:
            print(json.dumps({"id": req_id, "error": str(exc)}), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
