import { pbkdf2Sync } from "node:crypto";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });

const styles = {
  realistic: "photorealistic",
  cinematic: "cinematic",
  anime: "anime style",
  cartoon: "cartoon animation",
  documentary: "documentary style"
};

const formats = {
  "9:16": "vertical 9:16 composition",
  "16:9": "widescreen 16:9 composition",
  "1:1": "square 1:1 composition"
};

function providerErrorMessage(value) {
  const message = String(value || "").toLowerCase();
  if (message.includes("free time limit") || message.includes("free tier") || message.includes("free limit")) {
    return "Replicate ücretsiz kullanım süresi dolmuş. Yeni video üretmek için Replicate hesabında faturalandırmayı etkinleştirmen veya kullanılabilir kredi eklemen gerekiyor. Bu sınır uygulamadan kaldırılamaz.";
  }
  if (message.includes("insufficient credit") || message.includes("insufficient funds") || message.includes("billing")) {
    return "Replicate hesabında video üretimi için yeterli kredi yok. Replicate hesabının Billing bölümünü kontrol et.";
  }
  return value || "Video sağlayıcısı isteği reddetti.";
}

async function authenticatedUser(request, env) {
  if (!env.DB) return null;
  const token = readSessionCookie(request);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  return await env.DB.prepare(
    "SELECT u.id,u.email,COALESCE(s.plan,'free') AS plan,COALESCE(s.status,'active') AS status FROM sessions x JOIN users u ON u.id=x.user_id LEFT JOIN subscriptions s ON s.user_id=u.id WHERE x.id=? AND x.expires_at>datetime('now') ORDER BY s.created_at DESC LIMIT 1"
  ).bind(tokenHash).first();
}

async function createVideo(request, env) {
  if (!env.REPLICATE_API_TOKEN) {
    return json({ error: "Cloudflare ayarı eksik: REPLICATE_API_TOKEN gizli anahtarını ekleyin." }, 503);
  }
  if (!env.DB) return json({ error: "Veritabanı bağlantısı bulunamadı." }, 503);
  const user = await authenticatedUser(request, env);
  if (!user) return json({ error: "Video oluşturmak için önce hesabına giriş yapmalısın." }, 401);
  const isPro = user.plan === "pro" && ["active","trialing"].includes(user.status);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Geçersiz JSON isteği." }, 400);
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt || prompt.length > 1200) {
    return json({ error: "Video açıklaması 1-1200 karakter arasında olmalı." }, 400);
  }

  const requestedSeconds = Number(body.duration || 6);
  if (!Number.isInteger(requestedSeconds) || requestedSeconds < 4 || requestedSeconds > 15) return json({ error: "Her sahne 4-15 saniye arasında olmalı." }, 400);

  const fullPrompt = [
    prompt,
    styles[body.style] || styles.realistic,
    formats[body.format] || formats["9:16"],
    "Create a coherent short video."
  ].join(", ");

  const input = { prompt: fullPrompt, prompt_optimizer: true, duration: requestedSeconds, resolution: "768P", ratio: body.format || "9:16" };
  if (body.firstFrameImage !== undefined) {
    if (
      typeof body.firstFrameImage !== "string" ||
      body.firstFrameImage.length > 260000 ||
      !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(body.firstFrameImage)
    ) {
      return json({ error: "Önceki sahnenin referans karesi geçersiz veya çok büyük." }, 400);
    }
    input.first_frame_image = body.firstFrameImage;
  }
  if (body.referenceImages !== undefined) {
    if (
      !Array.isArray(body.referenceImages) ||
      body.referenceImages.length > 3 ||
      body.referenceImages.some(image =>
        typeof image !== "string" ||
        image.length > 240000 ||
        !/^data:image\\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image)
      )
    ) {
      return json({ error: "Karakter / mekân referans görselleri geçersiz veya çok büyük." }, 400);
    }
    if (body.referenceImages.length) input.reference_image_urls = body.referenceImages;
  }

  // Reserve one 6-second scene only after every local validation has passed.
  if (!isPro) {
    const reservation = await env.DB.prepare(
      "INSERT INTO video_usage (user_id, free_seconds_used) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET free_seconds_used=free_seconds_used+excluded.free_seconds_used, updated_at=CURRENT_TIMESTAMP WHERE free_seconds_used+excluded.free_seconds_used<=30"
    ).bind(user.id, requestedSeconds).run();
    if (!reservation.meta || reservation.meta.changes !== 1) {
      const usage = await env.DB.prepare("SELECT free_seconds_used FROM video_usage WHERE user_id=?").bind(user.id).first();
      const used = usage?.free_seconds_used || 0;
      return json({ error: "Ücretsiz 30 saniyelik video hakkın doldu.", freeSecondsUsed: used, freeSecondsRemaining: Math.max(0,30-used) }, 403);
    }
  }

  const releaseReservation = async () => {
    if (!isPro) {
      await env.DB.prepare(
        "UPDATE video_usage SET free_seconds_used=MAX(0,free_seconds_used-?), updated_at=CURRENT_TIMESTAMP WHERE user_id=?"
      ).bind(requestedSeconds, user.id).run();
    }
  };

  let upstream;
  try {
    upstream = await fetch("https://api.replicate.com/v1/models/minimax/h3/predictions", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + env.REPLICATE_API_TOKEN,
        "Content-Type": "application/json",
        "Prefer": "wait=1"
      },
      body: JSON.stringify({ input })
    });
  } catch (error) {
    await releaseReservation();
    console.error("AI SHORTS Replicate network error:", error);
    return json({ error: "AI video servisine bağlanılamadı. Kullanım hakkın geri yüklendi." }, 502);
  }

  const data = await upstream.json().catch(() => ({}));
  if (!upstream.ok || !data.id) {
    await releaseReservation();
    return json({
      error: providerErrorMessage(data.detail || data.error || "AI servisi üretim kimliği döndürmedi."),
      provider_status: upstream.status
    }, 502);
  }

  try {
    await env.DB.prepare(
      "INSERT INTO generation_jobs (id,user_id,provider_prediction_id,status,prompt,credits_charged) VALUES (?,?,?,?,?,?)"
    ).bind(crypto.randomUUID(), user.id, data.id, data.status || "starting", prompt, isPro ? 0 : requestedSeconds).run();
  } catch (error) {
    await releaseReservation();
    console.error("AI SHORTS generation job persistence error:", error);
    return json({ error: "Üretim işi kaydedilemedi; ücretsiz kullanım hakkın geri yüklendi." }, 500);
  }

  const usage = !isPro ? await env.DB.prepare("SELECT free_seconds_used FROM video_usage WHERE user_id=?").bind(user.id).first() : null;
  const used = usage?.free_seconds_used ?? null;
  return json({
    id: data.id,
    status: data.status || "starting",
    freeSecondsUsed: used,
    freeSecondsRemaining: used === null ? null : Math.max(0,30-used)
  }, 202);
}

async function getVideoStatus(request, id, env) {
  if (!env.REPLICATE_API_TOKEN) {
    return json({ error: "REPLICATE_API_TOKEN gizli anahtarı tanımlanmamış." }, 503);
  }
  const user = await authenticatedUser(request, env);
  if (!user) return json({ error: "Bu videoyu kontrol etmek için giriş yapmalısın." }, 401);
  const owned = await env.DB.prepare("SELECT id,status,credits_charged FROM generation_jobs WHERE provider_prediction_id=? AND user_id=?").bind(id,user.id).first();
  if (!owned) return json({ error: "Video işi bulunamadı." }, 404);

  if (!/^[a-zA-Z0-9_-]{6,100}$/.test(id)) {
    return json({ error: "Geçersiz üretim kimliği." }, 400);
  }

  const upstream = await fetch("https://api.replicate.com/v1/predictions/" + encodeURIComponent(id), {
    headers: { "Authorization": "Bearer " + env.REPLICATE_API_TOKEN }
  });

  const data = await upstream.json().catch(() => ({}));
  if (!upstream.ok) {
    return json({ error: data.detail || "Video durumu alınamadı." }, 502);
  }

  const outputUrl = Array.isArray(data.output) ? (data.output[0] || null) : (typeof data.output === "string" ? data.output : null);
  if (data.status === "failed" || data.status === "canceled") {
    const charged = Number(owned.credits_charged) || 0;
    if (charged > 0) {
      const refund = await env.DB.prepare(
        "UPDATE generation_jobs SET status=?, credits_charged=0, updated_at=CURRENT_TIMESTAMP WHERE provider_prediction_id=? AND user_id=? AND credits_charged>0"
      ).bind(data.status, id, user.id).run();
      if (refund.meta && refund.meta.changes === 1) {
        await env.DB.prepare(
          "UPDATE video_usage SET free_seconds_used=MAX(0,free_seconds_used-?), updated_at=CURRENT_TIMESTAMP WHERE user_id=?"
        ).bind(charged, user.id).run();
      }
    } else {
      await env.DB.prepare(
        "UPDATE generation_jobs SET status=?, updated_at=CURRENT_TIMESTAMP WHERE provider_prediction_id=? AND user_id=?"
      ).bind(data.status, id, user.id).run();
    }
  } else {
    await env.DB.prepare(
      "UPDATE generation_jobs SET status=?, output_url=COALESCE(?,output_url), updated_at=CURRENT_TIMESTAMP WHERE provider_prediction_id=? AND user_id=?"
    ).bind(data.status || "unknown", outputUrl, id, user.id).run();
  }

  return json({
    id: data.id,
    status: data.status,
    output: data.output || null,
    error: data.error ? providerErrorMessage(data.error) : null
  });
}


const bytesToHex = (bytes) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
const randomHex = (length = 32) => {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
};
async function sha256Hex(value) {
  return bytesToHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}
async function passwordHash(password, saltHex) {
  const salt = Uint8Array.from(saltHex.match(/.{2}/g), x => parseInt(x, 16));
  // Use Node.js native PBKDF2 in Workers. This produces the same
  // PBKDF2-HMAC-SHA256 output as the previous WebCrypto implementation,
  // preserving compatibility with existing password hashes.
  return bytesToHex(pbkdf2Sync(password, salt, 100000, 32, "sha256"));
}
function sessionCookie(token, maxAge) {
  return "__Host-ai_shorts_session=" + token + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + maxAge;
}
function readSessionCookie(request) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)__Host-ai_shorts_session=([a-f0-9]{64})(?:;|$)/);
  return match ? match[1] : null;
}
function authJson(data, status=200, headers={}) {
  return new Response(JSON.stringify(data), {status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",...headers}});
}
async function authRoute(request, env, pathname) {
  if (!env.DB) return authJson({error:"Cloudflare D1 veritabanı henüz bağlanmamış. DB binding ve database/schema.sql kurulmalı."},503);
  const origin=request.headers.get("Origin");
  if (origin && new URL(origin).origin !== new URL(request.url).origin) return authJson({error:"İstek kaynağı doğrulanamadı."},403);
  if (pathname==="/api/auth/register" && request.method==="POST") {
    let body; try { body=await request.json(); } catch { return authJson({error:"Geçersiz istek."},400); }
    const email=typeof body.email==="string"?body.email.trim().toLowerCase():"";
    const password=typeof body.password==="string"?body.password:"";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length>254) return authJson({error:"Geçerli bir e-posta adresi gir."},400);
    if (password.length<10 || password.length>128) return authJson({error:"Şifre 10-128 karakter olmalı."},400);

    // Create the user, free subscription and session atomically. A failed
    // session insert must not leave behind an account that cannot sign in.
    const id=crypto.randomUUID(), salt=randomHex(16), hash=await passwordHash(password,salt);
    const token=randomHex(32), tokenHash=await sha256Hex(token);
    const expires=new Date(Date.now()+30*24*60*60*1000).toISOString().slice(0,19).replace("T"," ");
    try {
      await env.DB.batch([
        env.DB.prepare("INSERT INTO users (id,email,password_hash,password_salt) VALUES (?,?,?,?)").bind(id,email,hash,salt),
        env.DB.prepare("INSERT INTO subscriptions (id,user_id,plan,status) VALUES (?,?,?,?)").bind(crypto.randomUUID(),id,"free","active"),
        env.DB.prepare("INSERT INTO sessions (id,user_id,expires_at) VALUES (?,?,?)").bind(tokenHash,id,expires)
      ]);
    } catch (error) {
      const detail=String(error?.message || error || "");
      console.error("AI SHORTS registration transaction failed:", error);
      if (/unique|constraint.*users\.email|users\.email/i.test(detail)) {
        return authJson({error:"Bu e-posta adresi zaten kayıtlı. Giriş yapmayı dene.",code:"EMAIL_ALREADY_EXISTS"},409);
      }
      // Return a bounded, non-secret database diagnostic so production D1
      // schema/constraint failures can be fixed without exposing credentials.
      const safeDetail=detail.replace(/[\r\n\t]+/g," ").slice(0,240);
      return authJson({
        error:"Hesap oluşturulamadı.",
        code:"REGISTRATION_DB_ERROR",
        diagnostic:safeDetail || "UnknownDatabaseError",
        hint:"D1 users, subscriptions ve sessions tablolarının sütunlarını kontrol et."
      },500);
    }
    return authJson({user:{id,email,plan:"free"},message:"Hesap oluşturuldu."},201,{"Set-Cookie":sessionCookie(token,30*24*60*60)});
  }
  if (pathname==="/api/auth/login" && request.method==="POST") {
    let body; try { body=await request.json(); } catch { return authJson({error:"Geçersiz istek."},400); }
    const email=typeof body.email==="string"?body.email.trim().toLowerCase():"";
    const password=typeof body.password==="string"?body.password:"";
    const user=await env.DB.prepare("SELECT id,email,password_hash,password_salt FROM users WHERE email=? COLLATE NOCASE").bind(email).first();
    if (!user || !password || await passwordHash(password,user.password_salt)!==user.password_hash) return authJson({error:"E-posta veya şifre hatalı."},401);
    const token=randomHex(32), tokenHash=await sha256Hex(token);
    const expires=new Date(Date.now()+30*24*60*60*1000).toISOString().slice(0,19).replace("T"," ");
    await env.DB.prepare("INSERT INTO sessions (id,user_id,expires_at) VALUES (?,?,?)").bind(tokenHash,user.id,expires).run();
    const sub=await env.DB.prepare("SELECT plan,status FROM subscriptions WHERE user_id=? ORDER BY created_at DESC LIMIT 1").bind(user.id).first();
    return authJson({user:{id:user.id,email:user.email,plan:sub?.plan||"free",subscriptionStatus:sub?.status||"active"}},200,{"Set-Cookie":sessionCookie(token,30*24*60*60)});
  }
  if (pathname==="/api/auth/me" && request.method==="GET") {
    const token=readSessionCookie(request);
    if (!token) return authJson({user:null},200);
    const tokenHash=await sha256Hex(token);
    const row=await env.DB.prepare("SELECT u.id,u.email,u.role,s.plan,s.status FROM sessions x JOIN users u ON u.id=x.user_id LEFT JOIN subscriptions s ON s.user_id=u.id WHERE x.id=? AND x.expires_at>datetime('now') ORDER BY s.created_at DESC LIMIT 1").bind(tokenHash).first();
    return authJson({user:row?{id:row.id,email:row.email,role:row.role,plan:row.plan||"free",subscriptionStatus:row.status||"active"}:null});
  }
  if (pathname==="/api/auth/logout" && request.method==="POST") {
    const token=readSessionCookie(request);
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE id=?").bind(await sha256Hex(token)).run();
    return authJson({ok:true},200,{"Set-Cookie":sessionCookie("",0)});
  }
  return authJson({error:"Bulunamadı."},404);
}


export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/auth/")) {
      try { return await authRoute(request, env, url.pathname); }
      catch (error) {
        console.error("AI SHORTS auth route failure:", error);
        // Return a non-sensitive diagnostic category so production failures
        // can be identified without exposing stack traces or credentials.
        const diagnostic = String(error?.message || error?.name || "UnknownError").replace(/[\\r\\n\\t]+/g," ").slice(0,160);
        return authJson({
          error:"Hesap işlemi sırasında sunucu hatası oluştu.",
          code:"AUTH_INTERNAL_ERROR",
          diagnostic
        },500);
      }
    }

    if (url.pathname === "/api/usage" && request.method === "GET") {
      try {
        const user = await authenticatedUser(request, env);
        if (!user) return json({ error: "Önce giriş yapmalısın." }, 401);
        const row = await env.DB.prepare("SELECT free_seconds_used FROM video_usage WHERE user_id=?").bind(user.id).first();
        const used = row?.free_seconds_used || 0;
        const pro = user.plan === "pro" && ["active","trialing"].includes(user.status);
        return json({ plan: pro ? "pro" : "free", freeSecondsUsed: used, freeSecondsRemaining: pro ? null : Math.max(0,30-used) });
      } catch { return json({ error: "Kullanım bilgisi alınamadı." }, 500); }
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      const requiredColumns = {
        users: ["id","email","password_hash","password_salt","role","created_at"],
        sessions: ["id","user_id","expires_at","created_at"],
        subscriptions: ["id","user_id","plan","status","created_at"],
        credit_ledger: ["id","user_id","amount","reason","created_at"],
        campaign_codes: ["id","code_hash","bonus_days","max_uses","used_count","starts_at"],
        campaign_redemptions: ["id","campaign_id","user_id","redeemed_at"],
        payment_events: ["id","provider","provider_event_id","user_id","event_type","processed_at"],
        generation_jobs: ["id","user_id","provider_prediction_id","status","prompt","output_url","credits_charged","created_at","updated_at"],
        video_usage: ["user_id","free_seconds_used","updated_at"]
      };
      const requiredTables = Object.keys(requiredColumns);
      let databaseReady = false;
      let missingTables = requiredTables;
      const missingColumns = [];
      if (env.DB) {
        try {
          const result = await env.DB.prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name IN (" + requiredTables.map(() => "?").join(",") + ")"
          ).bind(...requiredTables).all();
          const found = new Set((result.results || []).map(row => row.name));
          missingTables = requiredTables.filter(name => !found.has(name));
          for (const table of requiredTables) {
            if (found.has(table)) {
              const info = await env.DB.prepare("PRAGMA table_info(" + table + ")").all();
              const columns = new Set((info.results || []).map(row => row.name));
              for (const column of requiredColumns[table]) {
                if (!columns.has(column)) missingColumns.push(table + "." + column);
              }
            }
          }
          databaseReady = missingTables.length === 0 && missingColumns.length === 0;
        } catch (error) {
          console.error("AI SHORTS database health check failed:", error);
        }
      }
      return json({
        worker: "ai-shorts",
        tokenConfigured: Boolean(env.REPLICATE_API_TOKEN),
        databaseConfigured: Boolean(env.DB),
        schemaReady: databaseReady,
        missingTables,
        missingColumns,
        accountApi: Boolean(env.DB) && databaseReady
      });
    }

    if (url.pathname === "/api/media" && (request.method === "GET" || request.method === "HEAD")) {
      try {
        const mediaUrl = new URL(url.searchParams.get("url") || "");
        if (mediaUrl.protocol !== "https:" || mediaUrl.hostname !== "replicate.delivery" || mediaUrl.username || mediaUrl.password) {
          return new Response("Geçersiz medya adresi.", { status: 400 });
        }
        const headers = new Headers();
        const range = request.headers.get("Range");
        if (range) headers.set("Range", range);
        const upstream = await fetch(mediaUrl.toString(), { method: request.method, headers, redirect: "follow" });
        if (!upstream.ok && upstream.status !== 206) {
          return new Response("Video kaynağı HTTP "+upstream.status+" yanıtı verdi.", { status: upstream.status });
        }
        const responseHeaders = new Headers({
          "Content-Type": upstream.headers.get("Content-Type") || "video/mp4",
          "Cache-Control": "private, max-age=300",
          "Accept-Ranges": upstream.headers.get("Accept-Ranges") || "bytes",
          "X-Content-Type-Options": "nosniff"
        });
        for (const name of ["Content-Length", "Content-Range", "Last-Modified", "ETag"]) {
          const value = upstream.headers.get(name);
          if (value) responseHeaders.set(name, value);
        }
        return new Response(request.method === "HEAD" ? null : upstream.body, {
          status: upstream.status,
          headers: responseHeaders
        });
      } catch (error) {
        console.error("AI SHORTS media proxy error:", error);
        return new Response("Video referansı okunamadı.", { status: 502 });
      }
    }

    if (url.pathname === "/api/generate" && request.method === "POST") {
      try {
        return await createVideo(request, env);
      } catch {
        return json({ error: "Video isteği işlenirken sunucu hatası oluştu." }, 500);
      }
    }

    const statusMatch = url.pathname.match(/^\/api\/status\/([^/]+)$/);
    if (statusMatch && request.method === "GET") {
      try {
        return await getVideoStatus(request, decodeURIComponent(statusMatch[1]), env);
      } catch {
        return json({ error: "Video durumu kontrol edilirken sunucu hatası oluştu." }, 500);
      }
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
      return env.ASSETS.fetch(request);
    }

    return new Response("AI SHORTS assets binding is not configured.", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" }
    });
  }
};

// Deployment marker: publish the matching scene-continuity and MP4-merge frontend assets.
