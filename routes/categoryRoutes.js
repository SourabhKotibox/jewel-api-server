import { Router } from "express";
import { protect, adminOnly, staffWrite, optionalProtect } from "../middleware/auth.js";
import { upload } from "../middleware/upload.js";
import {
  getCategories,
  getCategory,
  createCategory,
  updateCategory,
  deleteCategory,
  toggleHidden,
} from "../controllers/categoryController.js";

const router = Router();

router.get("/", optionalProtect, getCategories);
router.get("/:id", optionalProtect, getCategory);
router.post("/", protect, adminOnly, staffWrite, upload.single("img"), createCategory);
router.put("/:id", protect, adminOnly, staffWrite, upload.single("img"), updateCategory);
router.delete("/:id", protect, adminOnly, staffWrite, deleteCategory);
router.patch("/:id/hidden", protect, adminOnly, staffWrite, toggleHidden);

export default router;
