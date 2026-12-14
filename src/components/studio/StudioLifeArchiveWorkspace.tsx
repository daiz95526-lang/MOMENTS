import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  Edit3,
  Flag,
  Layers,
  Plus,
} from 'lucide-react';
import {
  useCreateLifeStage,
  useReorderLifeStages,
  useStudioLifeArchive,
  useUpdateLifeStage,
  useUpdateStudioMemory,
} from '../../data/studioClient';
import { EVENT_TYPE_LABEL, formatEventDateLong } from '../../../shared/format';
import type { DatePrecision, StudioLifeStageDTO, StudioMemorySummaryDTO } from '../../../shared/types';

interface StudioLifeArchiveWorkspaceProps {
  onNotify: (msg: string) => void;
}

export function StudioLifeArchiveWorkspace({ onNotify }: StudioLifeArchiveWorkspaceProps) {
  const { data: life, isLoading } = useStudioLifeArchive(true);
  const createStage = useCreateLifeStage();
  const updateStage = useUpdateLifeStage();
  const reorderStages = useReorderLifeStages();
  const updateMemory = useUpdateStudioMemory();

  const [stageFilter, setStageFilter] = useState<string>('all'); // 'all' | 'unstaged' | stageName
  const [milestoneOnly, setMilestoneOnly] = useState(false);

  // Create stage form
  const [newStageName, setNewStageName] = useState('');
  const [newStagePeriod, setNewStagePeriod] = useState('');
  const [newStageDesc, setNewStageDesc] = useState('');
  const [stageErr, setStageErr] = useState<string | null>(null);

  // Inline edit stage
  const [editingStageId, setEditingStageId] = useState<string | null>(null);
  const [editStageName, setEditStageName] = useState('');
  const [editStagePeriod, setEditStagePeriod] = useState('');
  const [editStageDesc, setEditStageDesc] = useState('');

  // Inline edit memory
  const [editingMemSlug, setEditingMemSlug] = useState<string | null>(null);
  const [memTitle, setMemTitle] = useState('');
  const [memSummary, setMemSummary] = useState('');
  const [memPrecision, setMemPrecision] = useState<DatePrecision>('unknown');
  const [memDateStart, setMemDateStart] = useState('');
  const [memDateEnd, setMemDateEnd] = useState('');

  const stages = useMemo(() => life?.stages ?? [], [life?.stages]);
  const memories = useMemo(() => life?.memories ?? [], [life?.memories]);

  const filteredMemories = useMemo(
    () =>
      memories.filter((m) => {
        if (milestoneOnly && !m.event.isMilestone && m.event.type !== 'milestone') return false;
        if (stageFilter === 'unstaged') return !m.event.lifeStage;
        if (stageFilter !== 'all') return m.event.lifeStage === stageFilter;
        return true;
      }),
    [memories, stageFilter, milestoneOnly],
  );

  const persistedStages = useMemo(() => stages.filter((s) => s.persisted), [stages]);

  const handleCreateStage = async (e: React.FormEvent) => {
    e.preventDefault();
    setStageErr(null);
    if (!newStageName.trim()) {
      setStageErr('请输入人生阶段名称。');
      return;
    }
    try {
      await createStage.mutateAsync({
        name: newStageName.trim(),
        periodLabel: newStagePeriod.trim() || null,
        description: newStageDesc.trim(),
      });
      setNewStageName('');
      setNewStagePeriod('');
      setNewStageDesc('');
      onNotify(`已创建人生阶段「${newStageName.trim()}」`);
    } catch (err) {
      setStageErr(err instanceof Error ? err.message : '创建阶段失败');
    }
  };

  const handleMoveStage = async (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= persistedStages.length) return;
    const ids = persistedStages.map((s) => s.id);
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    await reorderStages.mutateAsync(ids);
    onNotify('已更新人生阶段排序');
  };

  const startEditStage = (s: StudioLifeStageDTO) => {
    setEditingStageId(s.id);
    setEditStageName(s.name);
    setEditStagePeriod(s.periodLabel ?? '');
    setEditStageDesc(s.description);
    setStageErr(null);
  };

  const saveEditStage = async () => {
    if (!editingStageId || !editStageName.trim()) return;
    setStageErr(null);
    try {
      await updateStage.mutateAsync({
        stageId: editingStageId,
        patch: {
          name: editStageName.trim(),
          periodLabel: editStagePeriod.trim() || null,
          description: editStageDesc.trim(),
        },
      });
      setEditingStageId(null);
      onNotify('已更新人生阶段并同步关联记忆');
    } catch (err) {
      setStageErr(err instanceof Error ? err.message : '更新阶段失败');
    }
  };

  const startEditMemory = (m: StudioMemorySummaryDTO) => {
    setEditingMemSlug(m.event.slug);
    setMemTitle(m.event.title);
    setMemSummary(m.event.summary);
    setMemPrecision(m.event.date.precision);
    setMemDateStart(m.event.date.precision === 'unknown' ? '' : m.event.date.start);
    setMemDateEnd(m.event.date.precision === 'unknown' ? '' : (m.event.date.end ?? ''));
  };

  const saveEditMemory = async (slug: string) => {
    try {
      await updateMemory.mutateAsync({
        idOrSlug: slug,
        patch: {
          title: memTitle.trim(),
          summary: memSummary,
          datePrecision: memPrecision,
          dateStart: memPrecision === 'unknown' ? null : memDateStart.trim() || null,
          dateEnd: memPrecision === 'day' ? memDateEnd.trim() || null : null,
        },
      });
      setEditingMemSlug(null);
      onNotify('已保存记忆时间与说明');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存失败');
    }
  };

  if (isLoading || !life) {
    return <div className="st-empty-state st-empty-state--tall">正在加载人生档案…</div>;
  }

  return (
    <div className="st-curation-page">
      <div className="st-curation-header">
        <div>
          <h2>人生档案与里程碑</h2>
          <p className="st-muted">
            以真实记忆为基础整理人生阶段与重要里程碑，绝不自动生成或虚构未经确认的人生经历。
          </p>
        </div>
        <div className="st-curation-actions">
          <span className="st-status-pill">人生阶段 {life.stats.stageCount}</span>
          <span className="st-status-pill is-imported">里程碑 {life.stats.milestoneCount}</span>
          <span className="st-status-pill">未归阶段 {life.stats.unstagedCount}</span>
        </div>
      </div>

      {/* Life Stages Management */}
      <section className="st-panel">
        <div className="st-panel__head">
          <h3>
            <Layers size={15} /> 人生阶段管理
          </h3>
          <p className="st-muted">按个人真实经历自由定义阶段（例如：大学时光、初入职场），重命名时自动同步已关联记忆。</p>
        </div>

        <form className="st-life-create-form" onSubmit={handleCreateStage}>
          <input
            value={newStageName}
            maxLength={40}
            placeholder="新阶段名称（如：大学时光）"
            data-testid="life-stage-new-name"
            onChange={(e) => setNewStageName(e.target.value)}
          />
          <input
            value={newStagePeriod}
            maxLength={40}
            placeholder="时间段说明（可选，如 2022 – 2026）"
            data-testid="life-stage-new-period"
            onChange={(e) => setNewStagePeriod(e.target.value)}
          />
          <input
            value={newStageDesc}
            maxLength={300}
            placeholder="阶段简介（可选）"
            onChange={(e) => setNewStageDesc(e.target.value)}
          />
          <button
            type="submit"
            className="st-btn st-btn--primary st-btn--sm"
            disabled={createStage.isPending}
            data-testid="life-stage-create-btn"
          >
            <Plus size={14} />
            <span>创建阶段</span>
          </button>
        </form>
        {stageErr && <p className="st-error-text">{stageErr}</p>}

        {stages.length === 0 ? (
          <div className="st-empty-state">
            尚未定义任何人生阶段。可在上方按真实经历新建阶段，或直接为下方记忆标记人生里程碑。
          </div>
        ) : (
          <div className="st-life-stage-grid">
            {stages.map((st) => {
              const pIdx = persistedStages.findIndex((p) => p.id === st.id);
              const isEditing = editingStageId === st.id;
              const isSelected = stageFilter === st.name;

              return (
                <div
                  key={st.id}
                  className={`st-life-stage-card ${isSelected ? 'is-active' : ''}`}
                  data-testid={`life-stage-card-${st.name}`}
                >
                  {isEditing ? (
                    <div className="st-life-stage-edit">
                      <input
                        value={editStageName}
                        maxLength={40}
                        onChange={(e) => setEditStageName(e.target.value)}
                      />
                      <input
                        value={editStagePeriod}
                        maxLength={40}
                        placeholder="时间段说明（可选）"
                        onChange={(e) => setEditStagePeriod(e.target.value)}
                      />
                      <input
                        value={editStageDesc}
                        maxLength={300}
                        placeholder="阶段简介（可选）"
                        onChange={(e) => setEditStageDesc(e.target.value)}
                      />
                      <div className="st-gallery-note-edit__btns">
                        <button
                          type="button"
                          className="st-mini-btn"
                          onClick={() => setEditingStageId(null)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="st-mini-btn st-mini-btn--accent"
                          onClick={saveEditStage}
                        >
                          <Check size={12} />
                          <span>保存</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div
                        className="st-life-stage-card__head"
                        onClick={() => setStageFilter(isSelected ? 'all' : st.name)}
                      >
                        <div>
                          <strong>{st.name}</strong>
                          {st.periodLabel && <span className="st-muted"> · {st.periodLabel}</span>}
                        </div>
                        <span className="st-mono st-muted">
                          {st.memoryCount} 记忆 · {st.milestoneCount} 里程碑
                        </span>
                      </div>
                      {st.description && <p className="st-muted">{st.description}</p>}
                      <div className="st-life-stage-card__foot">
                        <button
                          type="button"
                          className="st-mini-btn"
                          onClick={() => setStageFilter(isSelected ? 'all' : st.name)}
                        >
                          {isSelected ? '显示全部' : '筛选此阶段'}
                        </button>
                        {st.persisted && (
                          <div className="st-scene-row__btns">
                            <button
                              type="button"
                              className="st-mini-btn"
                              title="编辑阶段"
                              onClick={() => startEditStage(st)}
                            >
                              <Edit3 size={12} />
                            </button>
                            <button
                              type="button"
                              className="st-mini-btn"
                              disabled={pIdx <= 0}
                              title="前移"
                              onClick={() => void handleMoveStage(pIdx, -1)}
                            >
                              <ArrowUp size={12} />
                            </button>
                            <button
                              type="button"
                              className="st-mini-btn"
                              disabled={pIdx < 0 || pIdx >= persistedStages.length - 1}
                              title="后移"
                              onClick={() => void handleMoveStage(pIdx, 1)}
                            >
                              <ArrowDown size={12} />
                            </button>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Filter Bar + Memories List */}
      <section className="st-panel">
        <div className="st-panel__head st-panel__head--row">
          <div>
            <h3>记忆里程碑与阶段归属（显示 {filteredMemories.length} 组）</h3>
          </div>
          <div className="st-curation-actions">
            <select
              className="st-select"
              style={{ width: 'auto', height: 32, padding: '0 10px' }}
              value={stageFilter}
              aria-label="按人生阶段筛选"
              onChange={(e) => setStageFilter(e.target.value)}
            >
              <option value="all">全部人生阶段</option>
              <option value="unstaged">尚未归入阶段</option>
              {stages.map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name} ({s.memoryCount})
                </option>
              ))}
            </select>

            <button
              type="button"
              className={`st-toggle-pill ${milestoneOnly ? 'is-active' : ''}`}
              data-testid="life-filter-milestone"
              onClick={() => setMilestoneOnly((v) => !v)}
            >
              <Flag size={12} />
              <span>仅看里程碑</span>
            </button>
          </div>
        </div>

        {filteredMemories.length === 0 ? (
          <div className="st-empty-state">当前筛选条件下暂无记忆事件。</div>
        ) : (
          <div className="st-life-mem-list">
            {filteredMemories.map((m) => {
              const isMs = Boolean(m.event.isMilestone);
              const isEditing = editingMemSlug === m.event.slug;
              return (
                <div
                  key={m.dbId}
                  className={`st-life-mem-row ${isMs ? 'is-milestone' : ''}`}
                  data-testid={`life-memory-row-${m.event.slug}`}
                >
                  <div className="st-life-mem-row__thumb">
                    {m.event.cover ? <img src={m.event.cover.thumb} alt="" loading="lazy" /> : null}
                  </div>

                  <div className="st-life-mem-row__main">
                    {isEditing ? (
                      <div className="st-life-mem-edit">
                        <div className="st-row-2">
                          <label className="st-field">
                            <span>标题</span>
                            <input
                              value={memTitle}
                              maxLength={80}
                              onChange={(e) => setMemTitle(e.target.value)}
                            />
                          </label>
                          <label className="st-field">
                            <span>日期精度</span>
                            <select
                              value={memPrecision}
                              onChange={(e) => setMemPrecision(e.target.value as DatePrecision)}
                            >
                              <option value="unknown">日期未知</option>
                              <option value="year">仅知年份 (YYYY)</option>
                              <option value="month">精确到月 (YYYY-MM)</option>
                              <option value="day">精确到日 (YYYY-MM-DD)</option>
                            </select>
                          </label>
                        </div>
                        {memPrecision !== 'unknown' && (
                          <div className="st-row-2">
                            <label className="st-field">
                              <span>开始日期</span>
                              <input
                                value={memDateStart}
                                placeholder={
                                  memPrecision === 'year'
                                    ? '2026'
                                    : memPrecision === 'month'
                                      ? '2026-06'
                                      : '2026-06-15'
                                }
                                onChange={(e) => setMemDateStart(e.target.value)}
                              />
                            </label>
                            {memPrecision === 'day' && (
                              <label className="st-field">
                                <span>结束日期（可选）</span>
                                <input
                                  value={memDateEnd}
                                  placeholder="YYYY-MM-DD"
                                  onChange={(e) => setMemDateEnd(e.target.value)}
                                />
                              </label>
                            )}
                          </div>
                        )}
                        <label className="st-field">
                          <span>记忆描述</span>
                          <textarea
                            rows={2}
                            value={memSummary}
                            maxLength={400}
                            onChange={(e) => setMemSummary(e.target.value)}
                          />
                        </label>
                        <div className="st-gallery-note-edit__btns">
                          <button
                            type="button"
                            className="st-mini-btn"
                            onClick={() => setEditingMemSlug(null)}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="st-mini-btn st-mini-btn--accent"
                            disabled={updateMemory.isPending}
                            onClick={() => void saveEditMemory(m.event.slug)}
                          >
                            <Check size={12} />
                            <span>保存修改</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="st-life-mem-row__title-line">
                          <strong>{m.event.title}</strong>
                          <span className="st-pill-subtle">{EVENT_TYPE_LABEL[m.event.type]}</span>
                          {isMs && (
                            <span className="st-badge st-badge--accent">
                              <Flag size={10} /> 人生里程碑
                            </span>
                          )}
                        </div>
                        <div className="st-life-mem-row__meta">
                          <span>
                            <Calendar size={12} /> {formatEventDateLong(m.event)}
                          </span>
                          <span>· {m.event.mediaCount} 张照片</span>
                          {m.event.place && <span>· {m.event.place.name}</span>}
                        </div>
                        {m.event.summary && <p className="st-muted">{m.event.summary}</p>}
                      </>
                    )}
                  </div>

                  {!isEditing && (
                    <div className="st-life-mem-row__controls">
                      <select
                        aria-label={`设置 ${m.event.title} 所属人生阶段`}
                        value={m.event.lifeStage ?? ''}
                        disabled={updateMemory.isPending}
                        data-testid={`life-stage-select-${m.event.slug}`}
                        onChange={async (e) => {
                          const val = e.target.value || null;
                          await updateMemory.mutateAsync({
                            idOrSlug: m.event.slug,
                            patch: { lifeStage: val },
                          });
                          onNotify(val ? `已归入人生阶段「${val}」` : '已清除人生阶段归属');
                        }}
                      >
                        <option value="">未归入阶段</option>
                        {stages.map((s) => (
                          <option key={s.id} value={s.name}>
                            {s.name}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        className={`st-toggle-pill ${isMs ? 'is-active' : ''}`}
                        disabled={updateMemory.isPending}
                        data-testid={`life-milestone-toggle-${m.event.slug}`}
                        onClick={async () => {
                          await updateMemory.mutateAsync({
                            idOrSlug: m.event.slug,
                            patch: { isMilestone: !isMs },
                          });
                          onNotify(!isMs ? `已将「${m.event.title}」标记为人生里程碑` : '已取消里程碑标记');
                        }}
                      >
                        <Flag size={12} />
                        <span>{isMs ? '取消里程碑' : '设为里程碑'}</span>
                      </button>

                      <button
                        type="button"
                        className="st-mini-btn"
                        title="编辑标题、日期与描述"
                        onClick={() => startEditMemory(m)}
                      >
                        <Edit3 size={12} />
                        <span>编辑</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
