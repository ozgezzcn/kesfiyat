// Sayfa içinde çalışan otomatik görsel QA kontrolleri (gerçek DOM ölçümleri; tahmin yok).
// Not: React Native Web'de hitSlop ve adjustsFontSizeToFit uygulanmaz — dokunma alanı ve tutar sığdırma
// bulguları native'de farklı olabilir; raporda "web notu" olarak işaretlenir.
export function pageQa() {
  const W = innerWidth;
  const H = innerHeight;
  const out = [];
  const leafTexts = [...document.querySelectorAll('body *')].filter((el) => {
    if (!el.textContent || !el.textContent.trim()) return false;
    return [...el.children].every((c) => !c.textContent || !c.textContent.trim());
  });
  const topmost = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const x = Math.min(Math.max(r.left + Math.min(r.width / 2, 8), 0), W - 1);
    const y = Math.min(Math.max(r.top + r.height / 2, 0), H - 1);
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
  };
  const inHScroll = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && p.scrollWidth > p.clientWidth + 1) return true;
    }
    return false;
  };
  const text = (el) => el.textContent.trim().replace(/\s+/g, ' ').slice(0, 70);

  // 1) Sayfa düzeyinde yatay taşma
  const sw = document.documentElement.scrollWidth;
  if (sw > W + 1) out.push({ type: 'yatay-tasma', severity: 'hata', detail: `belge genişliği ${sw}px > ${W}px` });

  // 2) Ekran kenarından taşan / kesilen metin
  for (const el of leafTexts) {
    const r = el.getBoundingClientRect();
    if (r.top >= H || r.bottom <= 0 || inHScroll(el)) continue;
    if ((r.right > W + 1 && r.left < W) || (r.left < -1 && r.right > 0)) {
      if (topmost(el)) out.push({ type: 'kenardan-tasma', severity: 'hata', text: text(el), detail: `x ${Math.round(r.left)}–${Math.round(r.right)}` });
    }
  }

  // 3) Metin kesilmesi (… ile kırpılan veya kutusundan taşan)
  for (const el of leafTexts) {
    const r = el.getBoundingClientRect();
    if (r.top >= H || r.bottom <= 0 || !topmost(el)) continue;
    const clippedX = el.scrollWidth > el.clientWidth + 1;
    const clippedY = el.scrollHeight > el.clientHeight + 2;
    if (!clippedX && !clippedY) continue;
    const money = /₺/.test(el.textContent);
    out.push({ type: money ? 'tutar-kesildi' : 'metin-kesildi', severity: money ? 'hata' : 'bilgi', text: text(el) });
  }

  // 3b) Kritik durum rozeti kesilmesi: "Teklif h…" gibi kırpılmış durum etiketi hatadır
  for (const badge of document.querySelectorAll('[data-testid=status-badge]')) {
    const r = badge.getBoundingClientRect();
    if (r.width < 1 || r.top >= H || r.bottom <= 0) continue;
    for (const el of badge.querySelectorAll('*')) {
      if (!el.textContent.trim() || [...el.children].some((c) => c.textContent.trim())) continue;
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2 || el.getBoundingClientRect().right > r.right + 1) {
        out.push({ type: 'durum-rozeti-kesildi', severity: 'hata', text: badge.getAttribute('aria-label') || text(el) });
      }
    }
  }

  // 3c) Kritik uyarılar: finans ve yedekleme uyarıları görünür alandaysa TAMAMI görünür olmalı ve
  //     sabit alt çubuk / başka öğe tarafından örtülmemeli (ekran okuyucu rolü: alert)
  for (const al of document.querySelectorAll('[data-testid=finance-alert],[data-testid=critical-alert]')) {
    const r = al.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= H) continue;
    const label = text(al);
    if (al.getAttribute('role') !== 'alert') out.push({ type: 'kritik-uyari-rolu-yok', severity: 'hata', text: label });
    // Görünür alanda ama sabit alt çubuk vb. tarafından örtülüyor mu (kaydırmadan önce)?
    let coveredBy = '';
    let coveredAt = 0;
    if (r.top >= -1 && r.bottom <= H + 1) {
      for (const f of [0.1, 0.5, 0.9]) {
        const hit = document.elementFromPoint(Math.min(W - 1, r.left + r.width / 2), r.top + r.height * f);
        if (hit && !al.contains(hit)) {
          coveredBy = hit.getAttribute('aria-label') || text(hit);
          coveredAt = f;
          break;
        }
      }
      if (coveredBy && al.dataset.testid === 'finance-alert') {
        out.push({ type: 'kritik-uyari-ortulu', severity: 'hata', text: label, detail: `${Math.round(coveredAt * 100)}% yüksekliğinde üstte: ${coveredBy}` });
        continue;
      }
    }
    if (r.top < -1 || r.bottom > H + 1 || coveredBy) {
      // Finans uyarısı (fazla ödeme) göründüğü anda tam görünür olmalı (otomatik kaydırma)
      if (al.dataset.testid === 'finance-alert') {
        out.push({ type: 'kritik-uyari-kismen-gorunur', severity: 'hata', text: label, detail: `y ${Math.round(r.top)}–${Math.round(r.bottom)} / ${H}` });
        continue;
      }
      // Diğerleri: yalnızca kaydırma kesiti mi, yoksa gerçekten erişilemez mi? Uyarıyı kaydırıp ölç, kaydırmayı geri al.
      const scrollers = [];
      for (let p = al.parentElement; p; p = p.parentElement) if (p.scrollHeight > p.clientHeight + 1) scrollers.push([p, p.scrollTop]);
      al.scrollIntoView({ block: 'center', behavior: 'instant' });
      const q = al.getBoundingClientRect();
      let reachable = q.top >= -1 && q.bottom <= H + 1;
      let blocker = '';
      if (reachable) {
        for (const f of [0.1, 0.5, 0.9]) {
          const hit = document.elementFromPoint(Math.min(W - 1, q.left + q.width / 2), q.top + q.height * f);
          if (hit && !al.contains(hit)) {
            reachable = false;
            blocker = hit.getAttribute('aria-label') || text(hit);
            break;
          }
        }
      }
      for (const [p, top] of scrollers) p.scrollTop = top;
      out.push(
        reachable
          ? { type: 'kritik-uyari-kaydirma-kesiti', severity: 'bilgi', text: label, detail: coveredBy ? `görüntüde sabit öğe altında (${coveredBy}); kaydırınca tamamı görünür ve örtülmüyor` : 'görüntüde kaydırma nedeniyle kesik; kaydırınca tamamı görünür ve örtülmüyor' }
          : { type: 'kritik-uyari-erisilemez', severity: 'hata', text: label, detail: blocker ? `kaydırınca da örtülüyor: ${blocker}` : 'kaydırınca da tamamı görünür alana sığmıyor' },
      );
      continue;
    }
  }

  // 4) Çakışan butonlar (görünür etkileşimli öğelerin kesişimi)
  const buttons = [...document.querySelectorAll('[role=button],[role=link],[role=radio],[role=checkbox],[role=tab],input,textarea')].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top < H && r.bottom > 0 && topmost(el);
  });
  const visibleRect = (el) => {
    const r = el.getBoundingClientRect();
    let box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const st = getComputedStyle(p);
      if (st.overflowX === 'visible' && st.overflowY === 'visible') continue;
      const q = p.getBoundingClientRect();
      box = { left: Math.max(box.left, q.left), top: Math.max(box.top, q.top), right: Math.min(box.right, q.right), bottom: Math.min(box.bottom, q.bottom) };
    }
    return box;
  };
  for (let i = 0; i < buttons.length; i++) {
    for (let j = i + 1; j < buttons.length; j++) {
      const a = buttons[i];
      const b = buttons[j];
      if (a.contains(b) || b.contains(a)) continue;
      // sabit sekme çubuğunun altından kayan liste satırı çakışma değildir
      if (a.getAttribute('role') === 'tab' || b.getAttribute('role') === 'tab' || a.closest('[role=tab]') || b.closest('[role=tab]')) continue;
      if ([a, b].some((x) => x.getAttribute('aria-label') === 'Yeni oluştur')) continue;
      // geçici bildirim (toast, role=alert) içeriğin üstünde bilinçli olarak yüzer — çakışma değil
      if ([a, b].some((x) => x.closest('[role=alert]'))) continue;
      // form alanı sabit alt çubuğun altından kayar (alt çubuk opak) — çakışma değil
      if ([a, b].some((x) => x.matches('input,textarea'))) continue;
      // Görünür alan: kaydırma kapsayıcısının kırptığı kısım çakışma sayılmaz (satır kaydırma alanının sınırında kesilir)
      const ra = visibleRect(a);
      const rb = visibleRect(b);
      const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (ox > 4 && oy > 4) out.push({ type: 'buton-cakismasi', severity: 'hata', text: `${a.getAttribute('aria-label') || text(a)} ↔ ${b.getAttribute('aria-label') || text(b)}` });
    }
  }

  // 5) Küçük dokunma alanı (< 44 pt) — web'de hitSlop görünmez, native'de daha büyük olabilir
  for (const el of buttons) {
    if (el.matches('input,textarea')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 44 || r.height < 44) {
      const s = el.getAttribute('aria-label') || text(el);
      out.push({ type: 'kucuk-dokunma-alani', severity: 'bilgi', text: s, detail: `${Math.round(r.width)}×${Math.round(r.height)}` });
    }
  }

  // 6) Kontrast (WCAG AA): metin rengi ile ilk opak arka plan
  const lum = (c) => {
    const m = c.match(/[\d.]+/g);
    if (!m) return null;
    const [r, g, b] = m.slice(0, 3).map((v) => {
      const s = Number(v) / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const alpha = (c) => {
    const m = c.match(/[\d.]+/g);
    return m && m.length > 3 ? Number(m[3]) : 1;
  };
  for (const el of leafTexts) {
    const r = el.getBoundingClientRect();
    if (r.top >= H || r.bottom <= 0 || !topmost(el)) continue;
    const cs = getComputedStyle(el);
    if (alpha(cs.color) < 0.5 || Number(cs.opacity) < 0.6) continue;
    let bg = null;
    for (let p = el; p; p = p.parentElement) {
      const b = getComputedStyle(p).backgroundColor;
      if (alpha(b) > 0.9) {
        bg = b;
        break;
      }
    }
    if (!bg) bg = 'rgb(255,255,255)';
    const L1 = lum(cs.color);
    const L2 = lum(bg);
    if (L1 == null || L2 == null) continue;
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.6 && Number(cs.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) out.push({ type: 'dusuk-kontrast', severity: ratio < 3 ? 'hata' : 'bilgi', text: text(el), detail: `${ratio.toFixed(2)}:1 (${cs.color} / ${bg})` });
  }
  return out;
}

// Kaydırılabilir alanlar en alta indirilince içerik sekme çubuğu altında kalıyor mu?
export function tabBarQa() {
  const H = innerHeight;
  const tab = document.querySelector('[role=tab][aria-label="Ana Sayfa"]');
  const bar = tab && tab.parentElement;
  if (!bar) return [];
  const barTop = bar.getBoundingClientRect().top;
  // gizli (yığında arkada kalan) ekranın sekme çubuğu sayılmaz
  if (barTop >= H || barTop < H / 2) return [];
  const out = [];
  const scrollers = [...document.querySelectorAll('body *')].filter((el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1 && r.height > 100 && r.top < H;
  });
  for (const sc of scrollers) {
    const before = sc.scrollTop;
    sc.scrollTop = sc.scrollHeight;
    const leaves = [...sc.querySelectorAll('*')].filter((el) => el.textContent.trim() && [...el.children].every((c) => !c.textContent.trim()));
    const last = leaves.map((el) => el.getBoundingClientRect()).filter((r) => r.height > 0 && r.width > 0).sort((a, b) => b.bottom - a.bottom)[0];
    // Kaydırma alanı sekme çubuğunun üstünde bitiyorsa içerik zaten çubuk altına giremez.
    if (last && sc.getBoundingClientRect().bottom > barTop + 1 && last.bottom > barTop + 1) out.push({ type: 'sekme-cubugu-altinda', severity: 'hata', detail: `son içerik alt kenarı ${Math.round(last.bottom)} > sekme çubuğu ${Math.round(barTop)}` });
    sc.scrollTop = before;
  }
  return out;
}
