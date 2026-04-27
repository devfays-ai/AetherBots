const mongoose = require("mongoose");

// ─── Bot Schema ───────────────────────────────────────────────────────────────
const botSchema = new mongoose.Schema(
  {
    botId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    prefix: {
      type: String,
      required: true,
      trim: true,
      maxlength: 10,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    apiKey: {
      type: String,
      default: null,
    },
    ownerId: {
      type: String,
      required: true,
      trim: true,
    },
    ownerTag: {
      type: String,
      default: "Unknown#0000",
    },
    // Stats fields
    guildCount: { type: Number, default: 0 },
    userCount: { type: Number, default: 0 },
    shardCount: { type: Number, default: 1 },
    votes: { type: Number, default: 0 },
  },
  {
    timestamps: true, // createdAt & updatedAt auto-managed
  }
);

// ─── Stats Schema ─────────────────────────────────────────────────────────────
const statsSchema = new mongoose.Schema(
  {
    botId: {
      type: String,
      required: true,
      unique: true,
    },
    guildCount: { type: Number, default: 0 },
    userCount: { type: Number, default: 0 },
    shardCount: { type: Number, default: 1 },
    lastPosted: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

// Prevent model re-compilation in Serverless hot-reload environments
const Bot = mongoose.models.Bot || mongoose.model("Bot", botSchema);
const Stats = mongoose.models.Stats || mongoose.model("Stats", statsSchema);

module.exports = { Bot, Stats };
