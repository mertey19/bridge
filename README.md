<p align="center">
  <img src="apps/desktop/src-tauri/icons/icon.png" width="78" alt="Bridge" />
</p>

<h1 align="center">Bridge</h1>
<p align="center">Aynı ağdaki cihazların arasında dosya, metin ve bağlantı paylaş.</p>
<p align="center">
  <a href="#windows">Windows</a> ·
  <a href="#development">Geliştirme</a> ·
  <a href="docs/APPLE.md">iPhone ve iPad</a> ·
  <a href="docs/VERIFICATION.md">Testler</a> ·
  <a href="LICENSE">MIT</a>
</p>

Bridge, dosyaları eşleştirdiğin cihazlar arasında doğrudan taşır. Hesap açman veya dosyanı bir sunucuya yüklemen gerekmez. Bağlantı koparsa alıcı son kaydedilen konumu bildirir. Aktarım oradan devam eder ve iki uçtaki SHA-256 özetleri karşılaştırılır.

![Windows’ta teslim edilen PDF ve karşı cihaza gönderilen metin](docs/images/bridge.png)

<details>
<summary>İlk açılış, koyu tema, kumanda ve klasör önizlemesi</summary>

| İlk cihazı bağlama | Koyu tema |
| --- | --- |
| ![İlk açılış](docs/images/pairing.png) | ![Koyu temada dosya aktarımı](docs/images/dark.png) |
| **Sunum kumandası** | **Eşitlemeden önce değişen dosyalar** |
| ![Sunum kumandası](docs/images/remote.png) | ![Klasör önizlemesi](docs/images/folder.png) |

[Genişliği 375 piksel olan tarayıcı görünümü](docs/images/narrow.png)

</details>

**1.0 alfa** · Windows x64 üzerinde iki yerel eşle sınandı. macOS, iPhone ve iPad için kaynaklar mevcut. Apple derlemeleri ve farklı fiziksel cihazlar arasındaki kullanım henüz doğrulanmadı. Denemeler için yedekli dosyalar kullan.

<a id="windows"></a>
## Windows’ta ilk beş dakika

**Taşınabilir paketle** `Bridge-Tauri-Windows-x64.zip` arşivini boş bir klasöre çıkar. `bridge.exe` ile yanındaki `runtime` klasörünü birlikte tut. WebView2 Runtime gerekir. Node.js paket içindedir. NSIS kurulumunun adı `Bridge-Tauri-Setup-x64-unsigned.exe`. Her iki paket de imzasızdır. Derleme çıktıları kaynak deposunda tutulmaz.

**Kaynaktan hızlı deneme** için Node.js 24.12 veya üstü, npm ve güncel bir tarayıcı yeterli. Aşağıdaki komutlar yerel tarayıcı arayüzünü açmak için bir adres ve tek kullanımlık kod üretir. Windows pano ve giriş yardımcılarını derlemek için ayrıca `npm.cmd run package` çalıştır.

```powershell
git clone https://github.com/mertey19/bridge.git
cd bridge
npm.cmd ci --no-fund --no-audit
npm.cmd run build
npm.cmd start
```

### İki cihazı bağla

1. İlk açılışta Bridge yalnızca kendi bilgisayarını dinler. Tauri’de **Ayarlar** bölümünden özel ağ adresini seç, **Tam çıkış** yap ve tekrar aç. Tarayıcı sürümünde adresleri `node apps/desktop/server.mjs --addresses` ile listele. Kendi adresinle örneğin `npm.cmd start -- 192.168.1.25` çalıştır.
2. **İlk cihazını bağla** ile iki dakika geçerli bir davet oluştur. Karşı cihazda QR kodu tara veya **Elle bağlan** alanına daveti yapıştır. Yerel oturum kodunu paylaşma.
3. Adı ve sertifika parmak izini karşılaştırıp isteği onayla. İlk yetki yalnızca dosya teklifidir. Pano, bağlantı, klasör ve kumanda izinleri ayrı ayrı açılır.
4. Bir veya daha fazla dosyayı bırak, alıcıda **Kabul et** seç ve **Gelenler** klasörünü kontrol et. Bağlantıyı sonlandırmak için **İzinler → Cihazı unut** kullan.

Bağlantı kurulamıyorsa iki cihazın da aynı özel ağda olduğuna bak. Wi-Fi istemci yalıtımı veya güvenlik duvarı `47361/TCP` erişimini engelleyebilir. Bridge otomatik güvenlik duvarı kuralı eklemez.

### Sunum ve medya

Hedef bilgisayarda **İzinler** içinden **Sunum** veya **Medya** erişimini aç. Gönderen masaüstünde bağlantı yenilendiğinde cihaz kartındaki **Kumanda** düğmesi görünür. PowerPoint’te tek bir sunum aç. Gösteri sırasında başka bir pencereye geçilirse Bridge slayt komutunu reddeder. **Karart** ile slaytı gizle, **Göster** ile geri getir. **Durumu yenile** sunum adını ve varsa slayt numarasını getirir. Medya sekmesindeki **Ses düzeyi** mevcut ayarı değiştirmeden okur.

### Neler çalışıyor?

| Özellik | Windows’ta doğrulanan kapsam |
| --- | --- |
| Dosyalar | Çift yönlü PDF, yarıda kesilen 1 GiB aktarım, çakışan adlar ve erişim iptali |
| Pano ve bağlantılar | Türkçe metin ve PNG aktarımı, URL doğrulama, kopyalama için ayrı onay |
| Klasörler | Alt klasörler, yön seçimi, değişiklik önizlemesi, çakışan kopyalar ve geri alma |
| Kumanda | PowerPoint slayt geçişi, karartma, odak kontrolü, medya duraklatma ve sürdürme |
| İzleme | CPU, bellek, disk ve desteklenen Windows GPU sayaçları |

Klasörlerde silme yayılımı kapalı başlar. İki yönlü kullanımda her uç kendi önizlemesini onaylar. Windows’ta PowerPoint ve yalıtılmış Chrome oynatıcısı TLS üzerinden sınandı. Word veya Paint’e gerçek yapıştırma henüz doğrulanmadı. [On özelliğin platform bazlı kaydı](docs/VERIFICATION.md) kapsamı ayrıntılandırır.

<a id="development"></a>
## Geliştirme

Rust ve Tauri pencereyi, tepsiyi, dosya seçiciyi ve izin verilen arayüz komutlarını yönetir. Yerel Node.js hizmeti TLS bağlantılarını, aktarım kuyruğunu ve SQLite veritabanını tutar. React arayüzü hem WebView2 içinde hem de yerel tarayıcıda çalışır.

| Dizin | İçerik |
| --- | --- |
| [apps/desktop](apps/desktop) | React, TypeScript ve Tauri 2 |
| [apps/apple](apps/apple) | SwiftUI, BridgeKit, Paylaş uzantısı ve XcodeGen |
| [apps/web](apps/web) | Güvenilen HTTPS üzerinden sınırlı web paylaşımı |
| [crates](crates) | Dosya güvenliği, eşitleme, platform işlemleri ve taşıma |
| [protocol](protocol) | Protokol sınırları ve ortak mesaj örneği |
| [tests](tests) | İki süreç, arayüz, paket ve işletim sistemi sınamaları |

### Windows x64 derlemesi

Node.js 24.18.0, Rust stable MSVC, rustfmt, Clippy, Visual Studio C++ Build Tools, Windows SDK, .NET Framework x64 C# derleyicisi ve WebView2 kullanıldı. Arayüz testleri için Chrome gerekir. Farklı bir kurulumda `BRIDGE_BROWSER` değişkenini ayarla.

```powershell
npm.cmd ci --no-fund --no-audit
npm.cmd run test:peers
.\scripts\verify.ps1 -Native -Large
npm.cmd run test:native
node --test tests/control.e2e.mjs
node --test tests/media.e2e.mjs
.\scripts\test-clipboard.ps1 -Memory
.\target\release\bridge.exe
```

PowerPoint kurulu bir bilgisayarda tüm sunumları kapattıktan sonra `powershell.exe -NoProfile -STA -File scripts/test-presentation.ps1 -FocusTimeoutSeconds 75` çalıştır. Test üç geçici slayt oluşturur. Windows odak geçişine izin vermezse günlükte adı geçen test penceresini öne getir. Çalışan bir sunum varsa test işlem yapmadan durur.

`-Large` testi için en az 3 GiB boş alan ayır. Testler ayrı kimlik ve geçici klasör kullanır. Paketlemeden önce uygulamada **Tam çıkış** yap.

```powershell
npm.cmd run native:build
node scripts/native.mjs --portable
node scripts/release.mjs
```

Kurulum çıktısı `target/release/bundle/nsis` içinde oluşur. `out/RELEASE.json` paket adlarını, bayt boyutlarını ve SHA-256 özetlerini listeler. `Bridge-Windows-x64.zip` ayrı bir tarayıcı paketidir ve sistemde Node.js gerektirir.

### macOS ve Apple istemcileri

Mac üzerinde Node.js, Chrome ve Keychain gerekir. Yerel kabuk için Rust ile Xcode, mobil hedefler için XcodeGen de gerekir. İlk çalıştırmada Keychain erişimi istenebilir.

```bash
npm ci --no-fund --no-audit
npm run test:peers
npm run build
npm start
# Hizmeti durdurduktan sonra
bash scripts/verify.sh --native
(cd apps/desktop && npx --no-install tauri build)
```

macOS paketinde Node.js erişimini ayrıca doğrula. Uygulama imzalama, App Group, kamera, yerel ağ, Safari ve Kestirmeler için [Apple kurulum rehberini](docs/APPLE.md) izle.

## Güvenlik ve lisans

Eşleştirme davetini gizli tut. Yerel veriler Windows’ta `%LOCALAPPDATA%\BridgeLocal` altında saklanır. Programı kaldırmak için önce **Tam çıkış** yap. NSIS kurulumu Windows’un yüklü uygulamalar listesinden kaldırılabilir. Taşınabilir paketin program klasörü kullanıcı verilerinden ayrıdır.

[Güvenlik modeli](docs/SECURITY.md) · [Protokol](docs/PROTOCOL.md) · [Doğrulama](docs/VERIFICATION.md) · [MIT lisansı](LICENSE) · [Bağımlılıklar](docs/THIRD_PARTY.md)
