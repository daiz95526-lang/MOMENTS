import { useEffect } from 'react';
import type { AmbientAssetLike } from '../../shared/ambient';
import type { CinemaThemeId } from '../../shared/types';
import {
  ambientEngine,
  type AmbientSceneId,
  type AmbientSourceLayer,
} from '../ambient/ambientEngine';

/**
 * Backward-compatible ambient color trigger routed into the unified AmbientVisualEngine.
 * Components can pass an explicit priority layer (`scene-default`, `page-primary`,
 * `hover-preview`, `explicit-select`, `viewer-overlay`, `cinema-playback`) so multiple
 * surfaces never fight over global light field ownership.
 */
export function applyAmbient(
  media: AmbientAssetLike | null | undefined,
  options: {
    layer?: AmbientSourceLayer;
    label?: string;
    cinemaTheme?: CinemaThemeId | null;
    immediate?: boolean;
  } = {},
) {
  const layer = options.layer ?? 'page-primary';
  if (!media) {
    if (options.layer) {
      ambientEngine.clearSource(layer);
    }
    return;
  }
  ambientEngine.setSource(layer, media, {
    label: options.label,
    cinemaTheme: options.cinemaTheme,
    immediate: options.immediate,
  });
}

/**
 * Declarative bridge registering a page's ambient light source & scene profile
 * into the single root-mounted `<GlobalAmbientStage />`.
 * Renders zero duplicate full-screen background DOM layers.
 */
export function AmbientBackdrop({
  media,
  scene,
  layer = 'scene-default',
  label,
  intensity,
}: {
  media?: AmbientAssetLike | null;
  scene?: AmbientSceneId;
  layer?: AmbientSourceLayer;
  label?: string;
  /** Legacy prop preserved for compatibility; scene art direction governs intensity */
  intensity?: number;
  showPhotoWash?: boolean;
}) {
  void intensity;

  useEffect(() => {
    if (scene) {
      ambientEngine.setScene(scene);
    }
  }, [scene]);

  useEffect(() => {
    if (media) {
      ambientEngine.setSource(layer, media, { label });
    } else {
      ambientEngine.clearSource(layer);
    }
  }, [media, layer, label]);

  return null;
}
