/**
 * Yedekleme ve geri yükleme. Bulut, hesap veya otomatik eşitleme yok: kullanıcı yedek dosyasını kendisi
 * oluşturur, sistem paylaşım penceresiyle istediği yere kaydeder ve yeni telefonda dosyayı seçerek geri yükler.
 *
 * Dürüstlük kuralları: yedek ŞİFRELİ DEĞİLDİR (paylaşmadan önce açıkça söylenir); SHA-256 yalnızca bozulma
 * kontrolüdür; paylaşım penceresinin açılması “dışa kaydedildi” sayılmaz (kullanıcı onaylar); ilerleme yüzdesi
 * yalnızca gerçek bayt sayısı biliniyorsa gösterilir.
 */
import { router, usePreventRemove } from 'expo-router';
import { useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';

import type { CreatedBackup } from '../../backup/createBackup';
import { asBackupError, type BackupError } from '../../backup/errors';
import type { RestorePreview } from '../../backup/restore';
import { cancelPreview, confirmRestore, getOverview, markExported, pickAndInspect, startBackup } from '../../backup/service';
import { CancelToken, type BackupStage, type Progress, type RestoreStage } from '../../backup/types';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { FormLayout } from '../../components/ui/FormLayout';
import { NavBar, SectionTitle } from '../../components/ui/Header';
import { Icon } from '../../components/ui/Icon';
import { ListGroup, ListRow } from '../../components/ui/ListGroup';
import { Notice } from '../../components/ui/Notice';
import { useDataControl, useRepo } from '../../database/DatabaseProvider';
import { useDbQuery } from '../../database/useDbQuery';
import { activeImportCount } from '../photos/photoImport';
import { goBack } from '../../navigation/goBack';
import { usePreferences } from '../../store/preferences';
import { radius, space } from '../../theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { BACKUP_STAGE_LABEL, countsSummary, formatDateTime, formatSize, mediaSummary, missingOriginalsText, progressRatio, RESTORE_STAGE_LABEL, type SummaryItem } from './format';

import { useBackupPlatform } from './useBackupPlatform';

/** Fotoğraf satırları ayrıca gösterildiğinde genel özetteki tek “Fotoğraf” satırı tekrarlanmaz. */
const withoutPhotos = (items: SummaryItem[]) => items.filter((i) => i.label !== 'Fotoğraf');

type Phase =
  | { k: 'idle' }
  | { k: 'creating'; progress: Progress<BackupStage> | null }
  | { k: 'created'; result: CreatedBackup; exported: boolean }
  | { k: 'privacy'; result: CreatedBackup }
  | { k: 'askSaved'; result: CreatedBackup }
  | { k: 'inspecting'; progress: Progress<RestoreStage> | null }
  | { k: 'preview'; preview: RestorePreview }
  | { k: 'confirm'; preview: RestorePreview; agreed: boolean; mediaAgreed: boolean }
  | { k: 'restoring'; progress: Progress<RestoreStage> | null }
  | { k: 'restored'; preview: RestorePreview; safetyFile: string; preserved: number }
  | { k: 'error'; title: string; message: string; dataSafe: boolean };

const ERROR_TITLE: Record<BackupError['code'], string> = {
  BUSY: 'İşlem sürüyor',
  CANCELLED: 'İşlem iptal edildi',
  NO_SPACE: 'Yeterli boş alan yok',
  ARCHIVE: 'Geçersiz yedek dosyası',
  MANIFEST: 'Geçersiz yedek dosyası',
  CHECKSUM: 'Yedek dosyası bozuk',
  SCHEMA_TOO_NEW: 'Yedek daha yeni bir sürümden',
  DB_INVALID: 'Yedekteki veriler geçersiz',
  MISSING_FILE: 'Yedek eksik',
  SAFETY_BACKUP: 'Güvenlik yedeği alınamadı',
  RESTORE_FAILED: 'Geri yükleme tamamlanamadı',
  IO: 'Dosya işlemi başarısız',
};

function Summary({ items, extra }: { items: SummaryItem[]; extra?: SummaryItem[] }) {
  const all = [...items, ...(extra ?? [])];
  return (
    <ListGroup>
      {all.map((i) => (
        <ListRow key={i.label} accessibilityLabel={`${i.label}: ${i.value}`} style={{ minHeight: 44, paddingVertical: space[2] }}>
          <AppText variant="body" tone="secondary" style={{ flex: 1 }}>
            {i.label}
          </AppText>
          <AppText variant="body" weight="semibold" tabular style={{ flexShrink: 1, textAlign: 'right' }}>
            {i.value}
          </AppText>
        </ListRow>
      ))}
    </ListGroup>
  );
}

function ProgressView({ title, stage, ratio, note }: { title: string; stage: string; ratio: number | null; note: string }) {
  const { colors } = useTheme();
  const pct = ratio === null ? null : Math.floor(ratio * 100);
  return (
    <View
      testID="backup-progress"
      accessibilityRole="progressbar"
      accessibilityLabel={`${title}. ${stage}`}
      accessibilityValue={pct === null ? undefined : { min: 0, max: 100, now: pct }}
      accessibilityLiveRegion="polite"
      style={{ backgroundColor: colors.surface, borderRadius: radius.lg, padding: space[4], gap: space[3] }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3] }}>
        <ActivityIndicator color={colors.primary} />
        <AppText variant="body" weight="semibold" style={{ flex: 1 }}>
          {title}
        </AppText>
        {pct !== null ? (
          <AppText variant="body" weight="semibold" tabular>
            %{pct}
          </AppText>
        ) : null}
      </View>
      <AppText variant="subhead" tone="secondary">
        {stage}
      </AppText>
      {pct !== null ? (
        <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.surface2, overflow: 'hidden' }}>
          <View style={{ width: `${pct}%`, height: 6, backgroundColor: colors.primary }} />
        </View>
      ) : null}
      <AppText variant="footnote" tone="tertiary">
        {note}
      </AppText>
    </View>
  );
}

function Agree({ checked, onToggle, label }: { checked: boolean; onToggle: () => void; label: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      onPress={onToggle}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 48, padding: space[3], borderRadius: radius.md, backgroundColor: pressed ? colors.surface2 : colors.surface })}
    >
      <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: checked ? colors.danger : colors.borderStrong, backgroundColor: checked ? colors.danger : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        {checked ? <Icon name="check" size={16} color={colors.onPrimary} /> : null}
      </View>
      <AppText variant="body" style={{ flex: 1 }}>
        {label}
      </AppText>
    </Pressable>
  );
}

function Body({ children }: { children: ReactNode }) {
  return <View style={{ gap: space[4], paddingTop: space[2] }}>{children}</View>;
}

export function BackupScreen() {
  const ps = useBackupPlatform();
  const ctx = useRepo();
  const control = useDataControl();
  const showToast = usePreferences((s) => s.showToast);
  const bumpData = usePreferences((s) => s.bumpData);
  const [phase, setPhase] = useState<Phase>({ k: 'idle' });
  const cancelRef = useRef<CancelToken | null>(null);
  const busy = useRef(false);
  const running = phase.k === 'creating' || phase.k === 'restoring' || phase.k === 'inspecting';
  // İşlem sürerken ekrandan çıkılmaz (başlık geri, Android geri tuşu, iOS kaydırma)
  usePreventRemove(running, () => {
    Alert.alert('İşlem sürüyor', phase.k === 'restoring' ? 'Geri yükleme bitene kadar bekleyin.' : 'Önce işlemi iptal edin veya bitmesini bekleyin.');
  });
  const overview = useDbQuery(async (c) => (ps.ok ? getOverview(ps.platform, c.db) : null), 'backup-overview');

  if (!ps.ok) {
    return (
      <FormLayout key={phase.k} nav={<NavBar title="Yedekleme" />} keyboard={false}>
        <Notice tone="danger" title="Yedekleme bu cihazda kullanılamıyor" body={ps.message} />
      </FormLayout>
    );
  }
  const { platform, device } = ps;

  /** Çift dokunma: aynı anda tek işlem (servis de ikinci isteği reddeder). */
  const once = async (fn: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await fn();
    } finally {
      busy.current = false;
    }
  };

  const fail = (e: unknown, dataSafe: boolean) => {
    const be = asBackupError(e);
    setPhase({ k: 'error', title: ERROR_TITLE[be.code], message: be.message, dataSafe });
  };

  const create = () =>
    once(async () => {
      const cancel = new CancelToken();
      cancelRef.current = cancel;
      setPhase({ k: 'creating', progress: null });
      try {
        const result = await startBackup({ platform, live: ctx.db, cancel, onProgress: (p) => setPhase({ k: 'creating', progress: p }) });
        setPhase({ k: 'created', result, exported: false });
        bumpData();
      } catch (e) {
        const be = asBackupError(e);
        if (be.code === 'CANCELLED') {
          setPhase({ k: 'idle' });
          showToast({ text: 'Yedekleme iptal edildi; yarım dosya silindi' });
        } else fail(be, true);
      } finally {
        cancelRef.current = null;
      }
    });

  const share = (result: CreatedBackup) =>
    once(async () => {
      try {
        if (!(await device.canShare())) {
          setPhase({ k: 'error', title: 'Paylaşım kullanılamıyor', message: 'Bu cihazda dosya paylaşımı desteklenmiyor. Yedek cihazda duruyor.', dataSafe: true });
          return;
        }
        await device.shareFile(result.path);
        setPhase({ k: 'askSaved', result });
      } catch (e) {
        fail(e, true);
      }
    });

  const confirmSaved = (result: CreatedBackup) =>
    once(async () => {
      await markExported(platform, result.fileName, new Date());
      setPhase({ k: 'created', result, exported: true });
      bumpData();
    });

  const pick = () =>
    once(async () => {
      const cancel = new CancelToken();
      cancelRef.current = cancel;
      try {
        const r = await pickAndInspect({ platform, device, cancel, onProgress: (p) => setPhase({ k: 'inspecting', progress: p }) });
        setPhase(r.kind === 'cancelled' ? { k: 'idle' } : { k: 'preview', preview: r.preview });
      } catch (e) {
        const be = asBackupError(e);
        if (be.code === 'CANCELLED') setPhase({ k: 'idle' });
        else fail(be, true);
      } finally {
        cancelRef.current = null;
      }
    });

  const discard = (preview: RestorePreview) => {
    cancelPreview(platform, preview);
    setPhase({ k: 'idle' });
  };

  const restore = (preview: RestorePreview) =>
    once(async () => {
      setPhase({ k: 'restoring', progress: null });
      let applied: { safetyFile: string; preserved: number } | null = null;
      let error: unknown = null;
      try {
        const r = await confirmRestore({ platform, live: control.live(), preview, pendingWrites: activeImportCount, onProgress: (p) => setPhase({ k: 'restoring', progress: p }) });
        applied = { safetyFile: r.safety.fileName, preserved: r.preservedFiles };
      } catch (e) {
        error = e;
      }
      // Bağlantı kapatıldıysa (başarı veya rollback) yeni bağlantıyla yeniden aç: hiçbir ekran eski veritabanından okumaz
      if (ctx.db.isClosed) await control.reload();
      if (applied) setPhase({ k: 'restored', preview, safetyFile: applied.safetyFile, preserved: applied.preserved });
      else fail(error, true);
    });

  const nav = <NavBar title="Yedekleme" onBack={running ? () => undefined : () => goBack('/settings')} />;

  // ------------------------------------------------------------------ ekranlar
  if (phase.k === 'creating') {
    const p = phase.progress;
    return (
      <FormLayout key={phase.k} nav={nav} keyboard={false} footer={<Button variant="secondary" label="İptal et" icon="x" onPress={() => cancelRef.current?.cancel()} />}>
        <Body>
          <ProgressView
            title="Yedek oluşturuluyor"
            stage={p ? BACKUP_STAGE_LABEL[p.stage] : BACKUP_STAGE_LABEL.hazirlik}
            ratio={progressRatio(p)}
            note="Bu sırada uygulamayı kapatmayın. İptal ederseniz yarım dosya silinir; verileriniz değişmez."
          />
        </Body>
      </FormLayout>
    );
  }

  if (phase.k === 'inspecting') {
    const p = phase.progress;
    return (
      <FormLayout key={phase.k} nav={nav} keyboard={false} footer={<Button variant="secondary" label="İptal et" icon="x" onPress={() => cancelRef.current?.cancel()} />}>
        <Body>
          <ProgressView title="Yedek denetleniyor" stage={p ? RESTORE_STAGE_LABEL[p.stage] : RESTORE_STAGE_LABEL.okunuyor} ratio={progressRatio(p)} note="Mevcut verileriniz bu aşamada değişmez." />
        </Body>
      </FormLayout>
    );
  }

  if (phase.k === 'restoring') {
    const p = phase.progress;
    return (
      <FormLayout key={phase.k} nav={nav} keyboard={false}>
        <Body>
          <ProgressView
            title="Geri yükleniyor"
            stage={p ? RESTORE_STAGE_LABEL[p.stage] : RESTORE_STAGE_LABEL['guvenlik-yedegi']}
            ratio={null}
            note="Bu aşama iptal edilemez. Uygulamayı kapatmayın; kesinti olursa bir sonraki açılışta önceki verileriniz geri getirilir."
          />
        </Body>
      </FormLayout>
    );
  }

  if (phase.k === 'created') {
    const { result } = phase;
    return (
      <FormLayout key={phase.k}
        nav={nav}
        keyboard={false}
        footer={
          <View style={{ flex: 1, gap: space[2] }}>
            <Button label={phase.exported ? 'Başka bir yere de kaydet' : 'Dışa aktar / kaydet'} icon="share" onPress={() => setPhase({ k: 'privacy', result })} />
            <Button variant="ghost" label="Bitti" onPress={() => setPhase({ k: 'idle' })} />
          </View>
        }
      >
        <Body>
          {result.media.complete ? (
            <Notice tone="success" title="Yedek oluşturuldu ve doğrulandı" body={`Bütün veriler ve ${result.media.originalsBacked.toLocaleString('tr-TR')} orijinal fotoğraf yedekte. ${result.fileName} · ${formatSize(result.size)}`} />
          ) : (
            <Notice
              tone="warning"
              title="Yedek eksik dosyalarla oluşturuldu."
              body={`${missingOriginalsText(result.media.originalsMissing)} Bu fotoğrafların orijinali cihazda bulunamadı; kayıtları ve ölçüleri yedekte, fotoğrafın kendisi yok. Yedek dosyası bozuk değil ve doğrulandı. ${result.fileName} · ${formatSize(result.size)}`}
            />
          )}
          {result.media.derivedMissing > 0 ? (
            <Notice tone="info" title="Bazı önizlemeler eksikti" body={`${result.media.derivedMissing.toLocaleString('tr-TR')} önizleme/küçük resim dosyası yoktu. Orijinallerden yeniden üretilebilir; veri kaybı değildir.`} />
          ) : null}
          <Notice
            tone={phase.exported ? 'success' : 'warning'}
            title={phase.exported ? 'Dışa kaydedildi (sizin onayınızla)' : 'Henüz dışa kaydedilmedi'}
            body={phase.exported ? 'Yeni telefona geçerken bu dosyayı seçerek geri yükleyebilirsiniz.' : 'Yedek şu an yalnızca bu telefonda. Telefon kaybolur veya bozulursa yedek de gider. Bilgisayarınıza, kendi bulut hesabınıza veya başka bir cihaza kaydedin.'}
          />
          <SectionTitle title="Yedeğin içeriği" />
          <Summary items={withoutPhotos(countsSummary(result.manifest.counts))} extra={[...mediaSummary(result.media, 'Yedeklenen orijinal fotoğraf'), { label: 'Oluşturulma', value: formatDateTime(result.manifest.createdAt) }]} />
        </Body>
      </FormLayout>
    );
  }

  if (phase.k === 'privacy') {
    const { result } = phase;
    return (
      <FormLayout key={phase.k}
        nav={nav}
        keyboard={false}
        footer={
          <View style={{ flex: 1, gap: space[2] }}>
            <Button label="Anladım, dışa aktar" icon="share" onPress={() => void share(result)} />
            <Button variant="ghost" label="Vazgeç" onPress={() => setPhase({ k: 'created', result, exported: false })} />
          </View>
        }
      >
        <Body>
          <Notice
            tone="warning"
            title="Yedek dosyası şifreli değildir"
            body="Dosyayı açan herkes müşteri adlarını, telefon ve adresleri, fotoğrafları, teklifleri, iç maliyetleri ve tahsilatları görebilir."
          />
          <View style={{ gap: space[2] }}>
            <AppText variant="body">• Yalnızca kendi bilgisayarınıza, kendi bulut hesabınıza veya kendi cihazınıza kaydedin.</AppText>
            <AppText variant="body">• Müşterilerle veya başka kişilerle paylaşmayın.</AppText>
            <AppText variant="body">• Dosyadaki doğrulama özeti (SHA-256) yalnızca dosyanın bozulmadığını kontrol eder; koruma veya şifreleme sağlamaz.</AppText>
          </View>
          <AppText variant="footnote" tone="secondary">
            Sonraki adımda telefonun paylaşım penceresi açılır. Dosya hiçbir yere otomatik gönderilmez; nereye kaydedeceğinizi siz seçersiniz.
          </AppText>
        </Body>
      </FormLayout>
    );
  }

  if (phase.k === 'askSaved') {
    const { result } = phase;
    return (
      <FormLayout key={phase.k}
        nav={nav}
        keyboard={false}
        footer={
          <View style={{ flex: 1, gap: space[2] }}>
            <Button label="Evet, kaydettim" icon="check" onPress={() => void confirmSaved(result)} />
            <Button variant="secondary" label="Hayır / emin değilim" onPress={() => setPhase({ k: 'created', result, exported: false })} />
          </View>
        }
      >
        <Body>
          <AppText variant="title3" weight="semibold">
            Yedeği güvenli bir yere kaydettiniz mi?
          </AppText>
          <AppText variant="body" tone="secondary">
            Paylaşım penceresinin açılması dosyanın kaydedildiği anlamına gelmez. Dosyayı bir yere kaydettiyseniz onaylayın.
          </AppText>
          <Summary items={[{ label: 'Dosya', value: result.fileName }, { label: 'Boyut', value: formatSize(result.size) }]} />
        </Body>
      </FormLayout>
    );
  }

  if (phase.k === 'preview') {
    const { preview } = phase;
    const m = preview.manifest;
    return (
      <FormLayout key={phase.k}
        nav={nav}
        keyboard={false}
        footer={
          <View style={{ flex: 1, gap: space[2] }}>
            <Button variant="danger" label="Devam et" icon="arrow-right" onPress={() => setPhase({ k: 'confirm', preview, agreed: false, mediaAgreed: false })} />
            <Button variant="ghost" label="Vazgeç" onPress={() => discard(preview)} />
          </View>
        }
      >
        <Body>
          <Notice tone="danger" title="Mevcut verileriniz seçilen yedekteki verilerle değiştirilecek." body="Birleştirme yapılmaz. Devam ederseniz önce mevcut verilerinizin güvenlik yedeği otomatik olarak alınır." />
          {preview.media.complete ? (
            <Notice tone="success" title="Yedek dosyası doğrulandı" body="Dosya bütünlüğü, veritabanı yapısı ve tüm fotoğrafların doğrulama özetleri kontrol edildi." />
          ) : (
            <Notice
              tone="warning"
              title={`Bu yedek eksik: ${missingOriginalsText(preview.media.originalsMissing)}`}
              body={`Yedek alınırken bu fotoğrafların orijinali cihazda yoktu. Geri yüklemeden sonra bu fotoğraflar görünmez; yalnızca kayıtları ve ölçüleri gelir. Bu telefondaki fotoğraflar da yedekteki fotoğraflarla değiştirilir (önce güvenlik yedeğine alınır).`}
            />
          )}
          <SectionTitle title="Yedekteki veriler" />
          <Summary
            items={[{ label: 'Yedek tarihi', value: formatDateTime(m.createdAt) }, { label: 'Firma', value: m.companyName || '—' }, ...withoutPhotos(countsSummary(preview.facts.counts))]}
            extra={[...mediaSummary(preview.media, 'Yedekteki orijinal fotoğraf'), { label: 'Boyut', value: formatSize(preview.sourceSize) }]}
          />
          {preview.migratedFrom !== null ? <Notice tone="info" title="Eski sürüm yedeği" body={`Yedek eski bir sürümden (veri sürümü ${preview.migratedFrom}); geri yüklemeden önce güncellendi.`} /> : null}
        </Body>
      </FormLayout>
    );
  }

  if (phase.k === 'confirm') {
    const { preview, agreed, mediaAgreed } = phase;
    const partial = !preview.media.complete;
    const canGo = agreed && (!partial || mediaAgreed);
    return (
      <FormLayout key={phase.k}
        nav={nav}
        keyboard={false}
        footer={
          <View style={{ flex: 1, gap: space[2] }}>
            <Button variant="danger" label="Değiştir ve geri yükle" icon="refresh-cw" disabled={!canGo} onPress={() => void restore(preview)} />
            <Button variant="ghost" label="Vazgeç" onPress={() => discard(preview)} />
          </View>
        }
      >
        <Body>
          <AppText variant="title3" weight="semibold">
            Geri yüklemeyi onaylayın
          </AppText>
          <Notice tone="danger" title="Mevcut verileriniz seçilen yedekteki verilerle değiştirilecek." body={`Bu telefondaki müşteri, iş, fotoğraf, teklif ve tahsilat kayıtlarının yerini ${formatDateTime(preview.manifest.createdAt)} tarihli yedek alır.`} />
          {partial ? (
            <Notice
              tone="warning"
              testID="critical-alert"
              title={missingOriginalsText(preview.media.originalsMissing)}
              body={`Geri yüklemeden sonra bu ${preview.media.originalsMissing.toLocaleString('tr-TR')} fotoğraf görünmez. Bu telefondaki mevcut fotoğraflar yedektekilerle değiştirilir; telefondaki hâlleri yalnızca güvenlik yedeğinde kalır.`}
            />
          ) : null}
          <ListGroup>
            <ListRow>
              <Icon name="shield" size={20} />
              <AppText variant="subhead" tone="secondary" style={{ flex: 1 }}>
                Önce mevcut verilerin doğrulanmış bir güvenlik yedeği alınır. Alınamazsa hiçbir şey değiştirilmez. Bir sorun çıkarsa önceki verileriniz otomatik geri getirilir.
              </AppText>
            </ListRow>
          </ListGroup>
          <Agree checked={agreed} onToggle={() => setPhase({ k: 'confirm', preview, agreed: !agreed, mediaAgreed })} label="Mevcut verilerin değiştirileceğini anladım" />
          {partial ? (
            <Agree
              checked={mediaAgreed}
              onToggle={() => setPhase({ k: 'confirm', preview, agreed, mediaAgreed: !mediaAgreed })}
              label={`Yedekte ${preview.media.originalsMissing.toLocaleString('tr-TR')} fotoğrafın eksik olduğunu anladım`}
            />
          ) : null}
        </Body>
      </FormLayout>
    );
  }

  if (phase.k === 'restored') {
    return (
      <FormLayout key={phase.k} nav={<NavBar title="Yedekleme" onBack={() => router.replace('/')} />} keyboard={false} footer={
          <View style={{ flex: 1 }}>
            <Button label="Ana sayfaya git" icon="home" onPress={() => router.replace('/')} />
          </View>
        }>
        <Body>
          {phase.preview.media.complete ? (
            <Notice tone="success" title="Geri yükleme tamamlandı" body="Veriler ve bütün fotoğraflar yedekteki hâliyle yüklendi ve denetlendi. Bütün ekranlar yeni verilerle açılır." />
          ) : (
            <Notice
              tone="warning"
              title={`Geri yüklendi — ${phase.preview.media.originalsMissing.toLocaleString('tr-TR')} fotoğraf eksik`}
              body={`Veriler yüklendi ve denetlendi. ${missingOriginalsText(phase.preview.media.originalsMissing)} Bu fotoğrafların kayıtları ve ölçüleri var, görüntüleri yok.`}
            />
          )}
          <Summary
            items={withoutPhotos(countsSummary(phase.preview.facts.counts))}
            extra={[...mediaSummary(phase.preview.media, 'Geri yüklenen orijinal fotoğraf'), { label: 'Yedek tarihi', value: formatDateTime(phase.preview.manifest.createdAt) }]}
          />
          {phase.preserved > 0 ? (
            <AppText variant="footnote" tone="secondary">
              Bu telefonda hiçbir kayda ait olmayan {phase.preserved.toLocaleString('tr-TR')} dosya silinmedi; uygulama klasöründe “korunan-dosyalar” altında saklandı.
            </AppText>
          ) : null}
          <AppText variant="footnote" tone="secondary">
            Önceki verilerinizin güvenlik yedeği bu telefonda saklandı: {phase.safetyFile}
          </AppText>
        </Body>
      </FormLayout>
    );
  }

  if (phase.k === 'error') {
    return (
      <FormLayout key={phase.k} nav={nav} keyboard={false} footer={
          <View style={{ flex: 1 }}>
            <Button variant="secondary" label="Tamam" onPress={() => setPhase({ k: 'idle' })} />
          </View>
        }>
        <Body>
          <Notice tone="danger" title={phase.title} body={phase.message} />
          {phase.dataSafe ? <AppText tone="secondary">Mevcut verileriniz değişmedi.</AppText> : null}
        </Body>
      </FormLayout>
    );
  }

  // ------------------------------------------------------------------ ana görünüm
  const o = overview.status === 'ready' ? overview.data : null;
  const last = o?.last ?? null;
  return (
    <FormLayout key={phase.k}
      nav={nav}
      keyboard={false}
      footer={
        <View style={{ flex: 1, gap: space[2] }}>
          <Button label="Yedek oluştur" icon="download" onPress={() => void create()} disabled={!o} />
          <Button variant="secondary" label="Yedekten geri yükle" icon="upload" onPress={() => void pick()} disabled={!o} />
        </View>
      }
    >
      <Body>
        {overview.status === 'error' ? <Notice tone="danger" title="Özet okunamadı" body={overview.message} /> : null}
        <SectionTitle title="Son yedek" />
        <ListGroup>
          <ListRow accessibilityLabel={last ? `${last.missingOriginals > 0 ? 'Son yedek eksik dosyalı' : 'Son eksiksiz yedek'} ${formatDateTime(last.createdAt)}` : 'Henüz yedek alınmadı'}>
            <Icon name={last && last.missingOriginals === 0 ? 'check-circle' : 'alert-circle'} size={20} />
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="body" weight="medium">
                {last ? formatDateTime(last.createdAt) : 'Henüz yedek alınmadı'}
              </AppText>
              <AppText variant="footnote" tone="secondary">
                {last
                  ? `${formatSize(last.size)} · ${last.exportedAt ? `dışa kaydedildi (${formatDateTime(last.exportedAt)})` : 'yalnızca bu telefonda — dışa kaydedilmedi'}`
                  : 'Telefon kaybolursa veya bozulursa kayıtlarınız geri getirilemez.'}
              </AppText>
            </View>
          </ListRow>
        </ListGroup>
        {last && last.missingOriginals > 0 ? <Notice tone="warning" title="Son yedek eksik dosyalarla oluşturuldu." body={`${last.missingOriginals.toLocaleString('tr-TR')} fotoğrafın orijinal dosyası cihazda bulunamadığı için yedeğe girmedi.`} /> : null}
        {/* Yedek oluşturmadan önce görülmeli: uzun veri listesinin altında, sabit düğmelerin arkasında kalmasın. */}
        {o && o.media.originalsMissing > 0 ? (
          <Notice tone="warning" title="Bazı fotoğrafların orijinali cihazda yok" body={`${o.media.originalsMissing.toLocaleString('tr-TR')} fotoğrafın orijinal dosyası bulunamadı. Yedek alınabilir ama bu fotoğraflar yedeğe giremez.`} />
        ) : null}
        <SectionTitle title="Bu telefondaki veriler" />
        {o ? <Summary items={withoutPhotos(countsSummary(o.counts))} extra={[...mediaSummary(o.media, 'Orijinali cihazda olan fotoğraf'), { label: 'Yaklaşık boyut', value: formatSize(o.dataBytes) }]} /> : <View style={{ height: 240 }} />}
        <AppText variant="footnote" tone="secondary">
          Yedek tek bir dosyadır (.kesfiyat): müşteriler, işler, fotoğraflar, ölçüler, teklifler, tahsilatlar ve planlar. Dosya şifreli değildir; nereye kaydedileceğini siz seçersiniz.
        </AppText>
        {device.simulated ? (
          <Notice tone="info" title="Web görsel inceleme modu" body="Bu ekran tarayıcıda simüle edilir: dosyalar tarayıcı belleğinde tutulur, dışa aktarma indirme olarak yapılır. Gerçek telefon dosya sistemi değildir." />
        ) : null}
      </Body>
    </FormLayout>
  );
}
