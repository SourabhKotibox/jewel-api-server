import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import multer from "multer";
import { mapProduct, normalizeProductBody } from "../controllers/productController.js";
import { errorHandler } from "../middleware/errorHandler.js";
import {
  UPLOAD_DIR,
  VIDEO_MAX_BYTES,
  isAllowedProductVideo,
  uploadStaticOptions,
  videoUploadSingle,
} from "../middleware/upload.js";
import Product from "../models/Product.js";

function fakeReq(host = "api.example.com") {
  return {
    protocol: "https",
    get(header) {
      return header === "host" ? host : "";
    },
  };
}

function asDoc(data) {
  return { toObject: () => ({ ...data }) };
}

test("Product.videos is an optional string array defaulting to []", () => {
  const videos = Product.schema.path("videos");
  assert.equal(videos.instance, "Array");
  assert.equal(videos.caster.instance, "String");
  assert.notEqual(videos.options.required, true);
  assert.deepEqual(videos.getDefault(), []);

  const doc = new Product({ sku: "vid-1", name: "Video ring", slug: "video-ring", price: 1000 });
  assert.deepEqual(doc.videos, []);
  assert.ok(Product.schema.path("images"));
});

test("isAllowedProductVideo accepts mp4, webm, and mov only", () => {
  assert.equal(isAllowedProductVideo({ originalname: "clip.mp4", mimetype: "video/mp4" }), true);
  assert.equal(isAllowedProductVideo({ originalname: "clip.webm", mimetype: "video/webm" }), true);
  assert.equal(isAllowedProductVideo({ originalname: "clip.MOV", mimetype: "video/quicktime" }), true);
  assert.equal(isAllowedProductVideo({ originalname: "clip.mp4", mimetype: "application/octet-stream" }), true);
  assert.equal(isAllowedProductVideo({ originalname: "clip.mov", mimetype: "video/mp4" }), true);
  assert.equal(isAllowedProductVideo({ originalname: "photo.jpg", mimetype: "image/jpeg" }), false);
  assert.equal(isAllowedProductVideo({ originalname: "photo.mp4", mimetype: "image/jpeg" }), false);
  assert.equal(isAllowedProductVideo({ originalname: "clip.avi", mimetype: "video/mp4" }), false);
  assert.equal(VIDEO_MAX_BYTES, 50 * 1024 * 1024);
});

test("normalizeProductBody stores videos without changing images or category fields", () => {
  const saved = normalizeProductBody(
    {
      name: "Amiel Choker",
      category: "Necklaces",
      categoryId: "507f1f77bcf86cd799439011",
      images: ["https://cdn.example.com/uploads/a.jpg"],
      videos: [
        "https://cdn.example.com/uploads/a.mp4",
        "https://cdn.example.com/uploads/b.webm",
      ],
    },
    {}
  );

  assert.equal(saved.category, "Necklaces");
  assert.deepEqual(saved.categories, ["Necklaces"]);
  assert.equal(String(saved.categoryId), "507f1f77bcf86cd799439011");
  assert.deepEqual(saved.images, ["/uploads/a.jpg"]);
  assert.deepEqual(saved.videos, ["/uploads/a.mp4", "/uploads/b.webm"]);

  const fromJson = normalizeProductBody(
    { videos: '["/uploads/a.mp4","/uploads/b.mov"]' },
    {}
  );
  assert.deepEqual(fromJson.videos, ["/uploads/a.mp4", "/uploads/b.mov"]);

  const fromLines = normalizeProductBody(
    { videos: "/uploads/a.mp4\n/uploads/b.webm\n" },
    {}
  );
  assert.deepEqual(fromLines.videos, ["/uploads/a.mp4", "/uploads/b.webm"]);

  const omitted = normalizeProductBody({ images: ["/uploads/a.jpg"] }, {});
  assert.equal(omitted.videos, undefined);
  assert.deepEqual(omitted.images, ["/uploads/a.jpg"]);

  assert.deepEqual(normalizeProductBody({ videos: "" }, {}).videos, []);
  assert.deepEqual(normalizeProductBody({ videos: [] }, {}).videos, []);

  const withFiles = normalizeProductBody(
    { videos: ["/uploads/v.mp4"], category: ["Rings", "Diamond"] },
    { files: [{ filename: "img.jpg" }] }
  );
  assert.deepEqual(withFiles.images, ["/uploads/img.jpg"]);
  assert.deepEqual(withFiles.videos, ["/uploads/v.mp4"]);
  assert.equal(withFiles.category, "Rings");
  assert.deepEqual(withFiles.categories, ["Rings", "Diamond"]);
});

test("mapProduct returns absolute video URLs and [] when videos are missing", () => {
  const req = fakeReq();
  const mapped = mapProduct(
    req,
    asDoc({
      sku: "sku1",
      pricingMode: "fixed",
      images: ["/uploads/a.jpg"],
      videos: ["/uploads/a.mp4", "https://old.example.com/uploads/b.mov"],
    }),
    {}
  );

  assert.equal(mapped.id, "sku1");
  assert.deepEqual(mapped.images, ["https://api.example.com/uploads/a.jpg"]);
  assert.deepEqual(mapped.videos, [
    "https://api.example.com/uploads/a.mp4",
    "https://api.example.com/uploads/b.mov",
  ]);

  const legacy = mapProduct(
    req,
    asDoc({ sku: "sku2", pricingMode: "fixed", images: [] }),
    {}
  );
  assert.deepEqual(legacy.videos, []);
});

test("video upload middleware accepts a video file field and rejects other types", async () => {
  const app = express();
  app.post("/api/upload/video", videoUploadSingle, (req, res) => {
    res.status(201).json({
      filename: req.file.filename,
      mimetype: req.file.mimetype,
      size: req.file.size,
    });
  });
  app.use(errorHandler);

  const server = app.listen(0);
  await once(server, "listening");
  const port = server.address().port;
  const created = [];

  try {
    const ok = new FormData();
    ok.append("file", new Blob(["mp4-bytes"], { type: "video/mp4" }), "lookbook.mp4");
    const okRes = await fetch(`http://127.0.0.1:${port}/api/upload/video`, { method: "POST", body: ok });
    assert.equal(okRes.status, 201);
    const okBody = await okRes.json();
    assert.match(okBody.filename, /lookbook\.mp4$/);
    created.push(path.join(UPLOAD_DIR, okBody.filename));

    const bad = new FormData();
    bad.append("file", new Blob(["img"], { type: "image/jpeg" }), "photo.jpg");
    const badRes = await fetch(`http://127.0.0.1:${port}/api/upload/video`, { method: "POST", body: bad });
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.match(badBody.message, /MP4, WebM, or MOV/);

    const wrongField = new FormData();
    wrongField.append("video", new Blob(["mp4"], { type: "video/mp4" }), "other.mp4");
    const wrongRes = await fetch(`http://127.0.0.1:${port}/api/upload/video`, {
      method: "POST",
      body: wrongField,
    });
    assert.equal(wrongRes.status, 400);
    const wrongBody = await wrongRes.json();
    assert.equal(wrongBody.code, "LIMIT_UNEXPECTED_FILE");
  } finally {
    for (const file of created) fs.rmSync(file, { force: true });
    server.close();
    await once(server, "close");
  }
});

test("uploaded videos are served with a video MIME type and byte ranges", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "madhu-video-"));
  const payload = Buffer.from("0123456789abcdef");
  fs.writeFileSync(path.join(dir, "clip.mp4"), payload);
  fs.writeFileSync(path.join(dir, "clip.webm"), payload);
  fs.writeFileSync(path.join(dir, "clip.mov"), payload);
  fs.writeFileSync(path.join(dir, "still.jpg"), payload);

  const app = express();
  app.use("/uploads", express.static(dir, uploadStaticOptions()));
  const server = app.listen(0);
  await once(server, "listening");
  const port = server.address().port;

  try {
    const mp4 = await fetch(`http://127.0.0.1:${port}/uploads/clip.mp4`, {
      headers: { Range: "bytes=0-3" },
    });
    assert.equal(mp4.status, 206);
    assert.equal(mp4.headers.get("content-type"), "video/mp4");
    assert.equal(mp4.headers.get("accept-ranges"), "bytes");
    assert.equal(mp4.headers.get("content-range"), "bytes 0-3/16");
    assert.equal(Buffer.from(await mp4.arrayBuffer()).toString(), "0123");

    const webm = await fetch(`http://127.0.0.1:${port}/uploads/clip.webm`);
    assert.equal(webm.status, 200);
    assert.equal(webm.headers.get("content-type"), "video/webm");
    assert.equal(webm.headers.get("accept-ranges"), "bytes");

    const mov = await fetch(`http://127.0.0.1:${port}/uploads/clip.mov`);
    assert.equal(mov.status, 200);
    assert.equal(mov.headers.get("content-type"), "video/quicktime");

    const jpg = await fetch(`http://127.0.0.1:${port}/uploads/still.jpg`);
    assert.equal(jpg.status, 200);
    assert.equal(jpg.headers.get("content-type"), "image/jpeg");
  } finally {
    server.close();
    await once(server, "close");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("oversized multer errors use 413 and keep the video limit message", () => {
  const err = new multer.MulterError("LIMIT_FILE_SIZE");
  err.statusCode = 413;
  err.message = "Video exceeds the 50 MB upload limit";

  let status = 0;
  let body = null;
  const res = {
    status(code) {
      status = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
  };

  errorHandler(err, {}, res, () => {});
  assert.equal(status, 413);
  assert.equal(body.message, "Video exceeds the 50 MB upload limit");
  assert.equal(body.code, "LIMIT_FILE_SIZE");
  assert.equal(body.stack, undefined);
});
