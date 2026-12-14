import { useState } from 'react';
import { Check, Edit3, FolderKanban, Plus, Star, Tag } from 'lucide-react';
import {
  useCreateStudioTag,
  useStudioAssets,
  useUpdateStudioAsset,
  useUpdateStudioTag,
  useUpdateTagAssetLinks,
} from '../../data/studioClient';
import { EVENT_TYPE_LABEL, TAG_CATEGORY_LABEL } from '../../../shared/format';
import type { EventType, StudioTagDTO, TagCategory } from '../../../shared/types';

interface StudioTagsWorkspaceProps {
  tags: StudioTagDTO[];
  eventTypeCounts: Record<EventType, number>;
  onJumpToMemoriesByType: (type: EventType) => void;
  onJumpToLibraryByTag: (tagId: string) => void;
  onJumpToGallery?: () => void;
  onNotify: (msg: string) => void;
}

export function StudioTagsWorkspace({
  tags,
  eventTypeCounts,
  onJumpToMemoriesByType,
  onJumpToLibraryByTag,
  onJumpToGallery,
  onNotify,
}: StudioTagsWorkspaceProps) {
  const createTag = useCreateStudioTag();
  const updateTag = useUpdateStudioTag();
  const updateTagLinks = useUpdateTagAssetLinks();
  const updateAsset = useUpdateStudioAsset();

  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<TagCategory>('theme');
  const [formErr, setFormErr] = useState<string | null>(null);

  const [selectedTagId, setSelectedTagId] = useState<string | null>(tags[0]?.id ?? null);
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState<TagCategory>('general');

  const { data: allAssetsPage } = useStudioAssets({ limit: 200, sort: 'imported' });
  const allAssets = allAssetsPage?.items ?? [];

  const activeTag = tags.find((t) => t.id === selectedTagId) ?? tags[0] ?? null;
  const featuredAssets = allAssets.filter((a) => a.isFeatured);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    if (!newName.trim()) {
      setFormErr('请输入标签名称。');
      return;
    }
    try {
      const created = await createTag.mutateAsync({
        name: newName.trim(),
        category: newCategory,
      });
      setNewName('');
      setSelectedTagId(created.id);
      onNotify(`已创建标签 #${created.name}`);
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : '创建标签失败');
    }
  };

  const handleStartEdit = (t: StudioTagDTO) => {
    setEditingTagId(t.id);
    setEditName(t.name);
    setEditCategory(t.category);
    setFormErr(null);
  };

  const handleSaveEdit = async () => {
    if (!editingTagId || !editName.trim()) return;
    setFormErr(null);
    try {
      const updated = await updateTag.mutateAsync({
        tagId: editingTagId,
        patch: { name: editName.trim(), category: editCategory },
      });
      setEditingTagId(null);
      onNotify(`已更新标签 #${updated.name}`);
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : '更新标签失败');
    }
  };

  return (
    <div className="st-tags-page">
      {/* 1. Event Categories (Distinct from Photo Tags) */}
      <section className="st-panel">
        <div className="st-panel__head">
          <div>
            <h3>
              <FolderKanban size={15} /> 事件类别（记忆级固定语义）
            </h3>
            <p className="st-muted">
              用于定义记忆事件的叙事主题，独立于照片级自由标签；点击可跳转筛选对应记忆。
            </p>
          </div>
        </div>
        <div className="st-type-grid">
          {(Object.keys(EVENT_TYPE_LABEL) as EventType[]).map((type) => (
            <button
              key={type}
              type="button"
              className="st-type-card"
              onClick={() => onJumpToMemoriesByType(type)}
            >
              <span className="st-type-card__name">{EVENT_TYPE_LABEL[type]}</span>
              <span className="st-type-card__count st-mono">{eventTypeCounts[type] ?? 0} 组记忆</span>
            </button>
          ))}
        </div>
      </section>

      {/* 2. Photo-level Tags Management & Batch Association */}
      <section className="st-panel">
        <div className="st-panel__head">
          <div>
            <h3>
              <Tag size={15} /> 照片级标签管理（共 {tags.length} 个）
            </h3>
            <p className="st-muted">
              用于跨记忆的摄影主题发现与艺术馆策展（人工主动标记，绝不自动虚构画面或人物身份）。
            </p>
          </div>
        </div>

        <form className="st-tag-create-bar" onSubmit={handleCreate}>
          <input
            value={newName}
            maxLength={32}
            placeholder="输入新标签名称（如：夜景、建筑几何、海风、胶片感）"
            data-testid="studio-tag-new-name"
            onChange={(e) => setNewName(e.target.value)}
          />
          <select
            value={newCategory}
            data-testid="studio-tag-new-category"
            onChange={(e) => setNewCategory(e.target.value as TagCategory)}
          >
            {(Object.keys(TAG_CATEGORY_LABEL) as TagCategory[]).map((k) => (
              <option key={k} value={k}>
                分组：{TAG_CATEGORY_LABEL[k]}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="st-btn st-btn--primary"
            disabled={createTag.isPending}
            data-testid="studio-tag-create-btn"
          >
            <Plus size={15} />
            <span>创建标签</span>
          </button>
        </form>
        {formErr && <p className="st-error-text">{formErr}</p>}

        <div className="st-tags-split">
          <div className="st-tag-list">
            {tags.length === 0 ? (
              <div className="st-empty-state">尚未创建任何标签，请在上方创建第一个照片级标签。</div>
            ) : (
              tags.map((t) => {
                const isSelected = activeTag?.id === t.id;
                const isEditing = editingTagId === t.id;
                return (
                  <div
                    key={t.id}
                    className={`st-tag-row ${isSelected ? 'is-active' : ''}`}
                    onClick={() => !isEditing && setSelectedTagId(t.id)}
                  >
                    {isEditing ? (
                      <div className="st-tag-row__edit" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={editName}
                          maxLength={32}
                          onChange={(e) => setEditName(e.target.value)}
                        />
                        <select
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value as TagCategory)}
                        >
                          {(Object.keys(TAG_CATEGORY_LABEL) as TagCategory[]).map((k) => (
                            <option key={k} value={k}>
                              {TAG_CATEGORY_LABEL[k]}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="st-mini-btn st-mini-btn--accent"
                          onClick={handleSaveEdit}
                        >
                          <Check size={12} />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="st-tag-row__info">
                          <span className="st-tag-row__name">#{t.name}</span>
                          <span className="st-pill-subtle">{TAG_CATEGORY_LABEL[t.category]}</span>
                        </div>
                        <div className="st-tag-row__meta">
                          <span className="st-mono st-muted">
                            {t.assetCount} 照 · {t.memoryCount} 记忆
                          </span>
                          <button
                            type="button"
                            className="st-mini-btn"
                            title="编辑标签名称与分组"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStartEdit(t);
                            }}
                          >
                            <Edit3 size={12} />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="st-tag-assign">
            {!activeTag ? (
              <div className="st-empty-state">选择左侧标签即可批量关联或取消关联照片。</div>
            ) : (
              <>
                <div className="st-tag-assign__head">
                  <div>
                    <strong>#{activeTag.name}</strong>
                    <span className="st-muted">
                      {' '}
                      · 点击下方照片快速切换关联状态（已关联 {activeTag.assetCount} 张）
                    </span>
                  </div>
                  <button
                    type="button"
                    className="st-mini-btn"
                    onClick={() => onJumpToLibraryByTag(activeTag.id)}
                  >
                    在媒体库筛选
                  </button>
                </div>

                <div className="st-tag-photo-grid">
                  {allAssets.map((a) => {
                    const hasTag = a.tagRefs.some((tr) => tr.id === activeTag.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        className={`st-tag-photo ${hasTag ? 'is-tagged' : ''}`}
                        disabled={updateTagLinks.isPending}
                        onClick={async () => {
                          await updateTagLinks.mutateAsync({
                            tagId: activeTag.id,
                            ...(hasTag ? { removeAssetIds: [a.id] } : { addAssetIds: [a.id] }),
                          });
                          onNotify(
                            hasTag
                              ? `已移除标签 #${activeTag.name}`
                              : `已为照片添加标签 #${activeTag.name}`,
                          );
                        }}
                      >
                        <img src={a.thumb} alt="" loading="lazy" />
                        <span className="st-tag-photo__mark">{hasTag ? <Check size={12} /> : null}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* 3. Featured Photography Curation */}
      <section className="st-panel">
        <div className="st-panel__head st-panel__head--row">
          <div>
            <h3>
              <Star size={15} /> 精选摄影清单（共 {featuredAssets.length} 张）
            </h3>
            <p className="st-muted">
              独立于单个记忆的照片级精选标记，可在「摄影艺术馆」中拖拽排序与集中策展。
            </p>
          </div>
          {onJumpToGallery && (
            <button type="button" className="st-mini-btn st-mini-btn--accent" onClick={onJumpToGallery}>
              前往摄影艺术馆策展
            </button>
          )}
        </div>
        {featuredAssets.length === 0 ? (
          <div className="st-empty-state">
            暂无标记为「精选摄影」的照片。可在媒体库右侧检查器中一键标记。
          </div>
        ) : (
          <div className="st-featured-strip">
            {featuredAssets.map((a) => (
              <div key={a.id} className="st-featured-card">
                <img src={a.thumb} alt="" loading="lazy" />
                <div className="st-featured-card__bar">
                  <span title={a.originalFilename ?? a.id}>
                    {a.originalFilename ?? a.id.slice(-8)}
                  </span>
                  <button
                    type="button"
                    className="st-mini-btn"
                    title="取消精选"
                    onClick={async () => {
                      await updateAsset.mutateAsync({
                        assetId: a.id,
                        patch: { isFeatured: false },
                      });
                      onNotify('已取消精选摄影标记');
                    }}
                  >
                    取消
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
