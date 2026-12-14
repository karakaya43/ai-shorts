# AI SHORTS – Cloudflare Workers ve video API kurulumu

Proje, `wrangler.jsonc` içindeki `worker/index.js` giriş noktasıyla Cloudflare Workers üzerinde çalışır. Statik arayüz `public/` klasöründen sunulur. API istekleri Worker tarafından karşılanır.

## Replicate bağlantısı

1. Cloudflare Dashboard → Workers & Pages → `ai-shorts` Worker'ını aç.
2. Settings → Variables and Secrets bölümüne gir.
3. Secret türünde `REPLICATE_API_TOKEN` adında gizli değişken oluştur.
4. Değer alanına Replicate hesabından oluşturduğun API token'ını gir ve kaydet.
5. Yeni bir deployment oluştur veya Git bağlantısının son commit'i dağıtmasını bekle.
6. `/api/health` adresini aç. `tokenConfigured: true` görünüyorsa Worker gizli anahtarı okuyor demektir. Bu kontrol yalnızca anahtarın varlığını bildirir; anahtarın geçerli olduğunu veya hesabında kredi bulunduğunu garanti etmez.

Replicate API token'ını GitHub'a, kaynak koda veya sohbet mesajlarına ekleme. Daha önce paylaşılmış olabilecek bir token'ı iptal edip yenisini oluştur.

## API uç noktaları

- `GET /api/health`: Worker ve secret yapılandırma kontrolü.
- `POST /api/generate`: Video üretim isteği. Gövde alanları: `prompt`, `style`, `format`; sonraki sahneler için isteğe bağlı `firstFrameImage`.
- `GET /api/status/{prediction_id}`: Replicate üretim durumunu ve çıktı URL'sini döndürür.

## Mevcut kapsam ve sınırlar

- Video üretimi Replicate üzerinden ücretlendirilir; ücretsiz ve garantili kredi varsayılmamalıdır.
- Çok sahneli akış, önceki klibin son karesini sonraki sahnenin başlangıç referansı olarak göndermeyi destekler.
- Sahneler şu anda ayrı video dosyaları olarak sunulur. Otomatik MP4 birleştirme henüz uygulanmamıştır.
- Kullanıcı girişi, veri tabanı, Free/Pro abonelikleri, ödeme sağlayıcısı, kampanya kodları ve kullanıcı bazlı kredi/limit sistemi henüz tamamlanmamıştır.
- Android/iOS uygulama paketleri henüz oluşturulmamıştır; mevcut ürün web uygulamasıdır.
