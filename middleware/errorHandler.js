import multer from "multer";

export function errorHandler(err, _req, res, _next) {
  console.error(err);
  if (err instanceof multer.MulterError) {
    const status = err.statusCode || (err.code === "LIMIT_FILE_SIZE" ? 413 : 400);
    return res.status(status).json({
      message: err.message || "Upload failed",
      code: err.code,
    });
  }
  const status = err.statusCode || err.status || 500;
  res.status(status).json({
    message: err.message || "Server error",
    stack: process.env.NODE_ENV === "production" ? undefined : err.stack,
  });
}
