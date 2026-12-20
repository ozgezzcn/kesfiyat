import { NAVIGATE_MESSAGE, navigationTarget } from './frameMessages';

const O = 'https://kesfiyat-demo.pages.dev';

describe('tanıtım sayfası → önizleme mesajları', () => {
  it('aynı kökenden gelen izinli uygulama yollarını kabul eder', () => {
    for (const href of ['/photo/p3', '/quote/q43', '/job/j43', '/job/j43/plan?kind=montaj']) expect(navigationTarget({ type: NAVIGATE_MESSAGE, href }, O, O)).toBe(href);
  });

  it('başka kökeni, dış adresleri ve bilinmeyen mesajları reddeder', () => {
    expect(navigationTarget({ type: NAVIGATE_MESSAGE, href: '/photo/p3' }, 'https://evil.example', O)).toBeNull();
    expect(navigationTarget({ type: NAVIGATE_MESSAGE, href: 'https://evil.example' }, O, O)).toBeNull();
    expect(navigationTarget({ type: NAVIGATE_MESSAGE, href: '//evil.example/x' }, O, O)).toBeNull();
    expect(navigationTarget({ type: NAVIGATE_MESSAGE, href: '/settings/backup' }, O, O)).toBeNull();
    expect(navigationTarget({ type: 'other', href: '/photo/p3' }, O, O)).toBeNull();
    expect(navigationTarget('x', O, O)).toBeNull();
  });
});
