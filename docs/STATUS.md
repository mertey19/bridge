# Bridge 1.0 alfa

Windows x64 üzerinde Rust/Tauri masaüstü uygulaması, tarayıcı arayüzü ve Node.js yerel hizmeti çalışıyor. İlk eşleştirmeden cihazı unutmaya kadar doğrulanan akışlar [test kaydında](VERIFICATION.md). İki ayrı kimlik aynı bilgisayardaki IPv4 loopback üzerinden haberleşti.

## Aktarım ve kurtarma

İlk büyük dosya testi 180 saniyelik sınıra takıldı. Sınırı değiştirmeden, iki uç destekliyorsa tek istekte 4 MiB taşıyacak şekilde aktarım güncellendi. Eski istemciler 256 KiB kullanmaya devam ediyor. Son 1 GiB koşusunda alıcı 512 MiB konumunda sonlandırıldı. Alıcı yeniden başladığında kalan 512 MiB gönderildi. Kaynak ve hedef dosya özetleri aynı çıktı.

Klasör karşılaştırması ortak sürümü içerik özetinden tanır. Yerel dosya izleyicisi değişiklik bildirir. İki dakikalık kontrol kaçırılan bildirimleri telafi eder. Yazma için önizleme ve onay gerekir. Her iki uçta değişiklik varsa ayrı kopya oluşturulur. Silme yayılımı varsayılan olarak kapalıdır.

## Platform sınırları

- Windows giriş yardımcısı yalnızca onaylı oturumda ön plandaki Not Defteri ile sınırlı. Deneyde gerçek giriş gönderilmedi. Bağlantı kaybı ve izin iptali doğrulandı.
- Özel Windows pano oturumu oluşturulamadı. Unicode metin ve PNG biçimleri bellek içinde sınandı. Paint ve Word’e yapıştırma doğrulanmadı.
- PowerPoint denemesinde ön plan denetimi komutu durdurdu. Gerçek slayt geçişi açık bir kabul testidir. Medya oynatıcısına müdahale edilmedi.
- Mobil klasör alımı için erişim kapsamı, önizleme ve ayrı kopya desteği kaynakta var. iOS üzerinden çift yönlü klasör eşitleme ve arka plan görevleri eksik.
- macOS, iOS ve iPadOS derlemeleri için Mac ve Xcode gerekli. Fiziksel ağ, uyku, IP değişimi ve imzalı dağıtım sınanmadı.

İmzasız Windows kurulum ve taşınabilir paketleri yerel olarak üretildi. Paketler, ham test günlükleri, geçici profiller ve imzalama bilgileri kaynak deposunun dışında tutulur.
