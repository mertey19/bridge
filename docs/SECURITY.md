# Güvenlik ve veri yaşam döngüsü

Bu bir alfa sürümüdür. Sadece denetlediğin özel ağ ve test içerikleriyle kullan. Üretim güvenlik incelemesi ve gerçek cihaz testleri tamamlanmadı.

## Kimlik ve bağlantı

Masaüstü her veri dizini için ayrı EC sertifikası üretir. Windows özel anahtarı DPAPI CurrentUser ile mühürler. macOS kaynakları security ve Keychain kullanır. Apple mobil istemcisi anahtar ve sertifikayı iki hedefin paylaştığı Keychain grubuna ekler. Anahtar rotasyonu otomatik değildir. Kimlik dosyası kaybolursa iki cihazda da eski eş kaydını kaldırıp yeniden eşleştir.

Yerel uygulamaların HTTPS uçları TLS 1.3 kullanır. Kendinden imzalı kimlikler için sistem CA zinciri yerine uç sertifikanın SHA-256 özeti doğrulanır. Node tarafında HTTP verisi gönderilmeden önce sunucu parmak izi ve tarih denetlenir. Sunucu TLS istemci sertifikasını ister ve HTTP yetkisini soketteki geçerli sertifika parmak izinden alır. İstemcinin bildirdiği ad yalnızca etikettir. mDNS hiçbir izin vermez. QR 256 bit rastgele davet taşır, yalnızca 120 saniye geçerlidir. İlk geçerli istekte beklemeye alınır ve tekrar kullanılamaz. Ekranda cihazı ve parmak izini karşılaştırmadan onaylama. İptal veya zaman aşımı yeni bir davet gerektirir.

Varsayılan arabirim 127.0.0.1. Özel IPv4 ve bağlantı yerel adresleri kullanıcının seçimine bağlıdır. IPv6, genel IP ve otomatik port yönlendirme yok. Bonjour etkinse seçilen arabirimden bir kısa kimlik, adres, sürüm ve port yayınlar. Eşlerin tekrar bağlanması kayıtlı IP adresine dayanır. IP değişiminde keşif kaydı otomatik olarak yetkili hedefe dönüşmez.

## İzinler

| İzin | Sağladığı erişim | Sınır |
| --- | --- | --- |
| Dosya | Yeni dosya önerisi ve onaylanan aktarım | Otomatik kabul varsayılan olarak kapalıdır. Yalnızca tek eş ve ekranda gösterilen Gelenler klasörü için açılabilir. Dosya çalıştırılmaz. |
| Pano | PNG veya UTF-8 teslimi | Kullanıcı ayrıca kopyalamayı seçer. Arka planda pano okunmaz. |
| Bağlantı | HTTP ve HTTPS metni | Alan adını inceleyip Aç veya Kopyala seçilir. |
| Klasör | Seçilen klasördeki hariç tutulmayan normal dosyaları ve alt dizinleri listeleme ve okuma | Gizli kişisel klasör seçme. Okumak için ek onay yok. Yazma kararı alıcıdaki önizlemeden sonra verilir. |
| Medya | Oynatma, parça, atlama, durum ve sistem ses denetimleri | Tuş simülasyonu kullanılmaz. Windows oynatıcı bilgisi okunduktan sonra etkin hedef değişirse önceki parçaya bağlı komut reddedilir. |
| Sunum | Etkin PowerPoint veya Keynote hedefi | Windows’ta yalnızca tek PowerPoint süreci ve doğru ön plan penceresi kabul edilir. COM ile doğrudan sunum denetlenir. Başka uygulamaya tuş gönderilmez. |
| İzleme | İstek üzerine CPU, RAM ve disk | Windows GPU Engine sayacı varsa en yoğun motor ölçülür. Sıcaklık yok. |
| Giriş | Windows Not Defteri odaktayken sınırlı giriş | Her oturumda onay, görünür yardımcı, Ctrl+Alt+F12, yaklaşık 3,2 saniyelik bağlantı ve 60 saniyelik hareketsizlik sınırı. |

İzinler eş başına verilir. Uygulama dosya izinlerini hem gönderim hem alım için kullanır. İzin kaldırılınca ilgili bekleyen işler iptal edilir ve izlenen soketler kapatılır. Cihazı unut kaydı siler. Daha önce teslim edilen dosyalar kalır. Karşı uçta bulunan ayrı eş kaydı otomatik silinmez. Her iki uçtan kaldırma için aynı eylemi diğer tarafta da uygula.

## Veri konumları

- Windows’ta %LOCALAPPDATA%\\BridgeLocal, macOS’ta ~/Library/Application Support/BridgeLocal. identity.json mühürlü anahtarı veya Keychain kaydını tanımlar. bridge.sqlite eşleri, yetkileri, dosya adlarını, özetleri, yerel yolları ve devam noktalarını içerir. SQLite ve aktarılan dosyalar uygulama düzeyinde ayrıca şifrelenmez.
- Inbox doğrulanmış dosyaları saklar. Private geçici gönderim kopyaları ve alınan pano veya bağlantı verilerini tutar. Aktif işler yeniden başlatma için kalır. Başarılı gönderim, iptal veya açık kopyalama geçici içeriği temizler. Kullanılmayan alınmış pano ve bağlantı içeriği bir sonraki açılışta temizlenir. Geçmişte dosya adları ve özetleri kalır. Çökme sırasında iş kaydı oluşmadan kalan geçici kopyalar için otomatik temizlik eksiktir.
- Dosya yayımlama aynı birimde sabit bağlantı gerektirir. İsim çakışması numaralı yeni ad üretir. Dosya bağlantılarını ve Windows junction yollarını reddeden denetimler uygulanır. Kötü niyetli yerel süreçlerin aynı anda yol değiştirmesine karşı tam koruma ve tüm reparse türleri doğrulanmadı.
- Eşitleme seçilen dizinde gizli .bridge-undo kayıtları bırakabilir. Son değişim geri alındığında eski içerik ayrı bir adla döner. İki dakikalık karşılaştırma ve izleyici değişiklikleri bildirir. Silme varsayılan olarak kapalıdır. Seçiliyse yalnızca önizleme ve tekrar doğrulamadan sonra ortak sürümü değişmemiş dosya kurtarma alanına taşınır. İzni kaldırmak eşitleme kayıtlarını siler, diskteki yedekleri geri yüklemez.
- Mobilde eş listesi UserDefaults içinde, son seçilen hedef ile kuyruk App Group içinde, alınan dosyalar Documents altındaki işlem dizininde kalır. Anahtar Keychain’dedir.

## Tarayıcı ve kabuk

Yerel tarayıcı arayüzü sadece loopback üzerinden ayrı bir rastgele portta açılır. Host ve POST Origin denetimi, tek kullanımlık terminal kodu ve sekme oturum anahtarı kullanır. Tarayıcıyı kapatmak hizmeti sonlandırmaz. Güvenilmeyen eklentilere sahip bir profili kullanma. Tauri paketinde yerel hizmet paket içindeki Node ile çalışır. Hizmetin geçici erişim bilgisi Rust sürecine özel borudan iletilir. Tauri komutları izinli işlem listesi ile sınırlıdır. [Tauri yetenekleri](https://v2.tauri.app/security/capabilities/) yerel pencereye atanır. Mobil web farklı portta TLS gerektirir. Tarayıcı için Secure, HttpOnly, SameSite=Strict çerezi ve CSRF değeri, Kestirmeler için tek kullanımlık gönderim yetkisi gerekir. Güvenlik duvarı, sistem güven deposu veya yetki düzeyleri değiştirilmez.

## Bilinen sınırlar

Kontrol yardımcısı gerçek kilit ekranı ve kullanıcı girişi sınamalarını geçmeden hassas oturumlarda kullanılmamalıdır. [Windows SendInput](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput) bütünlük düzeyi sınırlamalarına tabidir. Kullanıcı izni alınmış olsa da yükseltilmiş hedeflere müdahale desteği yoktur. Sistem komutları WebView veya uzak eşten alınmaz. Adaptörler sabit seçiciler kullanır. Erişim iptali işletim sistemine daha önce iletilmiş işlemleri geri alamaz. Aynı kullanıcının yerel olarak değiştirebildiği dosyalar ve paketler güven sınırının içindedir.
