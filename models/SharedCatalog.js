import mongoose from "mongoose";

const sharedCatalogSchema = new mongoose.Schema(
  {
    token: { type: String, required: true, unique: true, index: true },
    title: { type: String, required: true, trim: true },
    clientName: { type: String, default: "", trim: true },
    note: { type: String, default: "", trim: true },
    productIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],
    passcodeHash: { type: String, required: true },
    passcodeExpiresAt: { type: Date, required: true },
    isActive: { type: Boolean, default: true },
    accessNonce: { type: String, default: "" },
    failedAttempts: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    lastAccessedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.model("SharedCatalog", sharedCatalogSchema);
