/**
 * HealthStory.jsx
 *
 * Health Stories module for Arogya Play.
 * Handles two story types from kidsStories.js:
 *
 *   type: 'pages'       — classic paginated story (original four).
 *                         Unchanged from the previous implementation.
 *
 *   type: 'interactive' — scene-based interactive story (new).
 *                         Rendered by InteractiveStoryPlayer (below).
 *
 * Props:
 *   uid        {string}   — Firebase uid (or 'guest'), needed for once-ever XP
 *   onBack     {function} — return to Arogya Play hub
 *   onXpEarned {function(itemId, category, points)} — deduped in KidsZone
 */

import React, { useCallback, useState } from 'react';
import PrimaryButton from '../PrimaryButton';
import kidsStories from '../../data/kidsStories';
import { getStoryImages } from '../../lib/storyImages';
import { markStoryComplete, isStoryComplete } from '../../lib/kidsProgress';

// ── Shared atoms ──────────────────────────────────────────────────────────────

const KidsGlassCard = ({ children, className = '', style = {} }) => (
  <div
    style={{
      background: 'rgba(255,255,255,0.88)',
      backdropFilter: 'blur(20px) saturate(170%)',
      WebkitBackdropFilter: 'blur(20px) saturate(170%)',
      border: '1px solid rgba(255,255,255,0.92)',
      borderRadius: '18px',
      boxShadow: '0 4px 18px rgba(88,86,214,0.07), 0 1px 5px rgba(30,31,59,0.04)',
      ...style,
    }}
    className={className}
  >
    {children}
  </div>
);

const KidsBackBtn = ({ onClick, label, children }) => (
  <button
    onClick={onClick}
    className="text-[13px] text-brand-indigo font-semibold font-display hover:text-brand-indigo/75 transition-colors focus:outline-none focus:ring-2 focus:ring-brand-indigo/40 rounded px-1"
    aria-label={label}
  >
    {children}
  </button>
);

// ── Progress dots (module-level to satisfy react-hooks/rules-of-hooks) ───────
const StoryProgressDots = ({ scenes, sceneIdx }) => (
  <div
    className="flex items-center justify-center gap-2"
    role="progressbar"
    aria-valuenow={sceneIdx + 1}
    aria-valuemin={1}
    aria-valuemax={scenes.length}
    aria-label={`Scene ${sceneIdx + 1} of ${scenes.length}`}
  >
    {scenes.map((_, i) => (
      <div
        key={i}
        className={`rounded-full transition-all duration-300 ${
          i < sceneIdx  ? 'w-3 h-3 bg-brand-indigo opacity-40'
          : i === sceneIdx ? 'w-4 h-4 bg-brand-indigo ring-2 ring-brand-indigo ring-offset-1'
          : 'w-3 h-3 bg-white/40'
        }`}
      />
    ))}
  </div>
);
const StoryImage = ({ src, alt, fallbackEmoji }) => {
  if (!src) {
    return (
      <div
        className="w-full rounded-2xl flex items-center justify-center"
        style={{
          aspectRatio: '16/9',
          background: 'rgba(88,86,214,0.06)',
          border: '1px solid rgba(88,86,214,0.10)',
        }}
        aria-hidden="true"
      >
        <span style={{ fontSize: 56 }}>{fallbackEmoji}</span>
      </div>
    );
  }
  return (
    <div className="w-full rounded-2xl overflow-hidden" style={{ aspectRatio: '16/9' }}>
      <img
        src={src}
        alt={alt}
        className="w-full h-full object-cover"
        loading="lazy"
        decoding="async"
      />
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════════
// INTERACTIVE STORY PLAYER
// ════════════════════════════════════════════════════════════════════════════════

/**
 * InteractiveStoryPlayer
 *
 * Renders one interactive story end-to-end.
 * Scenes: welcome → scene1 → scene2 → scene3 → completion.
 *
 * Each scene shows:
 *   - A 16:9 image (with emoji fallback)
 *   - Narrative text
 *   - An optional interaction (single-choice | select-all | arrange-steps)
 *
 * Wrong answers show feedback and a retry button — no penalty, no score tally.
 * XP (20) is awarded once-ever via markStoryComplete + onXpEarned.
 *
 * Props:
 *   story      {object}   — an interactive story entry from kidsStories.js
 *   uid        {string}   — Firebase uid
 *   onBack     {function} — return to story list
 *   onXpEarned {function(itemId, category, points)}
 */
const InteractiveStoryPlayer = ({ story, uid, onBack, onXpEarned }) => {
  const images   = getStoryImages(story.character);
  const scenes   = story.scenes;

  const [sceneIdx, setSceneIdx]           = useState(0);
  // 'reading' | 'interaction' | 'correct' | 'incorrect' | 'done'
  const [subPhase, setSubPhase]           = useState('reading');
  // For single-choice: selected index
  const [selected, setSelected]           = useState(null);
  // For select-all: set of selected indices
  const [multiSelected, setMultiSelected] = useState(new Set());
  // For arrange-steps: child's ordering (array of original step indices)
  const [arranged, setArranged]           = useState([]);
  // Whether XP was awarded this run (controls the banner)
  const [xpAwarded, setXpAwarded]         = useState(false);
  // For sort-into-groups: { itemKey: groupKey } assignments + pending item key
  const [sortAssignments, setSortAssignments] = useState({});
  const [sortPending, setSortPending]         = useState(null);
  // For plate-builder: { slotKey: optionKey } + which slot is open + plate done flag
  const [platePicks, setPlatePicks]           = useState({});
  const [plateOpenSlot, setPlateOpenSlot]     = useState(null);
  const [platePhase, setPlatePhase]           = useState('building'); // 'building'|'question'|'done'

  const scene       = scenes[sceneIdx];
  const isLast      = sceneIdx === scenes.length - 1;
  const interaction = scene?.interaction ?? null;
  const imgSrc      = scene?.imageKey ? images[scene.imageKey] : null;

  // ── Reset interaction state when scene changes ────────────────────────────
  const goToScene = useCallback((idx) => {
    setSceneIdx(idx);
    setSubPhase('reading');
    setSelected(null);
    setMultiSelected(new Set());
    setArranged([]);
    setSortAssignments({});
    setSortPending(null);
    setPlatePicks({});
    setPlateOpenSlot(null);
    setPlatePhase('building');
  }, []);

  // ── Advance from narrative to interaction (or next scene) ─────────────────
  const handleNext = () => {
    if (interaction && subPhase === 'reading') {
      // Initialise arrange-steps in shuffled order
      if (interaction.type === 'arrange-steps') {
        const indices = interaction.steps.map((_, i) => i);
        // Fisher-Yates shuffle
        for (let i = indices.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [indices[i], indices[j]] = [indices[j], indices[i]];
        }
        setArranged(indices);
      }
      setSubPhase('interaction');
      return;
    }

    // Advance to next scene
    if (!isLast) {
      goToScene(sceneIdx + 1);
    } else {
      // Completion scene — award XP if first time
      const { alreadyDone } = markStoryComplete(uid, story.id);
      if (!alreadyDone && typeof onXpEarned === 'function') {
        onXpEarned(story.id, 'story', story.xpReward);
        setXpAwarded(true);
      }
      setSubPhase('done');
    }
  };

  // ── Single-choice submit ──────────────────────────────────────────────────
  const handleSingleSubmit = () => {
    if (selected === null) return;
    setSubPhase(selected === interaction.correctIndex ? 'correct' : 'incorrect');
  };

  // ── Select-all submit ─────────────────────────────────────────────────────
  const handleMultiSubmit = () => {
    if (multiSelected.size === 0) return;
    const correct  = new Set(interaction.correctIndices);
    const isRight  = multiSelected.size === correct.size &&
      [...multiSelected].every((i) => correct.has(i));
    setSubPhase(isRight ? 'correct' : 'incorrect');
  };

  // ── Arrange-steps: tap to place next ─────────────────────────────────────
  // The child taps items one at a time to build their answer order.
  // `arranged` starts as the shuffled pool of step indices.
  // `answerOrder` is the sequence the child has tapped so far.
  const [answerOrder, setAnswerOrder] = useState([]);

  const handleArrangeTap = (stepIdx) => {
    if (answerOrder.includes(stepIdx)) return;
    const next = [...answerOrder, stepIdx];
    setAnswerOrder(next);
    if (next.length === interaction.steps.length) {
      // Support acceptableOrders (multiple valid sequences) or single correctOrder
      const orders = interaction.acceptableOrders ?? [interaction.correctOrder];
      const isRight = orders.some((order) => order.every((v, i) => v === next[i]));
      setSubPhase(isRight ? 'correct' : 'incorrect');
    }
  };

  const handleArrangeReset = () => {
    setAnswerOrder([]);
    const indices = interaction.steps.map((_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    setArranged(indices);
    setSubPhase('interaction');
  };

  const handleRetry = () => {
    setSelected(null);
    setMultiSelected(new Set());
    setAnswerOrder([]);
    setSortAssignments({});
    setSortPending(null);
    setPlatePicks({});
    setPlateOpenSlot(null);
    setPlatePhase('building');
    if (interaction?.type === 'arrange-steps') {
      const indices = interaction.steps.map((_, i) => i);
      for (let i = indices.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [indices[i], indices[j]] = [indices[j], indices[i]];
      }
      setArranged(indices);
    }
    setSubPhase('interaction');
  };

  // ── Sort-into-groups: tap item → tap group ───────────────────────────────
  const handleSortItemTap = (itemKey) => {
    // If this item already assigned, unassign it (allow correction)
    if (sortAssignments[itemKey]) {
      const updated = { ...sortAssignments };
      delete updated[itemKey];
      setSortAssignments(updated);
      setSortPending(null);
      return;
    }
    setSortPending(itemKey);
  };

  const handleSortGroupTap = (groupKey) => {
    if (!sortPending) return;
    const updated = { ...sortAssignments, [sortPending]: groupKey };
    setSortAssignments(updated);
    setSortPending(null);
    // All items assigned → auto-check
    if (Object.keys(updated).length === interaction.items.length) {
      const allCorrect = interaction.items.every(
        (item) => updated[item.key] === item.correctGroup,
      );
      setSubPhase(allCorrect ? 'correct' : 'incorrect');
    }
  };

  // ── Plate-builder: slot → pick option → optional completion question ──────
  const handlePlateSlotTap = (slotKey) => {
    setPlateOpenSlot(plateOpenSlot === slotKey ? null : slotKey);
  };

  const handlePlateOptionPick = (slotKey, optionKey) => {
    const updated = { ...platePicks, [slotKey]: optionKey };
    setPlatePicks(updated);
    setPlateOpenSlot(null);
    const slots = interaction.slots;
    if (slots.every((s) => updated[s.key])) {
      // All slots filled
      if (interaction.completionQuestion) {
        setPlatePhase('question');
      } else {
        setSubPhase('correct');
      }
    }
  };

  // Inside plate-builder completion question
  const [plateQSelected, setPlateQSelected] = useState(null);

  const handlePlateQSubmit = () => {
    if (plateQSelected === null) return;
    const q = interaction.completionQuestion;
    setSubPhase(plateQSelected === q.correctIndex ? 'correct' : 'incorrect');
  };

  // ── Advance after correct ─────────────────────────────────────────────────
  const handleAfterCorrect = () => {
    if (!isLast) {
      goToScene(sceneIdx + 1);
    } else {
      const { alreadyDone } = markStoryComplete(uid, story.id);
      if (!alreadyDone && typeof onXpEarned === 'function') {
        onXpEarned(story.id, 'story', story.xpReward);
        setXpAwarded(true);
      }
      setSubPhase('done');
    }
  };

  // ── DONE phase (completion scene reached + XP awarded) ────────────────────
  if (subPhase === 'done') {
    return (
      <div className="space-y-4">
        <KidsGlassCard className="p-6 text-center space-y-4">
          <p className="text-[44px]" aria-hidden="true">🎊</p>
          <h3 className="text-[18px] font-extrabold text-on-surface font-display">
            Adventure Complete!
          </h3>
          <p className="text-[13px] text-on-surface-variant leading-snug font-body whitespace-pre-line">
            {scene?.text ?? ''}
          </p>
          <div
            className="rounded-xl px-4 py-3"
            style={{ background: 'rgba(251,191,36,0.12)', border: '1px solid rgba(251,191,36,0.28)' }}
          >
            <p className="text-[10px] text-amber-600 font-bold uppercase tracking-[0.12em] mb-1 font-display">
              Today's healthy habit
            </p>
            <p className="text-[13px] font-bold text-amber-800 font-display">{story.moral}</p>
          </div>
          {xpAwarded && (
            <div
              className="rounded-xl px-4 py-2"
              style={{ background: 'rgba(22,163,74,0.09)', border: '1px solid rgba(22,163,74,0.22)' }}
            >
              <p className="text-[13px] font-bold text-green-700">You earned 20 XP! 🌟</p>
            </div>
          )}
        </KidsGlassCard>
        <div className="space-y-2">
          <PrimaryButton onClick={onBack} className="w-full">Read Another Story 📖</PrimaryButton>
          <button
            onClick={onBack}
            className="w-full py-2.5 text-[13px] text-on-surface-variant font-body hover:text-on-surface transition-colors"
          >
            Back to Arogya Play
          </button>
        </div>
      </div>
    );
  }

  // ── Normal scene rendering ────────────────────────────────────────────────
  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <KidsBackBtn onClick={onBack} label="Back to story list">← Stories</KidsBackBtn>
        <span className="text-[13px] font-semibold text-on-surface font-display">
          {story.emoji} {story.title}
        </span>
      </div>

      <StoryProgressDots scenes={scenes} sceneIdx={sceneIdx} />

      {/* Scene image */}
      <StoryImage
        src={imgSrc}
        alt={`${story.title} — ${scene?.stageKey ?? ''} illustration`}
        fallbackEmoji={story.emoji}
      />

      {/* Narrative card */}
      <KidsGlassCard className="px-5 py-4">
        <p className="text-[14px] text-on-surface leading-relaxed whitespace-pre-line font-body">
          {scene?.text ?? ''}
        </p>
      </KidsGlassCard>

      {/* ── subPhase: reading — just a Next button ── */}
      {subPhase === 'reading' && (
        <PrimaryButton onClick={handleNext} className="w-full">
          {interaction ? 'Let\'s Go!' : isLast ? 'Finish 🎉' : 'Next'}
        </PrimaryButton>
      )}

      {/* ── subPhase: interaction ── */}
      {subPhase === 'interaction' && interaction && (() => {
        // Single-choice
        if (interaction.type === 'single-choice') {
          return (
            <div className="space-y-3">
              <p className="text-[13px] font-bold text-on-surface font-display px-1">
                {interaction.question}
              </p>
              <div className="space-y-2">
                {interaction.options.map((opt, i) => (
                  <button
                    key={i}
                    onClick={() => setSelected(i)}
                    className={[
                      'w-full text-left px-4 py-3.5 rounded-2xl border-2 text-[14px] font-semibold transition-all active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-brand-indigo/50',
                      selected === i
                        ? 'bg-brand-indigo/10 border-brand-indigo text-brand-indigo'
                        : 'bg-white/70 border-white/60 text-on-surface hover:bg-white/90',
                    ].join(' ')}
                    aria-pressed={selected === i}
                  >
                    {opt}
                  </button>
                ))}
              </div>
              <PrimaryButton
                onClick={handleSingleSubmit}
                disabled={selected === null}
                className="w-full"
              >
                Check my answer
              </PrimaryButton>
            </div>
          );
        }

        // Select-all
        if (interaction.type === 'select-all') {
          return (
            <div className="space-y-3">
              <p className="text-[13px] font-bold text-on-surface font-display px-1">
                {interaction.question}
              </p>
              <div className="space-y-2">
                {interaction.options.map((opt, i) => {
                  const isOn = multiSelected.has(i);
                  return (
                    <button
                      key={i}
                      onClick={() => {
                        const next = new Set(multiSelected);
                        isOn ? next.delete(i) : next.add(i);
                        setMultiSelected(next);
                      }}
                      className={[
                        'w-full text-left px-4 py-3.5 rounded-2xl border-2 text-[14px] font-semibold transition-all active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-brand-indigo/50 flex items-center gap-3',
                        isOn
                          ? 'bg-brand-indigo/10 border-brand-indigo text-brand-indigo'
                          : 'bg-white/70 border-white/60 text-on-surface hover:bg-white/90',
                      ].join(' ')}
                      aria-pressed={isOn}
                    >
                      <span
                        className={`flex-shrink-0 w-5 h-5 rounded border-2 flex items-center justify-center transition-all ${isOn ? 'bg-brand-indigo border-brand-indigo' : 'bg-white border-on-surface-variant/40'}`}
                        aria-hidden="true"
                      >
                        {isOn && (
                          <svg viewBox="0 0 12 12" fill="white" className="w-3 h-3">
                            <path d="M2 6l3 3 5-5" stroke="white" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        )}
                      </span>
                      {opt}
                    </button>
                  );
                })}
              </div>
              <PrimaryButton
                onClick={handleMultiSubmit}
                disabled={multiSelected.size === 0}
                className="w-full"
              >
                Check my answer
              </PrimaryButton>
            </div>
          );
        }

        // Arrange steps
        if (interaction.type === 'arrange-steps') {
          const unplaced = arranged.filter((i) => !answerOrder.includes(i));
          return (
            <div className="space-y-3">
              <p className="text-[13px] font-bold text-on-surface font-display px-1">
                Tap the steps in the right order:
              </p>

              {/* Answer tray — slots the child fills */}
              {answerOrder.length > 0 && (
                <div className="space-y-1.5">
                  {answerOrder.map((stepIdx, pos) => (
                    <div
                      key={stepIdx}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-green-50 border border-green-200"
                    >
                      <span className="flex-shrink-0 w-6 h-6 rounded-full bg-green-500 text-white text-[11px] font-bold flex items-center justify-center">
                        {pos + 1}
                      </span>
                      <span className="text-[13px] text-green-800 font-medium">
                        {interaction.steps[stepIdx]}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Remaining steps pool */}
              {unplaced.length > 0 && (
                <div className="space-y-1.5">
                  {unplaced.map((stepIdx) => (
                    <button
                      key={stepIdx}
                      onClick={() => handleArrangeTap(stepIdx)}
                      className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl border-2 bg-white/80 border-white/60 text-on-surface text-[13px] font-medium text-left active:scale-[0.98] transition-all focus:outline-none focus:ring-2 focus:ring-brand-indigo/50 hover:bg-brand-indigo/5 hover:border-brand-indigo/30"
                      aria-label={`Place step: ${interaction.steps[stepIdx]}`}
                    >
                      <span className="flex-shrink-0 w-6 h-6 rounded-full border-2 border-on-surface-variant/30 flex items-center justify-center text-[11px] text-on-surface-variant" aria-hidden="true">
                        +
                      </span>
                      {interaction.steps[stepIdx]}
                    </button>
                  ))}
                </div>
              )}

              {answerOrder.length > 0 && unplaced.length > 0 && (
                <button
                  onClick={handleArrangeReset}
                  className="w-full py-2 text-[12px] text-on-surface-variant hover:text-on-surface transition-colors focus:outline-none"
                >
                  Start over
                </button>
              )}
            </div>
          );
        }

        // Sort-into-groups
        if (interaction.type === 'sort-into-groups') {
          const allAssigned = Object.keys(sortAssignments).length === interaction.items.length;
          return (
            <div className="space-y-4">
              <p className="text-[13px] font-bold text-on-surface font-display px-1">
                {interaction.instruction}
              </p>

              {/* Items row */}
              <div className="grid grid-cols-4 gap-2">
                {interaction.items.map((item) => {
                  const assigned    = sortAssignments[item.key];
                  const isPending   = sortPending === item.key;
                  const assignedGrp = assigned
                    ? interaction.groups.find((g) => g.key === assigned)
                    : null;
                  return (
                    <button
                      key={item.key}
                      onClick={() => handleSortItemTap(item.key)}
                      aria-label={`${item.label}${assigned ? ` — assigned to ${assignedGrp?.label}` : ''}`}
                      aria-pressed={isPending}
                      style={{
                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
                        padding: '8px 4px', borderRadius: 14, border: '2px solid',
                        borderColor: isPending ? '#5856D6' : assigned ? assignedGrp?.border : '#E5E7EB',
                        background: isPending ? 'rgba(88,86,214,0.08)' : assigned ? assignedGrp?.bg : '#FAFAFA',
                        cursor: 'pointer', transition: 'all 150ms',
                      }}
                    >
                      <span style={{ fontSize: 24 }}>{item.emoji}</span>
                      <span style={{ fontSize: 10, fontWeight: 600, color: '#374151', textAlign: 'center', lineHeight: 1.2 }}>
                        {item.label}
                      </span>
                      {assigned && (
                        <span style={{ fontSize: 9, color: assignedGrp?.color, fontWeight: 700 }}>
                          {assignedGrp?.emoji}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Instruction banner */}
              {sortPending && (
                <div
                  className="px-3 py-2 rounded-xl text-center"
                  style={{ background: 'rgba(88,86,214,0.08)', border: '1px solid rgba(88,86,214,0.20)' }}
                >
                  <p style={{ fontSize: 12, color: '#5856D6', fontWeight: 600 }}>
                    Now tap a group for <strong>{interaction.items.find((i) => i.key === sortPending)?.label}</strong>
                  </p>
                </div>
              )}

              {/* Groups */}
              <div className="grid grid-cols-2 gap-2">
                {interaction.groups.map((grp) => {
                  const count = Object.values(sortAssignments).filter((v) => v === grp.key).length;
                  return (
                    <button
                      key={grp.key}
                      onClick={() => handleSortGroupTap(grp.key)}
                      disabled={!sortPending}
                      aria-label={grp.label}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 8,
                        padding: '10px 12px', borderRadius: 14, border: `2px solid ${grp.border}`,
                        background: sortPending ? grp.bg : '#F9FAFB',
                        cursor: sortPending ? 'pointer' : 'default',
                        opacity: sortPending ? 1 : 0.6,
                        transition: 'all 150ms',
                      }}
                    >
                      <span style={{ fontSize: 20 }}>{grp.emoji}</span>
                      <div style={{ flex: 1, textAlign: 'left' }}>
                        <p style={{ fontSize: 11, fontWeight: 700, color: grp.color, lineHeight: 1.2 }}>
                          {grp.label}
                        </p>
                        {count > 0 && (
                          <p style={{ fontSize: 10, color: '#6B7280' }}>{count} placed</p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Check / reset */}
              {allAssigned && (
                <button
                  onClick={() => {
                    setSortAssignments({});
                    setSortPending(null);
                  }}
                  className="w-full py-2 text-[12px] text-on-surface-variant hover:text-on-surface transition-colors focus:outline-none"
                >
                  Start over
                </button>
              )}
            </div>
          );
        }

        // Plate-builder
        if (interaction.type === 'plate-builder') {
          if (platePhase === 'question') {
            const q = interaction.completionQuestion;
            return (
              <div className="space-y-3">
                <div
                  className="px-4 py-3 rounded-2xl text-center"
                  style={{ background: 'rgba(22,163,74,0.08)', border: '1px solid rgba(22,163,74,0.20)' }}
                >
                  <p style={{ fontSize: 13, fontWeight: 700, color: '#15803D' }}>
                    {interaction.plateCompleteFeedback}
                  </p>
                </div>
                <p className="text-[13px] font-bold text-on-surface font-display px-1">{q.question}</p>
                <div className="space-y-2">
                  {q.options.map((opt, i) => (
                    <button
                      key={i}
                      onClick={() => setPlateQSelected(i)}
                      className={[
                        'w-full text-left px-4 py-3.5 rounded-2xl border-2 text-[14px] font-semibold transition-all active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-brand-indigo/50',
                        plateQSelected === i
                          ? 'bg-brand-indigo/10 border-brand-indigo text-brand-indigo'
                          : 'bg-white/70 border-white/60 text-on-surface hover:bg-white/90',
                      ].join(' ')}
                      aria-pressed={plateQSelected === i}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
                <PrimaryButton onClick={handlePlateQSubmit} disabled={plateQSelected === null} className="w-full">
                  Check my answer
                </PrimaryButton>
              </div>
            );
          }

          // platePhase === 'building'
          const openSlotDef = plateOpenSlot
            ? interaction.slots.find((s) => s.key === plateOpenSlot)
            : null;

          return (
            <div className="space-y-3">
              <p className="text-[13px] font-bold text-on-surface font-display px-1">
                {interaction.instruction}
              </p>

              {/* Plate slots grid */}
              <div className="grid grid-cols-2 gap-3">
                {interaction.slots.map((slot) => {
                  const pickedKey = platePicks[slot.key];
                  const pickedOpt = pickedKey
                    ? slot.options.find((o) => o.key === pickedKey)
                    : null;
                  const isOpen = plateOpenSlot === slot.key;
                  return (
                    <button
                      key={slot.key}
                      onClick={() => handlePlateSlotTap(slot.key)}
                      className={[
                        'flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-green-400',
                        pickedOpt
                          ? 'bg-green-50 border-green-300'
                          : isOpen
                          ? 'bg-brand-indigo/5 border-brand-indigo'
                          : 'bg-white/70 border-white/60 hover:bg-white/90',
                      ].join(' ')}
                      aria-label={`${slot.label} — ${pickedOpt ? pickedOpt.label : 'tap to choose'}`}
                    >
                      <span style={{ fontSize: 28 }}>{pickedOpt ? pickedOpt.emoji : slot.emoji}</span>
                      <span style={{ fontSize: 11, fontWeight: 700, color: '#374151', lineHeight: 1.2, textAlign: 'center' }}>
                        {slot.label}
                      </span>
                      {pickedOpt
                        ? <span style={{ fontSize: 12, fontWeight: 600, color: '#16A34A' }}>{pickedOpt.label}</span>
                        : <span style={{ fontSize: 11, color: '#9CA3AF' }}>tap to choose</span>}
                    </button>
                  );
                })}
              </div>

              {/* Option picker for open slot */}
              {plateOpenSlot && openSlotDef && (
                <div className="space-y-2">
                  <p style={{ fontSize: 12, fontWeight: 600, color: '#5856D6' }}>
                    Choose a {openSlotDef.label}:
                  </p>
                  <div className="grid grid-cols-4 gap-2">
                    {openSlotDef.options.map((opt) => (
                      <button
                        key={opt.key}
                        onClick={() => handlePlateOptionPick(plateOpenSlot, opt.key)}
                        className="flex flex-col items-center gap-1 py-3 px-1 rounded-2xl border-2 bg-white/80 border-white/60 hover:bg-green-50 hover:border-green-300 active:scale-95 transition-all focus:outline-none focus:ring-2 focus:ring-green-400"
                        aria-label={opt.label}
                      >
                        <span style={{ fontSize: 24 }}>{opt.emoji}</span>
                        <span style={{ fontSize: 10, fontWeight: 600, color: '#374151', textAlign: 'center', lineHeight: 1.2 }}>
                          {opt.label}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        }

        return null;
      })()}

      {/* ── subPhase: correct ── */}
      {subPhase === 'correct' && interaction && (() => {
        // Pick the right feedback string depending on interaction type and sub-phase
        let feedbackText = interaction.correctFeedback ?? '';
        if (interaction.type === 'plate-builder') {
          feedbackText = interaction.completionQuestion
            ? (interaction.completionQuestion.correctFeedback ?? '')
            : (interaction.plateCompleteFeedback ?? '');
        }
        return (
          <div className="space-y-3">
            <KidsGlassCard
              className="p-4"
              style={{
                background: 'rgba(240,253,244,0.92)',
                border: '1.5px solid rgba(22,163,74,0.30)',
              }}
            >
              <p className="text-[14px] font-bold text-green-700 leading-snug whitespace-pre-line">
                {feedbackText}
              </p>
            </KidsGlassCard>
            <PrimaryButton onClick={handleAfterCorrect} className="w-full">
              {isLast ? 'Finish 🎉' : 'Next'}
            </PrimaryButton>
          </div>
        );
      })()}

      {/* ── subPhase: incorrect ── */}
      {subPhase === 'incorrect' && interaction && (() => {
        let feedbackText = interaction.incorrectFeedback ?? '';
        if (interaction.type === 'plate-builder') {
          feedbackText = interaction.completionQuestion?.incorrectFeedback ?? feedbackText;
        }
        return (
          <div className="space-y-3">
            <KidsGlassCard
              className="p-4"
              style={{
                background: 'rgba(255,251,235,0.92)',
                border: '1.5px solid rgba(245,158,11,0.30)',
              }}
            >
              <p className="text-[14px] font-semibold text-amber-800 leading-snug whitespace-pre-line">
                {feedbackText}
              </p>
            </KidsGlassCard>
            <button
              onClick={handleRetry}
              className="w-full h-[50px] flex items-center justify-center rounded-2xl border-2 border-brand-indigo/40 text-brand-indigo text-[14px] font-bold font-display hover:bg-brand-indigo/5 active:scale-[0.98] transition-all focus:outline-none focus:ring-2 focus:ring-brand-indigo/40"
            >
              Give it another try!
            </button>
          </div>
        );
      })()}
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════════
// PHASE CONSTANTS
// ════════════════════════════════════════════════════════════════════════════════

const PHASE = {
  LIST:        'list',
  INTERACTIVE: 'interactive',
};

// ════════════════════════════════════════════════════════════════════════════════
// MAIN HealthStory COMPONENT
// ════════════════════════════════════════════════════════════════════════════════

const HealthStory = ({ uid = 'guest', onBack, onXpEarned }) => {
  const [phase, setPhase]             = useState(PHASE.LIST);
  const [activeStory, setActiveStory] = useState(null);

  const returnToList = () => {
    setPhase(PHASE.LIST);
    setActiveStory(null);
  };

  const openStory = (story) => {
    setActiveStory(story);
    setPhase(PHASE.INTERACTIVE);
  };

  // ── LIST ─────────────────────────────────────────────────────────────────
  if (phase === PHASE.LIST) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <KidsBackBtn onClick={onBack} label="Back to Arogya Play">← Back</KidsBackBtn>
          <h2 className="text-[18px] font-bold text-on-surface font-display">📖 Health Stories</h2>
        </div>
        <p className="text-[13px] text-on-surface-variant font-body">
          Read fun stories about kids who stay healthy!
        </p>
        <div className="space-y-3">
          {kidsStories.map((story) => {
            const images     = getStoryImages(story.character);
            const openingImg = images?.opening ?? null;
            const alreadyDone = isStoryComplete(uid, story.id);

            return (
              <button
                key={story.id}
                onClick={() => openStory(story)}
                className={`w-full flex items-start gap-4 p-4 rounded-2xl border-2 ${story.color} text-left transition-transform active:scale-95 focus:outline-none focus:ring-2 focus:ring-brand-indigo/50`}
                aria-label={`Play interactive story: ${story.title}`}
              >
                {/* Cover: opening image or emoji fallback */}
                {openingImg ? (
                  <div
                    className="flex-shrink-0 rounded-xl overflow-hidden"
                    style={{ width: 56, height: 56 }}
                  >
                    <img
                      src={openingImg}
                      alt={`${story.title} cover`}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                  </div>
                ) : (
                  <span className="text-[28px] flex-shrink-0 mt-0.5" aria-hidden="true">
                    {story.emoji}
                  </span>
                )}

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-[14px] font-bold text-on-surface">{story.title}</p>
                    <span className="text-[10px] font-bold uppercase tracking-wide text-brand-indigo bg-brand-indigo/10 px-2 py-0.5 rounded-full">
                      Interactive
                    </span>
                  </div>
                  <p className="text-[12px] text-on-surface-variant mt-0.5 leading-snug">
                    {story.description}
                  </p>
                  <div className="flex items-center gap-3 mt-1 flex-wrap">
                    <span className="text-[11px] text-on-surface-variant/55">
                      {story.scenes.length} scenes
                    </span>
                    <span className="text-[11px] text-on-surface-variant/55">
                      Ages {story.ageRange}
                    </span>
                    {alreadyDone ? (
                      <span className="text-[11px] text-green-600 font-semibold">✓ Completed</span>
                    ) : (
                      <span className="text-[11px] text-amber-600 font-semibold">
                        +{story.xpReward} XP
                      </span>
                    )}
                  </div>
                </div>
                <span className="text-on-surface-variant/40 text-lg flex-shrink-0 mt-1" aria-hidden="true">
                  ›
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // ── INTERACTIVE ───────────────────────────────────────────────────────────
  if (phase === PHASE.INTERACTIVE && activeStory) {
    return (
      <InteractiveStoryPlayer
        story={activeStory}
        uid={uid}
        onBack={returnToList}
        onXpEarned={onXpEarned}
      />
    );
  }

  return null;
};

export default HealthStory;
