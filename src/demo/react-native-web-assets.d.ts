/** react-native-web varlık kaydı (tip bildirimi paketle gelmez). Yalnızca web demo örnek fotoğrafı kullanır. */
declare module 'react-native-web/dist/modules/AssetRegistry' {
  export interface PackagerAsset {
    httpServerLocation: string;
    name: string;
    type: string;
    scales: number[];
  }
  export function getAssetByID(assetId: number): PackagerAsset | undefined;
}
