# Bridge 1.0 alfa

Windows x64 üzerinde Rust/Tauri masaüstü uygulaması, tarayıcı arayüzü ve Node.js yerel hizmeti çalışıyor. İlk eşleştirmeden cihazı unutmaya kadar doğrulanan akışlar [test kaydında](VERIFICATION.md). İki ayrı kimlik aynı bilgisayardaki IPv4 loopback üzerinden haberleşti.

## Son Windows koşusu

- `scripts/verify.ps1 -Large -Native` ile TypeScript, ESLint, üretim paketi, Rust biçimi, Clippy, testler ve release derlemesi geçti. Ardından taşınabilir ZIP’ten açılan `bridge.exe` iki yönlü TLS aktarımını, klasör önizlemesini, kumanda izinlerinin değişimini ve tam çıkışı tamamladı. [Windows koşusu](checks/windows.txt).
- [Cihazlar](images/bridge.png) ekranında hedef, yetkiler, dosya bırakma alanı ve geçmiş birlikte görünüyor. `apps/desktop/src` altında çizimler, açık ve koyu tema, dar pencere düzeni, aktarım araması ve yön filtresi yer alıyor.
- `crates/platform/Presentation.cs` PowerPoint’e COM üzerinden erişiyor. `scripts/test-presentation.ps1` gerçek gösteride 1 → 2 → 1, karartma, geri açma, editör odağında ret ve çıkışı doğruladı. Ön plan kısıtı nedeniyle test sunusu başlangıçta elle öne getirildi.
- `tests/media.e2e.mjs` yalıtılmış bir Chrome oynatıcısının duraklatılıp sürdürülmesini ve aynı komutun ikinci kez yürütülmemesini doğruladı. Ses düzeyi ve sessiz durumu okundu. Sistem sesi değiştirilmedi.

## Aktarım ve kurtarma

İlk büyük dosya testi 180 saniyelik sınıra takıldı. Sınırı değiştirmeden, iki uç destekliyorsa tek istekte 4 MiB taşıyacak şekilde aktarım güncellendi. Eski istemciler 256 KiB kullanmaya devam ediyor. Son 1 GiB koşusunda alıcı 512 MiB konumunda sonlandırıldı. Alıcı yeniden başladığında kalan 512 MiB gönderildi. Kaynak ve hedef dosya özetleri aynı çıktı.

Klasör karşılaştırması ortak sürümü içerik özetinden tanır. Yerel dosya izleyicisi değişiklik bildirir. İki dakikalık kontrol kaçırılan bildirimleri telafi eder. Yazma için önizleme ve onay gerekir. Her iki uçta değişiklik varsa ayrı kopya oluşturulur. Silme yayılımı varsayılan olarak kapalıdır.

## Platform sınırları

- Windows giriş yardımcısı yalnızca onaylı oturumda ön plandaki Not Defteri ile sınırlı. Deneyde gerçek giriş gönderilmedi. Bağlantı kaybı ve izin iptali doğrulandı.
- Özel Windows pano oturumu oluşturulamadı. Unicode metin ve PNG biçimleri bellek içinde sınandı. Paint ve Word’e yapıştırma doğrulanmadı.
- `scripts/test-clipboard.ps1` özel istasyon oluşturulurken Windows erişim hatası 5 veriyor. Sonraki adım, ayrı bir Windows test hesabında gerçek uygulamalara yapıştırmayı doğrulamak.
- Apple kaynaklarında `Bridge.swift`, `Remote.swift` ve `TouchSurface.swift` ile hedef seçimi, iPad liste görünümü ve iki parmakla kaydırma eklendi. Türkçe ve İngilizce kaynakları karşılaştıran test geçti. Swift derlemesi ve dokunma davranışı doğrulanmadı.
- Mobil klasör alımı için erişim kapsamı, önizleme ve ayrı kopya desteği kaynakta var. iOS üzerinden çift yönlü klasör eşitleme ve arka plan görevleri eksik.
- macOS, iOS ve iPadOS derlemeleri için Mac ve Xcode gerekli. Fiziksel ağ, uyku, IP değişimi ve imzalı dağıtım sınanmadı.

İmzasız Windows kurulum ve taşınabilir paketleri yerel olarak üretildi. Paketler, ham test günlükleri, geçici profiller ve imzalama bilgileri kaynak deposunun dışında tutulur.
