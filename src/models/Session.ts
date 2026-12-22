import mongoose from "mongoose";

const sessionSchema = new mongoose.Schema(
  {
    participant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Participant",
      required: true,
    },

    tokenHash: {
      type: String,
      required: true,
      select: false,
    },

    csrfTokenHash: {
      type: String,
      select: false,
    },

    lastActivityAt: {
      type: Date,
      required: true,
    },

    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: "sessions",
  }
);

sessionSchema.index({ tokenHash: 1 }, { unique: true });
sessionSchema.index({ participant: 1 });
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = mongoose.model("Session", sessionSchema);
