import mongoose, { type InferSchemaType, type Types } from "mongoose";

const conversationSchema = new mongoose.Schema(
  {
    participants: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Participant",
          required: true,
        },
      ],
      required: true,
      validate: {
        validator(participants: Types.ObjectId[]): boolean {
          return (
            participants.length === 2 &&
            participants[0].toString() !== participants[1].toString()
          );
        },
        message:
          "Una conversación debe tener exactamente dos participantes diferentes.",
      },
    },

    participantKey: {
      type: String,
      required: true,
      unique: true,
      immutable: true,
      trim: true,
    },

    lastMessageAt: {
      type: Date,
      default: null,
    },

    lastReadAt: {
      type: Map,
      of: Date,
      default: () => new Map<string, Date>(),
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: "conversations",
  }
);

conversationSchema.index({
  participants: 1,
  lastMessageAt: -1,
  _id: -1,
});

export type ConversationSchemaType = InferSchemaType<
  typeof conversationSchema
>;

export const Conversation = mongoose.model(
  "Conversation",
  conversationSchema
);