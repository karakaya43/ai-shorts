# AI SHORTS – video API kurulumu
Bu depo Cloudflare Pages Functions ile çalışır. AI video üretimi için Replicate kullanılır.

## Kurulum
1. Cloudflare hesabında Pages projesi oluşturup bu GitHub deposunu bağla.
2. Build command boş, Build output directory `/`, framework preset None.
3. Pages > Settings > Variables and Secrets bölümünden `REPLICATE_API_TOKEN` adlı Secret ekle.
4. Değer olarak Replicate API token'ını gir: https://replicate.com/account/api-tokens
5. Yeniden deploy et.

## Uç noktalar
- POST /api/generate: { "prompt": "video fikri", "style": "cinematic", "format": "9:16" }
- GET /api/status/{prediction_id}: üretim durumunu ve çıktı URL'sini döndürür.

Not: Video üretimi Replicate üzerinden ücretlendirilir. Model ve fiyatlar değişebilir; başlamadan önce Replicate fiyatlandırmasını kontrol et. Bu ilk entegrasyon tek kliplik MVP'dir; uzun çok sahneli video, üyelik/ödeme ve kullanıcı kotası henüz tamamlanmadı.
