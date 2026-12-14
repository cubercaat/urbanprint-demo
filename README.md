# 3D UrbanPrint — doʻkon sayti va admin panel

3D printerda yasalgan svetilnik, brelok, figura va logotipli sovgʻalar sotadigan [@3durbanprint](https://www.instagram.com/3durbanprint/) uchun sayt.

**Demo:** https://cubercaat.github.io/urbanprint-demo/
**Admin panel (demo):** https://cubercaat.github.io/urbanprint-demo/admin.html — parol: `admin`

Bu versiya foydalanuvchining boshqa loyihalaridagi eng yaxshi qismlarni birlashtiradi:
`cubercaat/3durbanprint` dan Payme va Click toʻlovlari, `cubercaat/dokon-tizimi` dan SQLite baza, promokod, 3 til, sevimlilar, xaritada manzil, buyurtmani kuzatish, CSV eksport, chek va Docker/Render sozlamasi.

## Yangi: premium versiya

Boshqa loyihalardan olingan va yangi qoʻshilgan imkoniyatlar:

- **Sharh va reyting** (`mevazor` dan): faqat buyurtmasi yetkazilgan mijoz, har bir mahsulotga bir marta baho qoldiradi. Admin tasdiqlaydi va javob yozadi. Saytda yulduzlar, “Mijozlar fikri” lentasi va mahsulot oynasidagi sharhlar. Soxta sharh yoʻq — boshlangʻich maʼlumotda sharh qoʻshilmagan
- **Buyurtma boʻyicha yozishma** (`mevazor` dan): mijoz “Buyurtmam qayerda?” oynasida doʻkonga yozadi, javob shu yerda chiqadi (8 soniyada yangilanadi). Adminda javobsiz xabarlar belgilanadi, Telegramga ham keladi
- **Xodimlar va rollar** (`mevazor`, `attendly` dan): Egasi (`admin`), Menejer, Operator. Har biri faqat oʻz boʻlimlarini koʻradi; xodim oʻchirilsa yoki paroli oʻzgarsa, sessiyasi darhol yopiladi
- **Amallar jurnali:** kim, qachon, nimani oʻzgartirgani
- **Yorugʻ/qorongʻi mavzu** (`dokon-demo` dan), tugmadan aylana boʻlib yoyiladi; admin panelda ham
- **Jonli rang konfiguratori:** mahsulot oynasida rang tanlansa, 3D model shu rangga silliq boʻyaladi
- **“Siz uchun” va yaqinda koʻrilganlar** (`aniuz` dagi tavsiyalar gʻoyasi): koʻrilgan, sevimli va savatdagi mahsulotlarga qarab saralash
- **Chekda QR-kod:** skanerlansa buyurtma kuzatish oynasi ochiladi
- **Ilova (PWA):** telefonga oʻrnatiladi, internet uzilsa ham saqlangan sahifa ochiladi
- `scripts/e2e.mjs` — serverning 27 ta tekshiruvi (`node scripts/e2e.mjs http://localhost:3000`, server `ADMIN_PASSWORD=testParol123` bilan ishlab turishi kerak)

**Admin panelga kirish (demo):** login `admin`, parol `admin`. Serverda: birinchi login `admin`, parol — `BIRINCHI-PAROL.txt` (yoki `ADMIN_PASSWORD`). Soʻng **Sozlamalar → Egasi hisobi** orqali login va parol almashtiriladi.

**Kirishdan himoya:** bir IP dan 3 ta xato → 10 daqiqa blok; yana 3 ta xato → 1 soat, keyin 1 kun, 1 hafta, 1 oy (1 oyda qoladi). Muvaffaqiyatli kirishda hisoblagich tozalanadi, holat bazada saqlanadi. Soatiga 20 dan ortiq xato boʻlsa, hamma uchun 15 daqiqalik tanaffus (IP soxtalashtirishdan himoya).

**Toʻlov:** Payme/Click kalitlari berilmasa, savatda faqat “Admin bilan kelishiladi” chiqadi — admin mijoz bilan bogʻlanib toʻlovni kelishadi.

## Doʻkon sahifasi

- **Yuklanish ekrani:** logo qatlam-qatlam “chop etiladi” (sessiyada bir marta)
- **Bosh ekran:** orqa fonda haqiqiy 3D printer (three.js) toʻxtovsiz buyum chop etadi; yonidagi “chipta” hozirgi qatlam, material va qolgan vaqtni koʻrsatadi. Sarlavha harflarining oʻzi printer qatlamlaridan iborat
- **Kataloglar:** har bir turkumning oʻz filament rangi bor (ustaxonadagi rangli devordan olingan)
- **Ustaxona tanlovi:** skroll qilinganda tanlangan mahsulotlar gorizontal harakatlanadi
- **Mahsulotlar:** qidiruv, saralash, turkum va sevimlilar filtri, 3D egiluvchi kartochkalar, qoldiq (“3 ta qoldi”, “Tugagan”)
- **Mahsulot oynasi:** galereya, rasmni kattalashtirish, aylanuvchi 3D model, rang va son, oʻxshash mahsulotlar, havolani ulashish (`#p-3` kabi toʻgʻridan-toʻgʻri havola)
- **Savat:** bepul yetkazishgacha qolgan summa, promokod, yetkazib berish yoki olib ketish, xaritada joy belgilash (OpenStreetMap), naqd/karta yoki Payme/Click
- **Buyurtmani kuzatish:** buyurtma raqami va telefon orqali holat tarixi
- **Instagram videolari** sahifaning oʻzida, maxsus buyurtma formasi (rasm/video bilan), biznes boʻlimi, savol-javob
- **3 til:** oʻzbek, rus, ingliz (interfeys toʻliq, mahsulot va turkum matnlari admin paneldan)
- Silliq skroll, kursor, skroll koʻrsatkichi; kuchsiz telefonlarda 3D sifati oʻzi pasayadi, “kamroq harakat” sozlamasi hurmat qilinadi

## Admin panel

- **Bosh sahifa:** yangi buyurtmalar, tushum, oʻrtacha chek, 14 kunlik grafik, eng koʻp sotilganlar, Payme/Click/Telegram holati, kam qolgan mahsulotlar
- **Buyurtmalar:** qidiruv, holat (Toʻlov kutilmoqda → Toʻlandi/Yangi → Tasdiqlandi → Chop etilmoqda → Yoʻlda → Yetkazildi), tarix, xarita havolasi, ichki eslatma, chek chop etish, CSV (Excel) eksport. Bekor qilinganda qoldiq qaytadi
- **Soʻrovlar:** mijoz yuborgan rasm/videolar, narx taklifi, javob
- **Mahsulotlar:** 3 tilda nom va tavsif, rasmlarni sudrab tartiblash va kompyuterdan tashlash, qoldiq, “Ustaxona tanlovi”, 3D model, nusxa olish
- **Turkumlar:** 3 tilda nom, rang, muqova, tartib
- **Instagram videolari:** havolani qoʻyib qoʻshish, muqova, tartib
- **Promokodlar:** foiz yoki summa, minimal xarid, limit, muddat
- **Mijozlar:** buyurtmalardan yigʻilgan roʻyxat, xarid summasi
- **Sozlamalar:** aloqa, yetkazish narxi va bepul chegara, olib ketish manzili, 3 tildagi matnlar

Narxlar (ajdar brelokdan tashqari) va `URBAN10` promokodi namunaviy — admin paneldan oʻzgartiring yoki oʻchiring.

## Ikki rejim

| | Statik hosting (GitHub Pages) | Server bilan |
|---|---|---|
| Maʼlumot | Shu brauzer xotirasida (demo) | `DATA_DIR/shop.db` (SQLite) |
| Buyurtmalar | Faqat shu brauzerda | Hamma mijozlardan |
| Onlayn toʻlov | Yoʻq | Payme, Click |
| Telegram xabar | Yoʻq | Bor |

Sayt oʻzi aniqlaydi: `api/health` javob bersa server rejimida ishlaydi.

## Serverni ishga tushirish

Node.js 22.5 yoki yangisi kerak. Qoʻshimcha paket oʻrnatilmaydi (SQLite Node.js ichida).

```bash
node server/server.js
# Birinchi parol: server/data/BIRINCHI-PAROL.txt (yoki ADMIN_PASSWORD berilsa, shu)
# http://localhost:3000        — doʻkon
# http://localhost:3000/admin  — admin panel
```

Docker: `docker build -t urbanprint . && docker run -p 3000:3000 -e ADMIN_PASSWORD=... -v urbanprint-data:/data urbanprint`

Render.com: repozitoriyni ulang → *New → Blueprint* → `render.yaml`. Doimiy disk uchun pullik tarif kerak, aks holda buyurtmalar qayta ishga tushganda oʻchadi.

| Muhit oʻzgaruvchisi | Vazifasi |
|---|---|
| `ADMIN_PASSWORD` | Ixtiyoriy: faqat birinchi kirish paroli (kamida 8 belgi). Berilmasa tasodifiy parol yaratilib `DATA_DIR/BIRINCHI-PAROL.txt` ga yoziladi. Keyin login/parol admin paneldan oʻzgartiriladi. Esdan chiqsa: `ADMIN_RESET=1` + `ADMIN_PASSWORD` bilan qayta ishga tushiring |
| `SESSION_SECRET` | Ixtiyoriy. Bermasangiz, kalit bir marta yaratilib `DATA_DIR/session.key` ga saqlanadi |
| `PORT`, `DATA_DIR` | Port (3000) va baza/fayllar papkasi (`server/data`) |
| `PUBLIC_URL` | Sayt manzili, masalan `https://urbanprint.uz` — toʻlovdan keyin qaytish uchun |
| `PAYME_MERCHANT_ID`, `PAYME_KEY`, `PAYME_TEST=1` | Payme |
| `CLICK_SERVICE_ID`, `CLICK_MERCHANT_ID`, `CLICK_SECRET_KEY` | Click |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Yangi buyurtma, toʻlov va soʻrovlar Telegramga |
| `TRUST_PROXY=1` | Nginx yoki hosting proksisi ortida |

**Toʻlov manzillari** (Payme va Click kabinetlarida kiriting):

| Tizim | Maydon | Qiymat |
|---|---|---|
| Payme | Endpoint URL | `https://sizning-domen.uz/api/payme` (hisob maydoni: `order_id`) |
| Click | Prepare URL | `https://sizning-domen.uz/api/click/prepare` |
| Click | Complete URL | `https://sizning-domen.uz/api/click/complete` |

Kalitlar berilmaguncha savatda faqat “Qabul qilganda” toʻlovi koʻrinadi. Jonli rejimdan oldin ikkala tizimning sinov toʻlovlarini oʻtkazing.

**Telegram:** @BotFather orqali bot yarating, botga bir marta yozing, `https://api.telegram.org/bot<TOKEN>/getUpdates` dan `chat.id` ni oling.

Eski versiyadagi `db.json` boʻlsa, birinchi ishga tushishda SQLite bazaga avtomatik koʻchiriladi.

## Fayllar

```
index.html, admin.html     doʻkon va admin panel
assets/css/                site.css, admin.css
assets/js/printer3d.js     3D printer, qatlamli buyumlar, aylanuvchi model (three.js r128, MIT)
assets/js/shared.js        narx, promokod va qoldiq qoidalari (brauzer va server uchun bitta)
assets/js/i18n.js          interfeys matnlari: uz, ru, en
assets/js/store.js         maʼlumot qatlami (server yoki demo)
assets/js/site.js          doʻkon, assets/js/admin.js — admin panel
data/seed.json             boshlangʻich mahsulotlar, turkumlar, videolar, promokod
server/                    server.js (API), db.js (SQLite), payments.js (Payme, Click)
Dockerfile, render.yaml    joylash
```

## Tezlik va yangi imkoniyatlar (v9)

- **Tezlik:** brotli/gzip siqish (xotirada keshlanadi), ETag/304, versiyalangan fayllar uchun 1 yillik immutable kesh, oʻz serverimizdagi shriftlar (Google Fonts yoʻq), `defer` skriptlar, three.js faqat kuchli qurilmada va sahifa yuklangandan keyin yuklanadi. Oddiy telefon/sekin internetda "yengil rejim" (`html.lite`): 3D oʻrniga tayyor render, ogʻir effektlar oʻchiq. `?3d=1` majburan yoqadi, `?no3d` oʻchiradi.
- **SEO:** `/sitemap.xml`, `/robots.txt`, canonical, Open Graph, JSON-LD, `/p/:id` mahsulot ulashish sahifalari.
- **Admin (Sozlamalar):** Telegram bildirishnoma (yangi buyurtma, kam qolgan tovar), Yandex Metrika / Google Analytics ID, bazani yuklab olish (SQLite), ommaviy tahrir (narx %, faol/nofaol, kategoriya, qoldiq).
- **Avto-zaxira:** har kuni `DATA_DIR/backups` ichiga, oxirgi 7 tasi saqlanadi.
- **Uxlab qolmasligi uchun (Ahost cron):** `*/5 * * * * curl -s https://3durbanprint.uz/api/health >/dev/null`
