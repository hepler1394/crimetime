#!/usr/bin/env python3
"""Blur every face in a video.

    python faces.py blur <in.mp4> <out.mp4>

OpenCV FaceDetectorYN with the YuNet model from the opencv/opencv_zoo GitHub repository
(models/face_detection_yunet/face_detection_yunet_2023mar.onnx), kept under ~/.cache/crimetime/.
The file's SHA-256 is pinned below and checked every time the model loads; a missing or changed
model exits 2 (so does a missing OpenCV), and the footage format that asked for the blur holds
rather than going out with faces in it.

Every detected face is gaussian-blurred with a 30 percent margin on every side. A detection is
carried 6 frames either side of the frame it was found in, so a frame the detector missed does
not flash a face. The sound is copied through unchanged.

Get the model once (the hash below is what makes it the right one):
    curl -L -o ~/.cache/crimetime/face_detection_yunet_2023mar.onnx \
      https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx

Exit codes: 0 done, 1 failed, 2 the model or OpenCV is not usable.
"""
import hashlib
import os
import subprocess
import sys

MODEL_NAME = "face_detection_yunet_2023mar.onnx"
MODEL_SHA256 = "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"
MODEL_SOURCE = "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/" + MODEL_NAME
# CTS_YUNET_MODEL points the script at another copy of the model (the hash is still checked).
MODEL_PATH = os.environ.get("CTS_YUNET_MODEL") or os.path.join(os.path.expanduser("~"), ".cache", "crimetime", MODEL_NAME)

MARGIN = 0.30   # of the face's width and height, added on every side
CARRY = 6       # frames a detection is kept either side of where it was found
SCORE = 0.6
NMS = 0.3


def die(code, msg):
    print(msg, file=sys.stderr)
    sys.exit(code)


def check_model():
    if not os.path.isfile(MODEL_PATH):
        die(2, f"faces.py: the YuNet model is missing at {MODEL_PATH}; get it from {MODEL_SOURCE}")
    h = hashlib.sha256()
    with open(MODEL_PATH, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    if h.hexdigest() != MODEL_SHA256:
        die(2, f"faces.py: {MODEL_PATH} has SHA-256 {h.hexdigest()}, not the pinned {MODEL_SHA256}; refusing to use it")


def grow(box, w, h):
    x, y, bw, bh = box
    x0 = max(0, int(round(x - MARGIN * bw)))
    y0 = max(0, int(round(y - MARGIN * bh)))
    x1 = min(w, int(round(x + bw + MARGIN * bw)))
    y1 = min(h, int(round(y + bh + MARGIN * bh)))
    return (x0, y0, x1, y1) if x1 > x0 and y1 > y0 else None


def blur_box(frame, b, cv2):
    """Gaussian blur of one box. A big sigma is applied on a shrunk copy (the same blur, far cheaper)."""
    x0, y0, x1, y1 = b
    region = frame[y0:y1, x0:x1]
    side = max(x1 - x0, y1 - y0)
    sigma = max(6.0, side / 5.0)
    f = max(1.0, sigma / 4.0)
    if f > 1.0:
        sw, sh = max(1, int((x1 - x0) / f)), max(1, int((y1 - y0) / f))
        small = cv2.resize(region, (sw, sh), interpolation=cv2.INTER_AREA)
        small = cv2.GaussianBlur(small, (0, 0), sigma / f)
        frame[y0:y1, x0:x1] = cv2.resize(small, (x1 - x0, y1 - y0), interpolation=cv2.INTER_LINEAR)
    else:
        frame[y0:y1, x0:x1] = cv2.GaussianBlur(region, (0, 0), sigma)


def distinct(boxes):
    """The boxes with duplicates and any box lying inside another dropped."""
    keep = []
    for b in sorted(set(boxes), key=lambda c: -((c[2] - c[0]) * (c[3] - c[1]))):
        if not any(k[0] <= b[0] and k[1] <= b[1] and k[2] >= b[2] and k[3] >= b[3] for k in keep):
            keep.append(b)
    return keep


def blur(src, dst):
    try:
        import cv2
    except ImportError:
        die(2, "faces.py: OpenCV is not installed (pip install opencv-python)")
    check_model()
    cap = cv2.VideoCapture(src)
    if not cap.isOpened():
        die(1, f"faces.py: cannot open {src}")
    w, h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    det = cv2.FaceDetectorYN.create(MODEL_PATH, "", (w, h), SCORE, NMS, 5000)

    # Pass 1: where the faces are, frame by frame.
    found = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        _, faces = det.detect(frame)
        found.append([g for g in (grow(f[:4], w, h) for f in (faces if faces is not None else [])) if g])
    cap.release()
    n = len(found)

    # Pass 2: blur, with each detection carried CARRY frames either side.
    cap = cv2.VideoCapture(src)
    tmp = dst + ".part.mp4"
    enc = subprocess.Popen(
        ["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{w}x{h}", "-r", f"{fps:.5f}", "-i", "-",
         "-i", src, "-map", "0:v", "-map", "1:a?", "-c:v", "libx264", "-preset", "medium", "-crf", "15", "-pix_fmt", "yuv420p",
         "-c:a", "copy", "-movflags", "+faststart", tmp],
        stdin=subprocess.PIPE)
    blurred = most = 0
    for i in range(n):
        ok, frame = cap.read()
        if not ok:
            break
        boxes = distinct([b for j in range(max(0, i - CARRY), min(n, i + CARRY + 1)) for b in found[j]])
        if boxes:
            blurred += 1
            most = max(most, len(boxes))
        for b in boxes:
            blur_box(frame, b, cv2)
        enc.stdin.write(frame.tobytes())
    cap.release()
    enc.stdin.close()
    if enc.wait() != 0:
        if os.path.exists(tmp):
            os.remove(tmp)
        die(1, "faces.py: ffmpeg failed")
    os.replace(tmp, dst)
    print(f"{n} frames, {sum(1 for f in found if f)} with a face found, {blurred} blurred (carry {CARRY}), {most} boxes at most in one frame")


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] != "blur":
        die(1, "usage: faces.py blur <in.mp4> <out.mp4>")
    blur(sys.argv[2], sys.argv[3])
