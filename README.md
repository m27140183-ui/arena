# EasyLearn — bellashuv, arena va testlar

O‘quvchilar uchun bilim bellashuvi platformasi (veb + Telegram Mini App):

- **⚔ Bellashuv 1v1** — tasodifiy raqib bilan 6 ta savol (har biriga 20 s). Ko‘proq to‘g‘ri javob bergan g‘olib, teng bo‘lsa — tezroq javob bergan. **Elo reytingi** (hamma 1200 dan boshlaydi), kutish zali, top bellashuvchilar. Raqib bo‘lmasa — **bot bilan mashq** (reytingga ta’sir qilmaydi).
- **🏟 Arena** — belgilangan vaqtdagi turnir: ishtirokchilar bir-biri bilan tasodifiy juftlikda bellashadi, ball to‘playdi. Ballari teng bo‘lganlar **Duel** orqali aniqlanadi.
- **🏆 Turnirlar (pley-off)** — o‘qituvchi turnir yaratadi (4/8/16/32 kishi), o‘quvchilar havola orqali ro‘yxatdan o‘tadi. Boshlanganda jadval tasodifiy tuziladi (yetmagan joyga “bye” — avtomatik o‘tish). Har juftlik ikkalasi “Tayyorman” bosgach 1v1 bellashadi (teng bo‘lsa tezroq javob bergan o‘tadi), yutqazgan chiqadi, finaldagi g‘olib — **CHAMPION** (+20 tanga, finalchi +10). Raqib kelmasa admin g‘olibni qo‘lda belgilaydi.
- **📝 Testlar** — fan va savollar sonini (5–30) tanlab, umumiy vaqt ichida yechish; oxirida xatolar tahlili. To‘g‘ri javoblar faqat topshirilgandan keyin ochiladi.
- **🏆 Reyting** va **👤 Profil** — reyting, o‘rin, G/D/M, test aniqligi, tangalar, daraja, yutuqlar va tarix.
- **🪙 Tangalar** (tizim valyutasi): test — har bir to‘g‘ri javob uchun +1; bellashuv — g‘alaba +5, durang +2, mag‘lubiyat +1.

## Ishga tushirish

Kerak: **Node.js 18 yoki undan yangi** (https://nodejs.org). Boshqa hech qanday kutubxona o‘rnatish shart emas — `npm install` ham kerak emas.

```bash
cd arena
node server.js
```

Konsolda manzillar chiqadi:

```
⚔  ARENA ishga tushdi
Kompyuterda:   http://localhost:3000
Tarmoqda:      http://192.168.1.10:3000   ← o‘quvchilar shu manzil orqali kiradi
Admin panel:   http://localhost:3000/admin
```

Server kompyuteri va o‘quvchilar kompyuterlari **bir tarmoqda** (Wi-Fi yoki LAN) bo‘lsa, o‘quvchilar “Tarmoqda” manzilini brauzerda ochadi. Internet shart emas. Windows brandmauer (firewall) so‘rasa — ruxsat bering.

### Sozlamalar (ixtiyoriy)

| O‘zgaruvchi | Standart | Tavsif |
|---|---|---|
| `ADMIN_PASSWORD` | `admin123` | Admin paroli — **albatta o‘zgartiring** |
| `PORT` | `3000` | Port |
| `DATA_DIR` | `./data` | Ma’lumotlar saqlanadigan papka |
| `BOT_TOKEN` | — | Telegram bot tokeni (@BotFather) — Mini App uchun |
| `WEBAPP_URL` | — | Saytning **https://** manzili (Telegram faqat HTTPS ochadi) |
| `ADMIN_IDS` | — | Bosh adminlarning Telegram ID'lari, vergul bilan: `123456789,987654321` |
| `REPORT_HOUR` | `20` | Kunlik hisobot soati (Toshkent vaqti, 0–23) |

Windows (PowerShell):
```powershell
$env:ADMIN_PASSWORD="MaxfiyParol2026"; node server.js
```
Linux / macOS:
```bash
ADMIN_PASSWORD=MaxfiyParol2026 node server.js
```
Docker:
```bash
docker build -t arena . && docker run -p 3000:3000 -e ADMIN_PASSWORD=MaxfiyParol2026 -v arena-data:/app/data arena
```

## Telegram Mini App

1. @BotFather'da bot yarating va tokenni oling.
2. Saytni **HTTPS** manzilga chiqaring (masalan VPS + domen, yoki sinov uchun `cloudflared tunnel --url http://localhost:3000` / `ngrok http 3000`).
3. Serverni ishga tushiring:
   ```powershell
   $env:BOT_TOKEN="123456:ABC..."; $env:WEBAPP_URL="https://sizning-domen.uz"; node server.js
   ```
4. Botga `/start` yozing — “Ilovani ochish” tugmasi va menyu tugmasi chiqadi.

Mini App ichida foydalanuvchi **avtomatik kiradi** (ism Telegram’dan olinadi). Telegram yuborgan `initData` serverda bot tokeni bilan **imzo orqali tekshiriladi** — boshqa birovning nomidan kirib bo‘lmaydi. Oddiy brauzerda esa foydalanuvchi ismini kiritadi (mehmon akkaunt, shu qurilmada saqlanadi). `BOT_TOKEN` berilmasa, sayt Telegram’siz odatdagidek ishlaydi (lokal tarmoqda internetsiz ham).

## Telegram orqali boshqaruv (adminlar)

Bot ichida o‘qituvchi/admin uchun to‘liq boshqaruv paneli bor — kompyuter shart emas.

**Bosh adminni sozlash:**
1. Botga `/myid` yozing — bot Telegram ID’ingizni aytadi (masalan `123456789`).
2. Serverda `ADMIN_IDS=123456789` qilib qo‘ying (bir nechta bo‘lsa vergul bilan) va serverni qayta ishga tushiring.
3. Botga `/admin` yozing — admin menyusi ochiladi.

**Rollar:**
- 👑 **Bosh admin** (`ADMIN_IDS` dagilar) — hamma narsa + yangi adminlarni tasdiqlash/olib tashlash.
- 🛠 **Admin** — bosh admin tasdiqlagan foydalanuvchi: savol, fan, turnir, arena boshqaruvi, hisobotlar.

**Yangi admin qo‘shish:** u botga `/adminlik` yozadi → bosh adminga “✅ Tasdiqlash / ❌ Rad etish” tugmali xabar keladi → tasdiqlansa, yangi adminga xabar boradi. Adminlarni olib tashlash: menyu → 👥 Adminlar.

**Avtomatik xabarlar (har bir admin 🔔 Sozlamalar’da o‘chirib qo‘yishi mumkin):**
- 👤 har bir **yangi foydalanuvchi** ro‘yxatdan o‘tganda (ismi, Telegram yoki veb orqali, jami soni);
- 📋 har kuni `REPORT_HOUR` da **kunlik hisobot**: yangi foydalanuvchilar, bellashuvlar, testlar va o‘rtacha natija, yakunlangan turnirlar va arenalar g‘oliblari, eng faol foydalanuvchi, top-5 reyting;
- 🏆 turnir yakunlanganda — champion.

**Admin menyusi (`/admin`):**

| Tugma | Nima qiladi |
|---|---|
| 📊 Statistika | Foydalanuvchilar, onlayn, bellashuvlar, testlar, turnirlar, arenalar, savollar soni |
| 📋 Hisobot | Kunlik hisobotni hoziroq ko‘rish |
| ❓ Savol qo‘shish | Fanni tanlab, savollarni matn ko‘rinishida yuborasiz (bir xabarda bir nechtasi): savollar orasida bo‘sh qator, to‘g‘ri javob oldida `*` |
| 📚 Fanlar | Fanlar ro‘yxati, yangi fan qo‘shish, fanni o‘chirish (tasdiqlash bilan) |
| 🏆 Turnirlar | Ro‘yxat, holati, joriy juftliklar; yangi turnir (fan → hajm → nom); boshlash; havola |
| 🏟 Arenalar | Ro‘yxat va top-10; tezkor arena (fan → 30/60/90/120 daqiqa → nom, darhol boshlanadi); boshlash/yakunlash |
| 🔔 Sozlamalar | Yangi foydalanuvchi xabarlari va kunlik hisobotni yoqish/o‘chirish |
| 👥 Adminlar | Adminlar ro‘yxati, so‘rovlar, olib tashlash (bosh admin) |
| 🔐 Veb admin panel | Parolsiz kirish havolasi (30 daqiqa amal qiladi) |

Qisqa buyruqlar: `/stats`, `/hisobot`, `/bekor` (boshlangan amalni bekor qilish), `/myid`, `/adminlik`.

## Render.com’ga joylash (deploy)

Render sayt uchun bepul **HTTPS** manzil beradi (`https://<nom>.onrender.com`) — Telegram Mini App uchun aynan shu kerak. Loyihada tashqi kutubxona yo‘q, shuning uchun build oddiy.

### ⚠ Avval buni bilib qo‘ying: ma’lumotlar qayerda saqlanadi

Barcha ma’lumotlar (fanlar, savollar, foydalanuvchilar, reyting, turnirlar) bitta `db.json` faylida saqlanadi.

| Tarif | Nima bo‘ladi |
|---|---|
| **Free** (bepul) | Fayl tizimi vaqtinchalik: **har bir deploy yoki qayta ishga tushishda barcha ma’lumotlar o‘chadi** (boshlang‘ich 100 ta savolga qaytadi). Bundan tashqari 15 daqiqa hech kim kirmasa server “uxlaydi”: birinchi kirish ~1 daqiqa kutadi, uxlab yotganda Telegram bot ham javob bermaydi. Faqat **sinab ko‘rish** uchun. |
| **Starter** (pullik) + **Disk** | Ma’lumotlar diskda saqlanadi va yo‘qolmaydi, server uxlamaydi. **Haqiqiy foydalanish uchun shu tavsiya etiladi.** |

### 1-qadam. Kodni GitHub’ga yuklash

Render kodni GitHub (yoki GitLab) dan oladi. GitHub’da yangi **bo‘sh** repozitoriy yarating, so‘ng loyiha papkasida:

```powershell
git init
```
```powershell
git add .
```
```powershell
git commit -m "EasyLearn"
```
```powershell
git branch -M main
```
```powershell
git remote add origin https://github.com/<foydalanuvchi>/<repo>.git
```
```powershell
git push -u origin main
```

`data/` papkasi `.gitignore` da — mahalliy ma’lumotlaringiz GitHub’ga chiqmaydi.

### 2-qadam. Render’da servis yaratish

**A usul — Blueprint (eng oson).** Loyihada tayyor [`render.yaml`](render.yaml) bor (Starter tarif + 1 GB disk):

1. https://dashboard.render.com → **New** → **Blueprint**.
2. GitHub repozitoriyingizni tanlang. Render `render.yaml` ni o‘qiydi.
3. So‘ralgan qiymatlarni kiriting: `ADMIN_PASSWORD` (albatta murakkab parol), `BOT_TOKEN` (hozircha bo‘sh qoldirsa ham bo‘ladi), `WEBAPP_URL` (hozircha bo‘sh — 3-qadamda to‘ldiriladi).
4. **Apply** — bir necha daqiqada sayt ishga tushadi.

**B usul — qo‘lda (bepul tarifda sinash uchun ham shu).**

1. **New** → **Web Service** → repozitoriyni tanlang.
2. Sozlamalar:

   | Maydon | Qiymat |
   |---|---|
   | Language / Runtime | `Node` |
   | Branch | `main` |
   | Build Command | `npm install` |
   | Start Command | `node server.js` |
   | Instance Type | `Free` (sinov) yoki `Starter` (doimiy) |

3. **Environment Variables** bo‘limiga qo‘shing:

   | Key | Value |
   |---|---|
   | `ADMIN_PASSWORD` | murakkab parol |
   | `NODE_VERSION` | `20` |
   | `DATA_DIR` | `/var/data` (faqat disk ulasangiz) |
   | `BOT_TOKEN` | @BotFather bergan token (ixtiyoriy) |
   | `WEBAPP_URL` | 3-qadamda |
   | `ADMIN_IDS` | sizning Telegram ID’ingiz (3-qadamda, botga `/myid` yozib bilasiz) |
   | `REPORT_HOUR` | `20` (kunlik hisobot soati, ixtiyoriy) |

   `PORT` ni qo‘shmang — Render uni o‘zi beradi, server shuni o‘qiydi.
4. Starter tarifda: **Advanced** → **Add Disk** → Mount Path: `/var/data`, hajmi: `1 GB`. (`DATA_DIR` ham `/var/data` bo‘lishi shart, aks holda ma’lumot diskka emas, vaqtinchalik papkaga yoziladi.)
5. **Create Web Service**.

### 3-qadam. Telegram’ni ulash

1. Deploy tugagach, servis sahifasining yuqorisida manzil chiqadi, masalan `https://easylearn.onrender.com`.
2. **Environment** bo‘limida `WEBAPP_URL` = shu manzil (oxirida `/` siz), `BOT_TOKEN` = bot tokeni. **Save Changes** — servis qayta ishga tushadi.
3. **Logs** bo‘limida shu qator chiqishi kerak:
   ```
   Telegram bot:  @sizning_bot  →  https://easylearn.onrender.com
   ```
4. Botga `/start` yozing — “🚀 Ilovani ochish” tugmasi chiqadi. Chat pastidagi menyu tugmasi ham ilovani ochadi.
5. Botga `/myid` yozing, chiqqan raqamni `ADMIN_IDS` ga qo‘ying va **Save Changes**. Endi `/admin` — admin menyusi, har kuni hisobot va yangi foydalanuvchi xabarlari keladi.

Ixtiyoriy: @BotFather’da `/newapp` orqali Mini App’ni ham ro‘yxatdan o‘tkazsangiz, `t.me/sizning_bot/app` ko‘rinishidagi to‘g‘ridan-to‘g‘ri havola olasiz (URL sifatida yana shu `WEBAPP_URL` ni bering).

> Bot `getUpdates` (long polling) bilan ishlaydi. Bitta token bilan faqat **bitta** server ishlashi mumkin: kompyuteringizda ham `BOT_TOKEN` bilan server ochiq qolsa, Telegram xato beradi — mahalliy serverni tokensiz ishga tushiring.

### 4-qadam. Tekshirish

- `https://<nom>.onrender.com` — bosh sahifa ochiladi.
- `https://<nom>.onrender.com/admin` — `ADMIN_PASSWORD` bilan kiring, fanlar va savollarni qo‘shing (yangi serverda boshlang‘ich 100 ta savol bor).
- `https://<nom>.onrender.com/api/config` — `"telegramBot": "sizning_bot"` ko‘rinsa, bot ulangan.

### Yangilash va zaxira

- Kodni o‘zgartirib `git push` qilsangiz, Render avtomatik qayta deploy qiladi (diskdagi ma’lumotlar saqlanib qoladi).
- Zaxira nusxa: Render’da servis → **Shell** → `cat /var/data/db.json` (yoki disk snapshot’lari — Render ularni kunlik avtomatik oladi).
- Kompyuteringizdagi savollarni Render’ga ko‘chirishning eng oson yo‘li — admin paneldagi **savollar importi** (matn yoki JSON ko‘rinishida joylashtiriladi).

### Muammo bo‘lsa

| Belgi | Sabab va yechim |
|---|---|
| Deploy’dan keyin ro‘yxat, reyting bo‘sh | Disk ulanmagan yoki `DATA_DIR` ≠ disk Mount Path. Ikkalasi ham `/var/data` bo‘lsin. |
| Sayt birinchi ochilishda uzoq yuklanadi | Free tarif “uxlagan”. Starter’ga o‘ting. |
| Bot `/start` ga javob bermaydi | Logs’da `Telegram bot:` qatorini tekshiring; `BOT_TOKEN` to‘g‘riligini va boshqa joyda shu token bilan server ishlamayotganini tekshiring. |
| Bot “Mini ilova hali sozlanmagan” deydi | `WEBAPP_URL` ko‘rsatilmagan yoki `https://` bilan boshlanmaydi. |
| Mini App ochiladi, lekin “Telegram orqali kirish sozlanmagan” | Serverda `BOT_TOKEN` yo‘q. |

## Sahifalar

| Manzil | Kim uchun | Vazifasi |
|---|---|---|
| `/` | Hamma | Bosh sahifa: rejimlar, arenalar ro‘yxati, so‘nggi bellashuvlar |
| `/challenge` | Foydalanuvchi | 1v1 bellashuv, kutish zali, bot bilan mashq |
| `/tests` | Foydalanuvchi | Mustaqil testlar va tahlil |
| `/tournament` | Hamma | Turnirlar ro‘yxati; `?t=…` — ro‘yxatdan o‘tish, jadval, o‘z bellashuvi (admin uchun boshqaruv tugmalari ham) |
| `/rating` | Hamma | Bellashuv reytingi |
| `/profile` | Foydalanuvchi | Profil, statistika, yutuqlar, tarix |
| `/arena?c=…` | Ishtirokchi | Ism kiritish, bellashuv |
| `/results?c=…` | Hamma | Real vaqtdagi natijalar jadvali (proyektorga chiqarish uchun qulay) |
| `/duel` | Hamma | Duellar ro‘yxati va duel sahifasi |
| `/admin` | Admin | Musobaqa, fan, savol, kuzatuv, duel |

## Qoidalar

- Har bir bellashuvda **5 yoki 6 ta savol** (admin belgilaydi), har biriga belgilangan vaqt (standart 20 soniya).
- Ikkala raqibga bir xil savollar beriladi (variantlar tartibi aralashtiriladi). Ko‘proq to‘g‘ri javob bergan g‘olib.
- **G‘alaba +2**, **durang +1**, **mag‘lubiyat 0**, **ketma-ket har 3 g‘alaba uchun +1 bonus** (3 g‘alaba = 2+2+2+1 = 7 ball).
- Bellashuv tugagach 5 soniyadan so‘ng tizim avtomatik yangi raqib topadi. Imkon qadar har safar boshqa raqib tanlanadi (kam uchrashganlar ustuvor).
- Bellashuv o‘rtasida sahifa yopilsa yoki internet uzilib 12 soniyada qaytmasa — o‘sha bellashuv **hisobga olinmaydi**.
- Musobaqa vaqti tugagach yangi bellashuv boshlanmaydi; tugashdan oldin boshlangan bellashuvlar oxirigacha o‘ynaladi va hisobga olinadi.

### Duel
- Faqat ikki ishtirokchi, **5 ta savol**.
- G‘olib — ko‘proq to‘g‘ri javob bergan; teng bo‘lsa — **jami javob vaqti kamroq** bo‘lgan.
- Duel umumiy ballarga ta’sir qilmaydi, faqat teng ballilar orasidagi o‘rinni belgilaydi (jadvalda “duel g‘olibi” belgisi chiqadi va u yuqoriga ko‘tariladi).

## Admin uchun qisqa yo‘riqnoma

1. `/admin` ga kiring (parol: `ADMIN_PASSWORD`).
2. **Fanlar** — kerak bo‘lsa yangi fan qo‘shing. Boshlang‘ich holatda *Matematika* (50 savol) va *Informatika* (50 savol) mavjud.
3. **Savollar** — savolni qo‘lda qo‘shing (matn, 4 variant, to‘g‘ri javob) yoki ko‘plab savolni import qiling:
   ```
   2 + 2 = ?
   A) 3
   *B) 4
   C) 5
   D) 6
   ```
   (savollar orasida bo‘sh qator, to‘g‘ri javob oldida `*`). JSON ham qabul qilinadi: `[{"text":"…","options":["a","b","c","d"],"correct":1}]`.
4. **Musobaqalar** — nomi, fani, sanasi, boshlanish va tugash vaqti, savollar soni (5/6), har bir savol vaqtini kiriting. Ishtirokchilar havolasini nusxalab o‘quvchilarga bering (yoki doskaga yozing).
5. **Kuzatuv va Duel** — real vaqtdagi jadval, faol bellashuvlar, onlayn ishtirokchilar. Ballari teng ishtirokchilar avtomatik guruhlanadi — **“Duel yaratish”** tugmasi bilan duel tuzing. Har bir ishtirokchiga 4 xonali **kod** beriladi: ular `/duel` sahifasini ochib kodni kiritadi va “Tayyorman” bosadi.
6. Natijalarni **CSV** (Excel’da ochiladi) ko‘rinishida yuklab olish mumkin.

Qo‘shimcha tugmalar: *Hozir boshlash*, *Yakunlash*, *Natijalarni tozalash* (sinovdan keyin), ishtirokchini chiqarish (✕).

## Xavfsizlik haqida

- To‘g‘ri javob brauzerga **javob berilgandan keyingina** yuboriladi — sahifa kodidan javobni topib bo‘lmaydi. Javob vaqti server tomonida o‘lchanadi.
- Shunga qaramay, bellashuvni bir xonada, nazorat ostida o‘tkazish tavsiya etiladi (telefon, boshqa oynalar).
- Ishtirokchi ma’lumoti brauzerda saqlanadi: sahifa yangilansa ham davom etadi. Boshqa kompyuterdan kira olmaydi (bir xil ism rad etiladi).

## Tuzilma

```
arena/
├── server.js            HTTP server, API, statik fayllar
├── lib/
│   ├── engine.js        juftlash, bellashuv, ball hisoblash, duel, 1v1 + Elo, bot, real vaqt (SSE)
│   ├── users.js         foydalanuvchilar, Telegram initData tekshiruvi, reyting
│   ├── practice.js      mustaqil testlar
│   ├── tournament.js    pley-off turnir (jadval, bye, g'olibni o'tkazish)
│   ├── telegram.js      Telegram bot: /start → Mini App tugmasi, yangilanishlarni qabul qilish
│   ├── botadmin.js      Telegram admin paneli: adminlar, hisobot, savol/turnir/arena boshqaruvi
│   ├── questions.js     savollarni tekshirish va matndan import
│   ├── adminauth.js     veb admin sessiyalari
│   ├── events.js        modullar orasidagi hodisalar
│   ├── store.js         JSON faylga saqlash (data/db.json)
│   └── seed-data.js     boshlang‘ich 100 ta savol
├── public/              frontend (HTML, CSS, JS)
├── render.yaml          Render.com uchun tayyor sozlama (Blueprint)
├── test/simulate.js     avtomatik sinov (arena, duel, 1v1, testlar, turnir, Telegram imzosi): npm test
├── test/bot.js          Telegram admin botining sinovi (soxta Telegram API bilan)
└── data/db.json         ma’lumotlar (birinchi ishga tushganda yaratiladi)
```

Zaxira nusxa: `data/db.json` faylini nusxalab qo‘ying. Hammasini boshidan boshlash: serverni to‘xtatib `data/` papkasini o‘chiring.

Real vaqt uchun Server-Sent Events ishlatiladi — 30+ ishtirokchi uchun bitta oddiy kompyuter yetarli.
