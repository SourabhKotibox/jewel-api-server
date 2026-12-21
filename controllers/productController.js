import mongoose from "mongoose";
import Product from "../models/Product.js";
import Category from "../models/Category.js";
import { isStaffRequest } from "../middleware/auth.js";
import { fileUrl } from "../middleware/upload.js";
import { syncProductInventory, mapToObject } from "../utils/inventorySync.js";
import { getSettingValue } from "../services/settingsCache.js";
import {
  computeMarketPrice,
  mergeMetalRates,
} from "../utils/metalPricing.js";

export function mapProduct(req, p, metalRates) {
  const o = p.toObject ? p.toObject() : p;
  const attributes = mapToObject(o.attributes);
  const specifications = mapToObject(o.specifications);
  const variants = (o.variants || []).map((v) => {
    const vo = v.toObject ? v.toObject() : v;
    return {
      ...vo,
      id: String(vo._id || vo.sku),
      options: mapToObject(vo.options),
    };
  });
  const stock =
    o.hasVariants && variants.length
      ? variants.reduce((s, v) => s + (Number(v.stock) || 0), 0)
      : Number(o.stock) || 0;

  const resolveImageUrl = (src) => {
    if (!src) return src;
    if (src.startsWith("data:")) return src; // keep data URIs as-is
    const protocol = req?.protocol || "http";
    const host = req?.get("host") || "";
    // If already absolute, extract just the path so we can rebuild with the real host
    let pathname = src;
    if (/^https?:\/\//i.test(src)) {
      try { pathname = new URL(src).pathname; } catch { return src; }
    }
    if (!host) return src; // can't resolve without host — return as-is
    return `${protocol}://${host}${pathname.startsWith("/") ? pathname : `/${pathname}`}`;
  };

  const rates = metalRates || mergeMetalRates();
  const base = {
    ...o,
    id: o.sku || String(o._id),
    images: (o.images || []).map(resolveImageUrl),
    videos: (Array.isArray(o.videos) ? o.videos : []).map(resolveImageUrl),
    attributes,
    specifications,
    variants,
    stock,
    pricingMode: o.pricingMode || "market",
  };

  if (String(base.pricingMode) === "fixed") {
    return base;
  }

  const computed = computeMarketPrice(base, rates);
  if (computed.ok) {
    base.basePrice = Number(o.price) || 0;
    base.price = computed.price;
    base.priceBreakdown = computed.breakdown;
    base.priceFromMarket = true;
    base.pricingMode = "market";
  }

  return base;
}

export async function loadMetalRates() {
  const raw = await getSettingValue("metalRates", null);
  return mergeMetalRates(raw);
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toObjectId(id) {
  if (!id) return null;
  if (typeof id === "object") return id;
  if (typeof id === "string" && mongoose.isValidObjectId(id)) {
    return new mongoose.Types.ObjectId(id);
  }
  return null;
}

function coerceBool(v) {
  if (typeof v === "boolean") return v;
  if (v === "true" || v === "1") return true;
  if (v === "false" || v === "0") return false;
  return !!v;
}

export function normalizeProductBody(body, req) {
  const next = { ...body };

  if (typeof next.price === "string") next.price = Number(next.price);
  if (typeof next.stock === "string") next.stock = Number(next.stock);
  if (typeof next.splitValue === "string") next.splitValue = Number(next.splitValue);
  if (typeof next.netWeightGrams === "string") next.netWeightGrams = Number(next.netWeightGrams);
  if (typeof next.makingCharge === "string") next.makingCharge = Number(next.makingCharge);
  if (typeof next.stoneCharge === "string") next.stoneCharge = Number(next.stoneCharge);
  if (typeof next.wastagePercent === "string") next.wastagePercent = Number(next.wastagePercent);
  ["isPolki", "isDiamond", "isBridal", "allowSplit", "manageStock", "hasVariants"].forEach(
    (k) => {
      if (next[k] !== undefined) next[k] = coerceBool(next[k]);
    }
  );

  if (typeof next.attributes === "string") {
    try {
      next.attributes = JSON.parse(next.attributes);
    } catch {
      next.attributes = {};
    }
  }
  if (next.attributes && typeof next.attributes === "object") {
    const clean = {};
    Object.entries(next.attributes).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v).trim() !== "") clean[k] = String(v);
    });
    next.attributes = clean;
    // Mirror into specifications for PDP display
    next.specifications = { ...clean };
  }

  if (typeof next.variants === "string") {
    try {
      next.variants = JSON.parse(next.variants);
    } catch {
      next.variants = [];
    }
  }
  if (Array.isArray(next.variants)) {
    next.variants = next.variants
      .map((v) => ({
        sku: v.sku,
        label: v.label || "",
        options: v.options || {},
        price: v.price === "" || v.price == null ? null : Number(v.price),
        stock: Number(v.stock) || 0,
        status: v.status || (Number(v.stock) > 0 ? "Active" : "Out of Stock"),
      }))
      .filter((v) => v.sku);
    if (next.variants.length) {
      next.hasVariants = true;
      next.stock = next.variants.reduce((s, v) => s + (Number(v.stock) || 0), 0);
    }
  }

  if (next.categoryId === "") next.categoryId = null;
  if (Array.isArray(next.categoryIds)) {
    next.categoryIds = next.categoryIds.map(toObjectId).filter(Boolean);
    next.categoryId = next.categoryIds[0] || null;
  } else if (Array.isArray(next.categoryId)) {
    next.categoryIds = next.categoryId.map(toObjectId).filter(Boolean);
    next.categoryId = next.categoryIds[0] || null;
  } else if (next.categoryId && !Array.isArray(next.categoryId)) {
    next.categoryIds = [next.categoryId];
  }
  if (Array.isArray(next.category)) {
    next.categories = next.category.map((c) => String(c).trim()).filter(Boolean);
    next.category = next.categories[0] || "";
  } else if (typeof next.category === "string") {
    next.categories = [next.category].filter(Boolean);
  }
  if (Array.isArray(next.categories) && !next.category) {
    next.category = next.categories[0] || "";
  }

  normalizeImages(next, req);
  normalizeVideos(next);
  return next;
}

function stripOrigin(url) {
  if (!url) return url;
  // Convert absolute http(s)://host/uploads/... → /uploads/... for portable storage
  try {
    const u = new URL(url);
    return u.pathname; // e.g. /uploads/1234-img.jpg
  } catch {
    return url; // already relative or data: URI
  }
}

function normalizeVideos(body) {
  if (body.videos == null) return;
  body.videos = coerceUrlList(body.videos);
}

function coerceUrlList(value) {
  if (Array.isArray(value)) {
    return value.map(String).filter(Boolean).map(stripOrigin);
  }
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return parsed.map(String).filter(Boolean).map(stripOrigin);
    }
  } catch {
    // newline-separated URLs
  }
  return String(value)
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
    .map(stripOrigin);
}

function normalizeImages(body, req) {
  if (req?.files?.length) {
    body.images = req.files.map((f) => fileUrl(f.filename));
    return;
  }
  if (req?.file) {
    body.images = [fileUrl(req.file.filename)];
    return;
  }
  if (body.images == null) return;
  if (typeof body.images === "string") {
    try {
      const parsed = JSON.parse(body.images);
      body.images = Array.isArray(parsed)
        ? parsed.map(String).filter(Boolean).map(stripOrigin)
        : String(body.images)
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean)
            .map(stripOrigin);
    } catch {
      body.images = String(body.images)
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean)
        .map(stripOrigin);
    }
  } else if (Array.isArray(body.images)) {
    body.images = body.images.map(String).filter(Boolean).map(stripOrigin);
  }
}

async function attachCategoryMeta(body) {
  if (!body.categoryIds?.length && !body.categoryId && !body.category) return body;
  const ids = Array.isArray(body.categoryIds)
    ? body.categoryIds
    : body.categoryId
      ? [body.categoryId]
      : [];
  const cats = await Category.find({ _id: { $in: ids } }).catch(() => []);
  const names = cats.map((c) => c.name).filter(Boolean);
  if (names.length) {
    body.categories = names;
    body.category = names[0];
  }
  if (cats.length) {
    body.categoryIds = cats.map((c) => c._id);
    const primary = cats[0];
    body.jewelryType = primary.jewelryType || body.jewelryType || "";
    if (!body.variantAttribute && primary.variantAttribute) {
      body.variantAttribute = primary.variantAttribute;
    }
  }
  return body;
}

export async function getProducts(req, res, next) {
  try {
    const q = String(req.query.q || "").trim();
    const filter = q
      ? {
          $or: [
            { name: new RegExp(q, "i") },
            { sku: new RegExp(q, "i") },
            { slug: new RegExp(q, "i") },
            { category: new RegExp(q, "i") },
            { jewelryType: new RegExp(q, "i") },
            { celeb: new RegExp(q, "i") },
            { tag: new RegExp(q, "i") },
            { description: new RegExp(q, "i") },
          ],
        }
      : {};
    if (req.query.category) {
      const catQ = String(req.query.category).trim();
      const parent =
        (await Category.findOne({ name: new RegExp(`^${escapeRe(catQ)}$`, "i") })) ||
        (await Category.findOne({ slug: catQ.toLowerCase().replace(/\s+/g, "-") }));
      if (parent && !parent.parent) {
        const kids = await Category.find({ parent: parent._id });
        const names = [parent.name, ...kids.map((k) => k.name)];
        filter.category = { $in: names };
      } else {
        filter.category = new RegExp(`^${escapeRe(catQ)}$`, "i");
      }
    }
    if (req.query.jewelryType) filter.jewelryType = req.query.jewelryType;
    if (req.query.isPolki === "1" || req.query.isPolki === "true") filter.isPolki = true;
    if (req.query.isDiamond === "1" || req.query.isDiamond === "true") filter.isDiamond = true;
    if (req.query.isBridal === "1" || req.query.isBridal === "true") filter.isBridal = true;
    if (req.query.minPrice) filter.price = { ...(filter.price || {}), $gte: Number(req.query.minPrice) };
    if (req.query.maxPrice) filter.price = { ...(filter.price || {}), $lte: Number(req.query.maxPrice) };

    // Storefront: hide drafts unless an authenticated admin asks for all
    const wantAll = isStaffRequest(req) && (req.query.all === "1" || req.query.admin === "1");
    if (!wantAll) {
      filter.status = { $in: ["Active", "Out of Stock"] };
    } else if (req.query.status && req.query.status !== "All") {
      filter.status = req.query.status;
    }

    const rates = await loadMetalRates();
    const products = await Product.find(filter).sort({ createdAt: -1 });
    res.json(products.map((p) => mapProduct(req, p, rates)));
  } catch (err) {
    next(err);
  }
}

export async function getProduct(req, res, next) {
  try {
    let product =
      (await Product.findOne({ sku: req.params.id })) ||
      (await Product.findOne({ slug: req.params.id })) ||
      (await Product.findById(req.params.id).catch(() => null));
    if (!product) return res.status(404).json({ message: "Product not found" });
    if (product.status === "Draft" && !isStaffRequest(req)) {
      return res.status(404).json({ message: "Product not found" });
    }
    const rates = await loadMetalRates();
    res.json(mapProduct(req, product, rates));
  } catch (err) {
    next(err);
  }
}

async function applyMarketPriceOnSave(body) {
  if (String(body.pricingMode) === "fixed") return body;
  body.pricingMode = "market";
  const rates = await loadMetalRates();
  const computed = computeMarketPrice(body, rates);
  if (computed.ok) body.price = computed.price;
  return body;
}

export async function createProduct(req, res, next) {
  try {
    let body = normalizeProductBody({ ...req.body }, req);
    body = await attachCategoryMeta(body);
    body = await applyMarketPriceOnSave(body);
    const product = await Product.create(body);
    if (product.manageStock !== false) {
      await syncProductInventory(product);
    }
    if (product.categoryIds?.length) {
      for (const cid of product.categoryIds) {
        await Category.findByIdAndUpdate(cid, { $inc: { productCount: 1 } }).catch(() => {});
      }
    }
    const rates = await loadMetalRates();
    res.status(201).json(mapProduct(req, product, rates));
  } catch (err) {
    next(err);
  }
}

export async function updateProduct(req, res, next) {
  try {
    let body = normalizeProductBody({ ...req.body }, req);
    body = await attachCategoryMeta(body);
    body = await applyMarketPriceOnSave(body);
    let product =
      (await Product.findOneAndUpdate({ sku: req.params.id }, body, {
        new: true,
        runValidators: true,
      })) ||
      (await Product.findByIdAndUpdate(req.params.id, body, {
        new: true,
        runValidators: true,
      }).catch(() => null));
    if (!product) return res.status(404).json({ message: "Product not found" });
    if (product.manageStock !== false) {
      await syncProductInventory(product);
    }
    const rates = await loadMetalRates();
    res.json(mapProduct(req, product, rates));
  } catch (err) {
    next(err);
  }
}

export async function deleteProduct(req, res, next) {
  try {
    let product =
      (await Product.findOneAndDelete({ sku: req.params.id })) ||
      (await Product.findByIdAndDelete(req.params.id).catch(() => null));
    if (!product) return res.status(404).json({ message: "Product not found" });
    const ids = Array.isArray(product.categoryIds) ? product.categoryIds : product.categoryId ? [product.categoryId] : [];
    for (const cid of ids) {
      await Category.findByIdAndUpdate(cid, { $inc: { productCount: -1 } }).catch(() => {});
    }
    res.json({ message: "Product deleted" });
  } catch (err) {
    next(err);
  }
}
