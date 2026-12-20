// Web demo dışa aktarımı: paket varlıkları Wrangler'ın yüklemediği node_modules klasörü yerine /assets/vendor/ altına.
type Asset = { httpServerLocation: string; name: string; type: string };
type Plugin = ((asset: Asset) => Asset) & { rewriteHttpServerLocation: (location: string) => string };

const plugin = jest.requireActual<Plugin>('../../scripts/demo/assetPathPlugin');

describe('assetPathPlugin (web demo dışa aktarımı)', () => {
  it('dışa aktarım yolundaki node_modules bölümünü vendor yapar', () => {
    const asset = { httpServerLocation: '/assets?export_path=/assets/node_modules/expo-sqlite/web/wa-sqlite', name: 'wa-sqlite', type: 'wasm' };
    const out = plugin(asset);
    expect(out.httpServerLocation).toBe('/assets?export_path=/assets/vendor/expo-sqlite/web/wa-sqlite');
    expect(out.name).toBe('wa-sqlite');
    expect(asset.httpServerLocation).toContain('node_modules'); // girdi değiştirilmez
  });

  it('iç içe node_modules ve kapsamlı paketler', () => {
    expect(plugin.rewriteHttpServerLocation('/assets?export_path=/assets/node_modules/@expo/vector-icons/node_modules/x/Fonts')).toBe(
      '/assets?export_path=/assets/vendor/@expo/vector-icons/vendor/x/Fonts',
    );
  });

  it('proje varlıklarına ve adında node_modules geçen klasörlere dokunmaz', () => {
    const own = { httpServerLocation: '/assets?export_path=/assets/assets/images', name: 'icon', type: 'png' };
    expect(plugin(own)).toBe(own);
    expect(plugin.rewriteHttpServerLocation('/assets?export_path=/assets/my_node_modules_x/a')).toBe('/assets?export_path=/assets/my_node_modules_x/a');
  });

  it('geliştirme sunucusu adreslerine (unstable_path) dokunmaz', () => {
    const dev = { httpServerLocation: '/assets/?unstable_path=.%2Fnode_modules%2Fexpo-sqlite%2Fweb%2Fwa-sqlite', name: 'wa-sqlite', type: 'wasm' };
    expect(plugin(dev)).toBe(dev);
  });
});
