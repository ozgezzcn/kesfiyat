/**
 * Yedekleme çekirdeğinin platform sözleşmesi. Çekirdek (arşiv, özet, doğrulama, geri yükleme sırası) React Native'den
 * bağımsızdır; native'de expo-file-system + expo-sqlite, testte Node fs + node:sqlite, web görsel incelemesinde
 * tarayıcı simülasyonu bu arayüzü uygular.
 *
 * Yollar uygulama veri köküne GÖRELİDİR ('photos/j1/p1/original.jpg'); mutlak yol saklanmaz.
 */
import type { Database } from '../database/database';

export interface ReadHandle {
  readonly size: number;
  /** En fazla `max` bayt okur; dosya sonunda boş dizi. */
  read(max: number): Promise<Uint8Array>;
  /** Mutlak konuma atla (bayt) */
  seek(offset: number): void;
  close(): void;
}

export interface WriteHandle {
  write(bytes: Uint8Array): Promise<void>;
  close(): void;
}

export interface BackupFs {
  exists(rel: string): boolean;
  isDirectory(rel: string): boolean;
  /** Dosya boyutu (bayt); yoksa null */
  size(rel: string): number | null;
  /** Klasördeki ad listesi (yoksa boş) */
  list(rel: string): string[];
  mkdirp(rel: string): void;
  /** Dosya veya klasörü (içeriğiyle) siler; yoksa sessiz */
  remove(rel: string): void;
  /** Aynı birim içinde taşıma/yeniden adlandırma; hedef VAR ise hata */
  move(from: string, to: string): Promise<void>;
  openRead(rel: string): ReadHandle;
  /** Dosyayı oluşturur (varsa sıfırlar) */
  openWrite(rel: string): WriteHandle;
  /** Kullanılabilir disk alanı; bilinmiyorsa null */
  availableBytes(): number | null;
}

/** Yedekten bağımsız ikinci SQLite bağlantısı (anlık görüntü / staging veritabanı). */
export interface OpenedDb {
  db: Database;
  close(): Promise<void>;
}

export interface BackupPlatform {
  fs: BackupFs;
  /** Canlı veritabanı dosyasının göreli yolu (ör. 'SQLite/kesfiyat.db'); -wal/-shm aynı klasörde */
  readonly dbPath: string;
  readonly appVersion: string;
  /**
   * Tutarlı anlık görüntü: canlı bağlantının sırası kilitliyken çağrılır (aktif yazma yok). Native/test: VACUUM INTO
   * (WAL dahil işlenmiş tüm veriler, tek dosya). Hedef dosya YOK olmalıdır.
   */
  snapshot(live: Database, destRel: string): Promise<void>;
  /** Göreli yoldaki veritabanı dosyasını ayrı bağlantıyla açar */
  openDb(rel: string): Promise<OpenedDb>;
  /** Kapalı veritabanı dosyasını (+ -wal/-shm) taşır */
  moveDbFiles(from: string, to: string): Promise<void>;
}

/** Uygulamanın açık veritabanı: geri yükleme sırasında yazmalar durdurulur ve bağlantı kapatılır. */
export interface LiveDatabase {
  db: Database;
  /** Bekleyen tüm işlemler bittikten sonra bağlantıyı kapatır; sonrasında eski bağlantı her çağrıyı reddeder. */
  quiesceAndClose(): Promise<void>;
}

export type BackupStage = 'hazirlik' | 'anlik-goruntu' | 'veritabani-dogrulama' | 'dosyalar' | 'arsiv-dogrulama' | 'tamamlandi';
export type RestoreStage = 'okunuyor' | 'cikariliyor' | 'dogrulaniyor' | 'guvenlik-yedegi' | 'degistiriliyor' | 'kontrol' | 'tamamlandi';

/** Gerçek ilerleme: bilinen toplam bayt üzerinden. Toplam bilinmiyorsa yüzde gösterilmez. */
export interface Progress<S extends string> {
  stage: S;
  done: number;
  total: number | null;
}

/** İptal belirteci: aşamalar arasında ve her parçada kontrol edilir. */
export class CancelToken {
  private flag = false;
  cancel() {
    this.flag = true;
  }
  get cancelled() {
    return this.flag;
  }
}
