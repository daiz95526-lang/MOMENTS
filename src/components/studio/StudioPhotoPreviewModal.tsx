import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, Star, X } from 'lucide-react';
import {
  COORD_SOURCE_LABEL,
  formatByteSize,
  formatTakenAt,
  GEO_PRECISION_LABEL,
  TAKEN_SOURCE_LABEL,
} from '../../../shared/format';
import type { StudioAssetDTO } from '../../../shared/types';
import { SpatialHalo } from '../ambient/SpatialHalo';

interface StudioPhotoPreviewModalProps {
  asset: StudioAssetDTO | null;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}

function pickPreviewSrc(asset: StudioAssetDTO): string {
  const display = asset.variants.find((v) => v.purpose === 'display');
  const viewer = asset.variants.find((v) => v.purpose === 'viewer');
  const preview = asset.variants.find((v) => v.purpose === 'preview');
  return display?.src ?? viewer?.src ?? preview?.src ?? asset.thumb;
}

export function StudioPhotoPreviewModal({
  asset,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
}: StudioPhotoPreviewModalProps) {
  useEffect(() => {
    if (!asset) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && hasPrev) onPrev();
      else if (e.key === 'ArrowRight' && hasNext) onNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [asset, hasPrev, hasNext, onPrev, onNext, onClose]);

  if (!asset) return null;

  const src = pickPreviewSrc(asset);

  return (
    <div
      className="st-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="照片预览与原件属性"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="st-lightbox__stage">
        <button
          type="button"
          className="st-lightbox__close"
          aria-label="关闭预览"
          onClick={onClose}
        >
          <X size={20} />
        </button>

        {hasPrev && (
          <button
            type="button"
            className="st-lightbox__nav st-lightbox__nav--prev"
            aria-label="上一张"
            onClick={onPrev}
          >
            <ChevronLeft size={22} />
          </button>
        )}

        <div className="st-lightbox__photo-wrap">
          <SpatialHalo asset={asset} variant="preview" active />
          <img
            src={src}
            alt={asset.caption || asset.originalFilename || ''}
            className="st-lightbox__img"
            style={asset.lqip ? { backgroundImage: `url(${asset.lqip})` } : undefined}
          />
        </div>

        {hasNext && (
          <button
            type="button"
            className="st-lightbox__nav st-lightbox__nav--next"
            aria-label="下一张"
            onClick={onNext}
          >
            <ChevronRight size={22} />
          </button>
        )}
      </div>

      <aside className="st-lightbox__meta">
        <div className="st-lightbox__head">
          <div className="st-lightbox__title">
            {asset.originalFilename || asset.id}
          </div>
          {asset.isFeatured && (
            <span className="st-badge st-badge--accent">
              <Star size={11} /> 精选摄影
            </span>
          )}
        </div>

        {asset.caption && <p className="st-lightbox__caption">{asset.caption}</p>}

        <div className="st-kv-block">
          <h4>原件与规格（只读）</h4>
          <dl className="st-kv">
            <dt>原始尺寸</dt>
            <dd className="st-mono">
              {asset.width} × {asset.height} ({asset.frameClass})
            </dd>
            <dt>原始格式</dt>
            <dd className="st-mono">
              {(asset.originalFormat ?? '—').toUpperCase()} · {formatByteSize(asset.originalByteSize)}
            </dd>
            <dt>SHA-256</dt>
            <dd className="st-mono" title={asset.originalSha256 ?? ''}>
              {asset.originalSha256 ? `${asset.originalSha256.slice(0, 16)}…` : '—'}
            </dd>
            <dt>原件版本</dt>
            <dd>v{asset.currentVersionNumber ?? 1}（共 {asset.versionCount} 版）</dd>
            <dt>派生规格</dt>
            <dd className="st-mono">
              {asset.variants.map((v) => `${v.w}w`).join(' / ') || '—'}
            </dd>
          </dl>
        </div>

        <div className="st-kv-block">
          <h4>拍摄与位置信息</h4>
          <dl className="st-kv">
            <dt>拍摄时间</dt>
            <dd>{formatTakenAt(asset.takenAt, asset.takenPrecision, asset.takenTzOffset)}</dd>
            <dt>日期来源</dt>
            <dd>{TAKEN_SOURCE_LABEL[asset.takenSource]}</dd>
            {asset.memoryDateRef && (
              <>
                <dt>记忆参考</dt>
                <dd>
                  {asset.memoryDateRef.memoryTitle} · {asset.memoryDateRef.label}（仅参考）
                </dd>
              </>
            )}
            <dt>拍摄地点</dt>
            <dd>
              {asset.place ? `${asset.place.name}${asset.place.region ? ` · ${asset.place.region}` : ''}` : '未记录'}
            </dd>
            {asset.place && (
              <>
                <dt>坐标来源</dt>
                <dd>
                  {COORD_SOURCE_LABEL[asset.place.coordSource ?? 'unknown']} ·{' '}
                  {GEO_PRECISION_LABEL[asset.place.geoPrecision ?? 'unknown']}
                </dd>
              </>
            )}
            {asset.exif?.model && (
              <>
                <dt>设备</dt>
                <dd>{[asset.exif.make, asset.exif.model].filter(Boolean).join(' ')}</dd>
              </>
            )}
            {asset.exif?.lens && (
              <>
                <dt>镜头</dt>
                <dd>{asset.exif.lens}</dd>
              </>
            )}
            {(asset.exif?.focalLength || asset.exif?.aperture || asset.exif?.shutter || asset.exif?.iso) && (
              <>
                <dt>曝光</dt>
                <dd className="st-mono">
                  {[
                    asset.exif.focalLength,
                    asset.exif.aperture,
                    asset.exif.shutter,
                    asset.exif.iso ? `ISO ${asset.exif.iso}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </dd>
              </>
            )}
          </dl>
        </div>

        {asset.ambientPalette && (
          <div className="st-kv-block">
            <h4>本地环境光色板</h4>
            <div className="st-swatches">
              {(
                [
                  ['主光', asset.ambientPalette.primary],
                  ['辅光', asset.ambientPalette.secondary],
                  ['高光', asset.ambientPalette.highlight],
                  ['暗部', asset.ambientPalette.shadow],
                ] as const
              ).map(([label, rgb]) => (
                <div key={label} className="st-swatch">
                  <span
                    className="st-swatch__dot"
                    style={{ background: `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})` }}
                  />
                  <span>{label}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
