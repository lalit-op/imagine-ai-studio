const enc = new TextEncoder();
const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, "0")).join("");
const hash = async s => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const equal = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};
const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const cookieValue = (request, name) => {
  const all = request.headers.get("Cookie") || "";
  for (const part of all.split(";")) {
    const i = part.indexOf("=");
    if (i > -1 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
};
const slugCookie = async name => "category_" + (await hash(name)).slice(0, 20);
const categoryName = value => typeof value === "string" && value.trim().length > 0 && value.trim().length <= 32 && /^[A-Za-z0-9 _-]+$/.test(value.trim()) && value.trim().toLowerCase() !== "embedded";
async function passwordDigest(password, salt) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: enc.encode(salt), iterations: 100000, hash: "SHA-256" }, key, 256);
  return hex(bits);
}
async function ensureSchema(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS hr_links(id TEXT PRIMARY KEY, category TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL, desc TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1)"),
    db.prepare("CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS login_limit(id INTEGER PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS link_categories(name TEXT PRIMARY KEY, password_salt TEXT, password_hash TEXT, position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"),
    db.prepare("CREATE TABLE IF NOT EXISTS category_sessions(token_hash TEXT PRIMARY KEY, category TEXT NOT NULL, expires INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS category_login_limit(category TEXT NOT NULL, client TEXT NOT NULL, attempts INTEGER NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(category, client))"),
    db.prepare("CREATE TABLE IF NOT EXISTS apks(id TEXT PRIMARY KEY, name TEXT NOT NULL, version TEXT NOT NULL, filename TEXT NOT NULL, object_key TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, release_id TEXT, asset_id INTEGER, download_url TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"),
    db.prepare("INSERT OR IGNORE INTO link_categories(name, position) VALUES('Home',0), ('Music',1), ('Shop',2), ('Stocks',3), ('Useful',4), ('Social',5), ('Links',6)"),
    db.prepare("INSERT OR IGNORE INTO link_categories(name, position) SELECT DISTINCT category, 100 FROM hr_links WHERE trim(category) <> ''")
  ]);
  for (const sql of ["ALTER TABLE apks ADD COLUMN release_id TEXT", "ALTER TABLE apks ADD COLUMN asset_id INTEGER", "ALTER TABLE apks ADD COLUMN download_url TEXT"]) { try { await db.prepare(sql).run(); } catch (error) { if (!String(error).toLowerCase().includes("duplicate column")) throw error; } }
}
async function validLink(db, b) {
  try {
    if (!b || typeof b.title !== "string" || !b.title.trim() || b.title.length > 200 ||
        typeof b.desc !== "string" || b.desc.length > 500 ||
        typeof b.url !== "string" || b.url.length > 4000 ||
        !["https:", "http:"].includes(new URL(b.url).protocol) ||
        !Number.isSafeInteger(b.position) || typeof b.enabled !== "boolean" ||
        typeof b.category !== "string") return false;
    return !!await db.prepare("SELECT 1 FROM link_categories WHERE name = ?").bind(b.category).first();
  } catch { return false; }
}
async function requireCategoryAccess(request, db, category, now) {
  const setting = await db.prepare("SELECT password_salt, password_hash FROM link_categories WHERE name = ?").bind(category).first();
  if (!setting) return false;
  if (!setting.password_hash) return true;
  const name = await slugCookie(category);
  const token = cookieValue(request, name);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return false;
  return !!await db.prepare("SELECT 1 FROM category_sessions WHERE token_hash = ? AND category = ? AND expires > ?")
    .bind(await hash(token), category, now).first();
}
export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url), path = url.pathname, method = request.method, db = env.DB, now = Date.now();
      await ensureSchema(db);

      // Serve the public Harsh.it page on its clean extensionless URL.
      if (path === "/harsh-it" || path === "/harsh-it/") {
        return env.ASSETS.fetch(new Request(new URL("/harsh-it.html", url), request));
      }

      // Public APK catalog and redirects to GitHub Release assets.
      if (path === "/api/public-apks" && method === "GET") {
        const rows = await db.prepare("SELECT id, name, version, filename, size, download_url, created_at FROM apks ORDER BY created_at DESC").all();
        return json(rows.results);
      }
      const apkDownloadId = path.startsWith("/apk/") ? path.slice(5) : "";
      if (/^[a-f0-9-]{36}$/.test(apkDownloadId) && method === "GET") {
        const row = await db.prepare("SELECT download_url FROM apks WHERE id = ?").bind(apkDownloadId).first();
        if (!row || !row.download_url) return json({ detail: "APK not found" }, 404);
        return Response.redirect(row.download_url, 302);
      }

      if (path === "/api/public-categories" && method === "GET") {
        const rows = await db.prepare("SELECT name, CASE WHEN password_hash IS NULL THEN 0 ELSE 1 END AS locked, position FROM link_categories ORDER BY position, name").all();
        return json(rows.results.map(x => ({ name: x.name, locked: !!x.locked, position: x.position })));
      }

      if (path === "/api/category-access" && method === "POST") {
        const body = await request.json().catch(() => ({}));
        const name = typeof body.category === "string" ? body.category : "";
        const row = await db.prepare("SELECT password_salt, password_hash FROM link_categories WHERE name = ?").bind(name).first();
        if (!row) return json({ detail: "Category not found" }, 404);
        if (!row.password_hash) return json({ ok: true });
        const client = (request.headers.get("CF-Connecting-IP") || "unknown").slice(0, 80);
        const limit = await db.prepare("INSERT INTO category_login_limit(category, client, attempts, expires) VALUES(?,?,1,?) ON CONFLICT(category,client) DO UPDATE SET attempts = CASE WHEN expires < ? THEN 1 ELSE attempts + 1 END, expires = CASE WHEN expires < ? THEN excluded.expires ELSE expires END RETURNING attempts")
          .bind(name, client, now + 600000, now, now).first();
        if (limit.attempts > 8) return json({ detail: "Too many attempts. Try again in 10 minutes." }, 429);
        if (typeof body.password !== "string" || !equal(await passwordDigest(body.password, row.password_salt), row.password_hash))
          return json({ detail: "Incorrect category password" }, 401);
        const token = randomToken(), cookieName = await slugCookie(name);
        await db.batch([
          db.prepare("DELETE FROM category_sessions WHERE expires < ?").bind(now),
          db.prepare("INSERT INTO category_sessions(token_hash, category, expires) VALUES(?,?,?)").bind(await hash(token), name, now + 28800000),
          db.prepare("DELETE FROM category_login_limit WHERE category = ? AND client = ?").bind(name, client)
        ]);
        return json({ ok: true }, 200, { "Set-Cookie": cookieName + "=" + token + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800" });
      }

      if (path === "/api/public-links" && method === "GET") {
        const category = url.searchParams.get("category");
        if (!category) return json({ detail: "Choose a category" }, 400);
        if (!await requireCategoryAccess(request, db, category, now)) return json({ detail: "Category password required" }, 401);
        const rows = await db.prepare("SELECT category, title, url, desc FROM hr_links WHERE enabled = 1 AND category = ? ORDER BY position, id").bind(category).all();
        return json(rows.results);
      }

      if (path === "/hr-links-import.json") return json({ detail: "Not found" }, 404);
      if (!path.startsWith("/api/")) return env.ASSETS.fetch(request);
      const origin = request.headers.get("Origin");
      if (method !== "GET" && origin && origin !== url.origin) return json({ detail: "Invalid origin" }, 403);

      if (path === "/api/login" && method === "POST") {
        const limit = await db.prepare("INSERT INTO login_limit VALUES(1,1,?) ON CONFLICT(id) DO UPDATE SET attempts = CASE WHEN expires < ? THEN 1 ELSE attempts + 1 END, expires = CASE WHEN expires < ? THEN excluded.expires ELSE expires END RETURNING attempts")
          .bind(now + 600000, now, now).first();
        if (limit.attempts > 10) return json({ detail: "Too many attempts. Try again later." }, 429);
        const body = await request.json().catch(() => ({}));
        if (typeof env.ADMIN_PASSWORD !== "string" || env.ADMIN_PASSWORD.length < 16 ||
            typeof body.password !== "string" || !equal(await hash(body.password), await hash(env.ADMIN_PASSWORD)))
          return json({ detail: "Invalid login details" }, 401);
        const token = randomToken();
        await db.batch([
          db.prepare("DELETE FROM sessions WHERE expires < ?").bind(now),
          db.prepare("INSERT INTO sessions(token_hash, expires) VALUES(?,?)").bind(await hash(token), now + 86400000),
          db.prepare("DELETE FROM login_limit")
        ]);
        return json({ ok: true }, 200, { "Set-Cookie": "studio_session=" + token + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=86400" });
      }

      const adminToken = cookieValue(request, "studio_session");
      const authenticated = !!adminToken && /^[a-f0-9]{64}$/.test(adminToken) &&
        !!await db.prepare("SELECT 1 FROM sessions WHERE token_hash = ? AND expires > ?").bind(await hash(adminToken), now).first();
      if (!authenticated) return json({ detail: "Sign in required" }, 401);

      if (path === "/api/logout" && method === "POST") {
        await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hash(adminToken)).run();
        return json({ ok: true }, 200, { "Set-Cookie": "studio_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0" });
      }

      if (path === "/api/apks" && method === "GET") {
        const rows = await db.prepare("SELECT id, name, version, filename, size, download_url, created_at FROM apks ORDER BY created_at DESC").all();
        return json(rows.results);
      }
      if (path === "/api/apks" && method === "POST") {
        if (typeof env.GITHUB_TOKEN !== "string" || !env.GITHUB_TOKEN) return json({ detail: "GitHub storage is not configured. Add the GITHUB_TOKEN Worker secret first." }, 503);
        const name = (request.headers.get("X-APK-Name") || "").trim().slice(0, 100);
        const version = (request.headers.get("X-APK-Version") || "").trim().slice(0, 40);
        let filename = "application.apk";
        try { filename = decodeURIComponent(request.headers.get("X-APK-Filename") || filename); } catch {}
        filename = filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
        const apkBytes = await request.arrayBuffer();
        const size = apkBytes.byteLength;
        if (!name || !version || !filename.toLowerCase().endsWith(".apk")) return json({ detail: "Enter an app name, version and valid .apk file." }, 400);
        if (!size || size > 100 * 1024 * 1024) return json({ detail: "APK must be larger than 0 bytes and no more than 100 MB." }, 413);
        const apiHeaders = { "Authorization": "Bearer " + env.GITHUB_TOKEN, "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Imagine-AI-Studio-APK-Uploader" };
        const id = crypto.randomUUID(), tag = "apk-" + id;
        const releaseResponse = await fetch("https://api.github.com/repos/lalit-op/imagine-ai-studio/releases", {
          method: "POST", headers: { ...apiHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ tag_name: tag, name: name + " " + version, body: "APK published from Imagine AI Studio.", draft: false, prerelease: false })
        });
        const releaseText = await releaseResponse.text();
        let release = {};
        try { release = JSON.parse(releaseText); } catch {}
        if (!releaseResponse.ok || !release.upload_url || !release.id) {
          const githubMessage = typeof release.message === "string" ? release.message : releaseText.slice(0, 1000) || "GitHub returned an empty response";
          console.error("GitHub release creation failed:", releaseResponse.status, githubMessage, "rate-limit-remaining:", releaseResponse.headers.get("x-ratelimit-remaining"));
          return json({ detail: "GitHub release error (" + releaseResponse.status + "): " + githubMessage }, 502);
        }
        const uploadUrl = release.upload_url.replace(/\{.*$/, "") + "?name=" + encodeURIComponent(filename);
        const uploadResponse = await fetch(uploadUrl, {
          method: "POST", headers: { ...apiHeaders, "Content-Type": "application/vnd.android.package-archive" },
          body: apkBytes
        });
        const asset = await uploadResponse.json().catch(() => ({}));
        if (!uploadResponse.ok || !asset.id || !asset.browser_download_url) {
          console.error("GitHub APK asset upload failed:", uploadResponse.status, asset.message || "Missing asset fields");
          await fetch("https://api.github.com/repos/lalit-op/imagine-ai-studio/releases/" + release.id, { method: "DELETE", headers: apiHeaders }).catch(() => {});
          return json({ detail: asset.message || "GitHub could not upload the APK asset." }, 502);
        }
        const downloadUrl = asset.browser_download_url;
        try {
          await db.prepare("INSERT INTO apks(id,name,version,filename,object_key,size,release_id,asset_id,download_url) VALUES(?,?,?,?,?,?,?,?,?)")
            .bind(id, name, version, filename, "github-release:" + release.id, size, String(release.id), asset.id, downloadUrl).run();
        } catch (error) {
          await fetch("https://api.github.com/repos/lalit-op/imagine-ai-studio/releases/assets/" + asset.id, { method: "DELETE", headers: apiHeaders }).catch(() => {});
          await fetch("https://api.github.com/repos/lalit-op/imagine-ai-studio/releases/" + release.id, { method: "DELETE", headers: apiHeaders }).catch(() => {});
          throw error;
        }
        return json({ ok: true, id, download_url: downloadUrl });
      }
      const apkAdminId = path.startsWith("/api/apks/") ? path.slice(10) : "";
      if (/^[a-f0-9-]{36}$/.test(apkAdminId) && method === "DELETE") {
        if (typeof env.GITHUB_TOKEN !== "string" || !env.GITHUB_TOKEN) return json({ detail: "GitHub storage is not configured." }, 503);
        const row = await db.prepare("SELECT release_id, asset_id FROM apks WHERE id = ?").bind(apkAdminId).first();
        if (!row) return json({ detail: "APK not found" }, 404);
        const headers = { "Authorization": "Bearer " + env.GITHUB_TOKEN, "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Imagine-AI-Studio-APK-Uploader" };
        if (row.asset_id) {
          const removed = await fetch("https://api.github.com/repos/lalit-op/imagine-ai-studio/releases/assets/" + row.asset_id, { method: "DELETE", headers });
          if (!removed.ok && removed.status !== 404) return json({ detail: "GitHub could not delete the APK asset." }, 502);
        }
        if (row.release_id) await fetch("https://api.github.com/repos/lalit-op/imagine-ai-studio/releases/" + row.release_id, { method: "DELETE", headers });
        await db.prepare("DELETE FROM apks WHERE id = ?").bind(apkAdminId).run();
        return json({ ok: true });
      }

      if (path === "/api/categories" && method === "GET") {
        const rows = await db.prepare("SELECT name, CASE WHEN password_hash IS NULL THEN 0 ELSE 1 END AS has_password, position FROM link_categories ORDER BY position, name").all();
        return json(rows.results.map(x => ({ name: x.name, has_password: !!x.has_password, position: x.position })));
      }

      if (path === "/api/categories" && method === "POST") {
        const body = await request.json().catch(() => ({}));
        const name = typeof body.name === "string" ? body.name.trim() : "";
        if (!categoryName(name) || !Number.isSafeInteger(body.position ?? 0) || (body.password && (typeof body.password !== "string" || body.password.length < 4)))
          return json({ detail: "Use a category name of 1–32 letters/numbers and an optional password of at least 4 characters." }, 400);
        const duplicate = await db.prepare("SELECT 1 FROM link_categories WHERE lower(name) = lower(?)").bind(name).first();
        if (duplicate) return json({ detail: "That category already exists" }, 409);
        let salt = null, digest = null;
        if (body.password) { salt = randomToken().slice(0, 32); digest = await passwordDigest(body.password, salt); }
        await db.prepare("INSERT INTO link_categories(name, password_salt, password_hash, position) VALUES(?,?,?,?)")
          .bind(name, salt, digest, body.position ?? 0).run();
        return json({ ok: true, name });
      }

      const categoryMatch = path.match(/^\/api\/categories\/(.+)$/);
      if (categoryMatch) {
        const currentName = decodeURIComponent(categoryMatch[1]);
        if (method === "PUT") {
          const body = await request.json().catch(() => ({}));
          const current = await db.prepare("SELECT name FROM link_categories WHERE name = ?").bind(currentName).first();
          if (!current) return json({ detail: "Category not found" }, 404);
          const nextName = body.name === undefined ? currentName : String(body.name).trim();
          if (!categoryName(nextName)) return json({ detail: "Invalid category name" }, 400);
          if (nextName !== currentName && await db.prepare("SELECT 1 FROM link_categories WHERE lower(name) = lower(?)").bind(nextName).first())
            return json({ detail: "That category already exists" }, 409);
          const changes = [];
          let salt, digest;
          if (typeof body.password === "string" && body.password.length) {
            if (body.password.length < 4) return json({ detail: "Category passwords must be at least 4 characters" }, 400);
            salt = randomToken().slice(0, 32); digest = await passwordDigest(body.password, salt);
          } else if (body.clear_password === true) { salt = null; digest = null; }
          else {
            const old = await db.prepare("SELECT password_salt, password_hash FROM link_categories WHERE name = ?").bind(currentName).first();
            salt = old.password_salt; digest = old.password_hash;
          }
          const passwordChanged = (typeof body.password === "string" && body.password.length > 0) || body.clear_password === true;
          const position = Number.isSafeInteger(body.position) ? body.position : null;
          if (position === null) {
            await db.batch([
              db.prepare("UPDATE link_categories SET name = ?, password_salt = ?, password_hash = ? WHERE name = ?").bind(nextName, salt, digest, currentName),
              db.prepare("UPDATE hr_links SET category = ? WHERE category = ?").bind(nextName, currentName),
              db.prepare("UPDATE category_sessions SET category = ? WHERE category = ?").bind(nextName, currentName),
              db.prepare("DELETE FROM category_sessions WHERE category = ?").bind(nextName)
            ]);
          } else {
            await db.batch([
              db.prepare("UPDATE link_categories SET name = ?, password_salt = ?, password_hash = ?, position = ? WHERE name = ?").bind(nextName, salt, digest, position, currentName),
              db.prepare("UPDATE hr_links SET category = ? WHERE category = ?").bind(nextName, currentName),
              db.prepare("UPDATE category_sessions SET category = ? WHERE category = ?").bind(nextName, currentName)
            ]);
          }
          // Revoke every previously issued session whenever category access settings change.
          // Otherwise an already-unlocked browser can keep opening links after a password is set or changed.
          if (passwordChanged) {
            await db.prepare("DELETE FROM category_sessions WHERE category = ?").bind(nextName).run();
          }
          return json({ ok: true, name: nextName });
        }
        if (method === "DELETE") {
          const count = await db.prepare("SELECT COUNT(*) AS count FROM hr_links WHERE category = ?").bind(currentName).first();
          if (!count || count.count > 0) return json({ detail: "Move or delete this category’s links before deleting the category." }, 409);
          await db.prepare("DELETE FROM link_categories WHERE name = ?").bind(currentName).run();
          return json({ ok: true });
        }
      }

      if (path === "/api/seed-links" && method === "POST") {
        const asset = await env.ASSETS.fetch(new Request(new URL("/hr-links-import.json", url), { method: "GET" }));
        if (!asset.ok) return json({ detail: "Seed file unavailable" }, 404);
        const rows = await asset.json();
        if (!Array.isArray(rows) || rows.length > 200) return json({ detail: "Invalid seed file" }, 400);
        for (const row of rows) if (!await validLink(db, row)) return json({ detail: "Seed file contains an invalid link or unknown category" }, 400);
        for (let i = 0; i < rows.length; i += 25) {
          await db.batch(rows.slice(i, i + 25).map(b => db.prepare("INSERT INTO hr_links(id, category, title, url, desc, position, enabled) SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM hr_links WHERE category=? AND title=? AND url=?)")
            .bind(crypto.randomUUID(), b.category, b.title.trim(), b.url, b.desc, b.position, Number(b.enabled), b.category, b.title.trim(), b.url)));
        }
        return json({ ok: true, imported: rows.length });
      }

      if (path === "/api/links" && method === "GET")
        return json((await db.prepare("SELECT * FROM hr_links ORDER BY category, position, id").all()).results);

      const match = path.match(/^\/api\/links\/([\w-]+)$/);
      if ((path === "/api/links" && method === "POST") || (match && method === "PUT")) {
        const body = await request.json().catch(() => ({}));
        if (!await validLink(db, body)) return json({ detail: "Check the link fields and choose an existing category." }, 400);
        const id = match ? match[1] : crypto.randomUUID();
        await db.prepare("INSERT INTO hr_links(id, category, title, url, desc, position, enabled) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET category=excluded.category, title=excluded.title, url=excluded.url, desc=excluded.desc, position=excluded.position, enabled=excluded.enabled")
          .bind(id, body.category, body.title.trim(), body.url, body.desc, body.position, Number(body.enabled)).run();
        return json({ id });
      }
      if (match && method === "DELETE") {
        await db.prepare("DELETE FROM hr_links WHERE id = ?").bind(match[1]).run();
        return json({ ok: true });
      }
      if (path === "/api/import" && method === "POST") {
        const rows = await request.json().catch(() => null);
        if (!Array.isArray(rows) || rows.length > 200) return json({ detail: "Invalid import file" }, 400);
        for (const row of rows) if (!await validLink(db, row)) return json({ detail: "Import contains an invalid link or unknown category" }, 400);
        for (let i = 0; i < rows.length; i += 25) {
          await db.batch(rows.slice(i, i + 25).map(b => db.prepare("INSERT INTO hr_links(id, category, title, url, desc, position, enabled) SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM hr_links WHERE category=? AND title=? AND url=?)")
            .bind(crypto.randomUUID(), b.category, b.title.trim(), b.url, b.desc, b.position, Number(b.enabled), b.category, b.title.trim(), b.url)));
        }
        return json({ ok: true });
      }
      return json({ detail: "Not found" }, 404);
    } catch (error) {
      console.error("Worker request failed:", error);
      return json({ detail: "Request failed. Check Worker configuration." }, 500);
    }
  }
};