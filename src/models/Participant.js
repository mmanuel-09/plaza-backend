import mongoose from "mongoose";

const participantSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 50,
    },

    username: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minlength: 3,
      maxlength: 24,
      match: /^[a-z0-9._-]+$/,
    },

    credentialHash: {
      type: String,
      required: true,
      select: false,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: "participants",
  }
);

participantSchema.index({ username: 1 }, { unique: true });
participantSchema.index({ credentialHash: 1 }, { unique: true });

export const Participant = mongoose.model(
  "Participant",
  participantSchema
);
