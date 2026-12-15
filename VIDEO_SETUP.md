# AI SHORTS – Cloudflare Workers ve video API kurulumu

Proje, `wrangler.jsonc` içindeki `worker/index.js` giriş noktasıyla Cloudflare Workers üzerinde çalışır. Statik web arayüzü `public/` klasöründen sunulur.

## Gerekli Cloudflare ayarları

1. Cloudflare Dashboard → Workers & Pages → `ai-shorts` Worker'ını aç.
2. Settings → Bindings bölümünde D1 database binding adını `DB` yap ve `aishorts-db-k43` veritabanına bağla.
3. Settings → Variables and Secrets bölümünde Secret türünde `REPLICATE_API_TOKEN` oluştur.
4. Token değerini yalnızca Replicate hesabından alıp Cloudflare Secret alanına yapıştır. GitHub'a veya sohbet mesajlarına koyma.
5. Değişikliklerden sonra yeni Worker deployment yayınla.

## D1 şemasını kurma

Cloudflare Dashboard → D1 → `aishorts-db-k43` → Console bölümünde `database/schema.sql` içeriğini çalıştır. Bu şema kullanıcı, oturum, abonelik, kredi, kampanya, ödeme olayı, üretim işi ve ücretsiz video kullanım tablolarını oluşturur. Tablolar `IF NOT EXISTS` kullandığı için tekrar çalıştırılması mevcut kayıtları silmez.

Wrangler kullanıyorsan proje kökünde şu komut da kullanılabilir:

```bash
npx wrangler d1 execute aishorts-db-k43 --remote --file=database/schema.sql
```

## Canlı kontrol

`/api/health` yanıtı aşağıdaki alanları verir:

- `tokenConfigured`: Replicate secret tanımlı mı? Bu, token'ın geçerli veya kredili olduğunu garanti etmez.
- `databaseConfigured`: Worker'da `DB` binding var mı?
- `schemaReady`: Gerekli dokuz tablonun tamamı mevcut mu?
- `missingTables`: Eksik tablo adları.
- `accountApi`: Hesap API'si için D1 ve şema hazır mı?

## Video üretim akışı

- `POST /api/generate`: Tek bir 6 saniyelik sahne üretim işi başlatır.
- `GET /api/status/{prediction_id}`: Üretim durumunu ve video URL'sini alır; durum veritabanına kaydedilir.
- `GET /api/usage`: Kullanıcının kümülatif ücretsiz kullanımını döndürür.
- Kullanıcı arayüzü toplam 6, 12, 18, 24 veya 30 saniye seçtirir. Seçilen toplam süre, 6 saniyelik ayrı sahnelerden oluşturulur.
- Ücretsiz kullanıcılar hesap başına toplam 30 saniye kullanabilir. Üretim başarısız olursa ilgili 6 saniyelik hak geri yüklenir.
- Önceki sahnenin son karesi sonraki sahneye referans olarak gönderilir.
- Birden fazla sahne tamamlandığında tarayıcıdaki FFmpeg.wasm ile tek MP4 dosyası oluşturulabilir. Uzun videolarda mobil cihaz belleği yetersiz kalabilir; masaüstü tarayıcı önerilir.

## Henüz tamamlanmamış ürün işleri

- Replicate üretimi, Replicate hesabının geçerli token'ına ve ücret/kredi durumuna bağlıdır. Kodda token bulunması gerçek üretimin çalıştığını kanıtlamaz.
- Ödeme sağlayıcısı checkout/webhook doğrulaması, Pro satın alma, kampanya kodu oluşturma ve kullanma akışları henüz etkin değildir.
- E-posta doğrulama ve şifre sıfırlama henüz yoktur.
- Android ve iOS için yerel uygulama paketleri henüz üretilmemiştir; bu depo şu anda web uygulamasıdır.
- Özel alan adı ve canlı deployment durumu Cloudflare panelinden doğrulanmalıdır.

API anahtarlarını kaynak koda, GitHub'a veya istemci tarafına asla koyma.
