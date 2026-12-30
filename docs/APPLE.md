# Apple hedefleri ve yardımcı bağlantılar

## Xcode

Bu Windows ortamında Swift ve Xcode yoktu. SwiftUI, Paylaş uzantısı, XcodeGen yapılandırması ve BridgeKit kaynakları derleme bekliyor. Simülatör ve gerçek cihaz kanıtı henüz yok. Hedef iOS ve iPadOS 17+. Mac üzerinde Xcode, XcodeGen ve ilk Swift Package Manager çözümlemesi gerekir.

```bash
cd apps/apple
cp Signing.example.yml Signing.yml
# Signing.yml içinde kendi DEVELOPMENT_TEAM ve BRIDGE_PREFIX değerlerini ayarla
xcodegen generate
xcodebuild -list -project Bridge.xcodeproj
xcodebuild -project Bridge.xcodeproj -scheme Bridge -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build-for-testing
xcrun simctl list devices available
# Kurulu simülatörün kimliğine göre değiştir
xcodebuild -project Bridge.xcodeproj -scheme Bridge -destination "platform=iOS Simulator,id=$SIMULATOR_UDID" test
open Bridge.xcodeproj
```

İki hedefin Signing & Capabilities alanlarında aynı takım ve group.<BRIDGE_PREFIX> App Group değerini seç. Ana uygulama <BRIDGE_PREFIX>, uzantı <BRIDGE_PREFIX>.share kimliğini kullanır. Gerçek ayarları kaynak denetimine dahil etme. Scheme Bridge ve test hedefi BridgeTests. Bağımlılıklar swift-certificates, swift-asn1 ve swift-crypto. Çözümleme sonrası Package.resolved kaydını denetle.

Ana uygulamayı ön planda aç. Masaüstü 127.0.0.1 yerine özel ağ adresinden başlatılmış olmalı. Cihazlar sekmesinde QR tara veya daveti yapıştır. İlk bağlantıda yerel ağ erişimi isteğini incele. Kamera izni QR, fotoğraf ve tarama için gereklidir. Kamera reddedilirse elle eşleştirme ve fotoğraf seçici kullanılabilir. İzinleri Ayarlar → Gizlilik ve Güvenlik bölümünden kontrol et. Bonjour servis kaydı _bridge-local._tcp. Ana uygulama tarafında QR ve elle bağlantı bulunur. Apple Bonjour tarayıcısı tamamlanmadı.

İki hedef için Keychain Sharing altında aynı $(AppIdentifierPrefix)$(BRIDGE_PREFIX).shared erişim grubunu yapılandır. Ana uygulamada ilk eşleştirmeyi ve yerel ağ iznini tamamla. Uzantı önceden verilmiş izne ve ortak kimliğe dayanır.

Fotoğraflar veya Dosyalar → Paylaş → Daha Fazla → BridgeShare. Paylaşım dosya veya pano sırasına alınır. Son hedefi kontrol edip Gönder düğmesine bas. Uzantı 16 saniyede işlemi tamamlayamazsa ana uygulamada aynı kuyruk kaydını yeniden gönder. Masaüstünde Pano iznini aç, isteği kabul et ve Panoya kopyala düğmesine bas. Bu akış otomatik pano yazmaz. Büyük görselleri ve çok sayfalı taramaları fiziksel cihazda bellek sınırlarıyla dene. Özgün fotoğraf konum bilgisi içerebilir. Dönüştürme ve metadata temizliği cihaz üzerinde doğrulanmadı. Arka planda teslim garantisi yok.

## Web ve Kestirmeler

Bu yardımcı yollar yerel istemcilerden bağımsızdır. Kullanıcının yönettiği DNS’teki bir ad özel IPv4 adresine çözülmeli. O ad için zinciri geçerli, cihazın zaten güvendiği, süresi dolmamış bir TLS sertifikası ve karşılık gelen anahtar gerekir. Güvenlik uyarısı çıkarsa dur. Özel IP’ye kendinden imzalı sertifika vermek yeterli değildir. Güven sağlanamıyorsa yerel uygulamayı veya ikinci masaüstünü kullan. Örnekteki yollar ve adlar yer tutucudur.

```powershell
$env:BRIDGE_WEB_HOST='bridge.example.org'
$env:BRIDGE_WEB_CERT='C:\certs\fullchain.pem'
$env:BRIDGE_WEB_KEY='C:\certs\private.pem'
$env:BRIDGE_WEB_TRUSTED='yes'
npm.cmd start -- 192.168.1.25
```

BRIDGE_WEB_TRUSTED yalnızca kullanıcı güveni kurduğunda kullanılmalıdır. Sunucu sertifika adını ve tarihlerini denetler. Safari’nin güven deposunu uzaktan doğrulayamaz. Safari’de `https://bridge.example.org:47362/` adresini aç. Sertifika uyarısı olmamalı. Ayarlar → Web ile üretilen tek kullanımlık kodu gir. Bir dosya gönder. Geri yönde masaüstündeki teslim edilmiş dosyanın Web düğmesi yalnızca o dosyanın indirilmesi için kod üretir. Gönderim sınırı 32 MiB. İki dakika, tek kullanım ve her defasında tek kapsam geçerlidir.

### Kestirmeler eylem sırası

1. Yeni kestirme aç. Ayrıntılar bölümünde Paylaşım Sayfasında Göster seçeneğini aç. Görüntüler, dosyalar, metin ve URL girdilerini seç.
2. Listeden Öğe Al ile ilk girdiyi seç. Türü Al ile kontrol et. Metin veya URL için Girdiden Metin Al, ardından Adı Ayarla ile Bridge.txt olarak adlandır. Fotoğraflarda Görüntüyü Dönüştür ile JPEG oluştur. Dosya girdisini olduğu gibi tut. Sonucu İçerik değişkenine ata.
3. Masaüstünde Ayarlar → Kestirme ile kod üret. Kestirmede Girdi İste eylemiyle metin olarak bu kısa ömürlü kodu al. Kodu URL’ye, kalıcı metin eylemine veya günlüğe ekleme.
4. URL eylemine `https://bridge.example.org:47362/upload` yaz. URL’nin İçeriğini Al eyleminde yöntemi POST, istek gövdesini Dosya, dosyayı İçerik seç. Authorization başlığında Bearer sözcüğünden sonra boşluk ve kod değişkenini kullan. X-Name başlığını URL kodlanmış dosya adıyla doldur. Content-Type application/octet-stream olsun.
5. Yanıttan Sözlük Değeri Al ile saved değerini oku. Yalnızca true ise Kaydedildi göster. Diğer durumlarda kodu ve ağı kontrol et. İptal için Ayarlar → İptal veya yeni kod üret. Bu kod dosya indirme, izleme ve giriş izni vermez.

```http
POST /upload HTTP/1.1
Host: bridge.example.org:47362
Authorization: Bearer <tek-kullanimlik-kod>
X-Name: Deney%206.pdf
Content-Type: application/octet-stream
Content-Length: <bayt-sayisi>

<dosya baytlari>
```

Windows üzerinde geçici bir CA ile HTTPS ağ testi geçti. Kestirmeler uygulamasının gönderdiği gerçek başlıklar ve Safari davranışı henüz sınanmadı.

[Apple yerel ağ izinleri](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy) ve [VisionKit belge kamerası](https://developer.apple.com/documentation/visionkit/vndocumentcameraviewcontroller) cihaz testlerinin başvuru noktalarıdır.

## Seçilen klasöre alma

Masaüstünde eşin klasör iznini aç, kaynak klasörü seç ve kaydet. iOS’ta Gönder sekmesinde aynı cihazı seçip Klasörden al ekranına gir. Hedef klasörü seç. Ekran açılışında ve ön plana dönüşte önizlemeyi kontrol et. Kabulden önce dosyalar yazılmamalı. Aynı adla farklı içerik varsa mevcut dosya korunmalı ve yeni ad ekranda görünmeli.

Uygulama, [Apple klasör erişimi](https://developer.apple.com/documentation/uikit/providing-access-to-directories) akışındaki erişim kapsamlı URL’yi yer imi olarak saklar. Erişim sırasında NSFileCoordinator kullanır ve işlem sonunda erişimi bırakır. İzni kaldırıp yeniden açınca yeniden seçim istenmelidir. Kapsam masaüstünden mobil klasöre tek yönlü alımdır. Bu akış ve Swift testleri Xcode doğrulaması bekliyor.

## Gönderim ve kumanda denemesi

XcodeGen ile projeyi yeniden üret. Uygulamada ve Paylaş uzantısında Türkçe ve İngilizce metinleri ayrı ayrı kontrol et. iPad’de Gönder sekmesinde geniş alanda cihaz listesini, dar alanda hedef menüsünü dene. Hedef değiştiğinde eski isteklerin kaybolduğunu ve gönderim tamamlanmadan hedefin değiştirilemediğini doğrula.

1. Windows’ta yalnızca sunum izni ver. Tek bir PowerPoint gösterisiyle başlatma, ileri, geri, süre, titreşim ve karartmayı dene. Başka bir pencereye geçince komut reddedilmeli.
2. Medya iznini ayrıca ver. Oynatıcıyı yenile, desteklenen komutları ve ses düzeyi okumasını kontrol et.
3. Geçici bir Not Defteri belgesinde giriş isteğini masaüstünden onayla. Tek parmakla hareketi, iki parmakla kaydırmayı ve sağ tıklamayı dene. Uygulamadan ayrıldığında oturumun durduğunu doğrula.

Bu adımlar fiziksel cihazda henüz çalıştırılmadı.
