# Bridge v1

[Protokol sabitleri](../protocol/v1.json) ve [ortak dosya örneği](../protocol/offer.json) makine tarafından okunabilir. Ağ kodu crates/transport içinde, Swift eşleniği BridgeKit içindedir. Masaüstü uygulaması aynı Node ağ hizmetini kullanır. Rust kabuğu uygulama komutlarını ayrı bir loopback oturumu üzerinden bu hizmete iletir.

## Taşıma

Seçilen IPv4 arabiriminde 47361/TCP varsayılandır. Tüm yerel istekler karşılıklı sertifika sunumlu TLS 1.3 içinde POST /v1/ altındadır. Denetim gövdesi en fazla 16 KiB UTF-8 JSON ve v=1 gerektirir. Temel parça 262.144 bayt. Masaüstleri offer yanıtında anlaşırsa chunk yüklemesinde 4.194.304 bayta kadar veri taşıyabilir. Eski ve mobil istemciler temel boyutu kullanır. Dosya üst sınırı 16 GiB. Bir eşin kimliğini doğrulanmış TLS soketi belirler. İşlem kimliği UUID v4, zaman Unix milisaniyesi, özet küçük harfli SHA-256 hex. Genel bir WebSocket oturumu yoktur. Kısa HTTPS isteklerinde aktarım id, girişte ayrıca session kullanılır. Bellekteki son görülme zamanı 10,5 saniye geçince masaüstü çevrimdışı gösterir.

| Yol | Talep ve sonuç |
| --- | --- |
| pair | Davetin pin değeriyle TLS doğrulandıktan sonra v, token, name ve dinleyen masaüstleri için port. Sunucuda onay gerekir. |
| hello | Ad, izin listesi, parça sınırı ve paylaşan tarafta değişim belirteci folderChange. |
| offer | İşlem id, dosya name, kind, size ve sha. Durum ve kalıcı offset döner. Aynı işin aynı özetle tekrar sunumu yeni dosya oluşturmaz. |
| chunk/{id}/{offset} | Ham ikili gövde. Alıcı kayıtlı konum dışındaki veriyi reddeder. Boş dosya için sıfır baytlık tek parça gönderilir. |
| cancel/{id}, decline/{id} | Devam eden işten vazgeçme veya telefonun geri çevirmesi. |
| poll | Telefon bağlantısı üzerinden o eşin bekleyen önerilerini döndürür. |
| read/{id} | Telefon JSON offset ile ikili parçayı çeker. |
| receipt/{id} | Alıcı kaydı tamamladıktan sonra size ve sha bildirir. Karşı uç kendi kaydını doğru bildirmekle yükümlüdür. |
| manifest, block | Yetkili eşitleme dizinindeki dosyaların SHA-256 listesi ve paylaşım sürümü share ile göreli yoldan blok okuma. En çok 256 dosya, 16 yol bileşeni ve yol başına 512 UTF-8 bayt. Önizleme ve onay arasında liste tekrar okunur. |
| media, presentation | İşlem id, at, op. Tanımlanmış oynatıcı veya sunum eylemi. Medya komutlarında isteğe bağlı player değeri önceki yanıttaki hedefi belirtir. Sunum yanıtı name, slide, running ve black alanlarını verebilir. Bilinmeyen konum null kalır. |
| input | request işlem id değeri onaydan sonra session olur. Her istekte yeni id, at, op ve gerekiyorsa x, y veya text gönderilir. |
| monitor | İzinli istemciye örnekleme zamanı, kaynaklar, CPU, RAM, disk ve varsa Windows GPU motoru. Eksik ölçüm null. |

```json
{"v":1,"id":"ae4185cd-7098-4965-ad35-b2566a9f2ef2","kind":"file","name":"Ölçü 📑.pdf","size":0,"sha":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}
```

Önce pending, yerel kabulden sonra receiving, son parçayla verifying ve publishing, son olarak done görülür. Kaydı tamamlanmadan teslim onayı yoktur. Kullanıcı duraklatırsa paused, reddederse denied, iptalde cancelled görülür. Aynı id farklı içerikle tekrar kullanılamaz. Etkileşim komutlarının saat sapması 3 saniyeyi aşamaz. Yinelenen id için kısa süreli ret önbelleği bulunur. Otomatik tekrar yalnızca aktarım isteklerinde kullanılır.

## Hatalar

| Kod | Anlamı |
| --- | --- |
| VERSION | Desteklenmeyen sürüm veya yol |
| IDENTITY | Eşin sertifikası doğrulanamadı |
| INVITE, EXPIRED | Geçersiz, kullanılmış veya süresi geçmiş davet ya da işlem |
| DENIED | Eş, yetki, oturum veya onay geçersiz |
| INVALID, TOO_LARGE | Geçersiz mesaj ya da boyut |
| BUSY | Eşzamanlılık veya kuyruk sınırı |
| INTEGRITY, OFFSET | Boyut, özet veya devam konumu uyuşmazlığı |
| SPACE | Yazma alanı yetersiz |
| CANCELLED, CONFLICT | İptal veya güncel durum uyuşmazlığı |
| FOCUS | Sunum ön planda değil |
| NO_TARGET | Denetlenebilir sunum veya oynatıcı yok |
| UNSUPPORTED | Hedef bu eylemi desteklemiyor |
| OFFLINE, UNAVAILABLE | Bağlantı ya da platform işlevi kullanılamıyor |

Ayrıntılı hatada gövde örneği `{"v":1,"error":"DENIED"}`. HTTP durum kodu tek başına teslim kanıtı değildir. Safari ve Kestirmeler uçları 47362 portunda ayrı kimlik doğrulaması kullanır. [Kurulum adımları](APPLE.md) bu kapsamı tanımlar.
