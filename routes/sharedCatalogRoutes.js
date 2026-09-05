import { Router } from "express";
import {
  listSharedCatalogs,
  getSharedCatalog,
  createSharedCatalog,
  updateSharedCatalog,
  regeneratePasscode,
  revokeSharedCatalog,
  deleteSharedCatalog,
  getPublicMeta,
  unlockSharedCatalog,
  getUnlockedCatalog,
} from "../controllers/sharedCatalogController.js";
import { protect, adminOnly } from "../middleware/auth.js";

const router = Router();

router.get("/view/:token", getPublicMeta);
router.post("/view/:token/unlock", unlockSharedCatalog);
router.get("/view/:token/products", getUnlockedCatalog);

router.get("/", protect, adminOnly, listSharedCatalogs);
router.post("/", protect, adminOnly, createSharedCatalog);
router.get("/:id", protect, adminOnly, getSharedCatalog);
router.put("/:id", protect, adminOnly, updateSharedCatalog);
router.post("/:id/passcode", protect, adminOnly, regeneratePasscode);
router.post("/:id/revoke", protect, adminOnly, revokeSharedCatalog);
router.delete("/:id", protect, adminOnly, deleteSharedCatalog);

export default router;
