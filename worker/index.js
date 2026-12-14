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

async function createVideo(request, env) {
  if (!env.REPLICATE_API_TOKEN) {
    return json({ error: "Cloudflare ayarı eksik: REPLICATE_API_TOKEN gizli anahtarını ekleyin." }, 503);
  }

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

  const fullPrompt = [
    prompt,
    styles[body.style] || styles.realistic,
    formats[body.format] || formats["9:16"],
    "Create a coherent short video."
  ].join(", ");

  const input = {
    prompt: fullPrompt,
    prompt_optimizer: true
  };

  if (body.firstFrameImage !== undefined) {
    if (
      typeof body.firstFrameImage !== "string" ||
      body.firstFrameImage.length > 900000 ||
      !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(body.firstFrameImage)
    ) {
      return json({ error: "Önceki sahnenin referans karesi geçersiz veya çok büyük." }, 400);
    }
    input.first_frame_image = body.firstFrameImage;
  }

  const upstream = await fetch("https://api.replicate.com/v1/models/minimax/video-01/predictions", {
    method: "POST",
    headers: {
      "Authorization": "Bearer " + env.REPLICATE_API_TOKEN,
      "Content-Type": "application/json",
      "Prefer": "wait=1"
    },
    body: JSON.stringify({ input })
  });

  const data = await upstream.json().catch(() => ({}));
  if (!upstream.ok) {
    return json({
      error: providerErrorMessage(data.detail || data.error),
      provider_status: upstream.status
    }, 502);
  }

  if (!data.id) return json({ error: "AI servisi üretim kimliği döndürmedi." }, 502);
  return json({ id: data.id, status: data.status || "starting" }, 202);
}

async function getVideoStatus(id, env) {
  if (!env.REPLICATE_API_TOKEN) {
    return json({ error: "REPLICATE_API_TOKEN gizli anahtarı tanımlanmamış." }, 503);
  }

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
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:120000,hash:"SHA-256"}, key, 256);
  return bytesToHex(bits);
}
function sessionCookie(token, maxAge) {
  return "__Host-ai_shorts_session=" + token + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + maxAge;
}
function readSessionCookie(request) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\\s*)__Host-ai_shorts_session=([a-f0-9]{64})(?:;|$)/);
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
    if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) || email.length>254) return authJson({error:"Geçerli bir e-posta adresi gir."},400);
    if (password.length<10 || password.length>128) return authJson({error:"Şifre 10-128 karakter olmalı."},400);
    const id=crypto.randomUUID(), salt=randomHex(16), hash=await passwordHash(password,salt);
    try {
      await env.DB.prepare("INSERT INTO users (id,email,password_hash,password_salt) VALUES (?,?,?,?)").bind(id,email,hash,salt).run();
      await env.DB.prepare("INSERT INTO subscriptions (id,user_id,plan,status) VALUES (?,?,?,?)").bind(crypto.randomUUID(),id,"free","active").run();
    } catch (error) {
      if (String(error).toLowerCase().includes("unique")) return authJson({error:"Bu e-posta adresi zaten kayıtlı."},409);
      return authJson({error:"Hesap oluşturulamadı. Veritabanı tablolarını kontrol et."},500);
    }
    const token=randomHex(32), tokenHash=await sha256Hex(token);
    const expires=new Date(Date.now()+30*24*60*60*1000).toISOString();
    await env.DB.prepare("INSERT INTO sessions (id,user_id,expires_at) VALUES (?,?,?)").bind(tokenHash,id,expires).run();
    return authJson({user:{id,email,plan:"free"},message:"Hesap oluşturuldu."},201,{"Set-Cookie":sessionCookie(token,30*24*60*60)});
  }
  if (pathname==="/api/auth/login" && request.method==="POST") {
    let body; try { body=await request.json(); } catch { return authJson({error:"Geçersiz istek."},400); }
    const email=typeof body.email==="string"?body.email.trim().toLowerCase():"";
    const password=typeof body.password==="string"?body.password:"";
    const user=await env.DB.prepare("SELECT id,email,password_hash,password_salt FROM users WHERE email=? COLLATE NOCASE").bind(email).first();
    if (!user || !password || await passwordHash(password,user.password_salt)!==user.password_hash) return authJson({error:"E-posta veya şifre hatalı."},401);
    const token=randomHex(32), tokenHash=await sha256Hex(token);
    const expires=new Date(Date.now()+30*24*60*60*1000).toISOString();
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

\nexport default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/auth/")) {\n      try { return await authRoute(request, env, url.pathname); }\n      catch { return authJson({error:"Hesap işlemi sırasında sunucu hatası oluştu."},500); }\n    }\n\n    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({
        worker: "ai-shorts",
        tokenConfigured: Boolean(env.REPLICATE_API_TOKEN),\n        databaseConfigured: Boolean(env.DB),\n        accountApi: Boolean(env.DB)
      });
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
        return await getVideoStatus(decodeURIComponent(statusMatch[1]), env);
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
