import { addPhoto } from '../../database/repositories/core';
import { jobExists, nextPhotoTitle, photoExists } from '../../database/repositories/photos';
import type { RepoContext } from '../../database/repositories/context';
import { newId } from '../../utils/ids';
import { expoImageDeriver, expoPhotoFiles } from './expoPhotoFiles';
import { importPhoto, recoverPendingImports, type PhotoDb, type PickedAsset } from './photoImport';

export function photoDb(ctx: RepoContext): PhotoDb {
  return {
    jobExists: (jobId) => jobExists(ctx, jobId),
    nextTitle: (jobId) => nextPhotoTitle(ctx, jobId),
    insert: async (p) => {
      await addPhoto(ctx, p);
    },
    photoExists: (id) => photoExists(ctx, id),
  };
}

export function importPickedPhoto(ctx: RepoContext, jobId: string, asset: PickedAsset) {
  return importPhoto(expoPhotoFiles, expoImageDeriver, photoDb(ctx), { jobId, asset, newId: () => newId('p') });
}

export function recoverPhotos(ctx: RepoContext) {
  return recoverPendingImports(expoPhotoFiles, photoDb(ctx));
}
