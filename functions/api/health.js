const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  }
});

export async function onRequestGet({ env }) {
  const tokenConfigured = Boolean(env.REPLICATE_API_TOKEN);
  return json({
    service: "ai-shorts-video-api",
    status: tokenConfigured ? "ready" : "configuration_required",
    provider: "replicate",
    tokenConfigured
  }, tokenConfigured ? 200 : 503);
}
