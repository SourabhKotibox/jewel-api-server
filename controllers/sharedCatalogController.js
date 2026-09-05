import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import SharedCatalog from "../models/SharedCatalog.js";
import Product from "../models/Product.js";
import { loadMetalRates, mapProduct } from "./productController.js";

const JWT_SECRET = process.env.JWT_SECRET || "madhu_dev_secret_change_me";
const PASSCODE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_UNLOCK_ATTEMPTS = 8;
const PASSCODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const UNAVAILABLE = "This private collection is no longer available.";

function createToken() {
  return crypto.randomBytes(16).toString("base64url");
}

function createNonce() {
  return crypto.randomBytes(8).toString("hex");
}

function createPasscode() {
  const bytes = crypto.randomBytes(6);
  let out = "";
  for (let i = 0; i < 6; i += 1) {
    out += PASSCODE_CHARS[bytes[i] % PASSCODE_CHARS.length];
  }
  return out;
}

function isExpired(doc) {
  return !doc?.passcodeExpiresAt || new Date(doc.passcodeExpiresAt).getTime() <= Date.now();
}

function publicMeta(doc) {
  return {
    title: doc.title,
    clientName: doc.clientName || "",
    note: doc.note || "",
    expiresAt: doc.passcodeExpiresAt,
    expired: isExpired(doc),
    revoked: doc.isActive === false,
    requiresPasscode: true,
  };
}

function adminView(doc, extras = {}) {
  const expired = isExpired(doc);
  let status = "Active";
  if (doc.isActive === false) status = "Revoked";
  else if (expired) status = "Expired";
  return {
    id: String(doc._id),
    token: doc.token,
    title: doc.title,
    clientName: doc.clientName || "",
    note: doc.note || "",
    productIds: (doc.productIds || []).map((id) => String(id)),
    productCount: (doc.productIds || []).length,
    expiresAt: doc.passcodeExpiresAt,
    isActive: doc.isActive !== false,
    expired,
    status,
    failedAttempts: doc.failedAttempts || 0,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    lastAccessedAt: doc.lastAccessedAt || null,
    sharePath: `/view/${doc.token}`,
    ...extras,
  };
}

async function findAdminCatalog(id) {
  if (!mongoose.isValidObjectId(id)) return null;
  return SharedCatalog.findById(id);
}

async function resolveProducts(ids) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))];
  if (!list.length) return [];

  const objectIds = list.filter((id) => mongoose.isValidObjectId(id));
  const found = await Product.find({
    $or: [
      { sku: { $in: list } },
      { slug: { $in: list } },
      ...(objectIds.length ? [{ _id: { $in: objectIds } }] : []),
    ],
  });

  const byKey = new Map();
  for (const product of found) {
    byKey.set(product.sku, product);
    if (product.slug) byKey.set(product.slug, product);
    byKey.set(String(product._id), product);
  }

  const seen = new Set();
  const products = [];
  for (const id of list) {
    const product = byKey.get(id);
    if (!product) continue;
    const key = String(product._id);
    if (seen.has(key)) continue;
    seen.add(key);
    products.push(product);
  }
  return products;
}

async function productsForCatalog(req, doc) {
  const ids = doc.productIds || [];
  if (!ids.length) return [];
  const found = await Product.find({ _id: { $in: ids } });
  const order = new Map(ids.map((id, i) => [String(id), i]));
  found.sort((a, b) => (order.get(String(a._id)) ?? 0) - (order.get(String(b._id)) ?? 0));
  const rates = await loadMetalRates();
  return found.map((p) => mapProduct(req, p, rates));
}

function signShareAccess(doc) {
  const ms = new Date(doc.passcodeExpiresAt).getTime() - Date.now();
  const seconds = Math.max(60, Math.floor(ms / 1000));
  return jwt.sign(
    { typ: "share", token: doc.token, catalogId: String(doc._id), nonce: doc.accessNonce || "" },
    JWT_SECRET,
    { expiresIn: seconds }
  );
}

function readSharePayload(req) {
  const header = req.headers["x-share-access"] || req.headers.authorization || "";
  const raw = String(header).startsWith("Bearer ") ? String(header).slice(7) : String(header);
  if (!raw) return null;
  try {
    const decoded = jwt.verify(raw, JWT_SECRET);
    if (decoded?.typ !== "share" || !decoded.token) return null;
    return decoded;
  } catch {
    return null;
  }
}

export async function listSharedCatalogs(_req, res, next) {
  try {
    const rows = await SharedCatalog.find().sort({ createdAt: -1 }).limit(200);
    res.json(rows.map((doc) => adminView(doc)));
  } catch (err) {
    next(err);
  }
}

export async function getSharedCatalog(req, res, next) {
  try {
    const doc = await findAdminCatalog(req.params.id);
    if (!doc) return res.status(404).json({ message: "Shared catalog not found" });
    const products = await productsForCatalog(req, doc);
    res.json(adminView(doc, { products }));
  } catch (err) {
    next(err);
  }
}

export async function createSharedCatalog(req, res, next) {
  try {
    const title = String(req.body?.title || "").trim();
    if (!title) return res.status(400).json({ message: "Title is required" });

    const products = await resolveProducts(req.body?.productIds || req.body?.products);
    if (!products.length) {
      return res.status(400).json({ message: "Select at least one product" });
    }

    const passcode = createPasscode();
    const doc = await SharedCatalog.create({
      token: createToken(),
      title,
      clientName: String(req.body?.clientName || "").trim(),
      note: String(req.body?.note || "").trim(),
      productIds: products.map((p) => p._id),
      passcodeHash: await bcrypt.hash(passcode, 10),
      passcodeExpiresAt: new Date(Date.now() + PASSCODE_TTL_MS),
      isActive: true,
      accessNonce: createNonce(),
      failedAttempts: 0,
      createdBy: req.user?._id || null,
    });

    res.status(201).json(adminView(doc, { passcode }));
  } catch (err) {
    next(err);
  }
}

export async function updateSharedCatalog(req, res, next) {
  try {
    const doc = await findAdminCatalog(req.params.id);
    if (!doc) return res.status(404).json({ message: "Shared catalog not found" });

    if (req.body?.title != null) {
      const title = String(req.body.title).trim();
      if (!title) return res.status(400).json({ message: "Title is required" });
      doc.title = title;
    }
    if (req.body?.clientName != null) doc.clientName = String(req.body.clientName).trim();
    if (req.body?.note != null) doc.note = String(req.body.note).trim();
    if (req.body?.isActive != null) doc.isActive = Boolean(req.body.isActive);

    if (req.body?.productIds || req.body?.products) {
      const products = await resolveProducts(req.body.productIds || req.body.products);
      if (!products.length) {
        return res.status(400).json({ message: "Select at least one product" });
      }
      doc.productIds = products.map((p) => p._id);
    }

    await doc.save();
    const products = await productsForCatalog(req, doc);
    res.json(adminView(doc, { products }));
  } catch (err) {
    next(err);
  }
}

export async function regeneratePasscode(req, res, next) {
  try {
    const doc = await findAdminCatalog(req.params.id);
    if (!doc) return res.status(404).json({ message: "Shared catalog not found" });

    const passcode = createPasscode();
    doc.passcodeHash = await bcrypt.hash(passcode, 10);
    doc.passcodeExpiresAt = new Date(Date.now() + PASSCODE_TTL_MS);
    doc.accessNonce = createNonce();
    doc.failedAttempts = 0;
    doc.isActive = true;
    await doc.save();

    res.json(adminView(doc, { passcode }));
  } catch (err) {
    next(err);
  }
}

export async function revokeSharedCatalog(req, res, next) {
  try {
    const doc = await findAdminCatalog(req.params.id);
    if (!doc) return res.status(404).json({ message: "Shared catalog not found" });
    doc.isActive = false;
    doc.accessNonce = createNonce();
    await doc.save();
    res.json(adminView(doc));
  } catch (err) {
    next(err);
  }
}

export async function deleteSharedCatalog(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ message: "Shared catalog not found" });
    }
    const doc = await SharedCatalog.findByIdAndDelete(req.params.id);
    if (!doc) return res.status(404).json({ message: "Shared catalog not found" });
    res.json({ message: "Shared catalog deleted" });
  } catch (err) {
    next(err);
  }
}

export async function getPublicMeta(req, res, next) {
  try {
    const doc = await SharedCatalog.findOne({ token: req.params.token });
    if (!doc || doc.isActive === false) {
      return res.status(404).json({ message: UNAVAILABLE, revoked: true });
    }
    res.json(publicMeta(doc));
  } catch (err) {
    next(err);
  }
}

export async function unlockSharedCatalog(req, res, next) {
  try {
    const doc = await SharedCatalog.findOne({ token: req.params.token });
    if (!doc || doc.isActive === false) {
      return res.status(404).json({ message: UNAVAILABLE });
    }
    if ((doc.failedAttempts || 0) >= MAX_UNLOCK_ATTEMPTS) {
      return res.status(429).json({
        message: "Too many incorrect attempts. Ask the sender for a new passcode.",
      });
    }
    if (isExpired(doc)) {
      return res.status(410).json({
        message: "This passcode has expired. Ask the sender for a new one.",
        expired: true,
        expiresAt: doc.passcodeExpiresAt,
      });
    }

    const passcode = String(req.body?.passcode || "").trim().toUpperCase();
    const ok = passcode && (await bcrypt.compare(passcode, doc.passcodeHash));
    if (!ok) {
      doc.failedAttempts = (doc.failedAttempts || 0) + 1;
      await doc.save();
      const left = Math.max(0, MAX_UNLOCK_ATTEMPTS - doc.failedAttempts);
      return res.status(403).json({
        message: left
          ? `Incorrect passcode. ${left} attempt${left === 1 ? "" : "s"} remaining.`
          : "Too many incorrect attempts. Ask the sender for a new passcode.",
      });
    }

    doc.failedAttempts = 0;
    doc.lastAccessedAt = new Date();
    await doc.save();

    res.json({
      accessToken: signShareAccess(doc),
      expiresAt: doc.passcodeExpiresAt,
      catalog: publicMeta(doc),
      products: await productsForCatalog(req, doc),
    });
  } catch (err) {
    next(err);
  }
}

export async function getUnlockedCatalog(req, res, next) {
  try {
    const payload = readSharePayload(req);
    if (!payload || payload.token !== req.params.token) {
      return res.status(403).json({ message: "Passcode required to view this collection." });
    }

    const doc = await SharedCatalog.findOne({ token: req.params.token });
    if (!doc || doc.isActive === false) {
      return res.status(404).json({ message: UNAVAILABLE });
    }
    if (doc.accessNonce && payload.nonce !== doc.accessNonce) {
      return res.status(403).json({ message: "Passcode required to view this collection." });
    }
    if (isExpired(doc)) {
      return res.status(410).json({
        message: "This passcode has expired. Ask the sender for a new one.",
        expired: true,
      });
    }

    res.json({
      catalog: publicMeta(doc),
      products: await productsForCatalog(req, doc),
      expiresAt: doc.passcodeExpiresAt,
    });
  } catch (err) {
    next(err);
  }
}
