const express = require("express");
const { nanoid } = require("nanoid");
const redis = require("../redis");
const { nowMs } = require("../utils/time");

const router = express.Router();

/**
 * POST /api/pastes
 * Create a paste
 */
router.post("/pastes", async (req, res) => {
  const { content, ttl_seconds, max_views } = req.body;

  // validation
  if (typeof content !== "string" || content.trim().length === 0) {
    return res.status(400).json({ error: "content is required" });
  }
  if (ttl_seconds !== undefined && (!Number.isInteger(ttl_seconds) || ttl_seconds < 1)) {
    return res.status(400).json({ error: "ttl_seconds must be >= 1" });
  }
  if (max_views !== undefined && (!Number.isInteger(max_views) || max_views < 1)) {
    return res.status(400).json({ error: "max_views must be >= 1" });
  }

  const id = nanoid(8);
  const createdAt = nowMs(req);
  const expiresAt = ttl_seconds ? createdAt + ttl_seconds * 1000 : "";

  const key = `paste:${id}`;

await redis.hSet(key, "content", content);
await redis.hSet(key, "created_at", createdAt.toString());
await redis.hSet(key, "expires_at", expiresAt ? expiresAt.toString() : "");
await redis.hSet(key, "max_views", max_views !== undefined ? max_views.toString() : "");
await redis.hSet(key, "views", "0");


  res.status(201).json({
    id,
    url: `${req.protocol}://${req.get("host")}/p/${id}`
  });
});

/**
 * Atomic fetch + optional view increment (Lua)
 */
async function fetchPaste(req, id, countView = true) {
  const key = `paste:${id}`;
  const now = nowMs(req);

  const lua = `
    local content = redis.call("HGET", KEYS[1], "content")
    if not content then return nil end

    local views = tonumber(redis.call("HGET", KEYS[1], "views") or "0")
    local max_views = redis.call("HGET", KEYS[1], "max_views")
    local expires_at = redis.call("HGET", KEYS[1], "expires_at")

    if expires_at ~= "" and expires_at ~= false then
      if tonumber(ARGV[1]) >= tonumber(expires_at) then
        return nil
      end
    end

    if max_views ~= "" and max_views ~= false then
      if views >= tonumber(max_views) then
        return nil
      end
    end

    if ARGV[2] == "1" then
      redis.call("HINCRBY", KEYS[1], "views", 1)
      views = views + 1
    end

    return {content, views, max_views, expires_at}
  `;

  const result = await redis.eval(lua, {
    keys: [key],
    arguments: [now.toString(), countView ? "1" : "0"]
  });

  if (!result) return null;

  const [content, views, maxViews, expiresAt] = result;

  return {
    content,
    views: Number(views),
    maxViews: maxViews ? Number(maxViews) : null,
    expiresAt: expiresAt ? Number(expiresAt) : null
  };
}

/**
 * GET /api/pastes/:id
 */
router.get("/pastes/:id", async (req, res) => {
  const paste = await fetchPaste(req, req.params.id, true);
  if (!paste) {
    return res.status(404).json({ error: "not found" });
  }

  res.json({
    content: paste.content,
    remaining_views:
      paste.maxViews === null ? null : Math.max(0, paste.maxViews - paste.views),
    expires_at: paste.expiresAt ? new Date(paste.expiresAt).toISOString() : null
  });
});

/**
 * GET /p/:id (HTML)
 */
router.get("/p/:id", async (req, res) => {
  const paste = await fetchPaste(req, req.params.id, true);
  if (!paste) {
    return res.status(404).send("Not Found");
  }

  const escaped = paste.content
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  res.setHeader("Content-Type", "text/html");
  res.send(`
    <html>
      <body>
        <pre>${escaped}</pre>
      </body>
    </html>
  `);
});

module.exports = router;
