// ╔══════════════════════════════════════════════════════════════╗
// ║              AetherBots — api/index.js                       ║
// ║   Vercel Serverless Entry Point (Express exported, no listen) ║
// ╚══════════════════════════════════════════════════════════════╝

const express = require("express");
const mongoose = require("mongoose");
const crypto = require("crypto");
const path = require("path");
const { Bot, Stats } = require("../models");

const app = express();

// ─── Admin IDs (Hardcoded) ────────────────────────────────────────────────────
const ADMIN_IDS = ["1474626776994025483", "951918035311132713"];

// ─── Environment Variables ────────────────────────────────────────────────────
const MONGODB_URI = process.env.MONGODB_URI;
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;
const SESSION_SECRET = process.env.SESSION_SECRET || "aetherbots-secret-key";

// ─── MongoDB Connection (Serverless-safe persistent caching) ──────────────────
let cachedConnection = null;

async function connectDB() {
  if (cachedConnection && mongoose.connection.readyState === 1) {
    return cachedConnection;
  }
  try {
    cachedConnection = await mongoose.connect(MONGODB_URI, {
      serverSelectionTimeoutMS: 5000,
      maxPoolSize: 10,
    });
    console.log("[AetherBots] MongoDB connected.");
    return cachedConnection;
  } catch (err) {
    console.error("[AetherBots] MongoDB connection error:", err);
    throw err;
  }
}

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "../views"));

// DB middleware — runs before every request on serverless cold start
app.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch {
    res.status(503).json({ error: "Database unavailable" });
  }
});

// ─── Simple Session Middleware (cookie-based, no external package needed) ─────
const sessions = {}; // In-memory store (fine for serverless ephemeral state)

app.use((req, res, next) => {
  const cookieHeader = req.headers.cookie || "";
  const sid = cookieHeader
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith("sid="))
    ?.split("=")[1];

  req.session = sid && sessions[sid] ? sessions[sid] : {};
  req.sessionId = sid;

  res.setSession = (data) => {
    const newSid = crypto.randomBytes(16).toString("hex");
    sessions[newSid] = data;
    res.setHeader("Set-Cookie", `sid=${newSid}; HttpOnly; Path=/; SameSite=Lax`);
  };
  res.clearSession = () => {
    if (req.sessionId) delete sessions[req.sessionId];
    res.setHeader("Set-Cookie", `sid=; HttpOnly; Path=/; Max-Age=0`);
  };
  next();
});

// ─── Auth Helper ──────────────────────────────────────────────────────────────
function requireAdmin(req, res, next) {
  if (!req.session.userId || !ADMIN_IDS.includes(req.session.userId)) {
    return res.redirect("/login?error=unauthorized");
  }
  next();
}

// ─── Discord Webhook Helper ───────────────────────────────────────────────────
async function sendWebhook(bot) {
  if (!DISCORD_WEBHOOK_URL) return;
  const payload = {
    username: "AetherBots Logs",
    avatar_url: "https://i.imgur.com/AfFp7pu.png",
    embeds: [
      {
        title: "✅ Bot Approved",
        color: 0x7c3aed,
        fields: [
          { name: "Bot ID", value: `\`${bot.botId}\``, inline: true },
          { name: "Prefix", value: `\`${bot.prefix}\``, inline: true },
          { name: "Owner ID", value: `\`${bot.ownerId}\``, inline: true },
          { name: "API Key Generated", value: "Yes — sent privately", inline: false },
          { name: "Description", value: bot.description.slice(0, 200), inline: false },
        ],
        footer: { text: "AetherBots • Mod Logs" },
        timestamp: new Date().toISOString(),
      },
    ],
  };

  try {
    await fetch(DISCORD_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error("[Webhook] Failed to send:", err.message);
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  ROUTES — PUBLIC
// ═══════════════════════════════════════════════════════════════════════════════

// GET / — Home: show approved bots
app.get("/", async (req, res) => {
  const bots = await Bot.find({ status: "approved" }).sort({ votes: -1 }).lean();
  res.render("index", {
    bots,
    user: req.session,
    isAdmin: ADMIN_IDS.includes(req.session.userId),
  });
});

// GET /submit — Bot submission form
app.get("/submit", (req, res) => {
  res.render("submit", { user: req.session, error: null, success: null });
});

// POST /submit — Handle bot submission
app.post("/submit", async (req, res) => {
  const { botId, prefix, description, ownerId, ownerTag } = req.body;
  const renderErr = (msg) =>
    res.render("submit", { user: req.session, error: msg, success: null });

  if (!botId || !prefix || !description || !ownerId)
    return renderErr("All fields are required.");
  if (!/^\d{17,20}$/.test(botId)) return renderErr("Invalid Bot ID format.");
  if (!/^\d{17,20}$/.test(ownerId)) return renderErr("Invalid Owner ID format.");

  try {
    const exists = await Bot.findOne({ botId });
    if (exists) return renderErr("This bot has already been submitted.");

    await Bot.create({ botId, prefix, description, ownerId, ownerTag: ownerTag || "Unknown" });
    res.render("submit", {
      user: req.session,
      error: null,
      success: "Your bot has been submitted and is pending review!",
    });
  } catch (err) {
    renderErr("Submission failed. Please try again.");
  }
});

// GET /bot/:id — Bot detail page
app.get("/bot/:id", async (req, res) => {
  const bot = await Bot.findOne({ botId: req.params.id, status: "approved" }).lean();
  if (!bot) return res.status(404).render("404", { user: req.session });
  res.render("bot", { bot, user: req.session, isAdmin: ADMIN_IDS.includes(req.session.userId) });
});

// ─── Login (Simple Discord ID login for demo — replace with OAuth in prod) ────
app.get("/login", (req, res) => {
  res.render("login", { error: req.query.error || null });
});

app.post("/login", (req, res) => {
  const { userId, tag } = req.body;
  if (!userId || !/^\d{17,20}$/.test(userId))
    return res.render("login", { error: "Invalid Discord User ID." });

  res.setSession({ userId, tag: tag || "User" });
  res.redirect("/");
});

app.get("/logout", (req, res) => {
  res.clearSession();
  res.redirect("/");
});

// ═══════════════════════════════════════════════════════════════════════════════
//  ROUTES — ADMIN
// ═══════════════════════════════════════════════════════════════════════════════

// GET /admin — Dashboard
app.get("/admin", requireAdmin, async (req, res) => {
  const pending = await Bot.find({ status: "pending" }).lean();
  const approved = await Bot.find({ status: "approved" }).lean();
  const rejected = await Bot.find({ status: "rejected" }).lean();
  res.render("admin", {
    pending,
    approved,
    rejected,
    user: req.session,
    message: req.query.message || null,
  });
});

// POST /admin/approve/:botId — Approve a bot
app.post("/admin/approve/:botId", requireAdmin, async (req, res) => {
  const bot = await Bot.findOne({ botId: req.params.botId });
  if (!bot) return res.redirect("/admin?message=Bot+not+found");

  const apiKey = `aether_${crypto.randomBytes(24).toString("hex")}`;
  bot.status = "approved";
  bot.apiKey = apiKey;
  await bot.save();

  await sendWebhook(bot);

  res.redirect(`/admin?message=Bot+${bot.botId}+approved.+API+Key:+${apiKey}`);
});

// POST /admin/reject/:botId — Reject a bot
app.post("/admin/reject/:botId", requireAdmin, async (req, res) => {
  await Bot.findOneAndUpdate({ botId: req.params.botId }, { status: "rejected" });
  res.redirect("/admin?message=Bot+rejected.");
});

// POST /admin/delete/:botId — Delete a bot
app.post("/admin/delete/:botId", requireAdmin, async (req, res) => {
  await Bot.findOneAndDelete({ botId: req.params.botId });
  res.redirect("/admin?message=Bot+deleted.");
});

// ═══════════════════════════════════════════════════════════════════════════════
//  ROUTES — STATS API
// ═══════════════════════════════════════════════════════════════════════════════

// POST /api/stats — Bot posts its stats with apiKey auth
app.post("/api/stats", async (req, res) => {
  const authHeader = req.headers["authorization"] || "";
  const apiKey = authHeader.replace("Bearer ", "").trim();
  const { guildCount, userCount, shardCount } = req.body;

  if (!apiKey) return res.status(401).json({ error: "Missing API key." });

  const bot = await Bot.findOne({ apiKey, status: "approved" });
  if (!bot) return res.status(403).json({ error: "Invalid API key." });

  // Update stats on Bot document
  bot.guildCount = guildCount || bot.guildCount;
  bot.userCount = userCount || bot.userCount;
  bot.shardCount = shardCount || bot.shardCount;
  await bot.save();

  // Upsert Stats document
  await Stats.findOneAndUpdate(
    { botId: bot.botId },
    { guildCount: bot.guildCount, userCount: bot.userCount, shardCount: bot.shardCount, lastPosted: new Date() },
    { upsert: true, new: true }
  );

  res.json({ success: true, botId: bot.botId, message: "Stats updated." });
});

// GET /api/bots — Public list of approved bots (JSON)
app.get("/api/bots", async (req, res) => {
  const bots = await Bot.find({ status: "approved" }, "-apiKey").lean();
  res.json({ bots });
});

// GET /api/bot/:id — Single bot info
app.get("/api/bot/:id", async (req, res) => {
  const bot = await Bot.findOne({ botId: req.params.id, status: "approved" }, "-apiKey").lean();
  if (!bot) return res.status(404).json({ error: "Bot not found." });
  res.json({ bot });
});

// ─── 404 fallback ─────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).render("404", { user: req.session || {} });
});

// ─── Export for Vercel (no app.listen!) ───────────────────────────────────────
module.exports = app;
