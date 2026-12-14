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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({
        worker: "ai-shorts",
        tokenConfigured: Boolean(env.REPLICATE_API_TOKEN)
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
