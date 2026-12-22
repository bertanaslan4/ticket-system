// Legal texts shown at /legal/:kind. The version and publication date come from the
// legal_documents table (GET /api/public/legal); when a text changes, add a new row in
// server/schema.sql with a new version so users who accepted the old one are asked again.
// These texts are drafts prepared for Bekatos and must be reviewed by a lawyer before use.

export type LegalKind = "terms" | "privacy" | "kvkk" | "marketing";
export type LegalSection = { heading?: string; paragraphs?: string[]; items?: string[] };
export type LegalText = { title: string; intro?: string; sections: LegalSection[] };

const COMPANY =
  "BEKATOS YAZILIM BİLİŞİM TEKNOLOJİ DONANIM İTHALAT VE İHRACAT LİMİTED ŞİRKETİ";
const ADDRESS =
  "Adalet Mahallesi Manas Bulvarı Folkart Kuleleri 47B/2601 Bayraklı/İzmir";
const CONTACT = "info@bekatos.com";
const SERVICE = "Bekatos Ticket (ticket.bekatos.com ve mobil uygulaması)";

export const legalTexts: Record<LegalKind, LegalText> = {
  kvkk: {
    title: "KVKK Aydınlatma Metni",
    intro: `Bu metin, 6698 sayılı Kişisel Verilerin Korunması Kanunu'nun ("KVKK") 10. maddesi uyarınca, ${SERVICE} hizmetini kullanan kişileri kişisel verilerinin işlenmesi hakkında bilgilendirmek amacıyla hazırlanmıştır.`,
    sections: [
      {
        heading: "1. Veri sorumlusu",
        paragraphs: [
          `Veri sorumlusu, ${ADDRESS} adresinde faaliyet gösteren ${COMPANY}'dir ("Bekatos").`,
          "Hizmeti kendi müşterilerine destek vermek için kullanan şirketler (çalışma alanı sahipleri), kendi müşterilerine ait verilerde veri sorumlusudur; Bekatos bu verileri onlar adına veri işleyen sıfatıyla işler.",
        ],
      },
      {
        heading: "2. İşlenen kişisel veriler",
        items: [
          "Kimlik: ad, soyad.",
          "İletişim: e-posta adresi, varsa şirket adı.",
          "Müşteri işlem: destek talepleri, yorumlar, eklenen dosyalar, talep geçmişi ve değerlendirmeler.",
          "İşlem güvenliği: şifrenin geri döndürülemez özeti, oturum kayıtları, IP adresi, tarayıcı bilgisi, işlem ve erişim kayıtları.",
          "Hukuki işlem: sözleşme ve metin onaylarının tarih, IP ve tarayıcı bilgisiyle kaydı.",
          "Pazarlama: yalnızca ayrıca izin verildiyse, ticari ileti tercihleri.",
        ],
      },
      {
        heading: "3. İşleme amaçları",
        items: [
          "Üyelik ve çalışma alanının oluşturulması, hesabın yönetilmesi.",
          "Destek taleplerinin alınması, yönlendirilmesi, takibi ve sonuçlandırılması.",
          "Bildirim, doğrulama ve şifre sıfırlama e-postalarının gönderilmesi.",
          "Bilgi güvenliğinin sağlanması, kötüye kullanımın önlenmesi ve kayıtların tutulması.",
          "Ücretli planlarda faturalandırma ve abonelik süreçlerinin yürütülmesi.",
          "Mevzuattan doğan yükümlülüklerin yerine getirilmesi ve yetkili kurumlara bilgi verilmesi.",
          "İzin verilmesi hâlinde ürün ve kampanya bilgilendirmelerinin gönderilmesi.",
        ],
      },
      {
        heading: "4. Hukuki sebepler",
        paragraphs: [
          "Kişisel verileriniz KVKK'nın 5. maddesinin 2. fıkrasındaki şu sebeplere dayanılarak işlenir: (c) sözleşmenin kurulması ve ifası için gerekli olması, (ç) hukuki yükümlülüğün yerine getirilmesi, (e) bir hakkın tesisi, kullanılması veya korunması ve (f) temel hak ve özgürlüklerinize zarar vermemek kaydıyla meşru menfaatlerimiz. Ticari elektronik ileti gönderimi yalnızca açık rızanıza (KVKK m. 5/1) ve 6563 sayılı Kanun uyarınca vereceğiniz onaya dayanır.",
        ],
      },
      {
        heading: "5. Toplama yöntemi",
        paragraphs: [
          "Veriler; üyelik, davet koduyla katılım ve talep formları, mobil uygulama, e-posta ile gelen talepler ve hizmetin kullanımı sırasında oluşan sistem kayıtları aracılığıyla elektronik ortamda toplanır.",
        ],
      },
      {
        heading: "6. Aktarım ve yurt dışına aktarım",
        paragraphs: [
          "Veriler, hizmetin sunulması için gerekli olduğu ölçüde, altyapı ve e-posta hizmeti aldığımız tedarikçilere aktarılır: barındırma ve veritabanı için Google Cloud (sunucular Amerika Birleşik Devletleri'nde), alan adı, güvenlik ve e-posta yönlendirme için Cloudflare, e-posta gönderimi için Brevo. Bu aktarım yurt dışına aktarım niteliğindedir ve KVKK'nın 9. maddesinde öngörülen uygun güvencelere dayanılarak yapılır.",
          "Talepleriniz, bulunduğunuz çalışma alanındaki yetkili destek personeli ve bayi şirketlerle paylaşılır. Kanunen yetkili kamu kurum ve kuruluşlarına talep hâlinde bilgi verilebilir.",
        ],
      },
      {
        heading: "7. Saklama süresi",
        paragraphs: [
          "Veriler, üyelik devam ettiği sürece ve sonrasında ilgili mevzuatta öngörülen süreler (ticari defter ve belgeler için 10 yıl, erişim kayıtları için en az 2 yıl gibi) boyunca saklanır; sürenin sonunda silinir, yok edilir veya anonim hâle getirilir.",
        ],
      },
      {
        heading: "8. Haklarınız",
        paragraphs: [
          "KVKK'nın 11. maddesi uyarınca; verilerinizin işlenip işlenmediğini öğrenme, bilgi talep etme, işleme amacını ve amaca uygun kullanılıp kullanılmadığını öğrenme, aktarıldığı üçüncü kişileri bilme, eksik veya yanlış işlenmişse düzeltilmesini, şartları oluşmuşsa silinmesini veya yok edilmesini isteme, bu işlemlerin aktarılan üçüncü kişilere bildirilmesini isteme, otomatik sistemlerle analiz sonucu aleyhinize bir sonuca itiraz etme ve kanuna aykırı işleme nedeniyle zarara uğramanız hâlinde zararın giderilmesini talep etme haklarına sahipsiniz.",
          `Başvurularınızı ${CONTACT} adresine kayıtlı e-posta adresinizden ya da ${ADDRESS} adresine yazılı olarak iletebilirsiniz. Başvurular en geç 30 gün içinde ücretsiz olarak sonuçlandırılır.`,
        ],
      },
    ],
  },
  privacy: {
    title: "Gizlilik Politikası",
    intro: `Bu politika, ${COMPANY}'nin ("Bekatos") ${SERVICE} hizmetinde bilgilerinizi nasıl koruduğunu açıklar. Kişisel verilerin işlenmesine ilişkin ayrıntılar KVKK Aydınlatma Metni'nde yer alır.`,
    sections: [
      {
        heading: "1. Hangi bilgileri kullanıyoruz",
        paragraphs: [
          "Hesabınızı oluşturmak ve hizmeti sunmak için gereken bilgileri (ad, e-posta, şirket, destek talepleri ve ekleri) kullanırız. Hizmetin çalışması için gerekmeyen bilgileri toplamayız.",
        ],
      },
      {
        heading: "2. Çerezler ve tarayıcı depolaması",
        items: [
          "Oturum çerezi: giriş yaptığınızı hatırlamak için zorunludur, en fazla 8 saat geçerlidir.",
          "Tarayıcı depolaması: tema, dil ve isterseniz e-posta adresinizin hatırlanması gibi tercihler için kullanılır.",
          "Reklam veya üçüncü taraf takip çerezi kullanmayız.",
        ],
      },
      {
        heading: "3. Güvenlik",
        items: [
          "Tüm bağlantılar şifrelidir (HTTPS/TLS); şifreler geri döndürülemez biçimde saklanır.",
          "Her çalışma alanının verisi veritabanı düzeyinde diğerlerinden ayrılır.",
          "Ekler ve yedekler erişimi sınırlandırılmış, şifreli depolama alanlarında tutulur.",
          "Yönetim işlemleri kayıt altına alınır.",
        ],
      },
      {
        heading: "4. Paylaşım",
        paragraphs: [
          "Bilgilerinizi satmayız. Yalnızca hizmeti sunmak için çalıştığımız altyapı sağlayıcılarıyla ve kanunen zorunlu olduğunda yetkili kurumlarla paylaşırız. Aktarım ayrıntıları KVKK Aydınlatma Metni'nde yer alır.",
        ],
      },
      {
        heading: "5. Çalışma alanı sahiplerinin sorumluluğu",
        paragraphs: [
          "Hizmeti kendi müşterilerine destek vermek için kullanan şirketler, sisteme girdikleri müşteri verileri için ilgili kişileri aydınlatmaktan ve gerekli hukuki dayanağı sağlamaktan sorumludur.",
        ],
      },
      {
        heading: "6. Değişiklikler ve iletişim",
        paragraphs: [
          `Bu politika güncellendiğinde yeni sürüm bu sayfada yayımlanır ve bir sonraki girişinizde onayınıza sunulur. Sorularınız için: ${CONTACT}.`,
        ],
      },
    ],
  },
  terms: {
    title: "Üyelik ve Kullanım Sözleşmesi",
    intro: `Bu sözleşme, ${COMPANY} ("Bekatos") ile ${SERVICE} hizmetine üye olan veya davet koduyla katılan kullanıcı ("Kullanıcı") arasında, üyelik formundaki onay kutusunun işaretlenmesiyle kurulur.`,
    sections: [
      {
        heading: "1. Hizmet",
        paragraphs: [
          "Bekatos, şirketlerin müşteri destek taleplerini tek bir panelden yönetmesini sağlayan bulut tabanlı bir yazılım hizmeti sunar. Hizmetin kapsamı ve limitleri seçilen plana göre değişir.",
        ],
      },
      {
        heading: "2. Hesap ve güvenlik",
        items: [
          "Kullanıcı, üyelik sırasında verdiği bilgilerin doğru ve güncel olduğunu kabul eder.",
          "Şifrenin gizliliğinden ve hesap üzerinden yapılan işlemlerden Kullanıcı sorumludur; yetkisiz kullanım fark edildiğinde Bekatos'a derhal bildirilmelidir.",
          "Çalışma alanı sahibi, alanına eklediği veya davet ettiği kullanıcıların yetkilerini belirlemekten sorumludur.",
        ],
      },
      {
        heading: "3. Kullanım kuralları",
        items: [
          "Hizmet hukuka aykırı, başkalarının haklarını ihlal eden, zararlı yazılım içeren veya istenmeyen toplu ileti amacıyla kullanılamaz.",
          "Hizmetin güvenliğini aşmaya, başka çalışma alanlarının verisine erişmeye veya altyapıya aşırı yük bindirmeye yönelik girişimlerde bulunulamaz.",
          "Kurallara aykırılık hâlinde Bekatos hesabı askıya alabilir veya sözleşmeyi feshedebilir.",
        ],
      },
      {
        heading: "4. Veriler",
        paragraphs: [
          "Çalışma alanına girilen talep, müşteri ve dosya verileri çalışma alanı sahibine aittir. Bekatos bu verileri yalnızca hizmeti sunmak amacıyla ve KVKK Aydınlatma Metni ile Gizlilik Politikası'na uygun olarak işler. Çalışma alanı sahibi, sözleşme sona erdiğinde verilerinin dışa aktarılmasını talep edebilir.",
        ],
      },
      {
        heading: "5. Ücretler",
        paragraphs: [
          "Ücretsiz plan, belirtilen limitler dâhilinde ücretsizdir. Ücretli planların ücretleri ve yenilenme koşulları satın alma ekranında gösterilir; abonelik dönem sonunda iptal edilebilir.",
        ],
      },
      {
        heading: "6. Hizmet sürekliliği ve sorumluluk",
        paragraphs: [
          "Bekatos hizmetin kesintisiz ve hatasız çalışması için makul özeni gösterir; planlı bakım, mücbir sebepler ve üçüncü taraf altyapı kesintilerinden doğan aksaklıklardan sorumlu tutulamaz. Kanunen sınırlandırılamayan haller saklı kalmak kaydıyla, Bekatos'un sorumluluğu ilgili dönemde Kullanıcı'nın ödediği hizmet bedeliyle sınırlıdır.",
        ],
      },
      {
        heading: "7. Değişiklik ve fesih",
        paragraphs: [
          "Bekatos bu sözleşmeyi güncelleyebilir; yeni sürüm yayımlandığında Kullanıcı'nın onayına sunulur. Kullanıcı hesabını dilediği zaman kapatabilir.",
        ],
      },
      {
        heading: "8. Uygulanacak hukuk",
        paragraphs: [
          "Bu sözleşme Türk hukukuna tabidir. Uyuşmazlıklarda İzmir mahkemeleri ve icra daireleri yetkilidir; tüketici sıfatıyla işlem yapan kullanıcıların tüketici mevzuatından doğan hakları saklıdır.",
          `İletişim: ${CONTACT}, ${ADDRESS}.`,
        ],
      },
    ],
  },
  marketing: {
    title: "Ticari Elektronik İleti İzni",
    intro: `6563 sayılı Elektronik Ticaretin Düzenlenmesi Hakkında Kanun ve ilgili yönetmelik uyarınca, ${COMPANY} tarafından ürün, hizmet, kampanya ve duyurulara ilişkin ticari elektronik iletilerin e-posta adresime gönderilmesine onay veriyorum.`,
    sections: [
      {
        items: [
          "Bu izin isteğe bağlıdır; vermemeniz üyeliğinizi veya hizmeti kullanmanızı etkilemez.",
          "Hizmetle ilgili zorunlu bildirimler (doğrulama, şifre sıfırlama, talep güncellemeleri) bu izinden bağımsız olarak gönderilir.",
          "İzninizi profil sayfanızdan, iletilerdeki bağlantıdan veya " + CONTACT + " adresine yazarak dilediğiniz zaman ücretsiz geri alabilirsiniz.",
          "Bu kapsamda işlenen kişisel veriler hakkında bilgi KVKK Aydınlatma Metni'nde yer alır.",
        ],
      },
    ],
  },
};

export const legalKinds: LegalKind[] = ["terms", "privacy", "kvkk", "marketing"];
export const isLegalKind = (value: string | undefined): value is LegalKind =>
  !!value && (legalKinds as string[]).includes(value);
