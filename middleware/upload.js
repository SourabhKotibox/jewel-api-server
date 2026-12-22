import multer from "multer";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOAD_DIR = path.join(__dirname, "..", "uploads");

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
    cb(null, `${Date.now()}-${safe}`);
  },
});

const fileFilter = (_req, file, cb) => {
  const ok = /^(image|video|application\/pdf)/.test(file.mimetype);
  if (ok) cb(null, true);
  else {
    const err = new Error("Only images, video, or PDF allowed");
    err.statusCode = 400;
    cb(err);
  }
};

/** Images, PDFs, and short videos on the generic upload routes. */
export const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 12 * 1024 * 1024 },
});

export const VIDEO_MIME_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
export const VIDEO_EXTENSIONS = [".mp4", ".webm", ".mov"];
/** 50 MB per video file. */
export const VIDEO_MAX_BYTES = 50 * 1024 * 1024;

const VIDEO_MIME_SET = new Set(VIDEO_MIME_TYPES);
const VIDEO_EXT_SET = new Set(VIDEO_EXTENSIONS);

export const VIDEO_CONTENT_TYPES = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

/**
 * Accept mp4 / webm / mov. Extension is required so the static server can
 * set a video MIME type. Unknown or empty client MIME types are allowed
 * when the extension is one of those three; other video/* types are allowed
 * with a matching extension (some browsers mislabel .mov).
 */
export function isAllowedProductVideo(file) {
  const ext = path.extname(file?.originalname || "").toLowerCase();
  const mime = String(file?.mimetype || "")
    .toLowerCase()
    .split(";")[0]
    .trim();
  if (!VIDEO_EXT_SET.has(ext)) return false;
  if (!mime || mime === "application/octet-stream" || mime === "binary/octet-stream") return true;
  if (VIDEO_MIME_SET.has(mime)) return true;
  return mime.startsWith("video/");
}

const videoFileFilter = (_req, file, cb) => {
  if (isAllowedProductVideo(file)) {
    cb(null, true);
    return;
  }
  const err = new Error("Only MP4, WebM, or MOV videos are allowed");
  err.statusCode = 400;
  cb(err);
};

export const uploadVideo = multer({
  storage,
  fileFilter: videoFileFilter,
  limits: { fileSize: VIDEO_MAX_BYTES },
});

/** Multer single-file middleware for POST /api/upload/video (field name: file). */
export function videoUploadSingle(req, res, next) {
  uploadVideo.single("file")(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") {
      err.statusCode = 413;
      err.message = "Video exceeds the 50 MB upload limit";
    }
    next(err);
  });
}

export function fileUrl(filename) {
  if (!filename) return "";
  return `/uploads/${filename}`;
}

/** Force video MIME types and advertise byte ranges so players can seek. */
export function setUploadHeaders(res, filePath) {
  const ext = path.extname(filePath || "").toLowerCase();
  const type = VIDEO_CONTENT_TYPES[ext];
  if (!type) return;
  res.setHeader("Content-Type", type);
  res.setHeader("Accept-Ranges", "bytes");
}

export function uploadStaticOptions() {
  return {
    acceptRanges: true,
    setHeaders: setUploadHeaders,
  };
}
